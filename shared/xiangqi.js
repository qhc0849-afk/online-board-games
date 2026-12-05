// 象棋：9x10，红先行
// 纯 ES Module，零依赖、无 Node API，浏览器与 Worker 可直接 import
// 坐标：x 0..8（左到右），y 0..9（红方底线 y=9 在下，黑方 y=0 在上）
// state.board 为长度 90 的数组，元素为 null 或 { t: 'R'|'N'|'B'|'A'|'K'|'C'|'P', c: 'red'|'black' }
//   R 车 N 马 B 相/象 A 士 K 将/帅 C 炮 P 兵/卒
// 着法：{ from: [x, y], to: [x, y] }
// 规则：马腿、象眼、九宫、过河、炮隔子、将帅照面禁着、将军/绝杀；
//   长打按“禁止长捉”简化为允许（见 legalMoves 注释）

export const W = 9;
export const H = 10;

const EMPTY = null;

function idx(x, y) {
  return y * W + x;
}

function inBoard(x, y) {
  return x >= 0 && x < W && y >= 0 && y < H;
}

function other(color) {
  return color === 'red' ? 'black' : 'red';
}

// 九宫：红 y 7..9，黑 y 0..2；x 均为 3..5
function inPalace(x, y, color) {
  if (x < 3 || x > 5) return false;
  return color === 'red' ? y >= 7 && y <= 9 : y >= 0 && y <= 2;
}

// 是否已过河：红兵 y<=4，黑卒 y>=5
function crossedRiver(y, color) {
  return color === 'red' ? y <= 4 : y >= 5;
}

// 初始局面
export function createGame() {
  const board = new Array(W * H).fill(EMPTY);
  const back = ['R', 'N', 'B', 'A', 'K', 'A', 'B', 'N', 'R'];
  for (let x = 0; x < W; x++) {
    board[idx(x, 0)] = { t: back[x], c: 'black' };
    board[idx(x, 9)] = { t: back[x], c: 'red' };
  }
  board[idx(1, 2)] = { t: 'C', c: 'black' };
  board[idx(7, 2)] = { t: 'C', c: 'black' };
  board[idx(1, 7)] = { t: 'C', c: 'red' };
  board[idx(7, 7)] = { t: 'C', c: 'red' };
  for (const x of [0, 2, 4, 6, 8]) {
    board[idx(x, 3)] = { t: 'P', c: 'black' };
    board[idx(x, 6)] = { t: 'P', c: 'red' };
  }
  return { board, turn: 'red', moveCount: 0, winner: null, endReason: '' };
}

// 找到某方将/帅的位置
function findGeneral(board, color) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = board[idx(x, y)];
      if (p && p.t === 'K' && p.c === color) return [x, y];
    }
  }
  return null;
}

