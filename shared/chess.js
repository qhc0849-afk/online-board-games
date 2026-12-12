// 国际象棋：8x8，白先行
// 纯 ES Module，零依赖、无 Node API，浏览器与 Worker 可直接 import
// 坐标：x 0..7（a..h 纵线），y 0..7（黑方底线第 8 横线 y=0 在上，白方底线第 1 横线 y=7 在下）
// state.board 为长度 64 的数组，元素为 null 或 { t: 'p'|'n'|'b'|'r'|'q'|'k', c: 'white'|'black' }
//   p 兵 n 马 b 象 r 车 q 后 k 王
// 着法：{ from: [x, y], to: [x, y], promotion?: 'q'|'r'|'b'|'n' }，字符串形式为 UCI（如 e2e4、e7e8q）
// 规则：兵双步/吃过路兵/升变、王车易位（不穿越被攻击格、被将军时不可易位）、
//   将军/将死/逼和、50 回合规则、子力不足判和、三次重复判和；送将着法不合法

export const W = 8;
export const H = 8;

const EMPTY = null;

function idx(x, y) {
  return y * W + x;
}

function inBoard(x, y) {
  return x >= 0 && x < W && y >= 0 && y < H;
}

function other(color) {
  return color === 'white' ? 'black' : 'white';
}

// 局面键（三次重复判定）：棋盘 + 行棋方 + 易位权 + 过路兵目标格
function positionKey(s) {
  let key = s.turn === 'white' ? 'w' : 'b';
  const c = s.castling;
  key += (c.whiteK ? 'K' : '') + (c.whiteQ ? 'Q' : '') + (c.blackK ? 'k' : '') + (c.blackQ ? 'q' : '');
  key += s.enPassant ? `:${s.enPassant[0]},${s.enPassant[1]}` : ':-';
  for (let i = 0; i < 64; i++) {
    const p = s.board[i];
    key += p ? (p.c === 'white' ? p.t.toUpperCase() : p.t) : '.';
  }
  return key;
}

// 初始局面；options 可覆盖 { board, turn, castling, enPassant, halfmove, moveCount }（测试/残局用）
export function createGame(options = {}) {
  let board;
  if (Array.isArray(options.board) && options.board.length === 64) {
    board = options.board.slice();
  } else {
    board = new Array(64).fill(EMPTY);
    const back = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
    for (let x = 0; x < W; x++) {
      board[idx(x, 0)] = { t: back[x], c: 'black' };
      board[idx(x, 1)] = { t: 'p', c: 'black' };
      board[idx(x, 6)] = { t: 'p', c: 'white' };
      board[idx(x, 7)] = { t: back[x], c: 'white' };
    }
  }
  const state = {
    board,
    turn: options.turn === 'black' ? 'black' : 'white',
    castling: {
      whiteK: true, whiteQ: true, blackK: true, blackQ: true,
      ...(options.castling || {}),
    },
    enPassant: options.enPassant ? [...options.enPassant] : null,
    halfmove: options.halfmove | 0,
    moveCount: options.moveCount | 0,
    winner: null,
    endReason: '',
    lastMove: null,
    posCounts: {},
  };
  state.posCounts[positionKey(state)] = 1;
  return state;
}

// 找到某方王的位置
function findKing(board, color) {
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (p && p.t === 'k' && p.c === color) return [i % W, Math.floor(i / W)];
  }
  return null;
}

const KNIGHT_JUMPS = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KING_STEPS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const ROOK_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BISHOP_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

// 判定 (tx, ty) 是否被 byColor 一方攻击（兵只攻击斜前方两格，不含直进）
function isSquareAttacked(board, tx, ty, byColor) {
  // 兵：白兵向上（-y）攻击，故攻击者位于目标下方一行；黑兵反之
  const pawnY = byColor === 'white' ? ty + 1 : ty - 1;
  for (const px of [tx - 1, tx + 1]) {
    if (!inBoard(px, pawnY)) continue;
    const p = board[idx(px, pawnY)];
    if (p && p.c === byColor && p.t === 'p') return true;
  }
  for (const [dx, dy] of KNIGHT_JUMPS) {
    const x = tx + dx;
    const y = ty + dy;
    if (!inBoard(x, y)) continue;
    const p = board[idx(x, y)];
    if (p && p.c === byColor && p.t === 'n') return true;
  }
  for (const [dx, dy] of KING_STEPS) {
    const x = tx + dx;
    const y = ty + dy;
    if (!inBoard(x, y)) continue;
    const p = board[idx(x, y)];
    if (p && p.c === byColor && p.t === 'k') return true;
  }
  // 滑动子：从目标向外扫描，遇到的第一子若为对方车/后（直线）或象/后（斜线）即被攻击
  for (const [dirs, types] of [[ROOK_DIRS, 'rq'], [BISHOP_DIRS, 'bq']]) {
    for (const [dx, dy] of dirs) {
      let x = tx + dx;
      let y = ty + dy;
      while (inBoard(x, y)) {
        const p = board[idx(x, y)];
        if (p) {
          if (p.c === byColor && types.includes(p.t)) return true;
          break;
        }
        x += dx;
        y += dy;
      }
    }
  }
  return false;
}

