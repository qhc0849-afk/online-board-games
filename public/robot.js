// robot.js —— 站内小机器人（Grok bot 式黑色 blob 形象，2026-12-19 用户要求
// 「完全是 grok bot 的形象」；造型特征参考 grok-icon-study，SVG/CSS/JS 原创重绘，
// 不复制其图片素材/几何数据/代码）。
// 位置：左下角，不挡棋盘与右下角音乐/聊天按钮；移动端缩小并抬高避开底部页签。
// 状态（优先级高→低）：win 庆祝 / lose 沮丧（app.js robotEvent 触发）>
//   happy 点击开心 > thinking 落子思考 > talk 打开 AI 聊天 > groove 音乐律动 >
//   sleep 长时间无操作打盹 > gaze 鼠标靠近注视跟随 > idle 待机呼吸眨眼。
// 性能：注视跟随 rAF 节流只写 CSS 变量；页面隐藏暂停动画；reduced-motion 静止。

const REDUCED = typeof window !== 'undefined'
  && window.matchMedia
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let root = null;
let bubble = null;
let state = 'idle';
let stateUntil = 0;      // 临时状态（happy/thinking/win/lose）到期时间
let lastAction = Date.now();
let musicPlaying = false;
let chatOpen = false;
let gazeNear = false;
let blinkTimer = 0;
let tickTimer = 0;

const TIPS = {
  zh: {
    idle: ['陪你下棋呀', '点我试试', '今天下哪种棋？'],
    happy: ['嘿嘿！', '好痒好痒', '再点一下？'],
    thinking: ['这步有意思…', '让我想想', '好棋！'],
    win: ['算你牛逼！', '赢啦赢啦！'],
    lose: ['菜就多练…', '下局扳回来'],
    groove: ['♪ 跟着节奏', '这歌不错'],
    talk: ['大圣在右边', '问他去吧'],
    sleep: ['Zzz…'],
  },
  en: {
    idle: ['Play a game?', 'Tap me', 'Which game today?'],
    happy: ['Hehe!', 'That tickles'],
    thinking: ['Nice move…', 'Let me think'],
    win: ['You win!', 'Brilliant!'],
    lose: ['Rematch?', 'Next game!'],
    groove: ['♪ Grooving', 'Nice song'],
    talk: ['Ask the Sage', 'Chat is open'],
    sleep: ['Zzz…'],
  },
};

function lang() {
  try { return localStorage.getItem('obg_lang') === 'en' ? 'en' : 'zh'; }
  catch (e) { return 'zh'; }
}

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

function setState(next, holdMs = 0, showTip = true) {
  if (!root) return;
  state = next;
  stateUntil = holdMs ? Date.now() + holdMs : 0;
  root.dataset.state = next;
  if (bubble) {
    const tips = TIPS[lang()][next] || TIPS[lang()].idle;
    bubble.textContent = pick(tips);
    bubble.classList.toggle('show', showTip && next !== 'idle' && next !== 'gaze');
  }
}

function baseState() {
  if (chatOpen) return 'talk';
  if (musicPlaying) return 'groove';
  if (Date.now() - lastAction > 60000) return 'sleep';
  if (gazeNear) return 'gaze';
  return 'idle';
}

function refresh() {
  if (stateUntil && Date.now() < stateUntil) return;
  if (stateUntil) stateUntil = 0;
  const next = baseState();
  if (next !== state) setState(next, 0, next === 'sleep' || next === 'groove' || next === 'talk');
}

/** app.js 等外部触发：robotEvent('win' | 'lose' | 'thinking' | 'happy') */
const PRIORITY = { win: 5, lose: 5, happy: 4, thinking: 3 };
export function robotEvent(name) {
  lastAction = Date.now();
  // 临时状态优先级：庆祝/沮丧不被落子思考盖掉（AI 落子记录变化会连发 thinking）
  if (stateUntil && Date.now() < stateUntil
    && (PRIORITY[name] || 0) < (PRIORITY[state] || 0)) return;
  if (name === 'win') setState('win', 4200);
  else if (name === 'lose') setState('lose', 4200);
  else if (name === 'thinking') setState('thinking', 2200);
  else if (name === 'happy') setState('happy', 1300);
}

