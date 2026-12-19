// home-fx.js —— 首页氛围与互动（参考 jiejoe.com 那种好玩的交互感，
// 但收着点：不挡操作、不拖慢页面，只在首页视图运行时工作）。
// 1) 篆书背景：《孟子·告子上》弈秋段落，战国中山王篆字体（seal-font.css），
//    四行大字从左往右缓缓滚动，不同速度/大小/透明度做景深；
// 2) 墨迹拖尾：鼠标移动时金色墨点短拖尾、快速渐隐；
// 3) 大厅点击任意处只留一圈短涟漪（不限间隔）；只有点「人机对战」时
//    才落一颗黑/白子停留一会，配开始对局音效，然后再打开对局设置；
// 4) 游戏卡片 3D 倾斜 + 光标光晕（rAF 插值平滑跟随鼠标）；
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
let ink = [];     // {x,y,r,t0,ttl}
let stones = [];  // {x,y,black,t0} 只在点「人机对战」时落
let ripples = []; // {x,y,t0} 大厅任意点击的短涟漪
let stoneBlackNext = true;
let aiStone = null; // {pageX,pageY,black,el} 点人机落的子，页面坐标锚定

export function getAiStone() {
  if (!aiStone) return null;
  // 对外给视口坐标（聚光转场用）：页面坐标减当前滚动量
  return {
    ...aiStone,
    x: aiStone.pageX - window.scrollX,
    y: aiStone.pageY - window.scrollY,
  };
}

// 点人机落子后锁滚动（滚轮/触摸/键盘都不能动页面），直到对局开始
// 或取消设置（clearAiStone 时解锁）。棋子坐标是视口坐标，页面一滚就对不上了。
let scrollLocked = false;
function lockScroll() {
  if (scrollLocked) return;
  scrollLocked = true;
  document.documentElement.style.overflow = 'hidden';
  document.body.style.overflow = 'hidden';
}
function unlockScroll() {
  if (!scrollLocked) return;
  scrollLocked = false;
  document.documentElement.style.overflow = '';
  document.body.style.overflow = '';
}

export function clearAiStone(opts = {}) {
  if (aiStone && aiStone.el) {
    if (opts.fade) {
      // 取消设置：棋子逐渐消失（1.6 秒淡出+缩小）；先解锁滚动，
      // 棋子锚定在页面坐标上，滚轮滑动时跟着页面位置滚动
      const el = aiStone.el;
      el.removeAttribute('id');
      // 先摘掉入场动画并强制 reflow，否则动画填充会吞掉淡出 transition、
      // 棋子瞬间消失而不是逐渐消失
      el.style.animation = 'none';
      void el.offsetWidth;
      el.classList.add('fading');
      setTimeout(() => el.remove(), 1700);
    } else {
      aiStone.el.remove();
    }
  }
  aiStone = null;
  stones = [];
  unlockScroll();
}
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
    ink = []; stones = []; ripples = [];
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
    const t = Math.max(0, now - p.t0) / p.ttl;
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

  // 大厅点击涟漪：短促一圈，480ms 消散
  ripples = ripples.filter((r) => now - r.t0 < 480);
  for (const r of ripples) {
    const t = Math.max(0, now - r.t0) / 480;
    ctx.save();
    ctx.globalAlpha = (1 - t) * 0.55;
    ctx.strokeStyle = 'rgba(240, 214, 160, 0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(r.x, r.y, 6 + t * 40, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 落子（点人机对战时）：弹入 + 涟漪 + 停留后淡出
  stones = stones.filter((s) => now - s.t0 < 800);
  for (const s of stones) {
    const age = Math.max(0, now - s.t0); // rAF 时间戳可能早于点击时刻，防负半径
    const fade = age > 500 ? 1 - (age - 500) / 300 : 1;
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

  if (ink.length || stones.length || ripples.length) fxRaf = requestAnimationFrame(fxLoop);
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
    r: 7 + Math.random() * 10,
    t0: performance.now(),
    ttl: 360 + Math.random() * 260, // 短拖尾
  });
  if (ink.length > 140) ink.splice(0, ink.length - 140);
  kickFx();
}

function onClick(e) {
  if (!active) return;
  const home = document.getElementById('view-home');
  if (!home || !home.contains(e.target)) return;
  // 大厅点击任意处只留一圈短涟漪，不限间隔、不挡操作
  ripples.push({ x: e.clientX, y: e.clientY, t0: performance.now() });
  if (ripples.length > 40) ripples.shift();
  kickFx();
}