// 某方是否正被将军
export function inCheck(board, color) {
  const k = findKing(board, color);
  if (!k) return false;
  return isSquareAttacked(board, k[0], k[1], other(color));
}

// 生成位于 (x, y) 的棋子的伪合法着法（不含王车易位，不含“走后己方被将军”过滤；不含吃王）
function genPseudoMoves(s, x, y) {
  const board = s.board;
  const p = board[idx(x, y)];
  if (!p) return [];
  const moves = [];
  const push = (tx, ty, promotion) => {
    if (!inBoard(tx, ty)) return;
    const t = board[idx(tx, ty)];
    if (!t || (t.c !== p.c && t.t !== 'k')) {
      const m = { from: [x, y], to: [tx, ty] };
      if (promotion) m.promotion = promotion;
      moves.push(m);
    }
  };
  const slide = (dirs) => {
    for (const [dx, dy] of dirs) {
      let nx = x + dx;
      let ny = y + dy;
      while (inBoard(nx, ny)) {
        const t = board[idx(nx, ny)];
        if (!t) {
          moves.push({ from: [x, y], to: [nx, ny] });
        } else {
          if (t.c !== p.c && t.t !== 'k') moves.push({ from: [x, y], to: [nx, ny] });
          break;
        }
        nx += dx;
        ny += dy;
      }
    }
  };
  switch (p.t) {
    case 'p': {
      const dir = p.c === 'white' ? -1 : 1; // 白兵向上，黑兵向下
      const startY = p.c === 'white' ? 6 : 1;
      const promoY = p.c === 'white' ? 0 : 7;
      const pushPawn = (tx, ty) => {
        if (ty === promoY) {
          for (const pr of ['q', 'r', 'b', 'n']) push(tx, ty, pr); // 升变四选一
        } else {
          push(tx, ty);
        }
      };
      // 直进一格（须为空）；初始位置可双步（中间与落点均须为空）
      if (inBoard(x, y + dir) && !board[idx(x, y + dir)]) {
        pushPawn(x, y + dir);
        if (y === startY && !board[idx(x, y + dir * 2)]) {
          moves.push({ from: [x, y], to: [x, y + dir * 2] });
        }
      }
      // 斜吃（含吃过路兵：落点为 enPassant 目标格且为空）
      for (const dx of [-1, 1]) {
        const tx = x + dx;
        const ty = y + dir;
        if (!inBoard(tx, ty)) continue;
        const t = board[idx(tx, ty)];
        if (t && t.c !== p.c && t.t !== 'k') {
          pushPawn(tx, ty);
        } else if (!t && s.enPassant && s.enPassant[0] === tx && s.enPassant[1] === ty) {
          moves.push({ from: [x, y], to: [tx, ty] });
        }
      }
      break;
    }
    case 'n':
      for (const [dx, dy] of KNIGHT_JUMPS) push(x + dx, y + dy);
      break;
    case 'b':
      slide(BISHOP_DIRS);
      break;
    case 'r':
      slide(ROOK_DIRS);
      break;
    case 'q':
      slide([...ROOK_DIRS, ...BISHOP_DIRS]);
      break;
    case 'k':
      for (const [dx, dy] of KING_STEPS) push(x + dx, y + dy);
      break;
  }
  return moves;
}

