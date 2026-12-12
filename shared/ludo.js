// 飞行棋：双人版（红方先行，黄方后行），每方 4 架飞机
// 纯 ES Module，零依赖、无 Node API，浏览器与 Worker 可直接 import
// 状态：{ turn, dice, planes: { red: [4], yellow: [4] }, moveCount, winner, lastMove, rngState }
//   dice: null = 待掷骰；1..6 = 已掷出、待选飞机移动
//   飞机位置（相对本方进度）：-1 基地，0..50 公共轨道（0 为本方起飞点），
//   51..55 本方终点跑道，56 到达终点（完成）
// 着法：{ roll: true } 掷骰 / { plane: 0..3 } 移动该飞机 / { pass: true } 无子可走跳过
//
// 棋盘约定（本站约定，规则自洽即可）：
// - 公共轨道共 52 格，红方入口在绝对位置 0，黄方入口在 26；
//   相对进度 p 的绝对位置 = (入口偏移 + p) % 52（见 absoluteCell）。
// - 安全格（绝对位置）：{0, 8, 13, 21, 26, 34, 39, 47}——双方入口格
//   （0、26）加每 13 格一个的星格，落在这里不会被吃。
// - 同色格跳跃：落点相对进度 p 满足 p % 4 == 0 且 4 <= p <= 48 时，
//   沿轨道再前进 4 格（p=48 时跳到 52，即跳进终点跑道，允许）。
//   起飞落到进度 0 不触发跳跃。
// - 飞线：落点相对进度恰为 18（本方飞线入口）时，直接飞到相对进度 30
//   （跨过棋盘中心）。18 不是 4 的倍数，与同色跳不冲突。
// - 跳跃/飞线只触发一次、不连锁，且只在最终落点判定吃子
//   （跳跃/飞线的出发格不吃子，最终落点可吃子）。
// - 掷出 6：移动（或无子可走 pass）后额外再掷一次，turn 不变。
// - 终点需刚好到达：进度 + 点数 > 56 的飞机不可选。

export const TRACK_LENGTH = 52;
export const SAFE_CELLS = [0, 8, 13, 21, 26, 34, 39, 47];
export const START_OFFSET = { red: 0, yellow: 26 };
export const FINISH = 56; // 到达终点的进度值
export const FLY_FROM = 18; // 飞线入口（相对进度）
export const FLY_TO = 30; // 飞线落点（相对进度）

const SAFE_SET = new Set(SAFE_CELLS);

function otherTurn(turn) {
  return turn === 'red' ? 'yellow' : 'red';
}

// 相对进度 -> 公共轨道绝对位置；基地/终点跑道/终点返回 null
export function absoluteCell(color, progress) {
  if (!Number.isInteger(progress) || progress < 0 || progress > 50) return null;
  return (START_OFFSET[color] + progress) % TRACK_LENGTH;
}

// 创建新对局：options.seed 初始化掷骰随机状态（房主广播 state 后双方骰子一致）
export function createGame(options = {}) {
  const seed = Number.isInteger(options.seed) ? options.seed : Date.now();
  return {
    turn: 'red',
    dice: null,
    planes: { red: [-1, -1, -1, -1], yellow: [-1, -1, -1, -1] },
    moveCount: 0,
    winner: null,
    lastMove: null,
    rngState: seed & 0x7fffffff,
  };
}

// 确定性掷骰：LCG 推进 rngState，取高位算点数
// （低位取模会退化：1103515245 与 12345 对 6 取模后点数只剩 1/4 两种）
function rollDice(rngState) {
  const next = (Math.imul(rngState, 1103515245) + 12345) & 0x7fffffff;
  return { rngState: next, dice: ((next >>> 16) % 6) + 1 };
}

// 该飞机在当前点数下能否移动
function canMovePlane(state, i) {
  const p = state.planes[state.turn][i];
  if (p === FINISH) return false;
  if (p === -1) return state.dice === 6; // 基地起飞需掷 6
  return p + state.dice <= FINISH; // 终点需刚好到达，超出不可走
}

