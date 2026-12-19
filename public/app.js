// app.js —— SPA 入口：首页 / 房间 / 教程三视图，联机 WS 接线 + 人机对战
// 联机协议以 CONTRACT.md 为准；后端未就绪时人机与教程仍可离线使用。

import { sound } from './sound.js';
import { createBoard, ludoPlaneXY } from './boards.js';
import { initAiChat } from './ai-chat.js';
import { initMusic } from './music.js?v=20261219a';
import { initDailyQuote } from './quotes.js';
import { showGameOverSplash, preloadGameOverImg } from './gameover-splash.js';
import { startHomeFx, stopHomeFx, getAiStone, clearAiStone } from './home-fx.js?v=20261219a';
import { coverReveal, coverThen, startFlash, revealOnly } from './transition.js?v=20261219a';
import { RoomChannel, MQTT_BROKER_CN } from './mqtt-room.js';
import { createHostEngine } from './room-host.js';
import {
  loadShared, TUTORIALS, lessonsFor, createTutorialRunner,
  isLessonDone, GAME_NAMES,
} from './tutorial.js';
import {
  scenariosFor, isScenarioDone, createScenarioRunner,
} from './scenarios.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const NAME_KEY = 'obg_name';
const COLOR_LABEL = { black: '黑方', white: '白方', red: '红方', yellow: '黄方', draw: '和棋' };

// AI 难度 5 档（从易到难，名字固定，见 .contract-frontend.md）
const AI_LEVEL_NAMES = { 1: '拉完了', 2: 'NPC', 3: '人上人', 4: '顶级', 5: '夯' };
// 棋盘大小“小 / 中 / 大”映射；象棋固定标准棋盘，不提供选择
const BOARD_SIZE_OPTIONS = {
  go: [['小', 9], ['中', 13], ['大', 19]],
  gomoku: [['小', 9], ['中', 13], ['大', 15]],
  xiangqi: null, tictactoe: null, chess: null, checkers: null, ludo: null,
};
const DEFAULT_AI_SIZE = { go: 13, gomoku: 15, xiangqi: 9, tictactoe: 3, chess: 8, checkers: 8, ludo: 15 };
const DEFAULT_MATCH_SIZE = { go: 9, gomoku: 15, xiangqi: 9, tictactoe: 3, chess: 8, checkers: 8, ludo: 15 };
function sizeLabel(game, size) {
  if (game === 'go' || game === 'gomoku') return size ? `${size} 路` : '';
  return '标准棋盘';
}
function playersCount(room) {
  // 后端列表里的 players 可能是数组也可能是人数数字，两边都兼容
  if (Array.isArray(room.players)) return room.players.length;
  if (typeof room.players === 'number') return room.players;
  return 0;
}

// ---------- 昵称 ----------
const RANDOM_NAME_WORDS = ['老叟戏顽童', '老鼠洗完头', '我就炸鱼你气不气', '张雪峰老师', '棋吧'];
function randomName() {
  const word = RANDOM_NAME_WORDS[Math.floor(Math.random() * RANDOM_NAME_WORDS.length)];
  return word + String(Math.floor(1000 + Math.random() * 9000));
}
function getNickname() {
  try { return localStorage.getItem(NAME_KEY) || ''; } catch (e) { return ''; }
}
function setNickname(name) {
  try { localStorage.setItem(NAME_KEY, name); } catch (e) {}
  const el = $('#nickname-display');
  if (el) el.textContent = '你好，' + name;
}

// ---------- 提示 ----------
function toast(msg, ms = 2600) {
  const root = $('#toast-root');
  if (!root) return;
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  root.appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, ms);
}

// ---------- 视图切换 ----------
const VIEWS = ['home', 'room', 'tutorial'];
let currentView = null;
function showView(name) {
  const prev = currentView;
  currentView = name;
  for (const v of VIEWS) {
    const el = $('#view-' + v);
    if (el) el.classList.toggle('active', v === name);
  }
  window.scrollTo({ top: 0 });
  // 首页互动层（篆书滚动背景 + 墨迹/涟漪/倾斜，home-fx.js）只在首页跑。
  // 函数/圆锥曲线背景已按用户要求去掉（math-bg.js 不再引用）。
  if (name === 'home') startHomeFx();
  else stopHomeFx();
  // 开局进房间 / 打开教程：篆书幕布盖一下再扫开揭晓（transition.js）。
  // 视图与数据已同步切好，幕布只是视觉层，不延迟任何逻辑。
  if (prev && prev !== name && (name === 'room' || name === 'tutorial')) coverReveal();
  // 回到首页立即刷新一次服务器区：只靠 15 秒定时刷新的话，刚建好的房 / 刚离开的房
  // 在列表里会滞留一会儿才变，看着像“服务器区不自动刷新”。
  if (name === 'home') void refreshLobby(false);
}

// ---------- 连接状态 ----------
// status: 'online' | 'connecting' | 'reconnecting' | 'offline'；
// 'reconnecting' 复用金色闪烁的 connecting 圆点样式。
function setConn(status, text) {
  const dot = $('#conn-dot');
  const label = $('#conn-text');
  if (dot) dot.className = 'conn-dot ' + (status === 'reconnecting' ? 'connecting' : status);
  if (label) label.textContent = text;
}