// 在棋盘副本上执行着法（含吃过路兵提子、升变、易位移车），返回新棋盘
function boardAfterMove(s, move) {
  const board = s.board.slice();
  const [fx, fy] = move.from;
  const [tx, ty] = move.to;
  const piece = board[idx(fx, fy)];
  // 吃过路兵：兵斜走到空的 enPassant 格，被吃兵在落点同列、出发同行
  if (piece.t === 'p' && s.enPassant && tx === s.enPassant[0] && ty === s.enPassant[1]
      && !board[idx(tx, ty)]) {
    board[idx(tx, fy)] = EMPTY;
  }
  board[idx(tx, ty)] = move.promotion ? { t: move.promotion, c: piece.c } : piece;
  board[idx(fx, fy)] = EMPTY;
  // 王车易位：王横走两格，车随之跳到王的另一侧
  if (piece.t === 'k' && Math.abs(tx - fx) === 2) {
    const rookFromX = tx > fx ? 7 : 0;
    const rookToX = tx > fx ? 5 : 3;
    board[idx(rookToX, fy)] = board[idx(rookFromX, fy)];
    board[idx(rookFromX, fy)] = EMPTY;
  }
  return board;
}

// 王车易位着法（单独生成：须查易位权、中间空格、王不被将军且不穿越被攻击格）
function genCastlingMoves(s, color) {
  const moves = [];
  const y = color === 'white' ? 7 : 0;
  const king = s.board[idx(4, y)];
  if (!king || king.t !== 'k' || king.c !== color) return moves;
  const enemy = other(color);
  if (isSquareAttacked(s.board, 4, y, enemy)) return moves; // 被将军时不可易位
  const sides = [
    { right: color === 'white' ? s.castling.whiteK : s.castling.blackK, rookX: 7, empty: [5, 6], safe: [5, 6], toX: 6 },
    { right: color === 'white' ? s.castling.whiteQ : s.castling.blackQ, rookX: 0, empty: [1, 2, 3], safe: [3, 2], toX: 2 },
  ];
  for (const side of sides) {
    if (!side.right) continue;
    const rook = s.board[idx(side.rookX, y)];
    if (!rook || rook.t !== 'r' || rook.c !== color) continue;
    if (side.empty.some((x) => s.board[idx(x, y)])) continue;
    if (side.safe.some((x) => isSquareAttacked(s.board, x, y, enemy))) continue;
    moves.push({ from: [4, y], to: [side.toX, y] });
  }
  return moves;
}

// 局面层面的合法着法（供搜索复用；s 需含 board/turn/castling/enPassant）
function genLegal(s) {
  const color = s.turn;
  const moves = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = s.board[idx(x, y)];
      if (!p || p.c !== color) continue;
      for (const m of genPseudoMoves(s, x, y)) {
        // 试走：走后己方王仍被将军则禁着（送将、被牵制子乱走、吃过路兵露将均由此过滤）
        if (!inCheck(boardAfterMove(s, m), color)) moves.push(m);
      }
    }
  }
  return moves.concat(genCastlingMoves(s, color));
}

export function legalMoves(state) {
  if (state.winner) return [];
  return genLegal(state);
}

// 子力不足判和：单王对单王、王+单象对单王、王+单马对单王
function insufficientMaterial(board) {
  const minors = [];
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (!p || p.t === 'k') continue;
    if (p.t === 'b' || p.t === 'n') minors.push(p);
    else return false; // 有兵/车/后必可将死
  }
  return minors.length <= 1;
}

function sameMove(a, b) {
  return (
    a.from[0] === b.from[0] &&
    a.from[1] === b.from[1] &&
    a.to[0] === b.to[0] &&
    a.to[1] === b.to[1] &&
    (a.promotion || null) === (b.promotion || null)
  );
}

