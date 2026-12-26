// robot.js —— 站内陪下棋的火柴人「小弈」（2026-12-26 改版：橙色粗线条火柴人）。
// 造型与全部代码均为原创：大号空心圆头（无五官）、纯橙色粗圆头线条躯干与
// 带肘/膝关节的两段式四肢，只借鉴「橙色粗线条火柴人」这一通用风格与经典
// 火柴人动画的流畅感（弹簧惯性、关节延迟跟随、拉伸挤压、落地缓冲、重心
// 转移），不复制任何现有角色的造型、素材或逐帧动作。
// 实现：Canvas + requestAnimationFrame 逐帧物理——每个姿态参数（重心、躯干
// 倾角、头、手/脚目标点、表情）都是带速度的弹簧，朝当前状态的目标姿态运动，
// 手脚弹簧更软所以天然滞后于躯干；肘/膝由两段骨骼 IK 解算；跳跃是重力
// 弹道 + 落地挤压冲量。状态切换因此自动平滑过渡，不瞬切、不跳变。
// 位置：左下角，不挡棋盘与右下角音乐/聊天按钮；移动端缩小并抬高避开底部页签。
// 状态（优先级高→低）：win 庆祝 / lose 沮丧（app.js robotEvent 触发）>
//   happy 点击开心 > thinking 落子思考 > talk 打开 AI 聊天 > groove 音乐律动 >
//   sleep 长时间无操作打盹 > gaze 鼠标靠近注视跟随 > idle 待机呼吸眨眼。
// 性能：单 Canvas、DPR 缩放保证清晰；页面隐藏暂停 rAF；
//   reduced-motion 只画一帧静止姿态（状态变化时重画该状态的静态姿态）。

const REDUCED = typeof window !== 'undefined'
  && window.matchMedia
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let root = null;
let bubble = null;
let canvas = null;
let ctx = null;
let state = 'idle';
let stateStart = 0;      // 进入当前状态的时刻（performance.now）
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
  const changed = next !== state;
  state = next;
  if (changed) {
    stateStart = performance.now();
    // 进入开心/庆祝：先蓄力下蹲一小会儿再起跳（anticipation）
    if (next === 'happy' || next === 'win') nextJumpAt = stateStart + 170;
    if (next === 'lose') sighAt = stateStart + 650;
  }
  stateUntil = holdMs ? Date.now() + holdMs : 0;
  root.dataset.state = next;
  if (bubble) {
    const tips = TIPS[lang()][next] || TIPS[lang()].idle;
    bubble.textContent = pick(tips);
    bubble.classList.toggle('show', showTip && next !== 'idle' && next !== 'gaze');
  }
  if (REDUCED) drawStatic();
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

// ---------------------------------------------------------------------------
// 火柴人物理：姿态参数弹簧 + 两段骨骼 IK + 跳跃弹道 + 粒子
// 逻辑坐标系 100 x 130，地面 y=118，中心 x=50；绘制时按容器尺寸与 DPR 缩放。
// ---------------------------------------------------------------------------
const W = 100;
const H = 130;
const GROUND = 118;
const CX = 50;
const TORSO = 24;          // 髋到肩
const HEAD_R = 13;
const UPPER_ARM = 16;
const FORE_ARM = 15;
const THIGH = 20;
const SHIN = 20;
const GRAVITY = 2400;      // 逻辑像素 / 秒^2

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, k) => a + (b - a) * k;

