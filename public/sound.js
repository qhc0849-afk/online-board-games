// sound.js —— WebAudio 合成音效 + 四组实录音频片段（开局 / 胜利 / 失败 / 象棋将军，
// 每组每次随机挑一个；音频加载失败时回退到 WebAudio 合成版）
// 首次用户交互后才创建 AudioContext（浏览器自动播放策略要求）。
//
// 实录片段以内嵌 data URI 随站发布（public/sounds/clips-pk.js、clips-win.js、
// clips-lose.js、clips-check.js，base64 内嵌，因为 GitHub 推送通道只支持 UTF-8 文本、
// mp3 二进制推不上去）；sound.js 按需动态 import 对应分组，首次交互时后台预热。
// data URI 失败时再试 ./sounds/<key>.mp3 文件，最后回退合成音。
// 音源：仓库根目录四个文件夹由用户提供（commit music）——
//   开局音乐 → pk；成功音效随机播放 → win；失败音效随机播放 → lose；象棋将军时音效 → check。

const MUTE_KEY = 'obg_muted';

// 四组随机音效：开局 3 选 1、胜利 5 选 1、失败 8 选 1、将军仅 1 个。
const CLIP_CATEGORIES = {
  pk: ['among-us-role-reveal', 'capcut-explosion', 'vv-bingbingbing'],
  win: ['wtf', 'garfield-laugh', 'anime-wow', 'ohhhhhhh', 'yaaaaaaaay', 'pvz-win'],
  lose: ['gaia-aiya', 'auuuughhh-snore', 'baby-laughing', 'bruh', 'faaah', 'metal-pipe-clang', 'spongebob-fail', 'vine-boom'],
  check: ['vv-bingbingbing'],
};
const CLIP_MODULES = {
  // ?v=2 缓存破坏：换过音效后旧版浏览器/边缘缓存仍会返回旧模块，加版本号强制取新文件。
  pk: './sounds/clips-pk.js?v=2',
  win: './sounds/clips-win.js?v=3',
  start: './sounds/clips-start.js?v=1',
  lose: './sounds/clips-lose.js?v=2',
  check: './sounds/clips-check.js?v=2',
};
const CLIP_FILES = {}; // key -> './sounds/<key>.mp3'（本地留存文件，未进仓库，仅作回退）
for (const keys of Object.values(CLIP_CATEGORIES)) {
  for (const k of keys) CLIP_FILES[k] = './sounds/' + k + '.mp3';
}
// 内地访问 Cloudflare 无国内节点，600KB 左右的模块 3 秒常下不完；放宽到 10 秒，
// 且超时只影响当次调用——底层 import 继续跑，下次调用能拿到已下好的模块。
const CLIP_LOAD_TIMEOUT_MS = 10000;

