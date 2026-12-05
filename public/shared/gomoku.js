// 五子棋：9/13/15 路棋盘，黑先行
// 纯 ES Module，零依赖、无 Node API，浏览器与 Worker 可直接 import
// 状态：{ size, board: number[]（0 空 1 黑 2 白，按 y*size+x 排列）, turn, moveCount, winner, lastMove }
// 着法：{ x, y }，x/y 均为 0..size-1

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

function idx(x, y, size) {
  return y * size + x;
}

function inBoard(x, y, size) {
  return x >= 0 && x < size && y >= 0 && y < size;
}

function colorOf(turn) {
  return turn === 'black' ? BLACK : WHITE;
}

function otherTurn(turn) {
  return turn === 'black' ? 'white' : 'black';
}

// 创建新对局：options.size 为 9/13/15，默认 15
export function createGame(options = {}) {
  const size = options.size === 9 || options.size === 13 ? options.size : SIZE;
  return {
    size,
    board: new Array(size * size).fill(EMPTY),
    turn: 'black',
    moveCount: 0,
    winner: null,
    lastMove: null,
  };
}

// 检查以 (x, y) 为中心是否形成五连（只看落子点附近，足够判定）
function isFive(board, x, y, size) {
  const c = board[idx(x, y, size)];
  for (const [dx, dy] of DIRECTIONS) {
    let count = 1;
    for (let step = 1; step < 5; step++) {
      const nx = x + dx * step;
      const ny = y + dy * step;
      if (!inBoard(nx, ny, size) || board[idx(nx, ny, size)] !== c) break;
      count++;
    }
    for (let step = 1; step < 5; step++) {
      const nx = x - dx * step;
      const ny = y - dy * step;
      if (!inBoard(nx, ny, size) || board[idx(nx, ny, size)] !== c) break;
      count++;
    }
    if (count >= 5) return true;
  }
  return false;
}

// 合法着法：对局未结束时为全部空点
export function legalMoves(state) {
  if (state.winner) return [];
  const size = state.size || SIZE;
  const moves = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (state.board[idx(x, y, size)] === EMPTY) moves.push({ x, y });
    }
  }
  return moves;
}

// 纯函数：返回新 state，不修改入参
export function applyMove(state, move) {
  const { x, y } = move;
  const size = state.size || SIZE;
  const events = { captured: [], winner: null, reason: '' };
  if (
    state.winner ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    !inBoard(x, y, size) ||
    state.board[idx(x, y, size)] !== EMPTY
  ) {
    return { state, events: { ...events, illegal: true, reason: '非法着法' } };
  }
  const board = state.board.slice();
  board[idx(x, y, size)] = colorOf(state.turn);
  const moveCount = state.moveCount + 1;
  let winner = null;
  let reason = '';
  if (isFive(board, x, y, size)) {
    winner = state.turn;
    reason = state.turn === 'black' ? '黑方五连获胜' : '白方五连获胜';
  } else if (moveCount === size * size) {
    winner = 'draw';
    reason = '棋盘下满，和棋';
  }
  const newState = {
    size,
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

// ---- AI：威胁评分启发式 + 档位搜索 ----
// 难度 1..5（1 拉完了、2 NPC、3 人上人、4 顶级、5 夯），强度单调递增：
//   L1：35% 概率随手走棋（候选点中随机，常漏堵四）+ 1 层启发式、大扰动
//   L2：1 层启发式、扰动 800（旧 2 档）
//   L3：1 层启发式、扰动 50（旧 3 档）
//   L4：1 层分 + 0.5 × 落子后局面分（双重威胁加成），无扰动
//   L5：L4 + 双重威胁显式奖惩（两条活三、或活三加活四点，必胜/必败），无扰动
// 1 层启发式与旧实现相同（进攻 + 防守*0.92 + 中心偏好 + 随机扰动）。
// L4/L5 在候选点（已有棋子周围两格内，按 1 层分取前 N 个）上评估，
// 着法分 = 1 层分（进攻 + 防守×0.92 + 中心偏好）+ 0.5 × 落子后局面分
// （双方最高 4 个威胁点之和，我方 − 对方，能反映双三/双四等多重威胁）。
// L5 与 L4 同式（1 层分 + 0.5 × 局面分），再加双重活三的显式奖惩。
// 不做纯极小极大：实测表明，用有噪声的局面分做 min/max 会放大误差、
// 反而比 1 层贪心弱。成五立即取胜，超时返回已找到的着法。

const LEVEL_LIMIT_MS = { 1: 200, 2: 200, 3: 800, 4: 2000, 5: 2000 };
const LEVEL_JITTER = { 1: 3000, 2: 800, 3: 50, 4: 0, 5: 0 };
const BLUNDER_RATE = 0.35; // L1 随手走棋的概率
const WIN_SCORE = 1000000; // 成五的威胁分

// 某点对某色的总威胁分：四个方向之和（能捕捉双三、双四等双重威胁）
function pointScore(board, x, y, color, size) {
  let s = 0;
  for (const [dx, dy] of DIRECTIONS) s += lineScore(board, x, y, dx, dy, color, size);
  return s;
}

// 1 层着法评分（旧 aiMove 的评分逻辑）
function onePlyScore(board, x, y, me, opp, jitter, size) {
  const attack = pointScore(board, x, y, me, size);
  const defend = pointScore(board, x, y, opp, size);
  const c = (size - 1) / 2; // 棋盘中心
  const center = ((size - 1) - (Math.abs(x - c) + Math.abs(y - c))) * 5;
  return attack + defend * 0.92 + center + Math.random() * jitter;
}

// 1 层最佳着法（旧行为）
function onePlyBest(board, me, opp, jitter, size) {
  let best = null;
  let bestScore = -Infinity;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (board[idx(x, y, size)] !== EMPTY) continue;
      const score = onePlyScore(board, x, y, me, opp, jitter, size);
      if (score > bestScore) {
        bestScore = score;
        best = { x, y };
      }
    }
  }
  return { move: best, score: bestScore };
}