// ---------- 对话框 ----------
function showModal(html) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="modal-mask"><div class="modal">${html}</div></div>`;
  root.hidden = false;
  return root.querySelector('.modal');
}
function closeModal() {
  const root = $('#modal-root');
  root.hidden = true;
  root.innerHTML = '';
}

// ---------- 昵称弹窗 ----------
function askNickname() {
  const current = getNickname();
  const modal = showModal(`
    <h3>给自己起个昵称</h3>
    <p class="muted">昵称会显示给对手和聊天栏里，保存在本机浏览器。</p>
    <input id="input-nickname" maxlength="16" placeholder="例如：老叟戏顽童9527" value="${current.replace(/"/g, '&quot;')}">
    <div class="modal-actions">
      <button class="btn" id="btn-random-name">随机一个</button>
      <button class="btn primary" id="btn-save-name">确定</button>
    </div>`);
  const input = modal.querySelector('#input-nickname');
  input.focus();
  input.select();
  const save = () => {
    const name = (input.value.trim() || randomName()).slice(0, 16);
    setNickname(name);
    closeModal();
  };
  modal.querySelector('#btn-save-name').addEventListener('click', save);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
  modal.querySelector('#btn-random-name').addEventListener('click', () => {
    input.value = randomName();
    input.focus();
  });
}

// ---------- 会话状态 ----------
const session = {
  mode: null, // 'online' | 'ai'
  game: null,
  size: 9,
  roomId: null,
  code: null,
  roomName: null,
  /** MQTT 房间频道（代替旧 session.ws；实时对局走 broker-cn 国内节点） */
  channel: null,
  /** 房主引擎（本端是房主时才有；代替旧 Room DO 的服务端权威） */
  engine: null,
  /** 本端是否在跑房主引擎 */
  amRunner: false,
  /** join/create 响应里的 MQTT 接入信息 */
  broker: null,
  topic: null,
  roomSecret: null,
  /** join/create 响应里的预留座位（匹配建房的双方） */
  joinSeats: [],
  /** 房主选举：本端 hello 的时间戳（先到的当房主引擎） */
  helloAt: 0,
  /** 房主选举窗口截止时间（窗口内没收到 state 就自己当房主引擎） */
  electionUntil: 0,
  /** 对端最后一次 presence 的时间（名字 -> 时间戳；15 秒无声判掉线） */
  peerLastSeen: {},
  /** 对端 clientId -> { name, lastSeen }（房主引擎运行者的在线判断用） */
  peerClients: {},
  /** 房主上次广播全量 state 的时间（每 30 秒一次，兜底丢消息） */
  lastStateSyncAt: 0,
  /** join/create 响应原样保存（断线重连时用它重新连接） */
  joinInfo: null,
  /** 当前房主引擎运行者的 clientId（state.room.runner.id；接管判断用） */
  runnerId: null,
  /** 当前房主引擎运行者的当选时间（state.room.runner.since） */
  runnerSince: 0,
  matchWs: null,
  myColor: null,
  spectating: false,
  players: [],
  state: null,
  history: [],
  chat: [],
  status: null,
  selected: null,
  mod: null,
  ai: null, // { level, humanColor, aiColor, states: [], moves: [], thinking: false }
  reconnectAttempts: 0,
  shouldReconnect: false,
  over: false,
  /** 本标签页入房时用的名字（localStorage 的昵称多标签页共用，不能用它判“你”） */
  myName: null,
  /** 本方是否已投票重开（旧投票流程已废弃，见 rematchProposal） */
  rematchVoted: false,
  rematchPending: [],
  /** 新重开协议：对方/我方发起的待确认提议 { by, kind: 'midgame'|'postgame' }，无提议为 null */
  rematchProposal: null,
  /** 对方同意重开后、等服务端新 state 期间为 true；新 state 到达后若是终局后重开，提示“赢者先行” */
  rematchAccepted: false,
  /** 房主名字（state.room.host，第一个入座者；房主离开后另一人接任） */
  host: null,
  /** 乐观落子：{ seq, move, prevState, prevHistoryLen, prevLastMove }，服务端确认前有效 */
  pendingMove: null,
  /** 落子序号（自增整数，随 { t:'move', move, seq } 发给服务端） */
  moveSeq: 0,
  /** PK splash 本局是否已播过（每局只播一次） */
  pkShown: false,
  /** 上一局的胜者（终局后重开时提示“赢者先行”用） */
  lastWinner: null,
  /** 手机端聊天未读数（当前 tab 不是聊天时收到对方消息累加） */
  chatUnread: 0,
  /** 对方主动离开的名字（player_left 到过）；作废标记（gameover winner null 且原因为离开） */
  opponentLeft: null,
  abandoned: false,
  /** AI 指点推荐点 [{x,y}]（仅人机模式，落子/悔棋/终局后清除） */
  suggest: null,
};

let board = null; // createBoard 实例
let lastMove = null;
let myTurnNotified = false;
// 待清理的定时器句柄（离开房间时必须清掉，否则残留回调会把视图切回房间，见 .contract-frontend.md）
let aiTimerId = null;
let reconnectTimerId = null;
let lobbyTimerId = null;
let ackTimerId = null; // 乐观落子等 move_ack 的超时定时器
let presenceTimerId = null; // 在房 presence 上报（每 15 秒向 Worker 报一次到场）
let engineTickTimerId = null; // 房主引擎定时检查（每 5 秒：提议过期、掉线判负、presence 超时）
let electionTimerId = null; // 房主选举窗口定时器

// ---------- 棋盘 ----------
function ensureBoard() {
  if (board) return board;
  const canvas = $('#board-canvas');
  board = createBoard(canvas, {
    game: session.game,
    size: session.size,
    onPoint: handleBoardPoint,
  });
  return board;
}

function turnOf(state, game) {
  if (!state) return null;
  if (state.turn) return state.turn;
  if (state.current) return state.current;
  if (typeof state.moveCount === 'number') {
    if (game === 'xiangqi') return state.moveCount % 2 === 0 ? 'red' : 'black';
    return state.moveCount % 2 === 0 ? 'black' : 'white';
  }
  return null;
}

function isMyTurn() {
  if (!session.state || !session.myColor) return false;
  return turnOf(session.state, session.game) === session.myColor;
}

function turnColorOf(state) {
  return turnOf(state, session.game);
}

function syncBoard(meta = {}) {
  if (!board || !session.state) return;
  const turn = turnColorOf(session.state);
  // 注意：象棋的 session.selected 是 [x, y] 数组、lastMove 是 { from:[x,y], to:[x,y] }，
  // 而 boards.js 要的是 {x, y} 对象——这里统一转成对象再传，
  // 否则选中光环会画到 NaN 坐标上（不显示）、最后一手标记也会丢。
  const selected = session.selected
    ? (Array.isArray(session.selected)
      ? { x: session.selected[0], y: session.selected[1] }
      : session.selected)
    : null;
  const lm = lastMove && lastMove.to
    ? (Array.isArray(lastMove.to) ? { x: lastMove.to[0], y: lastMove.to[1] } : lastMove.to)
    : lastMove;
  board.setState(session.state, {
    lastMove: lm,
    selected,
    myTurn: isMyTurn() && !session.over,
    interactive: !session.spectating && !session.over,
    turnColor: turn,
    // 乐观落子 pending 样式：服务端确认前半透明 + 虚线圈（boards.js 画）。
    pending: pendingVisual(),
    // 提示点默认清空：boards.js 的 setState 是 Object.assign 合并，不传 hints
    // 会保留上一次的提示点——走子后旧提示点会残留在棋盘上。
    hints: [],
    // AI 指点推荐点随 session 走，清除时置 null 即可。
    suggest: session.suggest || null,
    movable: ludoMovablePoints(),
    winLine: session.state.winLine || null,
    ...meta,
  });
}

/** 把 session.pendingMove 转成 boards.js 能画的 pending 形状；无 pending 返回 null。 */
function pendingVisual() {
  const p = session.pendingMove;
  if (!p || !p.move) return null;
  if (p.move.pass || p.move.roll || typeof p.move.plane === 'number') return null;
  if (session.game === 'checkers') {
    const end = p.move.path && p.move.path[p.move.path.length - 1];
    return end ? { x: end[0], y: end[1], color: session.myColor } : null;
  }
  if (session.game === 'xiangqi' || session.game === 'chess') {
    const to = p.move.to;
    if (!to) return null;
    const piece = session.state && session.state.board
      ? session.state.board[to[1] * boardWidth() + to[0]]
      : null;
    // 注意：乐观应用后的 state 里棋子已在 to 处，pending 只画虚线圈标记即可；
    // 这里仍传 piece，boards.js 会跳过已在该点的棋子、只画圈。
    return { x: to[0], y: to[1], piece: piece || { t: 'P', c: session.myColor } };
  }
  return { x: p.move.x, y: p.move.y, color: session.myColor };
}

// ---------- 着法记录 ----------
function moveLabel(move) {
  if (!move) return '';
  try {
    if (session.mod && session.mod.moveToString) return session.mod.moveToString(move);
  } catch (e) {}
  if (move.pass) return '停一手';
  if (move.from) return `(${move.from[0]},${move.from[1]})→(${move.to[0]},${move.to[1]})`;
  return `(${move.x},${move.y})`;
}

function renderHistory() {
  const list = $('#moves-list');
  if (!list) return;
  list.innerHTML = session.history.map((m, i) =>
    `<li class="${i === session.history.length - 1 ? 'latest' : ''}">
      <span class="move-no">${i + 1}</span>
      <span class="move-text">${escapeHtml(moveLabel(m))}</span>
    </li>`).join('') || '<li class="empty">暂无着法</li>';
  list.scrollTop = list.scrollHeight;
  const count = $('#moves-count');
  if (count) count.textContent = `共 ${session.history.length} 手`;
}

// ---------- 双方信息 ----------
function renderPlayers() {
  const box = $('#players-box');
  if (!box) return;
  const turn = turnOf(session.state, session.game);
  const mk = (p, fallbackName) => {
    const name = p ? p.name : fallbackName;
    const color = p ? p.color : null;
    const isMe = p && p.name === (session.myName || getNickname()) && !session.spectating;
    const isTurn = color && turn === color && !session.over;
    const conn = p ? (p.connected === false ? '已断线' : '在线') : '等待加入';
    return `<div class="player ${isTurn ? 'turn' : ''} ${isMe ? 'me' : ''}">
      <span class="piece-dot ${color || 'empty'}"></span>
      <span class="player-name">${escapeHtml(name)}${isMe ? '（你）' : ''}</span>
      <span class="player-meta">${color ? COLOR_LABEL[color] + ' · ' : ''}${conn}</span>
    </div>`;
  };
  if (session.mode === 'ai') {
    const human = { name: session.myName || getNickname(), color: session.ai.humanColor, connected: true };
    const aiName = '电脑·' + (AI_LEVEL_NAMES[session.ai.level] || '');
    const ai = { name: aiName, color: session.ai.aiColor, connected: true };
    const first = session.ai.humanColor === firstColor(session.game) ? human : ai;
    const second = first === human ? ai : human;
    box.innerHTML = mk(first) + mk(second);
  } else {
    const first = session.players[0];
    const second = session.players[1];
    box.innerHTML = mk(first, '等待对手…') + mk(second, '等待对手…');
  }
}

const FIRST_COLORS_APP = {
  gomoku: ['black', 'white'], xiangqi: ['red', 'black'], go: ['black', 'white'],
  tictactoe: ['black', 'white'], chess: ['white', 'black'],
  checkers: ['black', 'white'], ludo: ['red', 'yellow'],
};
function firstColor(game) {
  return (FIRST_COLORS_APP[game] || ['black', 'white'])[0];
}
function otherColor(game, color) {
  const [a, b] = FIRST_COLORS_APP[game] || ['black', 'white'];
  return color === a ? b : a;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// ---------- 聊天 ----------
function addChatMsg({ name, text, ts, system }) {
  const log = $('#chat-log');
  if (!log) return;
  // 手机端未读角标：当前 tab 不是聊天、且是对方发来的普通消息时累加；
  // 系统消息不计。切到聊天 tab 时清零（见 setRoomTab）。
  if (!system && name && name !== (session.myName || getNickname())
    && session.mode === 'online'
    && $('#view-room') && $('#view-room').dataset.tab !== 'chat') {
    session.chatUnread += 1;
    renderChatBadge();
  }
  const time = ts ? new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : '';
  const div = document.createElement('div');
  div.className = 'chat-msg' + (system ? ' system' : '') + (name === (session.myName || getNickname()) ? ' mine' : '');
  div.innerHTML = system
    ? `<span class="chat-text">${escapeHtml(text)}</span>`
    : `<div class="chat-head"><span class="chat-name">${escapeHtml(name)}</span><span class="chat-time">${time}</span></div>
       <div class="chat-text">${escapeHtml(text)}</div>`;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
}

function sendChat() {
  const input = $('#chat-input');
  const text = input.value.trim();
  if (!text) return;
  if (text.length > 200) { toast('聊天消息最多 200 字'); return; }
  if (session.mode === 'ai') { toast('人机对战暂不支持聊天'); return; }
  if (!publishRoom({ t: 'chat', name: session.myName, text: text.slice(0, 200) })) {
    toast('未连接到房间，消息发不出去');
    return;
  }
  input.value = '';
}

/** 是否房主（state.room.host；旧后端没给 host 时回落为第一个入座者）。 */
function isHost() {
  const host = session.host
    || ((session.players || [])[0] && (session.players || [])[0].name);
  return !!host && host === session.myName;
}

/** 重开按钮显隐：对局中只有房主看到“重开一局”；终局后任一方看到“再来一局”。 */
function renderRematchButtons() {
  const mid = $('#btn-rematch-midgame');
  const post = $('#btn-rematch');
  if (!mid || !post) return;
  if (session.mode === 'ai') {
    mid.style.display = 'none';
    post.style.display = '';
    return;
  }
  if (session.mode !== 'online') {
    mid.style.display = 'none';
    return;
  }
  mid.style.display = (!session.over && isHost()) ? '' : 'none';
  post.style.display = session.over ? '' : 'none';
}

// ---------- 回合横幅 / 遮罩 ----------
// ---------- 飞行棋骰子 ----------
function ludoMovablePoints() {
  if (session.game !== 'ludo' || !session.state || !session.mod || session.over) return null;
  if (!isMyTurn() || session.state.dice == null) return null;
  try {
    const planes = session.state.planes[session.myColor] || [];
    return session.mod.legalMoves(session.state)
      .filter((m) => typeof m.plane === 'number')
      .map((m) => ludoPlaneXY(session.myColor, planes[m.plane], m.plane));
  } catch (e) { return null; }
}

function renderDiceBtn() {
  const btn = $('#btn-dice');
  if (!btn || session.game !== 'ludo') return;
  const st = session.state;
  if (!st || session.over) { btn.textContent = '🎲 掷骰'; btn.disabled = true; return; }
  if (st.dice != null) {
    btn.textContent = `🎲 ${st.dice} 点`;
    btn.disabled = true;
  } else {
    btn.textContent = '🎲 掷骰';
    btn.disabled = !isMyTurn() || session.spectating
      || (session.mode === 'ai' && session.ai && session.ai.thinking);
  }
}

let autoPassKey = '';
function maybeAutoPass() {
  if (session.game !== 'ludo' || !session.state || !session.mod || session.over) return;
  if (!isMyTurn() || session.spectating || session.state.dice == null) return;
  let legal;
  try { legal = session.mod.legalMoves(session.state); } catch (e) { return; }
  if (!(legal.length === 1 && legal[0].pass)) return;
  const key = session.history.length + ':' + session.state.dice + ':' + session.myColor;
  if (autoPassKey === key) return;
  autoPassKey = key;
  toast(`掷出 ${session.state.dice} 点，没有飞机可走，自动跳过`);
  setTimeout(() => {
    if (session.game !== 'ludo' || session.over || !isMyTurn()) return;
    if (session.state.dice == null) return;
    submitMove({ pass: true });
  }, 900);
}

function renderTurnBanner() {
  renderGuideBtn(); // AI 指点按钮的可用状态跟回合走（仅人机模式显示）
  renderDiceBtn();
  maybeAutoPass();
  const banner = $('#turn-banner');
  if (!banner) return;
  renderRematchButtons(); // 对局中 / 终局后重开按钮的显隐都跟对局状态走
  if (session.over) {
    // 对局已结束：别把横幅藏起来——对方重进房间、或一方已投票重开时，
    // 这里要告诉玩家下一步该点什么，否则看着一盘终局棋盘会以为卡住了。
    if (session.mode !== 'online' || session.spectating || (session.players || []).length < 2) {
      banner.textContent = ''; banner.hidden = true; return;
    }
    const other = (session.players || []).find((p) => p.name !== (session.myName || getNickname()));
    banner.hidden = false;
    banner.classList.remove('your-turn');
    const prop = session.rematchProposal;
    if (prop && prop.by && prop.by !== (session.myName || getNickname())) {
      banner.textContent = '对方想再来一局，点「再来一局」同意';
    } else if (prop) {
      banner.textContent = '已发送重开请求，等对方确认';
    } else {
      banner.textContent = '对局已结束，点「再来一局」重开一局';
    }
    renderRematchButtons();
    return;
  }
  if (session.mode === 'ai' && session.ai && session.ai.thinking) {
    banner.hidden = false;
    banner.textContent = '电脑思考中…';
    return;
  }
  if (!session.state) { banner.hidden = true; return; }
  if (session.spectating) { banner.hidden = false; banner.textContent = '观战中'; return; }
  if (isMyTurn()) {
    banner.hidden = false;
    banner.textContent = session.game === 'ludo'
      ? (session.state.dice == null ? '轮到你了，点「掷骰」' : `掷出 ${session.state.dice} 点，点一架发光的飞机`)
      : '轮到你了';
    banner.classList.add('your-turn');
    if (!myTurnNotified) {
      myTurnNotified = true;
      sound.play('turn');
    }
  } else {
    banner.hidden = false;
    banner.textContent = '对方思考中…';
    banner.classList.remove('your-turn');
    myTurnNotified = false;
  }
}

function renderWaitingOverlay() {
  const overlay = $('#board-overlay');
  if (!overlay) return;
  if (session.mode === 'online' && session.players.length < 2 && !session.over) {
    overlay.hidden = false;
    overlay.innerHTML = `<div class="waiting-box">
      <div class="spinner"></div>
      <p>等待对手加入…</p>
      <p class="room-code-big">房间码：<b>${escapeHtml(session.code || '')}</b></p>
      <button class="btn" id="btn-copy-code-2">复制房间码</button>
    </div>`;
    const btn = overlay.querySelector('#btn-copy-code-2');
    if (btn) btn.addEventListener('click', copyRoomCode);
  } else {
    overlay.hidden = true;
    overlay.innerHTML = '';
  }
}

// ---------- 房间视图 ----------
function enterRoomView() {
  showView('room');
  $('#room-title').textContent = GAME_NAMES[session.game] +
    (session.game === 'go' || session.game === 'gomoku' ? `（${session.size} 路）` : '');
  const nameEl = $('#room-name');
  if (nameEl) nameEl.textContent = session.roomName || '';
  $('#room-code').textContent = session.code ? `房间码 ${session.code}` : '人机对战';
  $('#btn-copy-code').style.display = session.code ? '' : 'none';
  $('#btn-undo').style.display = session.mode === 'ai' ? '' : 'none';
  // AI 指点只在人机对战出现（真人对战不加，免得不公平）
  $('#btn-guide').style.display = session.mode === 'ai' ? '' : 'none';
  session.suggest = null;
  preloadGameOverImg(); // 终局动画图后台预热，结算时不用等下载
  $('#btn-pass').style.display = session.game === 'go' ? '' : 'none';
  $('#btn-dice').style.display = session.game === 'ludo' ? '' : 'none';
  $('#chat-input').disabled = session.mode === 'ai';
  $('#chat-input').placeholder = session.mode === 'ai' ? '人机模式暂不支持聊天' : '输入消息，Enter 发送（最多 200 字）';
  $('#chat-log').innerHTML = '';
  session.history = [];
  renderHistory();
  renderPlayers();
  renderTurnBanner();
  renderWaitingOverlay();
  setRoomTab('board');
  if (board) {
    board.setGame(session.game, session.size);
  }
  ensureBoard();
  syncBoard();
}

function renderChatBadge() {
  const badge = $('#chat-badge');
  if (!badge) return;
  if (session.chatUnread > 0) {
    badge.hidden = false;
    badge.textContent = session.chatUnread > 99 ? '99+' : String(session.chatUnread);
  } else {
    badge.hidden = true;
  }
}

function setRoomTab(tab) {
  const view = $('#view-room');
  if (view) view.dataset.tab = tab;
  $$('.mtab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  if (tab === 'chat') {
    session.chatUnread = 0;
    renderChatBadge();
  }
}

// ---------- PK splash（开局 VS 动效，1.5s 内，可点击跳过，每局只播一次） ----------
let pkSplashTimer = null;
function showPkSplash(nameA, nameB, gameLabel) {
  let splash = $('#pk-splash');
  if (!splash) {
    splash = document.createElement('div');
    splash.id = 'pk-splash';
    splash.className = 'pk-splash';
    document.body.appendChild(splash);
  }
  // 正在播就不重播：重复调用会重置 innerHTML 重启动画、叠加音效，看着像闪现多次。
  // 注意新建 div 的 hidden 默认为 false，不能用它判断是否在播，用 dataset 标记。
  if (splash.dataset.showing) return;
  splash.dataset.showing = '1';
  splash.innerHTML = `<div class="pk-box">
    <div class="pk-names">${escapeHtml(nameA)} ⚔ ${escapeHtml(nameB)}</div>
    <div class="pk-vs">VS</div>
    <div class="pk-game">${escapeHtml(gameLabel)}</div>
    <div class="pk-skip">点击跳过</div>
  </div>`;
  splash.hidden = false;
  sound.playClip('pk');
  const hide = () => {
    splash.hidden = true;
    delete splash.dataset.showing;
    splash.removeEventListener('click', hide);
    if (pkSplashTimer) { clearTimeout(pkSplashTimer); pkSplashTimer = null; }
  };
  splash.addEventListener('click', hide);
  pkSplashTimer = setTimeout(hide, 1500);
}

/** 真人对局：两人到齐、phase playing 且还没落子时播一次；人机：开局直接播。
 *  history>0 说明对局已在进行（重连/中途加入），不再补播 PK。 */
function maybePkSplash() {
  if (session.mode !== 'online' || session.pkShown) return;
  if (session.history && session.history.length > 0) return;
  if (!session.state || (session.state.phase && session.state.phase !== 'playing')) return;
  const players = session.players || [];
  if (players.length < 2) return;
  session.pkShown = true;
  const gameLabel = GAME_NAMES[session.game]
    + (session.game === 'go' || session.game === 'gomoku' ? ` · ${session.size} 路` : '');
  showPkSplash(players[0].name, players[1].name, gameLabel);
}

// ---------- 棋盘点按 ----------
function handleBoardPoint(x, y) {
  if (!session.state || session.over) return;
  if (session.spectating) { toast('观战中不能落子'); return; }
  if (!isMyTurn()) { toast('还没轮到你'); return; }

  if (session.game === 'xiangqi' || session.game === 'chess' || session.game === 'checkers') {
    handleSelectPoint(x, y);
    return;
  }
  if (session.game === 'ludo') {
    handleLudoPoint(x, y);
    return;
  }
  const move = { x, y };
  if (session.mode === 'ai') {
    applyLocalMove(move);
  } else {
    if (session.mod) {
      const legal = session.mod.legalMoves(session.state);
      if (!legal.some((m) => JSON.stringify(m) === JSON.stringify(move))) {
        sound.play('error');
        toast('这步不合法');
        return;
      }
    }
    sendMove(move);
  }
}

// 选子走子（象棋/国际象棋/跳棋）：点自己的子选中+提示，再点目标走子。
// 跳棋着法是 {path:[[x,y],...]}（连跳全路径），点终点取匹配路径（多条取最长吃子）。
// 国际象棋兵到底线弹升变选择（后/车/象/马）。
function boardWidth() {
  return session.game === 'xiangqi' ? 9 : 8;
}

function pieceAt(x, y) {
  if (session.game === 'checkers') {
    const pieces = session.state && session.state.pieces;
    if (!pieces) return null;
    for (const c of ['black', 'white']) {
      if ((pieces[c] || []).some(([q, r]) => q === x && r === y)) return { c };
    }
    return null;
  }
  const b = session.state && session.state.board;
  if (!b) return null;
  return b[y * boardWidth() + x] || null;
}

function submitMove(move) {
  session.selected = null;
  if (session.mode === 'ai') {
    applyLocalMove(move);
  } else {
    if (session.mod) {
      const legal = session.mod.legalMoves(session.state);
      if (!legal.some((m) => JSON.stringify(m) === JSON.stringify(move))) {
        sound.play('error');
        toast('这步不合法');
        syncBoard();
        return;
      }
    }
    sendMove(move);
  }
}

function handleSelectPoint(x, y) {
  const myColor = session.myColor;
  const piece = pieceAt(x, y);
  if (session.selected) {
    const [sx, sy] = session.selected;
    if (sx === x && sy === y) {
      session.selected = null;
      syncBoard();
      return;
    }
    if (piece && piece.c === myColor) {
      session.selected = [x, y];
      sound.play('select');
      // 注意：这里必须用新选中点 (x, y) 取提示，之前错写成了旧选中点 (sx, sy)，
      // 导致提示点是上一个棋子的合法目标，看着“位置对不上”。
      syncBoard({ hints: legalTargetsFrom(x, y) });
      return;
    }
    if (session.game === 'checkers') {
      const paths = session.mod.legalMoves(session.state).filter((m) =>
        m.path && m.path[0][0] === sx && m.path[0][1] === sy
        && m.path[m.path.length - 1][0] === x && m.path[m.path.length - 1][1] === y);
      if (!paths.length) {
        sound.play('error');
        toast('这步不合法');
        session.selected = null;
        syncBoard();
        return;
      }
      paths.sort((a, b) => b.path.length - a.path.length);
      submitMove(paths[0]);
      return;
    }
    if (session.game === 'chess') {
      const variants = session.mod.legalMoves(session.state).filter((m) =>
        m.from[0] === sx && m.from[1] === sy && m.to[0] === x && m.to[1] === y);
      if (variants.length > 1) { // 升变四选一
        showPromotionModal(variants);
        return;
      }
      if (variants.length === 1) { submitMove(variants[0]); return; }
      sound.play('error');
      toast('这步不合法');
      session.selected = null;
      syncBoard();
      return;
    }
    submitMove({ from: [sx, sy], to: [x, y] });
    return;
  }
  if (piece && piece.c === myColor) {
    session.selected = [x, y];
    sound.play('select');
    syncBoard({ hints: legalTargetsFrom(x, y) });
  }
}

function showPromotionModal(variants) {
  const names = { q: '后 ♛', r: '车 ♜', b: '象 ♝', n: '马 ♞' };
  const modal = showModal(`
    <h3>兵升变</h3>
    <p>选择升变成什么棋子：</p>
    <div class="modal-actions">
      ${variants.map((m) => `<button class="btn" data-promo="${m.promotion}">${names[m.promotion] || m.promotion}</button>`).join('')}
    </div>`);
  modal.querySelectorAll('[data-promo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const move = variants.find((m) => m.promotion === btn.dataset.promo);
      closeModal();
      if (move) submitMove(move);
    });
  });
}

// 飞行棋点按：已掷骰时点自己的可移动飞机；未掷骰时提示点掷骰按钮。
function handleLudoPoint(x, y) {
  const st = session.state;
  if (st.dice === null || st.dice === undefined) {
    toast('先点「掷骰」');
    return;
  }
  const legal = session.mod.legalMoves(st);
  const movable = legal.filter((m) => typeof m.plane === 'number').map((m) => m.plane);
  const planes = st.planes[session.myColor] || [];
  for (const i of movable) {
    const pos = ludoPlaneXY(session.myColor, planes[i], i);
    if (Math.round(pos.x) === x && Math.round(pos.y) === y) {
      submitMove({ plane: i });
      return;
    }
  }
  sound.play('error');
  toast(movable.length ? '点一架发光的飞机' : '没有飞机可走');
}

function legalTargetsFrom(x, y) {
  if (!session.mod) return [];
  try {
    const legal = session.mod.legalMoves(session.state);
    if (session.game === 'checkers') {
      const seen = new Set();
      const out = [];
      for (const m of legal) {
        if (!m.path || m.path[0][0] !== x || m.path[0][1] !== y) continue;
        const end = m.path[m.path.length - 1];
        const key = end[0] + ',' + end[1];
        if (!seen.has(key)) { seen.add(key); out.push({ x: end[0], y: end[1] }); }
      }
      return out;
    }
    return legal
      .filter((m) => m.from && m.from[0] === x && m.from[1] === y)
      .map((m) => ({ x: m.to[0], y: m.to[1] }));
  } catch (e) { return []; }
}

function sendMove(move) {
  if (!publishRoomReady()) {
    toast('未连接到房间');
    return;
  }
  if (!session.mod) { toast('棋类逻辑尚未就绪'); return; }
  // 乐观落子：先在本地应用这步、立即画出来并标 pending，
  // 再把 { t:'move', move, seq } 发给服务端等确认。
  let nextState = null;
  try {
    const legal = session.mod.legalMoves(session.state);
    if (!legal.some((m) => JSON.stringify(m) === JSON.stringify(move))) {
      sound.play('error');
      toast('这步不合法');
      syncBoard();
      return;
    }
    nextState = session.mod.applyMove(session.state, move).state;
  } catch (e) {
    sound.play('error');
    toast('这步不合法');
    return;
  }
  session.moveSeq += 1;
  const seq = session.moveSeq;
  session.pendingMove = {
    seq,
    move,
    prevState: session.state,
    prevHistoryLen: session.history.length,
    prevLastMove: lastMove,
  };
  session.state = nextState;
  session.history.push(move);
  lastMove = move;
  session.selected = null;
  sound.play('place');
  renderHistory();
  syncBoard();
  renderTurnBanner();
  // 落子请求经 MQTT 主题发给房主引擎校验（房主是本端时，引擎在本端跑，
  // publishRoom 会先本地处理再广播；对方是房主时，房主校验后广播回来）。
  publishRoom({ t: 'move', name: session.myName, move, seq });
  // 等确认超时：8s 内既无 move_ack 也无 move 广播，只去掉 pending 标记、
  // 不回滚（没有证据表明这步非法；服务端广播 / error 到达时再处理）。
  if (ackTimerId) clearTimeout(ackTimerId);
  ackTimerId = setTimeout(() => {
    ackTimerId = null;
    if (session.pendingMove && session.pendingMove.seq === seq) {
      session.pendingMove = null;
      syncBoard();
    }
  }, 8000);
}

/** 服务端确认了本方 pending 落子：去掉 pending 标记（棋子已在棋盘上）。 */
function confirmPendingMove(seq) {
  if (ackTimerId) { clearTimeout(ackTimerId); ackTimerId = null; }
  if (!session.pendingMove) return;
  if (seq != null && session.pendingMove.seq !== seq) return;
  session.pendingMove = null;
  syncBoard();
}

/** 服务端拒绝了本方落子（move_ack ok:false 或 error）：回滚到上一次确认状态。 */
function rollbackPendingMove(msg) {
  if (ackTimerId) { clearTimeout(ackTimerId); ackTimerId = null; }
  if (!session.pendingMove) return;
  const p = session.pendingMove;
  session.pendingMove = null;
  session.state = p.prevState;
  session.history.length = p.prevHistoryLen;
  lastMove = p.prevLastMove;
  session.selected = null;
  sound.play('error');
  renderHistory();
  renderPlayers();
  syncBoard();
  renderTurnBanner();
  if (msg) toast(msg);
}

/** 广播的 move 是不是本方那手 pending 落子（按 seq，旧后端无 seq 时按着法比对）。 */
function isOwnPendingMove(msg) {
  const p = session.pendingMove;
  if (!p) return false;
  if (msg.seq != null) return msg.seq === p.seq;
  if (msg.by && msg.by !== session.myName) return false;
  return JSON.stringify(msg.move) === JSON.stringify(p.move);
}

// ---------- 人机对战 ----------
async function startAiGame(game, level, side, size) {
  let mod;
  try {
    mod = await loadShared(game);
  } catch (e) {
    toast('棋类逻辑模块尚未就绪（./shared/' + game + '.js 加载失败）');
    return;
  }
  session.mode = 'ai';
  session.myName = getNickname() || randomName(); // 人机里判“你”也用它
  session.game = game;
  session.size = size || 9;
  session.code = null;
  session.roomId = null;
  session.mod = mod;
  session.over = false;
  session.myColor = null;
  session.spectating = false;
  session.players = [];
  session.host = null;
  session.rematchProposal = null;
  session.rematchAccepted = false;
  session.pendingMove = null;
  session.lastWinner = null;
  const humanColor = side === 'random'
    ? (Math.random() < 0.5 ? firstColor(game) : otherColor(game, firstColor(game)))
    : side;
  const options = game === 'go' ? { size: session.size, komi: 7.5 }
    : game === 'gomoku' ? { size: session.size } // 逻辑侧以后支持 createGame({ size }) 时生效，现行逻辑固定 15 路会忽略
    : {};
  const state = mod.createGame(options);
  session.state = state;
  session.ai = {
    level,
    humanColor,
    aiColor: otherColor(game, humanColor),
    states: [state],
    moves: [],
    thinking: false,
  };
  session.myColor = humanColor;
  lastMove = null;
  session.selected = null;
  myTurnNotified = false;
  enterRoomView();
  // 人机模式不走 WebSocket，右上角不要显示“未连接”误导人
  setConn('offline', '人机模式');
  addChatMsg({ system: true, text: `人机对战开始，你执${COLOR_LABEL[humanColor]}，难度${AI_LEVEL_NAMES[level] || level}。悔棋仅人机可用。` });
  // 人机直接播 PK splash（真人要等双方都进入棋盘，见 maybePkSplash）
  session.pkShown = true;
  showPkSplash(session.myName || getNickname(), '电脑·' + (AI_LEVEL_NAMES[level] || level), GAME_NAMES[game]);
  maybeAiMove();
}

function applyLocalMove(move) {
  const mod = session.mod;
  const legal = mod.legalMoves(session.state);
  if (!legal.some((m) => JSON.stringify(m) === JSON.stringify(move))) {
    sound.play('error');
    toast('这步不合法');
    return;
  }
  const result = mod.applyMove(session.state, move);
  session.state = result.state;
  session.ai.states.push(result.state);
  session.ai.moves.push(move);
  session.history.push(move);
  lastMove = move;
  session.suggest = null; // 落子后指点圈消失
  playMoveSound(result.events);
  renderHistory();
  renderPlayers();
  syncBoard();
  renderTurnBanner();
  checkLocalGameOver(result);
  if (!session.over) maybeAiMove();
}

function maybeAiMove() {
  if (!session.ai || session.over) return;
  if (turnOf(session.state, session.game) !== session.ai.aiColor) return;
  session.ai.thinking = true;
  renderTurnBanner();
  if (aiTimerId) clearTimeout(aiTimerId);
  aiTimerId = setTimeout(() => {
    aiTimerId = null;
    if (!session.ai || session.over) return;
    const move = session.mod.aiMove(session.state, session.ai.level);
    session.ai.thinking = false;
    if (!move) {
      checkLocalGameOver(null);
      renderTurnBanner();
      return;
    }
    const result = session.mod.applyMove(session.state, move);
    session.state = result.state;
    session.ai.states.push(result.state);
    session.ai.moves.push(move);
    session.history.push(move);
    lastMove = move;
    session.suggest = null;
    playMoveSound(result.events);
    renderHistory();
    renderPlayers();
    syncBoard();
    renderTurnBanner();
    checkLocalGameOver(result);
    // 飞行棋电脑可能连走（掷骰→移子、掷 6 额外回合）：仍是电脑回合就继续
    if (!session.over) maybeAiMove();
  }, 350);
}

function playMoveSound(events) {
  if (events && ((Array.isArray(events.captured) && events.captured.length > 0) || events.capture)) sound.play('capture');
  else if (events && events.check) sound.playClip('check'); // 象棋将军：播用户提供的将军音（失败回退合成提示音）
  else if (events && typeof events.dice === 'number' && events.roll) sound.play('dice');
  else sound.play('place');
}

function checkLocalGameOver(result) {
  const st = session.mod.status(session.state);
  if (st.phase === 'finished') {
    session.over = true;
    showGameOver(st.winner, st.reason || '');
  }
}

function undoAiMove() {
  if (session.mode !== 'ai' || !session.ai) return;
  if (session.ai.thinking) { toast('电脑思考中，稍等一下'); return; }
  const n = session.ai.states.length;
  if (n <= 1) { toast('没有可悔的棋'); return; }
  // 退回两手（自己 + 电脑），若电脑还没走则退一手
  const steps = n >= 3 ? 2 : 1;
  for (let i = 0; i < steps; i++) {
    session.ai.states.pop();
    session.ai.moves.pop();
    session.history.pop();
  }
  session.state = session.ai.states[session.ai.states.length - 1];
  lastMove = session.history[session.history.length - 1] || null;
  session.over = false;
  session.selected = null;
  session.suggest = null;
  renderHistory();
  renderPlayers();
  syncBoard();
  renderTurnBanner();
  toast('已悔棋');
}

// ---------- 胜负结算 ----------
// 终局流程（2026-12-12）：分出胜负时先播「胜负已分」动画（gameover-splash.js，
// 约 1.9 秒可点击跳过），同时后台向 AI 要一段死因/胜因复盘，动画结束再弹结算框、
// 复盘填进框里。和棋不播动画（胜负未分）但照常复盘；作废直接弹框、无复盘。
let settlementPending = false; // 终局动画播放中：重开提议框先让位，横幅+结算框按钮已能同意
let gameOverSeq = 0; // 防旧局的异步回调盖掉新局结算框

function showGameOver(winner, reason) {
  session.over = true;
  session.lastWinner = winner;
  session.suggest = null;
  renderPlayers();
  renderTurnBanner();
  renderWaitingOverlay();
  syncBoard();
  const me = session.mode === 'ai' ? session.ai.humanColor : session.myColor;
  // 作废（winner 为 null 且原因为离开）不是和棋：标题与正文都写“对局作废”，
  // 不能写“双方握手言和”——对方是走了，不是握手。
  const abandoned = winner === null && /离开|作废/.test(reason || '');
  let title = '对局结束';
  if (abandoned) title = '对局作废';
  else if (winner === 'draw') title = '和棋！';
  else if (winner && me && winner === me) { title = '你赢了！'; sound.playClip('win'); }
  else if (winner && me) { title = '你输了'; sound.playClip('lose'); }
  else if (winner) title = (COLOR_LABEL[winner] || winner) + '获胜'; // 观战
  // 赛后评价（纯前端按本方结果算）：赢了“算你牛逼！”，输了“菜就多练”，和棋“平分秋色，再接再厉”。
  // 观战者（me 为空）不显示评价。
  let evalLine = '';
  if (me) {
    if (winner === 'draw') evalLine = '平分秋色，再接再厉';
    else if (winner === me) evalLine = '算你牛逼！';
    else if (winner) evalLine = '菜就多练';
  }
  const seq = ++gameOverSeq;

  const showSettlement = (analysisPromise) => {
    const modal = showModal(`
    <h3>${escapeHtml(title)}</h3>
    <p>${abandoned ? '对局作废' : (winner && winner !== 'draw' ? escapeHtml(COLOR_LABEL[winner] || winner) + '获胜' : '双方握手言和')}</p>
    ${reason ? `<p class="muted">${escapeHtml(reason)}</p>` : ''}
    ${evalLine ? `<p class="game-eval">${escapeHtml(evalLine)}</p>` : ''}
    ${analysisPromise ? `<div class="game-analysis">
      <div class="ga-head">棋天大圣复盘</div>
      <p class="ga-text ga-loading">正在复盘这局棋…</p>
    </div>` : ''}
    <div class="modal-actions">
      <button class="btn" id="btn-over-home">返回首页</button>
      <button class="btn primary" id="btn-over-rematch">再来一局</button>
    </div>`);
    modal.querySelector('#btn-over-home').addEventListener('click', () => { closeModal(); leaveRoom(); });
    modal.querySelector('#btn-over-rematch').addEventListener('click', () => { closeModal(); rematch(); });
    if (analysisPromise) {
      analysisPromise.then(({ text, ai }) => {
        if (seq !== gameOverSeq || !modal.isConnected) return;
        const head = modal.querySelector('.ga-head');
        const body = modal.querySelector('.ga-text');
        if (!body) return;
        if (!ai && head) head.textContent = '本局复盘'; // AI 没答上来时的本地复盘，不冒充
        body.textContent = text;
        body.classList.remove('ga-loading');
      });
    }
  };

  if (!winner || abandoned) { showSettlement(null); return; }

  // 复盘请求与终局动画并行发，动画播完时多半已经回来了；AI 失败/超时走本地复盘。
  const analysisPromise = fetchAi('analyze', buildAnalysisPrompt(winner, reason, me), 12000)
    .then((reply) => (reply
      ? { text: reply.trim().slice(0, 220), ai: true }
      : { text: localAnalysis(winner, reason, me), ai: false }))
    .catch(() => ({ text: localAnalysis(winner, reason, me), ai: false }));

  if (winner === 'draw') { showSettlement(analysisPromise); return; }

  settlementPending = true;
  const win = me ? winner === me : null;
  const caption = me ? (win ? '你 赢 了' : '你 输 了') : (COLOR_LABEL[winner] || winner) + '获胜';
  showGameOverSplash({ win, caption }).then(() => {
    settlementPending = false;
    if (seq === gameOverSeq) showSettlement(analysisPromise);
  });
}

/** 调自家 AI 代理（mode: chat/analyze/guide），成功返回回复文本，失败/超时返回 null。 */
async function fetchAi(mode, prompt, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, messages: [{ role: 'user', content: prompt }] }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data.reply === 'string' && data.reply.trim() ? data.reply : null;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 把棋谱压成一小段给 AI 复盘：长局只留开头 15 回合 + 结尾 30 回合。 */
function moveListText() {
  const labels = session.history.map((m) => moveLabel(m));
  const rounds = [];
  for (let i = 0; i < labels.length; i += 2) {
    rounds.push(`${i / 2 + 1}. ${labels[i]}${labels[i + 1] ? ' ' + labels[i + 1] : ''}`);
  }
  if (rounds.length > 45) {
    const omitted = rounds.length - 45;
    return [...rounds.slice(0, 15), `…（中间省略 ${omitted} 回合）…`, ...rounds.slice(-30)].join(' ');
  }
  return rounds.join(' ');
}

function coordNote() {
  if (session.game === 'xiangqi') {
    return '坐标格式 x,y-x,y：x 从左到右 0-8，y 从上（黑方底线）到下（红方底线）0-9。';
  }
  if (session.game === 'chess') return '着法为 UCI 格式如 e2e4（列 a-h 从左到右，行 1-8 从下到上，白方在下）。';
  if (session.game === 'checkers') return '中国跳棋轴向坐标 (q,r)，黑营地在下（r=5..8）、白营地在上（r=-8..-5）；着法是路径如 0,5>0,4>0,2（单步或连跳的每一落点）。';
  if (session.game === 'ludo') return '着法记录为掷骰点数与移动的飞机编号。';
  if (session.game === 'tictactoe') return '坐标如 B2：列 A-C 从左到右，行 1-3 从上到下。';
  return '坐标如 H8：字母是列（从左到右），数字是行（从上到下）。';
}

function buildAnalysisPrompt(winner, reason, me) {
  const sizeTxt = (session.game === 'go' || session.game === 'gomoku') ? `${session.size}路` : '标准棋盘';
  const modeTxt = session.mode === 'ai'
    ? `人机对战，电脑难度「${AI_LEVEL_NAMES[session.ai.level] || session.ai.level}」。`
    : '真人对战。';
  const meTxt = me
    ? `我是${COLOR_LABEL[me]}，${winner === 'draw' ? '打平了' : winner === me ? '我赢了' : '我输了'}。`
    : '我是观战者。';
  const resultTxt = winner === 'draw' ? '和棋' : `${COLOR_LABEL[winner]}获胜`;
  const ask = me && winner !== 'draw' && winner !== me
    ? '请复盘：我输在哪、死因是什么，最后给一句建议。'
    : me && winner === me
      ? '请复盘：我赢在哪、胜因是什么，最后给一句建议。'
      : '请复盘：胜负关键在哪，最后给一句建议。';
  return `【${GAME_NAMES[session.game]} ${sizeTxt}】${modeTxt}${meTxt}` +
    `结果：${resultTxt}${reason ? `（${reason}）` : ''}，共 ${session.history.length} 手。${coordNote()}\n` +
    `棋谱（按顺序）：${moveListText()}\n${ask}`;
}

/** AI 没答上来时的本地复盘：按终局局面算一句实在话，不冒充 AI。 */
function localAnalysis(winner, reason, me) {
  const n = session.history.length;
  const iWon = me && winner === me;
  const iLost = me && winner && winner !== 'draw' && winner !== me;
  if (winner === 'draw') return `下了 ${n} 手打成平手，势均力敌。再来一局，看看谁先露出破绽。`;
  if (/认输/.test(reason || '')) {
    if (iWon) return `对方在第 ${n} 手认输——你这局压得够狠。优势局稳稳收官，就是本事。`;
    if (iLost) return `第 ${n} 手认输收场。局面崩了别硬撑，复盘看看是从哪一手开始被压制的，下次提前补防。`;
    return `第 ${n} 手一方认输，${COLOR_LABEL[winner]}获胜。`;
  }
  if (session.game === 'gomoku') {
    const dir = gomokuWinDirection(winner);
    const last = session.history[n - 1] ? moveLabel(session.history[n - 1]) : '';
    const line = dir ? `${dir}方向连成五子` : '连成五子';
    if (iWon) return `第 ${n} 手 ${last} 落下，${line}，一击致命。这条线的铺垫做得漂亮。`;
    if (iLost) return `死因：第 ${n} 手对方 ${last} ${line}。对方冲四的时候就要堵，下次盯紧三连以上的威胁。`;
    return `第 ${n} 手 ${last} ${line}，${COLOR_LABEL[winner]}获胜。`;
  }
  if (session.game === 'xiangqi') {
    if (iWon) return `第 ${n} 手绝杀收官。将军抽将、弃子攻杀这套打得很顺，继续保持。`;
    if (iLost) return `死因：第 ${n} 手被将死。守将先看士象是否齐全，车炮压境时提前给将帅留个气口。`;
    return `第 ${n} 手分出胜负，${COLOR_LABEL[winner]}获胜。`;
  }
  if (session.game === 'chess') {
    if (iWon) return `第 ${n} 手将死收官。子力协调、王翼打开，这局赢在攻势连贯。`;
    if (iLost) return `死因：第 ${n} 手被将死。王的安全是第一位的，易位早做、别让后排空虚。`;
    return `第 ${n} 手分出胜负，${COLOR_LABEL[winner]}获胜。`;
  }
  if (session.game === 'checkers') {
    if (iWon) return `十子全部进驻对方营地！连跳搭桥搭得漂亮，尾巴也没落下。`;
    if (iLost) return `死因：对方十子先全部到达。跳棋别留尾巴子在营地，借对方的棋子连跳比单步快得多。`;
    return `第 ${n} 手分出胜负，${COLOR_LABEL[winner]}获胜。`;
  }
  if (session.game === 'tictactoe') {
    if (iWon) return `第 ${n} 手三连获胜。井字棋的叉子（双威胁）用得漂亮。`;
    if (iLost) return `死因：第 ${n} 手被三连。记住：占中心、堵双威胁，别让对方做叉子。`;
    return `第 ${n} 手分出胜负，${COLOR_LABEL[winner]}获胜。`;
  }
  if (session.game === 'ludo') {
    if (iWon) return `四架飞机全部到家！起飞时机和吃子都恰到好处，骰子也站在你这边。`;
    if (iLost) return `死因：对方四架先到家。飞行棋别把飞机停在对方身后一格到六格的追击区，安全格多停留。`;
    return `${COLOR_LABEL[winner]}四架飞机先到家获胜。`;
  }
  // 围棋
  let scoreTxt = '';
  try {
    if (session.mod && session.mod.score && session.state) {
      const s = session.mod.score(session.state);
      if (s && typeof s.diff === 'number') scoreTxt = `数子差约 ${Math.abs(s.diff).toFixed(1)} 子，`;
    }
  } catch (e) {}
  if (iWon) return `${scoreTxt}第 ${n} 手终局，你围得更实。官子收得干净，这局赢在后半盘。`;
  if (iLost) return `${scoreTxt}第 ${n} 手终局。死因多半在中盘一块棋没活净，下次先把大龙安顿好再抢空。`;
  return `${scoreTxt}第 ${n} 手终局，${COLOR_LABEL[winner]}获胜。`;
}

/** 五子棋终局：从最后一手沿四方向找五连，返回方向名（横/竖/斜）。 */
function gomokuWinDirection(winner) {
  const st = session.state;
  const last = session.history[session.history.length - 1];
  if (!st || !Array.isArray(st.board) || !last || typeof last.x !== 'number') return '';
  const size = st.size || session.size || 15;
  const val = winner === 'black' ? 1 : 2;
  const dirs = [[1, 0, '横'], [0, 1, '竖'], [1, 1, '斜'], [1, -1, '斜']];
  for (const [dx, dy, name] of dirs) {
    let count = 1;
    for (const s of [1, -1]) {
      let x = last.x + dx * s;
      let y = last.y + dy * s;
      while (x >= 0 && y >= 0 && x < size && y < size && st.board[y * size + x] === val) {
        count++; x += dx * s; y += dy * s;
      }
    }
    if (count >= 5) return name;
  }
  return '';
}

// ---------- AI 指点（仅人机对战，真人对战不加） ----------
// 点「棋天大圣指点」把当前局面发给本站 AI，推荐一步并在棋盘上金圈标出、
// 理由写进聊天栏。AI 推荐不合法（占位/违规）或联系不上时，退回本地最强
// 引擎（5 档）的一步并说明，不让玩家白等。
let guidePending = false;

function renderGuideBtn() {
  const btn = $('#btn-guide');
  if (!btn) return;
  const usable = session.mode === 'ai' && session.ai && !session.over
    && !session.ai.thinking && isMyTurn() && !guidePending;
  btn.disabled = !usable;
  btn.textContent = guidePending ? '大圣思考中…' : '棋天大圣指点';
}

async function askGuide() {
  if (session.mode !== 'ai' || !session.ai || session.over || guidePending) return;
  if (session.ai.thinking) { toast('电脑思考中，稍等一下'); return; }
  if (!isMyTurn()) { toast('还没轮到你'); return; }
  guidePending = true;
  renderGuideBtn();
  const stateAtAsk = session.state;
  try {
    const reply = await fetchAi('guide', buildGuidePrompt(), 25000);
    if (session.state !== stateAtAsk || session.over || session.mode !== 'ai') return;
    let move = null;
    let reason = '';
    if (reply) {
      const m = reply.match(/\{[\s\S]*\}/);
      if (m) {
        try {
          const obj = JSON.parse(m[0]);
          if (obj && typeof obj.move === 'string') {
            move = session.mod.parseMove(obj.move.trim());
            reason = typeof obj.reason === 'string' ? obj.reason.trim().slice(0, 60) : '';
          }
        } catch (e) {}
      }
    }
    const legal = session.mod.legalMoves(session.state);
    const ok = move && legal.some((m) => JSON.stringify(m) === JSON.stringify(move));
    if (!ok) {
      move = session.mod.aiMove(session.state, 5);
      reason = reply ? '大圣这步走不通，换这步试试' : '大圣暂时联系不上，先按这步走';
    }
    if (!move) { toast('这局没什么好指点的了'); return; }
    session.suggest = move.pass ? null : suggestPoints(move);
    syncBoard();
    addChatMsg({
      system: true,
      text: `棋天大圣指点：${move.pass ? '停一手' : moveLabel(move)}${reason ? ' —— ' + reason : ''}`,
    });
    sound.play('chat');
  } finally {
    guidePending = false;
    renderGuideBtn();
  }
}

function suggestPoints(move) {
  if (move.from && move.to) {
    return [{ x: move.from[0], y: move.from[1] }, { x: move.to[0], y: move.to[1] }];
  }
  if (move.path && move.path.length) {
    const end = move.path[move.path.length - 1];
    return [{ x: move.path[0][0], y: move.path[0][1] }, { x: end[0], y: end[1] }];
  }
  if (typeof move.plane === 'number') {
    const planes = session.state.planes[session.myColor] || [];
    return [ludoPlaneXY(session.myColor, planes[move.plane], move.plane)];
  }
  if (move.roll) return null;
  return [{ x: move.x, y: move.y }];
}

/** 五子棋/围棋局面转文本棋盘：行号从上到下，列字母从左到右（与着法记录一致）。 */
function boardGridText() {
  const size = session.size;
  const cols = session.game === 'go'
    ? 'ABCDEFGHJKLMNOPQRST'.slice(0, size)
    : 'ABCDEFGHIJKLMNO'.slice(0, size);
  const board = session.state.board;
  const lines = ['   ' + cols.split('').join(' ')];
  for (let y = 0; y < size; y++) {
    let row = String(y + 1).padStart(2, ' ') + ' ';
    for (let x = 0; x < size; x++) {
      const v = board[y * size + x];
      row += (v === 1 ? '●' : v === 2 ? '○' : '·') + ' ';
    }
    lines.push(row.trimEnd());
  }
  return lines.join('\n');
}

function xiangqiPiecesText() {
  const NAMES = {
    red: { R: '车', N: '马', B: '相', A: '士', K: '帅', C: '炮', P: '兵' },
    black: { R: '车', N: '马', B: '象', A: '士', K: '将', C: '炮', P: '卒' },
  };
  const byColor = { red: [], black: [] };
  session.state.board.forEach((p, i) => {
    if (!p) return;
    byColor[p.c].push(`${NAMES[p.c][p.t] || p.t}(${i % 9},${Math.floor(i / 9)})`);
  });
  return `红方：${byColor.red.join(' ')}\n黑方：${byColor.black.join(' ')}`;
}

function chessGridText() {
  const lines = ['  a b c d e f g h'];
  for (let y = 0; y < 8; y++) {
    let row = `${8 - y} `;
    for (let x = 0; x < 8; x++) {
      const p = session.state.board[y * 8 + x];
      row += (p ? (p.c === 'white' ? p.t.toUpperCase() : p.t) : '.') + ' ';
    }
    lines.push(row.trimEnd());
  }
  return lines.join('\n');
}

function checkersPiecesText() {
  const fmt = (arr) => (arr || []).map(([q, r]) => `(${q},${r})`).join(' ');
  return `黑子（在下，目标上方白营地 r=-8..-5）：${fmt(session.state.pieces.black)}\n` +
    `白子（在上，目标下方黑营地 r=5..8）：${fmt(session.state.pieces.white)}`;
}

function tictactoeGridText() {
  const lines = ['  A B C'];
  for (let y = 0; y < 3; y++) {
    let row = `${y + 1} `;
    for (let x = 0; x < 3; x++) {
      const v = session.state.board[y * 3 + x];
      row += (v === 1 ? '×' : v === 2 ? '○' : '·') + ' ';
    }
    lines.push(row.trimEnd());
  }
  return lines.join('\n');
}

function buildGuidePrompt() {
  const me = session.ai.humanColor;
  const head = `【${GAME_NAMES[session.game]}${(session.game === 'go' || session.game === 'gomoku') ? ' ' + session.size + '路' : ''}】` +
    `我是${COLOR_LABEL[me]}，轮到我走。已下 ${session.history.length} 手` +
    `${session.history.length ? `，最近几手：${session.history.slice(-6).map((m) => moveLabel(m)).join(' ')}` : ''}。`;
  if (session.game === 'xiangqi') {
    return `${head}\n坐标：x 从左到右 0-8，y 从上（黑方底线）到下（红方底线）0-9，括号里是棋子位置 (x,y)。\n` +
      `${xiangqiPiecesText()}\n请推荐一步，move 格式如 "4,9-4,8"（起点-终点）。`;
  }
  if (session.game === 'chess') {
    return `${head}\n棋盘（大写=白方，小写=黑方，K王Q后R车B象N马P兵，.空；行 8 在上、1 在下，列 a-h 从左到右）：\n` +
      `${chessGridText()}\n请推荐一步，move 用 UCI 格式如 "e2e4"（升变如 "e7e8q"）。`;
  }
  if (session.game === 'checkers') {
    return `${head}\n中国跳棋六角星，轴向坐标 (q,r)，六个方向 (1,0)(1,-1)(0,-1)(-1,0)(-1,1)(0,1)；` +
      `可单步到相邻空位，或隔子连跳；十子全进对方营地获胜。\n${checkersPiecesText()}\n` +
      `请推荐一步，move 格式为路径如 "0,5>0,4"（单步）或 "0,5>0,3>2,1"（连跳，写出每一落点）。`;
  }
  if (session.game === 'tictactoe') {
    return `${head}\n棋盘（×黑 ○白 ·空，列 A-C、行 1-3）：\n${tictactoeGridText()}\n请推荐一步，move 格式如 "B2"。`;
  }
  if (session.game === 'ludo') {
    const st = session.state;
    const desc = (c) => st.planes[c].map((p, i) =>
      `${i + 1}号${p < 0 ? '在基地' : p >= 56 ? '已到家' : '进度' + p}`).join('，');
    return `${head}\n当前骰子：${st.dice == null ? '还没掷' : st.dice + ' 点'}。` +
      `我的飞机：${desc(me)}。对方飞机：${desc(otherColor('ludo', me))}。` +
      `（进度 0=刚起飞，51-55=终点跑道，56=到家；掷6起飞并再掷一次）\n` +
      `请推荐一步，move 格式：还没掷骰用 "roll"，选飞机用 "plane:0" 到 "plane:3"（0=1号飞机），无子可走用 "pass"。`;
  }
  let extra = '';
  if (session.game === 'go') {
    const cap = session.state.captures || { black: 0, white: 0 };
    extra = `\n提子：黑提 ${cap.black} 子，白提 ${cap.white} 子。` +
      (session.state.ko ? `劫争禁着点：${moveLabel({ x: session.state.ko[0], y: session.state.ko[1] })}，这步不能下。` : '');
  }
  return `${head}\n棋盘（●黑 ○白 ·空）：\n${boardGridText()}${extra}\n` +
    `请推荐一步，move 格式如 "H8"（字母列、数字行）${session.game === 'go' ? '，或 "pass" 停一手' : ''}。`;
}

/**
 * 重开（新协议，旧 { t:'rematch' } / { t:'ready' } 投票流程已废弃，不要再发）：
 * - 对局中：仅房主可提（按钮只对房主显示），发 { t:'rematch_propose' }；
 * - 终局后：任一方可提；对方同意（rematch_accept）后服务端广播全新全量 state 才开新局；
 * - 对方拒绝则留在当前房间，可稍后再提或离开。
 */
function rematch() {
  if (session.mode === 'ai') {
    const { level, humanColor } = session.ai;
    const nextSide = otherColor(session.game, humanColor); // 换先
    void startAiGame(session.game, level, nextSide, session.size);
    return;
  }
  proposeRematch();
}

function proposeRematch() {
  if (session.mode !== 'online') return;
  // 对方已提议在等我：点“再来一局”就是同意（重进房间只看到横幅、没看到弹窗时也一样）。
  if (session.rematchProposal && session.rematchProposal.by !== session.myName) {
    if (!publishRoom({ t: 'rematch_accept', name: session.myName })) {
      toast('未连接到房间');
      return;
    }
    return;
  }
  if (!session.over && !isHost()) { toast('只有房主可以提议重开'); return; }
  if (session.rematchProposal) { toast('已有重开请求在等待对方确认'); return; }
  if (!publishRoom({ t: 'rematch_propose', name: session.myName })) {
    toast('未连接到房间');
    return;
  }
  session.rematchProposal = { by: session.myName, kind: session.over ? 'postgame' : 'midgame' };
  renderTurnBanner();
  toast('已发送重开请求，等对方确认');
}

/** 收到对方的重开提议：弹同意 / 取消框。 */
function showRematchProposalModal(by, kind) {
  const label = kind === 'midgame' ? '想中途重开一局' : '想再来一局';
  const modal = showModal(`
    <h3>对方请求重开</h3>
    <p>${escapeHtml(by)} ${label}，同意吗？${kind === 'postgame' ? '（新局由赢者先行）' : ''}</p>
    <div class="modal-actions">
      <button class="btn" id="btn-rematch-decline">取消</button>
      <button class="btn primary" id="btn-rematch-accept">同意</button>
    </div>`);
  modal.querySelector('#btn-rematch-accept').addEventListener('click', () => {
    closeModal();
    publishRoom({ t: 'rematch_accept', name: session.myName });
  });
  modal.querySelector('#btn-rematch-decline').addEventListener('click', () => {
    closeModal();
    publishRoom({ t: 'rematch_decline', name: session.myName });
    session.rematchProposal = null;
    renderTurnBanner();
  });
}

// ---------- 联机 ----------
function wsBase() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return proto + '//' + location.host;
}

async function apiPost(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  if (!res.ok) {
    // 把状态码与后端返回的 { error } 一起带给调用方（例如码被占 400 code_taken、密码错 403 wrong_password）
    const err = new Error('HTTP ' + res.status);
    err.status = res.status;
    err.body = data;
    throw err;
  }
  return data;
}

async function apiGet(path) {
  const res = await fetch(path, { cache: 'no-store' });
  if (!res.ok) {
    const err = new Error('HTTP ' + res.status);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function setOnlineMode(game, size) {
  session.mode = 'online';
  session.game = game;
  session.size = size || 9;
  session.over = false;
  session.myColor = null;
  session.spectating = false;
  session.players = [];
  session.host = null;
  session.rematchProposal = null;
  session.rematchAccepted = false;
  session.pendingMove = null;
  session.lastWinner = null;
  session.state = null;
  session.history = [];
  session.selected = null;
  session.reconnectAttempts = 0;
  session.reconnectStartedAt = null;
  session.shouldReconnect = true;
  session.roomName = null;
  // MQTT 房间状态复位（旧房间的频道/引擎/选举状态不得带进新房间）。
  session.channel = null;
  session.engine = null;
  session.amRunner = false;
  session.broker = null;
  session.topic = null;
  session.roomSecret = null;
  session.joinSeats = [];
  session.joinInfo = null;
  session.runnerId = null;
  session.runnerSince = 0;
  session.helloAt = 0;
  session.electionUntil = 0;
  session.peerLastSeen = {};
  session.peerClients = {};
  session.lastStateSyncAt = 0;
  if (presenceTimerId) { clearInterval(presenceTimerId); presenceTimerId = null; }
  if (engineTickTimerId) { clearInterval(engineTickTimerId); engineTickTimerId = null; }
  if (electionTimerId) { clearTimeout(electionTimerId); electionTimerId = null; }
  lastMove = null;
  myTurnNotified = false;
  loadShared(game).then((m) => { session.mod = m; }).catch(() => { session.mod = null; });
}

function connectRoom(joinInfo) {
  const name = getNickname() || randomName();
  session.myName = name; // 本标签页的身份：此后判“你”一律用它，不用 localStorage 的昵称
  session.joinInfo = joinInfo;
  session.roomId = joinInfo.roomId;
  session.broker = joinInfo.broker || MQTT_BROKER_CN;
  session.topic = joinInfo.topic;
  session.roomSecret = joinInfo.secret || null;
  session.joinSeats = joinInfo.seats || [];
  if (joinInfo.code) session.code = joinInfo.code;
  if (joinInfo.name) session.roomName = joinInfo.name;
  if (joinInfo.game) session.game = joinInfo.game;
  if (joinInfo.size) session.size = joinInfo.size;
  session.helloAt = Date.now();
  session.peerLastSeen = {};
  session.peerClients = {};
  session.runnerId = null;
  session.runnerSince = 0;
  setConn('connecting', '连接中…');
  const channel = new RoomChannel({
    broker: session.broker,
    topic: session.topic,
    onMessage: handleRoomMessage,
    onConnect: onChannelConnect,
    onDisconnect: onChannelDisconnect,
  });
  session.channel = channel;
  channel.connect().then(() => {
    // 连上即视为已连接（onChannelConnect 里发 hello、同步状态）。
    session.reconnectAttempts = 0;
    session.reconnectStartedAt = null;
    setConn('online', '已连接');
  }).catch((err) => {
    if (session.channel !== channel || session.mode !== 'online') return;
    setConn('offline', '连接失败');
    toast('实时节点连不上：' + (err && err.message ? err.message : '请检查网络后重试'));
    showReconnectButton();
  });
  // 房主选举窗口：2 秒内没收到别人的 state，自己当房主引擎。
  session.electionUntil = Date.now() + 2000;
  restartElectionTimer();
  // 在房 presence（Worker 侧列表人数与过期清理用）与房主引擎定时检查。
  void reportPresence('join');
  startPresenceHeartbeat();
  startEngineTick();
}

// ---------- MQTT 房间消息 ----------

/** 房间频道是否可用（已连接，或本端就是房主引擎——本端请求可直接进本端引擎）。 */
function publishRoomReady() {
  return session.mode === 'online'
    && (session.engine !== null || (session.channel && session.channel.isConnected()));
}

/**
 * 发一条房间请求（move/chat/resign/rematch/leave）。
 * 本端是房主时直接进本端引擎，生成的结果本地处理 + 广播；否则发到 MQTT 主题等房主处理。
 * 返回是否发出（未连接时返回 false，调用方 toast 提示）。
 */
function publishRoom(msg) {
  if (session.mode !== 'online') return false;
  if (session.engine) {
    const out = session.engine.handleRequest(msg.name || session.myName, msg);
    for (const m of out) {
      handleServerMessage(m);
      publishBroadcast(m);
    }
    return true;
  }
  if (!session.channel || !session.channel.isConnected()) return false;
  return session.channel.publish(msg);
}

/** 广播一条房主引擎生成的结果（本地已处理过，这里只发到主题；断线时静默丢弃，靠 30 秒 state 同步兜底）。 */
function publishBroadcast(msg) {
  if (!session.channel) return false;
  try {
    return session.channel.publish(msg);
  } catch (e) {
    return false;
  }
}

/** 频道连上（首次 + 每次重连）：打招呼 + 同步状态。 */
function onChannelConnect() {
  if (session.mode !== 'online' || !session.channel) return;
  session.reconnectAttempts = 0;
  session.reconnectStartedAt = null;
  setConn('online', '已连接');
  // 每次连上都打招呼：房主据此分座 / 回全量 state（重连回座也靠它）。
  session.channel.publish({ t: 'hello', name: session.myName, at: session.helloAt, clientId: session.channel.clientId });
  if (session.engine) {
    // 本端是房主：先问一句有没有更新的状态（断线期间对方可能接管并走了几步），
    // 2 秒后没收到更新的状态再广播自己的 state，避免用旧棋盘盖掉对方的新棋。
    session.channel.publish({ t: 'resync', name: session.myName });
    if (reconnectTimerId) clearTimeout(reconnectTimerId);
    reconnectTimerId = setTimeout(() => {
      reconnectTimerId = null;
      if (session.mode !== 'online' || !session.engine || !session.channel) return;
      const m = session.engine.getStateMessage();
      session.lastStateSyncAt = Date.now();
      handleServerMessage(m);
      publishBroadcast(m);
    }, 2000);
  }
}

/** 频道断开：mqtt.js 会自动重连（每 2 秒）；60 秒仍未连上则停下来给手动重连按钮。 */
function onChannelDisconnect() {
  if (session.mode !== 'online' || !session.channel) return;
  if (!session.shouldReconnect) {
    setConn('offline', '未连接');
    return;
  }
  setConn('reconnecting', '重连中…');
  addChatMsg({ system: true, text: '连接断开，正在重连…（60 秒内重连可回到座位）' });
  scheduleReconnect();
}

// 60 秒宽限内同名续座（房主引擎凭名字回座）；超过 60 秒仍未连上，
// 停掉自动重连，给一个手动“重新连接”按钮，不再无限重试。
const RECONNECT_GRACE_MS = 60000;
function scheduleReconnect() {
  if (session.reconnectStartedAt == null) session.reconnectStartedAt = Date.now();
  const elapsed = Date.now() - session.reconnectStartedAt;
  if (elapsed >= RECONNECT_GRACE_MS) {
    session.reconnectStartedAt = null;
    if (session.channel) {
      try { session.channel.end(); } catch (e) { /* ignore */ }
    }
    setConn('offline', '连接断开');
    toast('连接断开，请点击“重新连接”');
    showReconnectButton();
    return;
  }
  setConn('reconnecting', '重连中…');
  // mqtt.js 自己每 2 秒重连，这里只设一个 60 秒的截止检查。
  if (reconnectTimerId) clearTimeout(reconnectTimerId);
  reconnectTimerId = setTimeout(() => {
    reconnectTimerId = null;
    if (session.shouldReconnect && session.mode === 'online') scheduleReconnect();
  }, Math.min(RECONNECT_GRACE_MS - elapsed, 5000));
}

function showReconnectButton() {
  const banner = $('#turn-banner');
  if (!banner) return;
  banner.hidden = false;
  banner.innerHTML = '连接已断开 <button class="btn small" id="btn-reconnect">重新连接</button>';
  banner.querySelector('#btn-reconnect').addEventListener('click', () => {
    session.reconnectAttempts = 0;
    session.reconnectStartedAt = null;
    reconnectRoom();
  });
}

/** 手动重连：重建频道再连一次（房主引擎保留，断线期间对方可能已接管，重连后靠 state 同步对齐）。 */
function reconnectRoom() {
  if (!session.joinInfo) return;
  if (session.channel) {
    try { session.channel.end(); } catch (e) { /* ignore */ }
    session.channel = null;
  }
  connectRoom(session.joinInfo);
}

/** 记一笔对端的在线时间（hello / presence 都算；15 秒无声判掉线）。 */
function notePeer(clientId, name) {
  const now = Date.now();
  if (clientId) session.peerClients[clientId] = { name, lastSeen: now };
  if (name) session.peerLastSeen[name] = now;
}

/** 房主选举窗口定时器：窗口到期还没收到别人的 state，自己当房主引擎。 */
function restartElectionTimer() {
  if (electionTimerId) clearTimeout(electionTimerId);
  const wait = Math.max(0, session.electionUntil - Date.now());
  electionTimerId = setTimeout(() => {
    electionTimerId = null;
    if (session.mode !== 'online' || session.amRunner) return;
    if (session.state !== null) return; // 已收到别人的 state：对方是房主
    becomeRunner();
  }, wait);
}

/**
 * 本端当房主引擎：用 join 预留座位（匹配）或当前 session（接管）建引擎，
 * 给自己分座，结果本地处理 + 广播。
 */
function becomeRunner() {
  if (session.mode !== 'online' || session.amRunner || !session.mod || !session.channel) return;
  const hasState = session.state !== null;
  const seats = hasState
    ? (session.players || []).filter((p) => p.color !== null).map((p) => ({ name: p.name, color: p.color }))
    : (session.joinSeats || []).map((s) => ({ name: s.name, color: s.color }));
  const snap = hasState ? {
    gameState: session.state,
    history: session.history,
    chat: session.chat,
    status: session.status,
    rematchProposal: session.rematchProposal,
  } : {};
  session.engine = createHostEngine({
    game: session.game,
    size: session.size,
    mod: session.mod,
    roomId: session.roomId,
    code: session.code,
    name: session.roomName,
    seats,
    ...snap,
    runner: { id: session.channel.clientId, since: Date.now() },
  });
  session.amRunner = true;
  session.runnerId = session.channel.clientId;
  session.runnerSince = Date.now();
  // 给自己分座（回座或占座）；对端若还在线（presence 新鲜）也顺手标在线。
  const out = [];
  out.push(...session.engine.seatPlayer(session.myName).outgoing);
  for (const p of (session.players || [])) {
    if (!p || p.name === session.myName || p.color === null) continue;
    if ((Date.now() - (session.peerLastSeen[p.name] || 0)) <= 15000) {
      out.push(...session.engine.seatPlayer(p.name).outgoing);
    }
  }
  for (const m of out) {
    handleServerMessage(m);
    publishBroadcast(m);
  }
  session.lastStateSyncAt = Date.now();
}

/** 本端让出房主引擎（对方先跑）：销毁本端引擎，采用对方的 state；随后重新打招呼让对方给自己分座。 */
function standDown() {
  session.engine = null;
  session.amRunner = false;
  session.runnerId = null;
  session.runnerSince = 0;
  if (session.channel && session.channel.isConnected()) {
    session.channel.publish({ t: 'hello', name: session.myName, at: session.helloAt, clientId: session.channel.clientId });
  }
}

/** 收到对方的 hello：记在线时间；本端是房主则给对方分座；选举窗口内对方更早则延长窗口等它先跑。 */
function onHello(msg) {
  if (session.mode !== 'online') return;
  notePeer(msg.clientId, msg.name);
  if (!session.amRunner && session.state === null && msg.at < session.helloAt) {
    session.electionUntil = Math.max(session.electionUntil, Date.now() + 2000);
    restartElectionTimer();
  }
  if (session.engine) {
    const { outgoing } = session.engine.seatPlayer(msg.name);
    for (const m of outgoing) {
      handleServerMessage(m);
      publishBroadcast(m);
    }
    void reportPresence('heartbeat'); // 座位变化后立即同步一次登记项
  }
}

/** 收到对方的 presence：只记在线时间（掉线判断与房主接管在 engineTick 里做）。 */
function onPresence(msg) {
  if (session.mode !== 'online') return;
  notePeer(msg.clientId, msg.name);
}

/**
 * 频道消息总入口（RoomChannel 的 onMessage，已过滤掉自己发的回显）。
 * 请求类只有房主引擎处理；广播类走 handleServerMessage；state 带房主选举信息。
 */
function handleRoomMessage(msg) {
  if (session.mode !== 'online') return;
  const t = msg.t;
  if (t === 'hello') { onHello(msg); return; }
  if (t === 'presence') { onPresence(msg); return; }
  // 请求类（房主引擎的输入）：move 请求没有 state/by，chat 请求没有 name/ts。
  const isRequest = (t === 'move' && msg.state === undefined)
    || (t === 'chat' && msg.ts === undefined)
    || t === 'resign' || t === 'rematch_propose' || t === 'rematch_accept'
    || t === 'rematch_decline' || t === 'leave' || t === 'resync';
  if (isRequest) {
    if (session.engine) {
      const out = session.engine.handleRequest(msg.name || '', msg);
      for (const m of out) {
        handleServerMessage(m);
        publishBroadcast(m);
      }
    }
    return;
  }
  // 广播类：state 可能来自另一个同时跑起来的房主引擎，按“先跑的赢”让位；
  // 对方的 state 若比本端新（history 更长），即使它后跑也采用（断线重连后同步用）。
  if (t === 'state' && msg.room && msg.room.runner && session.amRunner && session.channel) {
    const other = msg.room.runner;
    const mine = { id: session.channel.clientId, since: session.runnerSince };
    if (other.id !== mine.id) {
      const otherEarlier = other.since < mine.since
        || (other.since === mine.since && other.id < mine.id);
      const otherNewer = (msg.room.history || []).length > session.history.length;
      if (otherEarlier) {
        standDown(); // 对方先跑：让位，采用对方的 state
      } else if (otherNewer) {
        // 对方后跑但棋局更新（本端断线期间它接管并走了棋）：用对方的 state 重建本端引擎。
        const snap = session.state ? {
          gameState: msg.room.state,
          history: msg.room.history,
          chat: msg.room.chat,
          status: msg.room.status,
          rematchProposal: msg.room.rematch || null,
        } : null;
        if (snap && session.mod) {
          session.engine = createHostEngine({
            game: session.game,
            size: session.size,
            mod: session.mod,
            roomId: session.roomId,
            code: session.code,
            name: session.roomName,
            seats: (msg.room.players || []).filter((p) => p.color !== null).map((p) => ({ name: p.name, color: p.color })),
            ...snap,
            runner: { id: session.channel.clientId, since: Date.now() },
          });
          session.runnerId = session.channel.clientId;
          session.runnerSince = Date.now();
        }
      } else {
        return; // 本端先跑且更新：忽略对方的 state（对方收到本端的 state 后会让位）
      }
    }
  }
  handleServerMessage(msg);
}

/** 在房 presence 上报（Worker 侧列表人数与过期清理用；失败不影响对局）。 */
async function reportPresence(action) {
  if (!session.roomId || !session.myName) return;
  try {
    await fetch(`/api/rooms/${encodeURIComponent(session.roomId)}/presence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: session.myName,
        action,
        color: session.myColor,
        broker: session.channel ? session.channel.connectedBroker : undefined,
      }),
    });
  } catch (e) { /* ignore */ }
}