// 弹簧参数：value/velocity，stiffness 越小越滞后、zeta<1 会过冲回弹。
// 躯干硬、手脚软、头最软——关节延迟跟随就是这么来的。
function spring(v, k, zeta) { return { v, vel: 0, k, zeta }; }
const P = {
  hipX: spring(0, 70, 0.72),
  lean: spring(0, 80, 0.7),          // 躯干倾角（弧度，正 = 向右倾）
  headTilt: spring(0, 55, 0.5),
  headDrop: spring(0, 60, 0.65),     // 垂头程度 0..1
  handLx: spring(-13, 95, 0.55), handLy: spring(27, 95, 0.55),
  handRx: spring(13, 95, 0.55), handRy: spring(27, 95, 0.55),
  footLx: spring(-10, 150, 0.75), footLy: spring(36, 150, 0.75),
  footRx: spring(10, 150, 0.75), footRy: spring(36, 150, 0.75),
  armPoleY: spring(0.35, 80, 0.8),   // 肘部朝外/朝下的极向
  legPoleY: spring(0.25, 80, 0.8),   // 膝盖极向（坐下时朝上）
  smile: spring(0.3, 110, 0.8),      // -1 沮丧 .. 1 大笑
  mouth: spring(0, 160, 0.9),        // 张嘴程度
  eyelid: spring(0, 220, 1),         // 0 睁眼 .. 1 闭眼
  brow: spring(0, 110, 0.8),         // -1 八字眉 .. 1 挑眉
  lookX: spring(0, 170, 0.9), lookY: spring(0, 170, 0.9),
  squash: spring(0, 260, 0.42),      // 拉伸挤压（正 = 纵向拉长）
};
let stiffnessScale = 1;              // lose 时整体变慢变沉，win 时更弹
let jumpH = 0;                       // 离地高度
let jumpV = 0;                       // 竖直速度（正 = 上升）
let airborne = false;
let nextJumpAt = 0;
let sighAt = 0;
let lookTarget = { x: 0, y: 0 };     // 鼠标方向（归一化）
let blinkUntil = 0;
let idleTilt = 0;
let idleTiltAt = 0;
let idleLook = { x: 0, y: 0 };
let idleLookAt = 0;
let particles = [];
let spawnAcc = 0;
let joints = null;                   // 最近一帧关节坐标（调试/采样用）
let frameTimes = [];                 // 最近帧间隔（ms），调试统计用
let workTimes = [];                  // 最近每帧 update+draw 自耗时（ms）
let sampling = null;                 // 调试采样缓冲

/** 当前状态的目标姿态。t = 全局秒，ts = 进入状态后秒。手/脚目标点为
 *  相对肩/髋的身体坐标（x 右、y 下）。 */