// 纯函数：返回新 state，不修改入参；非法着法返回原 state 与 events.illegal
export function applyMove(state, move) {
  const events = { captured: [], capture: false, winner: null, reason: '', check: false };
  if (state.winner || !move || !Array.isArray(move.from) || !Array.isArray(move.to)) {
    return { state, events: { ...events, illegal: true, reason: '非法着法' } };
  }
  if (!legalMoves(state).some((m) => sameMove(m, move))) {
    return { state, events: { ...events, illegal: true, reason: '非法着法' } };
  }
  const [fx, fy] = move.from;
  const [tx, ty] = move.to;
  const piece = state.board[idx(fx, fy)];
  // 被吃子（吃过路兵时在落点同列、出发同行）
  let captured = state.board[idx(tx, ty)];
  if (piece.t === 'p' && state.enPassant && tx === state.enPassant[0] && ty === state.enPassant[1]
      && !captured) {
    captured = state.board[idx(tx, fy)];
  }
  const board = boardAfterMove(state, move);

  // 更新易位权：王动失双权；车从原位动、或车在原位被吃，失对应一侧
  const castling = { ...state.castling };
  if (piece.t === 'k') {
    if (piece.c === 'white') { castling.whiteK = false; castling.whiteQ = false; }
    else { castling.blackK = false; castling.blackQ = false; }
  }
  const rookHome = { '0,7': 'whiteQ', '7,7': 'whiteK', '0,0': 'blackQ', '7,0': 'blackK' };
  if (piece.t === 'r' && rookHome[`${fx},${fy}`]) castling[rookHome[`${fx},${fy}`]] = false;
  if (captured && captured.t === 'r' && rookHome[`${tx},${ty}`]) castling[rookHome[`${tx},${ty}`]] = false;

  // 兵双步后留下过路兵目标格（兵身后一格），其余着法清除
  const enPassant = piece.t === 'p' && Math.abs(ty - fy) === 2 ? [fx, (fy + ty) / 2] : null;
  const halfmove = piece.t === 'p' || captured ? 0 : state.halfmove + 1;
  const nextTurn = other(state.turn);

  const newState = {
    board,
    turn: nextTurn,
    castling,
    enPassant,
    halfmove,
    moveCount: state.moveCount + 1,
    winner: null,
    endReason: '',
    lastMove: { from: [...move.from], to: [...move.to], ...(move.promotion ? { promotion: move.promotion } : {}) },
    posCounts: { ...state.posCounts },
  };
  const key = positionKey(newState);
  newState.posCounts[key] = (newState.posCounts[key] || 0) + 1;

  const check = inCheck(board, nextTurn);
  let winner = null;
  let endReason = '';
  if (genLegal(newState).length === 0) {
    if (check) {
      winner = state.turn;
      endReason = '将死';
    } else {
      winner = 'draw';
      endReason = '逼和';
    }
  } else if (halfmove >= 100) {
    winner = 'draw';
    endReason = '50回合规则判和';
  } else if (insufficientMaterial(board)) {
    winner = 'draw';
    endReason = '子力不足判和';
  } else if (newState.posCounts[key] >= 3) {
    winner = 'draw';
    endReason = '三次重复判和';
  }
  newState.winner = winner;
  newState.endReason = endReason;

  events.captured = captured ? [captured] : [];
  events.capture = !!captured;
  events.winner = winner;
  events.reason = endReason;
  events.check = check;
  if (move.promotion) events.promotion = move.promotion;
  if (piece.t === 'k' && Math.abs(tx - fx) === 2) events.castling = tx > fx ? 'K' : 'Q';
  return { state: newState, events };
}

export function status(state) {
  if (state.winner === 'white' || state.winner === 'black') {
    const name = state.winner === 'white' ? '白方' : '黑方';
    const loser = state.winner === 'white' ? '黑方' : '白方';
    return { phase: 'finished', winner: state.winner, reason: `${name}将死${loser}获胜` };
  }
  if (state.winner === 'draw') {
    return { phase: 'finished', winner: 'draw', reason: state.endReason || '和棋' };
  }
  // 自定义局面未标 winner 时现场判定（将死/逼和/判和规则）
  if (genLegal(state).length === 0) {
    if (inCheck(state.board, state.turn)) {
      const winner = other(state.turn);
      return {
        phase: 'finished',
        winner,
        reason: `${winner === 'white' ? '白方' : '黑方'}将死${state.turn === 'white' ? '白方' : '黑方'}获胜`,
      };
    }
    return { phase: 'finished', winner: 'draw', reason: '逼和' };
  }
  if (state.halfmove >= 100) return { phase: 'finished', winner: 'draw', reason: '50回合规则判和' };
  if (insufficientMaterial(state.board)) return { phase: 'finished', winner: 'draw', reason: '子力不足判和' };
  if ((state.posCounts[positionKey(state)] || 0) >= 3) {
    return { phase: 'finished', winner: 'draw', reason: '三次重复判和' };
  }
  return { phase: 'playing', winner: null, reason: '对局进行中' };
}

// ---- AI：alpha-beta + 子力/位置表（PST）评估 ----