export function legalMoves(state) {
  if (state.winner) return [];
  if (state.dice === null) return [{ roll: true }];
  const moves = [];
  for (let i = 0; i < 4; i++) {
    if (canMovePlane(state, i)) moves.push({ plane: i });
  }
  return moves.length > 0 ? moves : [{ pass: true }];
}

// 计算飞机移动后的最终落点（含同色跳/飞线，只触发一次）
function resolveLanding(from, dice) {
  if (from === -1) return { to: 0, jumped: false, flew: false, takeoff: true };
  let to = from + dice;
  if (to === FLY_FROM) return { to: FLY_TO, jumped: false, flew: true, takeoff: false };
  if (to >= 4 && to <= 48 && to % 4 === 0) {
    return { to: to + 4, jumped: true, flew: false, takeoff: false };
  }
  return { to, jumped: false, flew: false, takeoff: false };
}

function clonePlanes(planes) {
  return { red: planes.red.slice(), yellow: planes.yellow.slice() };
}

export function applyMove(state, move) {
  const events = {
    winner: null, reason: '', dice: state.dice,
    capture: false, captured: [], extraTurn: false,
  };
  const illegal = () => ({ state, events: { ...events, illegal: true, reason: '非法着法' } });
  if (state.winner || !move || typeof move !== 'object') return illegal();

  // 掷骰：写入 dice，turn 不变
  if (move.roll) {
    if (state.dice !== null) return illegal();
    const r = rollDice(state.rngState);
    events.dice = r.dice;
    return {
      state: {
        ...state,
        dice: r.dice,
        rngState: r.rngState,
        moveCount: state.moveCount + 1,
        lastMove: { roll: true, dice: r.dice },
      },
      events,
    };
  }

  // 以下着法都要求已掷骰
  if (state.dice === null) return illegal();
  const dice = state.dice;
  const extraTurn = dice === 6;
  events.extraTurn = extraTurn;
  const nextTurn = extraTurn ? state.turn : otherTurn(state.turn);

  // 无子可走跳过（掷 6 仍额外再掷）
  if (move.pass) {
    const hasMove = [0, 1, 2, 3].some((i) => canMovePlane(state, i));
    if (hasMove) return illegal();
    return {
      state: {
        ...state,
        dice: null,
        turn: nextTurn,
        moveCount: state.moveCount + 1,
        lastMove: { pass: true, dice },
      },
      events,
    };
  }

  // 移动飞机
  const i = move.plane;
  if (!Number.isInteger(i) || i < 0 || i > 3 || !canMovePlane(state, i)) return illegal();
  const color = state.turn;
  const opp = otherTurn(color);
  const from = state.planes[color][i];
  const { to, jumped, flew, takeoff } = resolveLanding(from, dice);
  const planes = clonePlanes(state.planes);
  planes[color][i] = to;

  // 最终落点吃子：同绝对格的对方飞机回基地，安全格不吃
  const abs = absoluteCell(color, to);
  if (abs !== null && !SAFE_SET.has(abs)) {
    for (let j = 0; j < 4; j++) {
      if (absoluteCell(opp, planes[opp][j]) === abs) {
        planes[opp][j] = -1;
        events.captured.push({ color: opp, plane: j });
      }
    }
  }
  events.capture = events.captured.length > 0;
  events.plane = i;
  events.from = from;
  events.to = to;
  events.jumped = jumped;
  events.flew = flew;
  events.takeoff = takeoff;
  events.finishedPlane = to === FINISH;

  let winner = null;
  let reason = '';
  if (planes[color].every((p) => p === FINISH)) {
    winner = color;
    reason = color === 'red' ? '红方四架飞机全部到达终点获胜' : '黄方四架飞机全部到达终点获胜';
  }
  events.winner = winner;
  events.reason = reason;
  if (winner) events.extraTurn = false;

  return {
    state: {
      ...state,
      planes,
      dice: null,
      turn: winner ? color : nextTurn,
      moveCount: state.moveCount + 1,
      winner,
      lastMove: { plane: i, from, to, dice },
    },
    events,
  };
}

