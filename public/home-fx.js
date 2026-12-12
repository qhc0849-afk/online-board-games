// home-fx.js —— 首页氛围与互动（参考 jiejoe.com 那种好玩的交互感，
// 但收着点：不挡操作、不拖慢页面，只在首页视图运行时工作）。
// 1) 篆书背景：《孟子·告子上》弈秋段落，战国中山王篆字体（seal-font.css），
//    四行大字从左往右缓缓滚动，不同速度/大小/透明度做景深；
// 2) 墨迹拖尾：鼠标移动时金色墨点拖尾、渐隐；
// 3) 点按落子：点首页空白处落一颗黑/白子（交替），带涟漪和落子声；
// 4) 游戏卡片 3D 倾斜 + 光标光晕；
// 5) 主标题逐字对鼠标接近做出浮起反应。
// 性能红线与 math-bg.js 一致：DPR 上限 1.5、页面隐藏暂停、
// prefers-reduced-motion 时停掉拖尾/倾斜/标题反应（篆书只静态展示）。

import { sound } from './sound.js';

const REDUCED = typeof window !== 'undefined'
  && window.matchMedia
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let active = false;
let built = false;

// ---------- 篆书滚动背景 ----------
const SEAL_ROWS = [
  { text: '弈秋，通国之善弈者也。使弈秋诲二人弈，', top: '9%', size: 'clamp(42px, 6vw, 74px)', opacity: 0.14, speed: 30 },
  { text: '其一人专心致志，惟弈秋之为听；', top: '31%', size: 'clamp(34px, 4.4vw, 54px)', opacity: 0.10, speed: 44 },
  { text: '一人虽听之，一心以为有鸿鹄将至，思援弓缴而射之。', top: '54%', size: 'clamp(48px, 7vw, 86px)', opacity: 0.16, speed: 24 },
  { text: '虽与之俱学，弗若之矣。为是其智弗若与？曰：非然也。', top: '79%', size: 'clamp(38px, 5vw, 62px)', opacity: 0.11, speed: 37 },
];

function buildSealBg() {
  let layer = document.getElementById('seal-bg');
  if (layer) return layer;
  layer = document.createElement('div');
  layer.id = 'seal-bg';
  layer.setAttribute('aria-hidden', 'true');
  for (const row of SEAL_ROWS) {
    const el = document.createElement('div');
    el.className = 'seal-row';
    el.style.top = row.top;
    el.style.fontSize = row.size;
    el.style.opacity = String(row.opacity);
    el.style.letterSpacing = '0.16em';
    const track = document.createElement('span');
    track.className = 'seal-track';
    // 一半 = 段落重复 3 次（保证宽于任何屏幕），轨道放两半做无缝循环；
    // translateX(-50% → 0) 即整行从左往右缓缓滚动。
    const half = row.text.repeat(3);
    track.textContent = half + half;
    track.style.animationDuration = '120s'; // 字体加载后按实测宽度重算
    track.dataset.speed = String(row.speed);
    el.appendChild(track);
    layer.appendChild(el);
  }
  document.body.prepend(layer);
  const fitDurations = () => {
    layer.querySelectorAll('.seal-track').forEach((track) => {
      const halfWidth = track.scrollWidth / 2;
      const speed = Number(track.dataset.speed) || 32;
      if (halfWidth > 0) track.style.animationDuration = `${Math.round(halfWidth / speed)}s`;
    });
  };
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitDurations);
  else fitDurations();
  window.addEventListener('resize', fitDurations);
  return layer;
}

// ---------- 墨迹拖尾 + 点按落子（同一块画布） ----------
let fxCanvas = null;
let fxCtx = null;
let fxRaf = 0;
let ink = [];    // {x,y,r,life,ttl,hue}
let stones = []; // {x,y,black,t0}
let stoneBlackNext = true;
let lastInkAt = null;

function ensureFxCanvas() {
  if (fxCanvas) return;
  fxCanvas = document.createElement('canvas');
  fxCanvas.id = 'home-fx-canvas';
  fxCanvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(fxCanvas);
  fxCtx = fxCanvas.getContext('2d');
  resizeFx();
  window.addEventListener('resize', resizeFx);
}