function poseTargets(t, ts, now) {
  const g = {
    hipX: 0, lean: 0, headTilt: 0, headDrop: 0,
    handLx: -13, handLy: 27, handRx: 13, handRy: 27,
    footLx: -10, footLy: 36, footRx: 10, footRy: 36,
    armPoleY: 0.35, legPoleY: 0.25,
    smile: 0.3, mouth: 0, eyelid: 0, brow: 0,
    lookX: 0, lookY: 0, squash: 0,
  };
  const breath = Math.sin(t * (Math.PI * 2 / 3.4));
  if (state === 'idle') {
    // 呼吸起伏 + 重心左右微移（承重腿更直）+ 偶尔歪头/环顾 + 手端小动作
    const sway = Math.sin(t * (Math.PI * 2 / 6.5));
    g.hipX = 2.6 * sway;
    g.lean = 0.03 * Math.sin(t * (Math.PI * 2 / 6.5) + 0.6);
    g.footLy = 35.4 + 0.9 * sway;
    g.footRy = 35.4 - 0.9 * sway;
    g.handLy = 27 + 1.3 * breath;
    g.handRy = 27 + 1.3 * breath;
    g.handLx = -13 - 0.7 * breath;
    g.handRx = 13 + 0.7 * breath;
    const micro = Math.pow(Math.max(0, Math.sin(t * 0.23 + 1)), 8);
    g.handRx += 0.9 * Math.sin(t * 7.3) * micro;
    g.handRy += 0.7 * Math.cos(t * 6.1) * micro;
    if (now > idleTiltAt) {
      idleTilt = Math.random() < 0.45 ? (Math.random() - 0.5) * 0.34 : 0;
      idleTiltAt = now + 2600 + Math.random() * 3200;
    }
    if (now > idleLookAt) {
      idleLook = { x: (Math.random() - 0.5) * 1.1, y: (Math.random() - 0.5) * 0.6 };
      idleLookAt = now + 2200 + Math.random() * 3000;
    }
    g.headTilt = idleTilt + 0.02 * breath;
    g.lookX = idleLook.x;
    g.lookY = idleLook.y;
    g.smile = 0.32;
  } else if (state === 'gaze') {
    // 头+躯干朝鼠标倾，眼睛盯住鼠标
    g.hipX = lookTarget.x * 3.2;
    g.lean = lookTarget.x * 0.17;
    g.headTilt = lookTarget.x * 0.24 - lookTarget.y * 0.04;
    g.headDrop = clamp(lookTarget.y, 0, 1) * 0.18;
    g.lookX = lookTarget.x;
    g.lookY = lookTarget.y;
    g.handLx = -15; g.handRx = 15;
    g.handLy = 24 + breath; g.handRy = 24 + breath;
    g.footLy = 35.2; g.footRy = 35.2;
    g.smile = 0.48;
    g.brow = 0.35;
  } else if (state === 'happy' || state === 'win') {
    const win = state === 'win';
    const wave = Math.sin(t * (win ? 17 : 15));
    g.handLx = -20; g.handRx = 20;
    g.handLy = (win ? -30 : -26) + 3.2 * wave;
    g.handRy = (win ? -30 : -26) - 3.2 * wave;
    g.armPoleY = 0.1;
    g.smile = 1;
    g.mouth = win ? 0.85 : 0.65;
    g.brow = 0.5;
    g.lean = 0.06 * Math.sin(t * 9);
    g.headTilt = 0.1 * Math.sin(t * 9 + 0.8);
    if (airborne) {
      // 腾空：身体拉伸、腿收起/劈开，手脚滞后由弹簧负责
      g.squash = clamp(jumpV / 2600, -0.1, 0.14);
      g.footLx = -14; g.footLy = 27;
      g.footRx = 14; g.footRy = win ? 21 : 24;
      g.legPoleY = 0.5;
    } else {
      // 蓄力/落地：下蹲挤压
      g.footLx = -13; g.footRx = 13;
      g.footLy = 30; g.footRy = 30;
      g.squash = -0.07;
      g.handLy += 7; g.handRy += 7;
    }
  } else if (state === 'thinking') {
    // 右手摸下巴、左手托右肘、歪头、右脚尖点地
    g.handRx = 6; g.handRy = -6;
    g.handLx = 15; g.handLy = 19;
    g.armPoleY = 0.75;
    g.headTilt = 0.2 + 0.03 * Math.sin(t * 2.2);
    g.headDrop = 0.12;
    g.lean = 0.06;
    g.hipX = -1.6;
    g.lookX = 0.65; g.lookY = -0.75;
    g.smile = 0.05;
    g.brow = 0.65;
    g.mouth = 0.14;
    const tap = Math.pow(Math.max(0, Math.sin(t * Math.PI * 2 * 2.1)), 3);
    g.footRx = 11 + 2.2 * tap;
    g.footRy = 36 - 4.2 * tap;
    g.footLy = 35.6;
  } else if (state === 'lose') {
    // 耷肩垂头，慢慢坐到地上，手撑地，膝盖支起
    g.footLx = -17; g.footLy = 12;
    g.footRx = 17; g.footRy = 14;
    g.legPoleY = -0.45;
    g.lean = 0.13;
    g.headDrop = 1;
    g.headTilt = 0.3 + 0.05 * Math.sin(t * 1.1);
    g.handLx = -19; g.handLy = 31;
    g.handRx = 19; g.handRy = 31;
    g.armPoleY = 0.55;
    g.smile = -0.85;
    g.eyelid = 0.55;
    g.brow = -1;
    g.lookY = 0.8;
    g.mouth = 0.1 + 0.25 * Math.pow(Math.max(0, Math.sin(ts * 1.4)), 6);
  } else if (state === 'groove') {
    // 116 BPM：两拍一个左右摇摆周期，踩拍弹跳、点头、摆臂、交替抬脚
    const beat = t * 116 / 60;
    const sway = Math.sin(beat * Math.PI);
    const bounce = Math.abs(Math.sin(beat * Math.PI));
    g.hipX = 5 * sway;
    g.lean = 0.15 * sway;
    g.headTilt = 0.2 * Math.sin(beat * Math.PI - 0.7);
    g.headDrop = 0.16 * bounce;
    g.footLy = 36 - 5.5 * Math.max(0, sway);
    g.footRy = 36 - 5.5 * Math.max(0, -sway);
    g.footLx = -11; g.footRx = 11;
    const armSwing = Math.sin(beat * Math.PI + 0.9);
    g.handLx = -18; g.handLy = 9 + 15 * armSwing;
    g.handRx = 18; g.handRy = 9 - 15 * armSwing;
    g.armPoleY = 0.2;
    g.smile = 0.82;
    g.mouth = 0.3 + 0.25 * bounce;
    g.lookX = 0.5 * sway;
    g.squash = -0.035 * bounce;
  } else if (state === 'talk') {
    // 双手比划 + 嘴开合（带说话包络）+ 点头
    g.handLx = -17 + 2.5 * Math.sin(t * 2.3);
    g.handLy = 13 + 6.5 * Math.sin(t * 3.1);
    g.handRx = 17 + 2.5 * Math.cos(t * 2.7);
    g.handRy = 11 + 6.5 * Math.sin(t * 3.7 + 1.3);
    g.armPoleY = 0.45;
    const env = clamp(0.55 + 0.45 * Math.sin(t * 0.9) * Math.sin(t * 0.37 + 2), 0.08, 1);
    g.mouth = Math.abs(Math.sin(t * 8.5)) * env;
    g.lean = 0.05 + 0.045 * Math.sin(t * 5.2);
    g.headTilt = 0.09 * Math.sin(t * 1.7);
    g.hipX = 1.6 * Math.sin(t * 1.3);
    g.smile = 0.42;
    g.brow = 0.3 + 0.25 * Math.sin(t * 2.9);
    g.lookX = 0.35 * Math.sin(t * 0.8);
  } else if (state === 'sleep') {
    // 站着点头打盹：头慢慢垂下、猛地一抬，循环往复
    const c = (t % 2.8) / 2.8;
    let drop;
    if (c < 0.72) { const k = c / 0.72; drop = k * k; }
    else { const k = (c - 0.72) / 0.28; drop = 1 - (1 - Math.pow(1 - k, 3)) * 1.12; }
    drop = clamp(drop, -0.12, 1);
    g.headDrop = 0.22 + 0.78 * Math.max(0, drop);
    g.headTilt = 0.32 * drop;
    g.lean = 0.1 * Math.max(0, drop);
    g.eyelid = 1;
    g.smile = 0.12;
    g.mouth = 0.12 + 0.14 * Math.max(0, drop);
    g.handLx = -12; g.handRx = 12;
    g.handLy = 29; g.handRy = 29;
    g.footLy = 34.6; g.footRy = 34.6;
    g.hipX = 2.1 * Math.sin(t * 0.8);
  }
  // 眨眼（睡觉/沮丧的闭眼由各自 eyelid 目标负责，不叠加）
  if (now < blinkUntil && state !== 'sleep' && state !== 'lose') g.eyelid = 1;
  return g;
}