// 生成位于 (x, y) 的棋子的伪合法着法（不含“走后己方被将军”过滤；不含吃将）
function genPseudoMoves(board, x, y) {
  const p = board[idx(x, y)];
  if (!p) return [];
  const moves = [];
  const push = (tx, ty) => {
    if (!inBoard(tx, ty)) return;
    const t = board[idx(tx, ty)];
    if (!t) {
      moves.push({ from: [x, y], to: [tx, ty] });
    } else if (t.c !== p.c && t.t !== 'K') {
      // 可以吃对方棋子，但将/帅本身不可作为吃子目标（将死由绝杀判定）
      moves.push({ from: [x, y], to: [tx, ty] });
    }
  };
  const dirs4 = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  switch (p.t) {
    case 'R': {
      // 车：直线滑动
      for (const [dx, dy] of dirs4) {
        let nx = x + dx;
        let ny = y + dy;
        while (inBoard(nx, ny)) {
          const t = board[idx(nx, ny)];
          if (!t) {
            moves.push({ from: [x, y], to: [nx, ny] });
          } else {
            if (t.c !== p.c && t.t !== 'K') moves.push({ from: [x, y], to: [nx, ny] });
            break;
          }
          nx += dx;
          ny += dy;
        }
      }
      break;
    }
    case 'N': {
      // 马：日字；马腿（正交方向第一格）有子则蹩住
      const jumps = [
        [1, 2, 0, 1],
        [2, 1, 1, 0],
        [2, -1, 1, 0],
        [1, -2, 0, -1],
        [-1, -2, 0, -1],
        [-2, -1, -1, 0],
        [-2, 1, -1, 0],
        [-1, 2, 0, 1],
      ];
      for (const [dx, dy, lx, ly] of jumps) {
        if (board[idx(x + lx, y + ly)]) continue; // 马腿被蹩
        push(x + dx, y + dy);
      }
      break;
    }
    case 'B': {
      // 相/象：田字，象眼（中点）有子则塞住，且不得过河
      for (const [dx, dy] of [
        [2, 2],
        [2, -2],
        [-2, 2],
        [-2, -2],
      ]) {
        const ex = x + dx / 2;
        const ey = y + dy / 2;
        const tx = x + dx;
        const ty = y + dy;
        if (!inBoard(tx, ty)) continue;
        if (board[idx(ex, ey)]) continue; // 象眼被塞
        if (p.c === 'red' && ty < 5) continue; // 红相不过河
        if (p.c === 'black' && ty > 4) continue; // 黑象不过河
        push(tx, ty);
      }
      break;
    }
    case 'A': {
      // 士：九宫内斜走一格
      for (const [dx, dy] of [
        [1, 1],
        [1, -1],
        [-1, 1],
        [-1, -1],
      ]) {
        if (inPalace(x + dx, y + dy, p.c)) push(x + dx, y + dy);
      }
      break;
    }
    case 'K': {
      // 将/帅：九宫内直走一格（照面由走后被将军过滤覆盖）
      for (const [dx, dy] of dirs4) {
        if (inPalace(x + dx, y + dy, p.c)) push(x + dx, y + dy);
      }
      break;
    }
    case 'C': {
      // 炮：无子时直线行走如车；吃子须恰隔一子（炮架）
      for (const [dx, dy] of dirs4) {
        let nx = x + dx;
        let ny = y + dy;
        let screen = false; // 是否已遇到炮架
        while (inBoard(nx, ny)) {
          const t = board[idx(nx, ny)];
          if (!screen) {
            if (!t) {
              moves.push({ from: [x, y], to: [nx, ny] });
            } else {
              screen = true; // 第一子为炮架，不可落、不可吃
            }
          } else {
            // 炮架之后遇到的第一子可吃（须为对方且非将），之后截止
            if (t) {
              if (t.c !== p.c && t.t !== 'K') moves.push({ from: [x, y], to: [nx, ny] });
              break;
            }
          }
          nx += dx;
          ny += dy;
        }
      }
      break;
    }
    case 'P': {
      // 兵/卒：前进一格；过河后可左右平移，永不后退
      const fwd = p.c === 'red' ? -1 : 1;
      push(x, y + fwd);
      if (crossedRiver(y, p.c)) {
        push(x - 1, y);
        push(x + 1, y);
      }
      break;
    }
  }
  return moves;
}

