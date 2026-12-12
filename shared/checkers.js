// 中国跳棋（六角星跳棋，2 人版）：黑方（底部营地）先行，白方（顶部营地）后行，
// 先把 10 子全部送进对方营地者胜。不吃子：可单步、可隔子跳跃并连跳。
// 纯 ES Module，零依赖、无 Node API，浏览器与 Worker 可直接 import
// 坐标：轴向坐标 axial (q, r)，六个方向 D（见下）。棋盘 121 格 =
//       中央六边形 61 格 + 六个三角营地各 10 格。
// 状态：{ pieces: { black: [[q,r]×10], white: [[q,r]×10] }, turn,
//         moveCount, winner, lastMove: null | { path: [[q,r],...], color } }
// 着法：{ path: [[q,r], ...] }，path[0] 为起点，后续为每一步落点；
//       单步 path 长 2，连跳每个前缀都是合法着法（中途可停）。

// 六个相邻方向
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

function key(q, r) {
  return q + ',' + r;
}

// 绕中心旋转 60°：(q, r) -> (-r, q + r)
function rot([q, r]) {
  return [-r, q + r];
}

// 白方营地（顶部三角，10 格）：r <= -5, q <= 4, q + r >= -4
function topCamp() {
  const cells = [];
  for (let r = -8; r <= -5; r++) {
    for (let q = -4 - r; q <= 4; q++) cells.push([q, r]);
  }
  return cells;
}

// 黑方营地（底部三角，10 格）：r >= 5, q >= -4, q + r <= 4
function bottomCamp() {
  const cells = [];
  for (let r = 5; r <= 8; r++) {
    for (let q = -4; q <= 4 - r; q++) cells.push([q, r]);
  }
  return cells;
}

export const HOME_WHITE = topCamp();
export const HOME_BLACK = bottomCamp();

// 全部 121 格：中央六边形 + 顶部三角旋转 0..5 次得到的六个三角
export const BOARD_CELLS = (() => {
  const seen = new Set();
  const cells = [];
  const add = (q, r) => {
    const k = key(q, r);
    if (!seen.has(k)) {
      seen.add(k);
      cells.push([q, r]);
    }
  };
  for (let q = -4; q <= 4; q++) {
    for (let r = -4; r <= 4; r++) {
      if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) <= 4) add(q, r);
    }
  }
  let tri = HOME_WHITE;
  for (let i = 0; i < 6; i++) {
    for (const [q, r] of tri) add(q, r);
    tri = tri.map(rot);
  }
  return cells;
})();

const CELL_SET = new Set(BOARD_CELLS.map(([q, r]) => key(q, r)));
const HOME_SET = {
  black: new Set(HOME_BLACK.map(([q, r]) => key(q, r))),
  white: new Set(HOME_WHITE.map(([q, r]) => key(q, r))),
};

// (q, r) 是否为棋盘格
export function isCell(q, r) {
  return CELL_SET.has(key(q, r));
}

function otherTurn(turn) {
  return turn === 'black' ? 'white' : 'black';
}

// 某方的目标营地（对方营地）
function targetHome(color) {
  return color === 'black' ? HOME_WHITE : HOME_BLACK;
}

function targetHomeSet(color) {
  return color === 'black' ? HOME_SET.white : HOME_SET.black;
}

