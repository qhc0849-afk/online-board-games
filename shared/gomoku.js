// 五子棋：15 路棋盘，黑先行
// 纯 ES Module，零依赖、无 Node API，浏览器与 Worker 可直接 import
// 状态：{ size, board: number[]（0 空 1 黑 2 白，按 y*15+x 排列）, turn, moveCount, winner, lastMove }
// 着法：{ x, y }，x/y 均为 0..14

export const SIZE = 15;
export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;

// 四个方向：横、竖、斜、反斜
const DIRECTIONS = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

function idx(x, y) {
  return y * SIZE + x;
}

function inBoard(x, y) {
  return x >= 0 && x < SIZE && y >= 0 && y < SIZE;
}

function colorOf(turn) {
  return turn === 'black' ? BLACK : WHITE;
}

function otherTurn(turn) {
  return turn === 'black' ? 'white' : 'black';
}

// 创建新对局
export function createGame() {
  return {
    size: SIZE,
    board: new Array(SIZE * SIZE).fill(EMPTY),
    turn: 'black',
    moveCount: 0,
    winner: null,
    lastMove: null,
  };
}

// 检查以 (x, y) 为中心是否形成五连（只看落子点附近，足够判定）
function isFive(board, x, y) {
  const c = board[idx(x, y)];
  for (const [dx, dy] of DIRECTIONS) {
    let count = 1;
    for (let step = 1; step < 5; step++) {
      const nx = x + dx * step;
      const ny = y + dy * step;
      if (!inBoard(nx, ny) || board[idx(nx, ny)] !== c) break;
      count++;
    }
    for (let step = 1; step < 5; step++) {
      const nx = x - dx * step;
      const ny = y - dy * step;
      if (!inBoard(nx, ny) || board[idx(nx, ny)] !== c) break;
      count++;
    }
    if (count >= 5) return true;
  }
  return false;
}

// 合法着法：对局未结束时为全部空点
export function legalMoves(state) {
  if (state.winner) return [];
  const moves = [];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (state.board[idx(x, y)] === EMPTY) moves.push({ x, y });
    }
  }
  return moves;
}

// 纯函数：返回新 state，不修改入参
export function applyMove(state, move) {
  const { x, y } = move;
  const events = { captured: [], winner: null, reason: '' };
  if (
    state.winner ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    !inBoard(x, y) ||
    state.board[idx(x, y)] !== EMPTY
  ) {
    return { state, events: { ...events, illegal: true, reason: '非法着法' } };
  }
  const board = state.board.slice();
  board[idx(x, y)] = colorOf(state.turn);
  const moveCount = state.moveCount + 1;
  let winner = null;
  let reason = '';
  if (isFive(board, x, y)) {
    winner = state.turn;
    reason = state.turn === 'black' ? '黑方五连获胜' : '白方五连获胜';
  } else if (moveCount === SIZE * SIZE) {
    winner = 'draw';
    reason = '棋盘下满，和棋';
  }
  const newState = {
    size: SIZE,
    board,
    turn: winner ? state.turn : otherTurn(state.turn),
    moveCount,
    winner,
    lastMove: { x, y },
  };
  events.winner = winner;
  events.reason = reason;
  return { state: newState, events };
}

export function status(state) {
  if (state.winner === 'black') {
    return { phase: 'finished', winner: 'black', reason: '黑方五连获胜' };
  }
  if (state.winner === 'white') {
    return { phase: 'finished', winner: 'white', reason: '白方五连获胜' };
  }
  if (state.winner === 'draw') {
    return { phase: 'finished', winner: 'draw', reason: '棋盘下满，和棋' };
  }
  // 直接构造的满盘局面（winner 未填）：棋盘下满且无五连即为和棋
  // （经合法对弈到达的满盘不可能含五连，否则 applyMove 早已终局）
  if (state.board.every((v) => v !== EMPTY)) {
    return { phase: 'finished', winner: 'draw', reason: '棋盘下满，和棋' };
  }
  return { phase: 'playing', winner: null, reason: '对局进行中' };
}