class SoundManager {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch (e) { /* 忽略存储异常 */ }
    this._unlocked = false;
    this._clipModules = {}; // kind -> Promise<map | null>（动态 import 结果缓存）
    this._clipAudios = {}; // 'kind:key' -> HTMLAudioElement（按需创建后复用）
    this._clipFailed = new Set(); // 'kind:key'（data URI 与文件都失败过，直接走合成回退）
    this._startAudios = []; // 正在播的开局音（losemusic/evillaugh），跳过时快速渐弱用
    this._startTimer = null;
    this._startEndedAt = 0; // 开局音结束/渐弱完成时刻，VS 音效据此压音量防叠打
  }

  /** 在首次指针/键盘交互时调用一次，解锁音频，并后台预热三组实录片段。 */
  bindFirstGesture() {
    if (this._unlocked) return;
    this._unlocked = true;
    const unlock = () => {
      this.ensure();
      this.preloadClips();
      document.removeEventListener('pointerdown', unlock);
      document.removeEventListener('keydown', unlock);
    };
    document.addEventListener('pointerdown', unlock, { passive: true });
    document.addEventListener('keydown', unlock);
  }

  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.9;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  setMuted(m) {
    this.muted = !!m;
    try { localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0'); } catch (e) {}
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.9, this.ctx.currentTime, 0.01);
    }
  }

  isMuted() { return this.muted; }

  /** 后台预热四组实录片段（只下载内嵌模块文本，不解码音频）。 */
  preloadClips() {
    for (const kind of Object.keys(CLIP_CATEGORIES)) {
      void this._loadCategory(kind);
    }
    void this._loadCategory('start');
  }

  /**
   * 开局原版音：losemusic 先响，2 秒后 evillaugh 叠进来（植物大战僵尸
   * 点「开始游戏」僵尸手破土那一下）。返回总时长毫秒（约 5.64 秒），
   * 调用方据此同步明暗交替；静音或加载失败时回退合成 start 音并返回 950。
   */
  playStartOriginal() {
    if (this.muted) return 950;
    void this._playStartOriginal();
    return 5640;
  }

  async _playStartOriginal() {
    const map = await this._loadCategory('start');
    if (!map || !map.losemusic) {
      this.play('start');
      return;
    }
    const lose = this._getClipAudio('start', 'losemusic');
    lose.src = map.losemusic;
    lose.currentTime = 0;
    lose.volume = 1;
    this._startAudios = [lose];
    lose.play().catch(() => this.play('start'));
    if (this._startTimer) clearTimeout(this._startTimer);
    this._startTimer = setTimeout(() => {
      if (this.muted || !map.evillaugh) return;
      const laugh = this._getClipAudio('start', 'evillaugh');
      laugh.src = map.evillaugh;
      laugh.currentTime = 0;
      laugh.volume = 1;
      this._startAudios.push(laugh);
      laugh.play().catch(() => {});
      laugh.onended = () => { this._startEndedAt = performance.now(); this._startAudios = []; };
      // 第二个音效响起时第一个渐弱（2026-12-19 用户要求）：losemusic
      // 在约 1.2 秒内淡出到 0 后停掉，不再满音量和邪笑叠着响。
      const t0 = performance.now();
      const fade = () => {
        const t = (performance.now() - t0) / 1200;
        if (t >= 1) {
          lose.volume = 0;
          try { lose.pause(); } catch (e) {}
          lose.volume = 1; // 复位，下次开局还是满音量起
          return;
        }
        lose.volume = Math.max(0, 1 - t);
        requestAnimationFrame(fade);
      };
      requestAnimationFrame(fade);
    }, 2000);
  }

  /**
   * 跳过开局仪式时调用：开局音（losemusic/evillaugh）约 450ms 快速渐弱后停，
   * 不和紧接着的 VS 音效满音量叠打。未播/已结束则无操作。
   */
  fadeOutStart(ms = 450) {
    if (this._startTimer) { clearTimeout(this._startTimer); this._startTimer = null; }
    const audios = this._startAudios.filter((a) => a && !a.paused);
    this._startAudios = [];
    this._startEndedAt = performance.now();
    if (!audios.length) return;
    const from = audios.map((a) => a.volume);
    const t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / ms);
      audios.forEach((a, i) => { a.volume = Math.max(0, from[i] * (1 - k)); });
      if (k < 1) requestAnimationFrame(step);
      else audios.forEach((a) => { try { a.pause(); } catch (e) {} a.volume = 1; a.onended = null; });
    };
    requestAnimationFrame(step);
  }

  /** 开局音是否刚结束/正在渐弱（VS 音效压音量判断）。 */
  startSoundRecent(windowMs = 1600) {
    return this._startAudios.some((a) => a && !a.paused)
      || (this._startEndedAt && performance.now() - this._startEndedAt < windowMs);
  }

  /**
   * 动态加载一组内嵌片段。缓存的是底层 import 那个 Promise（不是 race 结果）：
   * 若当次调用 10 秒没下完，只当次返回 null 走回退，import 继续在后台跑，
   * 下次调用时 _clipModules[kind] 已是 resolve 好的模块，不再重新下载。
   * 旧写法把 race 结果（超时即 null）缓存下来，慢网下一局开始整组音效永久失效。
   */
  _loadCategory(kind) {
    if (!this._clipModules[kind]) {
      this._clipModules[kind] = import(CLIP_MODULES[kind])
        .then((m) => (m && m.CLIP_DATA_URIS) || null)
        .catch(() => null);
    }
    const timeout = new Promise((resolve) => setTimeout(() => resolve(null), CLIP_LOAD_TIMEOUT_MS));
    return Promise.race([this._clipModules[kind], timeout]);
  }

  /**
   * 播一组实录片段（kind: 'pk' | 'win' | 'lose' | 'check'），每次随机挑一个。
   * 遵守静音开关；内嵌 data URI / mp3 文件都失败时回退到 WebAudio 合成版。
   */
  playClip(kind, volume = 1) {
    void this._playClip(kind, volume);
  }

  async _playClip(kind, volume = 1) {
    if (this.muted) return;
    const keys = CLIP_CATEGORIES[kind];
    if (!keys || keys.length === 0) return;
    // pvz-win（植物大战僵尸胜利音）权重更大：3 倍于其他胜利音
    const weighted = [];
    for (const k of keys) {
      const w = k === 'pvz-win' ? 3 : 1;
      for (let i = 0; i < w; i++) weighted.push(k);
    }
    const key = weighted[Math.floor(Math.random() * weighted.length)];
    const id = kind + ':' + key;
    if (this._clipFailed.has(id)) {
      this._playClipFallback(kind);
      return;
    }
    const map = await this._loadCategory(kind);
    const dataUri = map ? map[key] : null;
    const audio = this._getClipAudio(kind, key);
    const fileUrl = CLIP_FILES[key];
    const onError = () => {
      if (audio.src !== fileUrl && audio.dataset.triedFile !== '1') {
        audio.dataset.triedFile = '1';
        audio.src = fileUrl; // 内嵌 data URI 不行，试 mp3 文件
        audio.load();
      } else {
        this._clipFailed.add(id);
        this._playClipFallback(kind);
      }
    };
    if (!audio.dataset.errorWired) {
      audio.dataset.errorWired = '1';
      audio.addEventListener('error', onError);
    }
    audio.preload = 'auto';
    if (dataUri) {
      audio.dataset.triedFile = '';
      audio.src = dataUri;
    } else {
      audio.dataset.triedFile = '1';
      audio.src = fileUrl;
    }
    try {
      audio.currentTime = 0;
      audio.volume = Math.min(1, Math.max(0, volume));
      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => this._playClipFallback(kind));
      }
    } catch (e) {
      this._playClipFallback(kind);
    }
  }

  _getClipAudio(kind, key) {
    const id = kind + ':' + key;
    if (!this._clipAudios[id]) this._clipAudios[id] = new Audio();
    return this._clipAudios[id];
  }

  _playClipFallback(kind) {
    if (kind === 'win') this.play('fanfare');
    else if (kind === 'lose') this.play('lose');
    else if (kind === 'pk') this.play('pk');
    else if (kind === 'check') this.play('check');
  }

  /** 小号感音色：锯齿波 + 轻微颤音 + 快速起音、缓慢衰减。 */
  _trumpet({ freq = 440, dur = 0.4, vol = 0.3, delay = 0 }) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, t0);
    lfo.type = 'sine';
    lfo.frequency.value = 5.5;
    lfoGain.gain.value = freq * 0.008;
    lfo.connect(lfoGain).connect(osc.frequency);
    // 低通滤掉锯齿波的刺耳高频，留铜管味
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 2600;
    filter.Q.value = 0.8;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.03);
    g.gain.setValueAtTime(vol, Math.max(0.05, dur - 0.12) + t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(filter).connect(g).connect(this.master);
    osc.start(t0);
    lfo.start(t0);
    osc.stop(t0 + dur + 0.05);
    lfo.stop(t0 + dur + 0.05);
  }

  /** 基础正弦/三角波音，带指数衰减包络。 */
  _tone({ freq = 440, freqEnd = null, dur = 0.12, type = 'sine', vol = 0.5, delay = 0 }) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(freqEnd, 1), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  /** 短促噪声（木头敲击感），经带通滤波。 */
  _noise({ dur = 0.06, vol = 0.4, freq = 1800, delay = 0 }) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    filter.Q.value = 1.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter).connect(g).connect(this.master);
    src.start(t0);
  }

  /** 对外统一入口：place / capture / check / win / lose / chat / turn / select / error */
  play(name) {
    if (this.muted) return;
    if (!this.ensure()) return;
    switch (name) {
      case 'place': // 落子：木质脆响
        this._noise({ dur: 0.05, vol: 0.5, freq: 2200 });
        this._tone({ freq: 740, freqEnd: 520, dur: 0.09, type: 'triangle', vol: 0.35 });
        break;
      case 'capture': // 吃子 / 提子：低沉闷响 + 轻脆
        this._noise({ dur: 0.09, vol: 0.55, freq: 900 });
        this._tone({ freq: 300, freqEnd: 140, dur: 0.16, type: 'sine', vol: 0.5 });
        this._tone({ freq: 980, dur: 0.06, type: 'triangle', vol: 0.2, delay: 0.02 });
        break;
      case 'check': // 将军：两声警示
        this._tone({ freq: 880, dur: 0.12, type: 'square', vol: 0.16 });
        this._tone({ freq: 1174, dur: 0.16, type: 'square', vol: 0.16, delay: 0.13 });
        break;
      case 'win': // 胜利：上行琶音
        [523, 659, 784, 1046].forEach((f, i) =>
          this._tone({ freq: f, dur: 0.22, type: 'triangle', vol: 0.32, delay: i * 0.11 }));
        break;
      case 'lose': // 失败：下行
        [392, 330, 262, 196].forEach((f, i) =>
          this._tone({ freq: f, dur: 0.22, type: 'sine', vol: 0.3, delay: i * 0.12 }));
        break;
      case 'chat': // 聊天提示：轻柔高音
        this._tone({ freq: 1250, dur: 0.08, type: 'sine', vol: 0.22 });
        this._tone({ freq: 1560, dur: 0.1, type: 'sine', vol: 0.18, delay: 0.07 });
        break;
      case 'turn': // 轮到你：短促提醒
        this._tone({ freq: 660, dur: 0.09, type: 'sine', vol: 0.25 });
        break;
      case 'select': // 点选棋子
        this._tone({ freq: 520, dur: 0.05, type: 'sine', vol: 0.18 });
        break;
      case 'dice': // 掷骰：骰子滚动的哗啦声
        [0, 0.07, 0.15, 0.24].forEach((d, i) =>
          this._noise({ dur: 0.045, vol: 0.32 - i * 0.05, freq: 1800 + i * 500, delay: d }));
        this._tone({ freq: 880, dur: 0.08, type: 'triangle', vol: 0.16, delay: 0.32 });
        break;
      case 'error': // 非法着法
        this._tone({ freq: 180, dur: 0.12, type: 'sawtooth', vol: 0.14 });
        break;
      case 'fanfare': // 终局小号（合成回退版）：C 大调上行 + 延长收尾
        [523, 659, 784, 1046].forEach((f, i) =>
          this._trumpet({ freq: f, dur: i === 3 ? 0.9 : 0.28, vol: 0.28, delay: i * 0.16 }));
        this._trumpet({ freq: 1318, dur: 0.9, vol: 0.2, delay: 0.64 });
        break;
      case 'start': // 开始对局（仿植物大战僵尸点「开始游戏」：弹跳上行+和弦收尾，合成版）
        this._noise({ dur: 0.05, vol: 0.3, freq: 2600 });
        this._tone({ freq: 196, freqEnd: 392, dur: 0.14, type: 'sine', vol: 0.32 });
        [523, 659, 784, 1046].forEach((f, i) => {
          const d = 0.08 + i * 0.11;
          this._tone({ freq: f, dur: 0.2, type: 'triangle', vol: 0.36, delay: d });
          this._tone({ freq: f * 1.5, dur: 0.16, type: 'sine', vol: 0.12, delay: d });
          this._tone({ freq: f / 2, dur: 0.2, type: 'sine', vol: 0.16, delay: d });
        });
        // 收尾和弦（C 大调）+ 闪亮高音
        [523, 659, 784, 1046].forEach((f) => {
          this._tone({ freq: f, dur: 0.42, type: 'triangle', vol: 0.2, delay: 0.54 });
        });
        this._tone({ freq: 1568, dur: 0.4, type: 'sine', vol: 0.16, delay: 0.58 });
        this._noise({ dur: 0.18, vol: 0.08, freq: 5200, delay: 0.54 });
        break;
      case 'pk': // PK 揭晓（合成回退版）：悬念低音 + 揭晓高音
        this._tone({ freq: 196, dur: 0.3, type: 'triangle', vol: 0.35 });
        this._tone({ freq: 262, dur: 0.3, type: 'triangle', vol: 0.35, delay: 0.28 });
        this._tone({ freq: 784, dur: 0.35, type: 'triangle', vol: 0.35, delay: 0.56 });
        this._tone({ freq: 1046, dur: 0.5, type: 'triangle', vol: 0.3, delay: 0.62 });
        break;
      default:
        break;
    }
  }
}

export const sound = new SoundManager();
