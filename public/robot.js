// robot.js —— 站内陪下棋的火柴人「小弈」（2026-12-26 改版：橙色粗线条火柴人；
// 同日流畅度升级：固定步长物理 + 渲染插值 + 脊柱链 + 脚掌锚定）。
// 造型与全部代码均为原创：大号空心圆头（无五官）、纯橙色粗圆头线条躯干与
// 带肘/膝关节的两段式四肢，只借鉴「橙色粗线条火柴人」这一通用风格与经典
// 火柴人动画的动作语言（预备蓄力、跟随过冲、次级运动、拉伸挤压、落地缓冲、
// 重心转移），不复制任何现有角色的造型、素材或逐帧动作。
// 实现要点：
//   - 240Hz 固定步长物理 + 累加器，渲染在最近两个物理快照间插值，任意刷新率
//     下动作都连续，帧间隔抖动不传导到关节轨迹；
//   - 手与头是世界坐标弹簧（目标点随肩/颈移动），躯干一动它们天然滞后、
//     停下时过冲回正——次级运动与头部惯性由此而来；
//   - 脊柱三节链（骨盆-胸-颈）逐节弹簧滞后，躯干会弯曲；肩线扭转弹簧让
//     左右肩此起彼伏；
//   - 脚掌锚定地面：重心转移时脚不滑，站位需要变时迈步（弧线抬脚-落脚），
//     跳跃落地脚掌贴地、屈膝下蹲缓冲；
//   - 两段骨骼 IK：极向连续化（肘/膝滚过骨骼线时偏移平滑收至零再展开，
//     不翻折弹跳）+ 伸展/屈曲软限位（关节不锁死、不反折）；
//   - 跳跃有预备动作（下蹲+摆臂蓄力）与 follow-through（落地手臂/头惯性
//     摆过再回）；拉伸挤压与竖直速度成比例；
//   - 状态切换时目标姿态交叉淡化 + 弹簧过渡，姿态混合不硬切。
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
let simNow = 0;          // 物理时钟（ms），固定步长推进；暂停时冻结
let stateStart = 0;      // 进入当前状态的物理时刻
let stateUntil = 0;      // 临时状态（happy/thinking/win/lose）到期时间（墙钟）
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
    stateStart = simNow || performance.now();
    // 进入开心/庆祝：先蓄力下蹲一小会儿再起跳（anticipation）
    if (next === 'happy' || next === 'win') nextJumpAt = stateStart + 240;
    if (next === 'lose') sighAt = stateStart + 650;
    // 姿态混合：记住切换瞬间的目标姿态，之后 240ms 内交叉淡化到新状态
    if (lastTargets) { blendFrom = { ...lastTargets }; blendStart = stateStart; blendDur = BLEND_MS; blendArc = null; }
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
// 火柴人物理：固定步长弹簧 + 脊柱链 + 世界坐标手/头 + 脚掌锚定 + 两段 IK。
// 逻辑坐标系 100 x 130，地面 y=118，中心 x=50；绘制时按容器尺寸与 DPR 缩放。
// ---------------------------------------------------------------------------
const W = 100;
const H = 130;
const GROUND = 118;
const CX = 50;
const SPINE_LOW = 12;      // 骨盆到胸
const SPINE_HIGH = 12;     // 胸到肩线
const HEAD_R = 13;
const UPPER_ARM = 16;
const FORE_ARM = 15;
const THIGH = 20;
const SHIN = 20;
const GRAVITY = 2400;      // 逻辑像素 / 秒^2
const SIM_DT = 1 / 240;    // 物理固定步长（秒）
const BLEND_MS = 240;      // 状态切换目标姿态交叉淡化时长

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, k) => a + (b - a) * k;
const smoothstep = (k) => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };

// 弹簧参数：value/velocity，stiffness 越小越滞后、zeta<1 会过冲回弹。
// 躯干硬、脊柱逐节变软、手/头最软——关节延迟跟随就是这么来的。
function spring(v, k, zeta) { return { v, vel: 0, k, zeta }; }
const P = {
  hipX: spring(0, 72, 0.7),          // 重心横移（相对 CX）
  hipH: spring(37.6, 115, 0.6),      // 髋离地高度（下蹲/坐下/弹跳都走它）
  hipSusp: spring(0, 210, 0.8),     // 髋悬挂：吸收起跳/落地竖直速度台阶
  lean: spring(0, 78, 0.66),         // 骨盆倾角（弧度，正 = 向右倾）
  spineLow: spring(0, 65, 0.58),     // 腰弯（相对骨盆的附加角，滞后一节）
  spineHigh: spring(0, 48, 0.5),     // 胸弯（再滞后一节）
  twist: spring(0, 55, 0.55),        // 肩线扭转（左右肩高低差）
  headTilt: spring(0, 52, 0.48),
  headDrop: spring(0, 58, 0.62),     // 垂头程度 0..1
  headX: spring(CX, 78, 0.46),       // 头心世界坐标（惯性滞后+过冲）
  headY: spring(38.9, 78, 0.46),
  handLx: spring(CX - 14.1, 125, 0.5), handLy: spring(84.4, 125, 0.5),
  handRx: spring(CX + 14.1, 125, 0.5), handRy: spring(84.4, 125, 0.5),
  footLx: spring(CX - 10.5, 520, 1), footLy: spring(GROUND, 520, 1),
  footRx: spring(CX + 10.5, 520, 1), footRy: spring(GROUND, 520, 1),
  armPoleY: spring(0.55, 130, 0.85), // 肘极向的竖直分量（正 = 肘朝下）
  legPoleY: spring(0.55, 130, 0.85), // 膝极向（坐下时为负，膝朝上）
  smile: spring(0.3, 110, 0.8),      // -1 沮丧 .. 1 大笑（无五官，仅保留状态量）
  mouth: spring(0, 160, 0.9),
  eyelid: spring(0, 220, 1),
  brow: spring(0, 110, 0.8),
  lookX: spring(0, 170, 0.9), lookY: spring(0, 170, 0.9),
  squash: spring(0, 210, 0.42),      // 拉伸挤压（正 = 纵向拉长）
};
let stiffnessScale = 1;              // lose 时整体变慢变沉，win 时更弹
let jumpH = 0;                       // 离地高度
let jumpV = 0;                       // 竖直速度（正 = 上升）
let airborne = false;
let nextJumpAt = 0;
let landAt = -1e9;
let pendingSuspVel = 0;              // 待分摊的悬挂速度冲量（40ms 内均匀注入）                   // 上次落地时刻（落地缓冲姿态计时）
let sighAt = 0;
let lookTarget = { x: 0, y: 0 };     // 鼠标方向（归一化，已平滑）
let lookGoal = { x: 0, y: 0 };
let blinkUntil = 0;
let idleTilt = 0;
let idleTiltAt = 0;
let idleLook = { x: 0, y: 0 };
let idleLookAt = 0;
let particles = [];
let spawnAcc = 0;
let joints = null;                   // 最近一帧关节坐标（绘制/调试/采样用）
let frameTimes = [];                 // 最近帧间隔（ms），调试统计用
let workTimes = [];                  // 最近每帧 update+draw 自耗时（ms）
let sampling = null;                 // 调试采样缓冲
let lastTargets = null;              // 上一步的目标姿态（状态混合用）
let blendFrom = null;
let blendStart = 0;
let blendDur = BLEND_MS;
let blendArc = null;                 // 混合时手路径的弧线绕行量（避开肩点）
function triggerBlend(ms) {
  if (lastTargets) {
    blendFrom = { ...lastTargets }; blendStart = simNow; blendDur = ms; blendArc = null;
  }
}
// 脚掌锚点：接触地面时锚点不动（不滑脚），站位变化时迈步弧线移动锚点
const feet = {
  L: { ax: CX - 10.5, ay: GROUND, step: null },
  R: { ax: CX + 10.5, ay: GROUND, step: null },
};

/** 当前状态的目标姿态。t = 全局秒，ts = 进入状态后秒，now = 物理时刻 ms。
 *  手目标为相对肩点的偏移，脚为站位偏移/抬脚高度，hipH 为髋离地高度。 */