const SVG = `
<svg viewBox="0 0 96 96" aria-hidden="true">
  <g class="rb-body-g">
    <path class="rb-blob" d="M48 5 C69 5 85.5 21 87.5 45 C89 66 80 86 62 90.5 C52 93 44 93 34 90.5 C16 86 7 66 8.5 45 C10.5 21 27 5 48 5 Z"/>
    <ellipse class="rb-shine" cx="31" cy="20" rx="15" ry="6" transform="rotate(-26 31 20)"/>
    <g class="rb-eyes">
      <g class="rb-eye"><rect class="rb-eye-shape" x="29" y="27" width="12" height="27" rx="6" transform="rotate(26 35 40)"/></g>
      <g class="rb-eye"><rect class="rb-eye-shape" x="55" y="27" width="12" height="27" rx="6" transform="rotate(26 61 40)"/></g>
      <path class="rb-eye-happy" d="M28 48 Q36 36 45 45"/>
      <path class="rb-eye-happy" d="M54 48 Q62 36 71 45"/>
      <path class="rb-eye-sad" d="M29 34 L44 44"/>
      <path class="rb-eye-sad" d="M70 34 L55 44"/>
      <path class="rb-eye-closed" d="M29 44 Q37 49 45 43"/>
      <path class="rb-eye-closed" d="M55 44 Q63 49 71 43"/>
    </g>
    <ellipse class="rb-mouth-dot" cx="50" cy="68" rx="4.4" ry="3"/>
  </g>
  <text class="rb-zzz" x="76" y="18">Z</text>
  <text class="rb-note rb-note-1" x="2" y="26">♪</text>
  <text class="rb-note rb-note-2" x="84" y="34">♫</text>
  <text class="rb-star rb-star-1" x="0" y="20">✦</text>
  <text class="rb-star rb-star-2" x="86" y="16">✦</text>
  <text class="rb-star rb-star-3" x="84" y="58">✦</text>
</svg>`;