// 判定 (tx, ty) 是否被 byColor 一方攻击（含将帅照面：对方将帅同列无子相隔即攻击）
function isSquareAttacked(board, tx, ty, byColor) {
  // 将帅照面：对方将帅在同一列且中间无子
  const g = findGeneral(board, byColor);
  if (g && g[0] === tx) {
    const [gx, gy] = g;
    const step = gy < ty ? 1 : -1;
    let blocked = false;
    for (let y = gy + step; y !== ty; y += step) {
      if (board[idx(tx, y)]) {
        blocked = true;
        break;
      }
    }
    if (!blocked) return true;
  }
  // 车/炮沿四向的攻击：从目标点向外扫描
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    let nx = tx + dx;
    let ny = ty + dy;
    let first = null; // 沿该方向遇到的第一子
    let second = null; // 第二子
    while (inBoard(nx, ny) && !second) {
      const t = board[idx(nx, ny)];
      if (t) {
        if (!first) first = t;
        else second = t;
      }
      nx += dx;
      ny += dy;
    }
    if (first && first.c === byColor && first.t === 'R') return true; // 车无间隔攻击
    // 炮：恰隔一子攻击（第一子为炮架，第二子为炮）
    if (first && second && second.c === byColor && second.t === 'C') return true;
  }
  // 马的攻击：8 个马位；马腿是马身旁的正交格（须为空），须以马的位置算
  for (const [dx, dy] of [
    [1, 2],
    [2, 1],
    [2, -1],
    [1, -2],
    [-1, -2],
    [-2, -1],
    [-2, 1],
    [-1, 2],
  ]) {
    const hx = tx + dx;
    const hy = ty + dy;
    if (!inBoard(hx, hy)) continue;
    // 马腿：沿长边方向从马退一格（|dx|=2 时腿在 (tx+dx/2, ty+dy)，|dy|=2 时在 (tx+dx, ty+dy/2)）
    const legX = Math.abs(dx) === 2 ? tx + dx / 2 : tx + dx;
    const legY = Math.abs(dy) === 2 ? ty + dy / 2 : ty + dy;
    if (board[idx(legX, legY)]) continue;
    const t = board[idx(hx, hy)];
    if (t && t.c === byColor && t.t === 'N') return true;
  }
  // 相/象、士、将的攻击（均只攻击邻近格）
  for (const [dx, dy] of [
    [2, 2],
    [2, -2],
    [-2, 2],
    [-2, -2],
  ]) {
    const ex = tx + dx;
    const ey = ty + dy;
    if (!inBoard(ex, ey)) continue;
    if (board[idx(tx + dx / 2, ty + dy / 2)]) continue; // 象眼被塞
    const t = board[idx(ex, ey)];
    if (t && t.c === byColor && t.t === 'B') return true;
  }
  for (const [dx, dy] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ]) {
    const ax = tx + dx;
    const ay = ty + dy;
    if (!inBoard(ax, ay)) continue;
    const t = board[idx(ax, ay)];
    if (t && t.c === byColor && t.t === 'A') return true;
  }
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    const kx = tx + dx;
    const ky = ty + dy;
    if (!inBoard(kx, ky)) continue;
    const t = board[idx(kx, ky)];
    if (t && t.c === byColor && t.t === 'K') return true;
  }
  // 兵/卒的攻击：对方兵在本格的前进/平移来源处
  // 红兵从 (tx, ty+1) 前进而来，过河后可从 (tx±1, ty) 平移而来
  const redFwd = [tx, ty + 1];
  if (inBoard(redFwd[0], redFwd[1])) {
    const t = board[idx(redFwd[0], redFwd[1])];
    if (t && t.c === byColor && t.t === 'P' && byColor === 'red') return true;
  }
  const blackFwd = [tx, ty - 1];
  if (inBoard(blackFwd[0], blackFwd[1])) {
    const t = board[idx(blackFwd[0], blackFwd[1])];
    if (t && t.c === byColor && t.t === 'P' && byColor === 'black') return true;
  }
  if (byColor === 'red' && ty <= 4) {
    // 红兵已过河，平移攻击
    for (const px of [tx - 1, tx + 1]) {
      if (!inBoard(px, ty)) continue;
      const t = board[idx(px, ty)];
      if (t && t.c === 'red' && t.t === 'P') return true;
    }
  }
  if (byColor === 'black' && ty >= 5) {
    for (const px of [tx - 1, tx + 1]) {
      if (!inBoard(px, ty)) continue;
      const t = board[idx(px, ty)];
      if (t && t.c === 'black' && t.t === 'P') return true;
    }
  }
  return false;
}

// 某方是否正被将军
export function inCheck(board, color) {
  const g = findGeneral(board, color);
  if (!g) return false;
  return isSquareAttacked(board, g[0], g[1], other(color));
}

// 棋盘层面的合法着法（供搜索复用）
function legalMovesOnBoard(board, color) {
  const moves = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = board[idx(x, y)];
      if (!p || p.c !== color) continue;
      for (const m of genPseudoMoves(board, x, y)) {
        // 试走：走后己方将仍被将军（或形成将帅照面）则禁着
        const nb = board.slice();
        nb[idx(m.to[0], m.to[1])] = p;
        nb[idx(m.from[0], m.from[1])] = EMPTY;
        if (!inCheck(nb, color)) moves.push(m);
      }
    }
  }
  return moves;
}

export function legalMoves(state) {
  if (state.winner) return [];
  return legalMovesOnBoard(state.board, state.turn);
}

function sameMove(a, b) {
  return (
    a.from[0] === b.from[0] &&
    a.from[1] === b.from[1] &&
    a.to[0] === b.to[0] &&
    a.to[1] === b.to[1]
  );
}

// 纯函数：返回新 state，不修改入参
export function applyMove(state, move) {
  const events = { captured: [], winner: null, reason: '', check: false };
  if (state.winner || !move || !Array.isArray(move.from) || !Array.isArray(move.to)) {
    return { state, events: { ...events, illegal: true, reason: '非法着法' } };
  }
  const legal = legalMoves(state);
  if (!legal.some((m) => sameMove(m, move))) {
    return { state, events: { ...events, illegal: true, reason: '非法着法' } };
  }
  const board = state.board.slice();
  const piece = board[idx(move.from[0], move.from[1])];
  const captured = board[idx(move.to[0], move.to[1])];
  board[idx(move.to[0], move.to[1])] = piece;
  board[idx(move.from[0], move.from[1])] = EMPTY;
  const nextTurn = other(state.turn);
  const check = inCheck(board, nextTurn);
  let winner = null;
  let endReason = '';
  // 对手无合法着法：被将军为绝杀，未被将军为困毙（中规困毙判负）
  if (legalMovesOnBoard(board, nextTurn).length === 0) {
    winner = state.turn;
    endReason = check ? '将死' : '困毙';
  }
  const newState = {
    board,
    turn: nextTurn,
    moveCount: state.moveCount + 1,
    winner,
    endReason,
    lastMove: { from: [...move.from], to: [...move.to] },
  };
  events.captured = captured ? [captured] : [];
  events.winner = winner;
  events.reason = endReason;
  events.check = check;
  return { state: newState, events };
}