function poseTargets(t, ts, now) {
  const g = {
    hipX: 0, hipH: 37.6, lean: 0, curve: 0, twist: 0,
    headTilt: 0, headDrop: 0,
    handLx: -10.5, handLy: 28, handRx: 10.5, handRy: 28,
    footLx: -10.5, footRx: 10.5, footLiftL: 0, footLiftR: 0,
    footDropL: 26, footDropR: 26,
    armPoleY: 0.55, legPoleY: 0.55,
    smile: 0.3, mouth: 0, eyelid: 0, brow: 0,
    lookX: 0, lookY: 0, squash: 0,
  };
  const breath = Math.sin(t * (Math.PI * 2 / 3.4));
  if (state === 'idle') {
    // 呼吸起伏 + 重心在两脚之间转移（脚掌锚定不滑）+ 偶尔歪头/环顾
    const sway = Math.sin(t * (Math.PI * 2 / 6.5));
    g.hipX = 2.4 * sway;
    g.lean = 0.025 * Math.sin(t * (Math.PI * 2 / 6.5) + 0.6);
    g.curve = 0.02 * breath;
    g.twist = 0.03 * Math.sin(t * (Math.PI * 2 / 6.5) + 1.2);
    g.hipH = 37.6 + 0.35 * breath;
    g.handLy = 28 + 1.1 * breath;
    g.handRy = 28 + 1.1 * breath;
    g.handLx = -10.5 - 0.5 * breath;
    g.handRx = 10.5 + 0.5 * breath;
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
    // 头+躯干朝鼠标倾，肩线随之扭转，脚掌不动
    g.hipX = lookTarget.x * 3;
    g.lean = lookTarget.x * 0.15;
    g.curve = 0.05 + lookTarget.y * 0.06;
    g.twist = lookTarget.x * 0.18;
    g.headTilt = lookTarget.x * 0.22 - lookTarget.y * 0.03;
    g.headDrop = clamp(lookTarget.y, 0, 1) * 0.16;
    g.lookX = lookTarget.x;
    g.lookY = lookTarget.y;
    g.handLx = -12.5; g.handRx = 12.5;
    g.handLy = 25.5 + breath; g.handRy = 25.5 + breath;
    g.footLx = -11; g.footRx = 11;
    g.hipH = 37.2;
    g.smile = 0.48;
    g.brow = 0.35;
  } else if (state === 'happy' || state === 'win') {
    const win = state === 'win';
    const wave = Math.sin(t * (win ? 13.5 : 12));
    g.smile = 1;
    g.mouth = win ? 0.85 : 0.65;
    g.brow = 0.5;
    g.armPoleY = 2.0;
    if (airborne) {
      // 腾空：身体拉伸（与上升速度成比例）、腿收起/劈开、双手高举挥动
      g.squash = clamp(jumpV / 2400, -0.1, 0.15);
      g.hipH = 36;
      g.curve = -0.05;
      g.lean = 0.05 * Math.sin(t * 9);
      g.twist = 0.09 * Math.sin(t * 9 + 0.6);
      g.headTilt = 0.1 * Math.sin(t * 9 + 0.8);
      g.handLx = -20; g.handRx = 20;
      g.handLy = (win ? -31 : -28) + 3 * wave;
      g.handRy = (win ? -31 : -28) - 3 * wave;
      // 下落时伸脚找地、手开始下放，落地瞬间脚掌已贴近地面
      const fallK = clamp(-jumpV / 320, 0, 1);
      const fall2 = fallK * fallK;
      g.handLy += fallK * 7;
      g.handRy += fallK * 7;
      g.footLx = lerp(-11.5, -13, fallK); g.footRx = lerp(11.5, 13, fallK);
      g.footDropL = lerp(26, 35.5, fall2);
      g.footDropR = lerp(win ? 20 : 24, 35.5, fall2);
      g.legPoleY = 0.35;
    } else {
      // 蓄力/落地缓冲：depth 0=直立高举，1=深蹲摆臂向下蓄力。
      // 预备动作在起跳前 240ms 渐深，落地后 200ms 内渐浅（follow-through）。
      const toJump = nextJumpAt - now;
      const anticipation = Number.isFinite(nextJumpAt)
        ? (toJump > 70 ? clamp(1 - (toJump - 70) / 170, 0, 1)
          : lerp(0.25, 1, clamp(toJump / 70, 0, 1))) : 0;
      const recover = clamp(1 - (now - landAt) / 200, 0, 1);
      const d = smoothstep(Math.max(anticipation, recover));
      g.hipH = lerp(34.8, 27.4, d);
      g.curve = lerp(-0.02, 0.2, d);
      g.lean = lerp(0.03 * Math.sin(t * 9), 0.1, d);
      g.headTilt = 0.08 * Math.sin(t * 9 + 0.8) * (1 - d) + 0.06 * d;
      g.headDrop = 0.12 * d;
      g.handLx = lerp(-19, -14, d);
      g.handRx = lerp(19, 14, d);
      g.handLy = lerp(-26, 17, d) + 2.4 * wave * (1 - d);
      g.handRy = lerp(-26, 17, d) - 2.4 * wave * (1 - d);
      g.footLx = -13; g.footRx = 13;
      g.squash = -0.075 * d;
    }
  } else if (state === 'thinking') {
    // 右手摸下巴、左手托右肘、歪头、右脚尖点地（抬脚高度走 footLift）
    g.handRx = 4; g.handRy = -2.5;
    g.handLx = 15; g.handLy = 13;
    g.armPoleY = 0.95;
    g.headTilt = 0.19 + 0.03 * Math.sin(t * 2.2);
    g.headDrop = 0.1;
    g.lean = 0.05;
    g.curve = 0.09;
    g.twist = 0.1;
    g.hipX = -1.4;
    g.hipH = 36.9;
    g.lookX = 0.65; g.lookY = -0.75;
    g.smile = 0.05;
    g.brow = 0.65;
    g.mouth = 0.14;
    const tap = Math.pow(Math.max(0, Math.sin(t * Math.PI * 2 * 2.1)), 3);
    g.footRx = 11 + 1.6 * tap;
    g.footLiftR = 4.4 * tap;
    g.footLx = -10.5;
  } else if (state === 'lose') {
    // 耷肩垂头，慢慢坐到地上，手撑地，膝盖支起
    g.footLx = -17; g.footRx = 17;
    g.legPoleY = -0.5;
    g.hipH = 12.5;
    g.lean = 0.1;
    g.curve = 0.34;
    g.headDrop = 1;
    g.headTilt = 0.26 + 0.04 * Math.sin(t * 1.1);
    g.handLx = -16.5; g.handLy = 27;
    g.handRx = 16.5; g.handRy = 27;
    g.armPoleY = 0.35;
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
    g.hipX = 4.6 * sway;
    g.lean = 0.13 * sway;
    g.curve = 0.05 + 0.05 * bounce;
    g.twist = 0.16 * Math.sin(beat * Math.PI + 0.5);
    g.headTilt = 0.18 * Math.sin(beat * Math.PI - 0.7);
    g.headDrop = 0.14 * bounce;
    g.hipH = 36.4 - 2 * bounce;
    g.footLiftL = 5.5 * Math.max(0, sway);
    g.footLiftR = 5.5 * Math.max(0, -sway);
    g.footLx = -11.5; g.footRx = 11.5;
    const armSwing = Math.sin(beat * Math.PI + 0.9);
    g.handLx = -17.5; g.handLy = 8 + 14 * armSwing;
    g.handRx = 17.5; g.handRy = 8 - 14 * armSwing;
    g.armPoleY = 2.6;
    g.smile = 0.82;
    g.mouth = 0.3 + 0.25 * bounce;
    g.lookX = 0.5 * sway;
    g.squash = -0.03 * bounce;
  } else if (state === 'talk') {
    // 双手比划 + 嘴开合（带说话包络）+ 点头，肩线随手势扭转
    g.handLx = -17 + 2.5 * Math.sin(t * 2.3);
    g.handLy = 13 + 6.5 * Math.sin(t * 3.1);
    g.handRx = 17 + 2.5 * Math.cos(t * 2.7);
    g.handRy = 11 + 6.5 * Math.sin(t * 3.7 + 1.3);
    g.armPoleY = 2.4;
    const env = clamp(0.55 + 0.45 * Math.sin(t * 0.9) * Math.sin(t * 0.37 + 2), 0.08, 1);
    g.mouth = Math.abs(Math.sin(t * 8.5)) * env;
    g.lean = 0.045 + 0.04 * Math.sin(t * 5.2);
    g.curve = 0.04 + 0.02 * Math.sin(t * 5.2 + 0.7);
    g.twist = 0.07 * Math.sin(t * 2.1);
    g.headTilt = 0.08 * Math.sin(t * 1.7);
    g.hipX = 1.5 * Math.sin(t * 1.3);
    g.hipH = 37.2 + 0.4 * Math.sin(t * 5.2);
    g.smile = 0.42;
    g.brow = 0.3 + 0.25 * Math.sin(t * 2.9);
    g.lookX = 0.35 * Math.sin(t * 0.8);
  } else if (state === 'sleep') {
    // 站着点头打盹：头慢慢垂下、猛地一抬，循环往复；脊柱随之弯曲回正
    const c = (t % 2.8) / 2.8;
    let drop;
    if (c < 0.72) { const k = c / 0.72; drop = k * k; }
    else { const k = (c - 0.72) / 0.28; drop = 1 - (1 - Math.pow(1 - k, 3)) * 1.12; }
    drop = clamp(drop, -0.12, 1);
    const dPos = Math.max(0, drop);
    g.headDrop = 0.22 + 0.78 * dPos;
    g.headTilt = 0.3 * drop;
    g.lean = 0.08 * dPos;
    g.curve = 0.16 * dPos;
    g.hipH = 36.9 - 0.7 * dPos;
    g.eyelid = 1;
    g.smile = 0.12;
    g.mouth = 0.12 + 0.14 * dPos;
    g.handLx = -11; g.handRx = 11;
    g.handLy = 29.5; g.handRy = 29.5;
    g.footLx = -10; g.footRx = 10;
    g.hipX = 2 * Math.sin(t * 0.8);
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
function stepSpringK(s, target, dt, k, zeta) {
  const c = 2 * zeta * Math.sqrt(k);
  s.vel += (k * (target - s.v) - c * s.vel) * dt;
  s.v += s.vel * dt;
}

/** 由一组姿态数值算躯干关键点：骨盆-胸-肩线-颈，脊柱逐节弯曲、肩线扭转。 */
function torsoPoints(v) {
  const hipX = CX + v.hipX;
  let hipY = GROUND - v.jumpH - v.hipH + v.hipSusp;
  // 脚掌贴地时腿长是硬约束：髋不能高过腿能撑住的高度（平滑钳制，不瞬切）
  if (!airborne) {
    for (const [fx, fy] of [[v.footLx, v.footLy], [v.footRx, v.footRy]]) {
      if (fy > GROUND - 7) {
        const dx = fx - hipX;
        const reach = THIGH + SHIN - 0.7;
        const maxDy = Math.sqrt(Math.max(0, reach * reach - dx * dx));
        hipY = Math.max(hipY, fy - maxDy);
      }
    }
  }
  const a1 = v.lean + v.spineLow;
  const a2 = a1 + v.spineHigh;
  const chest = { x: hipX + Math.sin(a1) * SPINE_LOW, y: hipY - Math.cos(a1) * SPINE_LOW };
  const shoulder = { x: chest.x + Math.sin(a2) * SPINE_HIGH, y: chest.y - Math.cos(a2) * SPINE_HIGH };
  const neck = { x: shoulder.x + Math.sin(a2) * 3, y: shoulder.y - Math.cos(a2) * 3 };
  const ax = Math.cos(a2 + v.twist);
  const ay = Math.sin(a2 + v.twist);
  return {
    hip: { x: hipX, y: hipY }, chest, shoulder, neck, a2,
    shoulderL: { x: shoulder.x - ax * 3.6, y: shoulder.y - ay * 3.6 },
    shoulderR: { x: shoulder.x + ax * 3.6, y: shoulder.y + ay * 3.6 },
  };
}

function values() {
  const v = { jumpH };
  for (const key in P) v[key] = P[key].v;
  return v;
}

/** 脚掌锚点更新：接触时锚点钉死（不滑），站位差太多时迈步，抬脚/腾空时跟随目标。 */
function updateFoot(f, footSpringX, footSpringY, desiredX, lift, drop, hip, dt) {
  let k = 520;
  let zeta = 1;
  if (airborne) {
    // 锚点从当前位置平滑滑向收腿/伸脚目标，起跳瞬间不瞬移
    const glide = 1 - Math.exp(-dt * 9);
    f.ax = lerp(f.ax, hip.x + (desiredX - CX), glide);
    f.ay = lerp(f.ay, hip.y + drop, glide);
    f.step = null;
    k = 95; zeta = 0.55;              // 腾空脚滞后摆动
  } else if (lift > 0.7) {
    f.ax = desiredX;
    f.ay = GROUND - lift;
    f.step = null;
    k = 170; zeta = 0.7;              // 点脚/律动抬脚
  } else if (f.step) {
    const s = f.step;
    s.t += dt;
    if (Math.abs(desiredX - s.toX) > 2.2) s.toX = desiredX; // 迈步中改落点
    const u = clamp(s.t / s.dur, 0, 1);
    f.ax = lerp(s.fromX, s.toX, smoothstep(u));
    f.ay = GROUND - Math.sin(Math.PI * u) * s.arcH;
    if (u >= 1) { f.ax = s.toX; f.ay = GROUND; f.step = null; }
    k = 420; zeta = 0.95;
  } else if (Math.abs(desiredX - f.ax) > 3.4 && P.hipH.v > 20) {
    const dist = Math.abs(desiredX - f.ax);
    f.step = {
      fromX: f.ax, toX: desiredX, t: 0,
      dur: clamp(dist / 60, 0.15, 0.32), arcH: 2.2 + dist * 0.22,
    };
    k = 420; zeta = 0.95;
  } else if (P.hipH.v <= 20) {
    // 坐下时脚掌贴地缓慢蹭到位（不迈步）
    f.ax += clamp(desiredX - f.ax, -20 * dt, 20 * dt);
    f.ay = GROUND - lift;
  } else {
    f.ay = lerp(f.ay, GROUND - lift, 1 - Math.exp(-dt * 25)); // 接触：x 锚定不滑，y 平滑贴地
  }
  // 刚度平滑过渡：模式切换（腾空/接触）不产生加速度台阶
  const kk = 1 - Math.exp(-dt * 14);
  f.kCur = lerp(f.kCur ?? k, k, kk);
  f.zCur = lerp(f.zCur ?? zeta, zeta, kk);
  stepSpringK(footSpringX, f.ax, dt, f.kCur, f.zCur);
  stepSpringK(footSpringY, f.ay, dt, f.kCur, f.zCur);
}

/** 一个物理步（固定 SIM_DT）。 */
function stepPhysics(dt) {
  simNow += dt * 1000;
  const t = simNow / 1000;
  const ts = (simNow - stateStart) / 1000;
  // 状态气质：沮丧沉重缓慢、庆祝轻快弹跳，其余正常（平滑切换）
  const wantScale = state === 'lose' ? 0.42 : state === 'win' ? 1.3
    : state === 'sleep' ? 0.6 : 1;
  stiffnessScale = lerp(stiffnessScale, wantScale, 1 - Math.exp(-dt * 3.5));
  // 注视方向平滑（鼠标抖动不传导到头）
  const lookK = 1 - Math.exp(-dt * 9);
  lookTarget.x = lerp(lookTarget.x, lookGoal.x, lookK);
  lookTarget.y = lerp(lookTarget.y, lookGoal.y, lookK);

  // 跳跃调度与弹道
  if ((state === 'happy' || state === 'win') && !airborne && simNow >= nextJumpAt) {
    airborne = true;
    jumpV = state === 'win' ? 355 + Math.random() * 24 : 340;
    P.squash.vel += 1.5;              // 起跳拉伸冲量
    P.handLy.vel -= 28;               // 摆臂上甩（follow-through 的起点）
    P.handRy.vel -= 28;
    P.headY.vel -= 14;                // 头被身体带起、略滞后
    pendingSuspVel += jumpV * 0.82;     // 悬挂吸收起跳速度台阶（腿伸展过程）
    triggerBlend(170);                // 手/髋目标从蓄力姿态淡化到腾空姿态
  }
  if (airborne) {
    jumpV -= GRAVITY * dt;
    jumpH += jumpV * dt;
    if (jumpH <= 0) {
      jumpH = 0;
      airborne = false;
      landAt = simNow;
      const impact = Math.abs(jumpV);
      jumpV = 0;
      P.squash.vel -= clamp(impact / 1700, 0.1, 0.26); // 落地挤压
      triggerBlend(190);              // 腾空姿态淡化到落地缓冲姿态
      P.handLy.vel += 34;             // 手臂惯性下摆过头再回（follow-through）
      P.handRy.vel += 34;
      P.headY.vel += 18;              // 头惯性点头
      P.headTilt.vel += (Math.random() - 0.5) * 0.7;
      P.spineLow.vel += 1.1;          // 脊柱受压弯曲再弹回
      pendingSuspVel -= impact * 0.82;  // 悬挂吸收落地速度台阶（屈膝缓冲）
      // 落地脚掌立刻贴地锚定，缓冲靠屈膝下蹲（hipH 目标姿态负责）
      feet.L.ax = clamp(P.footLx.v, CX - 16, CX - 10); feet.L.step = null;
      feet.R.ax = clamp(P.footRx.v, CX + 10, CX + 16); feet.R.step = null;
      spawnDust();
      // 庆祝连跳；开心跳两次（第二次矮一点由状态时长自然截断）
      if (state === 'win') nextJumpAt = simNow + 320;
      else if (state === 'happy' && ts < 0.8) nextJumpAt = simNow + 300;
      else nextJumpAt = Infinity;
    }
  }

  // 目标姿态 + 状态切换交叉淡化（blend 不硬切）
  let g = poseTargets(t, ts, simNow);
  if (blendFrom) {
    const k = (simNow - blendStart) / blendDur;
    if (k >= 1) blendFrom = null;
    else {
      const m = smoothstep(k);
      const mixed = {};
      for (const key in g) mixed[key] = lerp(blendFrom[key] ?? g[key], g[key], m);
      // 手路径弧线绕行：直线插值可能穿过肩点使肘部奇异甩动，途中向外鼓出
      if (!blendArc) {
        const arc = (x0, y0, x1, y1) => {
          let px = -(y1 - y0);
          let py = x1 - x0;
          const mx = (x0 + x1) / 2;
          const my = (y0 + y1) / 2;
          if (px * mx + py * my < 0) { px = -px; py = -py; }
          return { x: px * 0.34, y: py * 0.34 };
        };
        blendArc = {
          L: arc(blendFrom.handLx, blendFrom.handLy, g.handLx, g.handLy),
          R: arc(blendFrom.handRx, blendFrom.handRy, g.handRx, g.handRy),
        };
      }
      const bulge = Math.sin(Math.PI * k);
      mixed.handLx += blendArc.L.x * bulge;
      mixed.handLy += blendArc.L.y * bulge;
      mixed.handRx += blendArc.R.x * bulge;
      mixed.handRy += blendArc.R.y * bulge;
      g = mixed;
    }
  }
  lastTargets = g;
  const sc = stiffnessScale;

  // 躯干与脊柱链：骨盆先动、腰滞后、胸再滞后，弯曲自然传导
  stepSpring(P.hipX, g.hipX, dt, sc);
  stepSpring(P.hipH, g.hipH, dt, sc);
  if (pendingSuspVel) {
    const chunk = pendingSuspVel * clamp(dt / 0.04, 0, 1);
    P.hipSusp.vel += chunk;
    pendingSuspVel -= chunk;
    if (Math.abs(pendingSuspVel) < 0.5) pendingSuspVel = 0;
  }
  stepSpring(P.hipSusp, 0, dt, 1);
  stepSpring(P.lean, g.lean, dt, sc);
  stepSpring(P.spineLow, g.curve * 0.55 + P.lean.v * 0.22, dt, sc);
  stepSpring(P.spineHigh, g.curve * 0.45 + P.lean.v * 0.18 + P.headDrop.v * 0.1, dt, sc);
  stepSpring(P.twist, g.twist + (P.handRy.v - P.handLy.v) * 0.0012, dt, sc);
  stepSpring(P.headTilt, g.headTilt, dt, sc);
  stepSpring(P.headDrop, g.headDrop, dt, sc);
  stepSpring(P.armPoleY, g.armPoleY, dt, 1);
  stepSpring(P.legPoleY, g.legPoleY, dt, 1);
  for (const key of ['smile', 'mouth', 'eyelid', 'brow', 'lookX', 'lookY']) {
    stepSpring(P[key], g[key], dt, sc);
  }
  // 拉伸挤压：姿态目标 + 与竖直速度成比例（升得快拉得长、落得快压得扁）
  const hipVelY = -jumpV - P.hipH.vel;
  const squashTarget = g.squash + clamp(-hipVelY * 0.0003, -0.06, 0.06);
  stepSpring(P.squash, squashTarget, dt, 1);
  P.eyelid.v = clamp(P.eyelid.v, 0, 1);
  P.mouth.v = clamp(P.mouth.v, 0, 1);

  // 手/头：世界坐标弹簧追随肩/颈锚点，躯干运动时天然滞后、停下过冲
  const tp = torsoPoints(values());
  // 手目标离肩太近时沿径向推出（摸下巴可以贴脸，但不能穿过肩点使 IK 奇异）
  const handTarget = (sh, ox, oy) => {
    const len = Math.hypot(ox, oy) || 0.001;
    const minLen = 9;
    const eff = len < minLen + 2.5
      ? minLen + 2.5 - 2.5 * Math.exp(-(len - minLen) / 2.5) : len;
    return { x: sh.x + ox / len * eff, y: sh.y + oy / len * eff };
  };
  const htL = handTarget(tp.shoulderL, g.handLx, g.handLy);
  const htR = handTarget(tp.shoulderR, g.handRx, g.handRy);
  stepSpring(P.handLx, htL.x, dt, sc);
  stepSpring(P.handLy, htL.y, dt, sc);
  stepSpring(P.handRx, htR.x, dt, sc);
  stepSpring(P.handRy, htR.y, dt, sc);
  // 手的实际位置也被肩点排斥，摆动路径绕开奇异点
  for (const [sh, hx, hy] of [[tp.shoulderL, P.handLx, P.handLy], [tp.shoulderR, P.handRx, P.handRy]]) {
    const dx = hx.v - sh.x;
    const dy = hy.v - sh.y;
    const d = Math.hypot(dx, dy) || 0.001;
    if (d < 10.5) {
      const push = (10.5 - d) * 2600 * dt;
      hx.vel += dx / d * push;
      hy.vel += dy / d * push;
    }
  }
  const headAng = tp.a2 + P.headTilt.v * 0.7;
  const drop = P.headDrop.v;
  const headAnchorX = tp.neck.x + Math.sin(headAng) * (HEAD_R + 1.5) + drop * 3.5;
  const headAnchorY = tp.neck.y - Math.cos(headAng) * (HEAD_R + 1.5) + drop * 6;
  const headFactor = state === 'gaze' ? 1.7 : state === 'thinking' ? 1.2
    : state === 'sleep' ? 0.7 : state === 'lose' ? 0.6 : 1;
  stepSpring(P.headX, headAnchorX, dt, sc * headFactor);
  stepSpring(P.headY, headAnchorY, dt, sc * headFactor);

  // 脚掌锚定/迈步
  updateFoot(feet.L, P.footLx, P.footLy, CX + g.footLx, g.footLiftL, g.footDropL, tp.hip, dt);
  updateFoot(feet.R, P.footRx, P.footRy, CX + g.footRx, g.footLiftR, g.footDropR, tp.hip, dt);
}

// 两段骨骼 IK：root 关节、target 末端、l1/l2 骨长、pole 极向（肘/膝朝向）。
// 极向连续化：关节偏移取极向在骨骼垂线上的分量，骨骼转过极向时偏移平滑
// 收至零再向另一侧展开（肘滚过骨骼线），不翻折弹跳；伸展/屈曲软限位，
// 关节不锁死、不反折。
function solveIK(rx, ry, tx, ty, l1, l2, poleX, poleY) {
  let dx = tx - rx;
  let dy = ty - ry;
  const dRaw = Math.hypot(dx, dy) || 0.001;
  const ux = dx / dRaw;
  const uy = dy / dRaw;
  // 末端距离软钳制：接近伸直时渐近上限，保留一点弯曲，不锁死
  const maxD = l1 + l2;
  let d = dRaw;
  if (d > maxD - 1.8) d = maxD - 1.8 * Math.exp(-(d - (maxD - 1.8)) / 1.8);
  // 屈曲软限位：目标太近时按最小距离解算，肘/膝不反折
  const minD = Math.abs(l1 - l2) + 4;
  const dSolve = d < minD + 2 ? minD + 2 - 2 * Math.exp(-(d - minD) / 2) : d;
  const a = (l1 * l1 - l2 * l2 + dSolve * dSolve) / (2 * dSolve);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const pl = Math.hypot(poleX, poleY) || 1;
  const px = poleX / pl;
  const py = poleY / pl;
  const dot = px * ux + py * uy;
  const perpX = px - dot * ux;
  const perpY = py - dot * uy;
  const perpLen = Math.hypot(perpX, perpY); // = |sin(骨骼与极向夹角)|
  const scale = h / Math.sqrt(perpLen * perpLen + 0.16); // 平滑收放，无拐点
  return {
    joint: { x: rx + ux * a + perpX * scale, y: ry + uy * a + perpY * scale },
    end: { x: rx + ux * d, y: ry + uy * d },
  };
}

function computeJoints(v) {
  const tp = torsoPoints(v);
  const armL = solveIK(tp.shoulderL.x, tp.shoulderL.y, v.handLx, v.handLy,
    UPPER_ARM, FORE_ARM, -0.8, v.armPoleY);
  const armR = solveIK(tp.shoulderR.x, tp.shoulderR.y, v.handRx, v.handRy,
    UPPER_ARM, FORE_ARM, 0.8, v.armPoleY);
  const legL = solveIK(tp.hip.x, tp.hip.y, v.footLx, v.footLy,
    THIGH, SHIN, -0.5, v.legPoleY);
  const legR = solveIK(tp.hip.x, tp.hip.y, v.footRx, v.footRy,
    THIGH, SHIN, 0.5, v.legPoleY);
  return {
    hip: tp.hip, chest: tp.chest, shoulder: tp.shoulder, neck: tp.neck,
    shoulderL: tp.shoulderL, shoulderR: tp.shoulderR,
    head: { x: v.headX, y: v.headY },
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
function updateParticles(dt) {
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
  if (state === 'lose' && simNow >= sighAt) {
    sighAt = simNow + 3400;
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
function bar(a, b, width) {
  for (const [style, w] of [['rgba(20,10,2,0.38)', width + 1.8], [ORANGE, width]]) {
    ctx.strokeStyle = style;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
}

let renderSquash = 0;   // 插值后的拉伸挤压（绘制用）
let renderHipX = 0;
let renderTilt = 0;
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
  ctx.ellipse(CX + renderHipX, GROUND + 2.5, 21 * shadowK, 4.2 * shadowK, 0, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(0,0,0,${0.42 * shadowK})`;
  ctx.fill();

  // 拉伸挤压：绕地面缩放，横向反向补偿
  const sy = 1 + clamp(renderSquash, -0.16, 0.14);
  const sx = 1 / Math.sqrt(sy);
  ctx.translate(CX, GROUND);
  ctx.scale(sx, sy);
  ctx.translate(-CX, -GROUND);

  // 腿（远侧先画，略暗一点分前后）
  ctx.globalAlpha = 0.9;
  limb(j.hip, j.kneeL, j.footL, 6.2);
  ctx.globalAlpha = 1;
  limb(j.hip, j.kneeR, j.footR, 6.2);
  // 躯干：骨盆-胸-肩线三节链，脊柱弯曲直接画出来
  limb(j.hip, j.chest, j.shoulder, 6.8);
  // 肩线（扭转时左右肩高低错开）
  bar(j.shoulderL, j.shoulderR, 6);

  // 手臂（远侧略暗）
  ctx.globalAlpha = 0.9;
  limb(j.shoulderL, j.elbowL, j.handL, 5.8);
  ctx.globalAlpha = 1;
  limb(j.shoulderR, j.elbowR, j.handR, 5.8);

  // 头：大号空心圆，纯橙色粗描边、无五官（表情靠头倾角与肢体动作传达）
  const tilt = renderTilt;
  ctx.save();
  ctx.translate(j.head.x, j.head.y);
  ctx.rotate(tilt);
  // 脖子（粗线，与躯干同色；头滞后时脖子自然拉长/倾斜）
  const nx = (j.neck.x - j.head.x) * Math.cos(-tilt) - (j.neck.y - j.head.y) * Math.sin(-tilt);
  const ny = (j.neck.x - j.head.x) * Math.sin(-tilt) + (j.neck.y - j.head.y) * Math.cos(-tilt);
  ctx.strokeStyle = 'rgba(20,10,2,0.38)';
  ctx.lineWidth = 8.4;
  ctx.beginPath();
  ctx.moveTo(0, HEAD_R - 3);
  ctx.lineTo(nx, ny);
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
// 主循环：240Hz 固定步长累加器 + 快照插值渲染 / 静态帧
// ---------------------------------------------------------------------------
let rafId = 0;
let lastFrameAt = 0;
let accumulator = 0;
let prevSnap = null;
let currSnap = null;
function loop(now) {
  rafId = requestAnimationFrame(loop);
  if (document.hidden) { lastFrameAt = now; return; }
  const dtMs = lastFrameAt ? now - lastFrameAt : 16.7;
  lastFrameAt = now;
  frameTimes.push(dtMs);
  if (frameTimes.length > 360) frameTimes.shift();
  const workT0 = performance.now();
  // 累加器：帧间隔再抖，物理步长恒定；积压过多时丢弃多余时间防螺旋
  accumulator += clamp(dtMs / 1000, 0, 0.06);
  let guard = 0;
  while (accumulator >= SIM_DT && guard < 16) {
    prevSnap = currSnap;
    stepPhysics(SIM_DT);
    currSnap = values();
    accumulator -= SIM_DT;
    guard++;
  }
  if (guard >= 16) accumulator = 0;
  if (!prevSnap) prevSnap = currSnap;
  // 渲染插值：在最近两个物理快照之间按余量取姿态
  const alpha = clamp(accumulator / SIM_DT, 0, 1);
  const v = {};
  for (const key in currSnap) v[key] = lerp(prevSnap[key], currSnap[key], alpha);
  joints = computeJoints(v);
  renderSquash = v.squash;
  renderHipX = v.hipX;
  renderTilt = (v.lean + v.spineLow + v.spineHigh) * 0.55 + v.headTilt;
  updateParticles(clamp(dtMs / 1000, 0.001, 0.05));
  draw();
  workTimes.push(performance.now() - workT0);
  if (workTimes.length > 360) workTimes.shift();
  if (sampling && joints) {
    sampling.push({
      t: Math.round(now - sampling.t0),
      state,
      hipY: +joints.hip.y.toFixed(2),
      headX: +joints.head.x.toFixed(2),
      headY: +joints.head.y.toFixed(2),
      handRy: +joints.handR.y.toFixed(2),
      elbowRx: +joints.elbowR.x.toFixed(2),
      elbowRy: +joints.elbowR.y.toFixed(2),
      footLy: +joints.footL.y.toFixed(2),
      footRy: +joints.footR.y.toFixed(2),
      jumpH: +jumpH.toFixed(2),
      squash: +P.squash.v.toFixed(3),
    });
    if (sampling.length > 900) sampling = null;
  }
}
function startLoop() {
  if (REDUCED || rafId) return;
  lastFrameAt = 0;
  accumulator = 0;
  prevSnap = currSnap = values();
  rafId = requestAnimationFrame(loop);
}
function stopLoop() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
}

function drawStatic() {
  // reduced-motion：把弹簧直接吸附到当前状态 t=0.6s 的姿态，只画一帧
  if (!ctx) return;
  nextJumpAt = Infinity; // 静态帧不做蓄力深蹲
  const g = poseTargets(0.6, 0.6, simNow || performance.now());
  jumpH = 0;
  jumpV = 0;
  airborne = false;
  P.hipX.v = g.hipX; P.hipH.v = g.hipH; P.lean.v = g.lean;
  P.spineLow.v = g.curve * 0.55 + g.lean * 0.22;
  P.spineHigh.v = g.curve * 0.45 + g.lean * 0.18 + g.headDrop * 0.1;
  P.twist.v = g.twist;
  P.headTilt.v = g.headTilt; P.headDrop.v = g.headDrop;
  P.armPoleY.v = g.armPoleY; P.legPoleY.v = g.legPoleY;
  P.squash.v = g.squash;
  for (const key of ['smile', 'mouth', 'eyelid', 'brow', 'lookX', 'lookY']) P[key].v = g[key];
  P.footLx.v = CX + g.footLx; P.footLy.v = GROUND - g.footLiftL;
  P.footRx.v = CX + g.footRx; P.footRy.v = GROUND - g.footLiftR;
  feet.L.ax = P.footLx.v; feet.L.ay = P.footLy.v; feet.L.step = null;
  feet.R.ax = P.footRx.v; feet.R.ay = P.footRy.v; feet.R.step = null;
  const tp = torsoPoints(values());
  P.handLx.v = tp.shoulderL.x + g.handLx; P.handLy.v = tp.shoulderL.y + g.handLy;
  P.handRx.v = tp.shoulderR.x + g.handRx; P.handRy.v = tp.shoulderR.y + g.handRy;
  const headAng = tp.a2 + P.headTilt.v * 0.7;
  P.headX.v = tp.neck.x + Math.sin(headAng) * (HEAD_R + 1.5) + g.headDrop * 3.5;
  P.headY.v = tp.neck.y - Math.cos(headAng) * (HEAD_R + 1.5) + g.headDrop * 6;
  for (const key in P) P[key].vel = 0;
  particles = [];
  const v = values();
  joints = computeJoints(v);
  renderSquash = v.squash;
  renderHipX = v.hipX;
  renderTilt = (v.lean + v.spineLow + v.spineHigh) * 0.55 + v.headTilt;
  prevSnap = currSnap = v;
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
  simNow = performance.now();
  stateStart = simNow;
  idleTiltAt = simNow + 2000;
  idleLookAt = simNow + 1500;
  joints = computeJoints(values());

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
    lookGoal = { x: dx / dist * k, y: dy / dist * k };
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
      blinkUntil = simNow + (Math.random() < 0.16 ? 300 : 135);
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
    version: 'stickman-orange-2',
    setState: (name, holdMs = 6000) => setState(name, holdMs),
    clear: () => { stateUntil = 0; lastAction = Date.now(); refresh(); },
    forceSleep: () => { stateUntil = 0; lastAction = Date.now() - 61000; refresh(); },
    setLook: (x, y) => { lookGoal = { x, y }; gazeNear = true; refresh(); },
    snapshot: () => ({
      state,
      jumpH: +jumpH.toFixed(2),
      squash: +P.squash.v.toFixed(3),
      hipH: +P.hipH.v.toFixed(2),
      airborne,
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
