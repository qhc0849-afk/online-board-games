// gameover-splash.js —— 终局动画：结算框出现前，先播「胜负已分」大字砸屏。
// 图是用户提供的绿幕图抠图后的透明 WebP（gameover-img.js，base64 内嵌，
// 开局时动态 import 预热，不拖慢首屏；加载失败则直接跳过动画、照常结算）。
// 动效：大字从远处砸入（缩放过冲 + 轻微旋转 + 模糊转清晰）→ 落点震屏 +
// 火花粒子迸散 → 停留呼吸光晕 → 淡出，随后 app.js 弹结算框。
// 赢：金色光晕与金色火花；输：暗红光晕、余烬粒子、画面略去饱和。
// 全程约 1.9 秒，点击任意处立即跳过；prefers-reduced-motion 时只淡入淡出。

let imgPromise = null;

/** 开局时调用：后台预热图片模块，终局动画不用等下载。 */
export function preloadGameOverImg() {
  if (!imgPromise) {
    imgPromise = import('./gameover-img.js')
      .then((m) => m.SHENGFU_IMG)
      .catch(() => null);
  }
  return imgPromise;
}

const REDUCED = typeof window !== 'undefined'
  && window.matchMedia
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * 播终局动画，Promise 在动画结束/被点击跳过后 resolve。
 * win: true 赢 / false 输 / null 观战（中性金色）；caption: 图下方小字，可空。
 */
export async function showGameOverSplash({ win = null, caption = '' } = {}) {
  const src = await preloadGameOverImg();
  if (!src) return; // 图没加载出来就不挡结算

  let root = document.getElementById('gameover-splash');
  if (!root) {
    root = document.createElement('div');
    root.id = 'gameover-splash';
    document.body.appendChild(root);
  }
  root.className = 'gameover-splash' + (win === false ? ' lose' : ' win');
  root.innerHTML = `
    <canvas class="go-particles" aria-hidden="true"></canvas>
    <div class="go-stage">
      <img class="go-img" alt="胜负已分">
      ${caption ? `<div class="go-caption"></div>` : ''}
      <div class="go-skip">点击继续</div>
    </div>`;
  const img = root.querySelector('.go-img');
  img.src = src;
  if (caption) root.querySelector('.go-caption').textContent = caption;
  root.hidden = false;
  // 重启动画（同一元素复用时强制 reflow）
  root.classList.remove('play');
  void root.offsetWidth;
  root.classList.add('play');

  const stopParticles = REDUCED ? () => {} : burstParticles(root.querySelector('.go-particles'), win);

  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      root.removeEventListener('click', finish);
      root.classList.add('leaving');
      setTimeout(() => {
        root.hidden = true;
        root.classList.remove('play', 'leaving');
        stopParticles();
        resolve();
      }, REDUCED ? 60 : 300);
    };
    root.addEventListener('click', finish);
    setTimeout(finish, REDUCED ? 700 : 1950);
  });
}

// 落点火花：大字砸到屏幕中央（约 420ms）时从中心迸散，重力下落、渐隐。
function burstParticles(canvas, win) {
  if (!canvas) return () => {};
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 1.25); // 粒子层降 DPR 保流畅
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const colors = win === false
    ? ['#c96a4a', '#a34a3a', '#8a7a6a', '#e08a5a']
    : ['#f0c268', '#d4a24e', '#ffe9b0', '#e8873a'];
  const parts = [];
  const N = 90;
  for (let i = 0; i < N; i++) {
    const ang = Math.random() * Math.PI * 2;
    const speed = 120 + Math.random() * 520;
    parts.push({
      x: w / 2 + (Math.random() - 0.5) * w * 0.35,
      y: h / 2 + (Math.random() - 0.5) * h * 0.12,
      vx: Math.cos(ang) * speed,
      vy: Math.sin(ang) * speed * 0.62 - 130,
      r: 1.2 + Math.random() * 2.8,
      life: 0,
      ttl: 0.75 + Math.random() * 0.85,
      color: colors[(Math.random() * colors.length) | 0],
    });
  }
  let raf = 0;
  let stopped = false;
  const t0 = performance.now() + 400; // 等大字砸落再迸
  let last = t0;
  const tick = (now) => {
    if (stopped) return;
    if (now < t0) { raf = requestAnimationFrame(tick); return; }
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    let alive = false;
    for (const p of parts) {
      p.life += dt;
      if (p.life >= p.ttl) continue;
      alive = true;
      p.vy += 760 * dt;
      p.vx *= (1 - 1.6 * dt);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const a = 1 - p.life / p.ttl;
      ctx.globalAlpha = a * 0.95;
      ctx.fillStyle = p.color;
      // 不用 shadowBlur：90 个粒子逐个阴影模糊是终局动画掉帧主因，
      // 改画一圈半透明光晕圆，视觉接近、便宜得多
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (1.6 + a), 0, Math.PI * 2);
      ctx.globalAlpha = a * 0.22;
      ctx.fill();
      ctx.globalAlpha = a * 0.95;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (0.5 + a * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (alive) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => { stopped = true; cancelAnimationFrame(raf); };
}
