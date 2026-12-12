// tutorial.js —— 新手教程：每棋 10 个互动小节（规则讲解 + 互动试一试，完成后打勾）
// 规则讲解（走法 / 吃子与胜负 / 基本技巧，步骤化）+ 在小棋盘上点一点试一试；进度存 localStorage。
// 着法序列均按 shared/* 的 API（createGame / legalMoves / applyMove）编写，
// 教程开始时用 legalMoves 校验每一步，不合法会直接抛错（便于自测发现问题）。
// 谜题的解法已在 Node 下对 shared/* 逐手验证过（见仓库外验证脚本思路：
// setup 每一步合法、解法合法且达成预期事件——将军/吃子/成五/提子/叫吃/做眼）。

import { createBoard, normalizeBoard, ludoPlaneXY } from './boards.js';
import { sound } from './sound.js';

export const GAME_NAMES = {
  gomoku: '五子棋', xiangqi: '象棋', go: '围棋',
  tictactoe: '井字棋', chess: '国际象棋', checkers: '跳棋', ludo: '飞行棋',
};

const PROGRESS_KEY = 'obg_tutorial_done';

// ---------- shared 模块加载（与 app.js 共用同一份） ----------
const sharedCache = {};
export async function loadShared(game) {
  if (sharedCache[game]) return sharedCache[game];
  let mod;
  const KNOWN = ['gomoku', 'xiangqi', 'go', 'tictactoe', 'chess', 'checkers', 'ludo'];
  if (!KNOWN.includes(game)) throw new Error('未知棋种：' + game);
  mod = await import(`./shared/${game}.js`);
  sharedCache[game] = mod;
  return mod;
}

// ---------- 进度 ----------
export function getProgress() {
  try { return JSON.parse(localStorage.getItem(PROGRESS_KEY) || '{}'); } catch (e) { return {}; }
}
export function isLessonDone(game, id) {
  const p = getProgress();
  return Array.isArray(p[game]) && p[game].includes(id);
}
export function markLessonDone(game, id) {
  const p = getProgress();
  if (!Array.isArray(p[game])) p[game] = [];
  if (!p[game].includes(id)) p[game].push(id);
  try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(p)); } catch (e) {}
}

// ---------- 工具 ----------
// 按着法序列摆出局面（每一步都校验合法性）
function setupMoves(mod, moves, options) {
  let state = mod.createGame(options || {});
  for (const m of moves) {
    const legal = mod.legalMoves(state);
    const ok = legal.some((lm) => JSON.stringify(lm) === JSON.stringify(m));
    if (!ok) throw new Error('教程摆局着法不合法：' + JSON.stringify(m));
    state = mod.applyMove(state, m).state;
  }
  return state;
}

function sameMove(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function moveInList(move, list) { return list.some((m) => sameMove(m, move)); }

// 数一条线上同色棋子连珠数（五子棋用）
function countLine(state, x, y, color) {
  const { pieces } = normalizeBoard('gomoku', state);
  const set = new Set(pieces.filter((p) => p.color === color).map((p) => p.x + ',' + p.y));
  let best = 1;
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
    let n = 1;
    for (const s of [1, -1]) {
      let nx = x + dx * s, ny = y + dy * s;
      while (set.has(nx + ',' + ny)) { n++; nx += dx * s; ny += dy * s; }
    }
    best = Math.max(best, n);
  }
  return best;
}

// 数 (x, y) 所在棋串的气（围棋谜题用）：同色连通块周围的空点数
function goLiberties(state, x, y) {
  const size = state.size;
  const board = state.board;
  const color = board[y * size + x];
  if (!color) return 0;
  const seen = new Set();
  const libs = new Set();
  const stack = [[x, y]];
  while (stack.length) {
    const [cx, cy] = stack.pop();
    const key = cx + ',' + cy;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const v = board[ny * size + nx];
      if (v === 0) libs.add(nx + ',' + ny);
      else if (v === color) stack.push([nx, ny]);
    }
  }
  return libs.size;
}

// 五子棋：穿过 (x, y) 的四个方向上，同色连珠数与两端空点数
// （validate 里用 result.state，落子已在棋盘上）
function gomokuLineInfo(state, x, y, color) {
  const size = state.size;
  const code = color === 'black' ? 1 : 2;
  const at = (px, py) => state.board[py * size + px];
  const out = [];
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
    let n = 1, open = 0;
    for (const s of [1, -1]) {
      let nx = x + dx * s, ny = y + dy * s;
      while (nx >= 0 && ny >= 0 && nx < size && ny < size && at(nx, ny) === code) {
        n++; nx += dx * s; ny += dy * s;
      }
      if (nx >= 0 && ny >= 0 && nx < size && ny < size && at(nx, ny) === 0) open++;
    }
    out.push({ count: n, open });
  }
  return out;
}

// 围棋：(x, y) 所在同色棋串的全部棋子（返回 "x,y" 集合）
function goGroupCells(state, x, y) {
  const size = state.size;
  const board = state.board;
  const color = board[y * size + x];
  const cells = new Set();
  if (!color) return cells;
  const stack = [[x, y]];
  while (stack.length) {
    const [cx, cy] = stack.pop();
    const key = cx + ',' + cy;
    if (cells.has(key)) continue;
    cells.add(key);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      if (board[ny * size + nx] === color) stack.push([nx, ny]);
    }
  }
  return cells;
}

// 围棋：两点是否在同一棋串里
function goSameGroup(state, x1, y1, x2, y2) {
  return goGroupCells(state, x1, y1).has(x2 + ',' + y2);
}

// 围棋：(x, y) 是否为 color 的眼（空点，四邻皆为 color）
function goEyeAt(state, x, y, color) {
  const size = state.size;
  const board = state.board;
  if (board[y * size + x] !== 0) return false;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= size || ny >= size) return false;
    if (board[ny * size + nx] !== color) return false;
  }
  return true;
}

// 围棋：从空点 (x, y) 出发的空点区域，接触到的棋子是否全为 color
// （用于判定“围住了一片空”）
function goRegionTouchesOnly(state, x, y, color) {
  const size = state.size;
  const board = state.board;
  if (board[y * size + x] !== 0) return false;
  const seen = new Set();
  const stack = [[x, y]];
  let touchesOther = false;
  while (stack.length) {
    const [cx, cy] = stack.pop();
    const key = cx + ',' + cy;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const v = board[ny * size + nx];
      if (v === 0) stack.push([nx, ny]);
      else if (v !== color) touchesOther = true;
    }
  }
  return seen.size > 0 && !touchesOther;
}

// 井字棋：某一方下一步能三连的空点数（双威胁/叉子判定用）
function tttThreatCount(state, code) {
  const b = state.board;
  const lines = [
    [[0, 0], [1, 0], [2, 0]], [[0, 1], [1, 1], [2, 1]], [[0, 2], [1, 2], [2, 2]],
    [[0, 0], [0, 1], [0, 2]], [[1, 0], [1, 1], [1, 2]], [[2, 0], [2, 1], [2, 2]],
    [[0, 0], [1, 1], [2, 2]], [[2, 0], [1, 1], [0, 2]],
  ];
  const pts = new Set();
  for (const line of lines) {
    let mine = 0, empty = null;
    for (const [x, y] of line) {
      const v = b[y * 3 + x];
      if (v === code) mine++;
      else if (v === 0) empty = x + ',' + y;
    }
    if (mine === 2 && empty) pts.add(empty);
  }
  return pts.size;
}

// 国际象棋：按 [x, y, t, c] 列表摆残局（默认无易位权，options 可覆盖）
function chessSetup(mod, pieces, options = {}) {
  const board = new Array(64).fill(null);
  for (const [x, y, t, c] of pieces) board[y * 8 + x] = { t, c };
  return mod.createGame({
    board,
    turn: 'white',
    castling: { whiteK: false, whiteQ: false, blackK: false, blackQ: false },
    ...options,
  });
}

// 飞行棋：直接构造 state 摆局（dice 已掷好，轮到红方选飞机）
function ludoSetup(red, yellow, dice) {
  return {
    turn: 'red',
    dice,
    planes: { red: red.slice(), yellow: yellow.slice() },
    moveCount: 0,
    winner: null,
    lastMove: null,
    rngState: 12345,
  };
}

