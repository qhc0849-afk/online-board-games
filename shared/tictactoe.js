// 井字棋：3×3 棋盘，黑方（×）先行，白方（○）后行，三连获胜，满盘和棋
// 纯 ES Module，零依赖、无 Node API，浏览器与 Worker 可直接 import
// 状态：{ size:3, board: number[]（0 空 1 黑 2 白，按 y*3+x 排列）, turn,
//         moveCount, winner, lastMove, winLine: [[x,y],[x,y],[x,y]] | null }
// 着法：{ x, y }，x/y 均为 0..2

export const SIZE = 3;
export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;

// 八条获胜线（坐标三元组）：三横、三竖、两斜
const LINES = [
  [[0, 0], [1, 0], [2, 0]],
  [[0, 1], [1, 1], [2, 1]],
  [[0, 2], [1, 2], [2, 2]],
  [[0, 0], [0, 1], [0, 2]],
  [[1, 0], [1, 1], [1, 2]],
  [[2, 0], [2, 1], [2, 2]],
  [[0, 0], [1, 1], [2, 2]],
  [[2, 0], [1, 1], [0, 2]],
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

// 扫描棋盘找三连：返回 { color: 1|2, line: [[x,y],[x,y],[x,y]] }，无则 null
function findWin(board) {
  for (const line of LINES) {
    const c = board[idx(line[0][0], line[0][1])];
    if (c === EMPTY) continue;
    if (line.every(([x, y]) => board[idx(x, y)] === c)) {
      return { color: c, line: line.map(([x, y]) => [x, y]) };
    }
  }
  return null;
}

// 创建新对局：井字棋固定 3×3，options 无可调项（保留参数与三棋 API 一致）
export function createGame(options = {}) {
  void options;
  return {
    size: SIZE,
    board: new Array(SIZE * SIZE).fill(EMPTY),
    turn: 'black',
    moveCount: 0,
    winner: null,
    lastMove: null,
    winLine: null,
  };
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
  const { x, y } = move || {};
  const events = { captured: [], winner: null, reason: '', winLine: null };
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
  let winLine = null;
  const win = findWin(board);
  if (win) {
    winner = state.turn;
    winLine = win.line;
    reason = state.turn === 'black' ? '黑方三连获胜' : '白方三连获胜';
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
    winLine,
  };
  events.winner = winner;
  events.reason = reason;
  events.winLine = winLine;
  return { state: newState, events };
}

export function status(state) {
  if (state.winner === 'black') {
    return { phase: 'finished', winner: 'black', reason: '黑方三连获胜' };
  }
  if (state.winner === 'white') {
    return { phase: 'finished', winner: 'white', reason: '白方三连获胜' };
  }
  if (state.winner === 'draw') {
    return { phase: 'finished', winner: 'draw', reason: '棋盘下满，和棋' };
  }
  // 直接构造的局面（winner 未填）：按棋盘实况判定
  const win = findWin(state.board);
  if (win) {
    const winner = win.color === BLACK ? 'black' : 'white';
    return {
      phase: 'finished',
      winner,
      reason: winner === 'black' ? '黑方三连获胜' : '白方三连获胜',
    };
  }
  if (state.board.every((v) => v !== EMPTY)) {
    return { phase: 'finished', winner: 'draw', reason: '棋盘下满，和棋' };
  }
  return { phase: 'playing', winner: null, reason: '对局进行中' };
}

// ---- AI：5 档单调递增 ----
// 难度 1..5（1 拉完了、2 NPC、3 人上人、4 顶级、5 夯）：
//   L1：纯随机
//   L2：多数随机，偶尔（约 40%）堵对方的立即三连
//   L3：一层攻防——能赢就赢、能堵就堵，否则随机（怕双威胁/叉子）
//   L4：minimax 最优，但约 25% 概率失误随手走
//   L5：完美 minimax，永不输；同分着法随机挑，开局在角/中心里随机选，
//       避免千篇一律

// 找某一方下一步就能三连的点（多个时取第一个），无则 null
function immediateWinMove(board, color) {
  for (const line of LINES) {
    let mine = 0;
    let empty = null;
    for (const [x, y] of line) {
      const v = board[idx(x, y)];
      if (v === color) mine++;
      else if (v === EMPTY) empty = { x, y };
    }
    if (mine === 2 && empty) return empty;
  }
  return null;
}

function randomMove(moves) {
  return moves[(Math.random() * moves.length) | 0];
}

// minimax 局面分（站在 me 一方）：胜 10-depth（越快越好），
// 负 depth-10（拖得越久越好），和 0。board 为可变副本，递归回溯。
function minimax(board, turn, me, depth) {
  const win = findWin(board);
  if (win) return win.color === me ? 10 - depth : depth - 10;
  const myTurn = colorOf(turn) === me; // turn 是 'black'/'white'，me 是 1/2
  let best = myTurn ? -Infinity : Infinity;
  let hasEmpty = false;
  for (let i = 0; i < SIZE * SIZE; i++) {
    if (board[i] !== EMPTY) continue;
    hasEmpty = true;
    board[i] = colorOf(turn);
    const score = minimax(board, otherTurn(turn), me, depth + 1);
    board[i] = EMPTY;
    best = myTurn ? Math.max(best, score) : Math.min(best, score);
  }
  return hasEmpty ? best : 0;
}

// minimax 最优着法集合（同分全收，供 L5 随机挑、L4 失误时避开）
function bestMoves(state) {
  const me = colorOf(state.turn);
  const board = state.board.slice();
  let bestScore = -Infinity;
  let best = [];
  for (const move of legalMoves(state)) {
    board[idx(move.x, move.y)] = me;
    const score = minimax(board, otherTurn(state.turn), me, 1);
    board[idx(move.x, move.y)] = EMPTY;
    if (score > bestScore) {
      bestScore = score;
      best = [move];
    } else if (score === bestScore) {
      best.push(move);
    }
  }
  return best;
}

export function aiMove(state, level = 2) {
  if (state.winner) return null;
  const moves = legalMoves(state);
  if (moves.length === 0) return null;
  const lv = Math.max(1, Math.min(5, level | 0 || 2));
  const me = colorOf(state.turn);
  const opp = me === BLACK ? WHITE : BLACK;

  if (lv === 1) return randomMove(moves);

  if (lv === 2) {
    const block = immediateWinMove(state.board, opp);
    if (block && Math.random() < 0.4) return block;
    return randomMove(moves);
  }

  if (lv === 3) {
    return (
      immediateWinMove(state.board, me) ||
      immediateWinMove(state.board, opp) ||
      randomMove(moves)
    );
  }

  if (lv === 4) {
    // 约 25% 失误：随手走一步（可能恰好是最优，实际失误率略低）
    if (Math.random() < 0.25) return randomMove(moves);
    return randomMove(bestMoves(state));
  }

  // L5：完美 minimax。开局在四角与中心里随机（均为不败开局），
  // 其余局面同分最优着法随机挑，保持不败又不千篇一律。
  if (state.moveCount === 0) {
    return randomMove([
      { x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 2 }, { x: 2, y: 2 },
      { x: 1, y: 1 },
    ]);
  }
  return randomMove(bestMoves(state));
}

export function moveToString(move) {
  if (!move || typeof move.x !== 'number' || typeof move.y !== 'number') return '';
  return String.fromCharCode(65 + move.x) + (move.y + 1);
}

// 解析 "B2"（大小写不限，列 A-C、行 1-3），也接受 "1,1" 形式的坐标
export function parseMove(str) {
  if (typeof str !== 'string') return null;
  const s = str.trim();
  const m = s.match(/^([A-Ca-c])([1-3])$/);
  if (m) {
    return { x: m[1].toUpperCase().charCodeAt(0) - 65, y: parseInt(m[2], 10) - 1 };
  }
  const m2 = s.match(/^(\d)\s*,\s*(\d)$/);
  if (m2) {
    const x = parseInt(m2[1], 10);
    const y = parseInt(m2[2], 10);
    if (inBoard(x, y)) return { x, y };
  }
  return null;
}
