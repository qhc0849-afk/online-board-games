// scenarios.js —— 情景训练（棋局处理）：从预设局面起手，与人机对弈达成目标。
// 中英双语：每情景 en:{title,intro,goal,hint}，runner 按 i18n.js 的 getLang() 选语言渲染。
// 每个情景：局面（setup，用 shared 逻辑构造合法 state）、目标提示、完成判定、
// 对手为人机（调 shared 的 aiMove，难度默认 3 档“人上人”，劫争情景用 4 档“顶级”）。
// 进度存 localStorage（obg_scenario_done）。入口由 app.js 在教程页旁挂接
// （见总协调人的接入代码片段），本模块只暴露数据与执行器，不改 app.js。
// 局面与解法均已在 Node 下对 shared/* 逐手验证（见 /tmp/verify-scenarios.mjs）。

import { createBoard, ludoPlaneXY } from './boards.js';
import { sound } from './sound.js';
import { loadShared } from './tutorial.js';
import { getLang } from './i18n.js?v=20270102e';

const PROGRESS_KEY = 'obg_scenario_done';
const AI_LEVEL_NAMES = { 1: '拉完了', 2: 'NPC', 3: '人上人', 4: '顶级', 5: '夯' };
const AI_LEVEL_NAMES_EN = { 1: 'Beginner', 2: 'NPC', 3: 'Strong', 4: 'Expert', 5: 'Master' };

// 当前是否英文界面（getLang 由 i18n.js 提供，返回 'zh' / 'en'）
function isEn() {
  try { return getLang() === 'en'; } catch (e) { return false; }
}
function T(zh, en) { return isEn() ? en : zh; }

// 取一情景当前语言的文案（列表页标题也可复用）；en 缺失时回退中文
export function scenarioText(scenario) {
  if (isEn() && scenario.en) {
    return {
      title: scenario.en.title || scenario.title,
      intro: scenario.en.intro || scenario.intro,
      goal: scenario.en.goal || scenario.goal,
      hint: scenario.en.hint || scenario.hint,
    };
  }
  return { title: scenario.title, intro: scenario.intro, goal: scenario.goal, hint: scenario.hint };
}

// ---------- 进度 ----------
export function getScenarioProgress() {
  try { return JSON.parse(localStorage.getItem(PROGRESS_KEY) || '{}'); } catch (e) { return {}; }
}
export function isScenarioDone(game, id) {
  const p = getScenarioProgress();
  return Array.isArray(p[game]) && p[game].includes(id);
}
export function markScenarioDone(game, id) {
  const p = getScenarioProgress();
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
    if (!ok) throw new Error('情景摆局着法不合法：' + JSON.stringify(m));
    state = mod.applyMove(state, m).state;
  }
  return state;
}

