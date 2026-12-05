// scenarios.js —— 情景训练（棋局处理）：从预设局面起手，与人机对弈达成目标。
// 每个情景：局面（setup，用 shared 逻辑构造合法 state）、目标提示、完成判定、
// 对手为人机（调 shared 的 aiMove，难度默认 3 档“人上人”，劫争情景用 4 档“顶级”）。
// 进度存 localStorage（obg_scenario_done）。入口由 app.js 在教程页旁挂接
// （见总协调人的接入代码片段），本模块只暴露数据与执行器，不改 app.js。
// 局面与解法均已在 Node 下对 shared/* 逐手验证（见 /tmp/verify-scenarios.mjs）。

import { createBoard } from './boards.js';
import { sound } from './sound.js';
import { loadShared } from './tutorial.js';

const PROGRESS_KEY = 'obg_scenario_done';
const AI_LEVEL_NAMES = { 1: '拉完了', 2: 'NPC', 3: '人上人', 4: '顶级', 5: '夯' };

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
];

export function scenariosFor(game) {
  return SCENARIOS.filter((s) => s.game === game);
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
    return scn.game === 'xiangqi' ? 'red' : 'black';
  }
  function aiColor(scn) {
    return scn.game === 'xiangqi' ? 'black' : 'white';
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
      next.textContent = idx >= 0 && idx < list.length - 1 ? '下一个情景 →' : '完成，返回列表';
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
      completeScenario(byPlayer ? '你赢了！目标达成。' : '你赢了！目标达成。');
    } else if (st.winner === 'draw') {
      failScenario('和棋了，目标没有达成——点“重新开始”再试一次。');
    } else {
      failScenario('电脑赢了，目标没有达成——点“重新开始”再试一次。');
    }
    return true;
  }

  function runCheck(fn, ctx) {
    if (!scenario || typeof fn !== 'function') return false;
    let r = {};
    try { r = fn(ctx) || {}; } catch (e) { r = {}; }
    if (r.done) { completeScenario(r.msg || '目标达成！'); return true; }
    if (r.fail) { failScenario(r.msg || '失败了，点“重新开始”再试一次。'); return true; }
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
    }, 350);
  }

  // 象棋：点选棋子 → 再点目标点，合成一个着法
  function xiangqiMoveFromClick(x, y) {
    const p = state.board[y * 9 + x];
    const myColor = 'red'; // 情景里始终执红
    if (selected) {
      if (selected.x === x && selected.y === y) return { action: 'deselect' };
      if (p && p.c === myColor) return { action: 'select', point: { x, y } };
      return { action: 'move', move: { from: [selected.x, selected.y], to: [x, y] } };
    }
    if (p && p.c === myColor) return { action: 'select', point: { x, y } };
    return { action: 'none' };
  }

  function handlePoint(x, y) {
    if (!scenario || !mod || over) return;
    if (state.turn !== playerColor(scenario)) {
      feedback('还没轮到你，等电脑走完。', 'bad');
      return;
    }
    let move;
    if (scenario.game === 'xiangqi') {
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
        syncBoard({ hints: [] });
        return;
      }
      if (act.action === 'none') {
        feedback('先点一枚自己的红子。', 'bad');
        return;
      }
      move = act.move;
    } else {
      move = { x, y };
    }

    const legal = mod.legalMoves(state);
    if (!moveInList(move, legal)) {
      sound.play('error');
      feedback('这步不合法，再想想。', 'bad');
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
    maybeAiMove();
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
    const wrap = el(`<div class="tut-lesson">
      <h3>${scenario.title}</h3>
      <div class="tut-intro">${scenario.intro}</div>
      <p class="tut-hint"><b>${scenario.goal}</b>（对手：电脑·${AI_LEVEL_NAMES[scenario.level || 3] || scenario.level}档）</p>
      <div class="tut-board-wrap"><canvas class="tut-canvas"></canvas></div>
      <p class="tut-hint">${scenario.hint}</p>
      <div class="tut-feedback"></div>
      <div class="tut-actions">
        <button class="btn scn-show-hint">看提示</button>
        <button class="btn scn-restart">重新开始</button>
        <button class="btn primary scn-next" hidden>下一个情景 →</button>
      </div>
    </div>`);
    container.appendChild(wrap);

    try {
      mod = await loadShared(game);
    } catch (e) {
      wrap.querySelector('.tut-intro').innerHTML =
        `<p class="tut-error">棋类逻辑模块尚未就绪（./shared/${game}.js 加载失败），情景暂时无法运行。</p>`;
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

    wrap.querySelector('.scn-restart').addEventListener('click', () => {
      resetScenario();
    });
    wrap.querySelector('.scn-show-hint').addEventListener('click', () => {
      feedback(scenario.hint, null);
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