function startPresenceHeartbeat() {
  if (presenceTimerId) clearInterval(presenceTimerId);
  presenceTimerId = setInterval(() => {
    if (session.mode === 'online') void reportPresence('heartbeat');
  }, 15000);
}

/** 房主引擎定时检查（每 5 秒）：presence 广播、提议过期/掉线判负、对端掉线标记、30 秒 state 同步、房主接管。 */
function startEngineTick() {
  if (engineTickTimerId) clearInterval(engineTickTimerId);
  engineTickTimerId = setInterval(() => {
    if (session.mode !== 'online') return;
    const now = Date.now();
    // 1. 本端 presence（5 秒一次，对端据此判断本端还在线）。
    if (session.channel && session.channel.isConnected()) {
      session.channel.publish({ t: 'presence', name: session.myName, clientId: session.channel.clientId });
    }
    if (session.engine) {
      // 2. 提议过期、掉线判负。
      const out = session.engine.tick(now);
      for (const m of out) {
        handleServerMessage(m);
        publishBroadcast(m);
      }
      // 3. 对端掉线（15 秒无 presence）：标记掉线座位（60 秒宽限由引擎的 tick 判负）。
      for (const p of (session.players || [])) {
        if (!p || p.name === session.myName || p.color === null) continue;
        if (p.connected === false) continue;
        const last = session.peerLastSeen[p.name] || 0;
        if (now - last > 15000) {
          const out2 = session.engine.markDisconnected(p.name, last || now);
          for (const m of out2) {
            handleServerMessage(m);
            publishBroadcast(m);
          }
        }
      }
      // 4. 每 30 秒广播一次全量 state（兜底 QoS 0 丢消息）。
      if (now - session.lastStateSyncAt > 30000) {
        session.lastStateSyncAt = now;
        const m = session.engine.getStateMessage();
        handleServerMessage(m);
        publishBroadcast(m);
      }
    } else if (session.runnerId) {
      // 非房主：房主引擎运行者 15 秒无声 -> 接管（本端必须是入座玩家且已有棋局）。
      const runnerSeen = session.peerClients[session.runnerId];
      const last = runnerSeen ? runnerSeen.lastSeen : 0;
      if (now - last > 15000 && session.myColor !== null && session.state !== null) {
        becomeRunner();
      }
    }
  }, 5000);
}

