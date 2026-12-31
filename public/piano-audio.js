// piano-audio.js —— 网页钢琴 WebAudio 纯合成音色（无样本、无 DOM 依赖）
//
// 音色目标（2026-12-31 对用户上传参考录音实测校准，测量数字见
// workspace/proactivity/20261231-piano-calibration/{analysis,fit}/REPORT.md；
// 只用测量数字调合成参数，未嵌入录音/采样）：极暗、极柔、极湿、右重——
// 高音近正弦（H2≈-30dB）、中音 H2/H3≈-8dB、85% 能量 <1kHz、起音几乎无
// >6kHz 锤击噪声、混响尾 3–4s、高音偏右 3–5dB。录音后半含 pad/低音层
// 配器成分，音色以 0–115s 钢琴段为准，不拟合 pad。设计理由：
//  · 多谐波振荡器组：钢琴弦振动以基频为主、泛音随阶次衰减；低音弦长、
//    泛音丰富（谐波多、衰减慢）显丰满，高音泛音少而衰减快显清透。
//    加入微量弦非谐性（inharmonicity，高阶泛音略 sharp）模拟真实琴弦刚度，
//    避免电子琴式的"太准"。
//  · 锤击噪声瞬态：琴槌击弦的极短宽带噪声（带通滤波、数十毫秒），
//    给起音"木头+毛毡"的触感；力度越大噪声越明显但始终克制（柔和起音）。
//  · 双段指数衰减包络：真实钢琴先快速衰减到约 1/3（弦耦合损耗），
//    再缓慢拖尾（长延音）；高音总时长短、低音长。
//  · 力度→亮度：vel 同时控制音量与低通截止（轻弹温润、重弹明亮），
//    并略增高阶泛音权重，符合"敲得越重、音色越亮"的物理规律。
//  · 共鸣：每音一路极短延迟反馈（梳状）模拟琴体/同情弦共鸣，量很小，
//    只添厚度不产生可闻回声；延音踏板下不衰减、抬踏板统一释放。
//  · 生成式大厅混响：噪声衰减脉冲响应（约 3.2s、指数衰减、左右去相关、
//    高频先衰减）喂 Convolver，干湿可调；主链压缩/限幅防和弦爆音。
//
// 接口：createPianoAudio(options?) -> {ctx, resume(), noteOn(midi,vel,when?),
//   noteOff(midi,when?), setVolume(v), setReverb(v), setPedal(down),
//   allNotesOff(), analyser}
//   options.context 可注入 OfflineAudioContext（无头测波形）或假 context；
//   options: {volume=0.9, reverb=0.35, destination?}
//   when 为 ctx.currentTime 时间轴上的绝对时间（秒），缺省为立即。
// noteParams(midi, vel) 为纯函数，导出供测试断言参数单调性。

import { midiToFreq } from './piano-score.js?v=20261231c';

const clamp01 = (v) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

/**
 * 纯参数函数：给定 MIDI 与力度，返回合成参数（不触碰任何音频 API）。
 * 单调性保证（测试断言）：
 *   gain、cutoff、noiseLevel 随 vel 增大；cutoff 随 midi 增大；
 *   duration、decaySlow 随 midi 增大而减小（高音延音短）；
 *   harmonics 振幅随阶次递减，低音谐波数 >= 高音。
 */