function stepSpring(s, target, dt, scale) {
  const k = s.k * scale;
  const c = 2 * s.zeta * Math.sqrt(k);
  s.vel += (k * (target - s.v) - c * s.vel) * dt;
  s.v += s.vel * dt;
}

function update(dt, now) {
  const t = now / 1000;
  const ts = (now - stateStart) / 1000;
  // 状态气质：沮丧沉重缓慢、庆祝轻快弹跳，其余正常（平滑切换）
  const wantScale = state === 'lose' ? 0.38 : state === 'win' ? 1.35
    : state === 'sleep' ? 0.55 : 1;
  stiffnessScale = lerp(stiffnessScale, wantScale, 1 - Math.exp(-dt * 3.5));

  // 跳跃调度与弹道
  if ((state === 'happy' || state === 'win') && !airborne && now >= nextJumpAt) {
    airborne = true;
    jumpV = state === 'win' ? 352 + Math.random() * 28 : 338;
    P.squash.vel += 1.6; // 起跳拉伸冲量
  }
  if (airborne) {
    jumpV -= GRAVITY * dt;
    jumpH += jumpV * dt;
    if (jumpH <= 0) {
      jumpH = 0;
      airborne = false;
      const impact = Math.abs(jumpV);
      jumpV = 0;
      P.squash.vel -= clamp(impact / 1500, 0.12, 0.34); // 落地挤压
      P.headTilt.vel += (Math.random() - 0.5) * 0.9;     // 头被震得一晃
      spawnDust();
      // 庆祝连跳；开心跳两次（第二次矮一点）
      if (state === 'win') nextJumpAt = now + 210;
      else if (state === 'happy' && ts < 0.75) nextJumpAt = now + 190;
      else nextJumpAt = Infinity;
    }
  }

  const g = poseTargets(t, ts, now);
  // 子步积分，保证大帧间隔下弹簧稳定
  const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    for (const key in P) stepSpring(P[key], g[key] ?? 0, h, stiffnessScale);
  }
  P.eyelid.v = clamp(P.eyelid.v, 0, 1);
  P.mouth.v = clamp(P.mouth.v, 0, 1);

  updateParticles(dt, now, ts);
  joints = computeJoints();
}

