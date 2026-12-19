// robot.js —— 站内小机器人「小弈」（2026-12-19 用户要求，状态机思路参考
// grok-icon-study 的图标状态设计，SVG/CSS/JS 全部自己实现，不用其素材）。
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
    <line class="rb-antenna" x1="48" y1="16" x2="48" y2="6"/>
    <circle class="rb-antenna-ball" cx="48" cy="5" r="4"/>
    <rect class="rb-ear" x="10" y="38" width="7" height="16" rx="3.5"/>
    <rect class="rb-ear" x="79" y="38" width="7" height="16" rx="3.5"/>
    <rect class="rb-head" x="16" y="16" width="64" height="52" rx="16"/>
    <rect class="rb-face" x="23" y="24" width="50" height="36" rx="12"/>
    <g class="rb-eyes">
      <g class="rb-eye"><circle class="rb-eye-white" cx="38" cy="40" r="6.5"/><circle class="rb-pupil" cx="38" cy="40" r="3"/></g>
      <g class="rb-eye"><circle class="rb-eye-white" cx="58" cy="40" r="6.5"/><circle class="rb-pupil" cx="58" cy="40" r="3"/></g>
      <path class="rb-eye-happy" d="M32 41 Q38 34 44 41"/>
      <path class="rb-eye-happy" d="M52 41 Q58 34 64 41"/>
      <path class="rb-eye-sad" d="M32 37 L44 42"/>
      <path class="rb-eye-sad" d="M64 37 L52 42"/>
      <path class="rb-eye-closed" d="M32 40 Q38 43 44 40"/>
      <path class="rb-eye-closed" d="M52 40 Q58 43 64 40"/>
    </g>
    <circle class="rb-cheek" cx="30" cy="50" r="3.4"/>
    <circle class="rb-cheek" cx="66" cy="50" r="3.4"/>
    <path class="rb-mouth rb-m-smile" d="M42 52 Q48 57 54 52"/>
    <path class="rb-mouth rb-m-open" d="M42 51 Q48 60 54 51 Q48 54 42 51 Z"/>
    <path class="rb-mouth rb-m-sad" d="M42 56 Q48 51 54 56"/>
    <circle class="rb-mouth rb-m-o" cx="48" cy="53" r="3"/>
    <path class="rb-arm rb-arm-l" d="M20 74 Q10 70 9 60"/>
    <path class="rb-arm rb-arm-r" d="M76 74 Q86 70 87 60"/>
    <rect class="rb-torso" x="34" y="70" width="28" height="16" rx="7"/>
    <circle class="rb-core" cx="48" cy="78" r="4.5"/>
  </g>
  <text class="rb-zzz" x="72" y="18">Z</text>
  <text class="rb-note rb-note-1" x="8" y="26">♪</text>
  <text class="rb-note rb-note-2" x="80" y="34">♫</text>
  <text class="rb-star rb-star-1" x="6" y="20">✦</text>
  <text class="rb-star rb-star-2" x="82" y="16">✦</text>
  <text class="rb-star rb-star-3" x="76" y="52">✦</text>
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
  .rb-head { fill: #2e2110; stroke: #d4a24e; stroke-width: 2; }
  .rb-face { fill: #171006; stroke: rgba(212,162,78,0.4); }
  .rb-ear { fill: #d4a24e; }
  .rb-antenna { stroke: #d4a24e; stroke-width: 2.5; stroke-linecap: round; }
  .rb-antenna-ball { fill: #f0c268; }
  .rb-eye-white { fill: #fff6e0; }
  .rb-pupil { fill: #241a05; transform: translate(var(--look-x,0px), var(--look-y,0px)); transition: transform 0.12s ease-out; }
  .rb-cheek { fill: rgba(240,150,110,0.55); opacity: 0; transition: opacity 0.3s; }
  .rb-mouth { fill: none; stroke: #f0c268; stroke-width: 2.4; stroke-linecap: round; opacity: 0; }
  .rb-m-open { fill: #f0c268; }
  .rb-m-smile { opacity: 1; }
  .rb-eye-happy, .rb-eye-sad, .rb-eye-closed {
    fill: none; stroke: #fff6e0; stroke-width: 2.6; stroke-linecap: round; opacity: 0;
  }
  .rb-arm { fill: none; stroke: #d4a24e; stroke-width: 5; stroke-linecap: round; }
  .rb-torso { fill: #2e2110; stroke: #d4a24e; stroke-width: 2; }
  .rb-core { fill: #f0c268; }
  .rb-zzz, .rb-note, .rb-star { fill: #f0c268; font-size: 15px; font-weight: 800; opacity: 0; }
  .rb-body-g { transform-origin: 48px 86px; animation: rbBreathe 3.2s ease-in-out infinite; }
  @keyframes rbBreathe { 0%,100% { transform: translateY(0) scale(1,1); } 50% { transform: translateY(-1.6px) scale(1.012,0.99); } }
  #obg-robot.blink .rb-eye { transform: scaleY(0.12); }
  #obg-robot.wink .rb-eye:first-child { transform: scaleY(0.12); }
  .rb-eye { transform-origin: center; transform-box: fill-box; transition: transform 0.07s ease; }
  /* 开心/庆祝：弯弯眼+张嘴+跳+星星 */
  #obg-robot[data-state="happy"] .rb-eye, #obg-robot[data-state="win"] .rb-eye { opacity: 0; }
  #obg-robot[data-state="happy"] .rb-eye-happy, #obg-robot[data-state="win"] .rb-eye-happy { opacity: 1; }
  #obg-robot[data-state="happy"] .rb-m-smile, #obg-robot[data-state="win"] .rb-m-smile { opacity: 0; }
  #obg-robot[data-state="happy"] .rb-m-open, #obg-robot[data-state="win"] .rb-m-open { opacity: 1; }
  #obg-robot[data-state="happy"] .rb-cheek, #obg-robot[data-state="win"] .rb-cheek { opacity: 1; }
  #obg-robot[data-state="happy"] .rb-body-g { animation: rbJump 0.55s cubic-bezier(0.2,1.6,0.4,1) 2; }
  #obg-robot[data-state="win"] .rb-body-g { animation: rbJump 0.5s cubic-bezier(0.2,1.6,0.4,1) infinite; }
  #obg-robot[data-state="win"] .rb-star { animation: rbPop 0.9s ease-in-out infinite; }
  #obg-robot[data-state="win"] .rb-star-2 { animation-delay: 0.25s; }
  #obg-robot[data-state="win"] .rb-star-3 { animation-delay: 0.5s; }
  #obg-robot[data-state="win"] .rb-arm-l { animation: rbWaveL 0.5s ease-in-out infinite alternate; transform-origin: 20px 74px; }
  #obg-robot[data-state="win"] .rb-arm-r { animation: rbWaveR 0.5s ease-in-out infinite alternate; transform-origin: 76px 74px; }
  @keyframes rbJump { 0%,100% { transform: translateY(0) scale(1,1); } 35% { transform: translateY(-11px) scale(0.96,1.05); } 65% { transform: translateY(0) scale(1.06,0.92); } }
  @keyframes rbPop { 0%,100% { opacity: 0; transform: translateY(3px) scale(0.6); } 50% { opacity: 1; transform: translateY(-3px) scale(1.15); } }
  @keyframes rbWaveL { from { transform: rotate(0deg); } to { transform: rotate(-38deg); } }
  @keyframes rbWaveR { from { transform: rotate(0deg); } to { transform: rotate(38deg); } }
  /* 沮丧：八字眉+瘪嘴+垂头 */
  #obg-robot[data-state="lose"] .rb-eye { opacity: 0; }
  #obg-robot[data-state="lose"] .rb-eye-sad { opacity: 1; }
  #obg-robot[data-state="lose"] .rb-m-smile { opacity: 0; }
  #obg-robot[data-state="lose"] .rb-m-sad { opacity: 1; }
  #obg-robot[data-state="lose"] .rb-body-g { animation: rbDroop 1.6s ease-in-out infinite; }
  @keyframes rbDroop { 0%,100% { transform: translateY(2.5px) rotate(-2deg); } 50% { transform: translateY(4px) rotate(2deg); } }
  /* 思考：眼睛上瞟+o嘴+点头 */
  #obg-robot[data-state="thinking"] .rb-pupil { transform: translate(2.2px,-2.4px); }
  #obg-robot[data-state="thinking"] .rb-m-smile { opacity: 0; }
  #obg-robot[data-state="thinking"] .rb-m-o { opacity: 1; }
  #obg-robot[data-state="thinking"] .rb-body-g { animation: rbNod 0.7s ease-in-out infinite; }
  @keyframes rbNod { 0%,100% { transform: rotate(0deg); } 50% { transform: rotate(3.5deg) translateY(1px); } }
  /* 律动：左右摇摆+音符 */
  #obg-robot[data-state="groove"] .rb-body-g { animation: rbGroove 0.62s ease-in-out infinite; }
  #obg-robot[data-state="groove"] .rb-note { animation: rbPop 1.1s ease-in-out infinite; }
  #obg-robot[data-state="groove"] .rb-note-2 { animation-delay: 0.4s; }
  @keyframes rbGroove { 0%,100% { transform: rotate(-4deg) translateY(0); } 50% { transform: rotate(4deg) translateY(-3px); } }
  /* 说话：嘴巴开合 */
  #obg-robot[data-state="talk"] .rb-m-smile { opacity: 0; }
  #obg-robot[data-state="talk"] .rb-m-o { opacity: 1; animation: rbTalk 0.42s ease-in-out infinite; transform-origin: 48px 53px; }
  @keyframes rbTalk { 0%,100% { transform: scale(1,0.45); } 50% { transform: scale(1,1.25); } }
  /* 打盹：闭眼+Zzz+慢呼吸 */
  #obg-robot[data-state="sleep"] .rb-eye { opacity: 0; }
  #obg-robot[data-state="sleep"] .rb-eye-closed { opacity: 1; }
  #obg-robot[data-state="sleep"] .rb-m-smile { opacity: 0; }
  #obg-robot[data-state="sleep"] .rb-m-o { opacity: 1; }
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