function sameMove(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function moveInList(move, list) { return list.some((m) => sameMove(m, move)); }

// 五子棋：穿过 (x, y) 的四个方向上，同色连珠数与两端空点数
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

// 五子棋：该点是否同时做出“四”和“活三”（四三组合）
function hasFourThree(state, x, y, color) {
  const infos = gomokuLineInfo(state, x, y, color);
  return infos.some((d) => d.count >= 4) && infos.some((d) => d.count === 3 && d.open === 2);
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

function goAt(state, x, y) { return state.board[y * state.size + x]; }

// ---------- 情景数据 ----------
// check(ctx) 在玩家走子后调用，checkAi(ctx) 在电脑走子后调用；
// ctx = { move, stateBefore, result, state, mod, bag }；
// 返回 { done, msg } 完成 / { fail, msg } 失败 / { msg } 只提示继续 / {} 无事发生。
// bag 在情景内跨手传递（用于劫争等多阶段流程）。
export const SCENARIOS = [
  // ================= 五子棋 =================
  {
    id: 'gomoku-sc1', game: 'gomoku', level: 3, title: '防住对手的冲四',
    intro: `<p>白棋竖向四子一线（第 8 列），上端 (7,2) 已被黑子堵死，只剩下面 (7,7) 一个成五点——这就是<b>冲四</b>。</p>
      <p>轮到黑走。<b>冲四必须马上堵</b>，晚一手白棋就五连获胜了。防守时先数对手的成五点，别只顾着自己进攻。</p>`,
    goal: '目标：堵住白棋唯一的成五点 (7,7)。',
    hint: '提示：点 (7,7)，把白棋四子的下端堵死。',
    setup: (mod) => setupMoves(mod, [
      { x: 7, y: 2 }, { x: 7, y: 3 }, { x: 0, y: 0 }, { x: 7, y: 4 },
      { x: 0, y: 1 }, { x: 7, y: 5 }, { x: 1, y: 0 }, { x: 7, y: 6 },
    ]),
    check: (ctx) => (ctx.move.x === 7 && ctx.move.y === 7)
      ? { done: true, msg: '堵住了！冲四只要堵一个端点——防守时先数对手的成五点。' }
      : {},
    checkAi: (ctx) => {
      const st = ctx.mod.status(ctx.state);
      if (st.phase === 'finished' && st.winner === 'white') {
        return { fail: true, msg: '白棋五连获胜！冲四必须马上堵，晚一手就输了——点“重新开始”再试一次。' };
      }
      return {};
    },
  },
  {
    id: 'gomoku-sc2', game: 'gomoku', level: 3, title: '做出双三、四三组合取胜',
    intro: `<p>黑棋斜向两子 (5,5)、(6,6)，竖向三子 (7,4)、(7,5)、(7,6)，下端 (7,8) 已被白子堵死，两条线交在 (7,7) 上。轮到黑走。</p>
      <p>一步棋同时做出<b>四</b>和<b>活三</b>，叫<b>四三</b>：对手一手只能堵一头，另一头下一手就赢。找到那个点，一步做出四三！</p>`,
    goal: '目标：一步做出四三组合（或随后取胜）。',
    hint: '提示：(7,7) 能让竖线成冲四、斜线成活三。',
    setup: (mod) => setupMoves(mod, [
      { x: 5, y: 5 }, { x: 0, y: 0 }, { x: 6, y: 6 }, { x: 0, y: 1 },
      { x: 7, y: 4 }, { x: 7, y: 8 }, { x: 7, y: 5 }, { x: 0, y: 2 },
      { x: 7, y: 6 }, { x: 1, y: 0 },
    ]),
    check: (ctx) => {
      if (hasFourThree(ctx.result.state, ctx.move.x, ctx.move.y, 'black')) {
        return { done: true, msg: '四三做成了！竖线是冲四、斜线是活三，白棋一手堵不住两头，下一手必胜。' };
      }
      const st = ctx.mod.status(ctx.result.state);
      if (st.phase === 'finished' && st.winner === 'black') {
        return { done: true, msg: '黑棋获胜！虽然不是四三，但进攻的思路是对的。' };
      }
      return {};
    },
    checkAi: (ctx) => {
      const st = ctx.mod.status(ctx.state);
      if (st.phase === 'finished' && st.winner === 'black') {
        return { done: true, msg: '黑棋获胜！四三组合一出，对手堵住一头、另一头还是赢了。' };
      }
      if (st.phase === 'finished' && st.winner === 'white') {
        return { fail: true, msg: '白棋获胜了——先做出四三再进攻，别给对手先成五的机会。点“重新开始”再试一次。' };
      }
      return {};
    },
  },

  // ================= 象棋 =================
  {
    id: 'xiangqi-sc1', game: 'xiangqi', level: 3, title: '一步杀',
    intro: `<p>残局，轮到红走。黑方只剩将、双象、一马；红方双车镇住底线两翼，红炮 (1,7) 已瞄准中路，红兵 (4,6) 守在中路做炮架。</p>
      <p><b>杀法：</b>红炮平到中路 (4,7)，隔着红兵照将——黑将左右有红车镇守（(3,0) 和 (5,0) 都被车看着），上一步 (4,1) 又被红炮照着，黑方无子可挡、无路可走，一步绝杀！</p>`,
    goal: '目标：一步将死黑将（红炮平中路）。',
    hint: '提示：先点红炮 (1,7)，再点中路 (4,7)。',
    setup: (mod) => {
      // 与教程 xiangqi-10 同一残局：局面合法，双方将均不在被将军状态。
      // 红：帅 (4,9)、车 (3,9)、车 (5,9)、炮 (1,7)、兵 (4,6)
      // 黑：将 (4,0)、象 (0,2)、象 (8,2)、马 (7,0)
      const board = new Array(90).fill(null);
      const put = (x, y, t, c) => { board[y * 9 + x] = { t, c }; };
      put(4, 9, 'K', 'red'); put(3, 9, 'R', 'red'); put(5, 9, 'R', 'red');
      put(1, 7, 'C', 'red'); put(4, 6, 'P', 'red');
      put(4, 0, 'K', 'black'); put(0, 2, 'B', 'black'); put(8, 2, 'B', 'black');
      put(7, 0, 'N', 'black');
      return { board, turn: 'red', moveCount: 24, winner: null, endReason: '' };
    },
    check: (ctx) => {
      const st = ctx.mod.status(ctx.result.state);
      if (st.phase === 'finished' && st.winner === 'red') {
        return { done: true, msg: '绝杀！红炮中路照将，黑将左右被车封死、上路被炮照着，无棋可走。' };
      }
      return { msg: '这步没能绝杀——杀招是红炮平中路 (4,7)，再想想。' };
    },
  },
  {
    id: 'xiangqi-sc2', game: 'xiangqi', level: 3, title: '解将',
    intro: `<p>红兵从 (4,6) 连进三步，吃掉黑方中卒 (4,3)；黑炮随即平到中路 (4,2)，隔着红兵照着红帅 (4,9)，<b>红方被将军了</b>！轮到红走。</p>
      <p>解将有三种办法：<b>走开</b>、<b>挡住</b>（垫子）、<b>吃掉</b>将军的棋子。红帅左右是自己的仕，横移不了；往前走到 (4,8) 也还在黑炮的炮口上——找找垫子或吃子的办法。</p>`,
    goal: '目标：化解将军（垫子挡住炮路，或吃掉黑炮）。',
    hint: '提示：炮 (1,7)/(7,7) 走到 (4,7)，或仕 (3,9)/(5,9) 走到 (4,8)，或红兵 (4,3) 吃掉黑炮 (4,2)，都能解将。',
    setup: (mod) => setupMoves(mod, [
      { from: [4, 6], to: [4, 5] }, { from: [0, 3], to: [0, 4] },
      { from: [4, 5], to: [4, 4] }, { from: [8, 3], to: [8, 4] },
      { from: [4, 4], to: [4, 3] }, { from: [7, 2], to: [4, 2] },
    ]),
    check: (ctx) => {
      const stillCheck = ctx.mod.inCheck(ctx.result.state.board, 'red');
      return !stillCheck
        ? { done: true, msg: '解将成功！将军化解了——走开、垫子、吃子，三种办法都可以用。' }
        : {};
    },
  },
  {
    id: 'xiangqi-sc3', game: 'xiangqi', level: 3, title: '残局：车胜单士',
    intro: `<p>残局，轮到红走。红方只剩帅和一车，黑方只剩将和一士——这是象棋里最基础的胜势残局之一：<b>单车胜单士</b>。</p>
      <p><b>赢法思路（五手强制取胜）：</b>先用车平到 (5,1)，封住黑将的出路（(5,0) 和 (4,1) 都被车看着），黑将动不了，只能走士；士走出来后，红帅顶到 (4,8) 帮忙；黑将只能走到 (3,0)；最后红车吃士 (4,1)，黑将被困住、无棋可走（困毙）也是赢。</p>
      <p>按这个思路走，对手是 3 档“人上人”电脑。走错了可以点“重新开始”。</p>`,
    goal: '目标：吃掉黑士，并将死或困毙黑将，赢下残局。',
    hint: '提示：第一步车 (3,1) 平到 (5,1)；随后帅 (5,8) 走到 (4,8)；最后车吃士 (4,1)，困毙取胜。',
    setup: (mod) => {
      // 红：帅 (5,8)、车 (3,1)；黑：将 (4,0)、士 (3,0)。局面合法，双方将均不在被将军状态。
      const board = new Array(90).fill(null);
      const put = (x, y, t, c) => { board[y * 9 + x] = { t, c }; };
      put(5, 8, 'K', 'red'); put(3, 1, 'R', 'red');
      put(4, 0, 'K', 'black'); put(3, 0, 'A', 'black');
      return { board, turn: 'red', moveCount: 40, winner: null, endReason: '' };
    },
    check: (ctx) => {
      const st = ctx.mod.status(ctx.result.state);
      if (st.phase === 'finished' && st.winner === 'red') {
        return { done: true, msg: '赢下残局！车吃士、帅助战、困住黑将——单车胜单士就是这么赢的。' };
      }
      return {};
    },
    checkAi: (ctx) => {
      const st = ctx.mod.status(ctx.state);
      if (st.phase === 'finished' && st.winner === 'red') {
        return { done: true, msg: '赢下残局！车吃士、帅助战、困住黑将——单车胜单士就是这么赢的。' };
      }
      return {};
    },
  },

  // ================= 围棋 =================
  {
    id: 'go-sc1', game: 'go', level: 3, size: 9, title: '提子',
    intro: `<p>白子 (4,4) 被黑子三面包围，只剩最后一口气 (4,5)。轮到黑走。</p>
      <p>堵住最后一口气，就能把白子<b>提掉</b>。提子之前先数对方的气——气越少，越容易提。如果让白子跑掉（它会从 (4,5) 往外长气），就得继续追着打吃。</p>`,
    goal: '目标：提掉白子 (4,4)。',
    hint: '提示：点白子最后一口气 (4,5)。',
    setup: (mod) => setupMoves(mod, [
      { x: 3, y: 4 }, { x: 4, y: 4 }, { x: 5, y: 4 }, { x: 0, y: 0 },
      { x: 4, y: 3 }, { x: 0, y: 1 },
    ], { size: 9 }),
    check: (ctx) => {
      const captured = ctx.result.events && ctx.result.events.captured;
      if (Array.isArray(captured) && captured.some(([cx, cy]) => cx === 4 && cy === 4)) {
        return { done: true, msg: '提掉了！白子离开棋盘——先数气，再动手。' };
      }
      return {};
    },
  },
  {
    id: 'go-sc2', game: 'go', level: 4, size: 9, title: '打劫：找劫材、提回',
    intro: `<p>这是一个<b>劫争</b>局面。白子 (4,4) 只剩一口气 (4,5)，周围的白子 (3,5)、(5,5)、(4,6) 把黑棋的提子点围住了——黑棋提掉 (4,4) 后，自己的子也只剩一口气，白棋马上就能提回来。</p>
      <p><b>劫争规则：</b>提掉一子造成劫争后，对方不能马上在同一个点提回来，要先在别处下一手（<b>找劫材</b>）。流程：① 你提掉 (4,4) 成劫；② 白棋在别处应劫；③ 你也在别处下一手劫材；④ 白棋提回 (4,4)；⑤ 你再在别处下一手；⑥ 你从 (4,5) 提回，赢下这个劫。</p>
      <p>对手是 4 档“顶级”电脑，它会按劫争的规矩提回。按提示一步步走，赢下这个劫！</p>`,
    goal: '目标：提掉 (4,4) 成劫，走完劫材交换，最后从 (4,5) 提回，赢下劫争。',
    hint: '提示：第一步点 (4,5) 提掉白子成劫；随后每次在别处下一手劫材（例如 (8,8)、(0,8)），最后点 (4,5) 提回。',
    setup: (mod) => setupMoves(mod, [
      { x: 3, y: 4 }, { x: 4, y: 4 }, { x: 5, y: 4 }, { x: 3, y: 5 },
      { x: 4, y: 3 }, { x: 5, y: 5 }, { x: 0, y: 0 }, { x: 4, y: 6 },
    ], { size: 9 }),
    check: (ctx) => {
      const bag = ctx.bag;
      const captured = ctx.result.events && ctx.result.events.captured;
      const got44 = Array.isArray(captured) && captured.some(([cx, cy]) => cx === 4 && cy === 4);
      if (bag.phase === 0) {
        // 第一步：提掉 (4,4) 成劫
        if (got44 && ctx.result.events.ko) {
          bag.phase = 1;
          return { msg: '提掉了，劫争形成了！白棋不能马上提回，会先在别处走棋。等它走完，你在别处下一手劫材（例如右上角 (8,8)）。' };
        }
        return {};
      }
      if (bag.phase === 1) {
        // 玩家下第一手劫材：别走 (4,4)，那里提不到子
        if (ctx.move.x === 4 && ctx.move.y === 4) {
          return { msg: '(4,4) 现在提不到子，等于白走一手——劫材要下在别处（例如 (8,8)）。' };
        }
        bag.phase = 2;
        return { msg: '劫材下好了，等白棋应劫。' };
      }
      if (bag.phase === 3) {
        // 白棋已提回，轮到玩家下第二手劫材（(4,5) 此时是劫禁着点，走不了）
        bag.phase = 4;
        return { msg: '劫材下好了，等白棋应劫，随后你就可以从 (4,5) 提回。' };
      }
      if (bag.phase === 4) {
        // 提回
        if (got44) {
          return { done: true, msg: '提回来了！劫争由你赢下——白子 (4,4) 再次被提掉。打劫就是这样：提子、找劫材、再提回。' };
        }
        if (goAt(ctx.result.state, 4, 5) === 2) {
          return { done: true, msg: '白棋补住了劫位 (4,5)，这个劫争到此为止——你已经提掉过白子一回，不亏。' };
        }
        return { msg: '现在可以提回了，点 (4,5)。' };
      }
      return {};
    },
    checkAi: (ctx) => {
      const bag = ctx.bag;
      // 注意：白棋的第一手应劫受劫禁着限制，不可能提回 (4,4)，
      // 所以 phase 1 时这里什么都不做；等玩家下完劫材（phase 2）再看白棋是否提回。
      if (bag.phase === 2) {
        // 白棋第二手：若提回了 (4,4)，进入第三阶段
        if (goAt(ctx.state, 4, 4) === 2 && goAt(ctx.state, 4, 5) === 0) {
          bag.phase = 3;
          return { msg: '白棋提回来了！(4,4) 又是白子。轮到你：先在别处下一手劫材（例如左上角 (0,8)），等白棋应劫后再提回。' };
        }
        // 白棋没提回：劫已赢下
        return { done: true, msg: '白棋没有提回 (4,4)，这个劫争已经由你赢下。' };
      }
      if (bag.phase === 4) {
        // 白棋应劫后：若白棋补住了 (4,5)，劫争结束
        if (goAt(ctx.state, 4, 5) === 2) {
          return { done: true, msg: '白棋补住了劫位 (4,5)，这个劫争到此为止——你已经提掉过白子一回，不亏。' };
        }
        return {};
      }
      return {};
    },
  },
  {
    id: 'go-sc3', game: 'go', level: 3, size: 9, title: '死活：做眼求活',
    intro: `<p>黑棋一大块已经围出一只眼 (4,4)，第二只眼 (6,4) 还差一手：(6,4) 的四邻中 (5,4)、(7,4)、(6,3) 都是黑子，只剩 (6,5) 空着。轮到黑走。</p>
      <p><b>死活要点：</b>一只眼的棋是假活，对方打进来提掉一只眼就能杀；<b>两只眼才是真活</b>——对方永远没法同时堵住两个眼。补上 (6,5)，做出第二只眼！</p>`,
    goal: '目标：补上 (6,5)，做出两只眼，让这块棋活下来。',
    hint: '提示：点 (6,5)，把 (6,4) 四面围住。',
    setup: (mod) => setupMoves(mod, [
      { x: 3, y: 3 }, { x: 0, y: 0 }, { x: 4, y: 3 }, { x: 1, y: 0 },
      { x: 5, y: 3 }, { x: 2, y: 0 }, { x: 6, y: 3 }, { x: 3, y: 0 },
      { x: 3, y: 4 }, { x: 4, y: 0 }, { x: 5, y: 4 }, { x: 5, y: 0 },
      { x: 7, y: 4 }, { x: 6, y: 0 }, { x: 3, y: 5 }, { x: 7, y: 0 },
      { x: 4, y: 5 }, { x: 8, y: 0 }, { x: 5, y: 5 }, { x: 0, y: 1 },
    ], { size: 9 }),
    check: (ctx) => {
      const st = ctx.result.state;
      if (goEyeAt(st, 4, 4, 1) && goEyeAt(st, 6, 4, 1)) {
        return { done: true, msg: '两只眼都做出来了！这块棋活了，对方再也提不掉它。' };
      }
      return {};
    },
    checkAi: (ctx) => {
      const st = ctx.state;
      if (goEyeAt(st, 4, 4, 1) && goEyeAt(st, 6, 4, 1)) {
        return { done: true, msg: '两只眼都做出来了！这块棋活了，对方再也提不掉它。' };
      }
      // 白棋抢占了第二只眼的要点 (6,5)，做不出两只眼了
      if (goAt(st, 6, 5) === 2) {
        return { fail: true, msg: '白棋抢占了 (6,5)，第二只眼做不成了——点“重新开始”，第一手就补 (6,5)。' };
      }
      return {};
    },
  },
  // ================= 井字棋 =================
  {
    id: 'tictactoe-sc1', game: 'tictactoe', level: 3, title: '残局取胜：做叉子',
    intro: `<p>黑棋占了左上、右下两个对角，白棋占了中心和右上角。轮到黑走。</p>
      <p>一步做出两个三连威胁叫<b>叉子</b>：对方一手只能堵一头，另一头下一手就赢。找到那个角，做出叉子后稳稳收官。对手是 3 档“人上人”电脑，它会堵三连，但防不住双威胁。</p>`,
    goal: '目标：做出叉子（双威胁），随后三连获胜。',
    hint: '提示：点左下角——左列和底行会同时变成两子一线。',
    setup: (mod) => setupMoves(mod, [
      { x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }, { x: 2, y: 0 },
    ]),
    check: (ctx) => {
      const st = ctx.mod.status(ctx.result.state);
      if (st.phase === 'finished' && st.winner === 'black') {
        return { done: true, msg: '三连获胜！叉子一出，白棋堵住一头、另一头还是输了。' };
      }
      // 双威胁判定：黑棋下一步能三连的空点 >= 2
      const b = ctx.result.state.board;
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
          if (v === 1) mine++;
          else if (v === 0) empty = x + ',' + y;
        }
        if (mine === 2 && empty) pts.add(empty);
      }
      if (pts.size >= 2) {
        return { msg: '叉子做成了！两个三连威胁同时成立，白棋只能堵一个——下一手补另一个就赢。' };
      }
      return {};
    },
    checkAi: (ctx) => {
      const st = ctx.mod.status(ctx.state);
      if (st.phase === 'finished' && st.winner === 'white') {
        return { fail: true, msg: '白棋三连获胜了——先做出叉子再进攻，别给对手先连成的机会。点“重新开始”再试一次。' };
      }
      if (st.phase === 'finished' && st.winner === 'draw') {
        return { fail: true, msg: '和棋了——这局本来能靠叉子取胜。点“重新开始”，第一手点左下角。' };
      }
      return {};
    },
  },
  {
    id: 'tictactoe-sc2', game: 'tictactoe', level: 3, title: '守和：堵住三连',
    intro: `<p>白棋第一行已经占了两格，只差一格就三连。轮到黑走。</p>
      <p><b>冲三必须马上堵</b>，晚一手就输。堵住之后局面就稳了：之后每手先扫八条线，自己能赢就赢、对方能赢就堵，把这局守成和棋（赢下来也算完成）。</p>`,
    goal: '目标：堵住白棋的三连，守和（或取胜）。',
    hint: '提示：第一步堵第一行最右边一格；之后对方两子一线就堵哪头。',
    setup: (mod) => setupMoves(mod, [
      { x: 0, y: 1 }, { x: 0, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 0 },
      { x: 1, y: 2 }, { x: 2, y: 1 },
    ]),
    check: (ctx) => {
      const st = ctx.mod.status(ctx.result.state);
      if (st.phase === 'finished' && st.winner === 'draw') {
        return { done: true, msg: '守和成功！堵住三连、步步不漏，井字棋防守就这么打。' };
      }
      if (st.phase === 'finished' && st.winner === 'black') {
        return { done: true, msg: '还赢了！守住三连后反客为主，漂亮。' };
      }
      return {};
    },
    checkAi: (ctx) => {
      const st = ctx.mod.status(ctx.state);
      if (st.phase === 'finished' && st.winner === 'white') {
        return { fail: true, msg: '白棋三连获胜了——对方两子一线必须马上堵。点“重新开始”再试一次。' };
      }
      if (st.phase === 'finished' && st.winner === 'draw') {
        return { done: true, msg: '守和成功！堵住三连、步步不漏，井字棋防守就这么打。' };
      }
      return {};
    },
  },

  // ================= 国际象棋 =================
  {
    id: 'chess-sc1', game: 'chess', level: 3, title: '一步杀：后吃 f7 将死',
    intro: `<p>开局走了：兵 e4、兵 e5，象 c4、马 c6，后 h5、马 f6。白后和白象两条线同时瞄着黑方 f7 兵——那是黑王身边最脆弱的一格，只有黑王自己守着。</p>
      <p><b>杀法：</b>白后吃掉 f7 兵将军，后有象保护，黑王吃不掉后，也无路可逃，一步将死。这是初学者最常见的将死套路（常叫“学者将死”），认识它，也要学会防它。</p>`,
    goal: '目标：一步将死黑王（后吃 f7 兵）。',
    hint: '提示：先点右边线上的白后，再点黑王左下方那个兵（f7）。',
    setup: (mod) => setupMoves(mod, [
      { from: [4, 6], to: [4, 4] }, { from: [4, 1], to: [4, 3] },
      { from: [5, 7], to: [2, 4] }, { from: [1, 0], to: [2, 2] },
      { from: [3, 7], to: [7, 3] }, { from: [6, 0], to: [5, 2] },
    ]),
    check: (ctx) => {
      const st = ctx.mod.status(ctx.result.state);
      if (st.phase === 'finished' && st.winner === 'white') {
        return { done: true, msg: '将死！后吃 f7、象在后面保护，黑王吃不掉也逃不掉——学者将死就是这一招。' };
      }
      return { msg: '这步没能将死——杀招是白后吃掉黑王左下方的 f7 兵，再想想。' };
    },
  },
  {
    id: 'chess-sc2', game: 'chess', level: 1, title: '残局：车杀王',
    intro: `<p>残局，轮到白走。白方只剩王和一车，黑方只剩一个王——这是国际象棋最基础的胜势残局：<b>单车杀单王</b>。对手是 1 档“拉完了”电脑。</p>
      <p><b>赢法思路：</b>用车把黑王往边线和角落赶，自己的王跟上来帮忙封路；黑王被逼到角落附近时，车沿边线将军就是将死。小心别把黑王逼到无路可走又没被将军——那叫<b>逼和</b>，到手的胜利就飞了。</p>
      <p>这个局面其实一步就能杀：白王已经封住了黑王的两条退路，车只要移到黑王正下方那条纵线将军，黑王就无路可逃。找不到也没关系，慢慢赶王也能赢——走错了可以点“重新开始”。</p>`,
    goal: '目标：将死黑王，赢下残局（小心逼和）。',
    hint: '提示：车从右下角横移到最左边一线（黑王正下方）将军，黑王退路已被白王封死。',
    setup: (mod) => {
      const board = new Array(64).fill(null);
      const put = (x, y, t, c) => { board[y * 8 + x] = { t, c }; };
      put(0, 0, 'k', 'black');
      put(2, 1, 'k', 'white');
      put(7, 7, 'r', 'white');
      return mod.createGame({
        board, turn: 'white',
        castling: { whiteK: false, whiteQ: false, blackK: false, blackQ: false },
      });
    },
    check: (ctx) => {
      const st = ctx.mod.status(ctx.result.state);
      if (st.phase === 'finished' && st.winner === 'white') {
        return { done: true, msg: '将死！车赶王、王封路——单车杀单王就是这么赢的。' };
      }
      if (st.phase === 'finished' && st.winner === 'draw') {
        return { fail: true, msg: '逼和了！黑王无路可走又没被将军，到手的胜利飞了——将军收官前先确认黑王还有没有逃格。点“重新开始”再试一次。' };
      }
      return {};
    },
    checkAi: (ctx) => {
      const st = ctx.mod.status(ctx.state);
      if (st.phase === 'finished' && st.winner === 'draw') {
        return { fail: true, msg: '和棋了——单车杀单王要步步紧逼，别让黑王溜回中心。点“重新开始”再试一次。' };
      }
      return {};
    },
  },

  // ================= 飞行棋 =================
  {
    id: 'ludo-sc1', game: 'ludo', level: 3, title: '竞速到家',
    intro: `<p>终局竞速：你的四架红飞机已经有三架到达终点，最后一架停在终点跑道尽头，只差 <b>1 格</b>；黄方还有一架飞机在轨道上追赶。</p>
      <p><b>规则要点：</b>到达终点必须点数刚好——掷出 1 才能进终点，点数太大这架飞机动不了（掷 6 还能再掷）。系统会自动帮你掷骰子，掷出能走的点数后点飞机移动。抢在黄方追上之前，把最后一架送到终点！</p>`,
    goal: '目标：把最后一架红飞机送到终点（需掷出 1），四架全到获胜。',
    hint: '提示：掷出 1 时点跑道尽头那架红飞机；点数太大动不了就等下一回合。',
    setup: (mod) => ({
      turn: 'red', dice: null,
      planes: { red: [55, 56, 56, 56], yellow: [45, -1, -1, -1] },
      moveCount: 0, winner: null, lastMove: null, rngState: 987654,
    }),
    check: (ctx) => {
      const st = ctx.mod.status(ctx.result.state);
      if (st.phase === 'finished' && st.winner === 'red') {
        return { done: true, msg: '到家了！四架飞机全部到达终点，红方获胜——终点必须点数刚好，这次运气站在你这边。' };
      }
      return {};
    },
    checkAi: (ctx) => {
      const st = ctx.mod.status(ctx.state);
      if (st.phase === 'finished' && st.winner === 'yellow') {
        return { fail: true, msg: '黄方先完成了——竞速局里点数刚好最关键。点“重新开始”再试一次。' };
      }
      return {};
    },
  },
  {
    id: 'ludo-sc2', game: 'ludo', level: 3, title: '吃子翻盘',
    intro: `<p>黄方一架飞机已经跑了大半圈，遥遥领先；你的红飞机正好在它身后 3 格。这一回合你掷出了 <b>3</b>！</p>
      <p><b>翻盘点：</b>吃掉这架领先的黄飞机，它就得回基地重新掷 6 起飞，领先优势一夜回到解放前。点对飞机，别把点数浪费在别的飞机上。</p>`,
    goal: '目标：吃掉领先的那架黄飞机，把它打回基地。',
    hint: '提示：点黄飞机身后那架红飞机，前进 3 格正好吃掉它。',
    setup: (mod) => ({
      turn: 'red', dice: 3,
      planes: { red: [11, 30, -1, -1], yellow: [40, 20, -1, -1] },
      moveCount: 0, winner: null, lastMove: null, rngState: 24680,
    }),
    check: (ctx) => {
      const captured = ctx.result.events && ctx.result.events.captured;
      if (Array.isArray(captured) && captured.some((c) => c.color === 'yellow' && c.plane === 0)) {
        return { done: true, msg: '吃掉了！领先的黄飞机被打回基地——飞行棋翻盘就靠这一口。' };
      }
      if (Array.isArray(captured) && captured.length > 0) {
        return { msg: '吃到了一架，但不是领先的那架——目标是跑在最前面那架黄飞机。' };
      }
      return { msg: '这步没吃到领先的黄飞机——它可能要跑了，追上去再找机会，或点“重新开始”。' };
    },
  },

  // ================= 中国跳棋 =================
  {
    id: 'checkers-sc1', game: 'checkers', level: 2, title: '连跳冲刺',
    intro: `<p>你的子已经在中场搭好了一条梯子：从最下面那枚黑子出发，隔子连跳一路通到对方营地里面。白方只剩几子在你的营地里磨蹭，暂时构不成威胁。</p>
      <p><b>关键点：</b>连跳一回合可以跳任意多次——点梯子最下面那枚子，再直接点营地里的落点，一步冲进去。千万别手滑去动梯子上的子，梯子一拆就没了。</p>`,
    goal: '目标：借梯子连跳，一步把最下面的黑子送进白方营地。',
    hint: '提示：点最下面的黑子，再点白方营地里梯子尽头的空格。',
    setup: (mod) => mod.createGame({
      pieces: {
        black: [[0, 4], [0, 3], [0, 1], [1, -1], [2, -3], [2, -5]],
        white: [[-4, 8], [-4, 7], [-3, 7]],
      },
    }),
    check: (ctx) => {
      const path = ctx.move.path || [];
      const start = path[0] || [];
      const end = path[path.length - 1] || [];
      const inCamp = ctx.mod.HOME_WHITE.some(([q, r]) => q === end[0] && r === end[1]);
      if (inCamp && ctx.result.events.jumps >= 3) {
        return { done: true, msg: `连跳 ${ctx.result.events.jumps} 次，一步冲进营地！梯子搭好之后，赶路就是一瞬间的事。` };
      }
      const mover = ctx.bag.moverPos || [0, 4];
      if (!(start[0] === mover[0] && start[1] === mover[1])) {
        return { fail: true, msg: '梯子被拆了！搭梯子的子不能动——点“重新开始”，只动最下面那枚冲刺的子。' };
      }
      ctx.bag.moverPos = end;
      return { msg: '还没进营地——梯子还在，下一回合继续借它连跳，点营地里的落点。' };
    },
  },
  {
    id: 'checkers-sc2', game: 'checkers', level: 2, title: '残局竞速',
    intro: `<p>残局竞速：双方各有 6 子已经进营，剩下 4 子还在中场往对方营地赶。你执黑先行，对手是电脑·NPC 档。</p>
      <p><b>竞速要点：</b>先把 10 子全部进营者胜。别只顾冲最快的子——盯住自己最靠后的那枚（尾巴），用队友搭桥带它；进营时先填深处、别堵入口。抢在白方之前把 4 子全部送进营地！</p>`,
    goal: '目标：先于白方把 10 子全部送进对方营地。',
    hint: '提示：优先推进最靠后的子，借队友和对方的子连跳赶路。',
    setup: (mod) => {
      const minus = (camp, empty) => camp.filter(([q, r]) => !empty.some(([a, b]) => a === q && b === r));
      return mod.createGame({
        pieces: {
          black: [...minus(mod.HOME_WHITE, [[1, -5], [2, -5], [3, -5], [4, -5]]), [0, -3], [1, -3], [2, -2], [-1, -2]],
          white: [...minus(mod.HOME_BLACK, [[-4, 5], [-3, 5], [-2, 5], [-1, 5]]), [0, 3], [-1, 3], [-2, 2], [1, 2]],
        },
      });
    },
    check: (ctx) => {
      const st = ctx.mod.status(ctx.result.state);
      if (st.phase === 'finished' && st.winner === 'black') {
        return { done: true, msg: '十子全部进营，竞速获胜！残局拼的就是尾巴处理和进营顺序，你都做对了。' };
      }
      return {};
    },
    checkAi: (ctx) => {
      const st = ctx.mod.status(ctx.state);
      if (st.phase === 'finished' && st.winner === 'white') {
        return { fail: true, msg: '白方先全部进营了——多半是尾巴拖了后腿。点“重新开始”，优先带最靠后的子。' };
      }
      return {};
    },
  },
];