// ---------- 课程数据 ----------
// kind: 'move'（走一步并判定）/ 'identify'（点一点认棋子，不走子）/ 'pass'（停一手）
// validate(ctx) 返回 { ok, msg }；ctx = { move, stateBefore, result, legal, bag }
// 每个棋种 10 课：前 4 课讲规则与基本技巧，中间 3 课是局面谜题（一步解），
// 后 3 课讲规则细节、术语与实战要点（眠三/跳三/四三、解将/一步杀、围空/连接/两只眼）。
export const TUTORIALS = [
  // ================= 五子棋 =================
  {
    id: 'gomoku-1', game: 'gomoku', kind: 'move', title: '五子连珠',
    intro: `<p>五子棋 15×15 棋盘，黑先白后轮流落子。<b>先连成五子一线者胜</b>（横、竖、斜都可以）。</p>
      <p><b>规则要点：</b>子落在交叉点上，落子无悔；这里不禁手，六子连珠也算赢。棋盘下满没人连成五就是和棋。</p>
      <p>下面黑棋已经四子连珠，轮到黑走——点一个点，把它连成五！</p>`,
    hint: '提示：四子连珠的两端都可以补，点任意一端即可。',
    setup: (mod) => setupMoves(mod, [
      { x: 7, y: 3 }, { x: 0, y: 0 }, { x: 7, y: 4 }, { x: 0, y: 1 },
      { x: 7, y: 5 }, { x: 1, y: 0 }, { x: 7, y: 6 }, { x: 2, y: 0 },
    ]),
    hintPoints: () => [{ x: 7, y: 2 }, { x: 7, y: 7 }],
    validate: (ctx) => ctx.result.events && ctx.result.events.winner === 'black'
      ? { ok: true, msg: '漂亮！五子连成一线，黑棋获胜。' }
      : { ok: false, msg: '这步没能连成五子，再看看四子连珠的两端。' },
  },
  {
    id: 'gomoku-2', game: 'gomoku', kind: 'move', title: '活三变冲四',
    intro: `<p>三子连珠且两端都空着叫<b>活三</b>，对手一子堵不住。把活三延长成四，就逼对手必须来堵。</p>
      <p><b>基本技巧：</b>活三、冲四、活四是进攻的三级跳——先做活三，再变冲四，最后成活四（两端都活，对手堵不住）。布局时多做“活”的棋形，别只盯着一头。</p>
      <p>下面黑棋是活三，点一端把它变成四子！</p>`,
    hint: '提示：活三的两端都能走，任选一端。',
    setup: (mod) => setupMoves(mod, [
      { x: 7, y: 7 }, { x: 0, y: 0 }, { x: 8, y: 7 }, { x: 0, y: 1 },
      { x: 9, y: 7 }, { x: 0, y: 2 },
    ]),
    hintPoints: () => [{ x: 6, y: 7 }, { x: 10, y: 7 }],
    validate: (ctx) => countLine(ctx.result.state, ctx.move.x, ctx.move.y, 'black') >= 4
      ? { ok: true, msg: '对了！现在是四子一线，对手下一手必须来堵。' }
      : { ok: false, msg: '这步没有形成四子，再看看活三的两端。' },
  },
  {
    id: 'gomoku-3', game: 'gomoku', kind: 'move', title: '堵住对手的四',
    intro: `<p>防守和进攻一样重要。对手四子一线时，<b>必须立刻堵住</b>，否则下一手他就五连获胜了。</p>
      <p><b>规则要点：</b>冲四（只有一端能成五）堵一手就够；活四（两端都能成五）一手堵不住，见了活四要提前防，别等它成形。</p>
      <p>下面白棋已经四子连珠，轮到黑走——快堵上！</p>`,
    hint: '提示：四子连珠的两端，堵住任意一端即可。',
    setup: (mod) => setupMoves(mod, [
      { x: 0, y: 0 }, { x: 7, y: 3 }, { x: 0, y: 1 }, { x: 7, y: 4 },
      { x: 1, y: 0 }, { x: 7, y: 5 }, { x: 1, y: 1 }, { x: 7, y: 6 },
    ]),
    hintPoints: () => [{ x: 7, y: 2 }, { x: 7, y: 7 }],
    validate: (ctx) => (ctx.move.x === 7 && (ctx.move.y === 2 || ctx.move.y === 7))
      ? { ok: true, msg: '堵住了！白棋的五连被拦了下来。' }
      : { ok: false, msg: '这步没堵住白棋的四子——要落在四子连珠的端点上。' },
  },
  {
    id: 'gomoku-4', game: 'gomoku', kind: 'move', title: '开局占天元',
    intro: `<p>空棋盘开局，落在正中央的<b>天元</b>是最均衡的起手：向四面八方都有发展空间。</p>
      <p><b>基本技巧：</b>开局别急着在边角纠缠，中心和星位附近最容易做出活三、双三；第二手常落在天元附近一格，形成“斜月”“浦月”等开局形。</p>
      <p>试一试：点一下棋盘正中心。</p>`,
    hint: '提示：棋盘正中心就是第 8 行第 8 列的交叉点。',
    setup: (mod) => mod.createGame({}),
    hintPoints: () => [{ x: 7, y: 7 }],
    validate: (ctx) => (ctx.move.x === 7 && ctx.move.y === 7)
      ? { ok: true, msg: '就是天元！从中心出发，进可攻退可守。' }
      : { ok: false, msg: '这步不在天元——点一下棋盘正中心的交叉点。' },
  },
  {
    id: 'gomoku-5', game: 'gomoku', kind: 'move', title: '谜题 · 一步成五',
    intro: `<p><b>局面谜题：</b>轮到黑走。黑棋横向已经四子一线（第 8 行），两端都空着——一步就能成五。</p>
      <p>找找四子连珠的端点，点上去，直接获胜！</p>`,
    hint: '提示：四子连珠的两端，任意一端都能成五。',
    setup: (mod) => setupMoves(mod, [
      { x: 5, y: 7 }, { x: 0, y: 0 }, { x: 6, y: 7 }, { x: 0, y: 1 },
      { x: 7, y: 7 }, { x: 1, y: 0 }, { x: 8, y: 7 }, { x: 2, y: 0 },
    ]),
    hintPoints: () => [{ x: 4, y: 7 }, { x: 9, y: 7 }],
    validate: (ctx) => ctx.result.events && ctx.result.events.winner === 'black'
      ? { ok: true, msg: '一步成五！看到四子连珠先数两端，成五就赢了。' }
      : { ok: false, msg: '这步没成五——四子连珠的两端才是胜点。' },
  },
  {
    id: 'gomoku-6', game: 'gomoku', kind: 'move', title: '谜题 · 斜线成五',
    intro: `<p><b>局面谜题：</b>轮到黑走。黑棋斜向已经四子一线（从 (5,5) 到 (8,8) 的对角线），两端都空着。</p>
      <p>斜线和横竖一样都能成五，别只盯着横竖看——点一个端点，斜线成五！</p>`,
    hint: '提示：斜线四子的两端是 (4,4) 和 (9,9)。',
    setup: (mod) => setupMoves(mod, [
      { x: 5, y: 5 }, { x: 0, y: 0 }, { x: 6, y: 6 }, { x: 0, y: 1 },
      { x: 7, y: 7 }, { x: 1, y: 0 }, { x: 8, y: 8 }, { x: 2, y: 0 },
    ]),
    hintPoints: () => [{ x: 4, y: 4 }, { x: 9, y: 9 }],
    validate: (ctx) => ctx.result.events && ctx.result.events.winner === 'black'
      ? { ok: true, msg: '斜线成五！四个方向都要看，斜线常常被人漏掉。' }
      : { ok: false, msg: '这步没成五——斜线四子的端点在 (4,4) 和 (9,9)。' },
  },
  {
    id: 'gomoku-7', game: 'gomoku', kind: 'move', title: '谜题 · 堵住冲四',
    intro: `<p><b>局面谜题：</b>轮到黑走。白棋竖向四子一线（第 8 列），上端已经被黑子堵死，只剩下面一个端点能成五。</p>
      <p>这种只有一端能成五的四叫<b>冲四</b>，堵住那个端点就行；但如果不堵，白棋下一手就赢了！</p>`,
    hint: '提示：白棋四子的下端 (7,7) 是唯一的成五点。',
    setup: (mod) => setupMoves(mod, [
      { x: 7, y: 2 }, { x: 7, y: 3 }, { x: 0, y: 0 }, { x: 7, y: 4 },
      { x: 0, y: 1 }, { x: 7, y: 5 }, { x: 1, y: 0 }, { x: 7, y: 6 },
    ]),
    hintPoints: () => [{ x: 7, y: 7 }],
    validate: (ctx) => (ctx.move.x === 7 && ctx.move.y === 7)
      ? { ok: true, msg: '堵住了！冲四只要堵一个端点；活四才要提前防。' }
      : { ok: false, msg: '这步没堵住——白棋的成五点在 (7,7)，再想想。' },
  },
  {
    id: 'gomoku-8', game: 'gomoku', kind: 'move', title: '眠三变冲四',
    intro: `<p>三子一线如果一端被对方堵死，叫<b>眠三</b>（只有一端能发展）；两端都空着的才叫<b>活三</b>。眠三不如活三厉害，但往空着的那端再走一步，就能变成<b>冲四</b>，逼对手来堵。</p>
      <p><b>术语：</b>活三（两端都活）、眠三（一端被堵）、冲四（一端能成五）、活四（两端都能成五）。下棋时先分清自己的棋是“活”的还是“眠”的。</p>
      <p>下面黑棋横向三子 (7,7)、(8,7)、(9,7)，右端 (10,7) 已被白子堵死——这是眠三。往左端走一步，把它变成冲四！</p>`,
    hint: '提示：眠三空着的一端是 (6,7)。',
    setup: (mod) => setupMoves(mod, [
      { x: 7, y: 7 }, { x: 0, y: 0 }, { x: 8, y: 7 }, { x: 0, y: 1 },
      { x: 9, y: 7 }, { x: 10, y: 7 },
    ]),
    hintPoints: () => [{ x: 6, y: 7 }],
    validate: (ctx) => countLine(ctx.result.state, ctx.move.x, ctx.move.y, 'black') >= 4
      ? { ok: true, msg: '对了！现在是冲四（(10,7) 被堵，只剩 (5,7) 能成五），对手下一手必须来堵。' }
      : { ok: false, msg: '这步没形成四子——眠三空着的一端在 (6,7)。' },
  },
  {
    id: 'gomoku-9', game: 'gomoku', kind: 'move', title: '跳三连成四',
    intro: `<p>三子一线中间空一格，叫<b>跳三</b>（如 ●●○●，○ 是空点）。跳三看着不连，其实只要补上中间那格，立刻就是四子一线。</p>
      <p><b>基本技巧：</b>跳三是埋伏：对手常常只盯着已经连着的棋，漏掉中间的空点。自己的跳三要记得补，对手的跳三要记得防——补中间一格就能成四。</p>
      <p>下面黑棋 (6,7)、(7,7)、(9,7)，中间 (8,7) 空着——补上它，跳三变四子！</p>`,
    hint: '提示：跳三中间的空点是 (8,7)。',
    setup: (mod) => setupMoves(mod, [
      { x: 6, y: 7 }, { x: 0, y: 0 }, { x: 7, y: 7 }, { x: 0, y: 1 },
      { x: 9, y: 7 }, { x: 0, y: 2 },
    ]),
    hintPoints: () => [{ x: 8, y: 7 }],
    validate: (ctx) => countLine(ctx.result.state, ctx.move.x, ctx.move.y, 'black') >= 4
      ? { ok: true, msg: '补上了！跳三中间一格就是成四点，别漏了这种埋伏。' }
      : { ok: false, msg: '这步没形成四子——跳三中间的空点在 (8,7)。' },
  },
  {
    id: 'gomoku-10', game: 'gomoku', kind: 'move', title: '谜题 · 四三组合',
    intro: `<p><b>局面谜题：</b>轮到黑走。黑棋横向三子 (4,7)、(5,7)、(6,7)，右端 (8,7) 已被白子堵死；竖向两子 (7,5)、(7,6)，上下都空着。两条线交在 (7,7) 上。</p>
      <p>一步棋同时做出<b>四</b>和<b>活三</b>，叫<b>四三</b>：对手一手只能堵一头，另一头下一手就赢。这是五子棋最常见的必胜组合之一（本站无禁手，四三尽管用）。</p>
      <p>找到那个点，一步做出四三！</p>`,
    hint: '提示：(7,7) 能让横线成冲四、竖线成活三。',
    setup: (mod) => setupMoves(mod, [
      { x: 4, y: 7 }, { x: 0, y: 0 }, { x: 5, y: 7 }, { x: 0, y: 1 },
      { x: 6, y: 7 }, { x: 8, y: 7 }, { x: 7, y: 5 }, { x: 0, y: 2 },
      { x: 7, y: 6 }, { x: 1, y: 0 },
    ]),
    hintPoints: () => [{ x: 7, y: 7 }],
    validate: (ctx) => {
      const infos = gomokuLineInfo(ctx.result.state, ctx.move.x, ctx.move.y, 'black');
      const hasFour = infos.some((d) => d.count >= 4);
      const hasLiveThree = infos.some((d) => d.count === 3 && d.open === 2);
      if (hasFour && hasLiveThree) {
        return { ok: true, msg: '四三做成了！横线是冲四、竖线是活三，对手一手堵不住两头。' };
      }
      if (hasFour) {
        return { ok: false, msg: '这步做出了四，但没有同时做出活三——四三的点在 (7,7)，再想想。' };
      }
      return { ok: false, msg: '这步没做出四三——找一个能同时成四、成活三的点。' };
    },
  },

  // ================= 象棋 =================
  {
    id: 'xiangqi-1', game: 'xiangqi', kind: 'identify', title: '认识棋子：马',
    intro: `<p>象棋红黑各 16 子：帅/将、仕/士、相/象、马、车、炮、兵/卒。红先黑后，目标是<b>将死对方的将（帅）</b>。</p>
      <p><b>规则要点：</b>棋子放在交叉点上；红方在下（底线 y=9），黑方在上；吃子就是走到对方棋子所在的点把它换掉。将死对方获胜，或者对方无棋可走也算胜。</p>
      <p>先认一个子：点一下<b>红方的“马”</b>。</p>`,
    hint: '提示：红马在底线，从左数第 2 个和第 8 个。',
    setup: (mod) => mod.createGame({}),
    hintPoints: () => [{ x: 1, y: 9 }, { x: 7, y: 9 }],
    validate: (ctx) => {
      const p = ctx.stateBefore.board[ctx.move.y * 9 + ctx.move.x];
      return p && p.t === 'N' && p.c === 'red'
        ? { ok: true, msg: '认对了！这就是红马，“马走日”，下一课学它的走法。' }
        : { ok: false, msg: '这一点不是红马，再找找底线上的“马”字。' };
    },
  },
  {
    id: 'xiangqi-2', game: 'xiangqi', kind: 'move', title: '马走日',
    intro: `<p><b>马走“日”字</b>：先直走一格，再斜走一格。直走那格（马腿）被别子压住时，马就动不了，叫“蹩马腿”。</p>
      <p><b>基本技巧：</b>马是短程子力，跳到河沿、卧槽（对方九宫边）最厉害；开局常走“马二进三”，既出子又护中兵。走马之前先看马腿有没有被蹩住。</p>
      <p>开局红马在 (1,9)，把它走到 (2,7) 或 (0,7)——先点马，再点目标点。</p>`,
    hint: '提示：先点红马，再点亮起的两个目标点之一。',
    setup: (mod) => mod.createGame({}),
    hintPoints: () => [{ x: 2, y: 7 }, { x: 0, y: 7 }],
    validate: (ctx) => {
      const m = ctx.move;
      const good = m && m.from && m.from[0] === 1 && m.from[1] === 9 &&
        ((m.to[0] === 2 && m.to[1] === 7) || (m.to[0] === 0 && m.to[1] === 7));
      return good
        ? { ok: true, msg: '走对了！马走日字，蹩住马腿就动不了，实战中要多留意。' }
        : { ok: false, msg: '这步不是马走日——先点红马，再点 (2,7) 或 (0,7)。' };
    },
  },
  {
    id: 'xiangqi-3', game: 'xiangqi', kind: 'move', title: '当头炮',
    intro: `<p><b>炮</b>走直线，吃子时中间必须隔一个子（炮架）。开局最常见的招法就是<b>当头炮</b>：把炮移到中路，对准对方中卒。</p>
      <p><b>基本技巧：</b>当头炮瞄着中卒，对方常应以“屏风马”或“顺炮”；炮架子越多炮越活，别让自己的炮被对方的子力压住。</p>
      <p>把红炮从 (1,7) 平移到 (4,7)。</p>`,
    hint: '提示：先点红炮，再点中路 (4,7) 的亮点。',
    setup: (mod) => mod.createGame({}),
    hintPoints: () => [{ x: 4, y: 7 }],
    validate: (ctx) => {
      const m = ctx.move;
      const good = m && m.from && m.from[0] === 1 && m.from[1] === 7 && m.to[0] === 4 && m.to[1] === 7;
      return good
        ? { ok: true, msg: '当头炮！红炮正对黑方中卒，下一课用它打开局面。' }
        : { ok: false, msg: '这步不是当头炮——先点红炮，再点 (4,7)。' };
    },
  },
  {
    id: 'xiangqi-4', game: 'xiangqi', kind: 'move', title: '小卒吃子',
    intro: `<p><b>兵（卒）</b>只能前进不能后退，过河后还可以左右平移。吃子和走法一样：走到对方棋子所在格就吃掉它。</p>
      <p><b>规则要点：</b>兵没过河只能直走；过河后能横走，残局时一个过河兵顶半个车。小卒虽小，走到对方底线也能“将军”。</p>
      <p>前面已经走了：炮二平五、炮 8 平 5、马二进三、马 8 进 7、兵七进一、卒 7 进一。现在轮到红走，用红兵吃掉黑卒！</p>`,
    hint: '提示：先点红兵 (6,5)，再点它正前方的黑卒 (6,4)。',
    setup: (mod) => setupMoves(mod, [
      { from: [1, 7], to: [4, 7] }, { from: [1, 2], to: [4, 2] },
      { from: [1, 9], to: [2, 7] }, { from: [1, 0], to: [2, 2] },
      { from: [6, 6], to: [6, 5] }, { from: [6, 3], to: [6, 4] },
    ]),
    hintPoints: () => [{ x: 6, y: 4 }],
    validate: (ctx) => ctx.result.events && Array.isArray(ctx.result.events.captured) && ctx.result.events.captured.length > 0
      ? { ok: true, msg: '吃掉了！小卒过河后还能左右走，越到残局越厉害。' }
      : { ok: false, msg: '这步没吃到子——点红兵，再点它正前方的黑卒。' },
  },
  {
    id: 'xiangqi-5', game: 'xiangqi', kind: 'move', title: '谜题 · 炮打中卒，一步将军',
    intro: `<p><b>局面谜题：</b>前面走了当头炮对顺炮、双马齐出，轮到红走。红炮在中路 (4,7)，正对着黑方中卒 (4,3)——中间隔着自己的红兵 (4,6) 做炮架。</p>
      <p>炮打中卒！打掉它之后，红炮还隔着黑炮 (4,2) 照着黑将——一步将军兼吃子。点红炮，再点 (4,3)。</p>`,
    hint: '提示：先点红炮 (4,7)，再点黑方中卒 (4,3)。',
    setup: (mod) => setupMoves(mod, [
      { from: [1, 7], to: [4, 7] }, { from: [1, 2], to: [4, 2] },
      { from: [1, 9], to: [2, 7] }, { from: [1, 0], to: [2, 2] },
    ]),
    hintPoints: () => [{ x: 4, y: 3 }],
    validate: (ctx) => {
      const ev = ctx.result.events || {};
      const captured = Array.isArray(ev.captured) && ev.captured.length > 0;
      return ev.check && captured
        ? { ok: true, msg: '将军兼吃子！炮隔着红兵打掉中卒，又隔着黑炮照将，一石二鸟。' }
        : { ok: false, msg: '这步没有将军——要打中路的黑卒 (4,3)，炮架是红兵 (4,6)。' };
    },
  },
  {
    id: 'xiangqi-6', game: 'xiangqi', kind: 'move', title: '谜题 · 炮打边马，吃子得子',
    intro: `<p><b>局面谜题：</b>还是当头炮开局的局面，轮到红走。黑方边马 (7,0) 看似躲在角落，但红炮 (7,7) 隔着红兵 (7,6) 正好打得到它。</p>
      <p>炮打边马，白吃一子！点红炮 (7,7)，再点 (7,0)。</p>`,
    hint: '提示：先点红炮 (7,7)，再点黑方边马 (7,0)，炮架是红兵 (7,6)。',
    setup: (mod) => setupMoves(mod, [
      { from: [1, 7], to: [4, 7] }, { from: [1, 2], to: [4, 2] },
      { from: [1, 9], to: [2, 7] }, { from: [1, 0], to: [2, 2] },
    ]),
    hintPoints: () => [{ x: 7, y: 0 }],
    validate: (ctx) => {
      const ev = ctx.result.events || {};
      const captured = Array.isArray(ev.captured) ? ev.captured : [];
      const gotHorse = captured.some((c) => c.t === 'N');
      if (gotHorse) return { ok: true, msg: '吃掉了！炮架子找对了，白吃一匹马。' };
      if (ev.check) return { ok: false, msg: '这步将军也是好棋，但本课要你吃掉边马——点红炮 (7,7)，再点 (7,0)。', keep: true };
      return { ok: false, msg: '这步没吃到马——点红炮 (7,7)，再点黑方边马 (7,0)。' };
    },
  },
  {
    id: 'xiangqi-7', game: 'xiangqi', kind: 'move', title: '谜题 · 蹩马腿',
    intro: `<p><b>局面谜题：</b>红方飞相、平炮之后，红炮停在了 (1,8)，正好压住了红马 (1,9) 的马腿——马往 (0,7)、(2,7) 都跳不动了。</p>
      <p>但马还有一条路：往另一侧跳 (3,8)，那边的马腿 (2,9) 已经随着飞相让开了。先点红马，再点 (3,8)。</p>`,
    hint: '提示：先点红马 (1,9)，再点 (3,8)；(0,7) 和 (2,7) 都被自己的炮蹩住了。',
    setup: (mod) => setupMoves(mod, [
      { from: [2, 9], to: [4, 7] }, { from: [1, 2], to: [4, 2] },
      { from: [1, 7], to: [1, 8] }, { from: [1, 0], to: [2, 2] },
    ]),
    hintPoints: () => [{ x: 3, y: 8 }],
    validate: (ctx) => {
      const m = ctx.move;
      const good = m && m.from && m.from[0] === 1 && m.from[1] === 9 && m.to[0] === 3 && m.to[1] === 8;
      return good
        ? { ok: true, msg: '跳出来了！马腿被蹩就换条路，飞相正好让开了 (2,9)。' }
        : { ok: false, msg: '这步不对——马腿 (1,8) 被自己的炮压着，(0,7)、(2,7) 去不了，只能跳 (3,8)。' };
    },
  },
  {
    id: 'xiangqi-8', game: 'xiangqi', kind: 'move', title: '相走田',
    intro: `<p><b>相（象）走“田”字</b>：每次斜走两格，走到对角；中间那格（象眼）被棋子压住时，相就走不动，叫“塞象眼”。</p>
      <p><b>规则要点：</b>相和象一样，只能在己方半场活动，<b>不能过河</b>。红相在 (2,9) 和 (6,9)，黑象在 (2,0) 和 (6,0)。相主要用来防守，也能配合进攻。</p>
      <p>开局红相在 (2,9)，把它走到 (4,7) 或 (0,7)——先点相，再点目标点。</p>`,
    hint: '提示：先点红相 (2,9)，再点亮起的两个目标点之一。',
    setup: (mod) => mod.createGame({}),
    hintPoints: () => [{ x: 4, y: 7 }, { x: 0, y: 7 }],
    validate: (ctx) => {
      const m = ctx.move;
      const good = m && m.from && m.from[0] === 2 && m.from[1] === 9 &&
        ((m.to[0] === 4 && m.to[1] === 7) || (m.to[0] === 0 && m.to[1] === 7));
      return good
        ? { ok: true, msg: '走对了！相走田字，象眼被塞就动不了，过河更是想都别想。' }
        : { ok: false, msg: '这步不是相走田——先点红相 (2,9)，再点 (4,7) 或 (0,7)。' };
    },
  },
  {
    id: 'xiangqi-9', game: 'xiangqi', kind: 'move', title: '解将：被将军怎么办',
    intro: `<p>当你的将（帅）被对方<b>将军</b>时，必须立刻化解，否则下一手就输了。解将有三种办法：<b>走开</b>（将帅移位）、<b>挡住</b>（在将军的线路上垫子）、<b>吃掉</b>（吃掉将军的棋子）。</p>
      <p><b>局面：</b>前面走了：红兵从 (4,6) 连进三步，吃掉黑方中卒 (4,3)；黑炮随即平到中路 (4,2)，隔着红兵照着红帅 (4,9)——红方被将军了！轮到红走，找出解将的着法。</p>
      <p>小提示：红帅左右是自己的仕，横移不了；往前走到 (4,8) 也还在黑炮的炮口上。解将的办法是<b>垫子</b>或<b>吃子</b>：炮走到 (4,7) 垫住炮路，仕走到 (4,8) 垫住炮路，或者红兵直接吃掉黑炮。</p>`,
    hint: '提示：炮 (1,7)/(7,7) 走到 (4,7)，或仕 (3,9)/(5,9) 走到 (4,8)，或红兵 (4,3) 吃掉黑炮 (4,2)，都能解将。',
    setup: (mod) => setupMoves(mod, [
      { from: [4, 6], to: [4, 5] }, { from: [0, 3], to: [0, 4] },
      { from: [4, 5], to: [4, 4] }, { from: [8, 3], to: [8, 4] },
      { from: [4, 4], to: [4, 3] }, { from: [7, 2], to: [4, 2] },
    ]),
    hintPoints: () => [{ x: 4, y: 7 }, { x: 4, y: 8 }, { x: 4, y: 2 }],
    validate: (ctx) => {
      if (!ctx.result) {
        return { ok: false, msg: '这步不合法——走完之后红帅还在被将军。将军必须化解：走开、垫子或吃子。', keep: true };
      }
      const stillCheck = ctx.mod.inCheck(ctx.result.state.board, 'red');
      return !stillCheck
        ? { ok: true, msg: '解将成功！将军化解了——走开、垫子、吃子，三种办法都可以用。' }
        : { ok: false, msg: '这步之后红帅还在被将军——再找找走开或垫子的办法。' };
    },
  },
  {
    id: 'xiangqi-10', game: 'xiangqi', kind: 'move', title: '谜题 · 一步绝杀',
    intro: `<p><b>局面谜题：</b>残局，轮到红走。黑方只剩将、双象、一马；红方双车镇住底线两翼，红炮 (1,7) 已瞄准中路，红兵 (4,6) 守在中路做炮架。</p>
      <p><b>杀法：</b>红炮平到中路 (4,7)，隔着红兵照将——黑将左右有红车镇守（(3,0) 和 (5,0) 都被车看着），上一步 (4,1) 又被红炮照着，黑方无子可挡、无路可走，一步绝杀！</p>
      <p>点红炮 (1,7)，再点 (4,7)，一步将死黑将。</p>`,
    hint: '提示：先点红炮 (1,7)，再点中路 (4,7)。',
    setup: (mod) => {
      // 残局定式局面（直接摆子，局面合法：双方将均不在被将军状态）：
      // 红：帅 (4,9)、车 (3,9)、车 (5,9)、炮 (1,7)、兵 (4,6)
      // 黑：将 (4,0)、象 (0,2)、象 (8,2)、马 (7,0)
      // （黑象特意放在两翼，够不到中路 (4,4)，垫不住炮路——绝杀才成立）
      const board = new Array(90).fill(null);
      const put = (x, y, t, c) => { board[y * 9 + x] = { t, c }; };
      put(4, 9, 'K', 'red'); put(3, 9, 'R', 'red'); put(5, 9, 'R', 'red');
      put(1, 7, 'C', 'red'); put(4, 6, 'P', 'red');
      put(4, 0, 'K', 'black'); put(0, 2, 'B', 'black'); put(8, 2, 'B', 'black');
      put(7, 0, 'N', 'black');
      return { board, turn: 'red', moveCount: 24, winner: null, endReason: '' };
    },
    hintPoints: () => [{ x: 4, y: 7 }],
    validate: (ctx) => {
      const ev = ctx.result.events || {};
      return ev.winner === 'red'
        ? { ok: true, msg: '绝杀！红炮中路照将，黑将左右被车封死、上路被炮照着，无棋可走。' }
        : { ok: false, msg: '这步没有将死黑将——要点红炮 (1,7)，再点中路 (4,7)。' };
    },
  },

  // ================= 围棋 =================
  {
    id: 'go-1', game: 'go', kind: 'move', title: '落子与气',
    intro: `<p>围棋 9 路棋盘（也有 13 路、19 路），黑先白后，子落在交叉点上。棋子周围的空交叉点叫<b>“气”</b>，没有气就会被提掉。</p>
      <p><b>规则要点：</b>落子后立刻没气、又提不掉对方的子叫自杀，不允许下（禁着点）；双方连续停一手则终局数子。围棋比的是围的地，不是吃子的多少。</p>
      <p>先落一子：在<b>天元（正中心）</b>落子，看看它的四口气。</p>`,
    hint: '提示：9 路盘的天元是第 5 行第 5 列。',
    setup: (mod) => mod.createGame({ size: 9 }),
    hintPoints: () => [{ x: 4, y: 4 }],
    validate: (ctx) => (ctx.move.x === 4 && ctx.move.y === 4)
      ? { ok: true, msg: '落在了天元！这颗子现在有四口气——上下左右四个空点。' }
      : { ok: false, msg: '这步不在天元——点一下棋盘正中心。' },
    onSuccess: (runner) => {
      // 成功后把四口气亮出来
      runner.board.setMeta({ hints: [{ x: 4, y: 3 }, { x: 4, y: 5 }, { x: 3, y: 4 }, { x: 5, y: 4 }] });
    },
  },
  {
    id: 'go-2', game: 'go', kind: 'move', title: '提子',
    intro: `<p>当一颗（或一组）棋子的气被全部堵住，它就被<b>提掉</b>，离开棋盘。</p>
      <p><b>基本技巧：</b>提子之前先数对方的气——气越少越容易提；自己的棋也要留气，别把棋走成“没气的笨重形”。提掉的子在终局数子时也算收获。</p>
      <p>下面白子只剩最后一口气 (4,5)，轮到黑走——堵住它，把白子提掉！</p>`,
    hint: '提示：点白子唯一剩下的气 (4,5)。',
    setup: (mod) => setupMoves(mod, [
      { x: 3, y: 4 }, { x: 4, y: 4 }, { x: 5, y: 4 }, { x: 0, y: 0 },
      { x: 4, y: 3 }, { x: 0, y: 1 },
    ], { size: 9 }),
    hintPoints: () => [{ x: 4, y: 5 }],
    validate: (ctx) => ctx.result.events && Array.isArray(ctx.result.events.captured) && ctx.result.events.captured.length > 0
      ? { ok: true, msg: '提掉了！白子离开棋盘，黑棋多一颗提子。' }
      : { ok: false, msg: '这步没提到子——要点白子最后一口气 (4,5)。' },
  },
  {
    id: 'go-3', game: 'go', kind: 'move', title: '禁着点（不能自杀）',
    intro: `<p>落子后如果自己的棋子立刻没有气、又提不掉对方的子，这手叫<b>自杀</b>，规则不允许，叫<b>禁着点</b>。</p>
      <p><b>规则要点：</b>禁着点不是“不能落子”，而是“落了会立刻没气”——如果落子同时能提掉对方的子、让自己有了气，那就合法。另外还有“劫争”规则：刚提掉一子，对方不能马上在同一个点提回来，要先在别处下一手。</p>
      <p>下面角上的 (0,0) 就是禁着点：先点它试试（会被拒绝），再点任意合法点完成本课。</p>`,
    hint: '提示：先点角上 (0,0)，看到拒绝提示后，再点棋盘上其他空点。',
    setup: (mod) => setupMoves(mod, [
      { x: 0, y: 1 }, { x: 8, y: 8 }, { x: 1, y: 0 },
    ], { size: 9 }),
    hintPoints: () => [{ x: 0, y: 0 }],
    validate: (ctx) => {
      if (!ctx.legal && ctx.move.x === 0 && ctx.move.y === 0) {
        ctx.bag.sawSuicide = true;
        return { ok: false, msg: '没错，这就是禁着点——白子落在这里会立刻没气，规则不允许。现在点其他空点完成本课。', keep: true };
      }
      if (ctx.bag.sawSuicide && ctx.legal) {
        return { ok: true, msg: '对了！禁着点不能下，其他空点都可以。' };
      }
      if (ctx.legal) {
        return { ok: false, msg: '这步合法，但本课想先让你试试禁着点——点一下角上的 (0,0)。', keep: true };
      }
      return { ok: false, msg: '这步不合法，再想想。' };
    },
  },
  {
    id: 'go-4', game: 'go', kind: 'pass', title: '停一手与终局',
    intro: `<p>觉得没棋可下时可以<b>停一手（Pass）</b>。双方连续停一手，对局结束，进入<b>数子</b>判定胜负。</p>
      <p><b>规则要点：</b>数子按中国规则：黑棋贴 3 又 3/4 子。终局时棋盘上的黑子数比一半多 3.75 子以上，黑胜；否则白胜。停一手不是认输，是说“我觉得棋下完了”。</p>
      <p>点下面的“停一手”按钮，看看终局和数子结果。</p>`,
    hint: '提示：点“停一手”，白方也会停一手，随后终局数子。',
    setup: (mod) => mod.createGame({ size: 9 }),
    hintPoints: () => [],
    validate: (ctx) => {
      const st = ctx.mod.status(ctx.result.state);
      return st.phase === 'finished'
        ? { ok: true, msg: '终局了！数子结果见下方——围棋比的是谁围的地多。' }
        : { ok: false, msg: '还没终局，需要双方都停一手。' };
    },
  },
  {
    id: 'go-5', game: 'go', kind: 'move', title: '谜题 · 吃子（两子）',
    intro: `<p><b>局面谜题：</b>白棋两子 (4,4)、(5,4) 连在一起，周围五个气都被黑子堵住了，只剩 (5,5) 最后一口气。</p>
      <p>堵住最后一口气，一次提掉两子！点 (5,5)。</p>`,
    hint: '提示：白棋两子只剩 (5,5) 一口气。',
    setup: (mod) => setupMoves(mod, [
      { x: 3, y: 4 }, { x: 4, y: 4 }, { x: 6, y: 4 }, { x: 5, y: 4 },
      { x: 4, y: 3 }, { x: 0, y: 0 }, { x: 5, y: 3 }, { x: 0, y: 1 },
      { x: 4, y: 5 }, { x: 1, y: 0 },
    ], { size: 9 }),
    hintPoints: () => [{ x: 5, y: 5 }],
    validate: (ctx) => {
      const captured = ctx.result.events && ctx.result.events.captured;
      return Array.isArray(captured) && captured.length === 2
        ? { ok: true, msg: '一次提掉两子！先数气，再动手——气越少，提子越容易。' }
        : { ok: false, msg: '这步没提到两子——要点白棋最后一口气 (5,5)。' };
    },
  },
  {
    id: 'go-6', game: 'go', kind: 'move', title: '谜题 · 打吃（叫吃）',
    intro: `<p><b>局面谜题：</b>白子 (4,4) 还剩两口气 (4,3) 和 (4,5)。轮到黑走，堵住其中一口，白子就只剩一口气，叫<b>“打吃”</b>——下一手就能提掉它。</p>
      <p>打吃不急着提，先把气打到只剩一口。点 (4,3) 或 (4,5)。</p>`,
    hint: '提示：(4,3) 和 (4,5) 任选一个，都是打吃。',
    setup: (mod) => setupMoves(mod, [
      { x: 3, y: 4 }, { x: 4, y: 4 }, { x: 5, y: 4 }, { x: 0, y: 0 },
    ], { size: 9 }),
    hintPoints: () => [{ x: 4, y: 3 }, { x: 4, y: 5 }],
    validate: (ctx) => {
      const libs = goLiberties(ctx.result.state, 4, 4);
      const captured = ctx.result.events && ctx.result.events.captured;
      if (libs === 1 && (!captured || !captured.length)) {
        return { ok: true, msg: '叫吃！白子只剩一口气，下一手就能提掉它。' };
      }
      return { ok: false, msg: '这步没有叫吃——要点白子剩下的两口气之一 (4,3) 或 (4,5)。' };
    },
  },
  {
    id: 'go-7', game: 'go', kind: 'move', title: '谜题 · 做眼基础',
    intro: `<p><b>局面谜题：</b>黑子 (3,4)、(4,3)、(5,4) 围成一个缺口，中间 (4,4) 是空的。轮到黑走，补上 (4,5)，(4,4) 四面就都是黑子了。</p>
      <p>这样围住的一个空点叫<b>“眼”</b>——对方打不进来。两只眼的棋就是活棋，永远提不掉。点 (4,5)，做一只眼出来！</p>`,
    hint: '提示：点 (4,5)，把 (4,4) 四面围住。',
    setup: (mod) => setupMoves(mod, [
      { x: 3, y: 4 }, { x: 0, y: 0 }, { x: 4, y: 3 }, { x: 0, y: 1 },
      { x: 5, y: 4 }, { x: 1, y: 0 },
    ], { size: 9 }),
    hintPoints: () => [{ x: 4, y: 5 }],
    validate: (ctx) => {
      const st = ctx.result.state;
      const size = st.size;
      const at = (x, y) => st.board[y * size + x];
      const eye = at(4, 4) === 0 && at(3, 4) === 1 && at(5, 4) === 1 && at(4, 3) === 1 && at(4, 5) === 1;
      return eye
        ? { ok: true, msg: '做成了一只眼！(4,4) 四周都是黑子，白子打不进来——两只眼就活了。' }
        : { ok: false, msg: '这步没能围出眼位——要点 (4,5)，把 (4,4) 四面围住。' };
    },
  },
  {
    id: 'go-8', game: 'go', kind: 'move', title: '围空：把空围起来',
    intro: `<p>围棋比的是谁围的地多。把自己的棋连成一道墙，把一片空点圈在里面，这片空就是你的<b>地</b>（终局数子时，空按所围颜色计算）。</p>
      <p><b>基本技巧：</b>围空要先合围再补缺口：墙的缺口只有一个点时，补上它整片空就都是你的；缺口太大要先走中间、再慢慢收口。注意别把自己的棋走成没气。</p>
      <p>下面黑棋已经围住了中间一片空（第 5、6 行，第 3～6 列），只剩顶上 (3,4) 一个缺口。轮到黑走，补上它，把这片空围起来！</p>`,
    hint: '提示：点 (3,4)，把缺口补上。',
    setup: (mod) => setupMoves(mod, [
      { x: 1, y: 7 }, { x: 0, y: 0 }, { x: 2, y: 7 }, { x: 1, y: 0 },
      { x: 3, y: 7 }, { x: 2, y: 0 }, { x: 4, y: 7 }, { x: 3, y: 0 },
      { x: 5, y: 7 }, { x: 4, y: 0 }, { x: 6, y: 7 }, { x: 5, y: 0 },
      { x: 1, y: 6 }, { x: 6, y: 0 }, { x: 1, y: 5 }, { x: 7, y: 0 },
      { x: 1, y: 4 }, { x: 8, y: 0 }, { x: 2, y: 4 }, { x: 0, y: 1 },
      { x: 4, y: 4 }, { x: 1, y: 1 }, { x: 5, y: 4 }, { x: 2, y: 1 },
      { x: 6, y: 4 }, { x: 3, y: 1 }, { x: 6, y: 5 }, { x: 4, y: 1 },
      { x: 6, y: 6 }, { x: 5, y: 1 },
    ], { size: 9 }),
    hintPoints: () => [{ x: 3, y: 4 }],
    validate: (ctx) => goRegionTouchesOnly(ctx.result.state, 3, 5, 1)
      ? { ok: true, msg: '围住了！第 5、6 行的 8 个空点现在只挨着黑子，终局数子时都算黑的地。' }
      : { ok: false, msg: '这步没能围住那片空——缺口在 (3,4)，补上它。' },
  },
  {
    id: 'go-9', game: 'go', kind: 'move', title: '连接：把两块棋连起来',
    intro: `<p>两块己方的棋如果被对方切断，各自的气都少，容易被逐个提掉；<b>连起来</b>就成了一块大气的大棋，难吃得多。</p>
      <p><b>术语：</b>连接（把两块棋接成一块）、切断（对方在中间落子，把你的棋分成两块）。棋形要点：连接点常常也是对方的切断点，谁先占到谁主动。</p>
      <p>下面黑棋两子 (3,4) 和 (5,4)，中间 (4,4) 空着。轮到黑走，连起来！</p>`,
    hint: '提示：点中间的 (4,4)，把两子连成一串。',
    setup: (mod) => setupMoves(mod, [
      { x: 3, y: 4 }, { x: 0, y: 0 }, { x: 5, y: 4 }, { x: 0, y: 1 },
    ], { size: 9 }),
    hintPoints: () => [{ x: 4, y: 4 }],
    validate: (ctx) => goSameGroup(ctx.result.state, 3, 4, 5, 4)
      ? { ok: true, msg: '连起来了！现在是一块三子棋，气也连在了一起，更难被吃。' }
      : { ok: false, msg: '这步没把两子连起来——要点中间的 (4,4)。' },
  },
  {
    id: 'go-10', game: 'go', kind: 'move', title: '谜题 · 做两只眼求活',
    intro: `<p><b>局面谜题：</b>黑棋一大块已经围出一只眼 (4,4)，第二只眼 (6,4) 还差一手：(6,4) 的四邻中 (5,4)、(7,4)、(6,3) 都是黑子，只剩 (6,5) 空着。</p>
      <p><b>死活要点：</b>一只眼的棋是假活，对方打进来提掉一只眼就能杀；<b>两只眼才是真活</b>——对方永远没法同时堵住两个眼。轮到黑走，补上 (6,5)，做出第二只眼！</p>`,
    hint: '提示：点 (6,5)，把 (6,4) 四面围住。',
    setup: (mod) => setupMoves(mod, [
      { x: 3, y: 3 }, { x: 0, y: 0 }, { x: 4, y: 3 }, { x: 1, y: 0 },
      { x: 5, y: 3 }, { x: 2, y: 0 }, { x: 6, y: 3 }, { x: 3, y: 0 },
      { x: 3, y: 4 }, { x: 4, y: 0 }, { x: 5, y: 4 }, { x: 5, y: 0 },
      { x: 7, y: 4 }, { x: 6, y: 0 }, { x: 3, y: 5 }, { x: 7, y: 0 },
      { x: 4, y: 5 }, { x: 8, y: 0 }, { x: 5, y: 5 }, { x: 0, y: 1 },
    ], { size: 9 }),
    hintPoints: () => [{ x: 6, y: 5 }],
    validate: (ctx) => {
      const st = ctx.result.state;
      const twoEyes = goEyeAt(st, 4, 4, 1) && goEyeAt(st, 6, 4, 1);
      return twoEyes
        ? { ok: true, msg: '两只眼都做出来了！这块棋活了，对方再也提不掉它。' }
        : { ok: false, msg: '这步没做出第二只眼——要点 (6,5)，把 (6,4) 四面围住。' };
    },
  },
  // ================= 井字棋 =================
  {
    id: 'tictactoe-1', game: 'tictactoe', kind: 'move', title: '三连获胜',
    intro: `<p>井字棋在 3×3 格子里下：你执黑（×）先行，对方执白（○），轮流往空格里放一枚自己的记号。<b>先把三个记号连成一线者胜</b>——横、竖、斜都算；九格下满没人连成三，就是和棋。</p>
      <p><b>规则要点：</b>一共八条获胜线（三横、三竖、两斜）。下棋时先看自己能不能连成三，再看对方。</p>
      <p>下面黑棋已经在第一行占了两格，轮到黑走——补上第三格，三连获胜！</p>`,
    hint: '提示：第一行还差最右边一格。',
    setup: (mod) => setupMoves(mod, [
      { x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 }, { x: 1, y: 1 },
    ]),
    hintPoints: () => [{ x: 2, y: 0 }],
    validate: (ctx) => ctx.result.events && ctx.result.events.winner === 'black'
      ? { ok: true, msg: '三连！黑棋第一行连成一线，获胜。' }
      : { ok: false, msg: '这步没能连成三——第一行还差最右边一格。' },
  },
  {
    id: 'tictactoe-2', game: 'tictactoe', kind: 'move', title: '堵住对手',
    intro: `<p>防守和进攻一样重要：对方已经两子一线、只差一格时，<b>必须立刻堵住</b>那个空格，否则下一手他就三连获胜了。</p>
      <p><b>基本技巧：</b>每手棋先扫一遍八条线——自己能赢就赢，对方能赢就堵，两样都没有再想进攻。</p>
      <p>下面白棋第一行已经占了两格，轮到黑走——快堵上！</p>`,
    hint: '提示：白棋第一行的第三格在最右边，堵住它。',
    setup: (mod) => setupMoves(mod, [
      { x: 2, y: 2 }, { x: 0, y: 0 }, { x: 0, y: 2 }, { x: 1, y: 0 },
    ]),
    hintPoints: () => [{ x: 2, y: 0 }],
    validate: (ctx) => (ctx.move.x === 2 && ctx.move.y === 0)
      ? { ok: true, msg: '堵住了！白棋的三连被拦了下来。' }
      : { ok: false, msg: '这步没堵住——白棋第一行只差最右边一格，不堵就输了。' },
  },
  {
    id: 'tictactoe-3', game: 'tictactoe', kind: 'move', title: '占中心',
    intro: `<p>九个格子价值不一样：<b>中心最值钱</b>——它同时在四条获胜线上（横、竖、两条斜线）；四角各在三条线上；四边中点只在两条线上。</p>
      <p><b>基本技巧：</b>先手占中心或占角都很难输；对方占了中心，你就占角；对方占了角，你就占中心。先占边中点是最吃亏的开局。</p>
      <p>试一试：空棋盘，点正中心。</p>`,
    hint: '提示：正中心是第二行第二格。',
    setup: (mod) => mod.createGame({}),
    hintPoints: () => [{ x: 1, y: 1 }],
    validate: (ctx) => (ctx.move.x === 1 && ctx.move.y === 1)
      ? { ok: true, msg: '就是中心！四条线都经过它，后面做双威胁全靠它。' }
      : { ok: false, msg: '这步不在中心——点一下九宫格正中间。' },
  },
  {
    id: 'tictactoe-4', game: 'tictactoe', kind: 'move', title: '做叉子（双威胁）',
    intro: `<p>一步棋同时做出<b>两个</b>“只差一格就三连”的威胁，叫<b>叉子</b>（双威胁）：对方一手只能堵一头，另一头下一手就赢——这是井字棋最主要的赢法。</p>
      <p><b>局面：</b>黑棋占了左上、右下两个对角，白棋占了中心和右上角。轮到黑走，左下角一落：左边一列只差中间一格，底下一行也只差中间一格——两个威胁同时成立。</p>
      <p>点左下角，做个叉子！</p>`,
    hint: '提示：点左下角，左列和底行会同时变成两子一线。',
    setup: (mod) => setupMoves(mod, [
      { x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }, { x: 2, y: 0 },
    ]),
    hintPoints: () => [{ x: 0, y: 2 }],
    validate: (ctx) => tttThreatCount(ctx.result.state, 1) >= 2
      ? { ok: true, msg: '叉子做成了！两个三连威胁同时成立，白棋一手堵不住两头。' }
      : { ok: false, msg: '这步没做出双威胁——左下角能让左列、底行同时两子一线。' },
  },
  {
    id: 'tictactoe-5', game: 'tictactoe', kind: 'move', title: '防叉子',
    intro: `<p>对方占了两个<b>对角</b>、你占中心时要小心：对方下一步占第三个角，就能做出叉子（上一课的局面）。</p>
      <p><b>防法：</b>别跟着占角，要走<b>边中点</b>——边中点和中心连成两子一线，反过来威胁对方，他必须先来堵你的三连，就没空做叉子了。</p>
      <p><b>局面：</b>黑棋占中心和右上角，白棋占左上、右下两个对角。轮到黑走，走一个边中点防叉子！</p>`,
    hint: '提示：四个边中点（上、下、左、右的中间格）都可以，别占角。',
    setup: (mod) => setupMoves(mod, [
      { x: 1, y: 1 }, { x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 },
    ]),
    hintPoints: () => [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }],
    validate: (ctx) => {
      const isEdge = (ctx.move.x === 1) !== (ctx.move.y === 1);
      return isEdge && tttThreatCount(ctx.result.state, 1) >= 1
        ? { ok: true, msg: '防住了！边中点和中心连成威胁，白棋必须先堵你，叉子做不成了。' }
        : { ok: false, msg: '这步防不住叉子——要走边中点，用自己的三连威胁逼白棋来堵。' };
    },
  },
  {
    id: 'tictactoe-6', game: 'tictactoe', kind: 'move', title: '谜题 · 一步胜',
    intro: `<p><b>局面谜题：</b>轮到黑走。黑棋左上角和中心已经连成斜线，只差右下角一格。</p>
      <p><b>提醒：</b>斜线也是获胜线，别只盯着横竖看——很多人输就输在漏看斜线。点右下角，一步获胜！</p>`,
    hint: '提示：斜线从左上经中心到右下，只差右下角。',
    setup: (mod) => setupMoves(mod, [
      { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 },
    ]),
    hintPoints: () => [{ x: 2, y: 2 }],
    validate: (ctx) => ctx.result.events && ctx.result.events.winner === 'black'
      ? { ok: true, msg: '斜线三连！八条线都要扫一遍，斜线最容易被漏掉。' }
      : { ok: false, msg: '这步没赢——斜线只差右下角一格。' },
  },

  // ================= 国际象棋 =================
  {
    id: 'chess-1', game: 'chess', kind: 'move', title: '兵的走法与升变',
    intro: `<p>国际象棋白先行，你执白。先认识<b>兵</b>：只能向前直走一格（白兵往上、黑兵往下），<b>不能后退</b>；第一步可以直走两格；吃子时斜前方走一格，正前方有子就走不动。</p>
      <p><b>升变：</b>兵走到对方底线时，必须升变成后、车、象、马之一（不能变王，也不能不变）。绝大多数时候升<b>后</b>最强，本站教程自动升后。</p>
      <p>下面白兵已经冲到黑方底线前一格，点白兵，再点它正前方一格，升变成后！</p>`,
    hint: '提示：先点 e 线的白兵，再点它正前方一格（黑方底线）。',
    setup: (mod) => chessSetup(mod, [
      [4, 7, 'k', 'white'], [0, 0, 'k', 'black'], [4, 1, 'p', 'white'],
    ]),
    hintPoints: () => [{ x: 4, y: 0 }],
    validate: (ctx) => {
      const p = ctx.result.state.board[ctx.move.to[1] * 8 + ctx.move.to[0]];
      return ctx.move.promotion === 'q' && p && p.t === 'q' && p.c === 'white'
        ? { ok: true, msg: '升变成功！小兵走到头变成了后——残局里护送兵升变是头等大事。' }
        : { ok: false, msg: '这步没升变——点白兵，再点它正前方一格到黑方底线。' };
    },
  },
  {
    id: 'chess-2', game: 'chess', kind: 'move', title: '马走日字',
    intro: `<p><b>马</b>走“日”字：横走一格再斜走一格（或反过来），一共八个落点。马是唯一能<b>跳过</b>其他棋子的子，中间挡多少子都不影响。</p>
      <p><b>基本技巧：</b>马在中心最强（八个落点全在盘上），在角落最弱（只剩两个）。开局尽早把马跳出来，别让它在角落睡觉。</p>
      <p>下面白马在中心，周围被自己的兵围着也照样能跳——点白马，再点它右上方那个黑兵，吃掉它！</p>`,
    hint: '提示：先点中心白马，再点它右上方日字落点上的黑兵。',
    setup: (mod) => chessSetup(mod, [
      [4, 7, 'k', 'white'], [4, 0, 'k', 'black'], [4, 4, 'n', 'white'],
      [3, 4, 'p', 'white'], [5, 4, 'p', 'white'], [4, 3, 'p', 'white'], [4, 5, 'p', 'white'],
      [5, 2, 'p', 'black'],
    ]),
    hintPoints: () => [{ x: 5, y: 2 }],
    validate: (ctx) => {
      const captured = ctx.result.events && ctx.result.events.captured;
      return ctx.move.from[0] === 4 && ctx.move.from[1] === 4
        && Array.isArray(captured) && captured.length > 0
        ? { ok: true, msg: '跳吃成功！马能越过身边的兵直接吃子，这是它独一无二的本事。' }
        : { ok: false, msg: '这步没吃到——点中心白马，再点它右上方日字落点的黑兵。' };
    },
  },
  {
    id: 'chess-3', game: 'chess', kind: 'move', title: '车、象、后的走法',
    intro: `<p>三种“长程子”：<b>车</b>横竖直走任意格，<b>象</b>斜走任意格（永远待在同色格上），<b>后</b>是车和象的合体——横、竖、斜都能走任意格，是全盘最强的子。它们都不能跳过棋子，路上被挡就只能停在挡子前或吃掉它。</p>
      <p><b>基本技巧：</b>后虽强也别开局就冲出去，容易被对方小子追着打、白白丢先手；车要占开放线（没有兵挡的纵线），象要对准长斜线。</p>
      <p>下面白后在中心偏左，右上方斜线尽头有个黑兵——点白后，沿斜线吃掉它！</p>`,
    hint: '提示：先点白后，再点它右上方斜线上的黑兵。',
    setup: (mod) => chessSetup(mod, [
      [4, 7, 'k', 'white'], [0, 0, 'k', 'black'], [3, 4, 'q', 'white'],
      [6, 1, 'p', 'black'],
    ]),
    hintPoints: () => [{ x: 6, y: 1 }],
    validate: (ctx) => {
      const captured = ctx.result.events && ctx.result.events.captured;
      return ctx.move.from[0] === 3 && ctx.move.from[1] === 4
        && Array.isArray(captured) && captured.length > 0
        ? { ok: true, msg: '吃掉了！后斜走像象、直走像车——记住这三种走法，长程子就全会了。' }
        : { ok: false, msg: '这步没吃到——点白后，沿右上方斜线吃掉黑兵。' };
    },
  },
  {
    id: 'chess-4', game: 'chess', kind: 'move', title: '将军与将死（一步杀）',
    intro: `<p>攻击对方的王叫<b>将军</b>，对方必须立刻解围：走开王、挡住攻击线、或吃掉将军的子。三种办法都没有，就是<b>将死</b>，对局结束。</p>
      <p><b>局面：</b>黑王躲在底线角落，前面一排自己的兵把它堵得严严实实——这叫“底线弱点”。白车沿最边上一线冲到底线将军，黑王无路可逃。</p>
      <p>点白车，再点黑方底线最左边一格，一步将死！</p>`,
    hint: '提示：先点左边线上的白车，再点它正上方黑方底线那一格。',
    setup: (mod) => chessSetup(mod, [
      [4, 7, 'k', 'white'], [6, 0, 'k', 'black'], [0, 1, 'r', 'white'],
      [5, 1, 'p', 'black'], [6, 1, 'p', 'black'], [7, 1, 'p', 'black'],
    ]),
    hintPoints: () => [{ x: 0, y: 0 }],
    validate: (ctx) => ctx.result.events && ctx.result.events.winner === 'white'
      ? { ok: true, msg: '将死！黑王被自己的兵堵住退路，底线将军无路可逃——记得给王留个“气口”。' }
      : { ok: false, msg: '这步没有将死——白车冲到黑方底线最左边一格将军。' },
  },
  {
    id: 'chess-5', game: 'chess', kind: 'move', title: '王车易位',
    intro: `<p><b>王车易位</b>是唯一一次能同时动两个子的走法：王向车的方向横走两格，车跳到王的另一边。目的是把王藏进角落、把车调到中间，一举两得。</p>
      <p><b>条件（缺一不可）：</b>王和那只车都没动过；两者之间没有棋子；王没有被将军；王经过和到达的格子都不受对方攻击。</p>
      <p>下面白王和右边的车都没动过，中间也空着——点白王，再点它右边第二格，完成短易位！</p>`,
    hint: '提示：先点白王，再点它右边第二格（车会自动跳到王左边）。',
    setup: (mod) => chessSetup(mod, [
      [4, 7, 'k', 'white'], [7, 7, 'r', 'white'], [4, 0, 'k', 'black'],
    ], { castling: { whiteK: true, whiteQ: false, blackK: false, blackQ: false } }),
    hintPoints: () => [{ x: 6, y: 7 }],
    validate: (ctx) => {
      const b = ctx.result.state.board;
      const king = b[7 * 8 + 6];
      const rook = b[7 * 8 + 5];
      return king && king.t === 'k' && king.c === 'white'
        && rook && rook.t === 'r' && rook.c === 'white'
        ? { ok: true, msg: '易位成功！王藏进了角落，车也调到了中间——开局尽早易位是好习惯。' }
        : { ok: false, msg: '这步不是易位——点白王，再点它右边第二格。' };
    },
  },
  {
    id: 'chess-6', game: 'chess', kind: 'move', title: '吃过路兵',
    intro: `<p>兵第一步可以直走两格，但有个代价：<b>吃过路兵</b>。如果黑兵从起始格直走两格、正好落在白兵旁边，白兵可以像它只走了一格那样，斜吃到它身后那一格，把它吃掉。</p>
      <p><b>规则要点：</b>吃过路兵只能在对方双步的<b>紧接着下一手</b>吃，过期作废；吃法很特别——落点是空格，被吃的兵在落点正下方（白兵视角）。</p>
      <p><b>局面：</b>黑兵刚从 d 线起始格双步冲到白兵左边。点白兵，再点黑兵身后那个空格，吃过路兵！</p>`,
    hint: '提示：先点中间的白兵，再点它左上方那个空格（黑兵身后）。',
    setup: (mod) => chessSetup(mod, [
      [4, 7, 'k', 'white'], [0, 0, 'k', 'black'],
      [4, 3, 'p', 'white'], [3, 3, 'p', 'black'],
    ], { enPassant: [3, 2] }),
    hintPoints: () => [{ x: 3, y: 2 }],
    validate: (ctx) => {
      const captured = ctx.result.events && ctx.result.events.captured;
      const gone = !ctx.result.state.board[3 * 8 + 3];
      return ctx.move.to[0] === 3 && ctx.move.to[1] === 2
        && Array.isArray(captured) && captured.length > 0 && gone
        ? { ok: true, msg: '吃过路兵成功！黑兵双步冲过头，被你在半路截了下来。' }
        : { ok: false, msg: '这步没吃到——点白兵，再点它左上方黑兵身后的空格。' };
    },
  },

  // ================= 飞行棋 =================
  {
    id: 'ludo-1', game: 'ludo', kind: 'move', title: '掷 6 起飞',
    intro: `<p>飞行棋本站是双人版：你执红，对方执黄，每方四架飞机。轮流掷骰子，点飞机按点数沿轨道前进，<b>四架飞机全部到达终点者胜</b>。</p>
      <p><b>规则要点：</b>飞机在基地里时，只有掷出 <b>6</b> 才能起飞到轨道起点；掷出 6 还能额外再掷一次。没掷到 6、又没有在轨道上的飞机，就只能跳过这一回合。</p>
      <p>这一局你掷出了 6！点任意一架红飞机，让它起飞。</p>`,
    hint: '提示：点基地里任意一架红飞机。',
    setup: (mod) => ludoSetup([-1, -1, -1, -1], [-1, -1, -1, -1], 6),
    hintPoints: (state) => [ludoPlaneXY('red', state.planes.red[0], 0)],
    validate: (ctx) => ctx.result.events && ctx.result.events.takeoff
      ? { ok: true, msg: '起飞了！掷 6 才能出基地，而且掷 6 还能再掷一次。' }
      : { ok: false, msg: '这步没起飞——点基地里的红飞机。' },
  },
  {
    id: 'ludo-2', game: 'ludo', kind: 'move', title: '吃子回基地',
    intro: `<p>飞机落在对方飞机所在的格子上，就把对方<b>吃回基地</b>——它得重新掷 6 才能再起飞，前功尽弃。吃子是飞行棋翻盘的核心手段。</p>
      <p><b>基本技巧：</b>追飞机时先数格子：对方在你前方 1～6 格内，你就有可能掷到正好的点数吃它；反过来，你的飞机停在对方前方 1～6 格，就是危险位置，能跑就跑、能躲进安全格就躲。</p>
      <p><b>局面：</b>你掷出了 3，前方第三格正好停着一架黄飞机。点你的红飞机，吃掉它！</p>`,
    hint: '提示：点轨道上那架红飞机，前进 3 格正好吃掉黄飞机。',
    setup: (mod) => ludoSetup([11, -1, -1, -1], [40, -1, -1, -1], 3),
    hintPoints: (state) => [ludoPlaneXY('red', state.planes.red[0], 0)],
    validate: (ctx) => {
      const captured = ctx.result.events && ctx.result.events.captured;
      return Array.isArray(captured) && captured.length > 0
        ? { ok: true, msg: '吃掉了！黄飞机被打回基地，得重新掷 6 才能起飞。' }
        : { ok: false, msg: '这步没吃到——点轨道上的红飞机，前进 3 格落点正是黄飞机。' };
    },
  },
  {
    id: 'ludo-3', game: 'ludo', kind: 'move', title: '安全格',
    intro: `<p>轨道上有几个<b>安全格</b>（星格和双方的起飞点）：飞机停在安全格上<b>不会被吃</b>，对方落到同一格也只能和你并排站着。</p>
      <p><b>基本技巧：</b>后面有追兵时，优先把飞机开进安全格；暂时没危险时，别在安全格里赖着不动——竞速才是正事。</p>
      <p><b>局面：</b>你掷出了 3，前方第三格是安全格，上面还停着一架黄飞机。点红飞机开进去——吃不掉它，但你也安全了。</p>`,
    hint: '提示：点轨道上的红飞机，前进 3 格落进安全格。',
    setup: (mod) => ludoSetup([10, -1, -1, -1], [39, -1, -1, -1], 3),
    hintPoints: (state) => [ludoPlaneXY('red', state.planes.red[0], 0)],
    validate: (ctx) => {
      const ev = ctx.result.events || {};
      const yellowAlive = ctx.result.state.planes.yellow[0] === 39;
      return ev.to === 13 && yellowAlive && !(ev.captured && ev.captured.length)
        ? { ok: true, msg: '开进安全格了！黄飞机没被吃，你也不会被吃——安全格里大家和平共处。' }
        : { ok: false, msg: '这步没进安全格——点轨道上的红飞机，前进 3 格。' };
    },
  },
  {
    id: 'ludo-4', game: 'ludo', kind: 'move', title: '同色格跳跃',
    intro: `<p>轨道上的格子有颜色：飞机落在<b>自己颜色的格子</b>上，会沿轨道再向前<b>跳 4 格</b>。这是白送的进度，别浪费。</p>
      <p><b>规则要点（本站）：</b>相对进度是 4 的倍数（4、8、12……48）时触发跳跃，只跳一次、不连锁；跳跃后的落点照样可以吃子。起飞落到起点不触发。</p>
      <p><b>局面：</b>你掷出了 3，红飞机前进 3 格正好落在同色格上——点它，看它再跳 4 格！</p>`,
    hint: '提示：点轨道上的红飞机，前进 3 格落同色格、再跳 4 格。',
    setup: (mod) => ludoSetup([5, -1, -1, -1], [-1, -1, -1, -1], 3),
    hintPoints: (state) => [ludoPlaneXY('red', state.planes.red[0], 0)],
    validate: (ctx) => {
      const ev = ctx.result.events || {};
      return ev.jumped && ev.to === 12
        ? { ok: true, msg: '跳跃成功！落同色格再跳 4 格，一次走了 7 格的路。' }
        : { ok: false, msg: '这步没跳跃——点轨道上的红飞机，前进 3 格正好落同色格。' };
    },
  },
  {
    id: 'ludo-5', game: 'ludo', kind: 'move', title: '飞线',
    intro: `<p>轨道上还有一条<b>飞线</b>：飞机恰好落在飞线入口时，会直接飞越棋盘中心，落到对面的飞线出口，一次跨过一大段路。</p>
      <p><b>规则要点（本站）：</b>相对进度恰好走到 18 时触发飞线，直接飞到进度 30；只飞一次，落点照样可以吃子。飞线是全场最赚的一步，路过附近时值得为它调整选飞机。</p>
      <p><b>局面：</b>你掷出了 3，红飞机前进 3 格正好落在飞线入口。点它，飞起来！</p>`,
    hint: '提示：点轨道上的红飞机，前进 3 格进飞线入口。',
    setup: (mod) => ludoSetup([15, -1, -1, -1], [-1, -1, -1, -1], 3),
    hintPoints: (state) => [ludoPlaneXY('red', state.planes.red[0], 0)],
    validate: (ctx) => {
      const ev = ctx.result.events || {};
      return ev.flew && ev.to === 30
        ? { ok: true, msg: '飞线成功！一次跨过棋盘中心，白赚一大段进度。' }
        : { ok: false, msg: '这步没飞起来——点轨道上的红飞机，前进 3 格正好是飞线入口。' };
    },
  },
  {
    id: 'ludo-6', game: 'ludo', kind: 'move', title: '进终点跑道',
    intro: `<p>飞机绕轨道跑完一圈后，会拐进自己颜色的<b>终点跑道</b>：跑道里只有自己的飞机，对方追不进来，彻底安全。跑道尽头就是终点。</p>
      <p><b>规则要点：</b>到达终点必须<b>点数刚好</b>——点数太大、超过终点的飞机不能选，只能等小点数或先动别的飞机。四架飞机全部到达终点才算获胜。</p>
      <p><b>局面：</b>你掷出了 2，红飞机前进 2 格正好拐进终点跑道。点它，回家！</p>`,
    hint: '提示：点跑道口那架红飞机，前进 2 格进终点跑道。',
    setup: (mod) => ludoSetup([49, -1, -1, -1], [-1, -1, -1, -1], 2),
    hintPoints: (state) => [ludoPlaneXY('red', state.planes.red[0], 0)],
    validate: (ctx) => {
      const ev = ctx.result.events || {};
      return ev.to >= 51 && ev.to < 56
        ? { ok: true, msg: '进跑道了！这里对方追不进来，再走几步到终点，这架飞机就完成了。' }
        : { ok: false, msg: '这步没进跑道——点跑道口的红飞机，前进 2 格。' };
    },
  },

  // ================= 中国跳棋 =================
  {
    id: 'checkers-1', game: 'checkers', kind: 'move', title: '单步移动',
    intro: `<p>中国跳棋在六角星棋盘上玩：你执黑，营地在下方三角，白方营地在上方三角，每方 10 子。<b>先把 10 子全部送进对方营地者胜</b>——不吃子，纯竞速。</p>
      <p><b>规则要点：</b>轮流走一子。最基本的走法是<b>单步</b>：沿六个方向任意一个，移到相邻的空格。方向不限，往前、往斜、甚至往后都可以，但竞速棋当然要尽量往对方营地方向走。</p>
      <p><b>局面：</b>你的子还在自家营地门口。点营地前排那枚黑子，再点它前方（上方）的空格，走出营地第一步。</p>`,
    hint: '提示：点营地前排的黑子，再点它上方的空格。',
    setup: (mod) => mod.createGame({ pieces: { black: [[-1, 5], [-2, 5]], white: [[1, -5]] } }),
    hintPoints: () => [{ x: -1, y: 5 }],
    validate: (ctx) => {
      const path = ctx.move.path || [];
      const end = path[path.length - 1] || [];
      return end[1] === 4
        ? { ok: true, msg: '走出营地了！单步就是沿六个方向移到相邻空格——但光靠单步太慢，下一课学跳跃。' }
        : { ok: false, msg: '这步没往前走——点营地前排的黑子，移到它上方的空格。' };
    },
  },
  {
    id: 'checkers-2', game: 'checkers', kind: 'move', title: '隔子跳跃',
    intro: `<p>跳棋的“跳”在这里：相邻格有子（<b>不分敌我</b>）、它正后方的格子是空的，就可以<b>隔着它跳过去</b>，一次走两格。被跳过的子不会被吃掉，位置不变。</p>
      <p><b>基本技巧：</b>跳跃比单步快一倍，所以棋盘上每一枚子都是潜在的跳板——包括对方的子。借对方的子往前跳，是跳棋的日常。</p>
      <p><b>局面：</b>你的黑子正前方隔着一枚白子，白子后面是棋盘中心。点黑子，再点中心空格，借白子跳过去！</p>`,
    hint: '提示：点中间的黑子，再点它正上方隔着白子的中心空格。',
    setup: (mod) => mod.createGame({ pieces: { black: [[0, 2], [2, 2]], white: [[0, 1], [-3, -3]] } }),
    hintPoints: () => [{ x: 0, y: 2 }],
    validate: (ctx) => {
      const path = ctx.move.path || [];
      const end = path[path.length - 1] || [];
      return ctx.result.events.jumps >= 1 && end[0] === 0 && end[1] === 0
        ? { ok: true, msg: '跳过去了！隔子跳跃一次走两格，被跳的白子毫发无损——借子赶路是跳棋的基本功。' }
        : { ok: false, msg: '这步没跳成——点黑子，再点它正上方隔着白子的中心空格。' };
    },
  },
  {
    id: 'checkers-3', game: 'checkers', kind: 'move', title: '连跳',
    intro: `<p>跳完一格之后，如果落点旁边又有子、后面有空格，可以<b>接着再跳</b>——一回合内连跳任意多次，方向可以中途改变，中途也可以随时停下。</p>
      <p><b>基本技巧：</b>连跳是跳棋最快的赶路方式，一步能跨过大半个棋盘。走子前先扫一遍：我的子旁边有没有“梯子”？梯子的每一级都是隔一格站着的子。</p>
      <p><b>局面：</b>前方摆着一条梯子（黑白子交错）。点最下面那枚黑子，再点梯子尽头的空格，一口气连跳四次冲到对方营地门口！</p>`,
    hint: '提示：点最下面的黑子，再点最上方梯子尽头的空格，中间不用逐格点。',
    setup: (mod) => mod.createGame({ pieces: { black: [[0, 4], [0, 3], [1, -1]], white: [[0, 1], [2, -3]] } }),
    hintPoints: () => [{ x: 0, y: 4 }],
    validate: (ctx) => {
      const path = ctx.move.path || [];
      const end = path[path.length - 1] || [];
      if (ctx.result.events.jumps >= 4 && end[0] === 2 && end[1] === -4) {
        return { ok: true, msg: '连跳四次，一步跨过大半个棋盘！梯子在手，赶路不愁——实战里谁搭好梯子谁占先。' };
      }
      return { ok: false, msg: '还没跳到头——点最下面的黑子，直接点梯子尽头的空格，系统会自动连跳。' };
    },
  },
  {
    id: 'checkers-4', game: 'checkers', kind: 'move', title: '搭桥',
    intro: `<p>梯子不会自己长出来，要靠<b>搭桥</b>：把一枚子走到队友正前方隔一格的位置，下一回合队友就能踩着它跳过去。搭桥的子自己没前进多少，却让队友一步走两格甚至连跳。</p>
      <p><b>基本技巧：</b>开局时别把子一股脑往前冲，留子互相垫脚，队伍才能源源不断跳出去；借对方的子搭的桥更赚——他还得小心别给你垫得太顺。</p>
      <p><b>局面：</b>左边的黑子想往中心走，缺一级台阶。点右边的黑子，把它移到左边队友正前方的空格上，给它搭桥。</p>`,
    hint: '提示：点右边的黑子，移到左边队友正上方那格。',
    setup: (mod) => mod.createGame({ pieces: { black: [[0, 2], [1, 1]], white: [[-2, -2]] } }),
    hintPoints: () => [{ x: 1, y: 1 }],
    validate: (ctx) => {
      const path = ctx.move.path || [];
      const start = path[0] || [];
      const end = path[path.length - 1] || [];
      if (start[0] === 1 && start[1] === 1 && end[0] === 0 && end[1] === 1) {
        return { ok: true, msg: '桥搭好了！下一回合左边的子就能踩着它跳进中心——搭桥一步，队友快两步。' };
      }
      return { ok: false, msg: '这课练搭桥——点右边的黑子，移到左边队友正上方的空格，给它垫脚。' };
    },
  },
  {
    id: 'checkers-5', game: 'checkers', kind: 'move', title: '进营地',
    intro: `<p>终点是对方营地的 10 个格子：<b>10 子全部进营才算赢</b>，差一子都不行。子一旦进入对方营地，就<b>不能再移出来</b>（可以在营地内部挪位置），所以进营前先想好落点，别把入口堵死。</p>
      <p><b>基本技巧：</b>进营顺序有讲究：先填营地深处和边角，把入口附近的格子留给后面来的子；最后一子往往是最难进的，别让它在门口干等。</p>
      <p><b>局面：</b>你的 9 子已经进营，只剩营地门口一格空着、最后一子在门外。把它送进去，赢下这一局！</p>`,
    hint: '提示：点营地门外那枚黑子，再点营地里空着的那格。',
    setup: (mod) => mod.createGame({
      pieces: {
        black: [...mod.HOME_WHITE.filter(([q, r]) => !(q === 1 && r === -5)), [0, -4]],
        white: [[-4, 5], [-4, 6]],
      },
    }),
    hintPoints: () => [{ x: 0, y: -4 }],
    validate: (ctx) => ctx.result.events.winner === 'black'
      ? { ok: true, msg: '十子全部进营，获胜！记住：进营的子不能再出来，填营地先深后浅、别堵入口。' }
      : { ok: false, msg: '还没赢——把门外最后一子送进营地空着的那格，十子全进才算获胜。' },
  },
  {
    id: 'checkers-6', game: 'checkers', kind: 'move', title: '别留尾巴',
    intro: `<p>跳棋最常见的输法不是冲得慢，而是<b>留尾巴</b>：前面的子都快进营了，最后一名还孤零零留在自家营地深处，一步一步往外爬，眼睁睁看着对方先完成。</p>
      <p><b>基本技巧：</b>时刻盯住自己最靠后的子，优先把它带出来；队伍保持紧凑、互相搭桥，比一两枚子单骑突进重要得多。判断局势也别只看最快的子——看最慢的那个。</p>
      <p><b>局面：</b>你的子大多已经出发，唯独营地最深处（底部尖角）还留着一枚尾巴。点它，借前面的队友跳出来！</p>`,
    hint: '提示：点营地最深处尖角那枚黑子，再点它上方隔着队友的空格。',
    setup: (mod) => mod.createGame({ pieces: { black: [[-4, 8], [-4, 7], [0, -2], [1, -3]], white: [[0, 2]] } }),
    hintPoints: () => [{ x: -4, y: 8 }],
    validate: (ctx) => {
      const path = ctx.move.path || [];
      const start = path[0] || [];
      const end = path[path.length - 1] || [];
      if (start[0] === -4 && start[1] === 8 && end[1] < 8) {
        return { ok: true, msg: '尾巴带出来了！先顾最慢的子，队伍才不会被最后一子拖输——这是跳棋的第一纪律。' };
      }
      return { ok: false, msg: '先别动前面的子——点营地尖角里那枚尾巴，把它带出来。' };
    },
  },
];

