// room-host.js —— 房主权威引擎（纯逻辑，无 DOM、无网络）。
//
// 2026-12-05 MQTT 混合迁移：Room DO 已删除，房间状态不再有服务端保存。
// 改为“房主客户端当裁判”：
// - 房主（第一个入座者所在的客户端）运行本引擎，校验所有请求（着法/聊天/认输/重开/离开），
//   生成与旧 Room DO 形状完全一致的服务端消息，本地过一遍 handleServerMessage
//   后再广播到 MQTT 主题；对方只接收广播、不校验。
// - 双方都用同一份 shared/* 棋类逻辑，只要输入相同，状态就一致；
//   房主断线后另一方用本地 session 重建引擎接管（见 app.js 的房主接管）。
//
// 本文件是旧 src/room.ts 的消息处理逻辑的移植（handleMove/handleChat/
// handleResign/handleRematch*/handleLeave/闹钟判负/提议过期），规则一字不改，
// 只是把“服务端权威”换成了“房主客户端权威”，把 WebSocket 发送换成了返回值
// （调用方负责把返回的消息本地处理 + 广播到主题）。
// 常量与纯函数（FIRST_COLORS / hostOf / applyRematchColors / isProposalExpired）
// 与 src/util.ts 同源，改规则时两边一起改；行为级测试见 test/mqtt-room.test.js。

/** 断线重连宽限期（毫秒） */
export const RECONNECT_MS = 60_000;
/** 聊天保留条数 */
export const CHAT_LIMIT = 50;
/** 聊天单条最大字符数 */
export const CHAT_MAX_LEN = 200;
/** 重开提议有效期（毫秒） */
export const REMATCH_PROPOSAL_MS = 60_000;

/** 棋种 -> 座位颜色（第一个为先行方） */
export const FIRST_COLORS = {
  gomoku: ['black', 'white'],
  xiangqi: ['red', 'black'],
  go: ['black', 'white'],
  tictactoe: ['black', 'white'],
  chess: ['white', 'black'],
  checkers: ['black', 'white'],
  ludo: ['red', 'yellow'],
};

/** 房主：第一个入座（名字非空）的玩家；没人入座时为 undefined */
export function hostOf(seats) {
  return seats.find((s) => s.name !== '')?.name;
}

/** 提议是否已过有效期（60 秒无回应即作废） */
export function isProposalExpired(proposal, now) {
  return proposal !== null && now - proposal.at > REMATCH_PROPOSAL_MS;
}

/**
 * 重开时的座位颜色分配（改 seats 数组本身）：
 * 终局后赢者执先行色；和棋 / 作废 / 对局中重开则两座互换颜色（换先）。
 * 座位数不足 2 时不动。
 */
export function applyRematchColors(game, seats, winner) {
  if (seats.length < 2) return;
  const [first, second] = FIRST_COLORS[game];
  const winnerSeat = winner !== null && winner !== 'draw'
    ? seats.find((s) => s.color === winner)
    : undefined;
  if (winnerSeat) {
    const other = seats.find((s) => s !== winnerSeat);
    if (!other) return;
    winnerSeat.color = first;
    other.color = second;
  } else {
    const tmp = seats[0].color;
    seats[0].color = seats[1].color;
    seats[1].color = tmp;
  }
}

/** 着法是否为合法形状（深层校验交给 legalMoves） */
function isMove(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 与键顺序无关的深比较（着法比对用） */
function movesEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => movesEqual(v, b[i]));
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => movesEqual(a[k], b[k]));
}

/**
 * 把 state 转成可 JSON 序列化的形式再广播。
 * 围棋 board 可能是 Uint8Array，直接 JSON.stringify 会变成 {"0":0,...}，
 * 这里递归转成普通数组；其余值原样返回。
 */
function toJSONable(value) {
  if (value instanceof Uint8Array) return Array.from(value);
  if (Array.isArray(value)) return value.map(toJSONable);
  if (typeof value === 'object' && value !== null) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = toJSONable(v);
    return out;
  }
  return value;
}

function createGameState(game, size, mod) {
  if (game === 'go') return mod.createGame({ size: size ?? 19, komi: 7.5 });
  if (game === 'gomoku') return mod.createGame({ size });
  return mod.createGame({});
}