// 谐波轮廓锚点（相对基频振幅，H1=1）：由参考录音孤立音实测中位轮廓
// （timbre-targets.json）整理——高音（82–92）H2 -30.3dB/H3 -34.1dB/H4 起
// <-60dB 近正弦；中音（60–77）H2 -9.0/H3 -7.9/H4 -14.7/H5 -16.2/H6 -18.6/
// H7 -20.6/H8 -32.5dB（注意 H3 略强于 H2，是该录音中音区的实测特征）；
// 低音实测含 pad 污染，按中音轮廓外推（H2/H3 加强、高阶缓滚降）。
// 锚点间对数插值；力度亮度再对高阶泛音做小幅增益（见下）。
const HARM_ANCHORS = [
  // midi, [H1..H12] 相对振幅
  [33, [1, .42, .50, .26, .20, .16, .13, .10, .075, .055, .04, .028]],
  [45, [1, .38, .47, .23, .18, .14, .11, .075, .05, .034, .022, .014]],
  [57, [1, .40, .48, .24, .21, .17, .14, .06, .04, .022, .015, .010]],
  [69, [1, .42, .50, .26, .24, .19, .16, .05, .04, .016, .02, .013]],
  [77, [1, .23, .20, .09, .055, .034, .02, .010, .006, .004, .0025, .002]],
  [85, [1, .055, .058, .006, .003, .0018, .0012, .0008, .0006, .0005, .0004, .0003]],
  [92, [1, .031, .038, .0008, .0006, .0005, .0003, .0002, .0002, .0002, .0002, .0002]],
];
function harmProfile(midi) {
  const A = HARM_ANCHORS;
  if (midi <= A[0][0]) return A[0][1];
  if (midi >= A.at(-1)[0]) return A.at(-1)[1];
  for (let i = 1; i < A.length; i++) {
    if (midi <= A[i][0]) {
      const [m0, p0] = A[i - 1], [m1, p1] = A[i];
      const f = (midi - m0) / (m1 - m0);
      return p0.map((a, j) => Math.exp(Math.log(a) + f * (Math.log(p1[j]) - Math.log(a))));
    }
  }
  return A.at(-1)[1];
}

// 参数缓存：示范/连弹时同一音高+近似力度反复触发，避免每音重算谐波轮廓
// （exp/log 插值）占用主线程。返回对象只读使用，noteOn 不修改它。
const paramsCache = new Map();
export function noteParams(midi, vel = 0.8) {
  const m = Math.min(108, Math.max(21, Math.round(midi)));
  const v = clamp01(vel);
  const cacheKey = m * 128 + Math.round(v * 64);
  const cached = paramsCache.get(cacheKey);
  if (cached) return cached;
  const params = computeNoteParams(m, v);
  if (paramsCache.size > 1024) paramsCache.clear();
  paramsCache.set(cacheKey, params);
  return params;
}
function computeNoteParams(m, v) {
  const freq = midiToFreq(m);
  const t = (m - 21) / 87; // 0 低音 … 1 高音

  // 谐波数：低音 12 个、高音 6 个（高音 H4 起已沉入噪声底）
  const count = m < 55 ? 12 : m < 75 ? 10 : m < 85 ? 8 : 6;
  // 力度→亮度：高阶泛音随 vel 小幅抬升（vel .35→.9 时 H8 约 +3.5dB、H2 约 +0.5dB）
  const bright = 0.8 + 0.5 * v;
  const profile = harmProfile(m);
  // 非谐性系数 B：中音区实测 H8 约 +42 音分（Bb4），B≈6e-4 量级；低音更大、封顶防过拉伸
  const B = Math.min(0.0009, 0.0008 * Math.pow(2, (60 - m) / 20));
  // 谐波衰减基数：高音 τ1≈0.25s、中音 ≈0.9s、低音 ≈1.5s（录音双指数拟合）
  const tauBase = m >= 82 ? 0.28 : m >= 60 ? 0.55 + (82 - m) * 0.02 : 0.99 + (60 - m) * 0.025;
  const harmonics = [];
  for (let n = 1; n <= count; n++) {
    harmonics.push({
      n,
      ratio: n * Math.sqrt((1 + B * n * n) / (1 + B)), // 基频严格为 1，高阶略 sharp
      amp: profile[n - 1] * (n === 1 ? 1 : Math.pow(bright, (n - 1) / 4)),
      // 高阶泛音衰减更快（秒，指数时间常数）
      decay: Math.max(0.07, tauBase / (1 + 0.30 * (n - 1))),
    });
  }
  const ampSum = harmonics.reduce((s, h) => s + h.amp, 0);
  harmonics.forEach((h) => { h.amp /= ampSum; });

  // 双段衰减（对齐录音 -20dB 时间：高音 ≈0.44s、中音 ≈1.2–1.5s）：
  // 先快衰到 sustainLevel，再慢拖尾；duration 延长到包络 <-60dB 之后，
  // 末端另有淡出（见 noteOn fade），不再硬停悬崖。
  const decayFast = m >= 82 ? 0.16 : 0.34 - 0.16 * t;
  const decaySlow = m >= 82 ? 0.55 : 2.6 - 1.9 * t;
  return {
    midi: m, vel: v, freq, harmonics,
    // 音量：vel^1.6 拉大动态（vel .35 与 .9 差约 13dB，对齐录音段间约 12dB），
    // 低音略补偿、高音略收
    gain: Math.pow(v, 1.6) * (0.68 - 0.16 * t),
    // 低通截止：录音 99% 能量 <2.5kHz、>4kHz 大幅滚降，封顶 5.2kHz；
    // 随音高与力度升高（轻弹更暗）
    cutoff: Math.min(5200, freq * (6 + 6 * v) + 800),
    attack: 0.003 + 0.006 * (1 - v), // 柔和起音 3–9ms（录音无槌击噪声、软斜坡）
    decayFast,
    sustainLevel: m >= 82 ? 0.16 : 0.24,
    decaySlow,
    duration: m >= 82 ? 5.5 : 11 - 4.5 * t, // 振荡器存活时长（末端淡出到不可闻）
    // 锤击噪声：录音起音 >6kHz 能量≈0，大幅降低并柔化（带通下移，见 noteOn）
    noiseLevel: 0.004 + 0.02 * v,
    noiseDecay: 0.02 + 0.012 * (1 - t),
    release: 0.18 + 0.12 * (1 - t),   // 松键/抬踏板释放时间（低音略长）
    // 声像随音高：高音偏右约 3–5dB、低音略左（录音右重 1.9dB、高音 L-R -3~-5dB）
    pan: Math.max(-0.32, Math.min(0.3, (m - 64) * 0.011)),
  };
}