export function status(state) {
  if (state.winner) {
    return {
      phase: 'finished',
      winner: state.winner,
      reason: state.winner === 'red'
        ? '红方四架飞机全部到达终点获胜'
        : '黄方四架飞机全部到达终点获胜',
    };
  }
  return { phase: 'playing', winner: null, reason: '' };
}

export function moveToString(move) {
  if (!move || typeof move !== 'object') return '';
  if (move.roll) return '掷骰';
  if (move.pass) return '跳过';
  if (Number.isInteger(move.plane) && move.plane >= 0 && move.plane <= 3) {
    return `飞机${move.plane + 1}`;
  }
  return '';
}

export function parseMove(str) {
  if (typeof str !== 'string') return null;
  const s = str.trim();
  if (s === 'roll' || s === '掷骰') return { roll: true };
  if (s === 'pass' || s === '跳过') return { pass: true };
  let m = /^plane:([0-3])$/.exec(s);
  if (m) return { plane: Number(m[1]) };
  m = /^飞机([1-4])$/.exec(s);
  if (m) return { plane: Number(m[1]) - 1 };
  return null;
}

// ---------- AI ----------

// 某架在轨道上的飞机是否处于对方下回合可吃范围（对方在其后 1..6 格）
function isThreatened(state, color, progress) {
  const abs = absoluteCell(color, progress);
  if (abs === null || SAFE_SET.has(abs)) return false;
  const opp = otherTurn(color);
  return state.planes[opp].some((q) => {
    const oppAbs = absoluteCell(opp, q);
    if (oppAbs === null) return false;
    const dist = (abs - oppAbs + TRACK_LENGTH) % TRACK_LENGTH;
    return dist >= 1 && dist <= 6;
  });
}

// 移动某架飞机的启发式打分：吃子 > 到终点 > 起飞 > 飞线 > 进跑道 > 安全格 > 推进
function scorePlaneMove(state, i, withRisk) {
  const color = state.turn;
  const opp = otherTurn(color);
  const from = state.planes[color][i];
  const { to, jumped, flew, takeoff } = resolveLanding(from, state.dice);
  let score = to * 0.3; // 略偏向推进靠前的飞机
  const abs = absoluteCell(color, to);
  if (abs !== null && !SAFE_SET.has(abs)) {
    const victims = state.planes[opp].filter((q) => absoluteCell(opp, q) === abs);
    for (const q of victims) score += 100 + q * 0.5; // 吃子（越靠前越值钱）
  }
  if (to === FINISH) score += 80;
  if (takeoff) score += 60;
  if (flew) score += 45;
  if (from <= 50 && to >= 51 && to < FINISH) score += 50; // 进终点跑道（安全了）
  if (abs !== null && SAFE_SET.has(abs)) score += 35; // 落安全格
  if (jumped) score += 25;
  // 原地正被追、这步能逃掉：加分
  if (from >= 0 && isThreatened(state, color, from) && !isThreatened(state, color, to)) {
    score += 30;
  }
  // L5：落点会被对方下回合吃掉的风险扣分（吃子收益已计入时仍扣，净值决定）
  if (withRisk && isThreatened(state, color, to)) score -= 55;
  return score;
}

export function aiMove(state, level = 2) {
  if (state.winner) return null;
  if (state.dice === null) return { roll: true };
  const movable = [0, 1, 2, 3].filter((i) => canMovePlane(state, i));
  if (movable.length === 0) return { pass: true };
  const lv = Math.max(1, Math.min(5, level | 0));
  if (lv === 1) {
    // 拉完了：纯随机选一架
    return { plane: movable[(Math.random() * movable.length) | 0] };
  }
  const noise = lv === 2 ? 40 : lv === 3 ? 15 : 0;
  let best = movable[0];
  let bestScore = -Infinity;
  for (const i of movable) {
    const s = scorePlaneMove(state, i, lv === 5) + (noise ? Math.random() * noise : 0);
    if (s > bestScore) {
      bestScore = s;
      best = i;
    }
  }
  return { plane: best };
}
