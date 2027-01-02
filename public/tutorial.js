// tutorial.js —— 新手教程：每棋 8~12 个互动小节（规则讲解 + 互动试一试，完成后打勾）
// 中英双语：每课 en:{title,intro,hint}，runner 按 i18n.js 的 getLang() 选语言渲染；
// 现有课 intro 末尾的扩充段与 en 数据在文件后部 LESSON_EN 中合并注入（不改谜题解法字段）。
// 规则讲解（走法 / 吃子与胜负 / 基本技巧，步骤化）+ 在小棋盘上点一点试一试；进度存 localStorage。
// 着法序列均按 shared/* 的 API（createGame / legalMoves / applyMove）编写，
// 教程开始时用 legalMoves 校验每一步，不合法会直接抛错（便于自测发现问题）。
// 谜题的解法已在 Node 下对 shared/* 逐手验证过（见仓库外验证脚本思路：
// setup 每一步合法、解法合法且达成预期事件——将军/吃子/成五/提子/叫吃/做眼）。

import { createBoard, normalizeBoard, ludoPlaneXY } from './boards.js';
import { sound } from './sound.js';
import { getLang } from './i18n.js?v=20270102l';

export const GAME_NAMES = {
  gomoku: '五子棋', xiangqi: '象棋', go: '围棋',
  tictactoe: '井字棋', chess: '国际象棋', checkers: '跳棋', ludo: '飞行棋',
};

export const GAME_NAMES_EN = {
  gomoku: 'Gomoku', xiangqi: 'Xiangqi', go: 'Go',
  tictactoe: 'Tic-Tac-Toe', chess: 'Chess', checkers: 'Chinese Checkers', ludo: 'Ludo',
};

// 当前是否英文界面（getLang 由 i18n.js 提供，返回 'zh' / 'en'）
export function isEn() {
  try { return getLang() === 'en'; } catch (e) { return false; }
}
// 双语小字符串：T('中文', 'English')
function T(zh, en) { return isEn() ? en : zh; }