// 候选点：已有棋子周围两格内的空点；空棋盘取中心 3x3；
// 按 1 层分排序后取前 limit 个（limit 为 0 则全取）
function candidatePoints(board, me, opp, limit, size) {
  const near = new Set();
  let anyStone = false;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (board[idx(x, y, size)] === EMPTY) continue;
      anyStone = true;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (inBoard(nx, ny, size) && board[idx(nx, ny, size)] === EMPTY) near.add(ny * size + nx);
        }
      }
    }
  }
  let pts;
  if (!anyStone) {
    pts = [];
    const c = Math.floor((size - 1) / 2);
    for (let y = c - 1; y <= c + 1; y++) for (let x = c - 1; x <= c + 1; x++) pts.push({ x, y });
    return pts;
  }
  pts = [...near].map((i) => ({ x: i % size, y: Math.floor(i / size) }));
  if (limit > 0 && pts.length > limit) {
    pts.sort(
      (a, b) =>
        onePlyScore(board, b.x, b.y, me, opp, 0, size) - onePlyScore(board, a.x, a.y, me, opp, 0, size),
    );
    pts = pts.slice(0, limit);
  }
  return pts;
}

// 某色在候选点中的最大威胁分（候选点为空则回 0；跳过已被占的点）
function bestThreat(board, color, cands, size) {
  let best = 0;
  for (const p of cands) {
    if (board[idx(p.x, p.y, size)] !== EMPTY) continue;
    const s = pointScore(board, p.x, p.y, color, size);
    if (s > best) best = s;
  }
  return best;
}

// 在副本棋盘上落子（不修改入参）
function placeOn(board, x, y, color, size) {
  const nb = board.slice();
  nb[idx(x, y, size)] = color;
  return nb;
}