// 点「人机对战」：在点击处落一颗黑/白子（交替）+ 落子声，不停留、
// 不拦截，直接打开对局设置（停留+开始音效+明暗交替在点「开始对弈」时，
// 见 app.js 的开局流程）。
function onAiButtonClickCapture(e) {
  if (!active) return;
  const btn = e.target.closest && e.target.closest('button[data-action="ai"]');
  if (!btn) return;
  clearAiStone();
  const black = stoneBlackNext;
  stoneBlackNext = !stoneBlackNext;
  stones.push({ x: e.clientX, y: e.clientY, black, t0: performance.now() });
  // DOM 棋子压在弹窗/转场之上，一直保存到进入对局前的转场消失；
  // 用页面坐标（absolute）锚定落点，取消淡出时滚动会跟着页面走
  const el = document.createElement('div');
  el.id = 'ai-stone';
  el.className = 'ai-stone ' + (black ? 'black' : 'white');
  const pageX = e.clientX + window.scrollX;
  const pageY = e.clientY + window.scrollY;
  el.style.left = pageX + 'px';
  el.style.top = pageY + 'px';
  document.body.appendChild(el);
  aiStone = { pageX, pageY, black, el };
  lockScroll();
  try { sound.play('place'); } catch (err) {}
  kickFx();
}