// 两段骨骼 IK：root 关节、target 末端目标、l1/l2 骨长、pole 极向（肘/膝朝向）
function solveIK(rx, ry, tx, ty, l1, l2, poleX, poleY) {
  let dx = tx - rx;
  let dy = ty - ry;
  let d = Math.hypot(dx, dy) || 0.001;
  const maxD = l1 + l2 - 0.01;
  if (d > maxD) { dx *= maxD / d; dy *= maxD / d; d = maxD; }
  const ux = dx / d;
  const uy = dy / d;
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  // 极向在垂直于骨骼方向上的分量
  let px = poleX - (poleX * ux + poleY * uy) * ux;
  let py = poleY - (poleX * ux + poleY * uy) * uy;
  const pl = Math.hypot(px, py) || 1;
  px /= pl; py /= pl;
  return {
    joint: { x: rx + ux * a + px * h, y: ry + uy * a + py * h },
    end: { x: rx + dx, y: ry + dy },
  };
}

function computeJoints() {
  const hipX = CX + P.hipX.v;
  // 脚锚定地面：髋高由较低的那只脚决定，屈膝/坐下自动降低重心
  const anchor = Math.max(P.footLy.v, P.footRy.v);
  const hipY = GROUND - jumpH - anchor;
  const lean = P.lean.v;
  const upX = Math.sin(lean);
  const upY = -Math.cos(lean);
  const shoulder = { x: hipX + upX * TORSO, y: hipY + upY * TORSO };
  const neck = { x: shoulder.x + upX * 3, y: shoulder.y + upY * 3 };
  // 头：垂头时向前下方坠
  const drop = P.headDrop.v;
  const head = {
    x: neck.x + upX * (HEAD_R + 2) + Math.sin(lean + P.headTilt.v) * 3 + drop * 3.5,
    y: neck.y + upY * (HEAD_R + 2) + drop * 6.5,
  };
  const armL = solveIK(shoulder.x, shoulder.y,
    shoulder.x + P.handLx.v, shoulder.y + P.handLy.v,
    UPPER_ARM, FORE_ARM, -1, P.armPoleY.v);
  const armR = solveIK(shoulder.x, shoulder.y,
    shoulder.x + P.handRx.v, shoulder.y + P.handRy.v,
    UPPER_ARM, FORE_ARM, 1, P.armPoleY.v);
  const legL = solveIK(hipX, hipY, hipX + P.footLx.v, hipY + P.footLy.v,
    THIGH, SHIN, -1, P.legPoleY.v);
  const legR = solveIK(hipX, hipY, hipX + P.footRx.v, hipY + P.footRy.v,
    THIGH, SHIN, 1, P.legPoleY.v);
  return {
    hip: { x: hipX, y: hipY }, shoulder, neck, head,
    elbowL: armL.joint, handL: armL.end,
    elbowR: armR.joint, handR: armR.end,
    kneeL: legL.joint, footL: legL.end,
    kneeR: legR.joint, footR: legR.end,
  };
}

// ---------------------------------------------------------------------------
// 粒子：庆祝星星、律动音符、打盹 Zzz、叹气气团、落地灰尘
// ---------------------------------------------------------------------------
function spawn(kind, x, y, vx, vy, life, size, char) {
  particles.push({ kind, x, y, vx, vy, life, age: 0, size, char, rot: (Math.random() - 0.5) * 0.9 });
  if (particles.length > 90) particles.splice(0, particles.length - 90);
}
function spawnDust() {
  if (!joints) return;
  for (let i = 0; i < 7; i++) {
    spawn('dust', CX + P.hipX.v + (Math.random() - 0.5) * 26, GROUND - 1,
      (Math.random() - 0.5) * 34, -4 - Math.random() * 12, 0.55, 2 + Math.random() * 2.4);
  }
}
function updateParticles(dt, now, ts) {
  spawnAcc += dt;
  const head = joints ? joints.head : { x: CX, y: 40 };
  if (state === 'win' && spawnAcc > 0.09) {
    spawnAcc = 0;
    spawn('star', CX + (Math.random() - 0.5) * 62, 26 + Math.random() * 62,
      (Math.random() - 0.5) * 16, -14 - Math.random() * 20, 0.95, 3.4 + Math.random() * 3.4);
  } else if (state === 'groove' && spawnAcc > 0.52) {
    spawnAcc = 0;
    const side = Math.random() < 0.5 ? -1 : 1;
    spawn('note', CX + side * 26, 52 + Math.random() * 16,
      side * 7, -21, 1.5, 11 + Math.random() * 4, Math.random() < 0.5 ? '♪' : '♫');
  } else if (state === 'sleep' && spawnAcc > 0.85) {
    spawnAcc = 0;
    spawn('zzz', head.x + 12, head.y - 8, 6.5, -13, 2.1, 10, 'Z');
  }
  if (state === 'lose' && now >= sighAt) {
    sighAt = now + 3400;
    for (let i = 0; i < 4; i++) {
      spawn('sigh', head.x + 8 + i * 3.4, head.y + 7 + i * 1.6,
        13 + i * 4, 3.5, 1.25, 2.6 + i * 1.5);
    }
  }
  for (const p of particles) {
    p.age += dt;
    p.x += p.vx * dt + (p.kind === 'zzz' || p.kind === 'note' ? Math.sin((p.age + p.rot) * 5) * 9 * dt : 0);
    p.y += p.vy * dt;
    if (p.kind === 'star') p.vy += 26 * dt;
    if (p.kind === 'dust' || p.kind === 'sigh') { p.vx *= 1 - dt * 2.4; p.size += dt * 5; }
  }
  particles = particles.filter((p) => p.age < p.life);
}