function showOpponentLeftModal(name) {
  const modal = showModal(`
    <h3>对手已离开房间</h3>
    <p>${escapeHtml(name)} 离开了房间。你可以留下来等新对手加入，也可以离开房间。</p>
    <div class="modal-actions">
      <button class="btn" id="btn-wait-opponent">等待</button>
      <button class="btn primary" id="btn-leave-after-opponent-left">离开房间</button>
    </div>`);
  modal.querySelector('#btn-wait-opponent').addEventListener('click', closeModal);
  modal.querySelector('#btn-leave-after-opponent-left').addEventListener('click', () => {
    closeModal();
    leaveRoom();
  });
}

function handleServerMessage(msg) {
  // 守卫：已经离开房间（mode 不再是 online）后，任何残留的旧房间消息都不得处理，
  // 尤其 'state' 会调 enterRoomView() 把视图切回房间——这是“回首页弹回对局”的根因之一。
  if (session.mode !== 'online') return;
  switch (msg.t) {
    case 'state': {
      const room = msg.room;
      const wasOver = session.over;
      const wasRematchAccepted = session.rematchAccepted;
      session.roomId = room.id;
      session.code = room.code;
      session.game = room.game;
      session.size = room.size || session.size;
      session.players = room.players || [];
      session.host = room.host || null; // 房主：第一个入座者，离开后另一人接任
      // MQTT 下没有 joined 消息：从 players 里认自己的颜色/观战身份（按本标签页入房名）。
      const mySeat = (room.players || []).find((p) => p.name === session.myName);
      if (mySeat) {
        const wasSpectating = session.spectating;
        session.myColor = mySeat.color;
        session.spectating = mySeat.color === null;
        if (session.spectating && !wasSpectating) toast('房间已满，你以观战身份加入');
      }
      // 房主引擎运行者（接管判断用；本端是房主时就是自己）。
      if (room.runner) {
        session.runnerId = room.runner.id || null;
        session.runnerSince = room.runner.since || 0;
      }
      session.state = room.state;
      session.history = room.history || [];
      session.status = room.status;
      // 新协议：服务端下发待定提议 room.rematch { by, kind }（旧 rematchPending 已废弃）。
      // 重进房间的一方据此知道有提议在等确认：对方提的，弹同意/取消框（只在第一次得知时弹一次）。
      if (room.rematch && room.rematch.by) {
        const isNew = !session.rematchProposal || session.rematchProposal.by !== room.rematch.by;
        session.rematchProposal = { by: room.rematch.by, kind: room.rematch.kind || 'postgame' };
        if (isNew && room.rematch.by !== session.myName && !settlementPending) {
          sound.play('chat');
          showRematchProposalModal(room.rematch.by, room.rematch.kind || 'postgame');
        }
      }
      // 全量 state 是权威：重连同步到此为止，丢弃未确认的乐观落子
      // （服务端 state 里没有它，棋盘按服务端 state 重画，自然就没了）。
      session.pendingMove = null;
      if (ackTimerId) { clearTimeout(ackTimerId); ackTimerId = null; }
      const phase = room.status && room.status.phase;
      // 注意：不能把 session.pkShown 放进 freshGame 条件——开局时全量 state 会
      // 连发多次，pkShown=true 会误判每条都是新局、反复重置 pkShown，
      // PK 画面和音效就闪现多次（2026-12-12 用户报的 bug）。
      const freshGame = phase === 'playing' && session.history.length === 0
        && (wasOver || wasRematchAccepted);
      if (phase === 'playing') {
        // 新的一局开始：清掉上一局的离开/作废/重开标记
        session.opponentLeft = null;
        session.abandoned = false;
        session.rematchVoted = false;
        session.over = false;
      }
      if (freshGame) {
        // 同意重开后服务端广播全新全量 state：清掉终局横幅/结算框、
        // 重置 pending 落子与 PK 标记，棋盘立即能落子（需求 4 回归点）。
        const wasPostgame = session.rematchProposal
          && session.rematchProposal.kind === 'postgame';
        closeModal();
        session.rematchProposal = null;
        session.rematchAccepted = false;
        session.pkShown = false;
        myTurnNotified = false;
        // 终局后重开：赢者先行（服务端定先手，前端只展示提示）；中途重开不提示。
        if (wasPostgame && wasRematchAccepted && session.lastWinner) {
          toast('新局开始，赢者先行');
        }
        session.lastWinner = null;
      }
      lastMove = session.history[session.history.length - 1] || null;
      if (board) board.setGame(session.game, session.size);
      ensureBoard();
      enterRoomView();
      // enterRoomView 会清空 history（它为新入房准备空记录），这里按全量 state 恢复，
      // 否则重连回来着法记录是空的，看着像丢了棋局。
      session.history = room.history || [];
      (room.chat || []).forEach((c) => addChatMsg(c));
      renderPlayers();
      renderHistory();
      syncBoard();
      renderTurnBanner();
      renderWaitingOverlay();
      maybePkSplash();
      break;
    }
    case 'joined': {
      session.myColor = msg.color;
      session.spectating = !!msg.spectating;
      if (msg.spectating) toast('房间已满，你以观战身份加入');
      renderPlayers();
      syncBoard();
      renderTurnBanner();
      break;
    }
    case 'players': {
      session.players = msg.players || [];
      if (msg.host !== undefined) session.host = msg.host; // 房主可能随座位变化，players 广播也带 host
      renderPlayers();
      renderWaitingOverlay();
      renderTurnBanner(); // 房主变化时重开按钮显隐要立刻跟上
      maybePkSplash();
      break;
    }
    case 'player_left': {
      // 对手主动离开（不是断连）：对局还没结束时弹框，让本方选等待还是离开。
      // 注意：服务端先发 player_left、紧接着发 gameover（winner null，作废），
      // gameover 分支必须让位于这个等待框（见 'gameover'），否则等待框会被结算框盖掉。
      if (session.over) break;
      const name = msg.name || '对手';
      session.opponentLeft = name;
      session.players = (session.players || []).filter((p) => p.name !== name);
      renderPlayers();
      renderWaitingOverlay();
      sound.play('chat');
      showOpponentLeftModal(name);
      break;
    }
    case 'move_ack': {
      // 乐观落子确认：ok 去掉 pending 标记；ok:false 回滚到上一次确认状态。
      if (msg.ok) confirmPendingMove(msg.seq);
      else rollbackPendingMove(msg.msg || '这步不合法，已回滚');
      break;
    }
    case 'move': {
      // 去重：这条广播就是本方那手 pending 落子（按 seq，旧后端无 seq 时按着法比对）
      // ——不要再 push 一次 history，也不要重复播落子音；只用服务端 state 校准。
      if (isOwnPendingMove(msg)) {
        session.state = msg.state;
        confirmPendingMove(msg.seq);
        renderPlayers();
        syncBoard();
        renderTurnBanner();
        break;
      }
      session.state = msg.state;
      session.history.push(msg.move);
      lastMove = msg.move;
      session.selected = null;
      playMoveSound(msg.events);
      if (msg.events && msg.events.check) addChatMsg({ system: true, text: '将军！' });
      renderHistory();
      renderPlayers();
      syncBoard();
      renderTurnBanner();
      break;
    }
    case 'chat': {
      addChatMsg({ name: msg.name, text: msg.text, ts: msg.ts });
      if (msg.name !== (session.myName || getNickname())) sound.play('chat');
      break;
    }
    case 'system': {
      addChatMsg({ system: true, text: msg.text });
      break;
    }
    case 'gameover': {
      // 对方主动离开导致的作废（winner null，原因含“离开/作废”）：不弹结算框。
      // player_left 已弹过等待框（[等待] [离开房间]）的，这里只把状态标为结束；
      // 没收到 player_left 的（例如重连后才收到 gameover），直接补一个等待框。
      // 真和棋（winner 为 'draw'）不走这条，照常弹结算框。
      const abandoned = msg.winner === null && /离开|作废/.test(msg.reason || '');
      if (abandoned) {
        session.abandoned = true;
        session.over = true;
        renderPlayers();
        renderTurnBanner();
        renderWaitingOverlay();
        if (!session.opponentLeft) {
          const name = (msg.reason || '').split(' 离开了房间')[0] || '对手';
          session.opponentLeft = name;
          showOpponentLeftModal(name);
        }
        break;
      }
      showGameOver(msg.winner, msg.reason || '');
      break;
    }
    case 'rematch_proposed': {
      // 对方（或我方）提了重开：对方提的弹同意/取消框；我方提的只记状态等对方。
      session.rematchProposal = { by: msg.by, kind: msg.kind || (session.over ? 'postgame' : 'midgame') };
      renderTurnBanner();
      if (msg.by && msg.by !== session.myName) {
        sound.play('chat');
        // 终局动画播放中先不弹提议框，免得盖掉随后的结算框；
        // 横幅已提示，结算框的「再来一局」点下去即同意。
        if (!settlementPending) showRematchProposalModal(msg.by, msg.kind || 'postgame');
      } else {
        toast('已发送重开请求，等对方确认');
      }
      break;
    }
    case 'rematch_accepted': {
      // 对方同意：等服务端广播全新全量 state 才开新局（见 'state' 的 freshGame 分支）。
      session.rematchAccepted = true;
      renderTurnBanner();
      toast('对方同意重开，新局马上开始');
      break;
    }
    case 'rematch_declined': {
      // 对方拒绝：留在当前房间继续，棋局状态原样不动，可稍后再提或离开。
      session.rematchProposal = null;
      session.rematchAccepted = false;
      renderTurnBanner();
      toast((msg.by || '对方') + '拒绝了重开请求，继续当前对局');
      break;
    }
    case 'rematch_expired': {
      session.rematchProposal = null;
      session.rematchAccepted = false;
      renderTurnBanner();
      toast('重开请求已过期，可以再提一次');
      break;
    }
    case 'error': {
      // MQTT 是广播：房主引擎的拒绝带 for（只针对发错的那一方），
      // 不是给本端的直接忽略，否则对方一次非法着法会把本端的 pending 落子也回滚掉。
      if (msg.for && msg.for !== session.myName) break;
      sound.play('error');
      // 落子被拒也可能以 error 形式回来：有 pending 就回滚。
      if (session.pendingMove) rollbackPendingMove(msg.msg || '操作失败');
      else toast(msg.msg || '操作失败');
      break;
    }
    default:
      break;
  }
}

