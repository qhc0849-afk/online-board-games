// transition.js —— 界面转场（2026-12-19 两轮用户要求合并）：
//   幕布一律「由上往下落下来覆盖」→ 盖稳后才切换页面 →「由下往上揭开」。
//   coverThen(cb)    先盖幕布，盖稳后执行 cb（切视图/切语言/跳博客），再揭开。
//   coverReveal()    兼容旧调用：等价 coverThen(()=>{})，不再先切页面。
//   revealOnly()     页面刚打开时幕布已盖着（从博客回来），直接向上揭开。
//   whenRevealed(cb) 幕布正忙时把 cb 排到揭开后执行（PK splash 等），不忙立即执行。
//   startFlash(cb, dur, spot, hooks)
//                    人机开局仪式：明暗闪烁 → 亮点聚焦棋子 → 幕布落下覆盖
//                    （棋子在幕布之下被盖住）→ cb 进对局 → 幕布揭开。
//                    点任意处跳过：不硬切，平滑衔接到幕布落下阶段，并回调
//                    hooks.onSkip() 让调用方快速渐弱开局音、压低 VS 音效。
// prefers-reduced-motion 时直接放行，不挡操作。

const REDUCED = typeof window !== 'undefined'
  && window.matchMedia
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const COVER_MS = 560;  // 幕布由上往下落下来
const REVEAL_MS = 620; // 幕布由下往上揭开

let busy = false;
const revealQueue = [];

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

function coverDrop(el) {
  el.classList.remove('reveal');
  el.hidden = false;
  el.classList.remove('cover');
  void el.offsetWidth; // 重启动画
  el.classList.add('cover');
}

function revealUp(el, done) {
  el.classList.remove('cover');
  el.classList.add('reveal');
  setTimeout(() => {
    el.hidden = true;
    el.classList.remove('reveal');
    busy = false;
    const queued = revealQueue.splice(0);
    for (const cb of queued) { try { cb(); } catch (e) { /* 忽略 */ } }
    if (done) done();
  }, REVEAL_MS);
}

export function isTransitionBusy() { return busy; }

/** 幕布忙时排队到揭开后；不忙立即执行。PK/VS splash 用它避免在幕布下播放。 */
export function whenRevealed(cb) {
  if (!busy) { cb(); return; }
  revealQueue.push(cb);
}

/** 先盖幕布（由上往下落），盖稳后执行 cb，随后由下往上揭开。忙时排队串行。 */
export function coverThen(cb, holdMs = 120) {
  if (REDUCED) { cb(); return; }
  if (busy) { revealQueue.push(() => coverThen(cb, holdMs)); return; }
  busy = true;
  const el = ensureOverlay();
  coverDrop(el);
  setTimeout(() => {
    try { cb(); } finally { setTimeout(() => revealUp(el), holdMs); }
  }, COVER_MS);
}

/** 兼容旧接口：现在也是先盖后揭，不再假设视图已切好。 */
export function coverReveal(holdMs = 180) {
  coverThen(() => {}, holdMs);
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
 * 2) 亮点聚焦到棋子（evillaugh 叠入后保持聚焦）；
 * 3) 幕布由上往下落下来覆盖——棋子层级在幕布之下，一并被盖住消失；
 * 4) cb 进入对局（幕布盖稳后才切视图）；
 * 5) 幕布由下往上揭开。
 * 点任意处跳过：立即衔接到第 3 步幕布落下（不硬切、不卡住），
 * 并回调 hooks.onSkip()（开局音快速渐弱、VS 音效压低，避免叠打）。
 */
export function startFlash(cb, durationMs = 950, spot = null, hooks = {}) {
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
  let phase = 'stage'; // stage（闪烁/聚焦）-> covering（幕布落下）-> done
  let raf = 0;
  const timers = [];
  const tailMs = COVER_MS + 140 + REVEAL_MS;
  const stageMs = Math.max(600, durationMs - tailMs);
  const t0 = performance.now();
  const maxR = Math.hypot(window.innerWidth, window.innerHeight);
  const sx = spot ? spot.x : window.innerWidth / 2;
  const sy = spot ? spot.y : window.innerHeight / 2;

  const cleanupFlash = () => {
    cancelAnimationFrame(raf);
    el.hidden = true;
    el.classList.remove('flashing', 'spot');
    el.style.background = '';
    el.removeEventListener('click', onSkipClick);
  };

  const beginCover = () => {
    if (phase !== 'stage') return;
    phase = 'covering';
    cancelAnimationFrame(raf);
    timers.forEach(clearTimeout);
    const go = () => {
      busy = true;
      const curtain = ensureOverlay();
      coverDrop(curtain); // 幕布落下，棋子（z 低于幕布）一并被盖住
      // 幕布落下过半后撤掉闪烁层，避免揭开时还露着
      timers.push(setTimeout(cleanupFlash, Math.floor(COVER_MS * 0.6)));
      timers.push(setTimeout(() => {
        phase = 'done';
        cleanupFlash();
        cb(); // 盖稳后才切进对局
        timers.push(setTimeout(() => revealUp(curtain), 140));
      }, COVER_MS));
    };
    if (busy) revealQueue.push(go); else go();
  };

  const onSkipClick = () => {
    if (phase !== 'stage') return;
    if (hooks.onSkip) { try { hooks.onSkip(); } catch (e) { /* 忽略 */ } }
    beginCover(); // 平滑衔接幕布，不硬切
  };
  el.addEventListener('click', onSkipClick);

  const tick = (now) => {
    if (phase !== 'stage') return;
    const t = Math.max(0, now - t0);
    const flickerAmp = t < 1600 ? 0.30 : Math.max(0, 0.30 * (1 - (t - 1600) / 900));
    const flicker = 1 - flickerAmp + flickerAmp * Math.sin(t / 1000 * Math.PI * 2 * 5);
    const close = Math.min(1, Math.max(0, (t - 1100) / 1500));
    const ease = 1 - Math.pow(1 - close, 3);
    const r = maxR + (150 - maxR) * ease;
    const dark = (0.35 + 0.60 * ease) * flicker;
    const glow = 0.16 + 0.30 * ease;
    el.style.background =
      `radial-gradient(circle at ${sx}px ${sy}px, ` +
      `rgba(255,246,220,${glow * flicker}) 0px, ` +
      `rgba(255,240,205,${0.10 * ease}) 54px, ` +
      `rgba(10,6,2,${dark * 0.45}) ${Math.max(80, r * 0.5)}px, ` +
      `rgba(5,3,1,${dark}) ${r}px)`;
    if (t < stageMs) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  timers.push(setTimeout(beginCover, stageMs));
}
