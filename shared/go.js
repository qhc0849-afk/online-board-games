// 围棋：9/13/19 路，黑先行
// 纯 ES Module，零依赖、无 Node API，浏览器与 Worker 可直接 import
// state：{ size, board: number[]（0 空 1 黑 2 白，按 y*size+x 排列）, turn: 'black'|'white',
//         captures: { black, white }（己方提掉的对方子数）, ko: null | [x, y],
//         consecutivePasses, moveCount, winner }
// 着法：{ x, y } 或 { pass: true }
// 规则：提子、禁着点（自杀禁入）、简单劫争 ko、双 pass 终局；数子用中国规则

export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;

function idx(size, x, y) {
  return y * size + x;
}

function inBoard(size, x, y) {
  return x >= 0 && x < size && y >= 0 && y < size;
}

function colorOf(turn) {
  return turn === 'black' ? BLACK : WHITE;
}

function otherTurn(turn) {
  return turn === 'black' ? 'white' : 'black';
}

function neighbors(size, x, y) {
  const out = [];
  if (x > 0) out.push([x - 1, y]);
  if (x < size - 1) out.push([x + 1, y]);
  if (y > 0) out.push([x, y - 1]);
  if (y < size - 1) out.push([x, y + 1]);
  return out;
}

export function createGame(options = {}) {
  const size = options.size || 9;
  if (![9, 13, 19].includes(size)) throw new Error('size 必须是 9、13 或 19');
  return {
    size,
    board: new Array(size * size).fill(EMPTY),
    turn: 'black',
    captures: { black: 0, white: 0 },
    ko: null,
    consecutivePasses: 0,
    moveCount: 0,
    winner: null,
    komi: options.komi != null ? options.komi : 7.5,
    lastMove: null,
  };
}

// 棋串信息：以 (x, y) 为起点的同色连通块及其气
function groupInfo(board, size, x, y) {
  const color = board[idx(size, x, y)];
  if (!color) return null;
  const stones = [];
  const libs = new Set();
  const seen = new Set([idx(size, x, y)]);
  const stack = [[x, y]];
  while (stack.length > 0) {
    const [cx, cy] = stack.pop();
    stones.push([cx, cy]);
    for (const [nx, ny] of neighbors(size, cx, cy)) {
      const v = board[idx(size, nx, ny)];
      if (v === EMPTY) {
        libs.add(idx(size, nx, ny));
      } else if (v === color && !seen.has(idx(size, nx, ny))) {
        seen.add(idx(size, nx, ny));
        stack.push([nx, ny]);
      }
    }
  }
  return { color, stones, libs: [...libs] };
}

// 模拟在空点落子后的提子结果（不改原棋盘）：返回 { board, captured, suicide, ko }
function simulatePlace(board, size, x, y, color) {
  const nb = board.slice();
  nb[idx(size, x, y)] = color;
  const opp = color === BLACK ? WHITE : BLACK;
  const captured = [];
  for (const [nx, ny] of neighbors(size, x, y)) {
    if (nb[idx(size, nx, ny)] !== opp) continue;
    const g = groupInfo(nb, size, nx, ny);
    if (g && g.libs.length === 0) {
      for (const [sx, sy] of g.stones) {
        nb[idx(size, sx, sy)] = EMPTY;
        captured.push([sx, sy]);
      }
    }
  }
  let suicide = false;
  if (captured.length === 0) {
    const g = groupInfo(nb, size, x, y);
    if (!g || g.libs.length === 0) suicide = true;
  }
  // 简单劫争：恰提 1 子、己方落子后为单子且仅剩 1 气，则被提点为 ko
  let ko = null;
  if (captured.length === 1 && !suicide) {
    const g = groupInfo(nb, size, x, y);
    if (g && g.stones.length === 1 && g.libs.length === 1) ko = captured[0];
  }
  return { board: nb, captured, suicide, ko };
}

// 某空点是否可落子（非 ko 点、非自杀）
function isLegalPoint(state, x, y) {
  const { size, board, ko } = state;
  if (!inBoard(size, x, y) || board[idx(size, x, y)] !== EMPTY) return false;
  if (ko && ko[0] === x && ko[1] === y) return false; // 劫争禁着
  const sim = simulatePlace(board, size, x, y, colorOf(state.turn));
  return !sim.suicide;
}

export function legalMoves(state) {
  if (state.winner) return [];
  const moves = [];
  for (let y = 0; y < state.size; y++) {
    for (let x = 0; x < state.size; x++) {
      if (isLegalPoint(state, x, y)) moves.push({ x, y });
    }
  }
  moves.push({ pass: true }); // 停一手总是合法
  return moves;
}