// ---------- 人机对战设置弹窗 ----------
function openAiSettingsModal(game) {
  const sizeOpts = BOARD_SIZE_OPTIONS[game];
  const defaultSide = firstColor(game);
  const SIDE_LABELS = {
    xiangqi: [['red', '执红'], ['black', '执黑'], ['random', '随机']],
    chess: [['white', '执白（先行）'], ['black', '执黑'], ['random', '随机']],
    ludo: [['red', '红方（先行）'], ['yellow', '黄方'], ['random', '随机']],
    tictactoe: [['black', '执×（先行）'], ['white', '执○'], ['random', '随机']],
  };
  const sideLabels = SIDE_LABELS[game]
    || [['black', '执黑'], ['white', '执白'], ['random', '随机']];
  const defaultSize = DEFAULT_AI_SIZE[game];
  const modal = showModal(`
    <h3>人机对战 · ${GAME_NAMES[game]}</h3>
    ${sizeOpts ? `
    <div class="form-group">
      <span class="form-label">棋盘大小</span>
      <div class="radio-row">
        ${sizeOpts.map(([label, size], i) => `
          <label class="radio-pill"><input type="radio" name="ai-size" value="${size}" ${size === defaultSize ? 'checked' : ''}><span>${label}（${size} 路）</span></label>`).join('')}
      </div>
    </div>` : `<p class="form-note">${GAME_NAMES[game]}为标准棋盘，不用选大小。</p>`}
    <div class="form-group">
      <span class="form-label">难度（从易到难）</span>
      <div class="radio-row">
        ${[1, 2, 3, 4, 5].map((lv) => `
          <label class="radio-pill"><input type="radio" name="ai-level" value="${lv}" ${lv === 2 ? 'checked' : ''}><span>${AI_LEVEL_NAMES[lv]}</span></label>`).join('')}
      </div>
    </div>
    <div class="form-group">
      <span class="form-label">执子</span>
      <div class="radio-row">
        ${sideLabels.map(([value, label], i) => `
          <label class="radio-pill"><input type="radio" name="ai-side" value="${value}" ${i === 0 ? 'checked' : ''}><span>${label}</span></label>`).join('')}
      </div>
    </div>
    <div class="modal-actions">
      <button class="btn" id="btn-ai-cancel">取消</button>
      <button class="btn primary" id="btn-ai-start">开始对弈</button>
    </div>`);
  modal.querySelector('#btn-ai-cancel').addEventListener('click', () => { clearAiStone({ fade: true }); closeModal(); });
  let starting = false;
  modal.querySelector('#btn-ai-start').addEventListener('click', () => {
    if (starting) return;
    starting = true;
    const sizeInput = modal.querySelector('input[name="ai-size"]:checked');
    const level = parseInt((modal.querySelector('input[name="ai-level"]:checked') || {}).value || '2', 10);
    const side = (modal.querySelector('input[name="ai-side"]:checked') || {}).value || defaultSide;
    const size = sizeInput ? parseInt(sizeInput.value, 10) : DEFAULT_AI_SIZE[game];
    closeModal();
    // 开局仪式：停留一会，响起植物大战僵尸「开始游戏」原版音
    // （losemusic 先响，2 秒后 evillaugh 叠进来），屏幕明暗交替，
    // 声音结束进入对局；点屏幕可跳过。
    const dur = sound.playStartOriginal();
    const stone = getAiStone();
    startFlash(() => {
      clearAiStone(); // 转场消失，棋子随之消失
      void startAiGame(game, level, side, size);
    }, dur, stone ? { x: stone.x, y: stone.y } : null);
  });
}

