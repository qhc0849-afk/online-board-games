// transition.js —— 界面转场（2026-12-19 按用户要求改版）：
//   幕布一律「由上往下落下来覆盖」→「由下往上揭开」（幕布整体上移，
//   从底部先露出新界面）。cover / reveal 都用 transform + will-change，
//   不动画 opacity/background，保证流畅不掉帧。
// 用法：
//   coverReveal()    视图已经同步切好时调用：幕布从上落下盖住，
//                    短暂停留后向上揭开（进房间、打开教程）。
//   coverThen(cb)    幕布落下盖稳后执行 cb（去博客跳转），再揭开。
//   revealOnly()     页面刚打开时幕布已盖着（从博客回来），直接向上揭开。
//   startFlash(cb, dur, spot)
//                    人机开局仪式：先明暗闪烁 → 亮点聚焦到棋子上
//                    （周围压暗、棋子处一团亮光，见用户截图）→
//                    幕布由上往下落下来覆盖 → cb 进入对局 →
//                    幕布由下往上揭开。点屏幕跳过。
// prefers-reduced-motion 或幕布正忙时直接放行，不挡操作。

const REDUCED = typeof window !== 'undefined'
  && window.matchMedia
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const COVER_MS = 560;  // 幕布由上往下落下来
const REVEAL_MS = 620; // 幕布由下往上揭开

let busy = false;

function ensureOverlay() {
  let el = document.getElementById('page-transition');
  if (!el) {
    el = document.createElement('div');
    el.id = 'page-transition';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<div class="pt-ring"></div><div class="pt-char">弈</div>';
    document.body.appendChild(el);
  }
  return el;
}

/** 幕布由上往下落下来覆盖（translateY(-100%) → 0）。 */
function coverDrop(el) {
  el.classList.remove('reveal');
  el.hidden = false;
  el.classList.remove('cover');
  void el.offsetWidth; // 重启动画
  el.classList.add('cover');
}

/** 幕布由下往上揭开（整体上移 translateY(0 → -100%)，底部先露）。 */
function revealUp(el, done) {
  el.classList.remove('cover');
  el.classList.add('reveal');
  setTimeout(() => {
    el.hidden = true;
    el.classList.remove('reveal');
    busy = false;
    if (done) done();
  }, REVEAL_MS);
}

/** 视图已切好：幕布落下盖住，停留片刻后向上揭开。 */
export function coverReveal(holdMs = 180) {
  if (REDUCED || busy) return;
  busy = true;
  const el = ensureOverlay();
  coverDrop(el);
  setTimeout(() => revealUp(el), COVER_MS + holdMs);
}

/** 先盖幕布（由上往下落），盖稳后执行 cb，随后由下往上揭开。 */
export function coverThen(cb, holdMs = 120) {
  if (REDUCED || busy) { cb(); return; }
  busy = true;
  const el = ensureOverlay();
  coverDrop(el);
  setTimeout(() => {
    try { cb(); } finally { setTimeout(() => revealUp(el), holdMs); }
  }, COVER_MS);
}

/** 页面刚打开、幕布视作已盖着：直接由下往上揭开（从博客回大厅）。 */
export function revealOnly() {
  if (REDUCED || busy) return;
  busy = true;
  const el = ensureOverlay();
  el.hidden = false;
  el.classList.remove('cover', 'reveal');
  void el.offsetWidth;
  revealUp(el);
}

/**
 * 人机开局仪式（配合 PvZ 原版音，总时长 durationMs，约 5.64 秒）：
 * 1) 明暗闪烁（前约 1.6 秒，losemusic 阶段）；
 * 2) 亮点聚焦到棋子：暗圈从四周收拢，棋子处一团亮光、周围压暗
 *    （evillaugh 叠入后保持聚焦，闪烁减弱）；
 * 3) 幕布由上往下落下来覆盖；
 * 4) cb 进入对局（在幕布底下切视图）；
 * 5) 幕布由下往上揭开。
 * 点屏幕任意处跳过，直接进对局。reduced-motion 时直接 cb。
 */
export function startFlash(cb, durationMs = 950, spot = null) {
  if (REDUCED) { cb(); return; }
  let el = document.getElementById('start-flash');
  if (!el) {
    el = document.createElement('div');
    el.id = 'start-flash';
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
  }
  el.hidden = false;
  el.classList.add('flashing', 'spot');
  let done = false;
  let raf = 0;
  const timers = [];
  const finish = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    timers.forEach(clearTimeout);
    el.hidden = true;
    el.classList.remove('flashing', 'spot');
    el.style.background = '';
    el.removeEventListener('click', finish);
    cb();
  };
  el.addEventListener('click', finish); // 点屏幕跳过开局仪式

  // 幕布落下+揭开需要的尾巴时间；闪烁+聚焦占前面的部分
  const tailMs = COVER_MS + 140 + REVEAL_MS;
  const stageMs = Math.max(600, durationMs - tailMs);
  const t0 = performance.now();
  const maxR = Math.hypot(window.innerWidth, window.innerHeight);
  const sx = spot ? spot.x : window.innerWidth / 2;
  const sy = spot ? spot.y : window.innerHeight / 2;
  const tick = (now) => {
    if (done) return;
    const t = Math.max(0, now - t0);
    // 阶段 1 闪烁：前 1.6 秒明暗交替明显；之后闪烁幅度衰减，转入聚焦
    const flickerAmp = t < 1600 ? 0.30 : Math.max(0, 0.30 * (1 - (t - 1600) / 900));
    const flicker = 1 - flickerAmp + flickerAmp * Math.sin(t / 1000 * Math.PI * 2 * 5);
    // 阶段 2 聚焦：暗圈 1.2s 起收拢，约 2.6s 收稳到棋子周围
    const close = Math.min(1, Math.max(0, (t - 1100) / 1500));
    const ease = 1 - Math.pow(1 - close, 3);
    const r = maxR + (150 - maxR) * ease;
    const dark = (0.35 + 0.60 * ease) * flicker;
    const glow = 0.16 + 0.30 * ease; // 棋子处亮团随聚焦变亮（截图效果）
    el.style.background =
      `radial-gradient(circle at ${sx}px ${sy}px, ` +
      `rgba(255,246,220,${glow * flicker}) 0px, ` +
      `rgba(255,240,205,${0.10 * ease}) 54px, ` +
      `rgba(10,6,2,${dark * 0.45}) ${Math.max(80, r * 0.5)}px, ` +
      `rgba(5,3,1,${dark}) ${r}px)`;
    if (t < stageMs) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  // 阶段 3-5：幕布由上往下落 → 切进对局 → 由下往上揭开
  timers.push(setTimeout(() => {
    if (done) return;
    cancelAnimationFrame(raf);
    if (busy) { finish(); return; }
    busy = true;
    const curtain = ensureOverlay();
    coverDrop(curtain);
    timers.push(setTimeout(() => {
      if (done) { busy = false; curtain.hidden = true; curtain.classList.remove('cover'); return; }
      done = true;
      el.hidden = true;
      el.classList.remove('flashing', 'spot');
      el.style.background = '';
      el.removeEventListener('click', finish);
      cb(); // 幕布盖着时切进对局
      timers.push(setTimeout(() => revealUp(curtain), 140));
    }, COVER_MS));
  }, stageMs));
}