// ---- AI：威胁评分启发式 ----

// 评估在 (x, y) 处落 color 子后，沿一个方向形成的棋形分值
function lineScore(board, x, y, dx, dy, color) {
  let count = 1; // 含假设落子
  let open = 0; // 两端空位数
  let nx = x + dx;
  let ny = y + dy;
  while (inBoard(nx, ny) && board[idx(nx, ny)] === color) {
    count++;
    nx += dx;
    ny += dy;
  }
  if (inBoard(nx, ny) && board[idx(nx, ny)] === EMPTY) open++;
  nx = x - dx;
  ny = y - dy;
  while (inBoard(nx, ny) && board[idx(nx, ny)] === color) {
    count++;
    nx -= dx;
    ny -= dy;
  }
  if (inBoard(nx, ny) && board[idx(nx, ny)] === EMPTY) open++;
  if (count >= 5) return 1000000; // 成五
  if (count === 4) {
    if (open === 2) return 200000; // 活四
    if (open === 1) return 30000; // 冲四
    return 500; // 死四
  }
  if (count === 3) {
    if (open === 2) return 15000; // 活三
    if (open === 1) return 1500; // 眠三
    return 100;
  }
  if (count === 2) {
    if (open === 2) return 1500; // 活二
    if (open === 1) return 200; // 眠二
    return 20;
  }
  if (open === 2) return 100;
  return 10;
}

// 某点对某色的总威胁分：四个方向之和（能捕捉双三、双四等双重威胁）
function pointScore(board, x, y, color) {
  let s = 0;
  for (const [dx, dy] of DIRECTIONS) s += lineScore(board, x, y, dx, dy, color);
  return s;
}

export function aiMove(state, level = 2) {
  if (state.winner) return null;
  const me = colorOf(state.turn);
  const opp = me === BLACK ? WHITE : BLACK;
  // 难度档位只影响随机扰动幅度：简单扰动大，困难几乎不扰动
  const jitter = level <= 1 ? 3000 : level === 2 ? 800 : 50;
  let best = null;
  let bestScore = -Infinity;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (state.board[idx(x, y)] !== EMPTY) continue;
      // 进攻分（自己落子）+ 防守分（对手落子威胁的 0.92 倍），成五优先于堵四
      const attack = pointScore(state.board, x, y, me);
      const defend = pointScore(state.board, x, y, opp);
      // 轻微中心偏好，开局倾向天元附近
      const center = (14 - (Math.abs(x - 7) + Math.abs(y - 7))) * 5;
      const score = attack + defend * 0.92 + center + Math.random() * jitter;
      if (score > bestScore) {
        bestScore = score;
        best = { x, y };
      }
    }
  }
  return best;
}

// 着法字符串：列 A..O + 行 1..15（行 1 在棋盘上方），如 "H8"
export function moveToString(move) {
  if (!move || typeof move.x !== 'number' || typeof move.y !== 'number') return '';
  return String.fromCharCode(65 + move.x) + (move.y + 1);
}

// 解析 "H8"（大小写不限），也接受 "7,7" 形式的坐标
export function parseMove(str) {
  if (typeof str !== 'string') return null;
  const s = str.trim();
  const m = s.match(/^([A-Oa-o])([1-9]|1[0-5])$/);
  if (m) {
    return { x: m[1].toUpperCase().charCodeAt(0) - 65, y: parseInt(m[2], 10) - 1 };
  }
  const m2 = s.match(/^(\d{1,2})\s*,\s*(\d{1,2})$/);
  if (m2) {
    const x = parseInt(m2[1], 10);
    const y = parseInt(m2[2], 10);
    if (x >= 0 && x < SIZE && y >= 0 && y < SIZE) return { x, y };
  }
  return null;
}