// ---------- 建房弹窗 ----------
function openCreateRoomModal(game) {
  const sizeOpts = BOARD_SIZE_OPTIONS[game];
  const defaultName = (getNickname() || '棋友') + '的房间';
  const defaultSize = DEFAULT_AI_SIZE[game] || 9;
  const modal = showModal(`
    <h3>创建房间 · ${GAME_NAMES[game]}</h3>
    ${sizeOpts ? `
    <div class="form-group">
      <span class="form-label">棋盘大小</span>
      <div class="radio-row">
        ${sizeOpts.map(([label, size]) => `
          <label class="radio-pill"><input type="radio" name="room-size" value="${size}" ${size === defaultSize ? 'checked' : ''}><span>${label}（${size} 路）</span></label>`).join('')}
      </div>
    </div>` : `<p class="form-note">${GAME_NAMES[game]}为标准棋盘，不用选大小。</p>`}
    <div class="form-group">
      <label class="form-label" for="input-room-name">房间名</label>
      <input id="input-room-name" maxlength="30" value="${escapeHtml(defaultName)}">
    </div>
    <div class="form-group">
      <label class="form-label" for="input-room-code">6 位房间码（可自定义，留空自动生成）</label>
      <input id="input-room-code" inputmode="numeric" maxlength="6" placeholder="例如：227533">
    </div>
    <div class="form-group">
      <label class="form-label" for="input-room-password">密码（可选，不填就是不设密码）</label>
      <input id="input-room-password" type="password" maxlength="32" placeholder="留空表示公开进入">
    </div>
    <label class="check-row"><input type="checkbox" id="input-room-public" checked> 公开房间（出现在“在线服务器区”）</label>
    <div class="modal-actions">
      <button class="btn" id="btn-create-cancel">取消</button>
      <button class="btn primary" id="btn-create-confirm">创建房间</button>
    </div>`);
  modal.querySelector('#btn-create-cancel').addEventListener('click', closeModal);
  modal.querySelector('#btn-create-confirm').addEventListener('click', () => {
    const sizeInput = modal.querySelector('input[name="room-size"]:checked');
    const size = sizeInput ? parseInt(sizeInput.value, 10) : defaultSize;
    const name = (modal.querySelector('#input-room-name').value.trim() || defaultName).slice(0, 30);
    const code = modal.querySelector('#input-room-code').value.trim();
    const password = modal.querySelector('#input-room-password').value;
    const isPublic = modal.querySelector('#input-room-public').checked;
    if (code && !/^\d{6}$/.test(code)) { toast('房间码是 6 位数字，不填则自动生成'); return; }
    closeModal();
    void createRoom(game, size, { name, code: code || undefined, password: password || undefined, public: isPublic });
  });
}

