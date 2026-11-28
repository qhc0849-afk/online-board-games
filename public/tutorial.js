// tutorial.js —— 新手教程：每棋 3~4 个互动小节
// 规则讲解 + 在小棋盘上点一点试一试；进度存 localStorage。
// 着法序列均按 shared/* 的 API（createGame / legalMoves / applyMove）编写，
// 教程开始时用 legalMoves 校验每一步，不合法会直接抛错（便于自测发现问题）。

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

// ---------- 课程数据 ----------
// kind: 'move'（走一步并判定）/ 'identify'（点一点认棋子，不走子）/ 'pass'（停一手）
// validate(ctx) 返回 { ok, msg }；ctx = { move, stateBefore, result, legal, bag }
export const TUTORIALS = [
  // ================= 五子棋 =================
  {
    id: 'gomoku-1', game: 'gomoku', kind: 'move', title: '五子连珠',
    intro: `<p>五子棋 15×15 棋盘，黑先白后轮流落子。<b>先连成五子一线者胜</b>（横、竖、斜都可以）。</p>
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
      <p>试一试：点一下棋盘正中心。 </p>`,
    hint: '提示：棋盘正中心就是第 8 行第 8 列的交叉点。',
    setup: (mod) => mod.createGame({}),
    hintPoints: () => [{ x: 7, y: 7 }],
    validate: (ctx) => (ctx.move.x === 7 && ctx.move.y === 7)
      ? { ok: true, msg: '就是天元！从中心出发，进可攻退可守。' }
      : { ok: false, msg: '这步不在天元——点一下棋盘正中心的交叉点。' },
  },

  // ================= 象棋 =================
  {
    id: 'xiangqi-1', game: 'xiangqi', kind: 'identify', title: '认识棋子：马',
    intro: `<p>象棋红黑各 16 子：帅/将、仕/士、相/象、马、车、炮、兵/卒。红先黑后，目标是<b>将死对方的将（帅）</b>。</p>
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

  // ================= 围棋 =================
  {
    id: 'go-1', game: 'go', kind: 'move', title: '落子与气',
    intro: `<p>围棋 9 路棋盘（也有 13 路、19 路），黑先白后，子落在交叉点上。棋子周围的空交叉点叫<b>“气”</b>，没有气就会被提掉。</p>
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