export function lessonsFor(game) {
  return TUTORIALS.filter((l) => l.game === game);
}

// ---------- 互动执行器 ----------
export function createTutorialRunner(container) {
  let board = null;
  let mod = null;
  let lesson = null;
  let state = null;
  let selected = null; // 象棋选中的棋子 {x,y}
  let done = false;
  let bag = {};

  function el(html) {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstChild;
  }

  function feedback(msg, ok) {
    const f = container.querySelector('.tut-feedback');
    if (!f) return;
    f.textContent = msg;
    f.className = 'tut-feedback' + (ok === true ? ' ok' : ok === false ? ' bad' : '');
  }

  function showScoreIfFinished() {
    if (!lesson || lesson.game !== 'go' || !mod || !mod.score) return;
    const st = mod.status(state);
    if (st.phase !== 'finished') return;
    const s = mod.score(state);
    const box = container.querySelector('.tut-score');
    if (box) {
      box.hidden = false;
      box.innerHTML = `<b>数子结果</b>：黑 ${s.blackScore} 子，白 ${s.whiteScore} 子，` +
        `相差 ${Math.abs(s.diff)} 子 —— <b>${s.winner === 'black' ? '黑胜' : s.winner === 'white' ? '白胜' : '和棋'}</b>`;
    }
  }

  function renderHints() {
    if (!lesson || !board) return;
    let hints = [];
    try { hints = lesson.hintPoints ? lesson.hintPoints(state) : []; } catch (e) { hints = []; }
    board.setMeta({ hints });
  }

  function syncBoard(meta = {}) {
    if (!board) return;
    board.setState(state, {
      myTurn: true,
      interactive: !done,
      selected,
      ...meta,
    });
    renderHints();
  }

  function resetLesson() {
    selected = null;
    bag = {};
    state = lesson.setup(mod);
    syncBoard({ lastMove: null });
    feedback('', null);
    const score = container.querySelector('.tut-score');
    if (score) score.hidden = true;
  }

  function completeLesson(msg) {
    done = true;
    markLessonDone(lesson.game, lesson.id);
    feedback(msg, true);
    sound.play('win');
    if (lesson.onSuccess) {
      try { lesson.onSuccess({ board, state }); } catch (e) {}
    }
    const next = container.querySelector('.tut-next');
    if (next) next.hidden = false;
    const list = lessonsFor(lesson.game);
    const idx = list.findIndex((l) => l.id === lesson.id);
    if (next) next.textContent = idx >= 0 && idx < list.length - 1 ? '下一课 →' : '完成，返回列表';
    showScoreIfFinished();
    if (typeof runner.onProgress === 'function') runner.onProgress();
  }

  // 选子走子：点选棋子 → 再点目标点，合成一个着法
  const TUT_COLOR = { xiangqi: 'red', chess: 'white', checkers: 'black' };
  function selectMoveFromClick(x, y) {
    let p = null;
    if (lesson.game === 'checkers') {
      // 中国跳棋轴向坐标：x=q, y=r
      for (const c of ['black', 'white']) {
        if ((state.pieces[c] || []).some(([q, r]) => q === x && r === y)) p = { c };
      }
    } else {
      const width = lesson.game === 'xiangqi' ? 9 : 8;
      p = state.board[y * width + x];
    }
    const myColor = TUT_COLOR[lesson.game];
    if (selected) {
      if (selected.x === x && selected.y === y) return { action: 'deselect' };
      if (p && p.c === myColor) return { action: 'select', point: { x, y } };
      if (lesson.game === 'checkers') {
        const paths = mod.legalMoves(state).filter((m) =>
          m.path && m.path[0][0] === selected.x && m.path[0][1] === selected.y
          && m.path[m.path.length - 1][0] === x && m.path[m.path.length - 1][1] === y);
        if (!paths.length) return { action: 'none' };
        paths.sort((a, b) => b.path.length - a.path.length);
        return { action: 'move', move: paths[0] };
      }
      if (lesson.game === 'chess') {
        const variants = mod.legalMoves(state).filter((m) =>
          m.from[0] === selected.x && m.from[1] === selected.y && m.to[0] === x && m.to[1] === y);
        if (!variants.length) return { action: 'none' };
        // 教程升变默认升后
        return { action: 'move', move: variants.find((m) => m.promotion === 'q') || variants[0] };
      }
      return { action: 'move', move: { from: [selected.x, selected.y], to: [x, y] } };
    }
    if (p && p.c === myColor) return { action: 'select', point: { x, y } };
    return { action: 'none' };
  }

  function handlePoint(x, y) {
    if (!lesson || !mod || done) return;
    if (lesson.kind === 'identify') {
      let r;
      try {
        r = lesson.validate({ move: { x, y }, stateBefore: state, result: null, legal: true, bag, mod });
      } catch (e) {
        r = { ok: false, msg: '再找找。' };
      }
      if (r.ok) {
        sound.play('place');
        completeLesson(r.msg);
      } else {
        sound.play('error');
        feedback(r.msg, false);
      }
      return;
    }
    if (lesson.kind === 'pass') {
      feedback('本课要点“停一手”按钮，不是落子。', false);
      return;
    }

    // kind === 'move'
    let move;
    if (lesson.game === 'ludo') {
      // 飞行棋教程：局面已掷好骰子，点红方飞机移动
      const planes = state.planes.red || [];
      move = null;
      for (const m of mod.legalMoves(state)) {
        if (typeof m.plane !== 'number') continue;
        const pos = ludoPlaneXY('red', planes[m.plane], m.plane);
        if (Math.round(pos.x) === x && Math.round(pos.y) === y) { move = m; break; }
      }
      if (!move) { feedback('点一架可以移动的红飞机。', false); return; }
    } else if (lesson.game === 'xiangqi' || lesson.game === 'chess' || lesson.game === 'checkers') {
      const act = selectMoveFromClick(x, y);
      if (act.action === 'select') {
        selected = act.point;
        sound.play('select');
        const legal = mod.legalMoves(state);
        const hints = lesson.game === 'checkers'
          ? legal.filter((m) => m.path && m.path[0][0] === selected.x && m.path[0][1] === selected.y)
              .map((m) => { const e = m.path[m.path.length - 1]; return { x: e[0], y: e[1] }; })
          : legal.filter((m) => m.from && m.from[0] === selected.x && m.from[1] === selected.y)
              .map((m) => ({ x: m.to[0], y: m.to[1] }));
        board.setMeta({ selected, hints });
        return;
      }
      if (act.action === 'deselect') {
        selected = null;
        syncBoard();
        return;
      }
      if (act.action === 'none') {
        feedback('先点一枚自己的棋子。', false);
        return;
      }
      move = act.move;
    } else {
      move = { x, y };
    }

    const legal = mod.legalMoves(state);
    const isLegal = moveInList(move, legal);
    const ctx = { move, stateBefore: state, result: null, legal: isLegal, bag, mod };
    // validate 内部用到了 result，做一层保护：任何异常都当作“再想想”
    const safeValidate = (c) => {
      try { return lesson.validate(c); }
      catch (e) { return { ok: false, msg: '这步不太对，再想想。' }; }
    };
    if (!isLegal) {
      // 不合法也交给 validate（禁着点一课要的就是这次拒绝）
      const r = safeValidate(ctx);
      sound.play('error');
      feedback(r.msg, false);
      return;
    }
    const result = mod.applyMove(state, move);
    ctx.result = result;
    const r = safeValidate(ctx);
    if (r.ok) {
      state = result.state;
      selected = null;
      sound.play(result.events && result.events.captured && result.events.captured.length ? 'capture' : 'place');
      syncBoard({ lastMove: move });
      completeLesson(r.msg);
    } else {
      sound.play('error');
      feedback(r.msg, false);
      if (!r.keep) {
        state = lesson.setup(mod); // 走错合法棋则重置局面
        selected = null;
        syncBoard({ lastMove: null });
      }
    }
  }

  function handlePass() {
    if (!lesson || !mod || done || lesson.kind !== 'pass') return;
    let result = mod.applyMove(state, { pass: true });
    state = result.state;
    // 对方也停一手
    result = mod.applyMove(state, { pass: true });
    state = result.state;
    syncBoard({ lastMove: null });
    let r;
    try {
      r = lesson.validate({ move: { pass: true }, stateBefore: state, result, legal: true, bag, mod });
    } catch (e) {
      r = { ok: false, msg: '再试一次。' };
    }
    if (r.ok) completeLesson(r.msg);
    else feedback(r.msg, false);
  }

  async function startLesson(game, lessonId) {
    const found = TUTORIALS.find((l) => l.game === game && l.id === lessonId);
    if (!found) throw new Error('找不到课程：' + lessonId);
    lesson = found;
    done = false;
    bag = {};
    selected = null;

    container.innerHTML = '';
    const wrap = el(`<div class="tut-lesson">
      <h3>${lesson.title}</h3>
      <div class="tut-intro">${lesson.intro}</div>
      <div class="tut-board-wrap"><canvas class="tut-canvas"></canvas></div>
      ${lesson.kind === 'pass' ? '<button class="btn primary tut-pass-btn">停一手（Pass）</button>' : ''}
      <p class="tut-hint">${lesson.hint}</p>
      <div class="tut-feedback"></div>
      <div class="tut-score" hidden></div>
      <div class="tut-actions">
        <button class="btn tut-restart">重新开始</button>
        <button class="btn primary tut-next" hidden>下一课 →</button>
      </div>
    </div>`);
    container.appendChild(wrap);

    try {
      mod = await loadShared(game);
    } catch (e) {
      wrap.querySelector('.tut-intro').innerHTML =
        `<p class="tut-error">棋类逻辑模块尚未就绪（./shared/${game}.js 加载失败），教程暂时无法运行。</p>`;
      return;
    }

    const canvas = wrap.querySelector('.tut-canvas');
    if (board) board.destroy();
    board = createBoard(canvas, {
      game,
      size: game === 'go' ? 9 : undefined,
      onPoint: handlePoint,
    });
    state = lesson.setup(mod);
    syncBoard({ lastMove: null });

    wrap.querySelector('.tut-restart').addEventListener('click', () => {
      done = false;
      const next = wrap.querySelector('.tut-next');
      if (next) next.hidden = true;
      resetLesson();
    });
    const passBtn = wrap.querySelector('.tut-pass-btn');
    if (passBtn) passBtn.addEventListener('click', handlePass);
    const nextBtn = wrap.querySelector('.tut-next');
    nextBtn.addEventListener('click', () => {
      const list = lessonsFor(game);
      const idx = list.findIndex((l) => l.id === lesson.id);
      if (idx >= 0 && idx < list.length - 1) {
        void startLesson(game, list[idx + 1].id);
      } else if (typeof runner.onBackToList === 'function') {
        runner.onBackToList();
      }
    });
  }

  function stop() {
    if (board) { board.destroy(); board = null; }
    lesson = null;
    mod = null;
  }

  const runner = { startLesson, stop, onProgress: null, onBackToList: null };
  return runner;
}