// 六边形距离
function hexDist([aq, ar], [bq, br]) {
  const dq = aq - bq;
  const dr = ar - br;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

// 创建新对局：黑白各 10 子摆满自家营地，黑先行。
// options.pieces / options.turn 可覆盖摆残局（教程/测试用），pieces 会深拷贝。
export function createGame(options = {}) {
  const pieces = options.pieces
    ? {
        black: (options.pieces.black || []).map(([q, r]) => [q, r]),
        white: (options.pieces.white || []).map(([q, r]) => [q, r]),
      }
    : {
        black: HOME_BLACK.map(([q, r]) => [q, r]),
        white: HOME_WHITE.map(([q, r]) => [q, r]),
      };
  return {
    pieces,
    turn: options.turn === 'white' ? 'white' : 'black',
    moveCount: 0,
    winner: null,
    lastMove: null,
  };
}

// 一方是否已获胜：10 子全部进入对方营地
function hasWon(pieces, color) {
  const mine = pieces[color];
  if (mine.length !== 10) return false;
  const home = targetHomeSet(color);
  return mine.every(([q, r]) => home.has(key(q, r)));
}

function winnerOf(state) {
  if (state.winner) return state.winner;
  if (hasWon(state.pieces, 'black')) return 'black';
  if (hasWon(state.pieces, 'white')) return 'white';
  return null;
}

function winReason(color) {
  return color === 'black'
    ? '黑方十子全部到达对方营地'
    : '白方十子全部到达对方营地';
}

export function status(state) {
  const winner = winnerOf(state);
  if (winner) {
    return { over: true, phase: 'finished', winner, reason: winReason(winner) };
  }
  return { over: false, phase: 'playing', winner: null, reason: '对局进行中' };
}

// 全部棋子占位集合（key 字符串）
function occupancy(state) {
  const occ = new Set();
  for (const color of ['black', 'white']) {
    for (const [q, r] of state.pieces[color]) occ.add(key(q, r));
  }
  return occ;
}

// 合法着法：当前方每子的全部单步 + 全部连跳路径（每个前缀都算一着）。
// 同一子同一终点的多条路径只保留跳数最多的一条。终局后返回 []。
export function legalMoves(state) {
  if (winnerOf(state)) return [];
  const color = state.turn;
  const occ = occupancy(state);
  const camp = targetHomeSet(color);
  const moves = [];

  for (const [sq, sr] of state.pieces[color]) {
    // 已进入对方营地的子不能再移出：整条路径（含中间格）都须留在营地内
    const inCamp = camp.has(key(sq, sr));
    const allowed = (q, r) => isCell(q, r) && (!inCamp || camp.has(key(q, r)));
    // 同终点去重：endKey -> path（保留最长，即跳数最多）
    const best = new Map();
    const record = (path) => {
      const end = path[path.length - 1];
      const k = key(end[0], end[1]);
      const prev = best.get(k);
      if (!prev || path.length > prev.length) best.set(k, path);
    };

    // 单步：相邻空位
    for (const [dq, dr] of DIRS) {
      const q = sq + dq;
      const r = sr + dr;
      if (allowed(q, r) && !occ.has(key(q, r))) record([[sq, sr], [q, r]]);
    }

    // 连跳：DFS 枚举，visited 防环（不能重复落回已访问格，含起点）
    const visited = new Set([key(sq, sr)]);
    const path = [[sq, sr]];
    const dfs = (cq, cr) => {
      for (const [dq, dr] of DIRS) {
        const mq = cq + dq;
        const mr = cr + dr;
        const lq = cq + 2 * dq;
        const lr = cr + 2 * dr;
        if (!occ.has(key(mq, mr))) continue; // 隔子须有子（任意颜色）
        if (!allowed(lq, lr)) continue;
        const lk = key(lq, lr);
        if (occ.has(lk) || visited.has(lk)) continue;
        visited.add(lk);
        path.push([lq, lr]);
        record(path.map(([q, r]) => [q, r]));
        dfs(lq, lr);
        path.pop();
        visited.delete(lk);
      }
    };
    dfs(sq, sr);

    for (const p of best.values()) moves.push({ path: p });
  }
  return moves;
}

// 校验着法，合法返回跳数（单步 0），非法返回 -1
function validateMove(state, move) {
  if (winnerOf(state)) return -1;
  const path = move && move.path;
  if (!Array.isArray(path) || path.length < 2) return -1;
  for (const pt of path) {
    if (!Array.isArray(pt) || pt.length !== 2) return -1;
    if (!Number.isInteger(pt[0]) || !Number.isInteger(pt[1])) return -1;
    if (!isCell(pt[0], pt[1])) return -1;
  }
  const color = state.turn;
  const [sq, sr] = path[0];
  // 起点须有己子
  if (!state.pieces[color].some(([q, r]) => q === sq && r === sr)) return -1;
  // 不能重复落回已访问格
  const seen = new Set();
  for (const [q, r] of path) {
    const k = key(q, r);
    if (seen.has(k)) return -1;
    seen.add(k);
  }
  const occ = occupancy(state);
  occ.delete(key(sq, sr)); // 移动中的子原位视为已空
  // 落点（含中间落点）须为空
  for (let i = 1; i < path.length; i++) {
    if (occ.has(key(path[i][0], path[i][1]))) return -1;
  }
  // 已进对方营地的子整条路径不得出营地
  const camp = targetHomeSet(color);
  if (camp.has(key(sq, sr))) {
    for (const [q, r] of path) {
      if (!camp.has(key(q, r))) return -1;
    }
  }
  // 逐步校验：单步与跳跃不能混走，第一步是单步则全程只能一步
  let jumps = 0;
  for (let i = 1; i < path.length; i++) {
    const dq = path[i][0] - path[i - 1][0];
    const dr = path[i][1] - path[i - 1][1];
    const isStep = DIRS.some(([a, b]) => a === dq && b === dr);
    const isJump =
      dq % 2 === 0 &&
      dr % 2 === 0 &&
      DIRS.some(([a, b]) => a === dq / 2 && b === dr / 2);
    if (isStep) {
      if (i !== 1 || path.length !== 2) return -1;
    } else if (isJump) {
      const mq = path[i - 1][0] + dq / 2;
      const mr = path[i - 1][1] + dr / 2;
      if (!occ.has(key(mq, mr))) return -1; // 隔空不能跳
      jumps++;
    } else {
      return -1;
    }
  }
  return jumps;
}

// 纯函数：返回新 state，不修改入参。非法着法返回原 state + events.illegal。
export function applyMove(state, move) {
  const events = { captured: [], capture: false, winner: null, reason: '', jumps: 0 };
  const jumps = validateMove(state, move);
  if (jumps < 0) {
    return { state, events: { ...events, illegal: true, reason: '非法着法' } };
  }
  const color = state.turn;
  const path = move.path.map(([q, r]) => [q, r]);
  const [sq, sr] = path[0];
  const [eq, er] = path[path.length - 1];
  const pieces = {
    black: state.pieces.black.map(([q, r]) => [q, r]),
    white: state.pieces.white.map(([q, r]) => [q, r]),
  };
  const idx = pieces[color].findIndex(([q, r]) => q === sq && r === sr);
  pieces[color][idx] = [eq, er];

  const winner = hasWon(pieces, color) ? color : null;
  const newState = {
    pieces,
    turn: winner ? color : otherTurn(color),
    moveCount: state.moveCount + 1,
    winner,
    lastMove: { path, color },
  };
  events.winner = winner;
  events.reason = winner ? winReason(winner) : '';
  events.jumps = jumps;
  return { state: newState, events };
}

export function moveToString(move) {
  if (!move || !Array.isArray(move.path) || move.path.length < 2) return '';
  return move.path.map(([q, r]) => `${q},${r}`).join('>');
}

// 解析 "0,5>0,4>0,2" 形式，非法返回 null
export function parseMove(str) {
  if (typeof str !== 'string') return null;
  const parts = str.trim().split('>');
  if (parts.length < 2) return null;
  const path = [];
  for (const part of parts) {
    const m = part.trim().match(/^(-?\d+)\s*,\s*(-?\d+)$/);
    if (!m) return null;
    const q = parseInt(m[1], 10);
    const r = parseInt(m[2], 10);
    if (!isCell(q, r)) return null;
    path.push([q, r]);
  }
  return { path };
}

// ---- AI：5 档单调递增 ----
// 难度 1..5（1 拉完了、2 NPC、3 人上人、4 顶级、5 夯）：
//   评估：一子的代价 = 到目标营地最近格的距离（主）+ 到营地尖格的距离（次，
//         促使进营后往深处填、让出入口）；全队代价 = 各子之和 + 落后子
//         （代价最大者）额外权重，防留尾巴。分数 = -全队代价。
//   L1：纯随机
//   L2：贪心 + 大噪声
//   L3：贪心 + 小噪声（落后子权重略低）
//   L4：贪心最优（无噪声，完整评估）
//   L5：L4 评估取前 12 着，逐一模拟对手最佳回应，
//       价值 = 己方分 - 0.1 × 对手回应收益（部分惩罚给对手搭梯子）

// 目标营地尖格：白营地 (4,-8)，黑营地 (-4,8)
const TIP = { black: [4, -8], white: [-4, 8] };

function pieceCost([q, r], color) {
  let dCamp = Infinity;
  for (const cell of targetHome(color)) {
    const d = hexDist([q, r], cell);
    if (d < dCamp) dCamp = d;
    if (dCamp === 0) break;
  }
  return dCamp * 8 + hexDist([q, r], TIP[color]);
}

// 局面分（站在 color 一方，越高越好）；lagWeight 为落后子额外权重
function evaluate(state, color, lagWeight) {
  let sum = 0;
  let max = 0;
  for (const piece of state.pieces[color]) {
    const c = pieceCost(piece, color);
    sum += c;
    if (c > max) max = c;
  }
  return -(sum + lagWeight * max);
}

// 内部快速落子（不校验），供 AI 模拟
function applyUnchecked(state, move) {
  const color = state.turn;
  const [sq, sr] = move.path[0];
  const [eq, er] = move.path[move.path.length - 1];
  const pieces = {
    black: state.pieces.black.map(([q, r]) => [q, r]),
    white: state.pieces.white.map(([q, r]) => [q, r]),
  };
  const idx = pieces[color].findIndex(([q, r]) => q === sq && r === sr);
  pieces[color][idx] = [eq, er];
  const winner = hasWon(pieces, color) ? color : null;
  return {
    pieces,
    turn: winner ? color : otherTurn(color),
    moveCount: state.moveCount + 1,
    winner,
    lastMove: { path: move.path, color },
  };
}

function randomMove(moves) {
  return moves[(Math.random() * moves.length) | 0];
}

export function aiMove(state, level = 2) {
  if (winnerOf(state)) return null;
  const moves = legalMoves(state);
  if (moves.length === 0) return null;
  const lv = Math.max(1, Math.min(5, level | 0 || 2));
  const me = state.turn;
  const opp = otherTurn(me);

  if (lv === 1) return randomMove(moves);

  const lagWeight = lv === 3 ? 1 : 2;
  // 每着走完后的己方局面分（获胜着法给大额奖励）
  const scored = moves.map((move) => {
    const next = applyUnchecked(state, move);
    const score = evaluate(next, me, lagWeight) + (next.winner === me ? 100000 : 0);
    return { move, next, score };
  });

  if (lv === 2 || lv === 3) {
    const noise = lv === 2 ? 90 : 10;
    let best = null;
    let bestScore = -Infinity;
    for (const s of scored) {
      const v = s.score + Math.random() * noise;
      if (v > bestScore) {
        bestScore = v;
        best = s.move;
      }
    }
    return best;
  }

  scored.sort((a, b) => b.score - a.score);
  if (lv === 4) {
    // 同分着法随机挑，避免千篇一律
    const top = scored.filter((s) => s.score === scored[0].score);
    return randomMove(top).move;
  }

  // L5：对前 12 着模拟对手最佳回应。价值 = 己方分 - 0.1 × 对手回应收益：
  // 竞速棋里己方进度优先，只部分惩罚「给对手搭梯子」，全额惩罚会让 AI
  // 为防梯子牺牲推进、甚至僵持不前（实测 L5 自对弈下不完）。
  const oppBefore = evaluate(state, opp, lagWeight);
  let best = null;
  let bestValue = -Infinity;
  for (const cand of scored.slice(0, 12)) {
    let value;
    if (cand.next.winner === me) {
      value = cand.score;
    } else {
      let oppBest = -Infinity;
      for (const oppMove of legalMoves(cand.next)) {
        const after = applyUnchecked(cand.next, oppMove);
        const oppScore =
          evaluate(after, opp, lagWeight) + (after.winner === opp ? 100000 : 0);
        if (oppScore > oppBest) oppBest = oppScore;
      }
      const oppGain = oppBest === -Infinity ? 0 : oppBest - oppBefore;
      value = cand.score - 0.1 * oppGain + Math.random() * 3; // 小随机打破同分僵局
    }
    if (value > bestValue) {
      bestValue = value;
      best = cand.move;
    }
  }
  return best;
}
