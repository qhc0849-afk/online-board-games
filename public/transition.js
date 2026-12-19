// transition.js —— 界面转场（2026-12-19 三轮合并；第三轮修「一个转场出现好几次」）：
//   幕布一律「由上往下落下来覆盖」→ 盖稳后才切换页面 →「由下往上揭开」。
//   每次页面切换只播一次完整幕布：
//   - coverThen(cb, holdMs, key)：先盖，盖稳执行 cb，再揭开。忙时按 key 去重——
//     同 key 的重复调用直接丢弃（重复触发根因之一）；不同 key 串行排队。
//   - cb 执行期间 isCurtainCovered()=true：cb 里再调 showView 等切换直接切，
//     不再排第二次幕布（人机开局 startFlash 幕布下 startAiGame→showView 曾叠三层）。
//   - coverReveal() 兼容旧调用 = coverThen 空操作（app.js 已不再用它做第二次盖幕）。
//   - revealOnly() 页面刚打开幕布视作已盖着，直接揭开（从博客回来），防重入。
//   - whenRevealed(cb) 幕布忙时排到揭开后（PK splash），且若揭开后立刻又有
//     新幕布开始，继续排队等下一次揭开，绝不在幕布下播放。
//   - startFlash(cb, dur, spot, hooks) 人机开局仪式：闪烁→聚光→幕布落下→
//     cb 进对局（covered 期间）→揭开。全局只允许一个在跑，重复调用丢弃；
//     点任意处跳过只衔接一次幕布，不产生第二次。
//   幕布元素 dataset.count 记录盖幕次数（线上实测计数用）。
// prefers-reduced-motion 时直接放行，不挡操作。

const REDUCED = typeof window !== 'undefined'
  && window.matchMedia
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const COVER_MS = 560;  // 幕布由上往下落下来
const REVEAL_MS = 620; // 幕布由下往上揭开

let busy = false;        // 幕布动画进行中（盖/停/揭任一阶段）
let covered = false;     // 幕布已盖稳、正在执行切换回调
let activeKey = null;    // 当前幕布的去重 key
const pending = [];      // 排队的不同 key 转场 {key, run}
const revealQueue = [];  // 等揭开后执行的回调（PK splash 等）
let startFlashActive = false;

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
  el.dataset.count = String(Number(el.dataset.count || 0) + 1);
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
    activeKey = null;
    // 先启动排队的下一个转场（不同 key 的真实切换），PK 等揭开回调
    // 若撞上新幕布就继续排队，绝不在幕布下播放。
    const next = pending.shift();
    if (next) next.run();
    if (!busy) {
      const queued = revealQueue.splice(0);
      for (const cb of queued) { try { cb(); } catch (e) { /* 忽略 */ } }
    }
    if (done) done();
  }, REVEAL_MS);
}

export function isTransitionBusy() { return busy; }
/** 幕布已盖稳、正在幕布下切页面：此时再切视图直接切，不再盖第二次。 */
export function isCurtainCovered() { return covered; }

/** 幕布忙时排队到揭开后；不忙立即执行。PK/VS splash 用它避免在幕布下播放。 */
export function whenRevealed(cb) {
  if (!busy) { cb(); return; }
  revealQueue.push(cb);
}

/**
 * 先盖幕布（由上往下落），盖稳后执行 cb，随后由下往上揭开。
 * key 用于去重：同一 key 在当前幕布/队列中已存在时重复调用直接丢弃，
 * 保证一次切换只播一次幕布。不同 key 串行排队。
 */
export function coverThen(cb, holdMs = 120, key = null) {
  if (REDUCED) { cb(); return; }
  if (covered) { cb(); return; } // 已在幕布下：直接切，不叠第二层
  if (busy) {
    if (key && (key === activeKey || pending.some((p) => p.key === key))) return;
    pending.push({ key, run: () => coverThen(cb, holdMs, key) });
    return;
  }
  busy = true;
  activeKey = key;
  const el = ensureOverlay();
  coverDrop(el);
  setTimeout(() => {
    covered = true;
    // cb 可能是异步的（如幕布下 loadShared 后才 enterRoomView）：
    // 等它完成（上限 4 秒）再揭开，期间 covered 保持，内部切视图不再叠幕布。
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      covered = false;
      setTimeout(() => revealUp(el), holdMs);
    };
    try {
      const r = cb();
      if (r && typeof r.then === 'function') {
        setTimeout(finish, 4000);
        r.then(finish, finish);
      } else finish();
    } catch (e) { finish(); }
  }, COVER_MS);
}

/** 兼容旧接口：等价一次空转场（调用方不应再用它做第二次盖幕）。 */
export function coverReveal(holdMs = 180) {
  coverThen(() => {}, holdMs, 'cover-reveal');
}

/** 页面刚打开、幕布视作已盖着：直接由下往上揭开（从博客回大厅）。 */
export function revealOnly() {
  if (REDUCED || busy) return;
  busy = true;
  activeKey = 'reveal-only';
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
 * 4) cb 进入对局（covered 期间，cb 内的 showView 直接切、不再盖幕）；
 * 5) 幕布由下往上揭开。
 * 点任意处跳过：立即衔接到第 3 步幕布落下（只衔接一次），
 * 并回调 hooks.onSkip()（开局音快速渐弱、VS 音效压低，避免叠打）。
 * 全局防重入：已有一个开局仪式在跑时重复调用直接丢弃。
 */
export function startFlash(cb, durationMs = 950, spot = null, hooks = {}) {
  if (REDUCED) { cb(); return; }
  if (startFlashActive) return;
  startFlashActive = true;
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
      activeKey = 'start-flash';
      const curtain = ensureOverlay();
      coverDrop(curtain); // 幕布落下，棋子（z 低于幕布）一并被盖住
      // 幕布落下过半后撤掉闪烁层，避免揭开时还露着
      timers.push(setTimeout(cleanupFlash, Math.floor(COVER_MS * 0.6)));
      timers.push(setTimeout(() => {
        phase = 'done';
        cleanupFlash();
        covered = true;
        // cb 异步（startAiGame 先 loadShared 再 enterRoomView）时等它完成
        // 再揭开，covered 期间内部 showView 直接切，不再排第二层幕布。
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          covered = false;
          startFlashActive = false;
          timers.push(setTimeout(() => revealUp(curtain), 140));
        };
        try {
          const r = cb();
          if (r && typeof r.then === 'function') {
            timers.push(setTimeout(finish, 4000));
            r.then(finish, finish);
          } else finish();
        } catch (e) { finish(); }
      }, COVER_MS));
    };
    if (busy) {
      if (activeKey === 'start-flash' || pending.some((p) => p.key === 'start-flash')) {
        startFlashActive = false;
        cleanupFlash();
        return;
      }
      pending.push({ key: 'start-flash', run: go });
    } else go();
  };

  const onSkipClick = () => {
    if (phase !== 'stage') return;
    if (hooks.onSkip) { try { hooks.onSkip(); } catch (e) { /* 忽略 */ } }
    beginCover(); // 平滑衔接幕布，不硬切；phase 守卫保证只衔接一次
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
