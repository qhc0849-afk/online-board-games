// math-bg.js —— 首页背景：Canvas + requestAnimationFrame 画不断运动的
// 三角函数曲线（正弦/余弦）与圆锥曲线轮廓（椭圆/抛物线/双曲线）。
// 性能红线：devicePixelRatio 上限 1.5、页面隐藏时暂停、
// 尊重 prefers-reduced-motion（直接不启动）、只在首页视图运行时绘制。
// 画布 pointer-events:none、层级在内容之下，不挡点击。

let canvas = null;
let ctx = null;
let rafId = 0;
let running = false;
let visible = true; // document.visibilityState === 'visible'
let homeActive = false;
let dpr = 1;
let w = 0;
let h = 0;
let t0 = 0;

const REDUCED = typeof window !== 'undefined'
  && window.matchMedia
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function ensureCanvas() {
  if (canvas) return;
  canvas = document.createElement('canvas');
  canvas.id = 'math-bg-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(canvas);
  ctx = canvas.getContext('2d');
  resize();
}

function resize() {
  if (!canvas) return;
  dpr = Math.min(window.devicePixelRatio || 1, 1.5); // 红线：DPR 上限 1.5
  w = window.innerWidth;
  h = window.innerHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = w + 'px';
  canvas.style.height = h + 'px';
}

function drawCurve(points, stroke, width) {
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.beginPath();
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function render(now) {
  const t = (now - t0) / 1000;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const gold = (a) => `rgba(212, 162, 78, ${a})`;
  const pale = (a) => `rgba(240, 194, 104, ${a})`;

  // 正弦：缓慢右移的波
  const sine = [];
  for (let x = -20; x <= w + 20; x += 8) {
    sine.push([x, h * 0.32 + Math.sin(x * 0.012 + t * 0.7) * h * 0.07]);
  }
  drawCurve(sine, gold(0.20), 1.6);

  // 余弦：反向漂移，与正弦交错
  const cosine = [];
  for (let x = -20; x <= w + 20; x += 8) {
    cosine.push([x, h * 0.62 + Math.cos(x * 0.01 - t * 0.5) * h * 0.08]);
  }
  drawCurve(cosine, pale(0.16), 1.4);

  // 椭圆：绕中心缓慢旋转的轮廓
  const cx = w * 0.78;
  const cy = h * 0.24;
  const rot = t * 0.08;
  const ellipse = [];
  for (let a = 0; a <= Math.PI * 2 + 0.05; a += 0.08) {
    const ex = Math.cos(a) * w * 0.10;
    const ey = Math.sin(a) * h * 0.13;
    ellipse.push([
      cx + ex * Math.cos(rot) - ey * Math.sin(rot),
      cy + ex * Math.sin(rot) + ey * Math.cos(rot),
    ]);
  }
  drawCurve(ellipse, gold(0.18), 1.4);

  // 抛物线：顶点上下轻浮
  const parabola = [];
  const py0 = h * 0.78 + Math.sin(t * 0.4) * 10;
  for (let x = -w * 0.2; x <= w * 0.45; x += 8) {
    const u = x / (w * 0.22);
    parabola.push([w * 0.12 + x, py0 - u * u * h * 0.16]);
  }
  drawCurve(parabola, pale(0.15), 1.4);

  // 双曲线：两支，缓慢开合（渐近线夹角随时间轻变）
  const k = 1 + 0.25 * Math.sin(t * 0.3);
  const hypL = [];
  const hypR = [];
  for (let u = -2.2; u <= 2.2; u += 0.08) {
    const y = u * h * 0.12;
    const x = w * 0.05 * k * Math.sqrt(1 + u * u);
    hypR.push([w * 0.86 + x, h * 0.72 + y]);
    hypL.push([w * 0.86 - x, h * 0.72 + y]);
  }
  drawCurve(hypL, gold(0.14), 1.3);
  drawCurve(hypR, gold(0.14), 1.3);
}

function tick(now) {
  if (!running) return;
  if (visible && homeActive) render(now);
  rafId = requestAnimationFrame(tick);
}

function maybeRun() {
  if (REDUCED) return; // 尊重 prefers-reduced-motion：直接不启动
  if (visible && homeActive && !running) {
    running = true;
    t0 = performance.now();
    rafId = requestAnimationFrame(tick);
  } else if ((!visible || !homeActive) && running) {
    running = false;
    cancelAnimationFrame(rafId);
    if (ctx) ctx.clearRect(0, 0, w, h);
  }
}

/** 首页进入时调用：开始绘制。 */
export function startMathBg() {
  if (REDUCED) return;
  ensureCanvas();
  homeActive = true;
  maybeRun();
}

/** 离开首页时调用：停止绘制（并清掉画布）。 */
export function stopMathBg() {
  homeActive = false;
  maybeRun();
}

if (typeof document !== 'undefined') {
  // 页面隐藏时暂停（切回标签页再继续），窗口变化重算尺寸。
  document.addEventListener('visibilitychange', () => {
    visible = document.visibilityState === 'visible';
    maybeRun();
  });
  window.addEventListener('resize', () => { if (canvas) resize(); });
}