const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const MATE = 100000;

// 位置表（白方视角，行序为第 8 横线→第 1 横线，与 board 的 y=0..7 对应；黑方上下镜像）
const PST = {
  p: [
    0, 0, 0, 0, 0, 0, 0, 0,
    50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 30, 30, 20, 10, 10,
    5, 5, 10, 25, 25, 10, 5, 5,
    0, 0, 0, 20, 20, 0, 0, 0,
    5, -5, -10, 0, 0, -10, -5, 5,
    5, 10, 10, -20, -20, 10, 10, 5,
    0, 0, 0, 0, 0, 0, 0, 0,
  ],
  n: [
    -50, -40, -30, -30, -30, -30, -40, -50,
    -40, -20, 0, 0, 0, 0, -20, -40,
    -30, 0, 10, 15, 15, 10, 0, -30,
    -30, 5, 15, 20, 20, 15, 5, -30,
    -30, 0, 15, 20, 20, 15, 0, -30,
    -30, 5, 10, 15, 15, 10, 5, -30,
    -40, -20, 0, 5, 5, 0, -20, -40,
    -50, -40, -30, -30, -30, -30, -40, -50,
  ],
  b: [
    -20, -10, -10, -10, -10, -10, -10, -20,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 5, 10, 10, 5, 0, -10,
    -10, 5, 5, 10, 10, 5, 5, -10,
    -10, 0, 10, 10, 10, 10, 0, -10,
    -10, 10, 10, 10, 10, 10, 10, -10,
    -10, 5, 0, 0, 0, 0, 5, -10,
    -20, -10, -10, -10, -10, -10, -10, -20,
  ],
  r: [
    0, 0, 0, 0, 0, 0, 0, 0,
    5, 10, 10, 10, 10, 10, 10, 5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    0, 0, 0, 5, 5, 0, 0, 0,
  ],
  q: [
    -20, -10, -10, -5, -5, -10, -10, -20,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 5, 5, 5, 5, 0, -10,
    -5, 0, 5, 5, 5, 5, 0, -5,
    0, 0, 5, 5, 5, 5, 0, -5,
    -10, 5, 5, 5, 5, 5, 0, -10,
    -10, 0, 5, 0, 0, 0, 0, -10,
    -20, -10, -10, -5, -5, -10, -10, -20,
  ],
  k: [
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -20, -30, -30, -40, -40, -30, -30, -20,
    -10, -20, -20, -20, -20, -20, -20, -10,
    20, 20, 0, 0, 0, 0, 20, 20,
    20, 30, 10, 0, 0, 10, 30, 20,
  ],
};

// 评估：白方视角分值（白优为正）
function evaluate(board) {
  let s = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = board[idx(x, y)];
      if (!p) continue;
      const pst = p.c === 'white' ? PST[p.t][idx(x, y)] : PST[p.t][idx(x, 7 - y)];
      const v = VAL[p.t] + pst;
      s += p.c === 'white' ? v : -v;
    }
  }
  return s;
}

// 超时哨兵（用异常中断搜索，根部捕获后用已完成的层数结果）
const TIMEOUT = { timeout: true };