export function status(state) {
  if (state.winner === 'red') {
    return { phase: 'finished', winner: 'red', reason: state.endReason === '将死' ? '红方将死黑方获胜' : '红方获胜（黑方困毙）' };
  }
  if (state.winner === 'black') {
    return { phase: 'finished', winner: 'black', reason: state.endReason === '将死' ? '黑方将死红方获胜' : '黑方获胜（红方困毙）' };
  }
  return { phase: 'playing', winner: null, reason: '对局进行中' };
}

// ---- AI：alpha-beta + 子力/位置评估 ----

const VAL = { R: 600, N: 270, C: 300, B: 120, A: 120, P: 60, K: 0 };
const MATE = 100000;

// 评估：红方视角分值（红优为正）
function evaluate(board) {
  let s = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = board[idx(x, y)];
      if (!p) continue;
      let v = VAL[p.t];
      if (p.t === 'P') {
        // 兵/卒：过河加分，前进加分
        const adv = p.c === 'red' ? 6 - y : y - 3;
        v += Math.max(0, adv) * 10;
        if (crossedRiver(y, p.c)) v += 60;
      } else if (p.t === 'N' || p.t === 'C') {
        // 马炮居中略有加分
        if (x >= 2 && x <= 6) v += 8;
      }
      s += p.c === 'red' ? v : -v;
    }
  }
  return s;
}

// 增强评估（L4/L5 用）：在 evaluate 基础上加位置分，
// 马/炮/车居中、马过河、兵居中有额外加分，位置感优于基础评估
function evaluateEx(board) {
  let s = evaluate(board);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = board[idx(x, y)];
      if (!p) continue;
      let v = 0;
      if (p.t === 'N') {
        if (x >= 2 && x <= 6) v += 4;
        if ((p.c === 'red' && y <= 4) || (p.c === 'black' && y >= 5)) v += 10; // 马过河
      } else if (p.t === 'C') {
        if (x >= 3 && x <= 5) v += 8; // 炮居中
      } else if (p.t === 'R') {
        if (x >= 2 && x <= 6) v += 6;
        if ((p.c === 'red' && y <= 4) || (p.c === 'black' && y >= 5)) v += 6; // 车过河
      } else if (p.t === 'P') {
        if (x >= 3 && x <= 5) v += 4;
      }
      s += p.c === 'red' ? v : -v;
    }
  }
  return s;
}

// 超时哨兵（用异常中断搜索，根部捕获后用已完成的层数结果）
const TIMEOUT = { timeout: true };

function makeMove(board, move) {
  const piece = board[idx(move.from[0], move.from[1])];
  const captured = board[idx(move.to[0], move.to[1])];
  board[idx(move.to[0], move.to[1])] = piece;
  board[idx(move.from[0], move.from[1])] = EMPTY;
  return captured;
}

function unmakeMove(board, move, captured) {
  const piece = board[idx(move.to[0], move.to[1])];
  board[idx(move.from[0], move.from[1])] = piece;
  board[idx(move.to[0], move.to[1])] = captured;
}

// 着法排序：吃子优先（被吃子价值高、吃子者价值低者靠前），利剪枝
function orderMoves(board, moves) {
  return moves
    .map((m) => {
      const victim = board[idx(m.to[0], m.to[1])];
      const attacker = board[idx(m.from[0], m.from[1])];
      const s = victim ? VAL[victim.t] * 10 - VAL[attacker.t] : 0;
      return { m, s };
    })
    .sort((a, b) => b.s - a.s)
    .map((o) => o.m);
}

// 静态搜索（L5 用）：只延伸吃子着法，避免“吃子后局面被误判”的视野效应；
// 吃子链上限 3 层，超时抛 TIMEOUT 由根部捕获
function quiesce(board, alpha, beta, side, q, ctx) {
  if ((++ctx.nodes & 255) === 0 && Date.now() > ctx.deadline) throw TIMEOUT;
  const standPat = side * ctx.evalFn(board);
  if (standPat >= beta) return beta;
  if (standPat > alpha) alpha = standPat;
  if (q >= 3) return alpha;
  const color = side === 1 ? 'red' : 'black';
  const caps = orderMoves(
    board,
    legalMovesOnBoard(board, color).filter((m) => board[idx(m.to[0], m.to[1])]),
  );
  for (const m of caps) {
    const captured = makeMove(board, m);
    const score = -quiesce(board, -beta, -alpha, -side, q + 1, ctx);
    unmakeMove(board, m, captured);
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }
  return alpha;
}