// 纯函数：返回新 state，不修改入参
export function applyMove(state, move) {
  const events = { captured: [], winner: null, reason: '', ko: null };
  if (state.winner || !move || typeof move !== 'object') {
    return { state, events: { ...events, illegal: true, reason: '非法着法' } };
  }
  if (move.pass === true) {
    const consecutivePasses = state.consecutivePasses + 1;
    let winner = null;
    let reason = '';
    if (consecutivePasses >= 2) {
      const s = score(state);
      winner = s.winner;
      reason = `双方停一手，终局数子：${winner === 'black' ? '黑胜' : '白胜'} ${Math.abs(s.diff)} 点`;
    }
    const newState = {
      ...state,
      board: state.board.slice(),
      captures: { ...state.captures },
      turn: otherTurn(state.turn),
      consecutivePasses,
      moveCount: state.moveCount + 1,
      winner,
      lastMove: { pass: true },
    };
    events.winner = winner;
    events.reason = reason;
    return { state: newState, events };
  }
  const { x, y } = move;
  if (!Number.isInteger(x) || !Number.isInteger(y) || !isLegalPoint(state, x, y)) {
    return { state, events: { ...events, illegal: true, reason: '非法着法（禁着点或自杀）' } };
  }
  const sim = simulatePlace(state.board, state.size, x, y, colorOf(state.turn));
  const captures = { ...state.captures };
  if (state.turn === 'black') captures.black += sim.captured.length;
  else captures.white += sim.captured.length;
  const newState = {
    ...state,
    board: sim.board,
    captures,
    ko: sim.ko,
    turn: otherTurn(state.turn),
    consecutivePasses: 0,
    moveCount: state.moveCount + 1,
    winner: null,
    lastMove: { x, y },
  };
  events.captured = sim.captured;
  events.ko = sim.ko;
  return { state: newState, events };
}

export function status(state) {
  if (state.winner === 'black' || state.winner === 'white') {
    const s = score(state);
    return {
      phase: 'finished',
      winner: state.winner,
      reason: `双方停一手，终局数子：${state.winner === 'black' ? '黑胜' : '白胜'} ${Math.abs(s.diff)} 点`,
    };
  }
  return { phase: 'playing', winner: null, reason: '对局进行中' };
}

// 中国规则数子：黑贴 3 又 3/4 子（komi 7.5 目等价）。
// 数子法：黑胜当且仅当黑方子数（棋子+围空）> 棋盘总点数/2 + 3.75，
// 与“黑（子+空）- 白（子+空）> 7.5” 等价（空交叉点按所围颜色计，公气不计）。
export function score(state) {
  const { size, board } = state;
  const komi = state.komi != null ? state.komi : 7.5;
  let blackStones = 0;
  let whiteStones = 0;
  for (let i = 0; i < board.length; i++) {
    if (board[i] === BLACK) blackStones++;
    else if (board[i] === WHITE) whiteStones++;
  }
  //  flood fill 空点区域，按其接触的颜色归属
  let blackTerritory = 0;
  let whiteTerritory = 0;
  const seen = new Set();
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (board[idx(size, x, y)] !== EMPTY || seen.has(idx(size, x, y))) continue;
      const region = [];
      const touches = new Set();
      const stack = [[x, y]];
      seen.add(idx(size, x, y));
      while (stack.length > 0) {
        const [cx, cy] = stack.pop();
        region.push([cx, cy]);
        for (const [nx, ny] of neighbors(size, cx, cy)) {
          const v = board[idx(size, nx, ny)];
          if (v === EMPTY) {
            if (!seen.has(idx(size, nx, ny))) {
              seen.add(idx(size, nx, ny));
              stack.push([nx, ny]);
            }
          } else if (v === BLACK) {
            touches.add(BLACK);
          } else {
            touches.add(WHITE);
          }
        }
      }
      if (touches.size === 1) {
        if (touches.has(BLACK)) blackTerritory += region.length;
        else whiteTerritory += region.length;
      }
      // 双方都接触为空（公气），不计入任何一方
    }
  }
  const blackScore = blackStones + blackTerritory;
  const whiteScore = whiteStones + whiteTerritory + komi;
  const diff = blackScore - whiteScore;
  return {
    blackScore,
    whiteScore,
    winner: diff > 0 ? 'black' : 'white',
    diff,
    blackTerritory,
    whiteTerritory,
    blackStones,
    whiteStones,
  };
}

// ---- AI：启发式贪心 + 档位搜索 ----
// 难度 1..5（1 拉完了、2 NPC、3 人上人、4 顶级、5 夯），强度单调递增：
//   L1：30% 随手走棋（合法点中均匀随机）+ 1 层贪心、大扰动
//   L2：1 层贪心、扰动 6（旧 2 档）
//   L3：1 层贪心 + 救子奖励、扰动 2
//   L4：2 层搜索（我方着法 − 对方最佳应对的 0.9 倍），无扰动
//   L5：3 层搜索（在 L4 基础上，对方每次应对后我方后续着法的最差情形 × 1.0 修正；候选 14 手、应对 8 手）
// 1 层评分见 evalGoMove（提子、打吃、避自陷、占角占边）；超时返回已找到的着法

