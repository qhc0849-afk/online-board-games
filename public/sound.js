// sound.js —— WebAudio 合成音效（无任何音频文件，全部现算）
// 首次用户交互后才创建 AudioContext（浏览器自动播放策略要求）。

const MUTE_KEY = 'obg_muted';

class SoundManager {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch (e) { /* 忽略存储异常 */ }
    this._unlocked = false;
  }

  /** 在首次指针/键盘交互时调用一次，解锁音频。 */
  bindFirstGesture() {
    if (this._unlocked) return;
    this._unlocked = true;
    const unlock = () => {
      this.ensure();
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
      case 'error': // 非法着法
        this._tone({ freq: 180, dur: 0.12, type: 'sawtooth', vol: 0.14 });
        break;
      default:
        break;
    }
  }
}

export const sound = new SoundManager();