// ---------- 游戏卡片 3D 倾斜（rAF 插值平滑跟随，不用 CSS transition 硬跟） ----------
function wireCardTilt() {
  if (REDUCED) return;
  document.querySelectorAll('.game-card').forEach((card) => {
    const st = { rx: 0, ry: 0, mx: 50, my: 50, trx: 0, try_: 0, tmx: 50, tmy: 50, hover: false, raf: 0 };
    const tick = () => {
      st.raf = 0;
      const k = 0.18; // 每帧向目标靠近 18%，跟随顺滑不抖
      st.rx += (st.trx - st.rx) * k;
      st.ry += (st.try_ - st.ry) * k;
      st.mx += (st.tmx - st.mx) * k;
      st.my += (st.tmy - st.my) * k;
      const lift = st.hover ? -2 : 0;
      card.style.transform =
        `perspective(900px) rotateX(${st.rx.toFixed(2)}deg) rotateY(${st.ry.toFixed(2)}deg) translateY(${lift}px)`;
      card.style.setProperty('--mx', `${st.mx.toFixed(1)}%`);
      card.style.setProperty('--my', `${st.my.toFixed(1)}%`);
      const settled = Math.abs(st.trx - st.rx) < 0.01 && Math.abs(st.try_ - st.ry) < 0.01
        && Math.abs(st.tmx - st.mx) < 0.1 && Math.abs(st.tmy - st.my) < 0.1;
      if (!settled && active) {
        st.raf = requestAnimationFrame(tick);
      } else if (!st.hover) {
        card.style.transform = '';
        card.classList.remove('tilting');
      }
    };
    const kick = () => { if (!st.raf) st.raf = requestAnimationFrame(tick); };
    card.addEventListener('pointermove', (e) => {
      if (!active || (e.pointerType && e.pointerType !== 'mouse')) return;
      const rect = card.getBoundingClientRect();
      const px = (e.clientX - rect.left) / rect.width;
      const py = (e.clientY - rect.top) / rect.height;
      st.hover = true;
      st.trx = (0.5 - py) * 7;
      st.try_ = (px - 0.5) * 9;
      st.tmx = px * 100;
      st.tmy = py * 100;
      card.classList.add('tilting');
      kick();
    });
    card.addEventListener('pointerleave', () => {
      st.hover = false;
      st.trx = 0;
      st.try_ = 0;
      st.tmx = 50;
      st.tmy = 50;
      kick();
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


// ---------- 新增动效（2026-12-19，借鉴 JIEJOE-WEB-Tutorial 的交互思路自己实现） ----------
// 1) 磁性按钮：快速匹配主按钮被鼠标轻微吸附（最大 4px），离开弹性回位；
// 2) 滚动显现：服务器区/怎么玩区块进入视口时上浮淡入（IntersectionObserver）；
// 3) 卡片图标浮动与按钮流光在 style.css（纯 CSS）。
function wireMagneticButtons() {
  if (REDUCED) return;
  document.querySelectorAll('.game-card .btn.primary').forEach((btn) => {
    btn.classList.add('magnetic');
    btn.addEventListener('pointermove', (e) => {
      if (!active || (e.pointerType && e.pointerType !== 'mouse')) return;
      const r = btn.getBoundingClientRect();
      const dx = (e.clientX - (r.left + r.width / 2)) / r.width;
      const dy = (e.clientY - (r.top + r.height / 2)) / r.height;
      btn.style.transform = `translate(${(dx * 7).toFixed(1)}px, ${(dy * 5).toFixed(1)}px)`;
    });
    btn.addEventListener('pointerleave', () => { btn.style.transform = ''; });
  });
}

function wireScrollReveal() {
  const targets = document.querySelectorAll('.server-zone, .howto');
  if (!targets.length) return;
  if (REDUCED || !window.IntersectionObserver) {
    targets.forEach((el) => el.classList.add('revealed'));
    return;
  }
  document.body.classList.add('fx-reveal');
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (en.isIntersecting) {
        en.target.classList.add('revealed');
        io.unobserve(en.target);
      }
    }
  }, { threshold: 0.12 });
  targets.forEach((el) => io.observe(el));
}


// 4) 磁力落子框（借鉴 018-magnetic-pointer）：金色四角框滞后跟随鼠标，
//    悬停按钮/卡片/链接时吸附框住整个元素，像棋盘上的落子标记。
//    仅精确指针（鼠标）启用，触屏/减弱动效不出现；只在首页显示。
let cursorFrame = null;
let cfTarget = null; // {x,y,w,h,snap}
let cfCur = null;
let cfRaf = 0;
function wireCursorFrame() {
  // 明确是触屏（coarse 且无任何精确指针）才不启用；桌面/带鼠标平板都开
  if (REDUCED) return;
  if (window.matchMedia('(pointer: coarse)').matches
    && !window.matchMedia('(any-pointer: fine)').matches) return;
  cursorFrame = document.createElement('div');
  cursorFrame.id = 'fx-cursor-frame';
  cursorFrame.setAttribute('aria-hidden', 'true');
  cursorFrame.innerHTML = '<i></i><i></i><i></i><i></i>';
  document.body.appendChild(cursorFrame);
  const tick = () => {
    cfRaf = 0;
    if (!cursorFrame || !cfTarget) return;
    if (!cfCur) cfCur = { ...cfTarget };
    const k = 0.2; // lerp 滞后跟随
    for (const key of ['x', 'y', 'w', 'h']) cfCur[key] += (cfTarget[key] - cfCur[key]) * k;
    cursorFrame.style.transform = `translate(${cfCur.x.toFixed(1)}px, ${cfCur.y.toFixed(1)}px)`;
    cursorFrame.style.width = cfCur.w.toFixed(1) + 'px';
    cursorFrame.style.height = cfCur.h.toFixed(1) + 'px';
    cursorFrame.classList.toggle('snap', !!cfTarget.snap);
    const settled = ['x', 'y', 'w', 'h'].every((key) => Math.abs(cfTarget[key] - cfCur[key]) < 0.4);
    if (!settled && active) cfRaf = requestAnimationFrame(tick);
  };
  window.addEventListener('pointermove', (e) => {
    if (!active || (e.pointerType && e.pointerType !== 'mouse')) {
      if (cursorFrame) cursorFrame.classList.remove('on');
      return;
    }
    const hit = e.target.closest && e.target.closest('.game-card .btn, .topbar .btn, .game-card');
    if (hit) {
      const r = hit.getBoundingClientRect();
      const pad = hit.classList.contains('game-card') ? 5 : 4;
      cfTarget = { x: r.left - pad, y: r.top - pad, w: r.width + pad * 2, h: r.height + pad * 2, snap: true };
    } else {
      cfTarget = { x: e.clientX - 13, y: e.clientY - 13, w: 26, h: 26, snap: false };
    }
    cursorFrame.classList.add('on');
    if (!cfRaf) cfRaf = requestAnimationFrame(tick);
  }, { passive: true });
  document.addEventListener('mouseleave', () => {
    if (cursorFrame) cursorFrame.classList.remove('on');
  });
}

// ---------- 启停（app.js showView 调用） ----------
export function startHomeFx() {
  const layer = buildSealBg();
  ensureFxCanvas();
  if (!built) {
    built = true;
    buildHeroChars();
    wireCardTilt();
    wireMagneticButtons();
    wireScrollReveal();
    wireCursorFrame();
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('click', onClick);
    document.addEventListener('click', onAiButtonClickCapture, true);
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
  if (cursorFrame) cursorFrame.classList.remove('on');
  const layer = document.getElementById('seal-bg');
  if (layer) layer.classList.remove('on');
  ink = [];
  stones = [];
  ripples = [];
  lastInkAt = null;
  if (fxCtx && fxCanvas) fxCtx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
  for (const el of heroChars) {
    el.style.transform = '';
    el.style.color = '';
    heroState.set(el, 0);
  }
}