const LEVEL_LIMIT_MS = { 1: 200, 2: 200, 3: 800, 4: 2000, 5: 2000 };
const LEVEL_JITTER = { 1: 15, 2: 6, 3: 2, 4: 0, 5: 0 };
const BLUNDER_RATE = 0.3; // L1 随手走棋的概率
const GO_TIMEOUT = { timeout: true };

// 全部合法落子点的 1 层评分，按分从高到低排（不含 pass，不含扰动）
// 每 32 个评估点检查一次 deadline，超时抛 GO_TIMEOUT
function onePlyScores(state, deadline) {
  const scored = [];
  let n = 0;
  for (let y = 0; y < state.size; y++) {
    for (let x = 0; x < state.size; x++) {
      if (!isLegalPoint(state, x, y)) continue;
      if ((++n & 31) === 0 && Date.now() > deadline) throw GO_TIMEOUT;
      scored.push({ move: { x, y }, score: evalGoMove(state, { x, y }) });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored;
}

// 轮到走棋方 1 层最佳着法的分值（用于评估对方的应对强度）；无合法点返回 0
function bestReplyScore(state, deadline) {
  let best = -Infinity;
  let n = 0;
  for (let y = 0; y < state.size; y++) {
    for (let x = 0; x < state.size; x++) {
      if (!isLegalPoint(state, x, y)) continue;
      if ((++n & 31) === 0 && Date.now() > deadline) throw GO_TIMEOUT;
      const s = evalGoMove(state, { x, y });
      if (s > best) best = s;
    }
  }
  return best === -Infinity ? 0 : best;
}

export function aiMove(state, level = 2) {
  if (state.winner) return null;
  const lv = Math.max(1, Math.min(5, level | 0));
  const deadline = Date.now() + (LEVEL_LIMIT_MS[lv] || 200);
  const jitter = LEVEL_JITTER[lv];
  // L1：随手走棋——30% 概率在合法落子点中均匀随机
  if (lv === 1 && Math.random() < BLUNDER_RATE) {
    const pts = [];
    for (let y = 0; y < state.size; y++) {
      for (let x = 0; x < state.size; x++) {
        if (isLegalPoint(state, x, y)) pts.push({ x, y });
      }
    }
    if (pts.length > 0) return pts[(Math.random() * pts.length) | 0];
  }
  let best = null;
  let bestScore = -Infinity;
  try {
    if (lv <= 2) {
      // 旧行为：1 层贪心 + 随机扰动
      for (let y = 0; y < state.size; y++) {
        for (let x = 0; x < state.size; x++) {
          if (!isLegalPoint(state, x, y)) continue;
          const s = evalGoMove(state, { x, y }) + Math.random() * jitter;
          if (s > bestScore) {
            bestScore = s;
            best = { x, y };
          }
        }
      }
    } else if (lv === 3) {
      // L3：1 层贪心 + 救子奖励 + 扰动 2
      for (let y = 0; y < state.size; y++) {
        for (let x = 0; x < state.size; x++) {
          if (!isLegalPoint(state, x, y)) continue;
          const s = evalGoMove(state, { x, y }) + rescueBonus(state, { x, y }) + Math.random() * jitter;
          if (s > bestScore) {
            bestScore = s;
            best = { x, y };
          }
        }
      }
    } else {
      // L4/L5：多层搜索（候选数随棋盘大小收紧，保证 19 路也不超时）
      const scored = onePlyScores(state, deadline);
      if (scored.length === 0) return { pass: true };
      bestScore = scored[0].score;
      best = scored[0].move;
      const topN = state.size >= 19 ? 16 : 24;
      const cands = scored.slice(0, topN);
      // L4：着法价值 = 己方 1 层分 − 对方最佳应对分 × 0.9
      const ranked = [];
      for (const { move, score } of cands) {
        const ns = applyMove(state, move).state;
        const oppBest = bestReplyScore(ns, deadline);
        const value = score - oppBest * 0.9;
        ranked.push({ move, value });
      }
      ranked.sort((a, b) => b.value - a.value);
      best = ranked[0].move;
      if (lv === 5) {
        // L5：在 L4 前几名上再看一层——对方每次应对后，我方后续最佳着法的最差情形
        const topM = state.size >= 19 ? 10 : 14;
        const topK = state.size >= 19 ? 6 : 8;
        for (const entry of ranked.slice(0, topM)) {
          const ns = applyMove(state, entry.move).state;
          const replies = onePlyScores(ns, deadline).slice(0, topK);
          let worstFollow = Infinity;
          for (const r of replies) {
            const ns2 = applyMove(ns, r.move).state;
            const follow = bestReplyScore(ns2, deadline);
            if (follow < worstFollow) worstFollow = follow;
          }
          if (worstFollow === Infinity) worstFollow = 0;
          entry.value += worstFollow * 1.0;
        }
        ranked.sort((a, b) => b.value - a.value);
        best = ranked[0].move;
      }
    }
  } catch (e) {
    if (e !== GO_TIMEOUT) throw e;
    // 超时：用已找到的着法（best 为 1 层最佳或 L4 已排好的最优）
  }
  if (!best) return { pass: true };
  // 残局无好棋时停一手（避免无意义填单眼）
  const filled = state.board.filter((v) => v !== EMPTY).length;
  if (bestScore < -10 && filled > state.size * state.size * 0.5) return { pass: true };
  return best;
}

// 1 层着法评分（吃子、打吃、避免自杀与自陷、占角占边）
function evalGoMove(state, move) {
  const { state: ns, events } = applyMove(state, move);
  if (events.illegal) return -Infinity;
  const { x, y } = move;
  const me = colorOf(state.turn);
  const opp = me === BLACK ? WHITE : BLACK;
  let s = 0;
  const captured = events.captured ? events.captured.length : 0;
  s += captured * 100; // 提子最优先
  // 打吃：落子后邻接的对方棋串只剩 1 气
  for (const [nx, ny] of neighbors(state.size, x, y)) {
    if (ns.board[idx(state.size, nx, ny)] !== opp) continue;
    const g = groupInfo(ns.board, state.size, nx, ny);
    if (g && g.libs.length === 1) s += 20;
  }
  // 己方棋串气数：只剩 1 气为自陷重罚，2 气小罚
  const mine = groupInfo(ns.board, state.size, x, y);
  if (mine) {
    if (mine.libs.length === 1) s -= captured > 0 ? 10 : 40; // 提子后仍 1 气可接受
    else if (mine.libs.length === 2) s -= 5;
  }
  // 填单眼重罚（四邻皆己子且未提子）：避免自填眼位
  const ns4 = neighbors(state.size, x, y);
  const allOwn = ns4.length > 0 && ns4.every(([nx, ny]) => state.board[idx(state.size, nx, ny)] === me);
  if (allOwn && captured === 0) s -= 60;
  // 贴近对方棋子：鼓励接触战
  let adjOpp = 0;
  for (const [nx, ny] of ns4) {
    if (state.board[idx(state.size, nx, ny)] === opp) adjOpp++;
  }
  s += adjOpp * 3;
  // 位置：开局重角、次边；中后盘重三、四线
  const edgeDist = Math.min(x, y, state.size - 1 - x, state.size - 1 - y);
  if (state.moveCount < 30) {
    if (edgeDist === 2 || edgeDist === 3) s += 6;
    else if (edgeDist === 0 || edgeDist === 1) s += 2;
  } else if (edgeDist >= 2) {
    s += 2;
  }
  return s;
}

// 救子奖励（L3 专用）：落子前与落子点相邻的己方棋串只剩 1 气、
// 落子后新棋串气数 ≥2，则该手救活了棋串，+12 分。L2 没有这一项。
function rescueBonus(state, move) {
  const { size, board } = state;
  const me = colorOf(state.turn);
  let inDanger = false;
  for (const [nx, ny] of neighbors(size, move.x, move.y)) {
    if (board[idx(size, nx, ny)] !== me) continue;
    const g = groupInfo(board, size, nx, ny);
    if (g && g.libs.length === 1) { inDanger = true; break; }
  }
  if (!inDanger) return 0;
  const ns = applyMove(state, move).state;
  const mine = groupInfo(ns.board, size, move.x, move.y);
  if (mine && mine.libs.length >= 2) return 12;
  return 0;
}

// 着法字符串：列字母（跳过 I）+ 行号（行 1 在棋盘上方，y+1），如 "D4"；停一手为 "pass"
const GO_COLS = 'ABCDEFGHJKLMNOPQRST'; // 跳过 I

export function moveToString(move) {
  if (!move) return '';
  if (move.pass === true) return 'pass';
  if (typeof move.x !== 'number' || typeof move.y !== 'number') return '';
  return GO_COLS[move.x] + (move.y + 1);
}

export function parseMove(str) {
  if (typeof str !== 'string') return null;
  const s = str.trim();
  if (/^pass$/i.test(s)) return { pass: true };
  const m = s.match(/^([A-HJ-Ta-hj-t])(\d{1,2})$/);
  if (!m) return null;
  const x = GO_COLS.indexOf(m[1].toUpperCase());
  const y = parseInt(m[2], 10) - 1;
  if (x < 0 || y < 0 || y >= 19) return null;
  return { x, y };
}