/**
 * 创建房主引擎。
 * @param {object} opts
 * @param {string} opts.game 'gomoku' | 'xiangqi' | 'go'
 * @param {number} [opts.size] 棋盘大小
 * @param {object} opts.mod 棋类逻辑模块（shared/*，含 createGame/legalMoves/applyMove/status）
 * @param {string} [opts.roomId] 房间 id（state.room.id 用）
 * @param {string} [opts.code] 6 位房间码
 * @param {string} [opts.name] 房间名
 * @param {Array<{name:string,color:string}>} [opts.seats] 预留座位（匹配建房的双方）
 * @param {object} [opts.gameState] 接管时用：已有的棋盘 state（不传则开新局）
 * @param {Array} [opts.history] 接管时用：已有历史
 * @param {Array} [opts.chat] 接管时用：已有聊天
 * @param {object} [opts.status] 接管时用：已有对局状态
 * @param {object|null} [opts.rematchProposal] 接管时用：待定重开提议
 * @param {object} [opts.runner] 房主引擎运行者 { id: clientId, since: 时间戳 }（房主选举/接管用）
 * @param {() => number} [opts.now] 时间源（默认 Date.now；测试时可注入）
 */
export function createHostEngine(opts) {
  const game = opts.game;
  const size = opts.size;
  const mod = opts.mod;
  const nowFn = opts.now || Date.now;
  /** 本引擎的运行者（房主选举：先跑起来的当；接管时换成接管者） */
  const runner = opts.runner || null;

  const gameState = opts.gameState !== undefined
    ? opts.gameState
    : createGameState(game, size, mod);
  const state = {
    id: opts.roomId || '',
    code: opts.code || '',
    name: opts.name || '',
    game,
    size,
    gameState,
    history: opts.history ? [...opts.history] : [],
    chat: opts.chat ? [...opts.chat] : [],
    seats: (opts.seats || []).map((s) => ({
      name: s.name,
      color: s.color,
      connected: false,
      disconnectedAt: null,
    })),
    spectators: [],
    status: opts.status || mod.status(gameState),
    rematchProposal: opts.rematchProposal || null,
  };

  function publicPlayers() {
    const list = state.seats
      .filter((s) => s.name !== '')
      .map((s) => ({ name: s.name, color: s.color, connected: s.connected }));
    for (const sp of state.spectators) {
      if (sp.connected) list.push({ name: sp.name, color: null, connected: true });
    }
    return list;
  }

  function hostName() {
    return hostOf(state.seats);
  }

  function stateMessage() {
    const room = {
      id: state.id,
      code: state.code,
      name: state.name,
      game: state.game,
      players: publicPlayers(),
      state: toJSONable(state.gameState),
      history: [...state.history],
      chat: [...state.chat],
      status: { ...state.status },
    };
    if (state.size !== undefined) room.size = state.size;
    const host = hostName();
    if (host !== undefined) room.host = host;
    // 房主引擎运行者（房主选举/接管的依据：先跑起来的当；收到别人的 state 时
    // 按 runner.since 早晚 + clientId 字典序决定谁让位，见 app.js）。
    if (runner) room.runner = { id: runner.id, since: runner.since };
    if (state.rematchProposal && !isProposalExpired(state.rematchProposal, nowFn())) {
      room.rematch = { by: state.rematchProposal.by, kind: state.rematchProposal.kind };
    }
    return { t: 'state', room };
  }

  function playersMessage() {
    const host = hostName();
    return host !== undefined
      ? { t: 'players', players: publicPlayers(), host }
      : { t: 'players', players: publicPlayers() };
  }

  /** 提议过期检查：超过 60 秒无人回应，作废并广播 rematch_expired（每条请求与 tick 都会调）。 */
  function maybeExpireProposal() {
    if (!state.rematchProposal) return [];
    if (!isProposalExpired(state.rematchProposal, nowFn())) return [];
    state.rematchProposal = null;
    return [
      { t: 'rematch_expired' },
      { t: 'system', text: '重开提议超时，已自动作废' },
    ];
  }

  function seatOf(name) {
    return state.seats.find((s) => s.name === name);
  }

  function colorOf(name) {
    const seat = seatOf(name);
    return seat ? seat.color : null;
  }

  /**
   * 入房分座（hello 处理）：同名座位优先（60 秒内重连回座；匹配预留的座位也是同名认领）；
   * 其次补空座；都没了就观战。返回 { color, spectating, outgoing }。
   */
  function seatPlayer(name) {
    const outgoing = [...maybeExpireProposal()];
    let color = null;
    let spectating = false;
    const ownSeat = seatOf(name);
    if (ownSeat) {
      color = ownSeat.color;
      ownSeat.connected = true;
      ownSeat.disconnectedAt = null;
    } else {
      const used = new Set(state.seats.map((s) => s.color));
      const free = FIRST_COLORS[game].find((c) => !used.has(c));
      if (free !== undefined) {
        state.seats.push({ name, color: free, connected: true, disconnectedAt: null });
        color = free;
      } else {
        spectating = true;
        if (!state.spectators.some((s) => s.name === name)) {
          state.spectators.push({ name, connected: true });
        }
      }
    }
    outgoing.push(stateMessage(), playersMessage());
    return { color, spectating, outgoing };
  }

  function handleMove(fromName, move, seq) {
    const outgoing = [...maybeExpireProposal()];
    const hasSeq = typeof seq === 'number' && Number.isInteger(seq);
    const reject = (msg) => {
      // 拒绝只针对发步者：MQTT 是广播，加 for 字段让对方忽略（见 app.js 的 error 处理）。
      if (hasSeq) outgoing.push({ t: 'move_ack', seq, ok: false, msg });
      else outgoing.push({ t: 'error', msg, for: fromName });
    };
    const color = colorOf(fromName);
    if (color === null) {
      reject('观战者不能走棋');
      return outgoing;
    }
    if (state.status.phase !== 'playing') {
      reject('对局已结束');
      return outgoing;
    }
    if (!isMove(move)) {
      reject('着法格式错误');
      return outgoing;
    }
    const turn = typeof state.gameState.turn === 'string' ? state.gameState.turn : null;
    if (turn !== null && turn !== color) {
      reject('还没轮到你');
      return outgoing;
    }
    const legal = mod.legalMoves(state.gameState);
    if (!legal.some((m) => movesEqual(m, move))) {
      reject('非法着法');
      return outgoing;
    }
    const { state: next, events } = mod.applyMove(state.gameState, move);
    state.gameState = next;
    state.history.push(move);
    state.status = mod.status(next);
    outgoing.push({
      t: 'move',
      move,
      by: color,
      state: toJSONable(next),
      events,
      ...(hasSeq ? { seq } : {}),
    });
    if (state.status.phase === 'finished') {
      if (state.rematchProposal) {
        state.rematchProposal = null;
        outgoing.push({ t: 'rematch_expired' });
      }
      outgoing.push({ t: 'gameover', winner: state.status.winner, reason: state.status.reason });
    }
    if (hasSeq) outgoing.push({ t: 'move_ack', seq, ok: true });
    return outgoing;
  }

  function handleChat(fromName, text) {
    const outgoing = [...maybeExpireProposal()];
    if (typeof text !== 'string') {
      outgoing.push({ t: 'error', msg: '消息格式错误', for: fromName });
      return outgoing;
    }
    const clean = text.trim().slice(0, CHAT_MAX_LEN);
    if (clean.length === 0) return outgoing;
    const msg = { name: fromName, text: clean, ts: nowFn() };
    state.chat.push(msg);
    if (state.chat.length > CHAT_LIMIT) state.chat.splice(0, state.chat.length - CHAT_LIMIT);
    outgoing.push({ t: 'chat', name: msg.name, text: msg.text, ts: msg.ts });
    return outgoing;
  }

  function handleResign(fromName) {
    const outgoing = [...maybeExpireProposal()];
    const color = colorOf(fromName);
    if (color === null) {
      outgoing.push({ t: 'error', msg: '观战者不能认输', for: fromName });
      return outgoing;
    }
    if (state.status.phase !== 'playing') {
      outgoing.push({ t: 'error', msg: '对局已结束', for: fromName });
      return outgoing;
    }
    const opponent = state.seats.find((s) => s.color !== color);
    const winner = opponent ? opponent.color : null;
    state.status = { phase: 'finished', winner, reason: `${fromName} 认输` };
    if (state.rematchProposal) {
      state.rematchProposal = null;
      outgoing.push({ t: 'rematch_expired' });
    }
    outgoing.push({ t: 'system', text: `${fromName} 认输` });
    outgoing.push({ t: 'gameover', winner, reason: state.status.reason });
    return outgoing;
  }

  function handleRematchPropose(fromName) {
    const outgoing = [...maybeExpireProposal()];
    const color = colorOf(fromName);
    if (color === null) {
      outgoing.push({ t: 'error', msg: '观战者不能发起重开', for: fromName });
      return outgoing;
    }
    if (state.rematchProposal) {
      outgoing.push({ t: 'error', msg: '已有待确认的重开提议', for: fromName });
      return outgoing;
    }
    if (state.seats.length < 2) {
      outgoing.push({ t: 'error', msg: '需要双方都在房间内', for: fromName });
      return outgoing;
    }
    const other = state.seats.find((s) => s.color !== color);
    if (!other || !other.connected) {
      outgoing.push({ t: 'error', msg: '对方不在房间内', for: fromName });
      return outgoing;
    }
    if (state.status.phase === 'playing') {
      if (hostName() !== fromName) {
        outgoing.push({ t: 'error', msg: '只有房主可以在对局中提议重开', for: fromName });
        return outgoing;
      }
      state.rematchProposal = { by: fromName, kind: 'midgame', at: nowFn() };
    } else {
      state.rematchProposal = { by: fromName, kind: 'postgame', at: nowFn() };
    }
    outgoing.push({
      t: 'rematch_proposed',
      by: fromName,
      kind: state.rematchProposal.kind,
    });
    return outgoing;
  }

  function handleRematchAccept(fromName) {
    const outgoing = [...maybeExpireProposal()];
    const color = colorOf(fromName);
    if (color === null) {
      outgoing.push({ t: 'error', msg: '观战者不能确认重开', for: fromName });
      return outgoing;
    }
    const proposal = state.rematchProposal;
    if (!proposal) {
      outgoing.push({ t: 'error', msg: '没有待确认的重开提议', for: fromName });
      return outgoing;
    }
    if (proposal.by === fromName) {
      outgoing.push({ t: 'error', msg: '不能接受自己的重开提议', for: fromName });
      return outgoing;
    }
    const proposer = seatOf(proposal.by);
    if (!proposer) {
      outgoing.push({ t: 'error', msg: '提议者已不在房间内', for: fromName });
      return outgoing;
    }
    const kind = proposal.kind;
    const winner = state.status.winner;
    state.rematchProposal = null;
    outgoing.push({ t: 'rematch_accepted' });
    outgoing.push(...startNewGame(kind, winner));
    return outgoing;
  }

  function handleRematchDecline(fromName) {
    const outgoing = [...maybeExpireProposal()];
    const color = colorOf(fromName);
    if (color === null) {
      outgoing.push({ t: 'error', msg: '观战者不能拒绝重开', for: fromName });
      return outgoing;
    }
    const proposal = state.rematchProposal;
    if (!proposal) {
      outgoing.push({ t: 'error', msg: '没有待确认的重开提议', for: fromName });
      return outgoing;
    }
    if (proposal.by === fromName) {
      outgoing.push({ t: 'error', msg: '不能拒绝自己的重开提议', for: fromName });
      return outgoing;
    }
    state.rematchProposal = null;
    outgoing.push({ t: 'rematch_declined', by: fromName });
    return outgoing;
  }

  /**
   * 同意后开新局：对局中重开座位/颜色不变；终局后再来一把赢者执先行色
   * （和棋或作废则换先）。广播 system + 全量 state + players。
   * （旧 DO 还会逐个重发 joined；MQTT 下加入者从 state 的 players 里认自己的颜色，不用 joined。）
   */
  function startNewGame(kind, winner) {
    if (kind === 'postgame') {
      applyRematchColors(game, state.seats, winner);
    }
    state.gameState = createGameState(game, size, mod);
    state.history = [];
    state.status = mod.status(state.gameState);
    const text = kind === 'midgame'
      ? '双方同意重开，新的一局开始'
      : winner !== null && winner !== 'draw'
        ? '双方同意再来一把，新的一局开始，赢者先行'
        : '双方同意再来一把，新的一局开始，换先';
    return [
      { t: 'system', text },
      stateMessage(),
      playersMessage(),
    ];
  }

  /**
   * 干净离开：座位立即释放（不走 60 秒断线宽限），对方收到 player_left；
   * 进行中的对局作废（不判胜负，winner 为 null）。
   */
  function handleLeave(fromName) {
    const outgoing = [...maybeExpireProposal()];
    const color = colorOf(fromName);
    if (color === null) {
      const before = state.spectators.length;
      state.spectators = state.spectators.filter((s) => s.name !== fromName);
      if (state.spectators.length !== before) outgoing.push(playersMessage());
      return outgoing;
    }
    const idx = state.seats.findIndex((s) => s.name === fromName);
    if (idx === -1) return outgoing;
    state.seats.splice(idx, 1);
    const hadProposal = state.rematchProposal !== null;
    state.rematchProposal = null;
    const wasPlaying = state.status.phase === 'playing';
    if (wasPlaying) {
      state.status = { phase: 'finished', winner: null, reason: `${fromName} 离开了房间，对局作废` };
    }
    outgoing.push({ t: 'player_left', name: fromName });
    outgoing.push({ t: 'system', text: `${fromName} 离开了房间` });
    if (hadProposal) outgoing.push({ t: 'rematch_declined', by: fromName });
    if (wasPlaying) outgoing.push({ t: 'gameover', winner: null, reason: state.status.reason });
    outgoing.push(playersMessage());
    return outgoing;
  }

  /**
   * 处理一条客户端请求（经 MQTT 主题收到、且本端是房主引擎时调用）。
   * @param {string} fromName 发送方名字
   * @param {object} msg 请求消息
   * @returns {Array} 要广播的服务端消息（空数组表示无事可做）；调用方负责本地处理 + 广播。
   */
  function handleRequest(fromName, msg) {
    if (!msg || typeof msg.t !== 'string') {
      return [{ t: 'error', msg: '消息格式错误', for: fromName }];
    }
    switch (msg.t) {
      case 'move':
        return handleMove(fromName, msg.move, msg.seq);
      case 'chat':
        return handleChat(fromName, msg.text);
      case 'resign':
        return handleResign(fromName);
      case 'rematch_propose':
        return handleRematchPropose(fromName);
      case 'rematch_accept':
        return handleRematchAccept(fromName);
      case 'rematch_decline':
        return handleRematchDecline(fromName);
      case 'leave':
        return handleLeave(fromName);
      case 'resync':
        return [stateMessage(), playersMessage()];
      case 'rematch':
      case 'ready':
        // 旧重开投票流程已废弃：直接忽略。
        return [];
      default:
        return [{ t: 'error', msg: '未知消息类型', for: fromName }];
    }
  }

  /**
   * 标记某座位掉线（对方 presence 超时后调用）：座位保留 60 秒，
   * 凭同名 hello 可回座。返回 [players]（有变化时）。
   */
  function markDisconnected(name, now) {
    const seat = seatOf(name);
    if (seat && seat.connected) {
      seat.connected = false;
      seat.disconnectedAt = now;
      return [playersMessage()];
    }
    const before = state.spectators.length;
    state.spectators = state.spectators.filter((s) => s.name !== name);
    if (state.spectators.length !== before) return [playersMessage()];
    return [];
  }

  /**
   * 定时检查（房主每 5 秒调一次，代替旧 DO 的闹钟）：
   * 1. 重开提议过期（60 秒无人回应自动作废）；
   * 2. 掉线判负（仅进行中的对局）：掉线超 60 秒且对方在线，判对方胜。
   */
  function tick(now) {
    const outgoing = [...maybeExpireProposal()];
    if (state.status.phase === 'playing') {
      for (const seat of state.seats) {
        if (seat.connected || seat.disconnectedAt === null) continue;
        if (now - seat.disconnectedAt < RECONNECT_MS) continue;
        const opponent = state.seats.find((s) => s.color !== seat.color);
        if (!opponent || !opponent.connected) continue; // 双方都掉线不判
        state.status = { phase: 'finished', winner: opponent.color, reason: '对方掉线超时' };
        if (state.rematchProposal) {
          state.rematchProposal = null;
          outgoing.push({ t: 'rematch_expired' });
        }
        outgoing.push({ t: 'system', text: `${seat.name} 掉线超时` });
        outgoing.push({ t: 'gameover', winner: opponent.color, reason: state.status.reason });
        break;
      }
    }
    return outgoing;
  }

  /** 当前状态快照（供房主接管时重建引擎、或测试断言）。 */
  function snapshot() {
    return {
      gameState: state.gameState,
      history: [...state.history],
      chat: [...state.chat],
      seats: state.seats.map((s) => ({ ...s })),
      spectators: state.spectators.map((s) => ({ ...s })),
      status: { ...state.status },
      rematchProposal: state.rematchProposal ? { ...state.rematchProposal } : null,
    };
  }

  return {
    get game() { return game; },
    get size() { return size; },
    seatPlayer,
    handleRequest,
    markDisconnected,
    tick,
    getStateMessage: stateMessage,
    getPlayersMessage: playersMessage,
    snapshot,
  };
}
