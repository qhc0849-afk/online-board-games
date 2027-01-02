// boards.js —— Canvas 渲染器（DPR 适配、鼠标+触摸、落子/走子/提子动画）
// 本模块只负责“画”和“点到了哪个格子/交叉点”，规则判定一律由 shared/* 或调用方负责。
//
// meta 扩展字段（均可选，旧调用不传不受影响）：
//   movable: 飞行棋可移动飞机 [{x,y}]（也可带 {plane,color}，命中更准）
//   winLine: 终局连线 [{x,y}] 或 [[x,y],...]（五子棋 5 子 / 井字棋 3 子）；
//            传入后自动播约 0.9s 轨迹动画（同线重复传不重播），播完保持全亮。
//   winLineProgress: 0..1，传了则由调用方驱动进度（不自动播）；不传则内部动画。
// 实例方法：animateWinLine(winLine, {duration}) -> Promise（播完/跳过时 resolve），
//           skipWinLine() 立即画满；createBoard opts.onWinLineDone 播完回调。
// onPoint(x, y, hit)：飞行棋命中可移动飞机时第三参 hit={plane,color,id,candidates}，
//            旧调用只取前两参完全兼容；要用“点中哪架”请读 hit.plane。
// 交叉点棋：五子棋/围棋/象棋；格子棋：国际象棋（8×8）、井字棋（3×3）；
// 飞行棋：15×15 轨道棋盘（红/黄双人）；跳棋：中国跳棋六角星（轴向坐标 q,r）。

export const CELL_GAMES = { chess: 8, tictactoe: 3, ludo: 15 };

// ---------- 中国跳棋六角星几何（轴向坐标，121 格） ----------
// 白营地在上（r<=-5 的三角），黑营地在下（r>=5），其余四角为彩色三角。
export const CHECKERS_TRIANGLES = (() => {
  const top = [];
  for (let r = -8; r <= -5; r++) {
    for (let q = -8; q <= 8; q++) {
      if (q <= 4 && q + r >= -4) top.push([q, r]);
    }
  }
  const rot = ([q, r]) => [-r, q + r];
  const tris = [];
  let cur = top;
  for (let i = 0; i < 6; i++) {
    tris.push(cur);
    cur = cur.map(rot);
  }
  return tris; // [0]=白营地(上) [3]=黑营地(下)，顺序绕中心
})();
export const CHECKERS_CELLS = (() => {
  const cells = [];
  for (let q = -8; q <= 8; q++) {
    for (let r = -8; r <= 8; r++) {
      if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) <= 4) cells.push([q, r]);
    }
  }
  for (const tri of CHECKERS_TRIANGLES) cells.push(...tri);
  return cells; // 61 + 60 = 121
})();

// ---------- 飞行棋棋盘几何（15×15，红基地左上、黄基地右下） ----------
// 公共轨道 52 格，绝对位置 0 = 红方入口 (1,6)，26 = 黄方入口 (13,8)。
export const LUDO_TRACK_XY = (() => {
  const path = [];
  const seg = (x0, y0, x1, y1) => {
    const dx = Math.sign(x1 - x0), dy = Math.sign(y1 - y0);
    let x = x0, y = y0;
    path.push([x, y]);
    while (x !== x1 || y !== y1) { x += dx; y += dy; path.push([x, y]); }
  };
  seg(1, 6, 5, 6); seg(6, 5, 6, 0); seg(7, 0, 8, 0); seg(8, 1, 8, 5);
  seg(9, 6, 14, 6); seg(14, 7, 14, 8); seg(13, 8, 9, 8); seg(8, 9, 8, 14);
  seg(7, 14, 6, 14); seg(6, 13, 6, 9); seg(5, 8, 0, 8); seg(0, 7, 0, 6);
  return path; // 52 格
})();
const LUDO_BASE_XY = {
  red: [[1.5, 1.5], [3.5, 1.5], [1.5, 3.5], [3.5, 3.5]],
  yellow: [[10.5, 10.5], [12.5, 10.5], [10.5, 12.5], [12.5, 12.5]],
};
const LUDO_HOME_XY = {
  red: [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
  yellow: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]],
};
const LUDO_FINISH_XY = {
  red: [[6.15, 6.15], [6.85, 6.15], [6.15, 6.85], [6.85, 6.85]],
  yellow: [[7.15, 7.15], [7.85, 7.15], [7.15, 7.85], [7.85, 7.85]],
};
const LUDO_START_OFFSET = { red: 0, yellow: 26 };

/** 飞行棋飞机进度 -> 棋盘格坐标 {x,y}（基地/终点为小数坐标）。 */
export function ludoPlaneXY(color, progress, planeIdx = 0) {
  if (progress < 0) {
    const [x, y] = LUDO_BASE_XY[color][planeIdx % 4];
    return { x, y };
  }
  if (progress >= 56) {
    const [x, y] = LUDO_FINISH_XY[color][planeIdx % 4];
    return { x, y };
  }
  if (progress >= 51) {
    const [x, y] = LUDO_HOME_XY[color][progress - 51];
    return { x, y };
  }
  const abs = (LUDO_START_OFFSET[color] + progress) % 52;
  const [x, y] = LUDO_TRACK_XY[abs];
  return { x, y };
}

// ---------- 棋盘状态归一化 ----------
// 返回 { pieces: [{x, y, color: 'black'|'white'|'red', piece?: {t,c}}], turn }
// 兼容 shared 模块几种可能的状态形状：
//   - 象棋：state.board 为长度 90 数组，元素 null 或 { t, c }
//   - 围棋：state.board 为 Uint8Array/number[]，0 空 1 黑 2 白，state.size
//   - 五子棋：state.board 为 15x15 扁平或二维数组（1 黑 2 白），
//     或 state.stones [{x,y,color}]，或从 state.history/moves 推导
export function normalizeBoard(game, state) {
  const pieces = [];
  if (!state) return { pieces, turn: null };
  if (game === 'chess') {
    const b = state.board || [];
    for (let i = 0; i < 64; i++) {
      const p = b[i];
      if (p) pieces.push({ x: i % 8, y: Math.floor(i / 8), color: p.c, piece: p });
    }
  } else if (game === 'checkers') {
    // 中国跳棋：state.pieces = { black: [[q,r]×10], white: [[q,r]×10] }
    for (const color of ['black', 'white']) {
      const arr = (state.pieces && state.pieces[color]) || [];
      for (const [q, r] of arr) pieces.push({ x: q, y: r, color, piece: { c: color } });
    }
  } else if (game === 'tictactoe') {
    const b = state.board || [];
    for (let i = 0; i < 9; i++) {
      if (b[i] === 1) pieces.push({ x: i % 3, y: Math.floor(i / 3), color: 'black' });
      else if (b[i] === 2) pieces.push({ x: i % 3, y: Math.floor(i / 3), color: 'white' });
    }
  } else if (game === 'ludo') {
    for (const color of ['red', 'yellow']) {
      const planes = (state.planes && state.planes[color]) || [];
      planes.forEach((progress, i) => {
        const { x, y } = ludoPlaneXY(color, progress, i);
        pieces.push({ x, y, color, plane: i, progress, id: `${color}-${i}` });
      });
    }
    // 同格多架飞机错开一点，免得完全重叠看不见
    const seen = new Map();
    for (const p of pieces) {
      const key = p.x + ',' + p.y;
      const n = seen.get(key) || 0;
      seen.set(key, n + 1);
      if (n > 0 && Number.isInteger(p.x)) {
        p.x += (n % 2 === 0 ? -0.18 : 0.18);
        p.y += (n < 2 ? -0.18 : 0.18);
      }
    }
  } else if (game === 'xiangqi') {
    const b = state.board || [];
    for (let i = 0; i < 90; i++) {
      const p = b[i];
      if (p) pieces.push({ x: i % 9, y: Math.floor(i / 9), color: p.c, piece: p });
    }
  } else {
    // 五子棋：逻辑侧以后可能支持 createGame({ size })（9/13/15），
    // 棋盘大小跟 state.size 走；当前逻辑固定 15 路时 state.size 为空， fallback 15。
    const size = game === 'gomoku' ? (state.size || 15) : (state.size || 9);
    const b = state.board;
    if (Array.isArray(b) || (b && typeof b.length === 'number')) {
      const flat = Array.isArray(b) && Array.isArray(b[0]) ? b.flat() : b;
      for (let i = 0; i < size * size && i < flat.length; i++) {
        const v = flat[i];
        if (v === 1 || v === 'black') pieces.push({ x: i % size, y: Math.floor(i / size), color: 'black' });
        else if (v === 2 || v === 'white') pieces.push({ x: i % size, y: Math.floor(i / size), color: 'white' });
      }
    } else if (Array.isArray(state.stones)) {
      for (const s of state.stones) pieces.push({ x: s.x, y: s.y, color: s.color });
    } else if (Array.isArray(state.history)) {
      state.history.forEach((m, i) => {
        if (m && typeof m.x === 'number') {
          pieces.push({ x: m.x, y: m.y, color: i % 2 === 0 ? 'black' : 'white' });
        }
      });
    }
  }
  const turn = state.turn || state.current || state.side || null;
  return { pieces, turn };
}