export function scenariosFor(game) {
  return SCENARIOS.filter((s) => s.game === game);
}
// ---------- 英文文案（合并注入，不改动上方情景的 setup/check） ----------
const SCENARIO_EN = {
  'gomoku-sc1': {
    title: 'Block the Closed Four',
    intro: `<p>White has four in a column; the top end is blocked by Black, leaving one winning point at (7,7) — a <b>closed four</b>.</p>
      <p>Black to move. <b>A four must be blocked at once</b>; one move late and White makes five. Count the opponent's winning points before attacking.</p>`,
    goal: "Goal: block White's only winning point (7,7).",
    hint: 'Hint: play (7,7) to seal the bottom of the four.',
  },
  'gomoku-sc2': {
    title: 'Win with a Four-Three',
    intro: `<p>Black has two diagonally and three vertically (bottom end blocked); the lines cross at (7,7). Black to move.</p>
      <p>One stone making a <b>four</b> and a <b>live three</b> is a <b>four-three</b>: the opponent blocks one, the other wins. Find the point.</p>`,
    goal: 'Goal: make a four-three in one move (or win right after).',
    hint: 'Hint: (7,7) makes a closed four vertically and a live three diagonally.',
  },
  'xiangqi-sc1': {
    title: 'Mate in One',
    intro: `<p>Endgame, Red to move. Black has general, two elephants and a horse; Red's chariots guard the wings, the cannon on (1,7) aims at the centre, and the pawn on (4,6) is the screen.</p>
      <p><b>The kill:</b> cannon to the centre (4,7) checks through the pawn; the general's side squares are covered by the chariots and stepping forward is covered by the cannon — mate.</p>`,
    goal: 'Goal: checkmate the black general in one move (cannon to the centre).',
    hint: 'Hint: click the red cannon at (1,7), then the centre (4,7).',
  },
  'xiangqi-sc2': {
    title: 'Get Out of Check',
    intro: `<p>The red pawn marched up and took the central pawn; the black cannon swung to the centre (4,2) and checks the red general through that pawn. <b>Red is in check</b> and to move.</p>
      <p>Three defences exist: <b>move</b>, <b>block</b>, or <b>capture</b>. The general cannot sidestep and stepping forward stays in the line — find a block or capture.</p>`,
    goal: 'Goal: resolve the check (block the cannon line or capture the cannon).',
    hint: 'Hint: cannon to (4,7), advisor to (4,8), or pawn captures the cannon — all work.',
  },
  'xiangqi-sc3': {
    title: 'Endgame: Chariot vs Advisor',
    intro: `<p>Endgame, Red to move. Red has general and chariot; Black has general and one advisor — the basic winning endgame <b>chariot vs advisor</b>.</p>
      <p><b>Plan (forced win in five):</b> chariot to (5,1) seals the general's exits, forcing the advisor to move; your general steps to (4,8) to help; Black's general is driven to (3,0); finally the chariot captures the advisor on (4,1) and Black is stalemated — which also loses.</p>
      <p>Follow this plan against the level-3 computer. Restart if you go wrong.</p>`,
    goal: 'Goal: capture the advisor and checkmate or stalemate the black general.',
    hint: 'Hint: first chariot (3,1) to (5,1); then general (5,8) to (4,8); finally capture the advisor on (4,1).',
  },
  'go-sc1': {
    title: 'Capture the Stone',
    intro: `<p>The white stone at (4,4) is surrounded on three sides with one liberty left at (4,5). Black to move.</p>
      <p>Fill the last liberty to <b>capture</b> it. Count liberties first; if White escapes by extending, keep chasing with atari.</p>`,
    goal: 'Goal: capture the white stone at (4,4).',
    hint: 'Hint: play the last liberty, (4,5).',
  },
  'go-sc2': {
    title: 'Ko Fight: Find Threats and Recapture',
    intro: `<p>This is a <b>ko</b> position. The white stone at (4,4) has one liberty at (4,5), and the surrounding white stones mean your capturing stone would also have one liberty — White could recapture at once.</p>
      <p><b>Ko rule:</b> after a ko capture, the opponent cannot recapture immediately and must play elsewhere (a <b>ko threat</b>). Sequence: (1) you capture at (4,4); (2) White plays elsewhere; (3) you play a threat elsewhere; (4) White recaptures; (5) you play elsewhere again; (6) you recapture from (4,5) and win the ko.</p>
      <p>The level-4 computer follows the ko rule. Follow the hints and win the ko.</p>`,
    goal: 'Goal: capture at (4,4), exchange ko threats, then recapture from (4,5).',
    hint: 'Hint: first play (4,5) to capture; then play threats elsewhere (e.g. (8,8), (0,8)); finally play (4,5) again.',
  },
  'go-sc3': {
    title: 'Life and Death: Make Two Eyes',
    intro: `<p>This black group has one eye at (4,4); the second eye at (6,4) needs one more stone at (6,5). Black to move.</p>
      <p><b>Life and death:</b> one eye is false life; <b>two eyes live forever</b> because both cannot be filled at once. Play (6,5).</p>`,
    goal: 'Goal: play (6,5) to make two eyes and live.',
    hint: 'Hint: play (6,5) to surround (6,4).',
  },
  'tictactoe-sc1': {
    title: 'Win the Endgame: Make a Fork',
    intro: `<p>Black holds opposite corners; White has the centre and top-right. Black to move.</p>
      <p>A <b>fork</b> creates two three-in-a-row threats at once; the opponent blocks one and loses to the other. Find the corner, fork, and finish. The level-3 computer blocks threes but cannot stop a double threat.</p>`,
    goal: 'Goal: make a fork, then complete three in a row.',
    hint: 'Hint: play bottom-left — the left column and bottom row both become two.',
  },
  'tictactoe-sc2': {
    title: 'Hold the Draw: Block the Three',
    intro: `<p>White has two in the top row and needs one more. Black to move.</p>
      <p><b>Block the three at once</b> or lose. After that the position is stable: scan all eight lines each move, win if you can, block if you must, and hold the draw (winning also counts).</p>`,
    goal: 'Goal: block the three and draw (or win).',
    hint: 'Hint: first block the top-right cell; afterwards block any two-in-a-line.',
  },
  'chess-sc1': {
    title: 'Mate in One: Queen Takes f7',
    intro: `<p>The opening went e4 e5, Bc4 Nc6, Qh5 Nf6. Queen and bishop both aim at the f7 pawn — the weakest square near the black king, defended only by the king itself.</p>
      <p><b>The kill:</b> queen captures f7 with check, protected by the bishop; the king cannot capture and has no escape. This is the classic beginner's mate ("scholar's mate") — learn it, and learn to defend it.</p>`,
    goal: 'Goal: checkmate in one (queen takes the f7 pawn).',
    hint: 'Hint: click the queen on the right edge, then the pawn below-left of the black king (f7).',
  },
  'chess-sc2': {
    title: 'Endgame: Rook Mate',
    intro: `<p>Endgame, White to move. White has king and rook against a lone king — the basic <b>rook mate</b>. The computer plays at the easiest level.</p>
      <p><b>Plan:</b> drive the black king to the edge with the rook while your king seals escape squares; check along the edge for mate. Careful not to leave Black with no move and no check — that is <b>stalemate</b> and throws the win away.</p>
      <p>This position is actually mate in one: your king already seals two exits, and the rook checks from the black king's file. Slow herding also works.</p>`,
    goal: 'Goal: checkmate the black king (beware stalemate).',
    hint: 'Hint: move the rook from the bottom-right corner to the far-left file, checking the king.',
  },
  'ludo-sc1': {
    title: 'Race Home',
    intro: `<p>Endgame race: three of your red planes are home and the last is one cell from the finish; a yellow plane is still chasing on the track.</p>
      <p><b>Key rule:</b> finishing needs the exact roll — only a 1 gets this plane home, and a bigger roll cannot move it (a six still grants another roll). Dice are rolled for you here; click the plane when you roll a usable number. Beat Yellow home.</p>`,
    goal: 'Goal: bring the last red plane home (needs a roll of 1) for all four.',
    hint: 'Hint: on a roll of 1, click the red plane at the end of the stretch.',
  },
  'ludo-sc2': {
    title: 'Capture Comeback',
    intro: `<p>A yellow plane has run most of the lap and leads by far; your red plane sits exactly three cells behind it, and you rolled a <b>3</b>.</p>
      <p><b>The comeback:</b> capture that leading plane and it returns to base needing a six to relaunch. Pick the right plane — do not waste the roll elsewhere.</p>`,
    goal: 'Goal: capture the leading yellow plane and send it back to base.',
    hint: 'Hint: click the red plane behind the yellow one; three cells captures it.',
  },
  'checkers-sc1': {
    title: 'Chain-Jump Sprint',
    intro: `<p>Your pieces form a ladder from the bottom black piece all the way into the far camp. White's few pieces are still dawdling in your camp and are no threat yet.</p>
      <p><b>Key point:</b> a chain jump can hop any number of times in one turn — click the bottom piece, then the landing cell inside the camp. Do not move the ladder pieces; dismantling the ladder ruins it.</p>`,
    goal: 'Goal: chain-jump the bottom black piece into the white camp in one move.',
    hint: 'Hint: click the bottom black piece, then the empty cell at the end of the ladder in camp.',
  },
  'checkers-sc2': {
    title: 'Endgame Race',
    intro: `<p>Endgame race: both sides have six pieces home and four still crossing the middle. You are Black and move first against the level-2 computer.</p>
      <p><b>Racing keys:</b> first to get all ten home wins. Do not just push the fastest piece — watch your rearmost piece (the tail), bridge for it, and fill the camp deep cells before blocking the entrance.</p>`,
    goal: 'Goal: get all ten pieces home before White.',
    hint: 'Hint: advance your rearmost piece first, chain-jumping over teammates and enemies.',
  },
};

