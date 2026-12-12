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

/** 先盖幕布，停稳后执行 cb（跳转等），随后揭开。 */
export function coverThen(cb, holdMs = 400) {
  if (REDUCED || busy) { cb(); return; }
  busy = true;
  const el = cover();
  setTimeout(() => {
    try { cb(); } finally { reveal(el); }
  }, holdMs);
}
