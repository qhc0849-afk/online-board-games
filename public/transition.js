// transition.js —— 界面转场（参考 jiejoe.com 的加载转场：先盖住、再揭开）。
// 用法：
//   coverReveal()    视图已经同步切好时调用：立刻盖上篆书「弈」幕布，
//                    短暂停留后向上扫开揭晓（开局进房间、打开教程）。
//   coverThen(cb)    盖上幕布后执行 cb（去博客页跳转），再揭开。
// 幕布瞬间全覆盖（不做渐入，避免新界面先闪一帧），揭开做丝滑扫除；
// prefers-reduced-motion 或幕布正忙时直接放行，不挡操作。

const REDUCED = typeof window !== 'undefined'
  && window.matchMedia
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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

function cover() {
  const el = ensureOverlay();
  el.classList.remove('reveal');
  el.hidden = false;
  // 重启动画
  el.classList.remove('cover');
  void el.offsetWidth;
  el.classList.add('cover');
  return el;
}

function reveal(el) {
  el.classList.remove('cover');
  el.classList.add('reveal');
  setTimeout(() => {
    el.hidden = true;
    el.classList.remove('reveal');
    busy = false;
  }, 480);
}

/** 视图已切好：盖幕布短暂停留后扫开揭晓。 */
export function coverReveal(holdMs = 430) {
  if (REDUCED || busy) return;
  busy = true;
  const el = cover();
  setTimeout(() => reveal(el), holdMs);
}

/**
 * 开局明暗交替：屏幕在亮/暗之间闪烁约 950ms（配合开始音效），
 * 结束后执行 cb 进入对局。reduced-motion 时直接 cb。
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
  let done = false;
  let raf = 0;
  const finish = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    el.hidden = true;
    el.classList.remove('flashing');
    el.style.background = '';
    el.removeEventListener('click', finish);
    cb();
  };
  el.addEventListener('click', finish); // 点屏幕跳过开局仪式
  if (spot) {
    // 灰暗逐渐包围：暗圈从四周收拢到棋子处，子亮、周围暗；
    // 同时明暗快速交替（约 5Hz），随声音结束进入对局。
    el.classList.add('flashing');
    const t0 = performance.now();
    const maxR = Math.hypot(window.innerWidth, window.innerHeight);
    const tick = (now) => {
      if (done) return;
      const t = Math.max(0, now - t0);
      const close = Math.min(1, t / 1700); // 1.7 秒收拢
      const ease = 1 - Math.pow(1 - close, 3);
      const r = maxR + (86 - maxR) * ease;
      const flicker = 0.72 + 0.28 * Math.sin(t / 1000 * Math.PI * 2 * 5);
      const dark = (0.55 + 0.45 * close) * flicker;
      el.style.background =
        `radial-gradient(circle at ${spot.x}px ${spot.y}px, ` +
        `rgba(255,244,214,${0.20 * flicker}) 0px, rgba(255,244,214,0.05) 46px, ` +
        `rgba(8,5,2,${dark * 0.55}) ${Math.max(60, r * 0.55)}px, ` +
        `rgba(5,3,1,${dark}) ${r}px)`;
      if (t < durationMs) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  } else {
    el.style.animationDuration = durationMs + 'ms';
    el.classList.remove('flashing');
    void el.offsetWidth;
    el.classList.add('flashing');
  }
  setTimeout(finish, durationMs);
}

/** 先盖幕布，停稳后执行 cb（跳转等），随后揭开。 */
export function coverThen(cb, holdMs = 400) {
  if (REDUCED || busy) { cb(); return; }
  busy = true;
  const el = cover();
  setTimeout(() => {
    try { cb(); } finally { reveal(el); }
  }, holdMs);
}