// ---------------------------------------------------------------------------
// 绘制
// ---------------------------------------------------------------------------
const ORANGE = '#ff7a1a';
function limb(a, b, c, width) {
  // 极淡深色底描边保可读性，主线纯橙色粗线条、圆头关节
  for (const [style, w] of [['rgba(20,10,2,0.38)', width + 1.8], [ORANGE, width]]) {
    ctx.strokeStyle = style;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.stroke();
  }
}

function draw() {
  if (!ctx || !joints) return;
  const cw = canvas.clientWidth;
  const ch = canvas.clientHeight;
  if (!cw || !ch) return;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
  }
  const scale = Math.min(cw / W, ch / H) * dpr;
  ctx.setTransform(scale, 0, 0, scale,
    (canvas.width - W * scale) / 2, (canvas.height - H * scale) / 2);
  ctx.clearRect(-20, -20, W + 40, H + 40);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const j = joints;

  // 地面木盘 + 影子（跳得越高影子越小越淡）
  ctx.beginPath();
  ctx.ellipse(CX, GROUND + 3.5, 35, 6, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,122,26,0.08)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,122,26,0.30)';
  ctx.lineWidth = 1;
  ctx.stroke();
  const shadowK = clamp(1 - jumpH / 70, 0.42, 1);
  ctx.beginPath();
  ctx.ellipse(CX + P.hipX.v, GROUND + 2.5, 21 * shadowK, 4.2 * shadowK, 0, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(0,0,0,${0.42 * shadowK})`;
  ctx.fill();

  // 拉伸挤压：绕地面缩放，横向反向补偿
  const sy = 1 + clamp(P.squash.v, -0.22, 0.2);
  const sx = 1 / Math.sqrt(sy);
  ctx.translate(CX, GROUND);
  ctx.scale(sx, sy);
  ctx.translate(-CX, -GROUND);

  // 腿（远侧先画，略暗一点分前后）
  ctx.globalAlpha = 0.9;
  limb(j.hip, j.kneeL, j.footL, 6.2);
  ctx.globalAlpha = 1;
  limb(j.hip, j.kneeR, j.footR, 6.2);
  // 躯干
  limb(j.hip, { x: (j.hip.x + j.shoulder.x) / 2, y: (j.hip.y + j.shoulder.y) / 2 },
    j.shoulder, 6.8);

  // 手臂 + 手（小圆点）
  ctx.globalAlpha = 0.9;
  limb(j.shoulder, j.elbowL, j.handL, 5.8);
  ctx.globalAlpha = 1;
  limb(j.shoulder, j.elbowR, j.handR, 5.8);

  // 头：大号空心圆，纯橙色粗描边、无五官（表情靠头倾角与肢体动作传达）
  const tilt = P.lean.v * 0.55 + P.headTilt.v;
  ctx.save();
  ctx.translate(j.head.x, j.head.y);
  ctx.rotate(tilt);
  // 脖子（粗线，与躯干同色）
  ctx.strokeStyle = 'rgba(20,10,2,0.38)';
  ctx.lineWidth = 8.4;
  ctx.beginPath();
  ctx.moveTo(0, HEAD_R - 3);
  ctx.lineTo((j.neck.x - j.head.x) * Math.cos(-tilt) - (j.neck.y - j.head.y) * Math.sin(-tilt),
    (j.neck.x - j.head.x) * Math.sin(-tilt) + (j.neck.y - j.head.y) * Math.cos(-tilt));
  ctx.stroke();
  ctx.strokeStyle = ORANGE;
  ctx.lineWidth = 6.6;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, HEAD_R, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(26,17,9,0.55)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(20,10,2,0.38)';
  ctx.lineWidth = 8.6;
  ctx.stroke();
  ctx.strokeStyle = ORANGE;
  ctx.lineWidth = 6.8;
  ctx.stroke();
  ctx.restore();

  ctx.setTransform(scale, 0, 0, scale,
    (canvas.width - W * scale) / 2, (canvas.height - H * scale) / 2);
  drawParticles();
}

function drawParticles() {
  for (const p of particles) {
    const k = p.age / p.life;
    const alpha = k < 0.18 ? k / 0.18 : 1 - (k - 0.18) / 0.82;
    if (p.kind === 'star') {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot + p.age * 2.4);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#ffb347';
      const r = p.size * (0.7 + 0.5 * Math.sin(p.age * 14));
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const ang = i * Math.PI / 4;
        const rad = i % 2 === 0 ? r : r * 0.38;
        const x = Math.cos(ang) * rad;
        const y = Math.sin(ang) * rad;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else if (p.kind === 'note' || p.kind === 'zzz') {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot * 0.5);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = ORANGE;
      ctx.font = `800 ${p.size * (p.kind === 'zzz' ? 0.75 + k * 0.65 : 1)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(p.char, 0, 0);
      ctx.restore();
    } else {
      ctx.globalAlpha = alpha * (p.kind === 'sigh' ? 0.34 : 0.3);
      ctx.fillStyle = p.kind === 'sigh' ? '#cfd8dc' : '#d8b98a';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
}

// ---------------------------------------------------------------------------
// 主循环 / 静态帧
// ---------------------------------------------------------------------------
let rafId = 0;
let lastFrameAt = 0;
function loop(now) {
  rafId = requestAnimationFrame(loop);
  if (document.hidden) { lastFrameAt = now; return; }
  const dtMs = lastFrameAt ? now - lastFrameAt : 16.7;
  lastFrameAt = now;
  frameTimes.push(dtMs);
  if (frameTimes.length > 360) frameTimes.shift();
  const dt = clamp(dtMs / 1000, 0.001, 0.05);
  const workT0 = performance.now();
  update(dt, now);
  draw();
  workTimes.push(performance.now() - workT0);
  if (workTimes.length > 360) workTimes.shift();
  if (sampling && joints) {
    sampling.push({
      t: Math.round(now - sampling.t0),
      state,
      hipY: +joints.hip.y.toFixed(2),
      headY: +joints.head.y.toFixed(2),
      handRy: +joints.handR.y.toFixed(2),
      jumpH: +jumpH.toFixed(2),
      squash: +P.squash.v.toFixed(3),
    });
    if (sampling.length > 900) sampling = null;
  }
}
function startLoop() {
  if (REDUCED || rafId) return;
  lastFrameAt = 0;
  rafId = requestAnimationFrame(loop);
}
function stopLoop() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
}