// 搜索用可变局面 make/unmake（只动搜索副本，不动入参 state）
function makeMove(s, move) {
  const [fx, fy] = move.from;
  const [tx, ty] = move.to;
  const piece = s.board[idx(fx, fy)];
  let capturedSq = [tx, ty];
  if (piece.t === 'p' && s.enPassant && tx === s.enPassant[0] && ty === s.enPassant[1]
      && !s.board[idx(tx, ty)]) {
    capturedSq = [tx, fy]; // 吃过路兵
  }
  const undo = {
    captured: s.board[idx(capturedSq[0], capturedSq[1])],
    capturedSq,
    castling: { ...s.castling },
    enPassant: s.enPassant,
    halfmove: s.halfmove,
    rookFrom: null,
    rookTo: null,
  };
  s.board[idx(capturedSq[0], capturedSq[1])] = EMPTY;
  s.board[idx(tx, ty)] = move.promotion ? { t: move.promotion, c: piece.c } : piece;
  s.board[idx(fx, fy)] = EMPTY;
  if (piece.t === 'k' && Math.abs(tx - fx) === 2) {
    const rookFromX = tx > fx ? 7 : 0;
    const rookToX = tx > fx ? 5 : 3;
    undo.rookFrom = [rookFromX, fy];
    undo.rookTo = [rookToX, fy];
    s.board[idx(rookToX, fy)] = s.board[idx(rookFromX, fy)];
    s.board[idx(rookFromX, fy)] = EMPTY;
  }
  // 易位权更新（与 applyMove 一致）
  if (piece.t === 'k') {
    if (piece.c === 'white') { s.castling.whiteK = false; s.castling.whiteQ = false; }
    else { s.castling.blackK = false; s.castling.blackQ = false; }
  }
  const rookHome = { '0,7': 'whiteQ', '7,7': 'whiteK', '0,0': 'blackQ', '7,0': 'blackK' };
  if (piece.t === 'r' && rookHome[`${fx},${fy}`]) s.castling[rookHome[`${fx},${fy}`]] = false;
  if (undo.captured && undo.captured.t === 'r' && rookHome[`${tx},${ty}`]) {
    s.castling[rookHome[`${tx},${ty}`]] = false;
  }
  s.enPassant = piece.t === 'p' && Math.abs(ty - fy) === 2 ? [fx, (fy + ty) / 2] : null;
  s.halfmove = piece.t === 'p' || undo.captured ? 0 : s.halfmove + 1;
  s.turn = other(s.turn);
  return undo;
}

function unmakeMove(s, move, undo) {
  const [fx, fy] = move.from;
  const [tx, ty] = move.to;
  s.turn = other(s.turn);
  const piece = s.board[idx(tx, ty)];
  s.board[idx(fx, fy)] = move.promotion ? { t: 'p', c: piece.c } : piece;
  s.board[idx(tx, ty)] = EMPTY;
  if (undo.captured) s.board[idx(undo.capturedSq[0], undo.capturedSq[1])] = undo.captured;
  if (undo.rookFrom) {
    s.board[idx(undo.rookFrom[0], undo.rookFrom[1])] = s.board[idx(undo.rookTo[0], undo.rookTo[1])];
    s.board[idx(undo.rookTo[0], undo.rookTo[1])] = EMPTY;
  }
  s.castling = undo.castling;
  s.enPassant = undo.enPassant;
  s.halfmove = undo.halfmove;
}

function isCapture(s, move) {
  if (s.board[idx(move.to[0], move.to[1])]) return true;
  const piece = s.board[idx(move.from[0], move.from[1])];
  return piece.t === 'p' && s.enPassant
    && move.to[0] === s.enPassant[0] && move.to[1] === s.enPassant[1];
}

// 着法排序：吃子优先（MVV-LVA），升变次之，利剪枝
function orderMoves(s, moves) {
  return moves
    .map((m) => {
      let score = 0;
      const victim = s.board[idx(m.to[0], m.to[1])];
      const attacker = s.board[idx(m.from[0], m.from[1])];
      if (victim) score = VAL[victim.t] * 10 - VAL[attacker.t];
      else if (isCapture(s, m)) score = VAL.p * 10 - VAL.p; // 吃过路兵
      if (m.promotion) score += VAL[m.promotion];
      return { m, score };
    })
    .sort((a, b) => b.score - a.score)
    .map((o) => o.m);
}

// 静态搜索（L5 用）：只延伸吃子/升变着法，避免视野效应；被将军时搜全部应招
function quiesce(s, alpha, beta, side, q, ctx) {
  if ((++ctx.nodes & 255) === 0 && Date.now() > ctx.deadline) throw TIMEOUT;
  const checked = inCheck(s.board, s.turn);
  if (!checked) {
    const standPat = side * evaluate(s.board);
    if (standPat >= beta) return beta;
    if (standPat > alpha) alpha = standPat;
    if (q >= 4) return alpha;
  }
  const moves = orderMoves(s, genLegal(s).filter((m) => checked || isCapture(s, m) || m.promotion));
  if (moves.length === 0) return checked ? -MATE + q : alpha;
  for (const m of moves) {
    const undo = makeMove(s, m);
    const score = -quiesce(s, -beta, -alpha, -side, q + 1, ctx);
    unmakeMove(s, m, undo);
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }
  return alpha;
}

