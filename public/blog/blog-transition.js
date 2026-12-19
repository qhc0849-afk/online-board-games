// blog-transition.js —— 博客与大厅之间的转场（与主站 transition.js 同款）：
// 幕布由上往下落下来覆盖 → 跳转 → 对面页面由下往上揭开。
// sessionStorage 标记 obg_curtain 在两边接力：
//   主站去博客打 'to-blog'，本页打开时揭幕；
//   本页回大厅打 'to-home'，主站打开时揭幕（app.js init 处理）。
(function () {
  var REDUCED = window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var COVER_MS = 560;
  var REVEAL_MS = 620;

  function ensureOverlay() {
    var el = document.getElementById('page-transition');
    if (!el) {
      el = document.createElement('div');
      el.id = 'page-transition';
      el.setAttribute('aria-hidden', 'true');
      el.innerHTML = '<div class="pt-ring"></div><div class="pt-char">弈</div>';
      document.body.appendChild(el);
    }
    return el;
  }

  function revealUp(el) {
    el.hidden = false;
    el.classList.remove('cover', 'reveal');
    void el.offsetWidth;
    el.classList.add('reveal');
    setTimeout(function () {
      el.hidden = true;
      el.classList.remove('reveal');
    }, REVEAL_MS);
  }

  // 从大厅过来：幕布由下往上揭开
  try {
    if (!REDUCED && sessionStorage.getItem('obg_curtain') === 'to-blog') {
      sessionStorage.removeItem('obg_curtain');
      revealUp(ensureOverlay());
    }
  } catch (e) { /* 存储不可用就无转场，不挡阅读 */ }

  // 回大厅（href="/"）：幕布由上往下落下来覆盖，盖稳再跳转
  document.addEventListener('click', function (e) {
    if (REDUCED || e.metaKey || e.ctrlKey || e.shiftKey) return;
    var a = e.target.closest && e.target.closest('a[href="/"]');
    if (!a) return;
    e.preventDefault();
    try { sessionStorage.setItem('obg_curtain', 'to-home'); } catch (err) {}
    var el = ensureOverlay();
    el.classList.remove('reveal');
    el.hidden = false;
    el.classList.remove('cover');
    void el.offsetWidth;
    el.classList.add('cover');
    setTimeout(function () { window.location.href = '/'; }, COVER_MS);
  });
})();