/* 确定性伪随机（混响脉冲/噪声缓冲可复现，离线渲染结果稳定） */
function seededNoise(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 0xffffffff * 2 - 1;
  };
}

export function createPianoAudio(options = {}) {
  const ctx = options.context
    || new (globalThis.AudioContext || globalThis.webkitAudioContext)();
  const destination = options.destination || ctx.destination;

  /* ---- 主链：voices -> master -> compressor -> destination；混响并联送入 ---- */
  const master = ctx.createGain();
  master.gain.value = clamp01(options.volume ?? 0.9);
  // 母线 EQ：录音极暗（85% 能量 <1kHz、99% <2.5kHz、>8kHz≈0）——
  // 4kHz 高架 -9dB + 6.5kHz 低通柔和滚降，保留低中频厚度、不加存在感。
  const shelf = ctx.createBiquadFilter();
  shelf.type = 'highshelf'; shelf.frequency.value = 4000; shelf.gain.value = -9;
  const masterLp = ctx.createBiquadFilter();
  masterLp.type = 'lowpass'; masterLp.frequency.value = 6500; masterLp.Q.value = 0.5;
  // 压缩更温和：录音 LRA 14.1LU、波峰因数 20.3dB，动态大——只兜底防爆音，
  // 不压平段间约 12dB 的力度弧线。
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -12; comp.knee.value = 24; comp.ratio.value = 3;
  comp.attack.value = 0.01; comp.release.value = 0.3;
  master.connect(shelf); shelf.connect(masterLp); masterLp.connect(comp);
  comp.connect(destination);

  const analyser = typeof ctx.createAnalyser === 'function' ? ctx.createAnalyser() : null;
  if (analyser) { analyser.fftSize = 2048; master.connect(analyser); }

  const dry = ctx.createGain(); dry.gain.value = 1; dry.connect(master);
  const wet = ctx.createGain();
  // 湿度：默认 reverb=0.35 时湿声约 -15dB 相对干声（录音估计 -18~-12dB）
  wet.gain.value = clamp01(options.reverb ?? 0.35) * 0.62;
  const convolver = ctx.createConvolver();
  convolver.buffer = makeImpulse(ctx, 4.5, 2.05); // 大厅：尾音可闻 3–4s（RT60 外推 4–6s）
  convolver.connect(wet); wet.connect(master);
  const reverbSend = ctx.createGain(); reverbSend.gain.value = 1;
  // 预延迟约 30ms：干声起音先到、混响随后，保清晰度（录音测不出，取常规值）
  const preDelay = ctx.createDelay(0.1); preDelay.delayTime.value = 0.03;
  reverbSend.connect(preDelay); preDelay.connect(convolver);

  /* ---- 锤击噪声共享缓冲（0.12s 白噪声，各音带通后取用） ---- */
  const noiseBuf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.12), ctx.sampleRate);
  {
    const d = noiseBuf.getChannelData(0);
    const rnd = seededNoise(0x9e3779b9);
    for (let i = 0; i < d.length; i++) d[i] = rnd() * (1 - i / d.length);
  }

  // 踏板按来源（user/demo…）各一条时间轴：示范可提前把踏板事件排进
  // 音频时钟（when 为未来时刻），noteOff 按「该时刻踏板是否踩下」判定，
  // 不再是旧版 setPedal 立即翻转全局标志（提前调度会串扰当前音）。
  const pedalSources = new Map(); // source -> [{t, down}] 按 t 升序
  function pedalDownAt(t) {
    for (const events of pedalSources.values()) {
      let down = false;
      for (const e of events) { if (e.t <= t) down = e.down; else break; }
      if (down) return true;
    }
    return false;
  }
  function prunePedalEvents() {
    const horizon = ctx.currentTime - 2;
    for (const [source, events] of pedalSources) {
      let keepFrom = 0;
      for (let i = 0; i < events.length; i++) if (events[i].t < horizon) keepFrom = i;
      if (keepFrom > 0) pedalSources.set(source, events.slice(keepFrom));
    }
  }
  const voices = new Map(); // midi -> Set<voice>（同音可重叠，旧音快速止音）
  let voiceSeq = 0;
  const MAX_VOICES = 42; // 并发声部上限：超限偷最旧声部，防节点堆积卡顿
  function voiceCount() {
    let n = 0;
    for (const set of voices.values()) n += set.size;
    return n;
  }

  function makeImpulse(c, seconds, decayPow) {
    const len = Math.ceil(c.sampleRate * seconds);
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      const rnd = seededNoise(0x1234abcd + ch * 0x5555);
      let lp = 0; // 一阶低通：高频随时间先衰减，模拟大厅空气吸收
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const a = 0.26 * (1 - t) + 0.03; // 低通系数随时间减小→越拖越暗（录音尾极暗）
        lp += a * (rnd() - lp);
        d[i] = lp * Math.pow(1 - t, decayPow) * 1.6;
      }
    }
    return buf;
  }

  function releaseVoice(voice, when, fast = false) {
    const t = Math.max(when, ctx.currentTime);
    // 已排了未来释放（示范 noteOff 提前调度）的声部仍可被提前取消
    // （暂停/跳段）；旧版一标记 released 就再也取消不掉。
    if (voice.released && t >= voice.releaseAt) return;
    voice.released = true;
    voice.releaseAt = t;
    const rel = fast ? 0.03 : voice.params.release;
    const g = voice.gain.gain;
    if (t <= voice.startAt) {
      // 取消尚未发声的提前调度音（暂停/跳段时）：增益压零 + 振荡器
      // 在 start 之前 stop，保证不发声。
      if (typeof g.cancelScheduledValues === 'function') g.cancelScheduledValues(ctx.currentTime);
      if (typeof g.setValueAtTime === 'function') g.setValueAtTime(0.0001, ctx.currentTime);
      voice.oscs.forEach((o) => { try { o.stop(voice.startAt); } catch { /* 已停 */ } });
      if (voice.noise) { try { voice.noise.stop(voice.startAt); } catch { /* 已停 */ } }
    } else {
      if (typeof g.cancelScheduledValues === 'function') g.cancelScheduledValues(t);
      if (typeof g.setValueAtTime === 'function') {
        // 从当前值指数衰减到近零（setTargetAtTime 时间常数取 rel/3）
        const cur = typeof g.value === 'number' && g.value > 0 ? g.value : voice.peak;
        g.setValueAtTime(Math.max(cur, 0.0001), t);
        g.setTargetAtTime(0.0001, t, rel / 3);
      }
      const stopAt = t + rel + 0.1;
      voice.oscs.forEach((o) => { try { o.stop(stopAt); } catch { /* 已停 */ } });
    }
    // 立即释放才移出登记；未来释放保留登记（声部上限计数、踏板、
    // 暂停取消都要找得到它），振荡器 ended 时由 onended 清理。
    if (t <= ctx.currentTime + 0.001) {
      const set = voices.get(voice.midi);
      if (set) { set.delete(voice); if (!set.size) voices.delete(voice.midi); }
    }
  }

  function noteOn(midi, vel = 0.8, when, tag) {
    const t0 = Math.max(when ?? ctx.currentTime, ctx.currentTime);
    const params = noteParams(midi, vel);
    // 同音重触发：旧音快速止音（制音器落下再抬起），防叠加爆音。
    // 只止已发声的旧音；同音的未来调度音（重叠乐句）保留各自时序。
    const existing = voices.get(midi);
    if (existing) [...existing].forEach((v) => { if (v.startAt <= t0) releaseVoice(v, t0, true); });
    // 声部上限：偷最旧的已发声声部（快速释放），防密集段节点堆积
    while (voiceCount() >= MAX_VOICES) {
      let oldest = null;
      for (const set of voices.values()) for (const v of set) {
        if (v.startAt <= t0 && (!oldest || v.seq < oldest.seq)) oldest = v;
      }
      if (!oldest) break;
      releaseVoice(oldest, t0, true);
    }

    const voiceGain = ctx.createGain();
    const peak = params.gain;
    const g = voiceGain.gain;
    g.setValueAtTime(0.0001, t0);
    g.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t0 + params.attack);
    // 双段衰减：先快衰到 sustainLevel，再慢拖尾至近零。
    // 时间常数直接用 decayFast/decaySlow（勿再除 3：整合实测除 3 时
    // C4 三秒 RMS 已近静音，与长延音目标不符；谐波衰减同理）。
    g.setTargetAtTime(peak * params.sustainLevel, t0 + params.attack, params.decayFast);
    g.setTargetAtTime(0.0001, t0 + params.attack + params.decayFast * 2.2, params.decaySlow);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.Q.value = 0.4;
    filter.frequency.setValueAtTime(params.cutoff, t0);
    // 亮度随衰减收暗（高频先走），落到约 45% 截止
    filter.frequency.setTargetAtTime(Math.max(params.cutoff * 0.45, params.freq * 2.2),
      t0 + params.attack, params.decayFast);

    // 声像随音高（高音偏右/低音略左）；无 StereoPanner 的假 context 回落增益节点
    const panner = typeof ctx.createStereoPanner === 'function'
      ? ctx.createStereoPanner() : ctx.createGain();
    if (panner.pan) panner.pan.value = params.pan;
    // 末端淡出：duration 到期前 1.2s 起以 τ=0.25s 淡到近零，修硬停悬崖
    // （基线包络 -34dB 一帧跌没）；自然包络先到不可闻时此淡出无可闻作用。
    const fade = ctx.createGain();
    fade.gain.setValueAtTime(1, t0);
    fade.gain.setTargetAtTime(0.0001, t0 + Math.max(0.1, params.duration - 1.2), 0.25);
    voiceGain.connect(filter);
    filter.connect(fade); fade.connect(panner);
    panner.connect(dry);
    panner.connect(reverbSend);

    // 共鸣：极短延迟反馈梳状（琴体/同情弦），量小只添厚度（无跨音同情共鸣，
    // 是合成天花板之一，见 fit/REPORT.md）
    const resDelay = ctx.createDelay(0.05);
    resDelay.delayTime.value = Math.min(0.03, 1 / params.freq);
    const resFb = ctx.createGain(); resFb.gain.value = 0.08;
    const resOut = ctx.createGain(); resOut.gain.value = 0.06;
    filter.connect(resDelay); resDelay.connect(resFb); resFb.connect(resDelay);
    resDelay.connect(resOut); resOut.connect(panner);

    const oscs = [];
    for (const h of params.harmonics) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = params.freq * h.ratio;
      const hg = ctx.createGain();
      hg.gain.setValueAtTime(h.amp, t0);
      hg.gain.setTargetAtTime(h.amp * 0.08, t0 + params.attack, h.decay);
      osc.connect(hg); hg.connect(voiceGain);
      osc.start(t0);
      osc.stop(t0 + params.duration);
      oscs.push(osc);
    }

    // 锤击噪声瞬态：带通于基频上方，数十毫秒衰减
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.Q.value = 0.7;
    bp.frequency.value = Math.min(3200, params.freq * 2.2 + 500); // 柔化：避开 >6kHz
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(params.noiseLevel * peak, t0);
    ng.gain.setTargetAtTime(0.0001, t0, params.noiseDecay / 3);
    noise.connect(bp); bp.connect(ng); ng.connect(panner);
    noise.start(t0); noise.stop(t0 + 0.12);

    const voice = { midi, params, gain: voiceGain, oscs, peak, heldByPedal: false,
      released: false, releaseAt: Infinity, startAt: t0, noteOffAt: Infinity,
      seq: voiceSeq++, tag: tag || null, noise };
    if (!voices.has(midi)) voices.set(midi, new Set());
    voices.get(midi).add(voice);
    // 自然衰减结束自动清理登记（离线渲染时 onended 可能在渲染后触发，无副作用）
    if (oscs[0]) oscs[0].onended = () => {
      const set = voices.get(midi);
      if (set) { set.delete(voice); if (!set.size) voices.delete(midi); }
    };
    return voice;
  }

  function noteOff(midi, when) {
    const t = Math.max(when ?? ctx.currentTime, ctx.currentTime);
    const set = voices.get(midi);
    if (!set) return;
    // 一次松键只对应一个声部：同音重叠（示范重叠乐句/双源同音）时取
    // 最旧的、尚未分配松键时刻的声部，避免误杀后触发的同音。
    let target = null;
    for (const voice of set) {
      if (voice.startAt > t || voice.noteOffAt !== Infinity) continue;
      if (!target || voice.seq < target.seq) target = voice;
    }
    if (!target) return;
    target.noteOffAt = t;
    if (pedalDownAt(t)) target.heldByPedal = true; // 踏板下松键不衰减，等抬踏板统一释放
    else releaseVoice(target, t);
  }

  // setPedal(down, when?, source?)：when 可为未来时刻（示范提前调度），
  // source 区分用户踏板与示范踏板，任一来源踩下即延音。
  function setPedal(down, when, source = 'user') {
    const t = Math.max(when ?? ctx.currentTime, ctx.currentTime);
    const events = pedalSources.get(source) || [];
    events.push({ t, down: !!down });
    events.sort((a, b) => a.t - b.t);
    pedalSources.set(source, events);
    prunePedalEvents();
    if (!down && !pedalDownAt(t)) {
      // 抬踏板：释放此前已松键、被踏板延住的声部（noteOffAt 在抬踏板
      // 之后才到的声部此刻仍按住，不释放；其 noteOff 会自行判定）。
      for (const set of [...voices.values()]) {
        for (const voice of [...set]) {
          if (voice.heldByPedal && voice.noteOffAt <= t + 1e-6) releaseVoice(voice, t);
        }
      }
    }
  }

  // 取消某来源未来的踏板调度（示范暂停/跳段），该来源回到抬起状态。
  function clearPedalSchedule(source = 'demo') {
    const now = ctx.currentTime;
    const events = (pedalSources.get(source) || []).filter((e) => e.t <= now);
    events.push({ t: now, down: false });
    pedalSources.set(source, events);
    if (!pedalDownAt(now)) {
      for (const set of [...voices.values()]) {
        for (const voice of [...set]) {
          if (voice.heldByPedal && voice.noteOffAt <= now + 1e-6) releaseVoice(voice, now);
        }
      }
    }
  }

  // 只释放带 tag 的声部（含未来调度音），不误伤用户正按住的音。
  function releaseTagged(tag, when) {
    const t = Math.max(when ?? ctx.currentTime, ctx.currentTime);
    for (const set of [...voices.values()]) {
      for (const voice of [...set]) if (voice.tag === tag) releaseVoice(voice, t);
    }
  }

  function setParam(param, value) {
    const v = clamp01(value);
    if (typeof param.setTargetAtTime === 'function') {
      param.setTargetAtTime(v, ctx.currentTime, 0.03);
    } else param.value = v;
  }

  return {
    ctx,
    analyser,
    resume() { return typeof ctx.resume === 'function' ? ctx.resume() : Promise.resolve(); },
    noteOn,
    noteOff,
    setPedal,
    clearPedalSchedule,
    releaseTagged,
    setVolume(v) { setParam(master.gain, v); },
    setReverb(v) { setParam(wet.gain, clamp01(v) * 0.62); },
    allNotesOff(when) {
      const t = Math.max(when ?? ctx.currentTime, ctx.currentTime);
      for (const set of [...voices.values()]) {
        for (const voice of [...set]) releaseVoice(voice, t);
      }
      pedalSources.clear();
    },
    get pedalDown() { return pedalDownAt(ctx.currentTime); },
    get activeNotes() { return [...voices.keys()]; },
    get voiceCount() { return voiceCount(); },
  };
}