// 负极大值搜索；side: 红 +1 / 黑 -1；ctx: { deadline, nodes, evalFn, quiesce }
function negamax(board, depth, alpha, beta, side, ply, ctx, canExt = true) {
  if ((++ctx.nodes & 255) === 0 && Date.now() > ctx.deadline) throw TIMEOUT;
  const color = side === 1 ? 'red' : 'black';
  const moves = orderMoves(board, legalMovesOnBoard(board, color));
  if (moves.length === 0) return -MATE + ply; // 绝杀/困毙：轮到走棋方输
  if (depth === 0) {
    // L5 将军延伸：轮到走棋方被将军时不直接静态评估，多搜一层
    // （每条搜索线最多延一次，避免无限延伸；超时由 deadline 兜底）
    if (ctx.extendCheck && canExt && inCheck(board, color)) {
      return negamax(board, 1, alpha, beta, side, ply, ctx, false);
    }
    return ctx.quiesce ? quiesce(board, alpha, beta, side, 0, ctx) : side * ctx.evalFn(board);
  }
  let best = -Infinity;
  for (const m of moves) {
    const captured = makeMove(board, m);
    const score = -negamax(board, depth - 1, -beta, -alpha, -side, ply + 1, ctx);
    unmakeMove(board, m, captured);
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

// 难度 1..5（1 拉完了、2 NPC、3 人上人、4 顶级、5 夯），强度单调递增：
//   L1：深度 1 + 25% 随手走棋（合法着法中均匀随机）
//   L2：深度 2、基础评估（旧 2 档）
//   L3：深度 3、基础评估（旧 3 档）
//   L4：深度 4、增强评估（位置分）
//   L5：深度 5（迭代加深，超时回退 4 层）、增强评估 + 吃子静态搜索 + 将军延伸
// 迭代加深：先浅后深，超时用上一层已完成的结果；单步耗时上限见 LEVEL_LIMIT_MS
const LEVEL_DEPTH = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 };
const LEVEL_LIMIT_MS = { 1: 200, 2: 200, 3: 800, 4: 2000, 5: 2000 };
const BLUNDER_RATE = 0.25; // L1 随手走棋的概率

export function aiMove(state, level = 2) {
  if (state.winner) return null;
  const lv = Math.max(1, Math.min(5, level | 0));
  const moves = legalMoves(state);
  if (moves.length === 0) return null;
  // L1：随手走棋——25% 概率在合法着法中均匀随机
  if (lv === 1 && Math.random() < BLUNDER_RATE) {
    return moves[(Math.random() * moves.length) | 0];
  }
  const targetDepth = LEVEL_DEPTH[lv] || 2;
  const deadline = Date.now() + (LEVEL_LIMIT_MS[lv] || 800);
  const board = state.board.slice(); // 搜索在副本上进行，不动入参
  const side = state.turn === 'red' ? 1 : -1;
  const evalFn = lv >= 4 ? evaluateEx : evaluate;
  let bestMove = moves[0]; // 兜底：总有合法着法可走
  // 迭代加深：先浅后深，超时则用上一层已完成的结果
  for (let depth = 1; depth <= targetDepth; depth++) {
    const ctx = { deadline, nodes: 0, evalFn, quiesce: lv === 5, extendCheck: lv === 5 };
    let alpha = -Infinity;
    let depthBest = null;
    try {
      for (const m of orderMoves(board, moves)) {
        const captured = makeMove(board, m);
        const score = -negamax(board, depth - 1, -Infinity, -alpha, -side, 1, ctx);
        unmakeMove(board, m, captured);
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

// 着法字符串："1,7-1,0"（fromX,fromY-toX,toY）
export function moveToString(move) {
  if (!move || !Array.isArray(move.from) || !Array.isArray(move.to)) return '';
  return `${move.from[0]},${move.from[1]}-${move.to[0]},${move.to[1]}`;
}

export function parseMove(str) {
  if (typeof str !== 'string') return null;
  const m = str.trim().match(/^(\d),(\d{1,2})-(\d),(\d{1,2})$/);
  if (!m) return null;
  const from = [parseInt(m[1], 10), parseInt(m[2], 10)];
  const to = [parseInt(m[3], 10), parseInt(m[4], 10)];
  if (!inBoard(from[0], from[1]) || !inBoard(to[0], to[1])) return null;
  return { from, to };
}