const CSS = `
  #obg-robot {
    position: fixed; left: 14px; bottom: 14px; z-index: 88;
    width: 74px; height: 74px; cursor: pointer;
    -webkit-tap-highlight-color: transparent; user-select: none;
    filter: drop-shadow(0 8px 18px rgba(0,0,0,0.55));
  }
  #obg-robot svg { width: 100%; height: 100%; overflow: visible; }
  #obg-robot .rb-bubble {
    position: absolute; left: 62px; bottom: 56px; white-space: nowrap;
    background: rgba(32,24,13,0.82); color: #ffe9b8; font-size: 12px; font-weight: 600;
    border: 1px solid rgba(212,162,78,0.55); border-radius: 10px 10px 10px 2px;
    padding: 5px 9px; opacity: 0; transform: translateY(4px) scale(0.92);
    transform-origin: bottom left; pointer-events: none;
    transition: opacity 0.25s ease, transform 0.25s cubic-bezier(0.2,1.4,0.4,1);
    text-shadow: 0 1px 2px rgba(0,0,0,0.9);
    backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
  }
  #obg-robot .rb-bubble.show { opacity: 1; transform: translateY(0) scale(1); }
  .rb-blob { fill: #0a0a0c; stroke: rgba(255,240,210,0.34); stroke-width: 1.6; }
  .rb-shine { fill: rgba(255,255,255,0.09); }
  .rb-eyes { transform: translate(var(--look-x,0px), var(--look-y,0px)); transition: transform 0.14s ease-out; }
  .rb-eye-shape { fill: #ffffff; }
  .rb-mouth-dot { fill: #ffffff; opacity: 0; }
  .rb-eye-happy, .rb-eye-sad, .rb-eye-closed {
    fill: none; stroke: #ffffff; stroke-width: 3.4; stroke-linecap: round; opacity: 0;
  }
  .rb-zzz, .rb-note, .rb-star { fill: #f0c268; font-size: 15px; font-weight: 800; opacity: 0; }
  .rb-body-g { transform-origin: 48px 86px; animation: rbBreathe 3.2s ease-in-out infinite; }
  @keyframes rbBreathe { 0%,100% { transform: translateY(0) scale(1,1) rotate(0deg); } 28% { transform: translateY(-2.4px) scale(0.978,1.028) rotate(-1.1deg); } 52% { transform: translateY(0.8px) scale(1.032,0.968) rotate(0.8deg); } 74% { transform: translateY(-1.2px) scale(0.994,1.01) rotate(-0.4deg); } }
  #obg-robot.blink .rb-eye { transform: scaleY(0.12); }
  #obg-robot.wink .rb-eye:first-child { transform: scaleY(0.12); }
  .rb-eye { transform-origin: center; transform-box: fill-box; transition: transform 0.07s ease; }
  /* 开心/庆祝：弯弯眼+张嘴+跳+星星 */
  #obg-robot[data-state="happy"] .rb-eye, #obg-robot[data-state="win"] .rb-eye { opacity: 0; }
  #obg-robot[data-state="happy"] .rb-eye-happy, #obg-robot[data-state="win"] .rb-eye-happy { opacity: 1; }
  #obg-robot[data-state="happy"] .rb-mouth-dot, #obg-robot[data-state="win"] .rb-mouth-dot { opacity: 1; }
  #obg-robot[data-state="happy"] .rb-body-g { animation: rbJump 0.55s cubic-bezier(0.2,1.6,0.4,1) 2; }
  #obg-robot[data-state="win"] .rb-body-g { animation: rbJump 0.5s cubic-bezier(0.2,1.6,0.4,1) infinite; }
  #obg-robot[data-state="win"] .rb-star { animation: rbPop 0.9s ease-in-out infinite; }
  #obg-robot[data-state="win"] .rb-star-2 { animation-delay: 0.25s; }
  #obg-robot[data-state="win"] .rb-star-3 { animation-delay: 0.5s; }
  @keyframes rbJump { 0%,100% { transform: translateY(0) scale(1,1); } 35% { transform: translateY(-11px) scale(0.96,1.05); } 65% { transform: translateY(0) scale(1.06,0.92); } }
  @keyframes rbPop { 0%,100% { opacity: 0; transform: translateY(3px) scale(0.6); } 50% { opacity: 1; transform: translateY(-3px) scale(1.15); } }
  /* 沮丧：八字眉+瘪嘴+垂头 */
  #obg-robot[data-state="lose"] .rb-eye { opacity: 0; }
  #obg-robot[data-state="lose"] .rb-eye-sad { opacity: 1; }
  #obg-robot[data-state="lose"] .rb-mouth-dot { opacity: 0.85; transform: scale(0.7,0.45); transform-origin: 50px 68px; }
  #obg-robot[data-state="lose"] .rb-body-g { animation: rbDroop 1.6s ease-in-out infinite; }
  @keyframes rbDroop { 0%,100% { transform: translateY(2.5px) rotate(-2deg); } 50% { transform: translateY(4px) rotate(2deg); } }
  /* 思考：眼睛上瞟+o嘴+点头 */
  #obg-robot[data-state="thinking"] .rb-eyes { transform: translate(2.4px,-3px) scale(0.92); transform-origin: 48px 42px; }
  #obg-robot[data-state="thinking"] .rb-mouth-dot { opacity: 0.9; transform: scale(0.55); transform-origin: 50px 68px; }
  #obg-robot[data-state="thinking"] .rb-body-g { animation: rbNod 0.7s ease-in-out infinite; }
  @keyframes rbNod { 0%,100% { transform: rotate(0deg); } 50% { transform: rotate(3.5deg) translateY(1px); } }
  /* 好奇注视：身体朝鼠标侧倾（curious 式） */
  #obg-robot[data-state="gaze"] .rb-body-g { animation: rbCurious 1.5s ease-in-out infinite; }
  @keyframes rbCurious { 0%,100% { transform: rotate(-2.6deg) translateY(-1px) scale(0.99,1.015); } 50% { transform: rotate(2.2deg) translateY(-2px) scale(0.985,1.02); } }
  /* 律动：左右摇摆+音符 */
  #obg-robot[data-state="groove"] .rb-body-g { animation: rbGroove 0.62s ease-in-out infinite; }
  #obg-robot[data-state="groove"] .rb-note { animation: rbPop 1.1s ease-in-out infinite; }
  #obg-robot[data-state="groove"] .rb-note-2 { animation-delay: 0.4s; }
  @keyframes rbGroove { 0%,100% { transform: rotate(-4deg) translateY(0); } 50% { transform: rotate(4deg) translateY(-3px); } }
  /* 说话：嘴巴开合 */
  #obg-robot[data-state="talk"] .rb-mouth-dot { opacity: 1; animation: rbTalk 0.42s ease-in-out infinite; transform-origin: 50px 68px; }
  @keyframes rbTalk { 0%,100% { transform: scale(1,0.45); } 50% { transform: scale(1,1.25); } }
  /* 打盹：闭眼+Zzz+慢呼吸 */
  #obg-robot[data-state="sleep"] .rb-eye { opacity: 0; }
  #obg-robot[data-state="sleep"] .rb-eye-closed { opacity: 1; }
  #obg-robot[data-state="sleep"] .rb-mouth-dot { opacity: 0.7; transform: scale(0.5); transform-origin: 50px 68px; }
  #obg-robot[data-state="sleep"] .rb-body-g { animation: rbBreathe 4.6s ease-in-out infinite; }
  #obg-robot[data-state="sleep"] .rb-zzz { animation: rbZzz 2.2s ease-in-out infinite; }
  @keyframes rbZzz { 0% { opacity: 0; transform: translate(0,4px) scale(0.7); } 40% { opacity: 1; } 100% { opacity: 0; transform: translate(7px,-11px) scale(1.25); } }
  #obg-robot.paused svg * { animation-play-state: paused !important; }
  @media (max-width: 720px) {
    #obg-robot { width: 56px; height: 56px; left: 10px; bottom: 76px; }
    #obg-robot .rb-bubble { left: 46px; bottom: 44px; font-size: 11px; }
  }
  @media (prefers-reduced-motion: reduce) {
    #obg-robot svg * { animation: none !important; }
  }
`;