function resizeFx() {
  if (!fxCanvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  fxCanvas.width = Math.round(window.innerWidth * dpr);
  fxCanvas.height = Math.round(window.innerHeight * dpr);
  fxCanvas.style.width = window.innerWidth + 'px';
  fxCanvas.style.height = window.innerHeight + 'px';
  fxCanvas.dataset.dpr = String(dpr);
}

function fxLoop(now) {
  fxRaf = 0;
  if (!active || document.visibilityState !== 'visible') {
    if (fxCtx) fxCtx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
    ink = []; stones = [];
    return;
  }
  const dpr = Number(fxCanvas.dataset.dpr) || 1;
  const ctx = fxCtx;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

  // 墨迹：金色墨点扩散渐隐
  ctx.globalCompositeOperation = 'lighter';
  ink = ink.filter((p) => now - p.t0 < p.ttl);
  for (const p of ink) {
    const t = (now - p.t0) / p.ttl;
    const r = p.r * (1 + t * 1.8);
    const a = (1 - t) * 0.16;
    const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
    grad.addColorStop(0, `rgba(240, 214, 160, ${a})`);
    grad.addColorStop(1, 'rgba(240, 214, 160, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';

  // 落子：弹入 + 涟漪 + 停留后淡出
  stones = stones.filter((s) => now - s.t0 < 2600);
  for (const s of stones) {
    const age = now - s.t0;
    const fade = age > 2000 ? 1 - (age - 2000) / 600 : 1;
    // 涟漪
    if (age < 700) {
      const rt = age / 700;
      ctx.save();
      ctx.globalAlpha = (1 - rt) * 0.5 * fade;
      ctx.strokeStyle = s.black ? 'rgba(240,220,180,0.9)' : 'rgba(212,162,78,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 16 + rt * 46, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    // 棋子本体（弹入缩放）
    const bt = Math.min(1, age / 260);
    const scale = 1 + Math.sin(bt * Math.PI) * 0.18 * (1 - bt) + (bt < 1 ? (bt - 1) * 0.4 : 0);
    const r = 16 * Math.max(0.4, scale);
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;
    const grad = ctx.createRadialGradient(s.x - r * 0.35, s.y - r * 0.4, r * 0.15, s.x, s.y, r);
    if (s.black) {
      grad.addColorStop(0, '#6a6a72');
      grad.addColorStop(0.45, '#26262c');
      grad.addColorStop(1, '#0c0c10');
    } else {
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.55, '#efe6d4');
      grad.addColorStop(1, '#c9b995');
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  if (ink.length || stones.length) fxRaf = requestAnimationFrame(fxLoop);
}

function kickFx() {
  if (!fxRaf && active) fxRaf = requestAnimationFrame(fxLoop);
}

function onPointerMove(e) {
  if (!active || REDUCED) return;
  if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
  heroReact(e.clientX, e.clientY);
  if (lastInkAt) {
    const dx = e.clientX - lastInkAt.x;
    const dy = e.clientY - lastInkAt.y;
    if (dx * dx + dy * dy < 90) return; // 移动够远才洒一个墨点
  }
  lastInkAt = { x: e.clientX, y: e.clientY };
  ink.push({
    x: e.clientX + (Math.random() - 0.5) * 8,
    y: e.clientY + (Math.random() - 0.5) * 8,
    r: 9 + Math.random() * 13,
    t0: performance.now(),
    ttl: 750 + Math.random() * 450,
  });
  if (ink.length > 140) ink.splice(0, ink.length - 140);
  kickFx();
}

function onClick(e) {
  if (!active) return;
  const home = document.getElementById('view-home');
  if (!home || !home.contains(e.target)) return;
  // 点在按钮/输入框/链接/AI 悬浮窗上不落子，免得干扰正常操作
  if (e.target.closest('button, input, select, a, .ai-fab, .ai-panel')) return;
  stones.push({ x: e.clientX, y: e.clientY, black: stoneBlackNext, t0: performance.now() });
  stoneBlackNext = !stoneBlackNext;
  if (stones.length > 24) stones.shift();
  try { sound.play('place'); } catch (err) {}
  kickFx();
}

// ---------- 游戏卡片 3D 倾斜 ----------
function wireCardTilt() {
  if (REDUCED) return;
  document.querySelectorAll('.game-card').forEach((card) => {
    card.addEventListener('pointermove', (e) => {
      if (!active || (e.pointerType && e.pointerType !== 'mouse')) return;
      const rect = card.getBoundingClientRect();
      const px = (e.clientX - rect.left) / rect.width;
      const py = (e.clientY - rect.top) / rect.height;
      card.style.setProperty('--mx', `${px * 100}%`);
      card.style.setProperty('--my', `${py * 100}%`);
      card.style.transition = 'transform 0.08s ease-out';
      card.style.transform =
        `perspective(900px) rotateX(${((0.5 - py) * 7).toFixed(2)}deg) rotateY(${((px - 0.5) * 9).toFixed(2)}deg) translateY(-2px)`;
      card.classList.add('tilting');
    });
    card.addEventListener('pointerleave', () => {
      card.style.transition = 'transform 0.45s cubic-bezier(0.2, 0.8, 0.3, 1)';
      card.style.transform = '';
      card.classList.remove('tilting');
    });
  });
}

// ---------- 主标题逐字反应 ----------
let heroChars = [];
let heroRaf = 0;
const heroState = new Map(); // el -> 当前浮起量 0..1

function buildHeroChars() {
  const h1 = document.querySelector('.hero h1');
  if (!h1 || h1.dataset.split) return;
  h1.dataset.split = '1';
  const text = h1.textContent;
  h1.textContent = '';
  h1.setAttribute('aria-label', text);
  for (const ch of text) {
    const span = document.createElement('span');
    span.className = 'hero-char';
    span.setAttribute('aria-hidden', 'true');
    span.textContent = ch;
    h1.appendChild(span);
    heroChars.push(span);
    heroState.set(span, 0);
  }
}

function heroReact(mx, my) {
  if (REDUCED || !heroChars.length) return;
  let any = false;
  for (const el of heroChars) {
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dist = Math.hypot(mx - cx, my - cy);
    const target = Math.max(0, 1 - dist / 230);
    const cur = heroState.get(el) || 0;
    const next = cur + (target - cur) * 0.22;
    heroState.set(el, next);
    if (next > 0.01 || target > 0.01) any = true;
    el.style.transform = `translateY(${(-next * 11).toFixed(1)}px) scale(${(1 + next * 0.14).toFixed(3)})`;
    el.style.color = next > 0.03 ? `rgba(240, 194, 104, ${(0.35 + next * 0.65).toFixed(2)})` : '';
  }
  if (any && active) {
    cancelAnimationFrame(heroRaf);
    heroRaf = requestAnimationFrame(() => heroReact(mx, my));
  }
}

// ---------- 启停（app.js showView 调用） ----------
export function startHomeFx() {
  const layer = buildSealBg();
  ensureFxCanvas();
  if (!built) {
    built = true;
    buildHeroChars();
    wireCardTilt();
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('click', onClick);
    document.addEventListener('visibilitychange', () => {
      layer.style.animationPlayState = document.visibilityState === 'visible' ? '' : 'paused';
      layer.querySelectorAll('.seal-track').forEach((t) => {
        t.style.animationPlayState = document.visibilityState === 'visible' ? '' : 'paused';
      });
      if (document.visibilityState === 'visible') kickFx();
    });
  }
  active = true;
  layer.classList.add('on');
}

export function stopHomeFx() {
  active = false;
  const layer = document.getElementById('seal-bg');
  if (layer) layer.classList.remove('on');
  ink = [];
  stones = [];
  lastInkAt = null;
  if (fxCtx && fxCanvas) fxCtx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
  for (const el of heroChars) {
    el.style.transform = '';
    el.style.color = '';
    heroState.set(el, 0);
  }
}
