// tutorial.js —— 新手教程：每棋 7 个互动小节（4 个基础 + 3 个局面谜题）
// 规则讲解（走法 / 吃子与胜负 / 基本技巧，步骤化）+ 在小棋盘上点一点试一试；进度存 localStorage。
// 着法序列均按 shared/* 的 API（createGame / legalMoves / applyMove）编写，
// 教程开始时用 legalMoves 校验每一步，不合法会直接抛错（便于自测发现问题）。
// 谜题的解法已在 Node 下对 shared/* 逐手验证过（见仓库外验证脚本思路：
// setup 每一步合法、解法合法且达成预期事件——将军/吃子/成五/提子/叫吃/做眼）。

import { createBoard, normalizeBoard } from './boards.js';
import { sound } from './sound.js';

export const GAME_NAMES = { gomoku: '五子棋', xiangqi: '象棋', go: '围棋' };

const PROGRESS_KEY = 'obg_tutorial_done';

// ---------- shared 模块加载（与 app.js 共用同一份） ----------
const sharedCache = {};
export async function loadShared(game) {
  if (sharedCache[game]) return sharedCache[game];
  let mod;
  if (game === 'gomoku') mod = await import('./shared/gomoku.js');
  else if (game === 'xiangqi') mod = await import('./shared/xiangqi.js');
  else if (game === 'go') mod = await import('./shared/go.js');
  else throw new Error('未知棋种：' + game);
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

// ---------- 课程数据 ----------
// kind: 'move'（走一步并判定）/ 'identify'（点一点认棋子，不走子）/ 'pass'（停一手）
// validate(ctx) 返回 { ok, msg }；ctx = { move, stateBefore, result, legal, bag }
// 每个棋种 7 课：前 4 课讲规则与基本技巧，后 3 课是局面谜题（一步解）。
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

  // 象棋：点选棋子 → 再点目标点，合成一个着法
  function xiangqiMoveFromClick(x, y) {
    const p = state.board[y * 9 + x];
    const myColor = 'red'; // 教程里始终执红
    if (selected) {
      if (selected.x === x && selected.y === y) return { action: 'deselect' };
      if (p && p.c === myColor) return { action: 'select', point: { x, y } };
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
    if (lesson.game === 'xiangqi') {
      const act = xiangqiMoveFromClick(x, y);
      if (act.action === 'select') {
        selected = act.point;
        sound.play('select');
        const legal = mod.legalMoves(state).filter(
          (m) => m.from[0] === selected.x && m.from[1] === selected.y);
        board.setMeta({ selected, hints: legal.map((m) => ({ x: m.to[0], y: m.to[1] })) });
        return;
      }
      if (act.action === 'deselect') {
        selected = null;
        syncBoard();
        return;
      }
      if (act.action === 'none') {
        feedback('先点一枚自己的红子。', false);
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