// 负极大值搜索；side: 白 +1 / 黑 -1
function negamax(s, depth, alpha, beta, side, ply, ctx) {
  if ((++ctx.nodes & 255) === 0 && Date.now() > ctx.deadline) throw TIMEOUT;
  if (s.halfmove >= 100 || insufficientMaterial(s.board)) return 0; // 判和
  const moves = orderMoves(s, genLegal(s));
  if (moves.length === 0) {
    return inCheck(s.board, s.turn) ? -MATE + ply : 0; // 将死 / 逼和
  }
  if (depth === 0) {
    return ctx.quiesce ? quiesce(s, alpha, beta, side, 0, ctx) : side * evaluate(s.board);
  }
  let best = -Infinity;
  for (const m of moves) {
    const undo = makeMove(s, m);
    const score = -negamax(s, depth - 1, -beta, -alpha, -side, ply + 1, ctx);
    unmakeMove(s, m, undo);
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

// 难度 1..5（1 拉完了、2 NPC、3 人上人、4 顶级、5 夯），强度单调递增：
//   L1：50% 随手走棋（合法着法均匀随机），其余一层贪心 + 大抖动
//   L2：一层贪心 + 抖动（开局不千篇一律）
//   L3：两层 alpha-beta + 小抖动
//   L4：三层 alpha-beta
//   L5：四层 alpha-beta + 吃子静态搜索，迭代加深、约 800ms 超时回退上一层
const LEVEL_DEPTH = { 1: 1, 2: 1, 3: 2, 4: 3, 5: 4 };
const LEVEL_LIMIT_MS = { 1: 200, 2: 200, 3: 400, 4: 600, 5: 800 };
const LEVEL_JITTER = { 1: 120, 2: 60, 3: 12, 4: 4, 5: 0 };
const BLUNDER_RATE = 0.5; // L1 随手走棋的概率

export function aiMove(state, level = 2) {
  if (state.winner) return null;
  const lv = Math.max(1, Math.min(5, level | 0));
  const moves = legalMoves(state);
  if (moves.length === 0) return null;
  if (lv === 1 && Math.random() < BLUNDER_RATE) {
    return moves[(Math.random() * moves.length) | 0];
  }
  const targetDepth = LEVEL_DEPTH[lv] || 1;
  const jitter = LEVEL_JITTER[lv] || 0;
  const deadline = Date.now() + (LEVEL_LIMIT_MS[lv] || 400);
  const s = {
    board: state.board.slice(),
    turn: state.turn,
    castling: { ...state.castling },
    enPassant: state.enPassant ? [...state.enPassant] : null,
    halfmove: state.halfmove,
  };
  const side = state.turn === 'white' ? 1 : -1;
  let bestMove = moves[0]; // 兜底：总有合法着法可走
  // 迭代加深：先浅后深，超时则用上一层已完成的结果
  for (let depth = 1; depth <= targetDepth; depth++) {
    const ctx = { deadline, nodes: 0, quiesce: lv === 5 };
    let alpha = -Infinity;
    let depthBest = null;
    try {
      for (const m of orderMoves(s, moves)) {
        const undo = makeMove(s, m);
        const score = -negamax(s, depth - 1, -Infinity, -alpha, -side, 1, ctx)
          + (jitter ? (Math.random() * 2 - 1) * jitter : 0);
        unmakeMove(s, m, undo);
        if (score > alpha) {
          alpha = score;
          depthBest = m;
        }
        if (Date.now() > deadline) throw TIMEOUT;
      }
      if (depthBest) bestMove = depthBest;
    } catch (e) {
      if (e !== TIMEOUT) throw e;
      break; // 超时：保留上一深度的最佳着法
    }
  }
  return bestMove;
}

// 着法字符串：UCI 格式，如 "e2e4"、升变 "e7e8q"
export function moveToString(move) {
  if (!move || !Array.isArray(move.from) || !Array.isArray(move.to)) return '';
  const sq = ([x, y]) => 'abcdefgh'[x] + (8 - y);
  return sq(move.from) + sq(move.to) + (move.promotion || '');
}

export function parseMove(str) {
  if (typeof str !== 'string') return null;
  const m = str.trim().toLowerCase().match(/^([a-h])([1-8])([a-h])([1-8])([qrbn])?$/);
  if (!m) return null;
  const move = {
    from: [m[1].charCodeAt(0) - 97, 8 - parseInt(m[2], 10)],
    to: [m[3].charCodeAt(0) - 97, 8 - parseInt(m[4], 10)],
  };
  if (m[5]) move.promotion = m[5];
  return move;
}