function drawStatic() {
  // reduced-motion：把弹簧直接吸附到当前状态 t=0.6s 的姿态，只画一帧
  if (!ctx) return;
  const g = poseTargets(0.6, 0.6, performance.now());
  for (const key in P) { if (g[key] !== undefined) { P[key].v = g[key]; P[key].vel = 0; } }
  jumpH = 0;
  airborne = false;
  particles = [];
  joints = computeJoints();
  draw();
}

const CSS = `
  #obg-robot {
    position: fixed; left: 12px; bottom: 10px; z-index: 88;
    width: 88px; height: 115px; cursor: pointer;
    -webkit-tap-highlight-color: transparent; user-select: none;
    /* 不用 drop-shadow 滤镜：每帧重绘 Canvas 时滤镜很贵，影子已画在 Canvas 里 */
  }
  #obg-robot canvas { width: 100%; height: 100%; display: block; }
  #obg-robot .rb-bubble {
    position: absolute; left: 72px; bottom: 84px; white-space: nowrap;
    background: rgba(32,24,13,0.82); color: #ffd9b8; font-size: 12px; font-weight: 600;
    border: 1px solid rgba(255,122,26,0.65); border-radius: 10px 10px 10px 2px;
    padding: 5px 9px; opacity: 0; transform: translateY(4px) scale(0.92);
    transform-origin: bottom left; pointer-events: none;
    transition: opacity 0.25s ease, transform 0.25s cubic-bezier(0.2,1.4,0.4,1);
    text-shadow: 0 1px 2px rgba(0,0,0,0.9);
    backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
  }
  #obg-robot .rb-bubble.show { opacity: 1; transform: translateY(0) scale(1); }
  @media (max-width: 720px) {
    #obg-robot { width: 62px; height: 81px; left: 8px; bottom: 72px; }
    #obg-robot .rb-bubble { left: 50px; bottom: 60px; font-size: 11px; }
  }
  @media (prefers-reduced-motion: reduce) {
    #obg-robot .rb-bubble { transition: none; }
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
  root.setAttribute('aria-label', lang() === 'en' ? 'Xiaoyi, the little stick figure' : '火柴人小弈');
  root.innerHTML = '<canvas aria-hidden="true"></canvas><div class="rb-bubble"></div>';
  document.body.appendChild(root);
  bubble = root.querySelector('.rb-bubble');
  canvas = root.querySelector('canvas');
  ctx = canvas.getContext('2d');
  stateStart = performance.now();
  joints = computeJoints();

  root.addEventListener('click', () => robotEvent('happy'));

  // 注视跟随：鼠标靠近时头与躯干朝鼠标倾（物理循环里弹簧平滑，这里只记目标）
  window.addEventListener('pointermove', (e) => {
    lastAction = Date.now();
    if (!root || REDUCED) return;
    const r = root.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height * 0.32);
    const dist = Math.hypot(dx, dy) || 1;
    gazeNear = dist < 340;
    const k = Math.min(1, dist / 200);
    lookTarget = { x: dx / dist * k, y: dy / dist * k };
    refresh();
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

  // 眨眼调度 + 状态到期/打盹检查
  const blink = () => {
    if (!root || document.hidden || REDUCED) return;
    if (state === 'idle' || state === 'gaze' || state === 'groove' || state === 'talk') {
      blinkUntil = performance.now() + (Math.random() < 0.16 ? 300 : 135);
    }
  };
  blinkTimer = setInterval(blink, 3400);
  tickTimer = setInterval(refresh, 1000);
  document.addEventListener('visibilitychange', () => {
    if (root) root.classList.toggle('paused', document.hidden);
    if (document.hidden) stopLoop();
    else startLoop();
  });
  window.addEventListener('resize', () => { if (REDUCED) drawStatic(); });
  window.addEventListener('obg:robot', (e) => robotEvent(e.detail));

  // 无害调试钩子：供本地验证逐状态截图/采样帧率与关节轨迹，不影响正常游玩
  window.__stickmanDebug = {
    version: 'stickman-orange-1',
    setState: (name, holdMs = 6000) => setState(name, holdMs),
    clear: () => { stateUntil = 0; lastAction = Date.now(); refresh(); },
    forceSleep: () => { stateUntil = 0; lastAction = Date.now() - 61000; refresh(); },
    setLook: (x, y) => { lookTarget = { x, y }; gazeNear = true; refresh(); },
    snapshot: () => ({
      state,
      jumpH: +jumpH.toFixed(2),
      squash: +P.squash.v.toFixed(3),
      joints: joints && JSON.parse(JSON.stringify(joints)),
    }),
    resetFrameStats: () => { frameTimes = []; workTimes = []; },
    frameStats: () => {
      const arr = frameTimes.slice(1);
      if (!arr.length) return { frames: 0 };
      const sorted = [...arr].sort((a, b) => a - b);
      const avg = arr.reduce((s, v) => s + v, 0) / arr.length;
      return {
        frames: arr.length,
        avgFps: +(1000 / avg).toFixed(1),
        avgFrameMs: +avg.toFixed(2),
        p95FrameMs: +sorted[Math.floor(sorted.length * 0.95)].toFixed(2),
        maxFrameMs: +sorted[sorted.length - 1].toFixed(2),
        avgWorkMs: workTimes.length
          ? +(workTimes.reduce((s, v) => s + v, 0) / workTimes.length).toFixed(3) : 0,
        p95WorkMs: workTimes.length
          ? +[...workTimes].sort((a, b) => a - b)[Math.floor(workTimes.length * 0.95)].toFixed(3) : 0,
      };
    },
    startSample: () => { sampling = []; sampling.t0 = performance.now(); },
    stopSample: () => { const s = sampling; sampling = null; return s || []; },
  };

  if (REDUCED) drawStatic();
  else startLoop();
}