// 局面评分：轮到走棋一方（stm）在候选点上威胁分最高的 4 个点之和
// 减去对方最高 4 个 × 0.95。取前 4 而非只取最大，才能区分“一个活三”
// 和“双活三/双四”等多重威胁；只计威胁分最高的点，避免大量普通空点
// 的底分噪声左右决策。stm 的威胁权重更高——因为轮到 stm 先走，
// 它的威胁先兑现；因此 L4 的叶局面（轮到我方）用 positionScore(b2, me, opp)，
// L5 的叶局面（轮到对方）用 -positionScore(b3, opp, me)。
function positionScore(board, stm, other, cands, size) {
  const stmScores = [];
  const otherScores = [];
  for (const p of cands) {
    if (board[idx(p.x, p.y, size)] !== EMPTY) continue;
    stmScores.push(pointScore(board, p.x, p.y, stm, size));
    otherScores.push(pointScore(board, p.x, p.y, other, size));
  }
  stmScores.sort((a, b) => b - a);
  otherScores.sort((a, b) => b - a);
  let stmSum = 0;
  let otherSum = 0;
  for (let i = 0; i < 4 && i < stmScores.length; i++) stmSum += stmScores[i];
  for (let i = 0; i < 4 && i < otherScores.length; i++) otherSum += otherScores[i];
  return stmSum - otherSum * 0.95;
}

// L4：1 层分 + 落子后局面分（双方最高 4 个威胁点之和，我方 − 对方）。
// 不做极小极大——实测表明，用有噪声的局面分做 min/max 会放大误差、
// 反而比 1 层贪心弱；把局面分当作 1 层分的加成（权重 0.5），既保留
// 1 层贪心的强度，又让“造出双重威胁 / 不给对方留双重威胁”的着法
// 得到额外加分。成五立即取胜，超时返回已找到的着法。
function searchTwoPly(board, me, opp, deadline, size) {
  const cands = candidatePoints(board, me, opp, 32, size);
  let best = null;
  let bestValue = -Infinity;
  for (let i = 0; i < cands.length; i++) {
    if ((i & 7) === 0 && Date.now() > deadline) break;
    const { x, y } = cands[i];
    const b1 = placeOn(board, x, y, me, size);
    if (isFive(b1, x, y, size)) return { x, y }; // 立即成五
    const cands1 = candidatePoints(b1, me, opp, 40, size);
    const c = (size - 1) / 2;
    const center = ((size - 1) - (Math.abs(x - c) + Math.abs(y - c))) * 5;
    // 对方下一步即成五（本手没堵住）：不论我方有何后手，轮到对方就输，
    // 只能记极差分（加中心分作平局 tiebreak，优先堵靠近中心的一端）
    if (bestThreat(b1, opp, cands1, size) >= WIN_SCORE) {
      const value = -WIN_SCORE + center;
      if (value > bestValue) {
        bestValue = value;
        best = { x, y };
      }
      continue;
    }
    const value =
      onePlyScore(board, x, y, me, opp, 0, size) +
      0.5 * positionScore(b1, me, opp, cands1, size) +
      center;
    if (value > bestValue) {
      bestValue = value;
      best = { x, y };
    }
  }
  return best;
}

// 数某方在棋盘上的活三条数：窗口 [空, 子, 子, 子, 空]（连续三子、两端皆空）。
// 每条活三由唯一的 5 格窗口确定，不会重复计数。两条活三 = 双重威胁，
// 对方一手堵不住，是制胜手段。
function countLiveThrees(board, color, size) {
  let n = 0;
  const dirs = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      for (const [dx, dy] of dirs) {
        const x4 = x + dx * 4;
        const y4 = y + dy * 4;
        if (!inBoard(x4, y4, size)) continue;
        if (board[idx(x, y, size)] !== EMPTY) continue;
        if (board[idx(x + dx, y + dy, size)] !== color) continue;
        if (board[idx(x + dx * 2, y + dy * 2, size)] !== color) continue;
        if (board[idx(x + dx * 3, y + dy * 3, size)] !== color) continue;
        if (board[idx(x4, y4, size)] !== EMPTY) continue;
        n++;
      }
    }
  }
  return n;
}

// 数某方在棋盘上的活四点数：落子即成活四（分 ≥200000）的空点数
function countLiveFourPoints(board, color, cands, size) {
  let n = 0;
  for (const p of cands) {
    if (board[idx(p.x, p.y, size)] !== EMPTY) continue;
    if (pointScore(board, p.x, p.y, color, size) >= 200000) n++;
  }
  return n;
}

// 某方是否有双重威胁：两条活三，或一条活三加一个活四点
function hasDoubleThreat(board, color, cands, size) {
  const threes = countLiveThrees(board, color, size);
  if (threes >= 2) return true;
  if (threes >= 1 && countLiveFourPoints(board, color, cands, size) >= 1) return true;
  return false;
}