const XIANGQI_CHAR = {
  red: { R: '车', N: '马', B: '相', A: '仕', K: '帅', C: '炮', P: '兵' },
  black: { R: '车', N: '马', B: '象', A: '士', K: '将', C: '炮', P: '卒' },
};

/** 归一化终局连线：兼容 [{x,y}] 与 [[x,y]]，不足 2 点返回 null。 */
export function normalizeWinLine(winLine) {
  if (!Array.isArray(winLine) || winLine.length < 2) return null;
  const pts = [];
  for (const p of winLine) {
    const x = Array.isArray(p) ? p[0] : p && p.x;
    const y = Array.isArray(p) ? p[1] : p && p.y;
    if (typeof x !== 'number' || typeof y !== 'number') return null;
    pts.push({ x, y });
  }
  return pts;
}

export const WINLINE_DURATION = 900; // 终局连线轨迹动画时长（ms）

function prefersReducedMotion() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
function easeInOut(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

export function createBoard(canvas, opts = {}) {
  let ctx = canvas.getContext('2d'); // let：画静态层缓存时临时切到离屏 ctx
  const game = opts.game || 'gomoku';
  let size = opts.size || (game === 'gomoku' ? 15 : 9); // 围棋 9/13/19，象棋固定 9 列
  let currentGame = game;
  let pieces = []; // 归一化后的棋子
  let meta = {
    lastMove: null, // {x,y} 或象棋 {from:[x,y], to:[x,y]}
    selected: null, // {x,y}
    hints: [], // [{x,y}]
    suggest: null, // [{x,y}] AI 指点推荐点（金色呼吸圈，人机模式）
    myTurn: false,
    interactive: false,
    hover: null,
    pending: null, // 乐观落子：{x, y, color, piece?}，服务端确认前半透明显示
    movable: null, // 飞行棋可移动飞机 [{x,y,plane?,color?}]
    winLine: null, // 终局连线 [{x,y}] | [[x,y]]（五子棋/井字棋）
    winLineProgress: null, // 0..1 外部驱动进度；null=内部自动动画
    flip: false, // 本地双人翻转视角（整盘旋转180度，点按坐标同步反转）
  };
  let anims = []; // {kind:'spawn'|'slide'|'fade', ...}
  let rafId = 0;
  let loopRunning = false;
  let staticCanvas = null; // 静态盘面离屏缓存（呼吸光效每帧只重画动态层，防卡顿）
  let lastLoopRender = 0;
  let tapFlash = null; // 飞行棋点中飞机即时反馈 {id,x,y,t0}
  let lastLudoTap = null; // 重叠飞机轮换选择 {key,index,t}
  let winAnim = null; // {key,points,t0,dur,external,progress,done,resolve,notified}
  let dpr = 1;
  let layout = null; // {pad, cell, w, h, ox, oy, cols, rows}
  let hoverPoint = null;

  const onPoint = typeof opts.onPoint === 'function' ? opts.onPoint : () => {};
  const onHover = typeof opts.onHover === 'function' ? opts.onHover : () => {};
  const onWinLineDone = typeof opts.onWinLineDone === 'function' ? opts.onWinLineDone : null;

  // ---------- 布局 ----------
  function isCellGame() { return currentGame in CELL_GAMES; }

  function computeLayout() {
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(240, rect.width || 320);
    if (currentGame === 'checkers') {
      // 六角星：横向跨度约 20.8u，纵向 24u（u 为轴向单位）
      const u = cssW / 23;
      const h = u * 25.8;
      layout = { pad: 0, cell: u * 1.9, u, w: cssW, h, cols: 17, rows: 17, ox: 0, oy: 0, cx: cssW / 2, cy: h / 2 };
    } else if (isCellGame()) {
      const n = CELL_GAMES[currentGame];
      const cell = cssW / n;
      layout = { pad: 0, cell, w: cssW, h: cssW, cols: n, rows: n, ox: 0, oy: 0 };
    } else {
      const cols = currentGame === 'xiangqi' ? 9 : size;
      const rows = currentGame === 'xiangqi' ? 10 : size;
      const pad = Math.max(18, Math.round(cssW * 0.055));
      const cell = (cssW - pad * 2) / (cols - 1);
      const cssH = pad * 2 + cell * (rows - 1);
      layout = { pad, cell, w: cssW, h: cssH, cols, rows, ox: pad, oy: pad };
    }
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    staticCanvas = null; // 布局/DPR 变了，静态盘面缓存失效
    canvas.width = Math.round(layout.w * dpr);
    canvas.height = Math.round(layout.h * dpr);
    canvas.style.height = layout.h + 'px';
  }

  function pointToPixel(x, y) {
    if (currentGame === 'checkers') {
      return {
        px: layout.cx + Math.sqrt(3) * layout.u * (x + y / 2),
        py: layout.cy + 1.5 * layout.u * y,
      };
    }
    if (isCellGame()) {
      return { px: (x + 0.5) * layout.cell, py: (y + 0.5) * layout.cell };
    }
    return { px: layout.ox + x * layout.cell, py: layout.oy + y * layout.cell };
  }

  // 客户端坐标 -> 布局坐标。canvas 显示尺寸可能被 CSS 缩放得与 layout 不一致，
  // 必须按 rect 比例换算，否则点位整体偏移（小屏/缩放时“点不上”的一大来源）。
  function eventToLayout(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const sx = rect.width ? layout.w / rect.width : 1;
    const sy = rect.height ? layout.h / rect.height : 1;
    const px = (clientX - rect.left) * sx, py = (clientY - rect.top) * sy;
    return meta.flip ? { px: layout.w - px, py: layout.h - py } : { px, py };
  }

  function pixelToPoint(clientX, clientY) {
    const { px, py } = eventToLayout(clientX, clientY);
    if (currentGame === 'checkers') {
      let best = null;
      let bestD = layout.u * 0.95;
      for (const [q, r] of CHECKERS_CELLS) {
        const c = pointToPixel(q, r);
        const d = Math.hypot(c.px - px, c.py - py);
        if (d < bestD) { bestD = d; best = { x: q, y: r }; }
      }
      return best;
    }
    if (isCellGame()) {
      const ix = Math.floor(px / layout.cell);
      const iy = Math.floor(py / layout.cell);
      if (ix < 0 || iy < 0 || ix >= layout.cols || iy >= layout.rows) return null;
      return { x: ix, y: iy };
    }
    const x = (px - layout.ox) / layout.cell;
    const y = (py - layout.oy) / layout.cell;
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= layout.cols || iy >= layout.rows) return null;
    if (Math.abs(x - ix) > 0.45 || Math.abs(y - iy) > 0.45) return null;
    return { x: ix, y: iy };
  }

  // ---------- 终局连线动画状态机 ----------
  function winAnimActive() { return !!(winAnim && !winAnim.done && !winAnim.external); }
  function tapFlashActive() { return !!(tapFlash && performance.now() - tapFlash.t0 < 300); }

  function finishWinAnim(notify = true) {
    if (!winAnim || winAnim.done) return;
    winAnim.done = true;
    winAnim.progress = 1;
    meta.winLineProgress = 1;
    if (winAnim.resolve) { const r = winAnim.resolve; winAnim.resolve = null; r(1); }
    if (notify && !winAnim.notified) {
      winAnim.notified = true;
      if (onWinLineDone) { try { onWinLineDone(); } catch (e) { /* 回调异常不拖垮渲染 */ } }
    }
  }

  function startWinAnim(points, dur = WINLINE_DURATION) {
    if (winAnim && winAnim.resolve) { const r = winAnim.resolve; winAnim.resolve = null; r(1); }
    const key = points.map((p) => p.x + ',' + p.y).join('|');
    // 尊重 prefers-reduced-motion（或 duration<=0）：直接画满，Promise 立即 resolve。
    if (prefersReducedMotion() || !(dur > 0)) {
      winAnim = { key, points, external: false, progress: 1, done: true, resolve: null, notified: false };
      meta.winLineProgress = 1;
      finishWinAnim();
      return Promise.resolve(1);
    }
    let resolveFn = null;
    const promise = new Promise((res) => { resolveFn = res; });
    winAnim = {
      key, points, t0: performance.now(), dur,
      external: false, progress: 0, done: false, resolve: resolveFn, notified: false,
    };
    meta.winLineProgress = 0;
    return promise;
  }

  // meta.winLine / winLineProgress 变化时同步动画：
  // - 传了 winLineProgress 数值 -> 外部驱动，不自动播；
  // - 只传 winLine 且是新线 -> 自动播 0.9s；同线重复传（syncBoard 每帧都传）不重播；
  // - winLine 置空 -> 清除并 resolve 待播 Promise。
  function syncWinLineFromMeta(progress, hadProgress) {
    const points = normalizeWinLine(meta.winLine);
    if (!points) {
      if (winAnim && winAnim.resolve) { const r = winAnim.resolve; winAnim.resolve = null; r(1); }
      winAnim = null;
      return;
    }
    const key = points.map((p) => p.x + ',' + p.y).join('|');
    if (hadProgress && typeof progress === 'number') {
      const p = clamp(progress, 0, 1);
      if (!winAnim || winAnim.key !== key) {
        winAnim = { key, points, external: true, progress: p, done: false, resolve: null, notified: false };
      } else {
        winAnim.points = points;
        winAnim.external = true;
        winAnim.progress = p;
      }
      if (p >= 1) finishWinAnim();
      return;
    }
    if (winAnim && winAnim.key === key) { winAnim.points = points; return; }
    startWinAnim(points, WINLINE_DURATION);
  }

  function applyMeta(patch = {}) {
    const hadWin = Object.prototype.hasOwnProperty.call(patch, 'winLine');
    const hadProgress = Object.prototype.hasOwnProperty.call(patch, 'winLineProgress');
    Object.assign(meta, patch);
    if (hadWin || hadProgress) syncWinLineFromMeta(patch.winLineProgress, hadProgress);
  }

  function winLineProgressNow(now) {
    if (!winAnim) {
      return typeof meta.winLineProgress === 'number' ? clamp(meta.winLineProgress, 0, 1) : 1;
    }
    if (winAnim.external || winAnim.done) return clamp(winAnim.progress ?? 1, 0, 1);
    const t = (now - winAnim.t0) / winAnim.dur;
    if (t >= 1) { finishWinAnim(); return 1; }
    winAnim.progress = easeInOut(clamp(t, 0, 1));
    meta.winLineProgress = winAnim.progress;
    return winAnim.progress;
  }

  /** 显式播放终局连线动画，返回 Promise（播完/跳过/被新线取代时 resolve(1)）。 */
  function animateWinLine(winLine, opts2 = {}) {
    const points = normalizeWinLine(winLine || meta.winLine);
    if (!points) return Promise.resolve(0);
    meta.winLine = points;
    const promise = startWinAnim(points, opts2.duration ?? WINLINE_DURATION);
    requestRender();
    return promise;
  }

  /** 跳过动画直接画满（也 resolve animateWinLine 的 Promise）。 */
  function skipWinLine() {
    if (winAnim) { winAnim.external = false; finishWinAnim(); }
    requestRender();
    return 1;
  }

  // ---------- 动画循环 ----------
  function needsLoop() {
    return anims.length > 0 || meta.myTurn || winAnimActive() || tapFlashActive()
      || (meta.suggest && meta.suggest.length > 0)
      || (meta.movable && meta.movable.length > 0);
  }

  function startLoop() {
    if (loopRunning) return;
    loopRunning = true;
    const tick = (ts) => {
      // 只有呼吸光效（myTurn/可移动/指点）时限到约 25fps：
      // 旧版 myTurn 期间 60fps 全屏重绘（含大量 shadowBlur/渐变/文字），
      // 低端机上主线程被占满，点击排队 -> “点飞机总是卡”。
      const onlyBreathing = anims.length === 0 && !winAnimActive() && !tapFlashActive();
      if (!onlyBreathing || ts - lastLoopRender >= 40) {
        lastLoopRender = ts;
        render();
      }
      if (needsLoop()) {
        rafId = requestAnimationFrame(tick);
      } else {
        loopRunning = false;
      }
    };
    rafId = requestAnimationFrame(tick);
  }

  function requestRender() {
    if (loopRunning) return;
    render();
    if (needsLoop()) startLoop();
  }

  // ---------- 状态更新（含动画差分） ----------
  function setState(state, newMeta = {}) {
    applyMeta(newMeta);
    const { pieces: next } = normalizeBoard(currentGame, state);
    // 飞行棋按飞机 id 差分（同格多架、同色多架都不能按位置比）
    if (currentGame === 'ludo') {
      const prevById = new Map(pieces.map((p) => [p.id, p]));
      const now2 = performance.now();
      for (const a of next) {
        const prev = prevById.get(a.id);
        if (prev && (prev.x !== a.x || prev.y !== a.y)) {
          // 同一架飞机已有未播完的滑动：从当前视觉位置续滑并替换旧动画。
          // 旧版直接叠加两条 slide，同一架飞机会画出两个重影，且位置跳变，
          // 看着像卡住、点视觉位置也对不上逻辑位置。
          const from = pieceVisualPos(prev, now2);
          anims = anims.filter((an) => !(an.kind === 'slide' && an.piece.id === a.id));
          const dist = Math.hypot(a.x - from.x, a.y - from.y);
          anims.push({
            kind: 'slide', piece: a, from,
            to: { x: a.x, y: a.y }, t0: now2,
            dur: clamp(160 + dist * 30, 200, 340), // 比旧版固定 380ms 短，锁定感更弱
          });
        }
      }
      anims = anims.filter((a) => now2 - a.t0 < a.dur + 50);
      pieces = next;
      requestRender();
      return;
    }
    const key = (p) => p.x + ',' + p.y;
    const prevMap = new Map(pieces.map((p) => [key(p), p]));
    const nextMap = new Map(next.map((p) => [key(p), p]));
    const now = performance.now();

    // 消失的棋子：提子/吃子 → 淡出；走子 → 滑动
    const removed = pieces.filter((p) => !nextMap.has(key(p)));
    const added = next.filter((p) => !prevMap.has(key(p)));
    const usedRemoved = new Set();
    for (const a of added) {
      // 象棋/国际象棋/跳棋走子：同色同类棋子从别处消失 → 滑动
      if ((currentGame === 'xiangqi' || currentGame === 'chess' || currentGame === 'checkers') && a.piece) {
        const mover = removed.find(
          (r) => !usedRemoved.has(r) && r.piece && r.piece.t === a.piece.t && r.piece.c === a.piece.c
        );
        if (mover) {
          usedRemoved.add(mover);
          anims.push({ kind: 'slide', piece: a, from: { x: mover.x, y: mover.y }, to: { x: a.x, y: a.y }, t0: now, dur: 220 });
          continue;
        }
      }
      anims.push({ kind: 'spawn', piece: a, t0: now, dur: 180 });
    }
    for (const r of removed) {
      if (usedRemoved.has(r)) continue;
      // 被吃子的位置若同时有新子落下（吃子），仍画淡出残影
      anims.push({ kind: 'fade', piece: r, t0: now, dur: 320 });
    }
    // 清理过期动画（防止堆积）
    anims = anims.filter((a) => now - a.t0 < a.dur + 50);
    pieces = next;
    requestRender();
  }

  function setMeta(patch) {
    applyMeta(patch);
    requestRender();
  }

  // 棋子当前视觉位置（滑动动画中为插值位置，否则逻辑位置）。
  // 飞行棋命中/光晕都按视觉位置算：动画期间点眼睛看到的飞机也能中，不吞点击。
  function pieceVisualPos(p, now = performance.now()) {
    if (p.id) {
      const a = anims.find((an) => an.kind === 'slide' && an.piece.id === p.id);
      if (a) {
        const t = easeInOut(clamp((now - a.t0) / a.dur, 0, 1));
        return { x: a.from.x + (a.to.x - a.from.x) * t, y: a.from.y + (a.to.y - a.from.y) * t };
      }
    }
    return { x: p.x, y: p.y };
  }

  // 该飞机是否在 meta.movable 里（带 plane/color 时精确匹配，否则按坐标邻近匹配；
  // 同格错开绘制的偏移最大约 0.25 格，容差 0.4 格）。
  function isMovablePiece(p) {
    if (!meta.movable || !meta.movable.length) return false;
    return meta.movable.some((m) => m && (typeof m.plane === 'number'
      ? p.plane === m.plane && (!m.color || p.color === m.color)
      : Math.hypot(p.x - m.x, p.y - m.y) < 0.4));
  }

  // ---------- 绘制 ----------
  function drawWoodBackground() {
    const g = ctx.createLinearGradient(0, 0, layout.w, layout.h);
    g.addColorStop(0, '#9a6b35');
    g.addColorStop(0.5, '#8a5a28');
    g.addColorStop(1, '#7a4e22');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, layout.w, layout.h);
    // 木纹
    ctx.save();
    ctx.globalAlpha = 0.08;
    ctx.strokeStyle = '#5d3a17';
    ctx.lineWidth = 1;
    for (let i = 0; i < 7; i++) {
      const y = ((i + 0.5) / 7) * layout.h + Math.sin(i * 2.3) * 6;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(layout.w * 0.3, y + 8, layout.w * 0.7, y - 8, layout.w, y + 4);
      ctx.stroke();
    }
    ctx.restore();
    // 内框
    ctx.strokeStyle = 'rgba(40,22,8,0.85)';
    ctx.lineWidth = 2;
    ctx.strokeRect(3, 3, layout.w - 6, layout.h - 6);
  }

  function drawGrid() {
    const { pad, cell, cols, rows, ox, oy } = layout;
    ctx.strokeStyle = '#3a2410';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let i = 0; i < cols; i++) {
      const x = ox + i * cell;
      if (currentGame === 'xiangqi') {
        // 象棋：竖线在楚河处断开（中间两行之间不断的是边线）
        ctx.moveTo(x, oy);
        ctx.lineTo(x, oy + 4 * cell);
        ctx.moveTo(x, oy + 5 * cell);
        ctx.lineTo(x, oy + 9 * cell);
        // 左右边线贯通
        if (i === 0 || i === cols - 1) {
          ctx.moveTo(x, oy + 4 * cell);
          ctx.lineTo(x, oy + 5 * cell);
        }
      } else {
        ctx.moveTo(x, oy);
        ctx.lineTo(x, oy + (rows - 1) * cell);
      }
    }
    for (let j = 0; j < rows; j++) {
      const y = oy + j * cell;
      ctx.moveTo(ox, y);
      ctx.lineTo(ox + (cols - 1) * cell, y);
    }
    ctx.stroke();

    if (currentGame === 'xiangqi') {
      // 九宫斜线
      ctx.beginPath();
      const x1 = ox + 3 * cell, x2 = ox + 5 * cell;
      ctx.moveTo(x1, oy); ctx.lineTo(x2, oy + 2 * cell);
      ctx.moveTo(x2, oy); ctx.lineTo(x1, oy + 2 * cell);
      ctx.moveTo(x1, oy + 7 * cell); ctx.lineTo(x2, oy + 9 * cell);
      ctx.moveTo(x2, oy + 7 * cell); ctx.lineTo(x1, oy + 9 * cell);
      ctx.stroke();
      // 炮位 / 兵位角标
      const marks = [[1, 2], [7, 2], [1, 7], [7, 7], [0, 3], [2, 3], [4, 3], [6, 3], [8, 3], [0, 6], [2, 6], [4, 6], [6, 6], [8, 6]];
      drawPositionMarks(marks);
      // 楚河汉界
      ctx.fillStyle = 'rgba(58,36,16,0.9)';
      ctx.font = `bold ${Math.max(13, cell * 0.42)}px serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('楚 河', ox + 2 * cell, oy + 4.5 * cell);
      ctx.fillText('汉 界', ox + 6 * cell, oy + 4.5 * cell);
    } else {
      // 星位
      const stars = currentGame === 'gomoku'
        ? [[3, 3], [3, 11], [11, 3], [11, 11], [7, 7]]
        : size === 9 ? [[2, 2], [2, 6], [6, 2], [6, 6], [4, 4]]
        : size === 13 ? [[3, 3], [3, 9], [9, 3], [9, 9], [6, 6]]
        : [[3, 3], [3, 9], [3, 15], [9, 3], [9, 9], [9, 15], [15, 3], [15, 9], [15, 15]];
      ctx.fillStyle = '#3a2410';
      for (const [sx, sy] of stars) {
        const { px, py } = pointToPixel(sx, sy);
        ctx.beginPath();
        ctx.arc(px, py, Math.max(2.5, cell * 0.09), 0, Math.PI * 2);
        ctx.fill();
      }
      // 边路坐标小字
      ctx.fillStyle = 'rgba(58,36,16,0.75)';
      ctx.font = `${Math.max(9, cell * 0.26)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < cols; i++) {
        const { px } = pointToPixel(i, 0);
        ctx.fillText(String.fromCharCode(65 + i), px, layout.h - pad / 2 - 1);
      }
    }
  }

  function drawPositionMarks(marks) {
    const gap = layout.cell * 0.12;
    const len = layout.cell * 0.14;
    ctx.strokeStyle = '#3a2410';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (const [mx, my] of marks) {
      const { px, py } = pointToPixel(mx, my);
      const dirs = [
        [-1, -1], [1, -1], [-1, 1], [1, 1],
      ];
      for (const [dx, dy] of dirs) {
        // 贴边位置只画棋盘内侧的角
        if (mx === 0 && dx < 0) continue;
        if (mx === 8 && dx > 0) continue;
        ctx.moveTo(px + dx * gap, py + dy * gap);
        ctx.lineTo(px + dx * (gap + len), py + dy * gap);
        ctx.moveTo(px + dx * gap, py + dy * gap);
        ctx.lineTo(px + dx * gap, py + dy * (gap + len));
      }
    }
    ctx.stroke();
  }

  function drawStone(x, y, color, scale = 1, alpha = 1) {
    const { px, py } = pointToPixel(x, y);
    const r = layout.cell * 0.46 * scale;
    if (r <= 0) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = r * 0.35;
    ctx.shadowOffsetY = r * 0.12;
    const g = ctx.createRadialGradient(px - r * 0.35, py - r * 0.4, r * 0.15, px, py, r);
    if (color === 'black') {
      g.addColorStop(0, '#5a5a5a');
      g.addColorStop(0.55, '#232323');
      g.addColorStop(1, '#000000');
    } else {
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.7, '#f0ead8');
      g.addColorStop(1, '#cfc4a8');
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawXiangqiPiece(x, y, piece, scale = 1, alpha = 1) {
    const { px, py } = pointToPixel(x, y);
    const r = layout.cell * 0.46 * scale;
    if (r <= 0) return;
    const isRed = piece.c === 'red';
    const main = isRed ? '#b3271e' : '#1d1d1f';
    const light = isRed ? '#d94b3c' : '#4a4a4d';
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = r * 0.3;
    ctx.shadowOffsetY = r * 0.1;
    const g = ctx.createRadialGradient(px - r * 0.35, py - r * 0.4, r * 0.15, px, py, r);
    g.addColorStop(0, '#f7e8c8');
    g.addColorStop(0.75, '#eed9a8');
    g.addColorStop(1, '#d9b878');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = main;
    ctx.lineWidth = Math.max(1.5, r * 0.09);
    ctx.beginPath();
    ctx.arc(px, py, r * 0.8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = main;
    ctx.font = `bold ${r * 1.05}px "Noto Serif SC", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const ch = (XIANGQI_CHAR[piece.c] || XIANGQI_CHAR.red)[piece.t] || piece.t;
    ctx.fillText(ch, px, py + r * 0.04);
    ctx.restore();
    void light;
  }

  // ---------- 格子棋盘面 ----------
  function drawCellBoard() {
    const { cell } = layout;
    if (currentGame === 'chess') {
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          ctx.fillStyle = (x + y) % 2 === 0 ? '#eed9a8' : '#9a6b35';
          ctx.fillRect(x * cell, y * cell, cell + 1, cell + 1);
        }
      }
      if (currentGame === 'chess') {
        ctx.font = `${Math.max(9, cell * 0.24)}px sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        for (let i = 0; i < 8; i++) {
          ctx.fillStyle = i % 2 === 0 ? '#9a6b35' : '#eed9a8';
          ctx.fillText(String(8 - i), 3, i * cell + 2);
          ctx.fillStyle = (7 + i) % 2 === 0 ? '#9a6b35' : '#eed9a8';
          ctx.fillText('abcdefgh'[i], i * cell + cell - cell * 0.24, 8 * cell - cell * 0.3);
        }
      }
    } else if (currentGame === 'tictactoe') {
      drawWoodBackground();
      ctx.strokeStyle = '#3a2410';
      ctx.lineWidth = Math.max(4, cell * 0.045);
      ctx.lineCap = 'round';
      for (let i = 1; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(i * cell, cell * 0.12);
        ctx.lineTo(i * cell, layout.h - cell * 0.12);
        ctx.moveTo(cell * 0.12, i * cell);
        ctx.lineTo(layout.w - cell * 0.12, i * cell);
        ctx.stroke();
      }
    } else if (currentGame === 'ludo') {
      drawLudoBoard();
    }
    ctx.strokeStyle = 'rgba(40,22,8,0.85)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, layout.w - 2, layout.h - 2);
  }

  function drawLudoBoard() {
    const { cell } = layout;
    ctx.fillStyle = '#f3e9d2';
    ctx.fillRect(0, 0, layout.w, layout.h);
    // 基地
    const base = (x0, y0, color) => {
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.24;
      ctx.fillRect(x0 * cell, y0 * cell, 6 * cell, 6 * cell);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(58,36,16,0.6)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x0 * cell + 3, y0 * cell + 3, 6 * cell - 6, 6 * cell - 6);
      for (const [bx, by] of [[1.5, 1.5], [3.5, 1.5], [1.5, 3.5], [3.5, 3.5]]) {
        const { px, py } = pointToPixel(x0 + bx, y0 + by);
        ctx.fillStyle = '#fffaf0';
        ctx.beginPath();
        ctx.arc(px, py, cell * 0.52, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.stroke();
      }
    };
    base(0, 0, '#c0392b');
    base(9, 9, '#d4a017');
    // 轨道格
    const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
    LUDO_TRACK_XY.forEach(([x, y], abs) => {
      let fill = '#fffaf0';
      if (abs % 4 === 0) fill = '#e8a49c'; // 红方同色跳格
      else if (abs % 4 === 2) fill = '#f2d98c'; // 黄方同色跳格
      ctx.fillStyle = fill;
      ctx.fillRect(x * cell, y * cell, cell, cell);
      ctx.strokeStyle = 'rgba(58,36,16,0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x * cell + 0.5, y * cell + 0.5, cell - 1, cell - 1);
      const { px, py } = pointToPixel(x, y);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (abs === 18 || abs === 44) {
        ctx.font = `${cell * 0.52}px sans-serif`;
        ctx.fillText('✈', px, py);
      } else if (SAFE.has(abs)) {
        ctx.fillStyle = 'rgba(58,36,16,0.55)';
        ctx.font = `${cell * 0.5}px sans-serif`;
        ctx.fillText('★', px, py);
      }
    });
    // 终点跑道
    for (const [color, cells, fill] of [
      ['red', LUDO_HOME_XY.red, '#c0392b'],
      ['yellow', LUDO_HOME_XY.yellow, '#d4a017'],
    ]) {
      for (const [x, y] of cells) {
        ctx.fillStyle = fill;
        ctx.globalAlpha = 0.75;
        ctx.fillRect(x * cell, y * cell, cell, cell);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = 'rgba(58,36,16,0.45)';
        ctx.strokeRect(x * cell + 0.5, y * cell + 0.5, cell - 1, cell - 1);
      }
      void color;
    }
    // 中心终点（红/黄对角三角）
    const cx = 7.5 * cell, cy = 7.5 * cell;
    ctx.fillStyle = '#c0392b';
    ctx.beginPath();
    ctx.moveTo(6 * cell, 6 * cell); ctx.lineTo(9 * cell, 6 * cell); ctx.lineTo(cx, cy);
    ctx.closePath(); ctx.globalAlpha = 0.8; ctx.fill(); ctx.globalAlpha = 1;
    ctx.fillStyle = '#d4a017';
    ctx.beginPath();
    ctx.moveTo(6 * cell, 9 * cell); ctx.lineTo(9 * cell, 9 * cell); ctx.lineTo(cx, cy);
    ctx.closePath(); ctx.globalAlpha = 0.8; ctx.fill(); ctx.globalAlpha = 1;
    ctx.fillStyle = '#fffaf0';
    ctx.font = `bold ${cell * 0.62}px serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('终', cx, cy);
  }

  function drawCheckersBoard() {
    drawWoodBackground();
    const u = layout.u;
    // 六角星底板：连通六个尖角的星形轮廓
    const tips = [[4, -8], [8, -4], [4, 4], [-4, 8], [-8, 4], [-4, -4]]
      .map(([q, r]) => pointToPixel(q, r));
    const inner = [[4, -4], [4, 0], [0, 4], [-4, 4], [-4, 0], [0, -4]]
      .map(([q, r]) => pointToPixel(q, r));
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const t = tips[i];
      const n = inner[i];
      if (i === 0) ctx.moveTo(t.px, t.py); else ctx.lineTo(t.px, t.py);
      ctx.lineTo(n.px, n.py);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(243, 233, 210, 0.92)';
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 4;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = 'rgba(58,36,16,0.7)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
    // 各三角底色：白营地浅、黑营地深、四角彩色
    const triFill = [
      'rgba(250,246,234,0.95)', 'rgba(192,57,43,0.30)', 'rgba(212,160,23,0.32)',
      'rgba(35,35,35,0.55)', 'rgba(39,116,174,0.30)', 'rgba(39,174,96,0.30)',
    ];
    CHECKERS_TRIANGLES.forEach((tri, i) => {
      ctx.fillStyle = triFill[i];
      for (const [q, r] of tri) {
        const { px, py } = pointToPixel(q, r);
        ctx.beginPath();
        ctx.arc(px, py, u * 0.86, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    // 孔位
    for (const [q, r] of CHECKERS_CELLS) {
      const { px, py } = pointToPixel(q, r);
      ctx.fillStyle = 'rgba(58,36,16,0.28)';
      ctx.beginPath();
      ctx.arc(px, py, u * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(58,36,16,0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(px, py, u * 0.78, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  const CHESS_GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
  function drawChessPiece(x, y, piece, scale = 1, alpha = 1) {
    const { px, py } = pointToPixel(x, y);
    const cell = layout.cell;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `${cell * 0.78 * scale}px "Segoe UI Symbol", "Noto Sans Symbols 2", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = cell * 0.08;
    ctx.shadowOffsetY = cell * 0.04;
    if (piece.c === 'white') {
      ctx.fillStyle = '#faf6ea';
      ctx.strokeStyle = '#2a1c08';
    } else {
      ctx.fillStyle = '#1d1d1f';
      ctx.strokeStyle = 'rgba(240,230,210,0.85)';
    }
    ctx.lineWidth = Math.max(1, cell * 0.02);
    const glyph = CHESS_GLYPH[piece.t] || '♟';
    ctx.fillText(glyph, px, py + cell * 0.03);
    ctx.strokeText(glyph, px, py + cell * 0.03);
    ctx.restore();
  }

  function drawCheckerPiece(x, y, piece, scale = 1, alpha = 1) {
    const { px, py } = pointToPixel(x, y);
    const r = layout.cell * 0.4 * scale;
    if (r <= 0) return;
    const isBlack = piece.c === 'black';
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = r * 0.3;
    ctx.shadowOffsetY = r * 0.1;
    const g = ctx.createRadialGradient(px - r * 0.35, py - r * 0.4, r * 0.15, px, py, r);
    if (isBlack) { g.addColorStop(0, '#5a5a5a'); g.addColorStop(0.6, '#232323'); g.addColorStop(1, '#000'); }
    else { g.addColorStop(0, '#ffffff'); g.addColorStop(0.7, '#f0ead8'); g.addColorStop(1, '#cfc4a8'); }
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = isBlack ? 'rgba(240,230,210,0.5)' : 'rgba(58,36,16,0.55)';
    ctx.lineWidth = Math.max(1.2, r * 0.08);
    ctx.beginPath(); ctx.arc(px, py, r * 0.72, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  function drawTictactoeMark(x, y, color, scale = 1, alpha = 1) {
    const { px, py } = pointToPixel(x, y);
    const r = layout.cell * 0.3 * scale;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineWidth = Math.max(5, layout.cell * 0.09);
    ctx.lineCap = 'round';
    if (color === 'black') {
      ctx.strokeStyle = '#1d1d1f';
      ctx.beginPath();
      ctx.moveTo(px - r, py - r); ctx.lineTo(px + r, py + r);
      ctx.moveTo(px + r, py - r); ctx.lineTo(px - r, py + r);
      ctx.stroke();
    } else {
      ctx.strokeStyle = '#b3271e';
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawPlane(p, scale = 1, alpha = 1, at = null) {
    const pos = at || p;
    const { px, py } = pointToPixel(pos.x, pos.y);
    const r = layout.cell * 0.42 * scale;
    if (r <= 0) return;
    const main = p.color === 'red' ? '#c0392b' : '#d4a017';
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = r * 0.3;
    ctx.shadowOffsetY = r * 0.1;
    ctx.fillStyle = main;
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#fffaf0';
    ctx.lineWidth = Math.max(1.2, r * 0.14);
    ctx.stroke();
    ctx.fillStyle = '#fffaf0';
    ctx.font = `${r * 1.15}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('✈', px, py + r * 0.06);
    ctx.restore();
  }

  function drawPiece(p, scale = 1, alpha = 1, at = null) {
    const pos = at || { x: p.x, y: p.y };
    if (currentGame === 'xiangqi') drawXiangqiPiece(pos.x, pos.y, p.piece, scale, alpha);
    else if (currentGame === 'chess') drawChessPiece(pos.x, pos.y, p.piece, scale, alpha);
    else if (currentGame === 'checkers') drawCheckerPiece(pos.x, pos.y, p.piece, scale, alpha);
    else if (currentGame === 'tictactoe') drawTictactoeMark(pos.x, pos.y, p.color, scale, alpha);
    else if (currentGame === 'ludo') drawPlane(p, scale, alpha, pos);
    else drawStone(pos.x, pos.y, p.color, scale, alpha);
  }

  function drawBoardBase() {
    if (currentGame === 'checkers') drawCheckersBoard();
    else if (isCellGame()) drawCellBoard();
    else { drawWoodBackground(); drawGrid(); }
  }

  // 静态盘面（木纹/格线/基地/轨道/文字）缓存到离屏 canvas，布局变化时失效。
  // 呼吸光效与滑动动画每帧只贴图 + 画动态层，避免全屏重绘占满主线程导致点击卡顿。
  function ensureStatic() {
    if (staticCanvas || typeof document === 'undefined') return staticCanvas;
    const c = document.createElement('canvas');
    c.width = Math.round(layout.w * dpr);
    c.height = Math.round(layout.h * dpr);
    const sctx = c.getContext('2d');
    if (!sctx) return null;
    sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const prev = ctx;
    ctx = sctx;
    try { drawBoardBase(); } finally { ctx = prev; }
    staticCanvas = c;
    return staticCanvas;
  }

  // 终局连线轨迹（五子棋 5 子 / 井字棋 3 子）：金色轨迹线穿过连线棋子，
  // 轨迹头扫到哪颗、哪颗就点亮金色光晕圈。progress 0..1（内部动画或外部驱动）。
  function drawWinLine(now) {
    if (currentGame !== 'gomoku' && currentGame !== 'tictactoe') return;
    const points = (winAnim && winAnim.points) || normalizeWinLine(meta.winLine);
    if (!points) return;
    const progress = winLineProgressNow(now);
    const cell = layout.cell;
    const pxPts = points.map((p) => pointToPixel(p.x, p.y));
    // 两端各延长约 0.35 格，轨迹穿出首尾棋子更好看
    const dir = { x: pxPts[pxPts.length - 1].px - pxPts[0].px, y: pxPts[pxPts.length - 1].py - pxPts[0].py };
    const dirLen = Math.hypot(dir.x, dir.y) || 1;
    const ext = cell * 0.35;
    const ux = dir.x / dirLen, uy = dir.y / dirLen;
    const line = [
      { px: pxPts[0].px - ux * ext, py: pxPts[0].py - uy * ext },
      ...pxPts,
      { px: pxPts[pxPts.length - 1].px + ux * ext, py: pxPts[pxPts.length - 1].py + uy * ext },
    ];
    const segLens = [];
    let total = 0;
    for (let i = 1; i < line.length; i++) {
      const l = Math.hypot(line[i].px - line[i - 1].px, line[i].py - line[i - 1].py);
      segLens.push(l);
      total += l;
    }
    // 每颗棋子在轨迹上的归一化位置（点亮阈值）
    const stoneAt = pxPts.map((_, i) => {
      let acc = 0;
      for (let s = 0; s <= i; s++) acc += segLens[s];
      return total ? acc / total : 1;
    });
    // 轨迹头位置
    let remain = progress * total;
    let head = line[line.length - 1];
    for (let i = 1; i < line.length; i++) {
      if (remain <= segLens[i - 1] || i === line.length - 1) {
        const t = segLens[i - 1] ? clamp(remain / segLens[i - 1], 0, 1) : 1;
        head = {
          px: line[i - 1].px + (line[i].px - line[i - 1].px) * t,
          py: line[i - 1].py + (line[i].py - line[i - 1].py) * t,
        };
        break;
      }
      remain -= segLens[i - 1];
    }
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // 外层光晕轨迹 + 内层金线
    for (const [width, style, blur] of [
      [Math.max(8, cell * 0.2), 'rgba(255,170,40,0.32)', 16],
      [Math.max(3, cell * 0.075), 'rgba(255,205,80,0.95)', 12],
    ]) {
      ctx.strokeStyle = style;
      ctx.lineWidth = width;
      ctx.shadowColor = 'rgba(255,190,80,0.9)';
      ctx.shadowBlur = blur;
      ctx.beginPath();
      ctx.moveTo(line[0].px, line[0].py);
      let r2 = progress * total;
      for (let i = 1; i < line.length; i++) {
        if (r2 >= segLens[i - 1]) {
          ctx.lineTo(line[i].px, line[i].py);
          r2 -= segLens[i - 1];
        } else {
          ctx.lineTo(head.px, head.py);
          break;
        }
      }
      ctx.stroke();
    }
    // 逐子点亮：金色光晕圈（扫到后快速放大淡入）
    const haloR = cell * (currentGame === 'tictactoe' ? 0.44 : 0.54);
    pxPts.forEach((c, i) => {
      const local = clamp((progress - stoneAt[i]) / 0.1, 0, 1);
      if (local <= 0) return;
      const e = easeOutCubic(local);
      ctx.save();
      ctx.globalAlpha = e;
      ctx.fillStyle = 'rgba(255,190,60,0.22)';
      ctx.beginPath();
      ctx.arc(c.px, c.py, haloR * (0.7 + 0.3 * e), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,205,80,0.98)';
      ctx.lineWidth = Math.max(2.5, cell * 0.06);
      ctx.shadowColor = 'rgba(255,190,80,0.95)';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(c.px, c.py, haloR * (0.7 + 0.3 * e), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    });
    // 轨迹头光点（动画中）
    if (progress > 0 && progress < 1) {
      ctx.fillStyle = 'rgba(255,230,160,0.98)';
      ctx.shadowColor = 'rgba(255,190,80,1)';
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.arc(head.px, head.py, Math.max(3, cell * 0.09), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function render() {
    if (!layout) computeLayout();
    const now = performance.now();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, layout.w, layout.h);
    if (meta.flip) { ctx.translate(layout.w, layout.h); ctx.scale(-1, -1); }
    const stat = ensureStatic();
    if (stat) ctx.drawImage(stat, 0, 0, layout.w, layout.h);
    else drawBoardBase();

    // 飞行棋可移动飞机：金色呼吸圈（画在飞机当前视觉位置上，滑动中也跟随）
    if (currentGame === 'ludo' && meta.movable && meta.movable.length) {
      const sp = 0.5 + 0.5 * Math.sin(now / 260);
      const glowPts = pieces.filter(isMovablePiece).map((p) => pieceVisualPos(p, now));
      for (const m of (glowPts.length ? glowPts : meta.movable)) {
        const { px, py } = pointToPixel(m.x, m.y);
        ctx.save();
        ctx.strokeStyle = `rgba(255, 190, 60, ${0.7 + 0.3 * sp})`;
        ctx.lineWidth = 3;
        ctx.shadowColor = 'rgba(255,190,80,0.95)';
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.arc(px, py, layout.cell * (0.5 + 0.07 * sp), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 轮到你时棋盘边缘微光（呼吸）
    if (meta.myTurn && meta.interactive) {
      const pulse = 0.35 + 0.3 * Math.sin(now / 380);
      ctx.save();
      ctx.strokeStyle = `rgba(255, 205, 110, ${pulse})`;
      ctx.lineWidth = 3;
      ctx.shadowColor = 'rgba(255,190,80,0.9)';
      ctx.shadowBlur = 18;
      ctx.strokeRect(5, 5, layout.w - 10, layout.h - 10);
      ctx.restore();
    }

    // 可落点提示
    if (meta.hints && meta.hints.length) {
      for (const h of meta.hints) {
        const { px, py } = pointToPixel(h.x, h.y);
        ctx.save();
        ctx.fillStyle = 'rgba(20,20,20,0.35)';
        ctx.strokeStyle = 'rgba(255,255,255,0.75)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(px, py, layout.cell * 0.16, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // 选中棋子光环
    if (meta.selected) {
      const { px, py } = pointToPixel(meta.selected.x, meta.selected.y);
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 205, 110, 0.95)';
      ctx.lineWidth = 2.5;
      ctx.shadowColor = 'rgba(255,190,80,0.9)';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(px, py, layout.cell * 0.52, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 提子 / 吃子淡出残影
    const liveAnims = [];
    for (const a of anims) {
      const t = clamp((now - a.t0) / a.dur, 0, 1);
      if (a.kind === 'fade') {
        drawPiece(a.piece, 1, 1 - t);
      }
      if (t < 1) liveAnims.push(a);
    }
    anims = liveAnims;

    // 飞行棋点中反馈：飞机瞬间放大（不等 app 状态回来/动画播完）
    const popScale = (id) => {
      if (!tapFlash || !id || tapFlash.id !== id) return 1;
      const t = clamp((now - tapFlash.t0) / 220, 0, 1);
      return 1 + 0.22 * (1 - t);
    };

    // 棋子（含落子缩放淡入、走子滑动）
    const slidingTo = new Set();
    const slidingIds = new Set();
    for (const a of anims) {
      if (a.kind === 'slide') {
        const t = easeInOut(clamp((now - a.t0) / a.dur, 0, 1));
        const x = a.from.x + (a.to.x - a.from.x) * t;
        const y = a.from.y + (a.to.y - a.from.y) * t;
        drawPiece(a.piece, popScale(a.piece.id), 1, { x, y });
        slidingTo.add(a.to.x + ',' + a.to.y);
        if (a.piece.id) slidingIds.add(a.piece.id);
      }
    }
    for (const p of pieces) {
      if (p.id ? slidingIds.has(p.id) : slidingTo.has(p.x + ',' + p.y)) continue;
      const spawn = anims.find((a) => a.kind === 'spawn' && a.piece.x === p.x && a.piece.y === p.y);
      if (spawn) {
        const t = easeOutCubic(clamp((now - spawn.t0) / spawn.dur, 0, 1));
        drawPiece(p, 0.4 + 0.6 * t, t);
      } else {
        drawPiece(p, popScale(p.id), 1);
      }
    }

    // 终局连线轨迹（画在棋子之上）
    drawWinLine(now);

    // 飞行棋点中扩散圈（即时反馈，约 280ms）
    if (tapFlash) {
      const t = clamp((now - tapFlash.t0) / 280, 0, 1);
      if (t >= 1) {
        tapFlash = null;
      } else {
        const { px, py } = pointToPixel(tapFlash.x, tapFlash.y);
        ctx.save();
        ctx.globalAlpha = 1 - t;
        ctx.strokeStyle = 'rgba(255,205,80,0.98)';
        ctx.lineWidth = 3;
        ctx.shadowColor = 'rgba(255,190,80,0.95)';
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc(px, py, layout.cell * (0.52 + 0.38 * t), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 乐观落子（pending）：服务端确认前半透明显示 + 金色虚线圈标记，
    // 收到 move_ack ok 或 move 广播后由调用方把 pending 置空重绘。
    if (meta.pending && typeof meta.pending.x === 'number') {
      const pd = meta.pending;
      const { px, py } = pointToPixel(pd.x, pd.y);
      const alreadyThere = pieces.some((p) => p.x === pd.x && p.y === pd.y);
      if (!alreadyThere) {
        if (currentGame === 'xiangqi' && pd.piece) {
          drawXiangqiPiece(pd.x, pd.y, pd.piece, 1, 0.55);
        } else {
          drawStone(pd.x, pd.y, pd.color || meta.turnColor || 'black', 1, 0.55);
        }
      }
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 205, 110, 0.9)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(px, py, layout.cell * 0.52, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 最后一手标记
    if (meta.lastMove) {
      // lastMove 可能是 {x,y}（五子棋/围棋），也可能是象棋着法 {from:[x,y], to:[x,y]}，
      // to 可能是 [x,y] 数组或 {x,y} 对象——三种形状都要归一化成 {x, y} 再画，
      // 否则象棋的标记会因 lm.x 为 undefined 而画不出来。
      const raw = meta.lastMove.to || meta.lastMove;
      const lm = Array.isArray(raw) ? { x: raw[0], y: raw[1] } : raw;
      if (lm && typeof lm.x === 'number') {
        const { px, py } = pointToPixel(lm.x, lm.y);
        ctx.save();
        ctx.strokeStyle = currentGame === 'xiangqi' ? 'rgba(255,205,110,0.95)' : 'rgba(255,80,60,0.9)';
        ctx.lineWidth = 2;
        // 象棋的圈要画在棋子外（棋子半径约 0.46 格）：画在 0.2 格会落在棋子面上，
        // 金色圈跟浅色棋面对比太弱，看着“很淡、像没有标记”；五子棋/围棋的石子深色，红圈画在石子内也清楚。
        const r = layout.cell * (currentGame === 'xiangqi' ? 0.52 : 0.2);
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,80,60,0.95)';
        ctx.beginPath();
        ctx.arc(px, py, Math.max(2, layout.cell * 0.06), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // AI 指点推荐点：金色呼吸圈 + 中心点（象棋为起点、终点两个圈，画在棋子外圈）
    if (meta.suggest && meta.suggest.length) {
      const sp = 0.5 + 0.5 * Math.sin(now / 280);
      const base = currentGame === 'xiangqi' ? 0.52 : 0.34;
      for (const s of meta.suggest) {
        const { px, py } = pointToPixel(s.x, s.y);
        ctx.save();
        ctx.strokeStyle = `rgba(255, 205, 110, ${0.65 + 0.35 * sp})`;
        ctx.lineWidth = 3;
        ctx.shadowColor = 'rgba(255,190,80,0.9)';
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc(px, py, layout.cell * (base + 0.08 * sp), 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(px, py, layout.cell * 0.1, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 220, 150, 0.95)';
        ctx.fill();
        ctx.restore();
      }
    }

    // 悬停预览（可落子且轮到你时；选子走子的棋种不画）
    if (hoverPoint && meta.interactive && meta.myTurn) {
      const occupied = pieces.some((p) => p.x === hoverPoint.x && p.y === hoverPoint.y);
      if (!occupied && (currentGame === 'gomoku' || currentGame === 'go')) {
        const turnColor = (meta.turnColor || 'black');
        drawStone(hoverPoint.x, hoverPoint.y, turnColor, 0.9, 0.35);
      } else if (!occupied && currentGame === 'tictactoe') {
        drawTictactoeMark(hoverPoint.x, hoverPoint.y, meta.turnColor || 'black', 0.9, 0.35);
      }
    }

    if (needsLoop()) {
      if (!loopRunning) startLoop();
    }
  }

  // ---------- 输入 ----------
  // 飞行棋专用命中：找距点击最近的可移动飞机（按当前视觉位置，含滑动中/同格错开）。
  // 为什么不能走通用格子命中：基地飞机在 (1.5,1.5) 等小数坐标，像素中心正好压在
  // 四格交界上，floor 取格与调用方 Math.round(pos) 对不上，左/上半边飞机永远点不中；
  // 终点飞机 (6.15,6.15) 同理。轨道格一格在手机上只有约 24px，目标也太小。
  // 这里半径放大到约一格（且不小于 28px），重叠时优先可移动、按视觉中心最近者，
  // 几乎等距时连续点按轮换。返回值 x/y 仍是 Math.round(逻辑坐标)，与旧 onPoint
  // 接口完全一致；另附 plane/color/id 供调用方精确选机（第三参，旧调用忽略即可）。
  function ludoHit(clientX, clientY) {
    if (currentGame !== 'ludo' || !meta.movable || !meta.movable.length) return null;
    const { px, py } = eventToLayout(clientX, clientY);
    const now = performance.now();
    const cands = [];
    for (const p of pieces) {
      if (!isMovablePiece(p)) continue;
      const v = pieceVisualPos(p, now);
      const c = pointToPixel(v.x, v.y);
      cands.push({ piece: p, vx: v.x, vy: v.y, dist: Math.hypot(c.px - px, c.py - py) });
    }
    if (!cands.length) return null;
    cands.sort((a, b) => a.dist - b.dist);
    const radius = Math.max(layout.cell * 1.05, 28);
    if (cands[0].dist > radius) return null;
    const tied = cands.filter((c) => c.dist - cands[0].dist <= layout.cell * 0.1);
    let chosen = cands[0];
    if (tied.length > 1) {
      const key = tied.map((c) => c.piece.id).join('|');
      if (lastLudoTap && lastLudoTap.key === key && now - lastLudoTap.t < 1600) {
        const idx = (lastLudoTap.index + 1) % tied.length;
        chosen = tied[idx];
        lastLudoTap = { key, index: idx, t: now };
      } else {
        lastLudoTap = { key, index: 0, t: now };
      }
    } else {
      lastLudoTap = null;
    }
    return {
      x: Math.round(chosen.piece.x),
      y: Math.round(chosen.piece.y),
      plane: chosen.piece.plane,
      color: chosen.piece.color,
      id: chosen.piece.id,
      candidates: cands.map((c) => ({
        plane: c.piece.plane, color: c.piece.color, id: c.piece.id, dist: Math.round(c.dist),
      })),
      _vx: chosen.vx,
      _vy: chosen.vy,
    };
  }

  function handlePointerDown(e) {
    if (!layout) computeLayout();
    // 飞行棋先走飞机命中（动画期间也不锁：按视觉位置命中、按逻辑坐标上报）
    const hit = ludoHit(e.clientX, e.clientY);
    if (hit) {
      e.preventDefault();
      // 立即反馈：先画选中扩散圈+飞机放大，再回调（不等 app 回状态/动画）
      tapFlash = { id: hit.id, x: hit._vx, y: hit._vy, t0: performance.now() };
      delete hit._vx;
      delete hit._vy;
      render();
      if (!loopRunning) startLoop();
      onPoint(hit.x, hit.y, hit);
      return;
    }
    const pt = pixelToPoint(e.clientX, e.clientY);
    if (!pt) return;
    e.preventDefault();
    onPoint(pt.x, pt.y);
  }

  function handlePointerMove(e) {
    if (!layout) return;
    const pt = pixelToPoint(e.clientX, e.clientY);
    if ((pt && !hoverPoint) || (!pt && hoverPoint) || (pt && hoverPoint && (pt.x !== hoverPoint.x || pt.y !== hoverPoint.y))) {
      hoverPoint = pt;
      onHover(pt);
      requestRender();
    }
  }

  function handlePointerLeave() {
    if (hoverPoint) {
      hoverPoint = null;
      onHover(null);
      requestRender();
    }
  }

  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', handlePointerDown);
  canvas.addEventListener('pointermove', handlePointerMove);
  canvas.addEventListener('pointerleave', handlePointerLeave);
  canvas.addEventListener('pointercancel', handlePointerLeave);

  const ro = (typeof ResizeObserver !== 'undefined')
    ? new ResizeObserver(() => { computeLayout(); requestRender(); })
    : null;
  if (ro && canvas.parentElement) ro.observe(canvas.parentElement);

  computeLayout();
  render();

  return {
    setState,
    setMeta,
    // 终局连线：animateWinLine(winLine, {duration=900}) -> Promise<1>（播完/跳过 resolve）；
    // 也可只传 meta.winLine 自动播，opts.onWinLineDone 或 Promise 知道播完；skipWinLine() 跳过。
    animateWinLine,
    skipWinLine,
    getWinLineProgress: () => winLineProgressNow(performance.now()),
    setGame(g, s) {
      currentGame = g;
      if (s) size = s;
      pieces = [];
      anims = [];
      tapFlash = null;
      lastLudoTap = null;
      if (winAnim && winAnim.resolve) { const r = winAnim.resolve; winAnim.resolve = null; r(1); }
      winAnim = null;
      meta.lastMove = null;
      meta.selected = null;
      meta.hints = [];
      meta.suggest = null;
      meta.pending = null;
      meta.movable = null;
      meta.winLine = null;
      meta.winLineProgress = null;
      computeLayout();
      requestRender();
    },
    resize() { computeLayout(); requestRender(); },
    render: requestRender,
    destroy() {
      if (winAnim && winAnim.resolve) { const r = winAnim.resolve; winAnim.resolve = null; r(1); }
      cancelAnimationFrame(rafId);
      loopRunning = false;
      canvas.removeEventListener('pointerdown', handlePointerDown);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerleave', handlePointerLeave);
      canvas.removeEventListener('pointercancel', handlePointerLeave);
      if (ro) ro.disconnect();
    },
  };
}