async function createRoom(game, size, opts = {}) {
  setOnlineMode(game, size);
  try {
    const body = { game, name: opts.name, public: opts.public !== false };
    if (game !== 'xiangqi') body.size = size;
    if (opts.code) body.code = opts.code;
    if (opts.password) body.password = opts.password;
    const res = await apiPost('/api/rooms', body);
    session.roomId = res.roomId;
    session.code = res.code;
    session.roomName = res.name || opts.name || null;
    enterRoomView();
    // 建房响应已带 MQTT 接入信息（broker/topic/secret），直接连房间主题。
    connectRoom(res);
  } catch (e) {
    session.mode = null;
    if (e.status === 400 && e.body && e.body.error === 'code_taken') {
      toast('房间码已被占用，换一个');
    } else {
      toast('服务器未就绪：创建房间失败，请稍后再试，或先试试人机对战');
      setConn('offline', '未连接');
    }
  }
}

// ---------- 加入房间 ----------
function askRoomPassword({ title, onSubmit }) {
  const modal = showModal(`
    <h3>${escapeHtml(title)}</h3>
    <p class="muted">这个房间设置了密码，请输入密码加入。</p>
    <input id="input-join-password" type="password" maxlength="32" placeholder="房间密码" autocomplete="off">
    <div class="modal-actions">
      <button class="btn" id="btn-join-pw-cancel">取消</button>
      <button class="btn primary" id="btn-join-pw-confirm">加入</button>
    </div>`);
  const input = modal.querySelector('#input-join-password');
  input.focus();
  const submit = () => {
    const pw = input.value;
    closeModal();
    onSubmit(pw);
  };
  modal.querySelector('#btn-join-pw-confirm').addEventListener('click', submit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  modal.querySelector('#btn-join-pw-cancel').addEventListener('click', closeModal);
}

// 从服务器区按房间加入（roomId 优先）；返回是否成功加入
async function joinRoomById(room, password) {
  setOnlineMode(room.game, room.size || 9);
  try {
    const res = await apiPost('/api/rooms/join', { roomId: room.roomId, ...(password ? { password } : {}) });
    session.roomId = res.roomId;
    session.roomName = room.name || null;
    enterRoomView();
    // join 响应带 MQTT 接入信息（broker/topic/secret/seats/host），凭此连房间主题。
    connectRoom(res);
    return true;
  } catch (e) {
    session.mode = null;
    if (e.status === 403) {
      toast('密码不对，请重试');
      askRoomPassword({
        title: '加入房间 · ' + (room.name || ''),
        onSubmit: (pw) => { void joinRoomById(room, pw); },
      });
    } else if (e.status === 404) {
      toast('房间已经没了，刷新列表试试');
      void refreshLobby(true);
    } else {
      toast('加入失败：服务器未就绪');
    }
    return false;
  }
}

async function joinRoomByCode(game, code, password) {
  if (!/^\d{6}$/.test(code)) { toast('房间码是 6 位数字'); return; }
  setOnlineMode(game, 9);
  try {
    const res = await apiPost('/api/rooms/join', { code, ...(password ? { password } : {}) });
    session.roomId = res.roomId;
    enterRoomView();
    // join 响应带 MQTT 接入信息（broker/topic/secret/seats/host），凭此连房间主题。
    connectRoom(res);
  } catch (e) {
    session.mode = null;
    if (e.status === 403 && !password) {
      // 该房间设了密码：弹密码框再试一次
      askRoomPassword({
        title: '加入房间 · 房间码 ' + code,
        onSubmit: (pw) => { void joinRoomByCode(game, code, pw); },
      });
    } else if (e.status === 403) {
      toast('密码不对，请重试');
    } else if (e.status === 404) {
      toast('加入失败：房间码不存在');
    } else {
      toast('加入失败：服务器未就绪');
    }
  }
}

function setLobbyStatus(state, text) {
  const el = $('#server-status');
  if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('error', state === 'error');
  // 刷新失败时点状态文字可重试
  el.onclick = state === 'error' ? () => { void refreshLobby(true); } : null;
}

function fmtTime(d) {
  return d.toLocaleTimeString('zh-CN', { hour12: false });
}

// ---------- 在线服务器区 ----------
let lobbyLoading = false;
async function refreshLobby(manual) {
  if (lobbyLoading) return;
  const listEl = $('#room-list');
  const countEl = $('#server-count');
  lobbyLoading = true;
  setLobbyStatus('loading', '刷新中…');
  try {
    // 刷新请求用 no-store；失败自动重试一次（不再静默吞错，状态栏会显示失败）。
    let data;
    try {
      data = await apiGet('/api/rooms');
    } catch (e) {
      await new Promise((r) => setTimeout(r, 800));
      data = await apiGet('/api/rooms');
    }
    const rooms = (data && data.rooms) || [];
    setLobbyStatus('ok', '上次更新 ' + fmtTime(new Date()));
    if (countEl) countEl.textContent = rooms.length ? `共 ${rooms.length} 个公开房间` : '暂无公开房间';
    if (!listEl) return;
    if (!rooms.length) {
      listEl.innerHTML = '<p class="muted">暂无公开房间，你可以创建一个房间，等别人来加入。</p>';
      return;
    }
    listEl.innerHTML = '';
    for (const room of rooms) {
      const row = document.createElement('div');
      row.className = 'room-row';
      row.innerHTML = `
        <span class="room-game">${escapeHtml(GAME_NAMES[room.game] || room.game || '')}</span>
        <span class="room-row-name">${escapeHtml(room.name || '未命名房间')}</span>
        <span class="room-row-meta">${escapeHtml(sizeLabel(room.game, room.size))}${room.code ? ` · 码 ${escapeHtml(room.code)}` : ''} · ${playersCount(room)}/2 人</span>
        ${room.hasPassword ? '<span class="room-lock" title="有密码">🔒</span>' : ''}
        <button class="btn small primary">加入</button>`;
      row.querySelector('button').addEventListener('click', () => {
        sound.play('select');
        if (room.hasPassword) {
          askRoomPassword({
            title: '加入房间 · ' + (room.name || ''),
            onSubmit: (pw) => { void joinRoomById(room, pw); },
          });
        } else {
          void joinRoomById(room);
        }
      });
      listEl.appendChild(row);
    }
  } catch (e) {
    // 后端未就绪时不刷屏：自动刷新失败不弹 toast，只在状态栏显示“刷新失败，点我重试”；
    // 手动刷新失败才 toast。
    setLobbyStatus('error', '刷新失败，点我重试');
    if (listEl && (!listEl.querySelector('.room-row'))) {
      listEl.innerHTML = '<p class="muted">服务器区暂不可用（后端未就绪），可以先试试人机对战或房间码加入。</p>';
    }
    if (manual) toast('刷新失败：服务器未就绪');
  } finally {
    lobbyLoading = false;
  }
}

function startLobbyRefresh() {
  if (lobbyTimerId) return;
  const tick = () => {
    // 只在首页可见时发请求，不打扰对局
    if (document.querySelector('#view-home.active')) void refreshLobby(false);
  };
  tick();
  lobbyTimerId = setInterval(tick, 15000);
}

/** 匹配成功后：调 join 拿 MQTT 接入信息（broker/topic/secret/预留座位），再连房间主题。 */
async function joinMatchedRoom(roomId) {
  try {
    const res = await apiPost('/api/rooms/join', { roomId });
    session.roomId = res.roomId;
    connectRoom(res);
  } catch (e) {
    session.mode = null;
    toast('匹配成功但加入房间失败，请重试');
    setConn('offline', '未连接');
    showView('home');
  }
}

function startMatch(game, size) {
  setOnlineMode(game, size);
  const name = getNickname() || randomName();
  session.myName = name; // 本标签页的身份（见 connectRoom）
  const params = new URLSearchParams({ game, name });
  if (game !== 'xiangqi') params.set('size', String(size));
  const url = `${wsBase()}/ws/match?${params.toString()}`;
  setConn('connecting', '匹配中…');
  const ws = new WebSocket(url);
  session.matchWs = ws;

  const modal = showModal(`
    <h3>正在匹配…</h3>
    <p class="muted">已进入${GAME_NAMES[game]}匹配队列，配对成功后自动进入房间。</p>
    <p id="match-position">排队中…</p>
    <div class="modal-actions">
      <button class="btn" id="btn-cancel-match">取消匹配</button>
    </div>`);
  modal.querySelector('#btn-cancel-match').addEventListener('click', () => {
    try { ws.close(); } catch (e) {}
    session.matchWs = null;
    setConn('offline', '未连接');
    closeModal();
  });

  ws.addEventListener('open', () => setConn('connecting', '匹配中…'));
  ws.addEventListener('message', (ev) => {
    if (session.matchWs !== ws) return; // 已取消匹配或已离开，旧匹配消息直接忽略
    let msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg.t === 'waiting') {
      const p = modal.querySelector('#match-position');
      if (p) p.textContent = `排队中，前面还有 ${msg.position} 人`;
    } else if (msg.t === 'matched') {
      try { ws.close(); } catch (e) {}
      session.matchWs = null;
      session.roomId = msg.roomId;
      session.code = msg.code;
      closeModal();
      enterRoomView();
      // 匹配成功后先调 join 拿 MQTT 接入信息（broker/topic/secret/预留座位），再连房间主题。
      void joinMatchedRoom(msg.roomId);
    } else if (msg.t === 'error') {
      toast(msg.msg || '匹配失败');
      closeModal();
    }
  });
  ws.addEventListener('close', () => {
    if (session.matchWs === ws) {
      session.matchWs = null;
      setConn('offline', '未连接');
      closeModal();
    }
  });
  ws.addEventListener('error', () => {
    toast('匹配服务未就绪，请稍后再试，或先试试人机对战');
    closeModal();
  });
}