export function initRobot() {
  if (root) return;
  const style = document.createElement('style');
  style.id = 'obg-robot-style';
  style.textContent = CSS;
  document.head.appendChild(style);

  root = document.createElement('div');
  root.id = 'obg-robot';
  root.dataset.state = 'idle';
  root.setAttribute('role', 'button');
  root.setAttribute('aria-label', lang() === 'en' ? 'Little robot companion' : '小机器人小弈');
  root.innerHTML = SVG + '<div class="rb-bubble"></div>';
  document.body.appendChild(root);
  bubble = root.querySelector('.rb-bubble');

  root.addEventListener('click', () => robotEvent('happy'));

  // 注视跟随：鼠标靠近时瞳孔朝鼠标方向（rAF 节流，只写 CSS 变量）
  let raf = 0;
  let mx = 0; let my = 0;
  window.addEventListener('pointermove', (e) => {
    mx = e.clientX; my = e.clientY;
    lastAction = Date.now();
    if (raf || REDUCED) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (!root) return;
      const r = root.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const dx = mx - cx;
      const dy = my - cy;
      const dist = Math.hypot(dx, dy) || 1;
      gazeNear = dist < 340;
      const k = Math.min(1, dist / 220) * 2.6;
      root.style.setProperty('--look-x', (dx / dist * k).toFixed(2) + 'px');
      root.style.setProperty('--look-y', (dy / dist * k).toFixed(2) + 'px');
      refresh();
    });
  }, { passive: true });
  window.addEventListener('pointerdown', () => { lastAction = Date.now(); refresh(); }, { passive: true });
  window.addEventListener('keydown', () => { lastAction = Date.now(); refresh(); });

  // 落子思考：棋盘点按 + 着法记录新增（人机/真人落子都覆盖）
  const board = document.getElementById('board-canvas');
  if (board) board.addEventListener('pointerdown', () => robotEvent('thinking'));
  const moves = document.getElementById('moves-list');
  if (moves && window.MutationObserver) {
    let lastCount = moves.children.length;
    new MutationObserver(() => {
      const n = moves.children.length;
      if (n > lastCount) robotEvent('thinking');
      lastCount = n;
    }).observe(moves, { childList: true });
  }

  // 音乐律动：观察灵动岛 playing 类
  const island = document.querySelector('.music-island');
  if (island && window.MutationObserver) {
    const sync = () => {
      musicPlaying = island.classList.contains('playing') && !island.hidden;
      refresh();
    };
    new MutationObserver(sync).observe(island, { attributes: true, attributeFilter: ['class', 'hidden'] });
    sync();
  }

  // 打开 AI 聊天：观察面板 hidden
  const panel = document.querySelector('.ai-panel');
  if (panel && window.MutationObserver) {
    const sync = () => {
      chatOpen = !panel.hidden;
      // 打开聊天立刻说话，不等沮丧/思考等临时状态过期（庆祝除外）
      if (chatOpen && state !== 'win') stateUntil = 0;
      refresh();
    };
    new MutationObserver(sync).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
    sync();
  }

  // 眨眼 + 状态到期/打盹检查
  const blink = () => {
    if (!root || document.hidden || REDUCED) return;
    if (state === 'idle' || state === 'gaze' || state === 'groove' || state === 'talk') {
      // 偶尔单眼 wink（借鉴 grok-icon-study 的眨眼/wink 分层，自己实现）
      const wink = Math.random() < 0.18;
      root.classList.add(wink ? 'wink' : 'blink');
      setTimeout(() => root && root.classList.remove('blink', 'wink'), wink ? 320 : 130);
    }
  };
  blinkTimer = setInterval(blink, 3400);
  tickTimer = setInterval(refresh, 1000);
  document.addEventListener('visibilitychange', () => {
    if (root) root.classList.toggle('paused', document.hidden);
  });
  window.addEventListener('obg:robot', (e) => robotEvent(e.detail));
}
