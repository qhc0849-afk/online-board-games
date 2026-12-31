// piano-audio.js —— 网页钢琴 WebAudio 纯合成音色（无样本、无 DOM 依赖）
//
// 音色目标：坂本龙一《Merry Christmas, Mr. Lawrence》式钢琴——明亮清透、
// 柔和起音、长延音、大厅混响、弱音踏板般温润。设计理由：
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

import { midiToFreq } from './piano-score.js?v=20261231a';

const clamp01 = (v) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

/**
 * 纯参数函数：给定 MIDI 与力度，返回合成参数（不触碰任何音频 API）。
 * 单调性保证（测试断言）：
 *   gain、cutoff、noiseLevel 随 vel 增大；cutoff 随 midi 增大；
 *   duration、decaySlow 随 midi 增大而减小（高音延音短）；
 *   harmonics 振幅随阶次递减，低音谐波数 >= 高音。
 */
export function noteParams(midi, vel = 0.8) {
  const m = Math.min(108, Math.max(21, midi));
  const v = clamp01(vel);
  const freq = midiToFreq(m);
  const t = (m - 21) / 87; // 0 低音 … 1 高音

  // 谐波数：低音最多 10 个，高音 4 个；振幅按 1/n^p 衰减，
  // p 随音高与力度变化（高音/轻弹衰减陡→清透温润，重弹衰减缓→明亮）
  const count = Math.round(10 - 6 * t);
  const p = 1.55 - 0.55 * v + 0.35 * t;
  // 非谐性系数 B：低音弦粗、B 大；f_n = n*f0*sqrt(1+B*n^2)
  const B = 0.00035 * Math.pow(2, (60 - m) / 18);
  const harmonics = [];
  for (let n = 1; n <= count; n++) {
    harmonics.push({
      n,
      ratio: n * Math.sqrt((1 + B * n * n) / (1 + B)), // 基频严格为 1，高阶略 sharp
      amp: Math.pow(n, -p),
      // 高阶泛音衰减更快（秒，指数时间常数）
      decay: (2.6 - 1.9 * t) / (1 + 0.55 * (n - 1)),
    });
  }
  const ampSum = harmonics.reduce((s, h) => s + h.amp, 0);
  harmonics.forEach((h) => { h.amp /= ampSum; });

  return {
    midi: m, vel: v, freq, harmonics,
    // 音量：vel 的近似感知曲线，低音略补偿、高音略收（防刺耳）
    gain: Math.pow(v, 1.35) * (0.62 - 0.14 * t),
    // 低通截止：随音高与力度升高，封顶 12kHz 保清透不毛糙
    cutoff: Math.min(12000, freq * (5 + 9 * v) + 700 + 2600 * v),
    attack: 0.004 + 0.005 * (1 - v), // 轻弹起音更柔（4–9ms）
    decayFast: 0.32 - 0.18 * t,      // 第一段快速衰减时间常数
    sustainLevel: 0.34,              // 快速衰减后落到的比例
    decaySlow: 3.4 - 2.5 * t,        // 第二段拖尾时间常数（低音长延音）
    duration: 7.5 - 5.2 * t,         // 振荡器总存活时长（秒）
    noiseLevel: 0.05 + 0.16 * v,     // 锤击噪声强度
    noiseDecay: 0.028 + 0.02 * (1 - t),
    release: 0.16 + 0.1 * (1 - t),   // 松键/抬踏板释放时间（低音略长）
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
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14; comp.knee.value = 18; comp.ratio.value = 6;
  comp.attack.value = 0.004; comp.release.value = 0.24;
  master.connect(comp); comp.connect(destination);

  const analyser = typeof ctx.createAnalyser === 'function' ? ctx.createAnalyser() : null;
  if (analyser) { analyser.fftSize = 2048; master.connect(analyser); }

  const dry = ctx.createGain(); dry.gain.value = 1; dry.connect(master);
  const wet = ctx.createGain();
  wet.gain.value = clamp01(options.reverb ?? 0.35) * 0.9;
  const convolver = ctx.createConvolver();
  convolver.buffer = makeImpulse(ctx, 3.2, 2.6); // 大厅约 3.2s
  convolver.connect(wet); wet.connect(master);
  const reverbSend = ctx.createGain(); reverbSend.gain.value = 1;
  reverbSend.connect(convolver);

  /* ---- 锤击噪声共享缓冲（0.12s 白噪声，各音带通后取用） ---- */
  const noiseBuf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.12), ctx.sampleRate);
  {
    const d = noiseBuf.getChannelData(0);
    const rnd = seededNoise(0x9e3779b9);
    for (let i = 0; i < d.length; i++) d[i] = rnd() * (1 - i / d.length);
  }

  let pedalDown = false;
  const voices = new Map(); // midi -> Set<voice>（同音可重叠，旧音快速止音）

  function makeImpulse(c, seconds, decayPow) {
    const len = Math.ceil(c.sampleRate * seconds);
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      const rnd = seededNoise(0x1234abcd + ch * 0x5555);
      let lp = 0; // 一阶低通：高频随时间先衰减，模拟大厅空气吸收
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const a = 0.32 * (1 - t) + 0.04; // 低通系数随时间减小→越拖越暗
        lp += a * (rnd() - lp);
        d[i] = lp * Math.pow(1 - t, decayPow) * 1.6;
      }
    }
    return buf;
  }

  function releaseVoice(voice, when, fast = false) {
    if (voice.released) return;
    voice.released = true;
    const t = Math.max(when, ctx.currentTime);
    const rel = fast ? 0.03 : voice.params.release;
    const g = voice.gain.gain;
    if (typeof g.cancelScheduledValues === 'function') g.cancelScheduledValues(t);
    if (typeof g.setValueAtTime === 'function') {
      // 从当前值指数衰减到近零（setTargetAtTime 时间常数取 rel/3）
      const cur = typeof g.value === 'number' && g.value > 0 ? g.value : voice.peak;
      g.setValueAtTime(Math.max(cur, 0.0001), t);
      g.setTargetAtTime(0.0001, t, rel / 3);
    }
    const stopAt = t + rel + 0.1;
    voice.oscs.forEach((o) => { try { o.stop(stopAt); } catch { /* 已停 */ } });
    const set = voices.get(voice.midi);
    if (set) { set.delete(voice); if (!set.size) voices.delete(voice.midi); }
  }

  function noteOn(midi, vel = 0.8, when) {
    const t0 = Math.max(when ?? ctx.currentTime, ctx.currentTime);
    const params = noteParams(midi, vel);
    // 同音重触发：旧音快速止音（制音器落下再抬起），防叠加爆音
    const existing = voices.get(midi);
    if (existing) [...existing].forEach((v) => releaseVoice(v, t0, true));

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

    voiceGain.connect(filter);
    filter.connect(dry);
    filter.connect(reverbSend);

    // 共鸣：极短延迟反馈梳状（琴体/同情弦），量小只添厚度
    const resDelay = ctx.createDelay(0.05);
    resDelay.delayTime.value = Math.min(0.03, 1 / params.freq);
    const resFb = ctx.createGain(); resFb.gain.value = 0.16;
    const resOut = ctx.createGain(); resOut.gain.value = 0.12;
    filter.connect(resDelay); resDelay.connect(resFb); resFb.connect(resDelay);
    resDelay.connect(resOut); resOut.connect(dry);

    const oscs = [];
    for (const h of params.harmonics) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = params.freq * h.ratio;
      const hg = ctx.createGain();
      hg.gain.setValueAtTime(h.amp, t0);
      hg.gain.setTargetAtTime(h.amp * 0.18, t0 + params.attack, h.decay);
      osc.connect(hg); hg.connect(voiceGain);
      osc.start(t0);
      osc.stop(t0 + params.duration);
      oscs.push(osc);
    }

    // 锤击噪声瞬态：带通于基频上方，数十毫秒衰减
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.Q.value = 0.9;
    bp.frequency.value = Math.min(6500, params.freq * 4 + 900);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(params.noiseLevel * peak * 1.6, t0);
    ng.gain.setTargetAtTime(0.0001, t0, params.noiseDecay / 3);
    noise.connect(bp); bp.connect(ng); ng.connect(dry); ng.connect(reverbSend);
    noise.start(t0); noise.stop(t0 + 0.12);

    const voice = { midi, params, gain: voiceGain, oscs, peak, heldByPedal: false, released: false };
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
    for (const voice of [...set]) {
      if (pedalDown) voice.heldByPedal = true; // 踏板下松键不衰减，等抬踏板统一释放
      else releaseVoice(voice, t);
    }
  }

  function setPedal(down, when) {
    pedalDown = !!down;
    if (!pedalDown) {
      const t = Math.max(when ?? ctx.currentTime, ctx.currentTime);
      for (const set of [...voices.values()]) {
        for (const voice of [...set]) if (voice.heldByPedal) releaseVoice(voice, t);
      }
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
    setVolume(v) { setParam(master.gain, v); },
    setReverb(v) { setParam(wet.gain, clamp01(v) * 0.9); },
    allNotesOff(when) {
      const t = Math.max(when ?? ctx.currentTime, ctx.currentTime);
      for (const set of [...voices.values()]) {
        for (const voice of [...set]) releaseVoice(voice, t);
      }
      pedalDown = false;
    },
    get pedalDown() { return pedalDown; },
    get activeNotes() { return [...voices.keys()]; },
  };
}