// 取一课当前语言的文案（列表页标题也可复用）；en 缺失时回退中文
export function lessonText(lesson) {
  if (isEn() && lesson.en) {
    return {
      title: lesson.en.title || lesson.title,
      intro: lesson.en.intro || lesson.intro,
      hint: lesson.en.hint || lesson.hint,
    };
  }
  return { title: lesson.title, intro: lesson.intro, hint: lesson.hint };
}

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

  {
    id: 'gomoku-11', game: 'gomoku', kind: 'move', title: '本站操作：落子、悔棋、认输',
    intro: `<p><b>怎么下：</b>轮到你时，棋盘边缘会发光，直接点交叉点就落子，没有确认步骤，点错了不能撤——落子前先看清位置。棋盘大小开局前选（9/13/15 路），教程里是 15 路。</p>
      <p><b>悔棋与指点（仅人机对战）：</b>点「悔棋」一次退回你和电脑各一手；卡住时点「棋天大圣指点」，AI 会圈出推荐点并说明理由。真人对战没有悔棋和指点，免得不公平。</p>
      <p><b>认输与重开：</b>局面没救了点「认输」（会先弹确认框），判负后有复盘；人机局还能「重开一局」。难度五档：拉完了、NPC、人上人、顶级、夯，新手先从低档练。</p>
      <p>练一下手感：在棋盘中央区域（第 6～10 行列之间）任意落一子。</p>`,
    hint: '提示：点中央区域任意交叉点即可，正式对局落子没有确认、不能撤。',
    setup: (mod) => mod.createGame({}),
    hintPoints: () => [{ x: 7, y: 7 }],
    validate: (ctx) => (ctx.move.x >= 5 && ctx.move.x <= 9 && ctx.move.y >= 5 && ctx.move.y <= 9)
      ? { ok: true, msg: '落子成功！记住：本站点交叉点直接落子，人机局可悔棋、可指点，真人局落子无悔。' }
      : { ok: false, msg: '这子落在边角了——本课请落在中央区域，练一下点选手感。' },
    en: {
      title: 'On This Site: Placing, Undo, Resigning',
      intro: `<p><b>How to play:</b> on your turn the board edge glows; click an intersection to place a stone. There is no confirmation step, so check the spot first. Board size (9/13/15) is chosen before the game; this tutorial uses 15.</p>
      <p><b>Undo and hints (vs computer only):</b> "Undo" takes back one move from each side; "AI Hint" circles a recommended point and explains why. Neither exists in human-vs-human games, for fairness.</p>
      <p><b>Resign and restart:</b> "Resign" asks for confirmation, then shows a post-game review; computer games can also be restarted. Five difficulty levels run from easiest to hardest — start low.</p>
      <p>Try it: place a stone anywhere in the central area.</p>`,
      hint: "Hint: click any intersection in the central area. In real games there is no confirmation.",
    },
  },
  {
    id: 'gomoku-12', game: 'gomoku', kind: 'move', title: '技巧与误区：双三与防守顺序',
    intro: `<p>一步同时做出两个<b>活三</b>，叫<b>双三</b>：对手一手只能堵一头，另一头变活四就赢了。本站<b>无禁手</b>，双三、双四、长连都合法，尽管用——这是和正式比赛规则最大的不同。</p>
      <p><b>防守顺序（常见误区是只盯自己进攻）：</b>每手先扫四件事——我能成五吗？对方能成五吗（冲四/活四）？对方有活三吗？对方有双三/四三的苗头吗？活三必须在它变冲四之前处理，等成活四就晚了。</p>
      <p><b>局面：</b>黑棋横向 (5,7)、(6,7)，竖向 (7,5)、(7,6)，交点 (7,7) 空着。轮到黑走，一步做出双三！</p>`,
    hint: '提示：点 (7,7)，横竖同时成活三。',
    setup: (mod) => setupMoves(mod, [
      { x: 5, y: 7 }, { x: 0, y: 0 }, { x: 6, y: 7 }, { x: 0, y: 1 },
      { x: 7, y: 5 }, { x: 1, y: 0 }, { x: 7, y: 6 }, { x: 2, y: 0 },
    ]),
    hintPoints: () => [{ x: 7, y: 7 }],
    validate: (ctx) => {
      const infos = gomokuLineInfo(ctx.result.state, ctx.move.x, ctx.move.y, 'black');
      const liveThrees = infos.filter((d) => d.count === 3 && d.open === 2).length;
      return liveThrees >= 2
        ? { ok: true, msg: '双三做成了！本站无禁手，双三合法——对手堵一头，另一头变活四。' }
        : { ok: false, msg: '这步没做出双三——交点 (7,7) 能让横竖同时成活三。' };
    },
    en: {
      title: 'Tips & Pitfalls: Double Three and Defence Order',
      intro: `<p>Making two <b>live threes</b> with one stone is a <b>double three</b>: the opponent can block only one, and the other becomes a live four. This site has <b>no forbidden moves</b> — double threes, double fours and overlines are all legal, unlike formal tournament rules.</p>
      <p><b>Defence checklist (the classic pitfall is only watching your own attack):</b> Can I make five? Can they make five (four)? Do they have a live three? A double-three or four-three threat? Handle a live three before it becomes a four.</p>
      <p><b>Position:</b> Black has (5,7),(6,7) horizontally and (7,5),(7,6) vertically. Play the crossing point to make a double three.</p>`,
      hint: 'Hint: play (7,7) so both lines become live threes.',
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

  {
    id: 'xiangqi-11', game: 'xiangqi', kind: 'move', title: '本站操作：点选、换选、悔棋',
    intro: `<p><b>怎么走：</b>先点自己的棋子，它的可走点会亮起来，再点目标点完成走子；点错了子，再点另一枚自己的子就换选，点已选中的子本身可以取消选择。点到不合法的目标点不会走子，放心试。</p>
      <p><b>悔棋与指点（仅人机对战）：</b>「悔棋」一次退回双方各一手；「棋天大圣指点」会推荐一步并说明理由。真人对战没有这两项。</p>
      <p><b>认输：</b>点「认输」会先弹确认框，确认后判负并给出复盘。人机难度五档（拉完了→夯），新手建议先打低档，把走法练熟。</p>
      <p>练一下：点红兵 (6,6)，再点它前方 (6,5)，走出“兵七进一”。</p>`,
    hint: '提示：先点红兵，再点亮起的前方点；选错了点另一枚子即可换选。',
    setup: (mod) => mod.createGame({}),
    hintPoints: () => [{ x: 6, y: 5 }],
    validate: (ctx) => {
      const m = ctx.move;
      return m && m.from && m.from[0] === 6 && m.from[1] === 6 && m.to[0] === 6 && m.to[1] === 5
        ? { ok: true, msg: '走对了！点选→点目标就是本站的走法，选错可换选、点自己可取消。' }
        : { ok: false, msg: '这步不是兵七进一——先点红兵 (6,6)，再点 (6,5)。' };
    },
    en: {
      title: 'On This Site: Select, Reselect, Undo',
      intro: `<p><b>How to move:</b> click one of your pieces — its legal targets light up — then click a target. Click another of your pieces to reselect, or click the selected piece again to cancel. Illegal targets simply do nothing.</p>
      <p><b>Undo and hints (vs computer only):</b> "Undo" takes back one move from each side; "AI Hint" recommends a move with a reason. Neither exists against human opponents.</p>
      <p><b>Resigning:</b> "Resign" asks for confirmation, then shows a review. Five difficulty levels are available; beginners should start low.</p>
      <p>Try it: click the red pawn at (6,6), then the point in front of it, (6,5).</p>`,
      hint: 'Hint: click the pawn first, then the lit point in front of it.',
    },
  },
  {
    id: 'xiangqi-12', game: 'xiangqi', kind: 'move', title: '技巧与误区：车与困毙',
    intro: `<p><b>车</b>是全盘最强的子：横竖直走任意格，吃子也不用隔子（和炮正相反）。开局要尽早把车开出来，占肋道、沉底线；车被对方马炮追着跑是最常见的丢先手误区。</p>
      <p><b>两个容易搞错的判负：</b>一是<b>困毙</b>——轮到你走却无棋可走，哪怕没被将军也判负（和国际象棋逼和不同）；二是<b>将帅照面</b>——两将同线中间无子时，先照面的一方违规，所以走子不能让两将直接相对。</p>
      <p><b>局面：</b>残局，红车在 (0,5)，黑卒在同一列 (0,3)，中间无子。点红车，吃掉黑卒！</p>`,
    hint: '提示：先点红车 (0,5)，再点黑卒 (0,3)，车吃子不用炮架。',
    setup: (mod) => {
      const board = new Array(90).fill(null);
      const put = (x, y, t, c) => { board[y * 9 + x] = { t, c }; };
      put(3, 9, 'K', 'red'); put(0, 5, 'R', 'red');
      put(4, 0, 'K', 'black'); put(0, 3, 'P', 'black');
      return { board, turn: 'red', moveCount: 20, winner: null, endReason: '' };
    },
    hintPoints: () => [{ x: 0, y: 3 }],
    validate: (ctx) => {
      const captured = ctx.result.events && ctx.result.events.captured;
      return Array.isArray(captured) && captured.length > 0
        ? { ok: true, msg: '吃掉了！车直走直吃、不用隔子——记住困毙判负、将帅不能照面。' }
        : { ok: false, msg: '这步没吃到——点红车 (0,5)，再点同一列的黑卒 (0,3)。' };
    },
    en: {
      title: 'Tips & Pitfalls: The Chariot and Stalemate',
      intro: `<p>The <b>chariot</b> is the strongest piece: it slides any distance horizontally or vertically and captures without a screen (the exact opposite of the cannon). Bring chariots out early; letting one be chased by horses and cannons is a classic way to lose tempo.</p>
      <p><b>Two losing rules people get wrong:</b> (1) <b>stalemate loses</b> — if you have no legal move you lose, even when not in check (unlike chess); (2) the two generals may never face each other on an open file.</p>
      <p><b>Position:</b> the red chariot at (0,5) shares a file with a black pawn at (0,3). Capture it.</p>`,
      hint: 'Hint: click the chariot at (0,5), then the pawn at (0,3). No screen needed.',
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
  {
    id: 'go-11', game: 'go', kind: 'move', title: '本站操作：落子、停一手、悔棋',
    intro: `<p><b>怎么下：</b>点交叉点落子，没有确认步骤。棋盘开局前选 9/13/19 路，新手建议先下 9 路，一局十几分钟就能下完。</p>
      <p><b>停一手：</b>棋盘旁有「停一手」按钮（只有围棋有）。觉得没棋可下就停一手，双方连续停一手终局数子；停一手不是认输。</p>
      <p><b>悔棋与指点（仅人机对战）：</b>「悔棋」退回双方各一手；「棋天大圣指点」推荐一步并说明理由。真人对战没有这两项；「认输」会先弹确认，确认后判负并复盘。</p>
      <p>练一下：在棋盘中央区域任意落一子。</p>`,
    hint: '提示：点中央区域任意交叉点；正式对局想停一手时点棋盘旁的按钮。',
    setup: (mod) => mod.createGame({ size: 9 }),
    hintPoints: () => [{ x: 4, y: 4 }],
    validate: (ctx) => (ctx.move.x >= 2 && ctx.move.x <= 6 && ctx.move.y >= 2 && ctx.move.y <= 6)
      ? { ok: true, msg: '落子成功！记住：停一手按钮在棋盘旁，人机局可悔棋、可指点。' }
      : { ok: false, msg: '这子太靠边了——本课请落在中央区域，练一下点选手感。' },
    en: {
      title: 'On This Site: Placing, Passing, Undo',
      intro: `<p><b>How to play:</b> click an intersection to place a stone; there is no confirmation step. Choose 9/13/19 lines before the game — beginners should start on 9x9.</p>
      <p><b>Passing:</b> the "Pass" button beside the board exists only for Go. Two consecutive passes end the game for scoring; passing is not resigning.</p>
      <p><b>Undo and hints (vs computer only):</b> "Undo" takes back one move from each side; "AI Hint" recommends a move with a reason. "Resign" asks for confirmation, then shows a review.</p>
      <p>Try it: place a stone anywhere in the central area.</p>`,
      hint: 'Hint: click any central intersection. In real games, use the Pass button to pass.',
    },
  },
  {
    id: 'go-12', game: 'go', kind: 'move', title: '技巧与误区：被打吃先数气',
    intro: `<p>自己的子被<b>打吃</b>（只剩一口气）时有三条路：<b>长气</b>（往外走一手增加气）、<b>提子</b>（吃掉对方的子解围）、<b>弃子</b>（不值钱就送掉）。新手最常见的误区是见打吃就跑——先数气、看价值，再决定。</p>
      <p><b>长气的方向也有讲究：</b>往空旷处长，气越长越多；往边线、往对方厚势里长，越跑越死。逃跑前先看两步：长完之后气是变多了还是变少了？</p>
      <p><b>局面：</b>黑子 (4,4) 被白子三面包围，只剩 (4,5) 一口气。轮到黑走，长一手逃出来！</p>`,
    hint: '提示：点 (4,5)，黑子长气后气数立刻变多。',
    setup: (mod) => setupMoves(mod, [
      { x: 4, y: 4 }, { x: 3, y: 4 }, { x: 0, y: 0 }, { x: 5, y: 4 },
      { x: 0, y: 1 }, { x: 4, y: 3 },
    ], { size: 9 }),
    hintPoints: () => [{ x: 4, y: 5 }],
    validate: (ctx) => goLiberties(ctx.result.state, 4, 4) >= 3
      ? { ok: true, msg: '逃出来了！长一手气从 1 口变 3 口——被打吃先数气，再决定跑、提还是弃。' }
      : { ok: false, msg: '这步没救活黑子——它只剩 (4,5) 一口气，要往那里长。' },
    en: {
      title: 'Tips & Pitfalls: In Atari, Count Liberties First',
      intro: `<p>When your stone is in <b>atari</b> (one liberty left) you have three options: <b>extend</b> to gain liberties, <b>capture</b> the attacker, or <b>sacrifice</b> a stone that is not worth saving. The beginner pitfall is running automatically — count liberties and judge the value first.</p>
      <p><b>Direction matters:</b> extend into open space and liberties grow; extend toward the edge or into enemy thickness and you run to your death. Check two moves ahead.</p>
      <p><b>Position:</b> the black stone at (4,4) is surrounded on three sides with one liberty at (4,5). Extend and escape.</p>`,
      hint: 'Hint: play (4,5) so the group gains liberties at once.',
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

  {
    id: 'tictactoe-7', game: 'tictactoe', kind: 'move', title: '本站操作：点格、悔棋、认输',
    intro: `<p><b>怎么下：</b>轮到你时直接点空格就落子，没有确认步骤。一局最多九手，节奏很快，点之前先扫一遍八条线。</p>
      <p><b>悔棋与指点（仅人机对战）：</b>「悔棋」退回双方各一手；「棋天大圣指点」推荐一步并说明理由。真人对战没有这两项，落子无悔。</p>
      <p><b>认输与难度：</b>「认输」会先弹确认框。井字棋下对了永远不输：低档电脑会犯错，高档（顶级/夯）基本只能守和——能稳定守和，就说明你学会了。</p>
      <p>练一下：空棋盘，点中心或任意一角开局。</p>`,
    hint: '提示：中心和四角是好开局，边中点最吃亏。',
    setup: (mod) => mod.createGame({}),
    hintPoints: () => [{ x: 1, y: 1 }, { x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 2 }, { x: 2, y: 2 }],
    validate: (ctx) => (ctx.move.x === 1 && ctx.move.y === 1) || (ctx.move.x !== 1 && ctx.move.y !== 1)
      ? { ok: true, msg: '好开局！中心或占角都很难输；本站点空格直接落子，人机局可悔棋。' }
      : { ok: false, msg: '边中点开局最吃亏——点中心或任意一角。' },
    en: {
      title: 'On This Site: Clicking, Undo, Resigning',
      intro: `<p><b>How to play:</b> click an empty cell to move; there is no confirmation step. A game lasts at most nine moves, so scan all eight lines before clicking.</p>
      <p><b>Undo and hints (vs computer only):</b> "Undo" takes back one move from each side; "AI Hint" recommends a move with a reason. Neither exists against humans.</p>
      <p><b>Resigning and difficulty:</b> "Resign" asks for confirmation. Played correctly tic-tac-toe is never lost: low levels blunder, the top levels can only be drawn — holding the draw means you have learned it.</p>
      <p>Try it: open in the centre or any corner.</p>`,
      hint: 'Hint: centre and corners are strong openings; edge cells are weakest.',
    },
  },
  {
    id: 'tictactoe-8', game: 'tictactoe', kind: 'move', title: '技巧与误区：先赢后堵',
    intro: `<p>每手棋的检查顺序：<b>① 我能三连吗？能就直接赢。② 对方能三连吗？能就堵。③ 我能做叉子吗？④ 对方能做叉子吗？</b>新手最常见的误区是只顾堵对方，漏掉自己的一步胜。</p>
      <p><b>局面：</b>黑棋第一行两子，只差右上角；白棋第三行也两子，只差右下角。双方都一步胜——轮到黑走，先赢了再说，别去堵白棋！</p>`,
    hint: '提示：点右上角三连获胜，对方没机会走下一步。',
    setup: (mod) => setupMoves(mod, [
      { x: 0, y: 0 }, { x: 0, y: 2 }, { x: 1, y: 0 }, { x: 1, y: 2 },
    ]),
    hintPoints: () => [{ x: 2, y: 0 }],
    validate: (ctx) => ctx.result.events && ctx.result.events.winner === 'black'
      ? { ok: true, msg: '先赢后堵！自己能三连就直接结束，对方的威胁不用管了。' }
      : { ok: false, msg: '这步没赢——自己第一行只差右上角，先三连获胜，别只顾着堵。' },
    en: {
      title: 'Tips & Pitfalls: Win First, Block Second',
      intro: `<p>Check in this order every move: <b>(1) Can I make three? Win now. (2) Can they make three? Block. (3) Can I make a fork? (4) Can they?</b> The classic beginner pitfall is blocking while missing your own winning move.</p>
      <p><b>Position:</b> Black needs the top-right corner to win; White needs the bottom-right. Both threaten to win — it is Black to move, so win first instead of blocking.</p>`,
      hint: 'Hint: take the top-right corner and complete your three.',
    },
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

  {
    id: 'chess-7', game: 'chess', kind: 'move', title: '本站操作：点选、升变、悔棋',
    intro: `<p><b>怎么走：</b>先点自己的棋子，可走格会亮起来，再点目标格；点另一枚自己的子换选，点已选中的子取消。兵走到对方底线时本站会<b>弹升变选择框</b>（后/车/象/马四选一，教程里自动升后）。</p>
      <p><b>悔棋与指点（仅人机对战）：</b>「悔棋」退回双方各一手；「棋天大圣指点」推荐一步并说明理由。真人对战没有这两项。</p>
      <p><b>认输：</b>点「认输」先弹确认，确认后判负并复盘。难度五档（拉完了→夯），新手先打低档。</p>
      <p>练一下：点 e 线白兵（王正前方），再点它前方第二格，走出兵双步 e4。</p>`,
    hint: '提示：先点白王正前方的兵，再点它前方第二格。',
    setup: (mod) => mod.createGame({}),
    hintPoints: () => [{ x: 4, y: 4 }],
    validate: (ctx) => {
      const m = ctx.move;
      return m && m.from && m.from[0] === 4 && m.from[1] === 6 && m.to[0] === 4 && m.to[1] === 4
        ? { ok: true, msg: 'e4！点选→点目标就是本站走法；兵到底线会弹升变框，人机局可悔棋。' }
        : { ok: false, msg: '这步不是 e4——点白王正前方的兵，再点前方第二格。' };
    },
    en: {
      title: 'On This Site: Selecting, Promotion, Undo',
      intro: `<p><b>How to move:</b> click a piece to see its legal squares, then click a target. Click another of your pieces to reselect, or the selected piece to cancel. When a pawn reaches the last rank a <b>promotion picker</b> appears (queen/rook/bishop/knight; tutorials auto-queen).</p>
      <p><b>Undo and hints (vs computer only):</b> "Undo" takes back one move from each side; "AI Hint" recommends a move with a reason. Neither exists against humans.</p>
      <p><b>Resigning:</b> "Resign" asks for confirmation, then shows a review. Five difficulty levels; start low.</p>
      <p>Try it: click the pawn in front of your king, then two squares ahead — the classic e4.</p>`,
      hint: 'Hint: click the e-pawn, then the square two steps in front of it.',
    },
  },
  {
    id: 'chess-8', game: 'chess', kind: 'move', title: '技巧与误区：逼和与判和',
    intro: `<p>优势局最冤的结局是<b>逼和</b>：轮到对方走、对方无棋可走、但王没被将军——判和棋，到手的胜利飞了。收官将军前先确认：对方王还有没有逃格？</p>
      <p><b>本站判和规则：</b>逼和、50 回合无吃子无进兵、三次重复局面、双方子力不足以将死（如单王对单王），都会自动判和。</p>
      <p><b>局面：</b>黑王在角落，白王在旁边封路，白后在下方。点白后走到黑王斜下方一格将军——后有王保护吃不掉，黑王也无路可逃，一步将死（注意别把后送到王嘴边白给）。</p>`,
    hint: '提示：先点白后，再点黑王右下方那格（有白王保护）。',
    setup: (mod) => chessSetup(mod, [
      [0, 0, 'k', 'black'], [2, 1, 'k', 'white'], [1, 3, 'q', 'white'],
    ]),
    hintPoints: () => [{ x: 1, y: 1 }],
    validate: (ctx) => ctx.result.events && ctx.result.events.winner === 'white'
      ? { ok: true, msg: '将死！后贴身将军、王在后面保护——收官先防逼和，再下杀手。' }
      : { ok: false, msg: '这步没将死——白后走到黑王右下方那格，有白王保护、黑王无路可逃。' },
    en: {
      title: 'Tips & Pitfalls: Stalemate and Draw Rules',
      intro: `<p>The most painful way to throw away a won game is <b>stalemate</b>: the opponent has no legal move but is not in check, so the game is drawn. Before the final check, confirm the enemy king has no escape square — or that your check covers them all.</p>
      <p><b>Draws on this site:</b> stalemate, 50 moves without a capture or pawn move, threefold repetition, and insufficient mating material are all declared drawn automatically.</p>
      <p><b>Position:</b> the black king is in the corner, your king seals the exits, and your queen waits below. Move the queen next to the black king, protected by your king, for checkmate.</p>`,
      hint: 'Hint: click the queen, then the square diagonally below-right of the black king.',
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

  {
    id: 'ludo-7', game: 'ludo', kind: 'move', title: '本站操作：掷骰、选飞机、悔棋',
    intro: `<p><b>怎么玩：</b>轮到你时点「🎲 掷骰」按钮，掷出点数后能移动的飞机都会发光，点一架就移动。没有飞机能走时（比如没掷到 6、全在基地），系统会自动跳过这一回合，不用你操作。</p>
      <p><b>悔棋与指点（仅人机对战）：</b>「悔棋」退回双方各一手（飞行棋一手含掷骰+移动）；「棋天大圣指点」会推荐选哪架飞机。真人对战没有这两项。</p>
      <p><b>认输：</b>点「认输」先弹确认。飞行棋运气成分大，一局翻盘很常见，别因为落后就早早认输。</p>
      <p>练一下：你掷出了 2，点轨道上发光的红飞机移动。</p>`,
    hint: '提示：点轨道上那架红飞机，前进 2 格。',
    setup: (mod) => ludoSetup([10, -1, -1, -1], [-1, -1, -1, -1], 2),
    hintPoints: (state) => [ludoPlaneXY('red', state.planes.red[0], 0)],
    validate: (ctx) => ctx.result.events && typeof ctx.result.events.to === 'number'
      ? { ok: true, msg: '移动成功！正式对局先点「掷骰」，再点发光的飞机；无子可走系统自动跳过。' }
      : { ok: false, msg: '这步没移动——点轨道上发光的红飞机。' },
    en: {
      title: 'On This Site: Rolling, Choosing a Plane, Undo',
      intro: `<p><b>How to play:</b> on your turn click the dice button; planes that can move light up, and you click one to move it. If no plane can move (for example no 6 rolled with all planes in base), your turn is skipped automatically.</p>
      <p><b>Undo and hints (vs computer only):</b> "Undo" takes back one turn from each side (roll plus move); "AI Hint" recommends which plane to move. Neither exists against humans.</p>
      <p><b>Resigning:</b> "Resign" asks for confirmation. Ludo is swingy — comebacks are common, so do not resign early just for falling behind.</p>
      <p>Try it: you rolled a 2. Click the red plane on the track.</p>`,
      hint: 'Hint: click the red plane on the track to move it 2 cells.',
    },
  },
  {
    id: 'ludo-8', game: 'ludo', kind: 'move', title: '技巧与误区：选飞机的优先级',
    intro: `<p>掷出点数后选哪架飞机，大致按这个优先级：<b>① 能吃子就吃</b>（尤其吃领先的）<b>② 能进安全格/跳同色格/进飞线 ③ 能起飞新飞机 ④ 推进最靠前的</b>。新手误区是只顾跑最前面的飞机，把吃子和起飞的机会都浪费掉。</p>
      <p><b>还要看身后：</b>你的飞机停在对方前方 1～6 格就是危险位置，能跑先跑；终点附近则要留一架飞机等刚好的小点数，别把所有飞机都堵在跑道尽头。</p>
      <p><b>局面：</b>你掷出了 3。一架红飞机前方第三格停着黄飞机，另一架红飞机在更前面。选对飞机，吃掉黄飞机！</p>`,
    hint: '提示：点黄飞机身后那架红飞机，别动跑在前面的那架。',
    setup: (mod) => ludoSetup([11, 30, -1, -1], [40, -1, -1, -1], 3),
    hintPoints: (state) => [ludoPlaneXY('red', state.planes.red[0], 0)],
    validate: (ctx) => {
      const captured = ctx.result.events && ctx.result.events.captured;
      return Array.isArray(captured) && captured.length > 0
        ? { ok: true, msg: '选对了！能吃子先吃子——选飞机优先级：吃子＞安全/跳/飞＞起飞＞推进。' }
        : { ok: false, msg: '这架飞机选错了——能吃子的那架在黄飞机身后，点它。' };
    },
    en: {
      title: 'Tips & Pitfalls: Which Plane to Move',
      intro: `<p>After rolling, choose a plane roughly in this order: <b>(1) capture if you can</b> (especially the leader), <b>(2) land on a safe cell, colour jump or the fly line, (3) launch a new plane, (4) advance the front plane</b>. The beginner pitfall is always pushing the front plane and wasting captures and launches.</p>
      <p><b>Watch your back:</b> a plane sitting 1-6 cells ahead of an enemy is in danger — run if you can. Near the finish, keep a plane back for the exact small roll instead of jamming the home stretch.</p>
      <p><b>Position:</b> you rolled a 3. One red plane has a yellow plane three cells ahead; another red plane is further along. Pick the capturing plane.</p>`,
      hint: 'Hint: click the red plane behind the yellow one, not the front plane.',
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
  {
    id: 'checkers-7', game: 'checkers', kind: 'move', title: '本站操作：点选、连跳、悔棋',
    intro: `<p><b>怎么走：</b>先点自己的子，它能到的落点会亮起来，再点目标格。连跳不用逐格点——直接点梯子尽头的落点，系统自动连跳过去；想中途停下，就点中间的落点。点另一枚自己的子换选，点已选中的子取消。</p>
      <p><b>悔棋与指点（仅人机对战）：</b>「悔棋」退回双方各一手；「棋天大圣指点」推荐一步并说明理由。真人对战没有这两项。</p>
      <p><b>认输：</b>点「认输」先弹确认。跳棋没有和棋，先把 10 子送进对方营地者胜，落后时更要盯住尾巴找连跳翻盘。</p>
      <p>练一下：点中间的黑子，再点它前方（上方）的空格，走一步。</p>`,
    hint: '提示：先点黑子，再点亮起的前方空格；连跳时直接点最终落点。',
    setup: (mod) => mod.createGame({ pieces: { black: [[0, 4]], white: [[0, -4]] } }),
    hintPoints: () => [{ x: 0, y: 4 }],
    validate: (ctx) => {
      const path = ctx.move.path || [];
      const end = path[path.length - 1] || [];
      return end[0] === 0 && end[1] === 3
        ? { ok: true, msg: '走对了！点选→点落点；连跳直接点终点，系统自动跳过去。' }
        : { ok: false, msg: '这步不对——点黑子，再点它正前方的空格。' };
    },
    en: {
      title: 'On This Site: Selecting, Chain Jumps, Undo',
      intro: `<p><b>How to move:</b> click one of your pieces to light up its landing cells, then click a target. For a chain jump you do not click every step — click the final landing cell and the jumps happen automatically; click an intermediate cell to stop early. Click another piece to reselect, or the selected piece to cancel.</p>
      <p><b>Undo and hints (vs computer only):</b> "Undo" takes back one move from each side; "AI Hint" recommends a move with a reason. Neither exists against humans.</p>
      <p><b>Resigning:</b> "Resign" asks for confirmation. There are no draws: first to get all 10 pieces into the far camp wins.</p>
      <p>Try it: click the black piece, then the empty cell in front of it.</p>`,
      hint: 'Hint: click the piece first, then the lit cell in front. For chain jumps, click the final cell.',
    },
  },
  {
    id: 'checkers-8', game: 'checkers', kind: 'move', title: '技巧与误区：借对方的子',
    intro: `<p>跳跃不分敌我：对方的子同样是跳板。新手误区是只盯着自己搭的桥，漏掉借对方子连跳的机会——对方冲得越靠前，越可能给你垫出一架梯子。</p>
      <p><b>反过来也要小心：</b>你的子排成一条线时，对方可能借你的子一口气跳到你营地门口。推进时保持队形紧凑，别给对方留现成的梯子。</p>
      <p><b>局面：</b>黑子前方隔着一枚白子，落点旁边又有一枚白子。点黑子，再点连跳尽头的空格，借两枚白子连跳两次！</p>`,
    hint: '提示：点黑子，再点右上方连跳尽头的空格，中间不用逐格点。',
    setup: (mod) => mod.createGame({ pieces: { black: [[0, 2]], white: [[0, 1], [1, -1]] } }),
    hintPoints: () => [{ x: 0, y: 2 }],
    validate: (ctx) => {
      const path = ctx.move.path || [];
      const end = path[path.length - 1] || [];
      return ctx.result.events.jumps >= 2 && end[0] === 2 && end[1] === -2
        ? { ok: true, msg: '借子连跳成功！对方的子也是跳板——也别给对方留现成的梯子。' }
        : { ok: false, msg: '还没跳到头——点黑子，直接点连跳尽头的空格。' };
    },
    en: {
      title: 'Tips & Pitfalls: Borrowing Enemy Pieces',
      intro: `<p>Jumps do not care whose piece you hop over: enemy pieces are stepping stones too. The beginner pitfall is only looking for bridges built from your own pieces and missing a chain jump over the opponent — the further they advance, the better the ladder they may hand you.</p>
      <p><b>The reverse also applies:</b> if your pieces line up in a row, the opponent may hop over them straight to your camp. Advance in a compact formation and do not leave a ready-made ladder.</p>
      <p><b>Position:</b> a white piece sits in front of your black piece, with another white piece beside the landing cell. Chain-jump over both.</p>`,
      hint: 'Hint: click the black piece, then the final landing cell at the top right.',
    },
  },

];

export function lessonsFor(game) {
  return TUTORIALS.filter((l) => l.game === game);
}
// ---------- 英文文案与扩充段（合并注入，不改动上方谜题的 setup/validate） ----------
// 每课 en:{title,intro,hint} 完整覆盖标题+正文+提示；extraZh/extraEn 为追加到
// intro 末尾的扩充段（技巧/误区/防守习惯），中英各一份。
const LESSON_EN = {
  'gomoku-1': {
    title: 'Five in a Row',
    intro: `<p>Gomoku is played on a 15x15 board; Black moves first and players alternate. <b>First to connect five stones in a line wins</b> (horizontal, vertical or diagonal).</p>
      <p><b>Key rules:</b> stones go on intersections and cannot be taken back; there are no forbidden moves here, and six in a row also wins. A full board with no five is a draw.</p>
      <p>Black already has four in a column. Play either end to make five.</p>`,
    hint: 'Hint: either end of the four completes the five.',
    extraZh: `<p><b>再想想：</b>四子一线两端都空叫<b>活四</b>，对手堵不住；只有一端能成五叫<b>冲四</b>。实战中看到对方三子一线就要警惕，别等它变四才防。</p>`,
    extraEn: `<p><b>Think further:</b> four with both ends open is a <b>live four</b> (unstoppable); four with one winning end is a <b>closed four</b>. Start worrying when the opponent has three, not four.</p>`,
  },
  'gomoku-2': {
    title: 'Live Three to Four',
    intro: `<p>Three in a row with both ends open is a <b>live three</b> — one stone cannot block it. Extend it to four and the opponent must answer.</p>
      <p><b>Basic idea:</b> live three, closed four, live four is the attacking ladder. Build "live" shapes with both ends open instead of pushing from one side only.</p>
      <p>Black has a live three. Play either end to make four.</p>`,
    hint: 'Hint: either end of the live three works.',
    extraZh: `<p><b>常见误区：</b>把活三走成眠三（一端被自己或对方堵死）就浪费了。延长活三前先看两端：选能同时威胁另一条线的一端，进攻更立体。</p>`,
    extraEn: `<p><b>Pitfall:</b> turning your own live three into a dead three wastes it. Before extending, check both ends and prefer the end that also threatens another line.</p>`,
  },
  'gomoku-3': {
    title: 'Block the Four',
    intro: `<p>Defence matters as much as attack. When the opponent has four in a row, <b>block it immediately</b> or they make five next move.</p>
      <p><b>Key point:</b> a closed four needs one block; a live four (both ends win) cannot be blocked in one move, so prevent it earlier.</p>
      <p>White has four in a column. Block it.</p>`,
    hint: 'Hint: block either end of the white four.',
    extraZh: `<p><b>防守习惯：</b>每手落子前先扫一遍对方的四和活三。只顾自己进攻、漏堵冲四，是新手输棋的头号原因。</p>`,
    extraEn: `<p><b>Habit:</b> before every move, scan for the opponent's fours and live threes. Missing a four while attacking is the number one beginner loss.</p>`,
  },
  'gomoku-4': {
    title: 'Open at the Centre (Tengen)',
    intro: `<p>Opening on the exact centre, the <b>tengen</b>, is the most balanced start: room to develop in every direction.</p>
      <p><b>Basic idea:</b> avoid fighting in corners early; the centre area makes live threes and double threats most easily. The second stone often goes next to the centre.</p>
      <p>Try it: click the centre point.</p>`,
    hint: 'Hint: the centre is the 8th row and 8th column.',
    extraZh: `<p><b>开局思路：</b>前几手把子下在彼此能呼应的位置（相邻或隔一格），别东一子西一子散开。散子形不成威胁，等于白送先手。</p>`,
    extraEn: `<p><b>Opening idea:</b> keep your first stones supporting each other (adjacent or one point apart). Scattered stones create no threats and waste the initiative.</p>`,
  },
  'gomoku-5': {
    title: 'Puzzle: Make Five in One',
    intro: `<p><b>Puzzle:</b> Black to move. Black has four in a row horizontally with both ends open — one move wins.</p>
      <p>Find an end of the four and play it.</p>`,
    hint: 'Hint: either end of the four makes five.',
    extraZh: `<p><b>练眼力：</b>数子时按横、竖、两条斜线四个方向逐个扫。漏看一条线，往往就是输掉一局的原因。</p>`,
    extraEn: `<p><b>Train your eye:</b> scan all four directions — horizontal, vertical, both diagonals. Missing one line is often how games are lost.</p>`,
  },
  'gomoku-6': {
    title: 'Puzzle: Diagonal Five',
    intro: `<p><b>Puzzle:</b> Black to move. Black has four on a diagonal from (5,5) to (8,8), both ends open.</p>
      <p>Diagonals count just like rows and columns, and are the easiest to overlook. Play an end point.</p>`,
    hint: 'Hint: the diagonal ends are (4,4) and (9,9).',
    extraZh: `<p><b>防守提醒：</b>对方斜线三子时就要数它的两端。斜线贴着边角时一端天然被堵死，威胁会小一档。</p>`,
    extraEn: `<p><b>Defence note:</b> count both ends of an enemy diagonal three. Near the edge one end is naturally dead, so the threat is smaller.</p>`,
  },
  'gomoku-7': {
    title: 'Puzzle: Block the Closed Four',
    intro: `<p><b>Puzzle:</b> Black to move. White has four in a column; the top end is already blocked by Black, leaving one winning point.</p>
      <p>A four with only one winning end is a <b>closed four</b> — block that end, but do it now.</p>`,
    hint: 'Hint: the only winning point for White is (7,7).',
    extraZh: `<p><b>进阶：</b>堵冲四时如果堵点同时能做成自己的活三或冲四，就是攻守兼备的好棋，优先选这种点。</p>`,
    extraEn: `<p><b>Next level:</b> if your blocking stone also makes your own live three or four, it defends and attacks at once — prefer such points.</p>`,
  },
  'gomoku-8': {
    title: 'Dead Three to Closed Four',
    intro: `<p>Three in a row with one end blocked is a <b>dead three</b>; both ends open makes a <b>live three</b>. A dead three is weaker, but extending the open end makes a <b>closed four</b> that must be answered.</p>
      <p><b>Terms:</b> live three, dead three, closed four, live four. Always know whether your shape is "live" or "dead".</p>
      <p>Black has (7,7),(8,7),(9,7) with (10,7) blocked by White. Extend the other end.</p>`,
    hint: 'Hint: the open end is (6,7).',
    extraZh: `<p><b>实战用法：</b>眠三变冲四常用来抢先手：对手被迫堵四，你下一手就能在别处做活三。连续冲四还能把对手牵着走。</p>`,
    extraEn: `<p><b>In practice:</b> turning a dead three into a four seizes the initiative: the opponent must block, and you build a live three elsewhere. Repeated fours drag the opponent around.</p>`,
  },
  'gomoku-9': {
    title: 'Jump Three',
    intro: `<p>Three stones with one gap in the line, like ●●○●, form a <b>jump three</b>. Fill the gap and it becomes four at once.</p>
      <p><b>Basic idea:</b> jump threes are ambushes — opponents watch connected stones and miss the gap. Remember your own jump threes, and watch for theirs.</p>
      <p>Black has (6,7),(7,7),(9,7) with (8,7) empty. Fill the gap.</p>`,
    hint: 'Hint: the gap is (8,7).',
    extraZh: `<p><b>同类形状：</b>●○●●、●●●○ 这类带空的四也一样：先数空点在哪。看到三子加一个空在同线，就按四来防。</p>`,
    extraEn: `<p><b>Related shapes:</b> any three-plus-gap on one line should be treated like a four. First find where the gap is.</p>`,
  },
  'gomoku-10': {
    title: 'Puzzle: Four-Three Combination',
    intro: `<p><b>Puzzle:</b> Black to move. Black has three horizontally (right end blocked) and two vertically; the lines cross at (7,7).</p>
      <p>One stone making both a <b>four</b> and a <b>live three</b> is a <b>four-three</b>: the opponent can block only one. It is one of the most common winning combinations (legal here — no forbidden moves).</p>
      <p>Find the point and play it.</p>`,
    hint: 'Hint: (7,7) makes a closed four horizontally and a live three vertically.',
    extraZh: `<p><b>怎么找四三：</b>先找自己已有的三和二，看它们的延长线交点。交点能同时成四、成活三，就是四三点。</p>`,
    extraEn: `<p><b>How to spot it:</b> find your existing three and two, then check where their extensions cross. A crossing that makes four plus live three is the point.</p>`,
  },
  'xiangqi-1': {
    title: 'Meet the Pieces: Horse',
    intro: `<p>Each side has 16 pieces: general, advisors, elephants, horses, chariots, cannons and pawns. Red moves first; the goal is to <b>checkmate the enemy general</b>.</p>
      <p><b>Key rules:</b> pieces sit on intersections; Red is at the bottom, Black at the top. Capture by moving onto the enemy piece. Checkmate wins, and so does leaving the opponent no legal move.</p>
      <p>First, identify a piece: click a red <b>horse</b>.</p>`,
    hint: 'Hint: the red horses are the 2nd and 8th pieces on the bottom rank.',
    extraZh: `<p><b>子力价值（大致）：</b>车最强，其次马炮接近，兵过河后价值大涨。换子前先掂量：用车换马通常是亏的。</p>`,
    extraEn: `<p><b>Rough values:</b> chariot strongest, horse and cannon similar, pawns gain value after crossing the river. Weigh exchanges before trading.</p>`,
  },
  'xiangqi-2': {
    title: 'Horse Moves in an L',
    intro: `<p>The <b>horse</b> moves one point orthogonally then one diagonally outward. If the orthogonal point (the horse's leg) is occupied, that move is blocked — "hobbling the horse".</p>
      <p><b>Basic idea:</b> horses are short-range pieces, strongest near the river and the enemy palace. A common opening develops the horse toward the centre. Always check the leg first.</p>
      <p>Move the red horse from (1,9) to (2,7) or (0,7): click the horse, then the target.</p>`,
    hint: 'Hint: click the red horse, then one of the two lit targets.',
    extraZh: `<p><b>误区：</b>马在边线价值减半，尽量往中路跳。对方蹩你马腿时，别硬等，换条路或先赶走蹩腿的子。</p>`,
    extraEn: `<p><b>Pitfall:</b> a horse on the edge is worth half as much; head for the centre. If hobbled, reroute or chase away the blocking piece.</p>`,
  },
  'xiangqi-3': {
    title: 'Central Cannon Opening',
    intro: `<p>The <b>cannon</b> slides like a chariot but captures only by jumping over exactly one screen piece. The most common opening is the <b>central cannon</b>: cannon to the middle file, aiming at the central pawn.</p>
      <p><b>Basic idea:</b> Black often answers with screen horses or an opposite cannon. Cannons need screens; keep yours mobile.</p>
      <p>Move the red cannon from (1,7) to (4,7).</p>`,
    hint: 'Hint: click the red cannon, then the central point (4,7).',
    extraZh: `<p><b>开局原则：</b>先出大子（车马炮），别连走兵。谁出子快，谁先掌握主动；炮沉底线打将是常见杀招，留意底线防守。</p>`,
    extraEn: `<p><b>Opening principle:</b> develop chariots, horses and cannons before pushing pawns. Watch your back rank — a cannon dropped there is a common mating threat.</p>`,
  },
  'xiangqi-4': {
    title: 'Pawn Captures',
    intro: `<p><b>Pawns</b> move forward only, never backward; after crossing the river they may also move sideways. They capture the same way they move.</p>
      <p><b>Key point:</b> before the river a pawn only goes straight; after crossing, a pawn is worth half a chariot in the endgame.</p>
      <p>The opening moves are done and it is Red to move. Capture the black pawn with your pawn.</p>`,
    hint: 'Hint: click the red pawn at (6,5), then the black pawn in front at (6,4).',
    extraZh: `<p><b>兵的用法：</b>中兵、边兵分工不同：中兵配合当头炮，边兵常用来活马、通车路。过河兵别孤军深入，要有子力接应。</p>`,
    extraEn: `<p><b>Using pawns:</b> the central pawn supports the central cannon; edge pawns free horses and open chariot lines. A crossed pawn needs support — do not send it in alone.</p>`,
  },
  'xiangqi-5': {
    title: 'Puzzle: Cannon Takes Central Pawn, Check',
    intro: `<p><b>Puzzle:</b> Red to move after a central-cannon opening. The red cannon on (4,7) faces the black central pawn on (4,3), with Red's own pawn on (4,6) as the screen.</p>
      <p>Take the pawn: the cannon then checks the black general through the black cannon. Click the cannon, then (4,3).</p>`,
    hint: 'Hint: click the red cannon at (4,7), then the pawn at (4,3).',
    extraZh: `<p><b>炮的要点：</b>炮架决定炮的威力。自己的子、对方的子都能当炮架；没炮架的炮只能平移走动，吃不了子。</p>`,
    extraEn: `<p><b>Cannon key:</b> the screen decides its power, and either side's piece can serve. Without a screen a cannon can only move, not capture.</p>`,
  },
  'xiangqi-6': {
    title: 'Puzzle: Cannon Takes the Edge Horse',
    intro: `<p><b>Puzzle:</b> same opening, Red to move. The black edge horse on (7,0) looks safe, but the red cannon on (7,7) hits it over the red pawn on (7,6).</p>
      <p>Take the free horse: click the cannon at (7,7), then (7,0).</p>`,
    hint: 'Hint: click the red cannon at (7,7), then the horse at (7,0).',
    extraZh: `<p><b>防守提醒：</b>边马、边象最容易被炮隔子打。开局出子时扫一眼对方炮的线路，别把大子停在炮口上。</p>`,
    extraEn: `<p><b>Defence note:</b> edge horses and elephants are easy cannon targets. When developing, check the enemy cannon lines before parking a big piece.</p>`,
  },
  'xiangqi-7': {
    title: 'Puzzle: Hobbled Horse',
    intro: `<p><b>Puzzle:</b> Red played elephant up and cannon across; the cannon on (1,8) now hobbles the red horse on (1,9), blocking (0,7) and (2,7).</p>
      <p>But the other side is open: jump to (3,8), where the elephant vacated the leg point. Click the horse, then (3,8).</p>`,
    hint: 'Hint: click the horse at (1,9), then (3,8).',
    extraZh: `<p><b>走子前检查：</b>自己的子也会蹩马腿、塞象眼。落子前想想：这步会不会堵住自己大子的出路？</p>`,
    extraEn: `<p><b>Before moving:</b> your own pieces can hobble your horse or block your elephant. Ask whether a move closes your own pieces' exits.</p>`,
  },
  'xiangqi-8': {
    title: 'Elephant Moves Two Diagonally',
    intro: `<p>The <b>elephant</b> moves exactly two points diagonally; if the midpoint (the elephant's eye) is occupied, it cannot move.</p>
      <p><b>Key rule:</b> elephants stay on their own side and <b>never cross the river</b>. They are mainly defensive.</p>
      <p>Move the red elephant from (2,9) to (4,7) or (0,7).</p>`,
    hint: 'Hint: click the red elephant at (2,9), then a lit target.',
    extraZh: `<p><b>防守配合：</b>双象连环（两象互相保护）是常见防线；象被炮打时先看象眼，塞象眼是对方常用的破防手段。</p>`,
    extraEn: `<p><b>Defence:</b> linked elephants protecting each other form a solid wall. Attackers often strike by blocking the elephant's eye first.</p>`,
  },
  'xiangqi-9': {
    title: 'Getting Out of Check',
    intro: `<p>When your general is in <b>check</b>, you must answer at once: <b>move</b> the general, <b>block</b> the line, or <b>capture</b> the attacker.</p>
      <p><b>Position:</b> the red pawn marched up and took the central pawn; the black cannon swung to the centre and checks the red general through that pawn. Red to move — find the defence.</p>
      <p>The general cannot sidestep (own advisors) and stepping forward stays in the cannon line. Block or capture instead.</p>`,
    hint: 'Hint: cannon to (4,7), advisor to (4,8), or pawn captures the cannon — all work.',
    extraZh: `<p><b>被将军先别慌：</b>按走开、垫子、吃子三条逐个找。能吃掉将军的子往往最划算，垫子则要防对方再打垫子。</p>`,
    extraEn: `<p><b>Stay calm in check:</b> test move, block, capture in turn. Capturing the attacker is often best; a block may itself be captured next.</p>`,
  },
  'xiangqi-10': {
    title: 'Puzzle: Mate in One',
    intro: `<p><b>Puzzle:</b> endgame, Red to move. Black has general, two elephants and a horse; Red's chariots guard the wings, the cannon on (1,7) aims at the centre, and the pawn on (4,6) is the screen.</p>
      <p><b>The kill:</b> cannon to the centre (4,7) checks through the pawn. The general's side squares are covered by the chariots and the step forward is covered by the cannon — mate.</p>
      <p>Click the cannon at (1,7), then (4,7).</p>`,
    hint: 'Hint: click the red cannon at (1,7), then the centre (4,7).',
    extraZh: `<p><b>杀法套路：</b>炮镇中路、车封两翼是经典组合。残局先封住将的出路，再下将军，比一味将军更有效。</p>`,
    extraEn: `<p><b>Mating pattern:</b> cannon on the central file plus chariots sealing the wings is a classic. Seal the general's exits first, then check.</p>`,
  },
  'go-1': {
    title: 'Stones and Liberties',
    intro: `<p>Go here is 9x9 (13x13 and 19x19 also exist); Black first, stones on intersections. The empty points next to a stone are its <b>liberties</b>; a stone with no liberties is removed.</p>
      <p><b>Key rules:</b> a move that leaves your own stones with no liberties without capturing is suicide and illegal. Two consecutive passes end the game. Go is about territory, not captures.</p>
      <p>Play on the <b>centre point</b> and see its four liberties.</p>`,
    hint: 'Hint: on 9x9 the centre is the 5th row and column.',
    extraZh: `<p><b>气的重要性：</b>边线上的子气少，角上只有两口气。判断一块棋死活，先数气；气多的一方在对杀中占便宜。</p>`,
    extraEn: `<p><b>Why liberties matter:</b> edge stones have fewer, corner stones only two. Judge any fight by counting liberties first.</p>`,
  },
  'go-2': {
    title: 'Capturing Stones',
    intro: `<p>When a stone or group loses its last liberty, it is <b>captured</b> and removed from the board.</p>
      <p><b>Basic idea:</b> count the opponent's liberties before attacking; keep liberties for your own stones too. Captured stones count at scoring time.</p>
      <p>The white stone has one liberty left at (4,5). Fill it and capture.</p>`,
    hint: 'Hint: play the white stone\u2019s last liberty, (4,5).',
    extraZh: `<p><b>误区：</b>见子就吃不一定赚——吃一子花一手，对方可能在别处围更大的空。先看全局价值，再决定吃不吃。</p>`,
    extraEn: `<p><b>Pitfall:</b> capturing is not always profitable; it costs a move while the opponent may enclose more elsewhere. Judge the whole board first.</p>`,
  },
  'go-3': {
    title: 'Forbidden Points (No Suicide)',
    intro: `<p>A move that leaves your own stones with no liberties and captures nothing is <b>suicide</b> and illegal — a <b>forbidden point</b>.</p>
      <p><b>Key point:</b> if the move captures enemy stones and thereby gains liberties, it is legal. There is also the ko rule: after a ko capture, the opponent cannot recapture at once and must play elsewhere first.</p>
      <p>The corner point (0,0) is forbidden here: try it (it will be refused), then play any legal point.</p>`,
    hint: 'Hint: click the corner (0,0) first, then any other empty point.',
    extraZh: `<p><b>劫争预告：</b>劫是双方反复提同一子的局面，规则要求隔一手才能提回。找劫材（别处的威胁）是打劫的关键，情景训练里有专门练习。</p>`,
    extraEn: `<p><b>Ko preview:</b> in a ko, players could recapture the same stone forever, so you must play elsewhere first. Finding ko threats is the key skill; scenario training covers it.</p>`,
  },
  'go-4': {
    title: 'Passing and Scoring',
    intro: `<p>You may <b>pass</b> when there is nothing useful to play. Two consecutive passes end the game and the score is counted.</p>
      <p><b>Key point:</b> scoring follows Chinese rules: Black gives 3.75 stones (komi). If Black's stones plus territory exceed half the board plus 3.75, Black wins. Passing means "the game is finished", not resigning.</p>
      <p>Click the Pass button and see the score.</p>`,
    hint: 'Hint: click Pass; White passes too, then the score appears.',
    extraZh: `<p><b>终局提醒：</b>停一手前确认边界都收干净了——没收的官子就是白送的目数。死子在数子时会被提掉，别把死棋当活棋。</p>`,
    extraEn: `<p><b>Endgame note:</b> before passing, close all borders; unfinished endgame moves give away points. Dead stones are removed at scoring.</p>`,
  },
  'go-5': {
    title: 'Puzzle: Capture Two Stones',
    intro: `<p><b>Puzzle:</b> two white stones at (4,4) and (5,4) have one liberty left at (5,5).</p>
      <p>Fill it and capture both at once.</p>`,
    hint: 'Hint: the pair\u2019s last liberty is (5,5).',
    extraZh: `<p><b>数气方法：</b>连在一起的子共享气。数一组棋的气时，把整组周围的空点数一遍，别重复数同一个空点。</p>`,
    extraEn: `<p><b>Counting liberties:</b> connected stones share liberties. Count the empty points around the whole group once each.</p>`,
  },
  'go-6': {
    title: 'Puzzle: Atari',
    intro: `<p><b>Puzzle:</b> the white stone at (4,4) has two liberties, (4,3) and (4,5). Fill one and it has a single liberty left — that is <b>atari</b>, threatening capture next move.</p>
      <p>Play (4,3) or (4,5).</p>`,
    hint: 'Hint: either (4,3) or (4,5) is atari.',
    extraZh: `<p><b>打吃方向：</b>从哪边打吃有讲究：把对方往边线、往自己的厚势方向赶。打吃前先想对方逃跑后会往哪走。</p>`,
    extraEn: `<p><b>Atari direction:</b> drive the opponent toward the edge or your thickness. Before atari, picture where they will run.</p>`,
  },
  'go-7': {
    title: 'Puzzle: Making an Eye',
    intro: `<p><b>Puzzle:</b> black stones at (3,4), (4,3) and (5,4) surround a gap at (4,4). Play (4,5) to close the fourth side.</p>
      <p>An empty point fully surrounded like this is an <b>eye</b> — the opponent cannot play inside. Two eyes make a group unconditionally alive.</p>`,
    hint: 'Hint: play (4,5) to surround (4,4).',
    extraZh: `<p><b>假眼提醒：</b>眼位四周的子如果本身气紧、能被提掉，那是假眼。做眼时先确认围眼的子都安全。</p>`,
    extraEn: `<p><b>False eyes:</b> if the stones around an eye can themselves be captured, the eye is false. Make sure the surrounding stones are safe.</p>`,
  },
  'go-8': {
    title: 'Enclosing Territory',
    intro: `<p>Go is about who encloses more. Connect your stones into a wall around empty points and that space is your <b>territory</b>.</p>
      <p><b>Basic idea:</b> close the last gap to claim the area; with a wide gap, approach step by step. Do not leave your own wall short of liberties.</p>
      <p>Black has walled off an area with one gap left at (3,4). Close it.</p>`,
    hint: 'Hint: play (3,4) to close the gap.',
    extraZh: `<p><b>围空效率：</b>角部围空最省子，其次是边，中央最费。开局先占角、再守边、后向中央发展，就是这个道理。</p>`,
    extraEn: `<p><b>Efficiency:</b> corners enclose territory cheapest, then sides, then the centre. That is why openings take corners first.</p>`,
  },
  'go-9': {
    title: 'Connecting Stones',
    intro: `<p>Two separated groups each have few liberties and can be captured one by one. <b>Connect</b> them into one group with shared liberties and they are far harder to kill.</p>
      <p><b>Terms:</b> connecting joins your groups; cutting separates the opponent's. The connecting point is often also the cutting point — whoever plays there first takes the initiative.</p>
      <p>Black stones at (3,4) and (5,4) have a gap at (4,4). Connect them.</p>`,
    hint: 'Hint: play the middle point (4,4).',
    extraZh: `<p><b>棋形要点：</b>连接也有好坏：直连最坚固，虎口连接效率高。别为了连接把棋走成愚形（气少又没眼位）。</p>`,
    extraEn: `<p><b>Shape matters:</b> solid connections are strongest; efficient shapes save moves. Avoid clumsy shapes with few liberties and no eye potential.</p>`,
  },
  'go-10': {
    title: 'Puzzle: Two Eyes to Live',
    intro: `<p><b>Puzzle:</b> this black group already has one eye at (4,4); the second eye at (6,4) needs one more stone at (6,5).</p>
      <p><b>Life and death:</b> one eye is not enough — the opponent fills it and kills. <b>Two eyes live forever</b>, because both cannot be filled at once. Play (6,5).</p>`,
    hint: 'Hint: play (6,5) to complete the second eye.',
    extraZh: `<p><b>死活习惯：</b>大块棋先确认眼位再去围空。没活透的棋被对方点中要害，整块都会死，损失惨重。</p>`,
    extraEn: `<p><b>Habit:</b> secure eye shape for big groups before expanding. An unsettled group can die outright from one vital point.</p>`,
  },
  'tictactoe-1': {
    title: 'Three in a Row Wins',
    intro: `<p>Tic-tac-toe is played on a 3x3 grid: you are Black (X) and move first, White is O. <b>First to get three marks in a line wins</b> — row, column or diagonal. A full board with no line is a draw.</p>
      <p><b>Key point:</b> there are eight winning lines. Each move, check your own three first, then the opponent's.</p>
      <p>Black has two in the top row. Complete the three.</p>`,
    hint: 'Hint: the top row needs the rightmost cell.',
    extraZh: `<p><b>先手优势：</b>先手下对了至少不输。占中心或占角开局，对方一步走错你就有机会赢。</p>`,
    extraEn: `<p><b>First-move edge:</b> played correctly, the first player never loses. Open centre or corner and wait for a mistake.</p>`,
  },
  'tictactoe-2': {
    title: 'Block the Opponent',
    intro: `<p>When the opponent has two in a line with one cell to go, <b>block that cell immediately</b> or they win next move.</p>
      <p><b>Basic idea:</b> scan all eight lines every move — win if you can, block if you must, otherwise attack.</p>
      <p>White has two in the top row. Block it.</p>`,
    hint: 'Hint: block the rightmost cell of the top row.',
    extraZh: `<p><b>误区：</b>堵的时候顺手看看堵点能不能同时做成自己的两子一线。攻守兼备的堵法能把先手抢回来。</p>`,
    extraEn: `<p><b>Tip:</b> check whether your blocking move also creates your own two-in-a-line; a double-purpose block seizes the initiative.</p>`,
  },
  'tictactoe-3': {
    title: 'Take the Centre',
    intro: `<p>The nine cells are not equal: the <b>centre is strongest</b>, lying on four winning lines; corners lie on three; edge cells only two.</p>
      <p><b>Basic idea:</b> open centre or corner. If they take the centre, take a corner; if they take a corner, take the centre. Opening on an edge is weakest.</p>
      <p>Try it: click the centre cell.</p>`,
    hint: 'Hint: the centre is row 2, column 2.',
    extraZh: `<p><b>对局思路：</b>中心+对角是最常见的叉子骨架。占了中心后，盯着两个对角找机会。</p>`,
    extraEn: `<p><b>Plan:</b> centre plus opposite corners is the usual fork skeleton. After taking the centre, watch both diagonals.</p>`,
  },
  'tictactoe-4': {
    title: 'Make a Fork (Double Threat)',
    intro: `<p>One move creating <b>two</b> separate "one cell from three" threats is a <b>fork</b>: the opponent blocks one, you complete the other. It is the main way to win.</p>
      <p><b>Position:</b> Black holds opposite corners; White has centre and top-right. Playing bottom-left threatens both the left column and bottom row.</p>
      <p>Click the bottom-left corner.</p>`,
    hint: 'Hint: bottom-left makes two lines of two at once.',
    extraZh: `<p><b>找叉子的方法：</b>找一个空格，落子后能同时形成两条两子一线。先数每条线还差几子，再找交点。</p>`,
    extraEn: `<p><b>Finding forks:</b> look for an empty cell that completes two lines of two at once — check line by line, then find the crossing.</p>`,
  },
  'tictactoe-5': {
    title: 'Defend Against a Fork',
    intro: `<p>If the opponent holds two <b>opposite corners</b> and you hold the centre, beware: their next corner makes a fork.</p>
      <p><b>The defence:</b> do not take a corner; play an <b>edge cell</b>. It pairs with your centre to threaten three, forcing them to block instead of forking.</p>
      <p><b>Position:</b> Black has centre and top-right; White has opposite corners. Play an edge cell.</p>`,
    hint: 'Hint: any of the four edge cells works; avoid corners.',
    extraZh: `<p><b>记住口诀：</b>对方双对角、我占中心——走边不走角。这是井字棋最重要的一条防守规则。</p>`,
    extraEn: `<p><b>Remember:</b> opponent on opposite corners, you in the centre — play an edge, not a corner. It is the key defensive rule.</p>`,
  },
  'tictactoe-6': {
    title: 'Puzzle: Win in One',
    intro: `<p><b>Puzzle:</b> Black to move. Black's top-left corner and centre form a diagonal needing only the bottom-right corner.</p>
      <p><b>Reminder:</b> diagonals are winning lines too, and the most commonly missed. Play bottom-right and win.</p>`,
    hint: 'Hint: the diagonal runs top-left, centre, bottom-right.',
    extraZh: `<p><b>扫线顺序：</b>横三条、竖三条、斜两条，固定顺序扫就不会漏。养成习惯后，井字棋基本不会输。</p>`,
    extraEn: `<p><b>Scan order:</b> three rows, three columns, two diagonals — a fixed order means nothing is missed, and you will rarely lose.</p>`,
  },
  'chess-1': {
    title: 'Pawn Moves and Promotion',
    intro: `<p>White moves first; you play White. The <b>pawn</b> moves one square straight forward (White upward, Black downward), never backward; its first move may go two squares; it captures one square diagonally forward, and cannot move if blocked head-on.</p>
      <p><b>Promotion:</b> a pawn reaching the far rank must promote to queen, rook, bishop or knight. Usually the <b>queen</b> is best; tutorials auto-queen.</p>
      <p>The white pawn is one step from the last rank. Click it, then the square ahead, to promote.</p>`,
    hint: 'Hint: click the e-file pawn, then the square in front of it.',
    extraZh: `<p><b>兵结构：</b>兵不能后退，走出去就回不来。开局推兵要想好：会不会留下弱格、堵住自己象的斜线？</p>`,
    extraEn: `<p><b>Pawn structure:</b> pawns never move backward. Before pushing, check for weak squares and blocked bishops.</p>`,
  },
  'chess-2': {
    title: 'Knight Moves in an L',
    intro: `<p>The <b>knight</b> moves in an L: two squares one way and one to the side, eight possible landings. It is the only piece that <b>jumps over</b> others.</p>
      <p><b>Basic idea:</b> a knight is strongest in the centre (all eight landings) and weakest in a corner (only two). Develop knights early.</p>
      <p>The white knight is surrounded by its own pawns but can still jump. Capture the black pawn up and to the right.</p>`,
    hint: 'Hint: click the central knight, then the black pawn at its L-landing.',
    extraZh: `<p><b>马的落点：</b>马停在对方兵打不到的格子（马前哨）最难受。找这种格子驻马，是中局常见计划。</p>`,
    extraEn: `<p><b>Outposts:</b> a knight parked where no enemy pawn can chase it is a lasting annoyance — look for such squares.</p>`,
  },
  'chess-3': {
    title: 'Rook, Bishop and Queen',
    intro: `<p>The three long-range pieces: the <b>rook</b> slides horizontally and vertically, the <b>bishop</b> diagonally (staying on one colour), and the <b>queen</b> does both — the strongest piece. None can jump over pieces.</p>
      <p><b>Basic idea:</b> do not bring the queen out too early; it gets chased and loses tempo. Rooks belong on open files, bishops on long diagonals.</p>
      <p>The white queen can capture along the diagonal. Click the queen, then the black pawn.</p>`,
    hint: 'Hint: click the queen, then the pawn up and to the right.',
    extraZh: `<p><b>子力价值（大致）：</b>兵1、马3、象3、车5、后9。换子前先算账：用车换马通常是亏的。</p>`,
    extraEn: `<p><b>Rough values:</b> pawn 1, knight 3, bishop 3, rook 5, queen 9. Count before exchanging.</p>`,
  },
  'chess-4': {
    title: 'Check and Checkmate in One',
    intro: `<p>Attacking the king is <b>check</b>; the defender must move the king, block the line, or capture the attacker. If none works, it is <b>checkmate</b> and the game ends.</p>
      <p><b>Position:</b> the black king is boxed in by its own pawns on the back rank. The white rook checks along that rank and the king cannot escape.</p>
      <p>Click the rook, then the far-left square of the back rank.</p>`,
    hint: 'Hint: click the rook on the left edge, then straight up to the back rank.',
    extraZh: `<p><b>底线弱点：</b>王前三兵不动时最怕底线杀。推一格王前兵给王留个逃生口，是常见预防手段。</p>`,
    extraEn: `<p><b>Back-rank weakness:</b> an unmoved pawn shield invites back-rank mate. Push one pawn to give the king an escape square.</p>`,
  },
  'chess-5': {
    title: 'Castling',
    intro: `<p><b>Castling</b> is the only move that moves two pieces: the king steps two squares toward a rook and the rook hops to the other side. It tucks the king away and activates the rook.</p>
      <p><b>Conditions:</b> king and rook unmoved; squares between empty; king not in check; squares the king crosses or lands on not under attack.</p>
      <p>Click the white king, then two squares to its right, to castle short.</p>`,
    hint: 'Hint: click the king, then the square two to its right.',
    extraZh: `<p><b>开局目标：</b>出马、出象、易位、车连通。做到这四件事，开局就算成功了。</p>`,
    extraEn: `<p><b>Opening goals:</b> knights out, bishops out, castle, connect the rooks. Achieve those four and the opening is a success.</p>`,
  },
  'chess-6': {
    title: 'En Passant',
    intro: `<p>A pawn may advance two squares on its first move, but there is a catch: <b>en passant</b>. If it lands beside an enemy pawn, that pawn may capture it as if it had moved only one square, landing on the square behind it.</p>
      <p><b>Key point:</b> en passant is only possible on the very next move. The landing square is empty; the captured pawn sits below it.</p>
      <p><b>Position:</b> the black pawn just double-stepped beside your pawn. Click your pawn, then the empty square behind the black pawn.</p>`,
    hint: 'Hint: click the central white pawn, then the empty square up-left behind the black pawn.',
    extraZh: `<p><b>实战提醒：</b>双步推兵前先看旁边有没有对方兵。吃过路兵过期作废，想吃就必须马上吃。</p>`,
    extraEn: `<p><b>Practical note:</b> before a double pawn push, check for an enemy pawn beside the landing square. En passant expires after one move.</p>`,
  },
  'ludo-1': {
    title: 'Roll a Six to Launch',
    intro: `<p>Ludo here is two-player: you are Red, the opponent Yellow, four planes each. Roll the die and move planes around the track; <b>first to bring all four home wins</b>.</p>
      <p><b>Key rules:</b> a plane in base needs a <b>six</b> to launch onto the track, and rolling six grants an extra roll. With no six and no plane out, your turn is skipped.</p>
      <p>You rolled a six. Click any red plane to launch it.</p>`,
    hint: 'Hint: click any red plane in the base.',
    extraZh: `<p><b>开局思路：</b>掷到 6 优先起飞新飞机还是推进已出门的？场上有追兵时先跑，没威胁时多起飞，后面选择更多。</p>`,
    extraEn: `<p><b>Opening choice:</b> with a six, launch a new plane or advance one already out? Run if chased; otherwise launching gives more options later.</p>`,
  },
  'ludo-2': {
    title: 'Capture Sends Them Home',
    intro: `<p>Landing on an enemy plane <b>sends it back to base</b>, where it needs another six to relaunch. Captures are the core comeback mechanic.</p>
      <p><b>Basic idea:</b> an enemy 1-6 cells ahead can be caught with the right roll; your plane 1-6 cells ahead of an enemy is in danger — run or hide on a safe cell.</p>
      <p><b>Position:</b> you rolled a 3 and a yellow plane sits exactly three cells ahead. Click your plane and capture it.</p>`,
    hint: 'Hint: click the red plane on the track; three cells lands on the yellow plane.',
    extraZh: `<p><b>数格习惯：</b>每次掷骰前先数前后 6 格内的飞机。能吃、被吃、安全格，一眼看清再选飞机。</p>`,
    extraEn: `<p><b>Counting habit:</b> before choosing, scan six cells ahead and behind: captures, danger and safe cells should all be clear.</p>`,
  },
  'ludo-3': {
    title: 'Safe Cells',
    intro: `<p>Some track cells are <b>safe cells</b> (star cells and both launch points): a plane there <b>cannot be captured</b>; an enemy landing there just shares the cell.</p>
      <p><b>Basic idea:</b> with a chaser behind, park on a safe cell; with no danger, do not camp there — racing still matters.</p>
      <p><b>Position:</b> you rolled a 3; three cells ahead is a safe cell holding a yellow plane. Move in — you cannot capture it, but you are safe too.</p>`,
    hint: 'Hint: click the red plane to move three cells into the safe cell.',
    extraZh: `<p><b>安全格位置：</b>双方起飞点和每隔 13 格的星格都是安全格。记住它们，选飞机时优先考虑落点安不安全。</p>`,
    extraEn: `<p><b>Where they are:</b> both launch points and the star cells every 13 cells are safe. Remember them when choosing a plane.</p>`,
  },
  'ludo-4': {
    title: 'Colour-Cell Jump',
    intro: `<p>Track cells are coloured: landing on <b>your own colour</b> makes your plane <b>jump 4 more cells</b> along the track. Free progress — do not waste it.</p>
      <p><b>Site rules:</b> the jump triggers at relative progress 4, 8, 12 ... 48, only once, no chaining; the final landing cell can still capture. Launching onto the start does not trigger it.</p>
      <p><b>Position:</b> you rolled a 3 and land exactly on your colour. Click the plane and watch it jump.</p>`,
    hint: 'Hint: click the red plane; three cells lands on its colour, then it jumps four.',
    extraZh: `<p><b>算落点：</b>选飞机时把跳跃算进去：落同色格等于多走 4 格，有时正好跳进安全格或吃到对方。</p>`,
    extraEn: `<p><b>Count the jump:</b> landing on your colour is worth four extra cells and can reach a safe cell or a capture.</p>`,
  },
  'ludo-5': {
    title: 'The Fly Line',
    intro: `<p>There is also a <b>fly line</b>: landing exactly on its entrance flies your plane across the centre to the exit on the far side, skipping a long stretch.</p>
      <p><b>Site rules:</b> it triggers at relative progress exactly 18 and flies to progress 30, once only; the landing cell can capture. It is the most valuable single step on the board.</p>
      <p><b>Position:</b> you rolled a 3 and land on the fly-line entrance. Click the plane.</p>`,
    hint: 'Hint: click the red plane; three cells reaches the fly-line entrance.',
    extraZh: `<p><b>为飞线调整：</b>飞机在飞线入口前 6 格内时，选飞机优先算能不能正好落进去。一次飞跃顶好几回合的路程。</p>`,
    extraEn: `<p><b>Play for it:</b> with a plane within six cells of the entrance, first check whether the roll lands exactly on it.</p>`,
  },
  'ludo-6': {
    title: 'Entering the Home Stretch',
    intro: `<p>After a full lap, a plane turns into its own <b>home stretch</b>: only your planes go there, so it is completely safe. The finish is at the end.</p>
      <p><b>Key rule:</b> reaching the finish needs the <b>exact roll</b>; a plane that would overshoot cannot be chosen. All four planes must finish to win.</p>
      <p><b>Position:</b> you rolled a 2 and land in the home stretch. Click the plane.</p>`,
    hint: 'Hint: click the plane at the stretch entrance to move two cells in.',
    extraZh: `<p><b>终局管理：</b>跑道里多架飞机排队时，优先送最靠前的到终点，免得点数浪费在动不了的飞机上。</p>`,
    extraEn: `<p><b>Endgame management:</b> with several planes in the stretch, finish the front one first so rolls are not wasted.</p>`,
  },
  'checkers-1': {
    title: 'Single Step',
    intro: `<p>Chinese checkers is played on a star board: you are Black with the bottom camp, White has the top camp, ten pieces each. <b>First to get all ten into the opposite camp wins</b> — no captures, pure racing.</p>
      <p><b>Key rules:</b> move one piece per turn. The basic move is a <b>single step</b> to an adjacent empty cell in any of six directions.</p>
      <p><b>Position:</b> click the front black piece, then the empty cell above it, to step out of camp.</p>`,
    hint: 'Hint: click the front piece in camp, then the cell above it.',
    extraZh: `<p><b>方向选择：</b>单步尽量往对方营地方向走，横移和后退只在搭桥、让路时用。无意义的横移等于送对手一手。</p>`,
    extraEn: `<p><b>Direction:</b> step toward the far camp; sideways or backward steps are only for building bridges or clearing paths.</p>`,
  },
  'checkers-2': {
    title: 'Jumping Over a Piece',
    intro: `<p>The "jump" in checkers: if an adjacent cell holds a piece (<b>either colour</b>) and the cell directly behind it is empty, you may <b>hop over it</b>, moving two cells. The jumped piece stays put.</p>
      <p><b>Basic idea:</b> jumping is twice as fast as stepping, so every piece on the board is a potential stepping stone — including the opponent's.</p>
      <p><b>Position:</b> a white piece sits in front of your black piece with the centre empty behind it. Hop over.</p>`,
    hint: 'Hint: click the black piece, then the centre cell beyond the white piece.',
    extraZh: `<p><b>跳跃条件：</b>被跳的子必须紧贴、落点必须为空，中间不能隔空。走子前先看自己每枚子旁边有没有现成的跳板。</p>`,
    extraEn: `<p><b>Conditions:</b> the jumped piece must be adjacent and the landing cell empty. Before moving, scan your pieces for ready-made hops.</p>`,
  },
  'checkers-3': {
    title: 'Chain Jumps',
    intro: `<p>After a jump, if another piece sits beside the landing cell with space behind it, you may <b>jump again</b> — any number of times in one turn, changing direction, and you may stop early.</p>
      <p><b>Basic idea:</b> chain jumps are the fastest travel in the game, crossing most of the board in one move. Look for ladders of pieces spaced one cell apart.</p>
      <p><b>Position:</b> a ladder is set up ahead. Click the bottom black piece, then the far landing cell, to chain-jump four times.</p>`,
    hint: 'Hint: click the bottom piece, then the top landing cell; no need to click each step.',
    extraZh: `<p><b>连跳规划：</b>跳之前先在脑子里走完整条路线，确认每一级落点都是空的。路线中途有更优停点时，可以主动停下。</p>`,
    extraEn: `<p><b>Planning:</b> trace the whole route first and confirm every landing is empty. You may stop early if an intermediate cell is better.</p>`,
  },
  'checkers-4': {
    title: 'Building a Bridge',
    intro: `<p>Ladders are built by <b>bridging</b>: move a piece to the cell one step in front of a teammate, and next turn that teammate hops over it. The bridging piece barely advances but speeds its teammate up.</p>
      <p><b>Basic idea:</b> in the opening, keep pieces supporting each other instead of rushing everything forward, so the team streams out by jumps.</p>
      <p><b>Position:</b> the left black piece needs a stepping stone. Move the right piece in front of it.</p>`,
    hint: 'Hint: click the right black piece, then the cell above its teammate.',
    extraZh: `<p><b>搭桥时机：</b>桥搭好后下一手就用，别让对方先借你的桥。搭桥子本身也要有后续路线，别把自己堵死。</p>`,
    extraEn: `<p><b>Timing:</b> use the bridge next move before the opponent borrows it, and keep an onward route for the bridging piece itself.</p>`,
  },
  'checkers-5': {
    title: 'Entering the Camp',
    intro: `<p>The goal is the ten cells of the opposite camp: <b>all ten pieces must enter</b>. Once inside, a piece <b>cannot leave</b> the camp (it may shuffle within), so choose landing cells carefully and do not block the entrance.</p>
      <p><b>Basic idea:</b> fill the deep cells and corners first, leaving entrance cells for later arrivals. The last piece is usually the hardest to get in.</p>
      <p><b>Position:</b> nine pieces are in and one cell is empty, with the last piece outside. Bring it in and win.</p>`,
    hint: 'Hint: click the piece outside camp, then the empty cell inside.',
    extraZh: `<p><b>进营顺序：</b>先深后浅、先边角后入口。入口被自己堵住时，后面的子只能在门外干等，竞速就输在这里。</p>`,
    extraEn: `<p><b>Filling order:</b> deep cells and corners first, entrance last. Blocking your own entrance is where races are lost.</p>`,
  },
  'checkers-6': {
    title: 'Do Not Leave a Tail',
    intro: `<p>The most common way to lose is the <b>tail</b>: most pieces are nearly home while the last one crawls out of your own camp step by step, watching the opponent finish first.</p>
      <p><b>Basic idea:</b> always watch your rearmost piece and bring it out first. A compact team bridging for each other beats one or two lone sprinters. Judge the position by your slowest piece, not the fastest.</p>
      <p><b>Position:</b> one black piece is still deep in camp. Click it and jump it out over its teammate.</p>`,
    hint: 'Hint: click the piece in the camp tip, then the empty cell beyond its teammate.',
    extraZh: `<p><b>开局纪律：</b>前几手优先把营地深处的子带出来。尾巴越早出发，后面越不用回头救它。</p>`,
    extraEn: `<p><b>Opening discipline:</b> bring the deep camp pieces out in the first moves; the earlier the tail starts, the less rescuing it needs.</p>`,
  },
};

for (const lesson of TUTORIALS) {
  const data = LESSON_EN[lesson.id];
  if (!data) continue; // 新增课已内联 en
  if (data.extraZh) lesson.intro += data.extraZh;
  lesson.en = {
    title: data.title,
    intro: data.intro + (data.extraEn || ''),
    hint: data.hint,
  };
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
      box.innerHTML = isEn()
        ? `<b>Score</b>: Black ${s.blackScore}, White ${s.whiteScore}, ` +
          `difference ${Math.abs(s.diff)} — <b>${s.winner === 'black' ? 'Black wins' : s.winner === 'white' ? 'White wins' : 'Draw'}</b>`
        : `<b>数子结果</b>：黑 ${s.blackScore} 子，白 ${s.whiteScore} 子，` +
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
    if (next) next.textContent = idx >= 0 && idx < list.length - 1 ? T('下一课 →', 'Next lesson →') : T('完成，返回列表', 'Done, back to list');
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
        r = { ok: false, msg: T('再找找。', 'Keep looking.') };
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
      feedback(T('本课要点“停一手”按钮，不是落子。', 'This lesson uses the Pass button, not a stone.'), false);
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
      if (!move) { feedback(T('点一架可以移动的红飞机。', 'Click a red plane that can move.'), false); return; }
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
        feedback(T('先点一枚自己的棋子。', 'Click one of your own pieces first.'), false);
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
      catch (e) { return { ok: false, msg: T('这步不太对，再想想。', 'Not quite — try again.') }; }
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
      r = { ok: false, msg: T('再试一次。', 'Try again.') };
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
    const txt = lessonText(lesson);
    const wrap = el(`<div class="tut-lesson">
      <h3>${txt.title}</h3>
      <div class="tut-intro">${txt.intro}</div>
      <div class="tut-board-wrap"><canvas class="tut-canvas"></canvas></div>
      ${lesson.kind === 'pass' ? `<button class="btn primary tut-pass-btn">${T('停一手（Pass）', 'Pass')}</button>` : ''}
      <p class="tut-hint">${txt.hint}</p>
      <div class="tut-feedback"></div>
      <div class="tut-score" hidden></div>
      <div class="tut-actions">
        <button class="btn tut-restart">${T('重新开始', 'Restart')}</button>
        <button class="btn primary tut-next" hidden>${T('下一课 →', 'Next lesson →')}</button>
      </div>
    </div>`);
    container.appendChild(wrap);

    try {
      mod = await loadShared(game);
    } catch (e) {
      wrap.querySelector('.tut-intro').innerHTML =
        `<p class="tut-error">${T(`棋类逻辑模块尚未就绪（./shared/${game}.js 加载失败），教程暂时无法运行。`, `Game logic module failed to load (./shared/${game}.js); the tutorial cannot run yet.`)}</p>`;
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