// L5：与 L4 同式（1 层分 + 0.5 × 局面分），再加双重威胁的显式奖惩。
// 局面分（最高 4 个威胁点之和）只能约略反映多重威胁：同一条活三的
// 两个成四点会被算成两个威胁，高估单条活三；显式数“活三条数”才能
// 准确识别双重威胁——造出两条活三、或一条活三加一个活四点 = 双重
// 威胁，对方一手堵不住、必胜；留给对方双重威胁 = 对方必胜（对方先走）。
// 成五立即取胜，超时返回已找到的着法。
function searchThreePly(board, me, opp, deadline, size) {
  const cands = candidatePoints(board, me, opp, 40, size);
  let best = null;
  let bestValue = -Infinity;
  for (let i = 0; i < cands.length; i++) {
    if (Date.now() > deadline) break;
    const { x, y } = cands[i];
    const b1 = placeOn(board, x, y, me, size);
    if (isFive(b1, x, y, size)) return { x, y }; // 立即成五
    const cands1 = candidatePoints(b1, me, opp, 40, size);
    const c = (size - 1) / 2;
    const center = ((size - 1) - (Math.abs(x - c) + Math.abs(y - c))) * 5;
    if (bestThreat(b1, opp, cands1, size) >= WIN_SCORE) {
      // 对方下一步即成五（本手没堵住）：极差（加中心分作 tiebreak）
      const value = -WIN_SCORE + center;
      if (value > bestValue) {
        bestValue = value;
        best = { x, y };
      }
      continue;
    }
    let value =
      onePlyScore(board, x, y, me, opp, 0, size) +
      0.5 * positionScore(b1, me, opp, cands1, size) +
      center;
    // 双重威胁的显式奖惩（对方先走，所以对方的双重威胁优先判负）
    const oppDouble = hasDoubleThreat(b1, opp, cands1, size);
    if (oppDouble) {
      value -= 500000;
    } else if (hasDoubleThreat(b1, me, cands1, size)) {
      value += 500000;
    }
    if (value > bestValue) {
      bestValue = value;
      best = { x, y };
    }
  }
  return best;
}

export function aiMove(state, level = 2) {
  if (state.winner) return null;
  const size = state.size || SIZE;
  const lv = Math.max(1, Math.min(5, level | 0));
  const me = colorOf(state.turn);
  const opp = me === BLACK ? WHITE : BLACK;
  const deadline = Date.now() + (LEVEL_LIMIT_MS[lv] || 200);
  // L1：随手走棋——候选点中均匀随机（会漏堵四、漏成五）
  if (lv === 1 && Math.random() < BLUNDER_RATE) {
    const cands = candidatePoints(state.board, me, opp, 0, size);
    if (cands.length > 0) return cands[(Math.random() * cands.length) | 0];
  }
  const jitter = LEVEL_JITTER[lv];
  if (lv <= 3) {
    return onePlyBest(state.board, me, opp, jitter, size).move;
  }
  // L4/L5：先算 1 层兜底，再做多层搜索；超时用已找到的着法
  const fallback = onePlyBest(state.board, me, opp, 0, size).move;
  try {
    const found = lv === 4
      ? searchTwoPly(state.board, me, opp, deadline, size)
      : searchThreePly(state.board, me, opp, deadline, size);
    return found || fallback;
  } catch (e) {
    return fallback;
  }
}

// 评估在 (x, y) 处落 color 子后，沿一个方向形成的棋形分值
function lineScore(board, x, y, dx, dy, color, size) {
  let count = 1; // 含假设落子
  let open = 0; // 两端空位数
  let nx = x + dx;
  let ny = y + dy;
  while (inBoard(nx, ny, size) && board[idx(nx, ny, size)] === color) {
    count++;
    nx += dx;
    ny += dy;
  }
  if (inBoard(nx, ny, size) && board[idx(nx, ny, size)] === EMPTY) open++;
  nx = x - dx;
  ny = y - dy;
  while (inBoard(nx, ny, size) && board[idx(nx, ny, size)] === color) {
    count++;
    nx -= dx;
    ny -= dy;
  }
  if (inBoard(nx, ny, size) && board[idx(nx, ny, size)] === EMPTY) open++;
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