for (const scenario of SCENARIOS) {
  const data = SCENARIO_EN[scenario.id];
  if (data) scenario.en = data;
}


// ---------- 互动执行器 ----------
export function createScenarioRunner(container) {
  let board = null;
  let mod = null;
  let scenario = null;
  let state = null;
  let selected = null; // 象棋选中的棋子 {x,y}
  let over = false;
  let aiTimer = null;
  let bag = {};

  function el(html) {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstChild;
  }

  function feedback(msg, kind) {
    const f = container.querySelector('.tut-feedback');
    if (!f) return;
    f.textContent = msg;
    f.className = 'tut-feedback' + (kind === 'ok' ? ' ok' : kind === 'bad' ? ' bad' : '');
  }

  function playerColor(scn) {
    if (scn.game === 'xiangqi' || scn.game === 'ludo') return 'red';
    if (scn.game === 'chess') return 'white';
    return 'black'; // 五子棋/围棋/井字棋/跳棋执黑
  }
  function aiColor(scn) {
    if (scn.game === 'xiangqi' || scn.game === 'chess') return 'black';
    if (scn.game === 'ludo') return 'yellow';
    return 'white';
  }

  function syncBoard(meta = {}) {
    if (!board) return;
    board.setState(state, {
      myTurn: !over,
      interactive: !over,
      selected,
      ...meta,
    });
  }

  function resetScenario() {
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
    selected = null;
    bag = { phase: 0 };
    over = false;
    state = scenario.setup(mod);
    syncBoard({ lastMove: null, hints: [] });
    feedback('', null);
    const next = container.querySelector('.scn-next');
    if (next) next.hidden = true;
    maybeAutoRollPlayer();
  }

  // 飞行棋：执行器没有掷骰按钮，玩家回合自动掷骰；
  // 无飞机可走时自动跳过（掷 6 跳过后仍额外再掷）。
  function maybeAutoRollPlayer() {
    if (!scenario || !mod || over || scenario.game !== 'ludo') return;
    if (state.turn !== playerColor(scenario)) return;
    if (state.dice !== null) {
      feedback(T(`你掷出了 ${state.dice}，点一架可以移动的红飞机。`, `You rolled ${state.dice}. Click a red plane that can move.`), null);
      return;
    }
    const result = mod.applyMove(state, { roll: true });
    state = result.state;
    syncBoard({ lastMove: { roll: true, dice: state.dice }, hints: [] });
    const legal = mod.legalMoves(state);
    if (legal.length === 1 && legal[0].pass) {
      const dice = state.dice;
      state = mod.applyMove(state, { pass: true }).state;
      syncBoard({ hints: [] });
      if (checkFinishedAfterMove(true)) return;
      if (state.turn === playerColor(scenario)) {
        feedback(T(`你掷出了 ${dice}，没有飞机能走，跳过——掷 6 再掷一次。`, `You rolled ${dice} with no plane able to move; skipped — roll again for the six.`), null);
        maybeAutoRollPlayer();
      } else {
        feedback(T(`你掷出了 ${dice}，没有飞机能走，跳过这一回合。`, `You rolled ${dice} with no plane able to move; turn skipped.`), null);
        maybeAiMove();
      }
      return;
    }
    feedback(T(`你掷出了 ${state.dice}，点一架可以移动的红飞机。`, `You rolled ${state.dice}. Click a red plane that can move.`), null);
  }

  function completeScenario(msg) {
    over = true;
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
    markScenarioDone(scenario.game, scenario.id);
    feedback(msg, 'ok');
    sound.play('win');
    syncBoard({ hints: [] });
    const next = container.querySelector('.scn-next');
    if (next) {
      next.hidden = false;
      const list = scenariosFor(scenario.game);
      const idx = list.findIndex((s) => s.id === scenario.id);
      next.textContent = idx >= 0 && idx < list.length - 1 ? T('下一个情景 →', 'Next scenario →') : T('完成，返回列表', 'Done, back to list');
    }
    if (typeof runner.onProgress === 'function') runner.onProgress();
  }

  function failScenario(msg) {
    over = true;
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
    feedback(msg, 'bad');
    sound.play('lose');
    syncBoard({ hints: [] });
  }

  function checkFinishedAfterMove(byPlayer) {
    const st = mod.status(state);
    if (st.phase !== 'finished') return false;
    if (st.winner === playerColor(scenario)) {
      completeScenario(T('你赢了！目标达成。', 'You win! Goal achieved.'));
    } else if (st.winner === 'draw') {
      failScenario(T('和棋了，目标没有达成——点“重新开始”再试一次。', 'Draw — goal not achieved. Click Restart to try again.'));
    } else {
      failScenario(T('电脑赢了，目标没有达成——点“重新开始”再试一次。', 'The computer wins — goal not achieved. Click Restart to try again.'));
    }
    return true;
  }

  function runCheck(fn, ctx) {
    if (!scenario || typeof fn !== 'function') return false;
    let r = {};
    try { r = fn(ctx) || {}; } catch (e) { r = {}; }
    if (r.done) { completeScenario(r.msg || T('目标达成！', 'Goal achieved!')); return true; }
    if (r.fail) { failScenario(r.msg || T('失败了，点“重新开始”再试一次。', 'Failed. Click Restart to try again.')); return true; }
    if (r.msg) feedback(r.msg, null);
    return false;
  }

  function maybeAiMove() {
    if (!scenario || !mod || over) return;
    const turn = state.turn;
    if (turn !== aiColor(scenario)) return;
    aiTimer = setTimeout(() => {
      aiTimer = null;
      if (!scenario || !mod || over) return;
      let move = null;
      try { move = mod.aiMove(state, scenario.level || 3); } catch (e) { move = null; }
      if (!move) {
        // 电脑无棋可走：围棋停一手，否则按终局处理
        if (scenario.game === 'go') {
          const result = mod.applyMove(state, { pass: true });
          state = result.state;
          syncBoard({ lastMove: { pass: true } });
          if (checkFinishedAfterMove(false)) return;
          runCheck(scenario.checkAi, { move: { pass: true }, stateBefore: state, result, state, mod, bag });
        } else {
          checkFinishedAfterMove(false);
        }
        return;
      }
      const stateBefore = state;
      const result = mod.applyMove(state, move);
      state = result.state;
      sound.play(result.events && result.events.captured && result.events.captured.length ? 'capture'
        : result.events && result.events.check ? 'check' : 'place');
      syncBoard({ lastMove: move });
      // 先跑情景判定（失败/完成时给专属提示），再跑通用终局判定
      if (runCheck(scenario.checkAi, { move, stateBefore, result, state, mod, bag })) return;
      if (checkFinishedAfterMove(false)) return;
      // 飞行棋：电脑掷骰后还要选飞机、掷 6 还要再掷，链式继续；
      // 回合回到玩家时自动帮玩家掷骰。
      if (state.turn === aiColor(scenario)) maybeAiMove();
      else maybeAutoRollPlayer();
    }, 350);
  }

  // 选子走子（象棋/国际象棋/跳棋）：点选棋子 → 再点目标点，合成一个着法
  function selectMoveFromClick(x, y) {
    let p = null;
    if (scenario.game === 'checkers') {
      for (const c of ['black', 'white']) {
        if ((state.pieces[c] || []).some(([q, r]) => q === x && r === y)) p = { c };
      }
    } else {
      const width = scenario.game === 'xiangqi' ? 9 : 8;
      p = state.board[y * width + x];
    }
    const myColor = playerColor(scenario);
    if (selected) {
      if (selected.x === x && selected.y === y) return { action: 'deselect' };
      if (p && p.c === myColor) return { action: 'select', point: { x, y } };
      if (scenario.game === 'checkers') {
        const paths = mod.legalMoves(state).filter((m) =>
          m.path && m.path[0][0] === selected.x && m.path[0][1] === selected.y
          && m.path[m.path.length - 1][0] === x && m.path[m.path.length - 1][1] === y);
        if (!paths.length) return { action: 'none' };
        paths.sort((a, b) => b.path.length - a.path.length);
        return { action: 'move', move: paths[0] };
      }
      if (scenario.game === 'chess') {
        const variants = mod.legalMoves(state).filter((m) =>
          m.from[0] === selected.x && m.from[1] === selected.y && m.to[0] === x && m.to[1] === y);
        if (!variants.length) return { action: 'none' };
        // 情景升变默认升后
        return { action: 'move', move: variants.find((m) => m.promotion === 'q') || variants[0] };
      }
      return { action: 'move', move: { from: [selected.x, selected.y], to: [x, y] } };
    }
    if (p && p.c === myColor) return { action: 'select', point: { x, y } };
    return { action: 'none' };
  }

  function handlePoint(x, y) {
    if (!scenario || !mod || over) return;
    if (state.turn !== playerColor(scenario)) {
      feedback(T('还没轮到你，等电脑走完。', 'Not your turn yet — wait for the computer.'), 'bad');
      return;
    }
    let move;
    if (scenario.game === 'ludo') {
      // 飞行棋：骰子已由执行器自动掷好，点红飞机移动
      if (state.dice === null) {
        feedback(T('正在掷骰子，稍等。', 'Rolling the dice, one moment.'), 'bad');
        return;
      }
      const planes = state.planes.red || [];
      move = null;
      for (const m of mod.legalMoves(state)) {
        if (typeof m.plane !== 'number') continue;
        const pos = ludoPlaneXY('red', planes[m.plane], m.plane);
        if (Math.round(pos.x) === x && Math.round(pos.y) === y) { move = m; break; }
      }
      if (!move) {
        feedback(T('点一架可以移动的红飞机。', 'Click a red plane that can move.'), 'bad');
        return;
      }
    } else if (scenario.game === 'xiangqi' || scenario.game === 'chess' || scenario.game === 'checkers') {
      const act = selectMoveFromClick(x, y);
      if (act.action === 'select') {
        selected = act.point;
        sound.play('select');
        const legal = mod.legalMoves(state);
        const hints = scenario.game === 'checkers'
          ? legal.filter((m) => m.path && m.path[0][0] === selected.x && m.path[0][1] === selected.y)
              .map((m) => { const e = m.path[m.path.length - 1]; return { x: e[0], y: e[1] }; })
          : legal.filter((m) => m.from && m.from[0] === selected.x && m.from[1] === selected.y)
              .map((m) => ({ x: m.to[0], y: m.to[1] }));
        board.setMeta({ selected, hints });
        return;
      }
      if (act.action === 'deselect') {
        selected = null;
        syncBoard({ hints: [] });
        return;
      }
      if (act.action === 'none') {
        feedback(T('先点一枚自己的棋子。', 'Click one of your own pieces first.'), 'bad');
        return;
      }
      move = act.move;
    } else {
      move = { x, y };
    }

    const legal = mod.legalMoves(state);
    if (!moveInList(move, legal)) {
      sound.play('error');
      feedback(T('这步不合法，再想想。', 'Illegal move — try again.'), 'bad');
      return;
    }
    const stateBefore = state;
    const result = mod.applyMove(state, move);
    state = result.state;
    selected = null;
    sound.play(result.events && result.events.captured && result.events.captured.length ? 'capture'
      : result.events && result.events.check ? 'check' : 'place');
    syncBoard({ lastMove: move, hints: [] });
    // 先跑情景判定（完成/失败时给专属提示），再跑通用终局判定
    if (runCheck(scenario.check, { move, stateBefore, result, state, mod, bag })) return;
    if (checkFinishedAfterMove(true)) return;
    // 飞行棋掷 6 额外再掷：回合还在玩家时自动掷骰
    if (state.turn === playerColor(scenario)) maybeAutoRollPlayer();
    else maybeAiMove();
  }

  async function startScenario(game, scenarioId) {
    const found = SCENARIOS.find((s) => s.game === game && s.id === scenarioId);
    if (!found) throw new Error('找不到情景：' + scenarioId);
    scenario = found;
    over = false;
    bag = { phase: 0 };
    selected = null;
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }

    container.innerHTML = '';
    const txt = scenarioText(scenario);
    const levelName = isEn()
      ? (AI_LEVEL_NAMES_EN[scenario.level || 3] || scenario.level)
      : (AI_LEVEL_NAMES[scenario.level || 3] || scenario.level);
    const wrap = el(`<div class="tut-lesson">
      <h3>${txt.title}</h3>
      <div class="tut-intro">${txt.intro}</div>
      <p class="tut-hint"><b>${txt.goal}</b>${T(`（对手：电脑·${levelName}档）`, ` (Opponent: computer, ${levelName})`)}</p>
      <div class="tut-board-wrap"><canvas class="tut-canvas"></canvas></div>
      <p class="tut-hint">${txt.hint}</p>
      <div class="tut-feedback"></div>
      <div class="tut-actions">
        <button class="btn scn-show-hint">${T('看提示', 'Show hint')}</button>
        <button class="btn scn-restart">${T('重新开始', 'Restart')}</button>
        <button class="btn primary scn-next" hidden>${T('下一个情景 →', 'Next scenario →')}</button>
      </div>
    </div>`);
    container.appendChild(wrap);

    try {
      mod = await loadShared(game);
    } catch (e) {
      wrap.querySelector('.tut-intro').innerHTML =
        `<p class="tut-error">${T(`棋类逻辑模块尚未就绪（./shared/${game}.js 加载失败），情景暂时无法运行。`, `Game logic module failed to load (./shared/${game}.js); the scenario cannot run yet.`)}</p>`;
      return;
    }

    const canvas = wrap.querySelector('.tut-canvas');
    if (board) board.destroy();
    board = createBoard(canvas, {
      game,
      size: game === 'go' ? 9 : game === 'gomoku' ? 15 : undefined,
      onPoint: handlePoint,
    });
    state = scenario.setup(mod);
    syncBoard({ lastMove: null });
    maybeAutoRollPlayer();

    wrap.querySelector('.scn-restart').addEventListener('click', () => {
      resetScenario();
    });
    wrap.querySelector('.scn-show-hint').addEventListener('click', () => {
      feedback(scenarioText(scenario).hint, null);
    });
    const nextBtn = wrap.querySelector('.scn-next');
    nextBtn.addEventListener('click', () => {
      const list = scenariosFor(game);
      const idx = list.findIndex((s) => s.id === scenario.id);
      if (idx >= 0 && idx < list.length - 1) {
        void startScenario(game, list[idx + 1].id);
      } else if (typeof runner.onBackToList === 'function') {
        runner.onBackToList();
      }
    });
  }

  function stop() {
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
    if (board) { board.destroy(); board = null; }
    scenario = null;
    mod = null;
  }

  const runner = { startScenario, stop, onProgress: null, onBackToList: null };
  return runner;
}