// 离开确认：对局进行中点“离开房间”或“返回首页”时先问一句；对局已结束则直接离开。
function askLeaveConfirm() {
  if (!session.mode || session.over) { leaveRoom(); return; }
  const modal = showModal(`
    <h3>确定要离开对局吗？</h3>
    <p class="muted">离开后本局作废，对方会收到你已离开的提示。</p>
    <div class="modal-actions">
      <button class="btn" id="btn-stay-room">取消，继续下</button>
      <button class="btn primary" id="btn-confirm-leave">确认离开</button>
    </div>`);
  modal.querySelector('#btn-stay-room').addEventListener('click', closeModal);
  modal.querySelector('#btn-confirm-leave').addEventListener('click', () => {
    closeModal();
    leaveRoom();
  });
}

function leaveRoom() {
  session.shouldReconnect = false;
  // 清掉所有残留定时器：AI 思考定时器（否则离开后 AI 还会落子、终局还会在首页弹结算框）、
  // 重连定时器（否则离开后还可能自动重连回房间）、presence 与房主引擎定时器。
  if (aiTimerId) { clearTimeout(aiTimerId); aiTimerId = null; }
  if (reconnectTimerId) { clearTimeout(reconnectTimerId); reconnectTimerId = null; }
  if (ackTimerId) { clearTimeout(ackTimerId); ackTimerId = null; }
  if (presenceTimerId) { clearInterval(presenceTimerId); presenceTimerId = null; }
  if (engineTickTimerId) { clearInterval(engineTickTimerId); engineTickTimerId = null; }
  if (electionTimerId) { clearTimeout(electionTimerId); electionTimerId = null; }
  // 先给对端发主动离开消息（对方会收到 player_left 提示），再断开频道；
  // 房主引擎在本端时，leave 请求先进本端引擎（生成 player_left/gameover），再广播。
  try {
    if (session.channel) {
      publishRoom({ t: 'leave', name: session.myName });
      session.channel.end();
    }
  } catch (e) {}
  // 向 Worker 报离开（列表人数立即更新；失败也无妨，60 秒后 presence 过期一样清掉）。
  if (session.roomId && session.myName) void reportPresence('leave');
  try {
    if (session.matchWs) session.matchWs.close();
  } catch (e) {}
  session.channel = null;
  session.engine = null;
  session.amRunner = false;
  session.broker = null;
  session.topic = null;
  session.roomSecret = null;
  session.joinSeats = [];
  session.joinInfo = null;
  session.runnerId = null;
  session.runnerSince = 0;
  session.helloAt = 0;
  session.electionUntil = 0;
  session.peerLastSeen = {};
  session.peerClients = {};
  session.lastStateSyncAt = 0;
  session.matchWs = null;
  session.mode = null;
  session.over = false;
  session.suggest = null;
  gameOverSeq++; // 离开后旧局的结算/复盘异步回调全部作废
  settlementPending = false;
  session.ai = null;
  session.state = null;
  session.history = [];
  session.players = [];
  session.selected = null;
  session.myColor = null;
  session.spectating = false;
  session.roomId = null;
  session.code = null;
  session.roomName = null;
  session.myName = null; // 下次入房重新取（多标签页改名后旧名字不能再用）
  session.rematchVoted = false;
  session.rematchPending = [];
  session.rematchProposal = null;
  session.rematchAccepted = false;
  session.host = null;
  session.pendingMove = null;
  session.moveSeq = 0;
  session.pkShown = false;
  const pkSplash = document.getElementById('pk-splash');
  if (pkSplash) { pkSplash.hidden = true; delete pkSplash.dataset.showing; }
  session.lastWinner = null;
  session.chatUnread = 0;
  renderChatBadge();
  session.opponentLeft = null;
  session.abandoned = false;
  lastMove = null;
  myTurnNotified = false;
  if (board) board.destroy();
  board = null;
  setConn('offline', '未连接');
  showView('home');
  // 回到首页后刷新一次服务器区
  void refreshLobby(false);
}

function resign() {
  if (session.over) return;
  const modal = showModal(`
    <h3>认输？</h3>
    <p class="muted">认输后本局直接判负。</p>
    <div class="modal-actions">
      <button class="btn" id="btn-cancel-resign">取消</button>
      <button class="btn primary" id="btn-confirm-resign">确认认输</button>
    </div>`);
  modal.querySelector('#btn-cancel-resign').addEventListener('click', closeModal);
  modal.querySelector('#btn-confirm-resign').addEventListener('click', () => {
    closeModal();
    if (session.mode === 'ai') {
      session.over = true;
      showGameOver(session.ai.aiColor, '你认输了');
    } else if (session.mode === 'online') {
      publishRoom({ t: 'resign', name: session.myName });
    }
  });
}

function copyRoomCode() {
  if (!session.code) return;
  const done = () => toast('房间码已复制：' + session.code);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(session.code).then(done, () => toast('复制失败，房间码是 ' + session.code));
  } else {
    toast('房间码是 ' + session.code);
  }
}

// ---------- 教程视图 ----------
let tutRunner = null;
let scnRunner = null;
let tutGame = 'gomoku';
let tutMode = 'lesson'; // 'lesson' 新手教程 | 'scenario' 情景训练

function renderTutorial() {
  showView('tutorial');
  const tabs = $('#tut-game-tabs');
  tabs.innerHTML = ['gomoku', 'xiangqi', 'go', 'tictactoe', 'chess', 'checkers', 'ludo'].map((g) =>
    `<button class="btn tut-tab ${g === tutGame ? 'active' : ''}" data-game="${g}">${GAME_NAMES[g]}</button>`).join('');
  $$('.tut-tab', tabs).forEach((b) => b.addEventListener('click', () => {
    tutGame = b.dataset.game;
    renderTutorial();
  }));
  let modeRow = $('#tut-mode-row');
  if (!modeRow) {
    modeRow = document.createElement('div');
    modeRow.id = 'tut-mode-row';
    modeRow.className = 'tut-tabs';
    tabs.after(modeRow);
  }
  modeRow.innerHTML = `
  <button class="btn tut-tab ${tutMode === 'lesson' ? 'active' : ''}" data-mode="lesson">新手教程</button>
  <button class="btn tut-tab ${tutMode === 'scenario' ? 'active' : ''}" data-mode="scenario">情景训练</button>`;
  $$('.tut-tab', modeRow).forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.mode === 'scenario') { if (tutRunner) tutRunner.stop(); }
    else if (scnRunner) scnRunner.stop();
    tutMode = b.dataset.mode;
    renderTutorial();
  }));
  const list = $('#tut-lesson-list');
  if (tutMode === 'scenario') {
    const scns = scenariosFor(tutGame);
    list.innerHTML = scns.map((s) => {
      const done = isScenarioDone(tutGame, s.id);
      return `<button class="lesson-item ${done ? 'done' : ''}" data-id="${s.id}">
      <span class="lesson-check">${done ? '✓' : ''}</span>
      <span class="lesson-title">${escapeHtml(s.title)}</span>
    </button>`;
    }).join('');
    $$('.lesson-item', list).forEach((b) => b.addEventListener('click', () => {
      $$('.lesson-item', list).forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      void openScenario(tutGame, b.dataset.id);
    }));
    const first = list.querySelector('.lesson-item');
    if (first) {
      first.classList.add('active');
      void openScenario(tutGame, first.dataset.id);
    }
    return;
  }
  const lessons = lessonsFor(tutGame);
  list.innerHTML = lessons.map((l) => {
    const done = isLessonDone(tutGame, l.id);
    return `<button class="lesson-item ${done ? 'done' : ''}" data-id="${l.id}">
      <span class="lesson-check">${done ? '✓' : ''}</span>
      <span class="lesson-title">${escapeHtml(l.title)}</span>
    </button>`;
  }).join('');
  $$('.lesson-item', list).forEach((b) => b.addEventListener('click', () => {
    $$('.lesson-item', list).forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    void openLesson(tutGame, b.dataset.id);
  }));
  // 默认打开第一课
  const first = list.querySelector('.lesson-item');
  if (first) {
    first.classList.add('active');
    void openLesson(tutGame, first.dataset.id);
  }
}

async function openLesson(game, id) {
  const detail = $('#tut-detail');
  if (!tutRunner) {
    tutRunner = createTutorialRunner(detail);
    tutRunner.onProgress = () => renderTutorialListOnly();
    tutRunner.onBackToList = () => renderTutorial();
  }
  try {
    await tutRunner.startLesson(game, id);
  } catch (e) {
    detail.innerHTML = `<p class="tut-error">课程加载失败：${escapeHtml(e.message || String(e))}</p>`;
  }
}

async function openScenario(game, id) {
  const detail = $('#tut-detail');
  if (!scnRunner) {
    scnRunner = createScenarioRunner(detail);
    scnRunner.onProgress = () => renderTutorialListOnly();
    scnRunner.onBackToList = () => renderTutorial();
  }
  try {
    await scnRunner.startScenario(game, id);
  } catch (e) {
    detail.innerHTML = `<p class="tut-error">情景加载失败：${escapeHtml(e.message || String(e))}</p>`;
  }
}

function renderTutorialListOnly() {
  const list = $('#tut-lesson-list');
  if (!list) return;
  $$('.lesson-item', list).forEach((b) => {
    const done = tutMode === 'scenario'
      ? isScenarioDone(tutGame, b.dataset.id)
      : isLessonDone(tutGame, b.dataset.id);
    b.classList.toggle('done', done);
    const check = b.querySelector('.lesson-check');
    if (check) check.textContent = done ? '✓' : '';
  });
}

// ---------- 首页接线 ----------
function wireHome() {
  $$('.game-card').forEach((card) => {
    const game = card.dataset.game;
    const sizeSel = card.querySelector('.go-size');
    const codeInput = card.querySelector('.join-code');
    // 快速匹配用的棋盘大小：围棋用卡片上的选择器（默认 9 路），
    // 五子棋固定 15 路、象棋标准棋盘。
    const matchSize = () => (sizeSel ? parseInt(sizeSel.value, 10) : DEFAULT_MATCH_SIZE[game]);

    card.querySelector('[data-action="match"]').addEventListener('click', () => {
      sound.play('select');
      startMatch(game, matchSize());
    });
    card.querySelector('[data-action="create"]').addEventListener('click', () => {
      sound.play('select');
      openCreateRoomModal(game);
    });
    card.querySelector('[data-action="join"]').addEventListener('click', () => {
      sound.play('select');
      void joinRoomByCode(game, (codeInput.value || '').trim());
    });
    if (codeInput) {
      codeInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') void joinRoomByCode(game, codeInput.value.trim());
      });
    }
    card.querySelector('[data-action="ai"]').addEventListener('click', () => {
      sound.play('select');
      openAiSettingsModal(game);
    });
    card.querySelector('[data-action="tutorial"]').addEventListener('click', () => {
      sound.play('select');
      tutGame = game;
      renderTutorial();
    });
  });
  const refreshBtn = $('#btn-refresh-rooms');
  if (refreshBtn) refreshBtn.addEventListener('click', () => {
    sound.play('select');
    void refreshLobby(true);
  });
}

function wireRoom() {
  // “离开房间”和顶栏“‹ 首页”都先弹确认框（对局进行中时），确认后才真正离开；
  // “‹ 首页”以前只做 showView('home')、不断连接，是“回首页弹回对局”的根因之一。
  $('#btn-leave').addEventListener('click', askLeaveConfirm);
  $('#btn-resign').addEventListener('click', resign);
  $('#btn-undo').addEventListener('click', undoAiMove);
  $('#btn-guide').addEventListener('click', () => { void askGuide(); });
  $('#btn-dice').addEventListener('click', () => {
    if (session.game !== 'ludo' || session.over || !isMyTurn()) return;
    if (session.state && session.state.dice == null) {
      sound.play('dice');
      submitMove({ roll: true });
    }
  });
  $('#btn-rematch').addEventListener('click', rematch);
  $('#btn-rematch-midgame').addEventListener('click', rematch);
  $('#btn-copy-code').addEventListener('click', copyRoomCode);
  $('#btn-pass').addEventListener('click', () => {
    if (session.game !== 'go' || session.over || !isMyTurn()) return;
    if (session.mode === 'ai') applyLocalMove({ pass: true });
    else sendMove({ pass: true });
  });
  $('#chat-send').addEventListener('click', sendChat);
  $('#chat-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendChat();
  });
  $$('.mtab').forEach((b) => b.addEventListener('click', () => setRoomTab(b.dataset.tab)));
  $('#btn-back-home').addEventListener('click', askLeaveConfirm);
}

function wireHeader() {
  const soundBtn = $('#btn-sound');
  const updateSoundBtn = () => {
    soundBtn.textContent = sound.isMuted() ? '音效：关' : '音效：开';
  };
  soundBtn.addEventListener('click', () => {
    sound.setMuted(!sound.isMuted());
    updateSoundBtn();
    if (!sound.isMuted()) sound.play('select');
  });
  updateSoundBtn();
  const nickEl = $('#nickname-display');
  nickEl.addEventListener('click', askNickname);
  $('#btn-tutorial-home').addEventListener('click', () => renderTutorial());
  const tutBack = $('#btn-tut-back');
  if (tutBack) tutBack.addEventListener('click', () => showView('home'));
  // 去棋谱博客：先盖篆书幕布再跳转（博客页自带淡入，见 blog.css）
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href="/blog/"]');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    const blank = a.target === '_blank';
    try { sessionStorage.setItem('obg_curtain', 'to-blog'); } catch (err) {}
    coverThen(() => {
      if (blank) window.open('/blog/', '_blank', 'noopener');
      else window.location.href = '/blog/';
    });
  });
}

// ---------- 启动 ----------
function init() {
  sound.bindFirstGesture();
  initAiChat(); // AI 悬浮窗：主界面与对局中右下角都有按钮
  initMusic(); // 音乐窗口（聊天按钮左边）+ 灵动岛，与聊天窗互斥
  initDailyQuote(); // 右上角每日一言（棋类）
  if (!getNickname()) {
    setNickname(randomName());
    askNickname();
  } else {
    setNickname(getNickname());
  }
  wireHome();
  wireRoom();
  wireHeader();
  showView('home');
  // 从博客回大厅：幕布由下往上揭开（博客页离开前打的标记）
  try {
    if (sessionStorage.getItem('obg_curtain') === 'to-home') {
      sessionStorage.removeItem('obg_curtain');
      revealOnly();
    }
  } catch (err) {}
  setConn('offline', '未连接');
  startLobbyRefresh();
  window.addEventListener('beforeunload', () => {
    try {
      // 关页面也算主动离开：给对端发 leave（对方收到 player_left，本局作废），
      // 再向 Worker 报离开。MQTT 发布是尽力而为，发不出去时对端靠 15 秒 presence 超时发现。
      if (session.channel) {
        publishRoom({ t: 'leave', name: session.myName });
      }
    } catch (e) {}
  });
}

document.addEventListener('DOMContentLoaded', init);
