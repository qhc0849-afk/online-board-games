// piano.test.js —— 网页钢琴乐谱/映射/跟弹/合成参数单测
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NOTE_NAMES, midiToName, nameToMidi, midiToFreq,
  KEY_LAYOUT, PRESETS, SCORE, SCORE2, SCORES,
  createFollowState, followAdvance, validateMapping,
} from '../public/piano-score.js';
import {
  noteParams, createPianoAudio, SAMPLE_LAYOUT,
  SAMPLE_CENTS, SAMPLE_TUNE_TARGET_CENTS, samplePlaybackRate,
} from '../public/piano-audio.js';
import {
  WF_RANGE, diaIndex, computeFingerings, visibleRange,
  chordIndexAtBeat, chordAtBeat, barBeatAt, projectAtBeat,
  prettyChord, buildKeyGeometry, isBlackKey,
  classifyDisplayNotes, waterfallPpb, fingerFontSize, WF_BLOCK_W, WF_THIN_DUR,
} from '../public/piano-waterfall.js';

test('midiToName / nameToMidi 往返（含升降号拼写）', () => {
  assert.equal(NOTE_NAMES.length, 12);
  assert.equal(midiToName(60), 'C4');
  assert.equal(midiToName(66), 'F#4');
  assert.equal(midiToName(69), 'A4');
  for (let m = 21; m <= 108; m++) assert.equal(nameToMidi(midiToName(m)), m, `midi ${m}`);
  assert.equal(nameToMidi('Bb3'), 58);
  assert.equal(nameToMidi('Eb5'), 75);
  assert.equal(nameToMidi('Gb2'), 42);
  assert.ok(Number.isNaN(nameToMidi('H4')));
  assert.ok(Number.isNaN(nameToMidi('C')));
});

test('midiToFreq：A4=440、八度翻倍', () => {
  assert.ok(Math.abs(midiToFreq(69) - 440) < 1e-9);
  assert.ok(Math.abs(midiToFreq(81) - 880) < 1e-9);
  assert.ok(Math.abs(midiToFreq(60) - 261.6256) < 0.001);
  assert.ok(midiToFreq(61) > midiToFreq(60));
});

test('KEY_LAYOUT 覆盖完整键盘且 code 唯一', () => {
  const codes = KEY_LAYOUT.map((k) => k.code);
  assert.equal(new Set(codes).size, codes.length, 'code 不得重复');
  for (const c of [
    'Escape', 'F1', 'F12', 'Backquote', 'Digit1', 'Digit0', 'Backspace',
    'Tab', 'KeyQ', 'KeyP', 'CapsLock', 'KeyA', 'KeyL', 'Enter',
    'ShiftLeft', 'KeyZ', 'KeyM', 'ShiftRight',
    'ControlLeft', 'MetaLeft', 'AltLeft', 'Space', 'AltRight', 'MetaRight', 'ControlRight',
    'Insert', 'Home', 'PageUp', 'Delete', 'End', 'PageDown',
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'NumLock', 'NumpadDivide', 'NumpadMultiply', 'NumpadSubtract',
    'Numpad7', 'Numpad8', 'Numpad9', 'NumpadAdd', 'Numpad4', 'Numpad5', 'Numpad6',
    'Numpad1', 'Numpad2', 'Numpad3', 'NumpadEnter', 'Numpad0', 'NumpadDecimal',
  ]) assert.ok(codes.includes(c), `缺键 ${c}`);
  const by = Object.fromEntries(KEY_LAYOUT.map((k) => [k.code, k]));
  assert.ok(by.Space.w > 4, 'Space 应为大宽键');
  assert.ok(by.ShiftLeft.w > 1 && by.Enter.w > 1 && by.Backspace.w > 1);
  assert.equal(by.NumpadAdd.h, 2);
  assert.equal(by.NumpadEnter.h, 2);
  assert.equal(by.Numpad0.w, 2);
  assert.equal(by.MetaRight.label, 'Opt');
  for (const k of KEY_LAYOUT) {
    assert.ok(['main', 'nav', 'numpad'].includes(k.cluster), k.code);
    assert.ok(k.row >= 0 && k.row <= 5 && k.w >= 1 && k.label, k.code);
  }
});

test('三套预设：全键覆盖、无越界、关键映射符合契约', () => {
  assert.deepEqual(Object.keys(PRESETS).sort(), ['chromatic', 'jianpu', 'standard']);
  for (const [id, preset] of Object.entries(PRESETS)) {
    assert.ok(preset.name.zh && preset.name.en && preset.desc.zh && preset.desc.en, id);
    for (const k of KEY_LAYOUT) assert.ok(k.code in preset.map, `${id} 未映射 ${k.code}`);
    const bad = validateMapping(preset.map).filter((i) => i.type !== 'duplicate');
    assert.deepEqual(bad, [], `${id} 有非法映射`);
    for (const midi of Object.values(preset.map)) {
      assert.ok(Number.isInteger(midi) && midi >= 36 && midi <= 96, `${id} 越界 ${midi}`);
    }
  }
  const s = PRESETS.standard.map;
  assert.equal(s.KeyZ, 36, 'standard Z=C2');
  assert.equal(s.KeyA, 48, 'standard A=C3');
  assert.equal(s.KeyQ, 60, 'standard Q=C4');
  assert.equal(s.Digit1, 72, 'standard 数字行 C5 起');
  assert.equal(s.Space, 60, 'standard Space=C4');
  assert.deepEqual([s.ArrowUp, s.ArrowDown, s.ArrowRight, s.ArrowLeft], [64, 65, 67, 62]);
  // standard 字母行白键上行
  const qRow = ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU'].map((c) => s[c]);
  assert.deepEqual(qRow, [60, 62, 64, 65, 67, 69, 71]);

  const c = PRESETS.chromatic.map;
  // Z S X D C V 连续半音
  assert.deepEqual(['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV'].map((k) => c[k]),
    [48, 49, 50, 51, 52, 53]);
  assert.equal(c.KeyQ, 60);
  assert.equal(c.Digit2, 61, '数字行作黑键');

  const j = PRESETS.jianpu.map;
  assert.deepEqual(['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7'].map((k) => j[k]),
    [60, 62, 64, 65, 67, 69, 71], '1-7 = 中音 do-si');
  assert.deepEqual([j.Digit8, j.Digit9, j.Digit0], [72, 74, 76], '8/9/0 接高音');
  assert.equal(j.KeyQ, 48, '字母行低八度');
  assert.equal(j.Numpad1, 60);
});

test('validateMapping：越界/未知/冲突检出，合法映射为空', () => {
  assert.deepEqual(validateMapping({ KeyQ: 60, KeyW: 62 }), []);
  const issues = validateMapping({ KeyQ: 20, KeyW: 120, Nope: 60, KeyE: 60.5, KeyR: 64, KeyT: 64 });
  const types = issues.map((i) => i.type);
  assert.ok(types.includes('out-of-range'));
  assert.ok(types.includes('unknown-code'));
  assert.ok(types.includes('invalid-midi'));
  const dup = issues.find((i) => i.type === 'duplicate');
  assert.deepEqual(dup.codes.sort(), ['KeyR', 'KeyT']);
});

test('SCORE 结构：113 小节原谱、双手、排序、动机', async () => {
  assert.equal(SCORE.bars, 113);
  assert.equal(SCORE.totalBeats, 484, '引子 16 小节×6 拍 + 其余 97 小节×4 拍');
  assert.equal(SCORE.notes.length, 2503, '震音展开 2504 音，听辨改正 34 小节删 1 音后 2503 音');
  assert.match(SCORE.keySignature, /Db major/);
  assert.equal(SCORE.tempo, 100, '主题基准速度照谱面二分=50（四分=100）');
  assert.ok(SCORE.pedalEvents.length > 300, '演奏层踏板事件非空');
  // 谱面音符（midi/start/dur/hand/bar）哈希锁定防误改一音
  // （2027-01-02 113 小节转录 + 三段听辨审计 confirmed 改正 295 音次版）。
  const { createHash } = await import('node:crypto');
  const notesHash = createHash('sha256')
    .update(JSON.stringify(SCORE.notes.map((n) => [n.midi, n.start, n.dur, n.hand, n.bar])))
    .digest('hex');
  assert.equal(notesHash, '9dd0fa1d33365dbabcdbe952415958c7092dcb455cd9f5ac02a5f597ec6a090a',
    '谱面音符与听辨改正后编码逐音一致');
  // 演奏层 vel/timing/gate/damp 全曲哈希锁定防层叠回归；
  // 无幽灵音（vel 下限 0.18、soundMidi=midi）。
  assert.equal(createHash('sha256')
    .update(JSON.stringify(SCORE.notes.map((n) => [n.vel, n.timing, n.gate, n.damp])))
    .digest('hex'),
  'f460f851b67d2b96dae9624f7f80456f60e29c4a70e38e3fada63a86487e079a',
  '干净演奏层全曲哈希锁定');
  assert.ok(SCORE.notes.every((n) => n.vel >= 0.18 && n.soundMidi === n.midi),
    '无压制幽灵音：vel>=0.18 且发声音高=谱面音高');

  // 段落首尾相接覆盖全曲（小节与拍双定位一致）
  assert.deepEqual(SCORE.sections.map((s) => [s.startBar, s.endBar, s.startBeat, s.endBeat]), [
    [1, 16, 0, 96], [17, 40, 96, 192], [41, 48, 192, 224],
    [49, 64, 224, 288], [65, 88, 288, 384], [89, 104, 384, 448],
    [105, 113, 448, 484],
  ], '引子/主题/桥/高八度/高潮/再现/尾声');

  // 听辨改正抽查（三段 confirmed）：引子左手 Gb5、20/34/38/47、
  // 61/63 还原记号 G♮、尾声 F 修正与震音下音、52 极高音不降
  const atBar = (bar, beat, hand) => SCORE.notes
    .filter((n) => n.bar === bar && n.hand === hand
      && Math.abs(n.start - (SCORE.barStartBeat[bar - 1] + beat)) < 1e-9)
    .map((n) => n.midi).sort((a, b) => a - b);
  assert.deepEqual(atBar(1, 0, 'L'), [78, 80, 85], '1 小节左手 G5→Gb5');
  assert.deepEqual(atBar(20, 1, 'R'), [63, 66, 73], '20 小节 Ab4+Gb4→Gb4+Eb4');
  assert.deepEqual(atBar(34, 1, 'R'), [65, 72, 75], '34 小节删 Ab4');
  assert.ok(atBar(38, 1, 'R').includes(70) && !atBar(38, 1, 'R').includes(68), '38 小节 Ab4→Bb4');
  assert.ok(atBar(47, 0, 'R').includes(62) && !atBar(47, 0, 'R').includes(61), '47 小节 Db4→D♮4');
  assert.deepEqual(atBar(61, 0, 'L'), [51, 55, 58, 61], '61 左手 E3/Gb3→Eb3/G♮3');
  assert.ok(atBar(76, 0.5, 'L').includes(46), '76 左手底音 Ab2→Bb2');
  assert.ok(SCORE.notes.some((n) => n.bar === 52 && n.midi === 97)
    && SCORE.notes.some((n) => n.bar === 52 && n.midi === 96), '52 小节 Db7/C7 确证不降');
  assert.deepEqual(atBar(105, 0, 'R'), [53, 58, 65], '105 小节 Gb3→F3、Eb4→F4');
  assert.equal(SCORE.notes.filter((n) => n.bar === 111 && n.midi === 89).length, 16, '111 震音 Gb6→F6×16');
  assert.equal(SCORE.notes.filter((n) => n.bar === 112 && n.midi === 89).length, 16, '112 震音 Gb6→F6×16');
  assert.deepEqual(atBar(113, 0, 'R'), [89, 94, 96, 101], '113 终和弦 Gb6→F6');
  const hands = new Set(SCORE.notes.map((n) => n.hand));
  assert.deepEqual([...hands].sort(), ['L', 'R']);
  for (let i = 1; i < SCORE.notes.length; i++) {
    assert.ok(SCORE.notes[i].start >= SCORE.notes[i - 1].start, 'notes 须按 start 排序');
  }
  const barOf = (start) => (start < 96
    ? Math.floor(start / 6) + 1
    : 16 + Math.floor((start - 96) / 4) + 1);
  for (const n of SCORE.notes) {
    assert.ok(Number.isInteger(n.midi) && n.midi >= 30 && n.midi <= 101, `midi ${n.midi}`);
    assert.ok(n.dur > 0 && n.start >= 0 && n.start < SCORE.totalBeats);
    assert.ok(n.vel > 0 && n.vel <= 1);
    // 106/108/110 倚音组在主音小节前 0.25 拍起，bar 记主音小节
    if (n.start < SCORE.barStartBeat[n.bar - 1]) {
      assert.ok([106, 108, 110].includes(n.bar) && n.dur === 0.125, `倚音 bar=${n.bar}`);
    } else {
      assert.equal(n.bar, barOf(n.start), `bar 与拍定位一致 start=${n.start}`);
    }
  }
  const rh = SCORE.notes.filter((n) => n.hand === 'R');
  const lh = SCORE.notes.filter((n) => n.hand === 'L');
  assert.ok(Math.max(...rh.map((n) => n.midi)) >= 101, '应有尾声 15ma F7');
  const avg = (a) => a.reduce((x, n) => x + n.vel, 0) / a.length;
  assert.ok(avg(rh.filter((n) => n.bar >= 17 && n.bar <= 40))
    > avg(lh.filter((n) => n.bar >= 17 && n.bar <= 40)),
  '演奏层力度分层：主题右手旋律强于左手伴奏');
  assert.ok(avg(rh.filter((n) => n.bar >= 65 && n.bar <= 88))
    > avg(lh.filter((n) => n.bar >= 65 && n.bar <= 88)),
  '高潮旋律层右手主导');

  // 引子首音 F6；主题首小节（17）动机；高八度首小节（49）8va
  assert.equal(rh[0].midi, 89, '引子首音 F6');
  const themeStart = rh.filter((n) => n.bar === 17).sort((a, b) => a.start - b.start);
  assert.deepEqual(themeStart.map((n) => n.midi), [58, 63, 65, 63, 58, 63],
    '主题首小节谱面双音起句后动机');
  assert.deepEqual(rh.filter((n) => n.bar === 49).map((n) => n.midi),
    [82, 87, 89, 87, 82, 75, 87], '高八度首小节 8va 谱面音（听辨改正 F6/Eb6）');
  // 末小节 ff 终和弦：左手 Gb1/Gb2 + 右手 15ma F6/Bb6/C7/F7（听辨改正）
  const last = SCORE.notes.filter((n) => n.bar === SCORE.bars).map((n) => n.midi).sort((a, b) => a - b);
  assert.deepEqual(last, [30, 42, 89, 94, 96, 101]);
  // 震音展开：105 左手三十二分交替 32 音、111 双手 96 音
  const trem105 = SCORE.notes.filter((n) => n.bar === 105 && n.hand === 'L');
  assert.equal(trem105.length, 32, '105 左手震音展开 32 音');
  assert.deepEqual(trem105.slice(0, 4).map((n) => [n.start, n.midi, n.dur]),
    [[448, 30, 0.125], [448.125, 42, 0.125], [448.25, 30, 0.125], [448.375, 42, 0.125]],
    '震音 Gb1/Gb2 三十二分交替');
  assert.equal(SCORE.notes.filter((n) => n.bar === 111).length, 96, '111 双手震音展开');
  // 倚音置主音前：106 首倚音在 451.75（主音小节 452 前）
  const grace106 = SCORE.notes.filter((n) => n.bar === 106 && n.hand === 'R' && n.dur === 0.125);
  assert.deepEqual(grace106.map((n) => [n.start, n.midi]),
    [[451.75, 58], [451.875, 59], [453.625, 63], [453.75, 62], [453.875, 61]],
    '106 倚音组位置/音高照转录');
  // 力度档抽查：sub p 61 弱于 poco più f 57、ff 89 强于 f 65
  const medBar = (bar) => {
    const vs = SCORE.notes.filter((n) => n.bar === bar).map((n) => n.vel).sort((a, b) => a - b);
    return vs[Math.floor(vs.length / 2)];
  };
  assert.ok(medBar(61) < medBar(57) - 0.1, 'sub p 61 明显弱于 poco più f');
  assert.ok(medBar(89) > medBar(65) + 0.05, 'ff 再现强于 f 高潮');
  assert.ok(medBar(1) < medBar(17) && medBar(17) < medBar(25), 'p<mp<mf 力度档递进');
});

test('follow 跟弹：对/错/和弦部分/完成/手过滤', () => {
  const notes = [
    { midi: 60, start: 0, dur: 1, hand: 'R' },
    { midi: 64, start: 1, dur: 1, hand: 'R' },
    { midi: 67, start: 1, dur: 1, hand: 'R' }, // 与 64 同 start 成和弦
    { midi: 48, start: 1, dur: 1, hand: 'L' },
    { midi: 62, start: 2, dur: 1, hand: 'R' },
  ];
  const st = createFollowState(notes, 'R'); // 只跟右手，左手 48 不入目标
  assert.equal(st.groups.length, 3);
  assert.deepEqual(st.target, [60]);

  let r = followAdvance(st, [61]); // 弹错不前进
  assert.equal(r.status, 'wrong');
  assert.deepEqual(r.wrong, [61]);
  assert.equal(st.index, 0);
  assert.equal(st.mistakes, 1);

  r = followAdvance(st, new Set([60])); // 弹对前进
  assert.equal(r.status, 'correct');
  assert.deepEqual(r.expected, [64, 67]);

  r = followAdvance(st, [64]); // 和弦只弹一部分
  assert.equal(r.status, 'partial');
  assert.deepEqual(r.remaining, [67]);
  assert.equal(st.index, 1);

  r = followAdvance(st, [65]); // 部分后弹错仍不前进、已对部分保留
  assert.equal(r.status, 'wrong');
  assert.deepEqual(r.remaining, [67]);

  r = followAdvance(st, [67]);
  assert.equal(r.status, 'correct');
  assert.deepEqual(r.expected, [62]);

  r = followAdvance(st, [62]);
  assert.equal(r.status, 'done');
  assert.equal(st.done, true);
  assert.equal(followAdvance(st, [62]).status, 'done', '完成后重复调用仍 done');

  // 双手模式：同 start 左右手合成一组
  const both = createFollowState(notes, 'both');
  assert.deepEqual(both.groups[1].midis, [48, 64, 67]);
  // 空乐谱直接 done
  assert.equal(createFollowState([], 'R').done, true);
  // 真实乐谱右手可建组且首组为引子首音 F6
  const real = createFollowState(SCORE.notes, 'R');
  assert.deepEqual(real.target, [89]);
  assert.equal(real.groups.length, 745, '右手跟弹组数（113 小节原谱）');
  assert.equal(createFollowState(SCORE.notes, 'L').groups.length, 716, '左手跟弹组数（含震音展开）');
  assert.equal(createFollowState(SCORE.notes, 'both').groups.length, 1034, '双手跟弹组数');
  const groupAt = (st) => real.groups.find((g) => g.start === st).midis;
  assert.deepEqual(groupAt(96), [58, 63], '跟弹主题首组 58/63');
  assert.deepEqual(groupAt(224), [82, 87], '跟弹高八度首组 82/87');
  assert.deepEqual(groupAt(480), [89, 94, 96, 101], '跟弹终和弦右手（听辨改正 Gb6→F6）');
});

test('noteParams 单调性与谐波结构', () => {
  const soft = noteParams(60, 0.3), loud = noteParams(60, 0.9);
  assert.ok(loud.gain > soft.gain, '力度大音量大');
  assert.ok(loud.cutoff > soft.cutoff, '力度大更亮');
  assert.ok(loud.noiseLevel > soft.noiseLevel);
  assert.ok(soft.attack > loud.attack, '轻弹起音更柔');

  const low = noteParams(40, 0.8), high = noteParams(88, 0.8);
  assert.ok(high.cutoff > low.cutoff, '高音截止更高');
  assert.ok(high.duration < low.duration, '高音延音短');
  assert.ok(high.decaySlow < low.decaySlow);
  assert.ok(low.harmonics.length >= high.harmonics.length, '低音谐波更丰富');

  for (const p of [soft, loud, low, high]) {
    assert.ok(Math.abs(p.freq - midiToFreq(p.midi)) < 1e-9);
    const amps = p.harmonics.map((h) => h.amp);
    // 泛音总体递减；中音区录音实测 H3 略强于 H2，允许相邻小幅反超
    for (let i = 1; i < amps.length; i++) assert.ok(amps[i] < amps[i - 1] * 1.3, '泛音振幅总体递减');
    assert.equal(Math.max(...amps), amps[0], '基频最强');
    assert.ok(Math.abs(amps.reduce((a, b) => a + b, 0) - 1) < 1e-9, '振幅归一');
    assert.ok(p.harmonics[0].ratio === 1);
    assert.ok(p.harmonics.at(-1).ratio > p.harmonics.length - 1, '非谐性使高阶泛音略 sharp');
    assert.ok(p.gain > 0 && p.cutoff <= 5200 && p.duration > 0);
  }
  // 录音校准：高音近正弦（H2 约 -30dB）、中音 H2/H3 约 -8dB 量级
  const hDb = (p, n) => 20 * Math.log10(p.harmonics[n - 1].amp / p.harmonics[0].amp);
  const f6 = noteParams(89, 0.35), bb4 = noteParams(70, 0.35);
  assert.ok(hDb(f6, 2) < -24 && hDb(f6, 2) > -36, `F6 H2 ${hDb(f6, 2)}dB 应近正弦`);
  assert.ok(hDb(bb4, 2) > -14 && hDb(bb4, 3) > -14, '中音 H2/H3 应约 -8dB 量级');
  assert.ok(hDb(f6, 2) < hDb(bb4, 2) - 12, '高音谐波应远弱于中音');
  // 声像随音高：高音偏右、低音略左且单调
  assert.ok(noteParams(89, 0.5).pan > 0.15 && noteParams(40, 0.5).pan < -0.15);
  assert.ok(noteParams(70, 0.5).pan > noteParams(50, 0.5).pan);
  // 力度动态：vel .35→.9 增益差约 12dB（录音段间动态）
  const dynDb = 20 * Math.log10(noteParams(63, 0.9).gain / noteParams(63, 0.35).gain);
  assert.ok(dynDb > 10 && dynDb < 16, `力度动态 ${dynDb}dB`);
  // 锤击噪声大幅降低（录音起音几乎无高频噪声）
  assert.ok(noteParams(63, 0.9).noiseLevel < 0.05);
  // vel 越界被钳制
  assert.equal(noteParams(60, 5).vel, 1);
  assert.equal(noteParams(60, -1).vel, 0);
});

test('createPianoAudio 可注入假 context：noteOn/踏板/释放不依赖 DOM', () => {
  // 最小假 AudioContext：记录节点创建，参数对象支持调度方法
  const param = (v = 0) => ({
    value: v,
    setValueAtTime(x) { this.value = x; },
    exponentialRampToValueAtTime(x) { this.value = x; },
    setTargetAtTime(x) { this.value = x; },
    cancelScheduledValues() {},
  });
  const node = (extra = {}) => ({ connect() {}, disconnect() {}, ...extra });
  let oscCount = 0;
  const fakeCtx = {
    currentTime: 0, sampleRate: 44100, destination: node(),
    createGain: () => node({ gain: param(1) }),
    createDynamicsCompressor: () => node({
      threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
    }),
    createAnalyser: () => node({ fftSize: 0 }),
    createConvolver: () => node({ buffer: null }),
    createBuffer: (ch, len) => ({
      getChannelData: () => new Float32Array(len),
    }),
    createBiquadFilter: () => node({ type: '', Q: param(), frequency: param(1000), gain: param() }),
    createStereoPanner: () => node({ pan: param() }),
    createDelay: () => node({ delayTime: param() }),
    createOscillator: () => {
      oscCount++;
      return node({ type: '', frequency: param(440), start() {}, stop() {}, onended: null });
    },
    createBufferSource: () => node({ buffer: null, start() {}, stop() {} }),
    resume: () => Promise.resolve(),
  };
  const audio = createPianoAudio({ context: fakeCtx });
  assert.equal(audio.ctx, fakeCtx);
  assert.ok(audio.analyser);
  audio.noteOn(63, 0.8);
  audio.noteOn(65, 0.8);
  audio.noteOn(63, 0.9); // 同音重触发不抛错
  assert.ok(oscCount > 10, '多谐波振荡器应被创建');
  assert.deepEqual(audio.activeNotes.sort(), [63, 65]);
  audio.setPedal(true);
  audio.noteOff(63); // 踏板下不释放
  assert.ok(audio.activeNotes.includes(63));
  audio.setPedal(false); // 抬踏板统一释放
  assert.ok(!audio.activeNotes.includes(63));
  audio.setVolume(0.5); audio.setReverb(0.2);
  audio.allNotesOff();
  assert.deepEqual(audio.activeNotes, []);
});

test('演奏层示范：总时长/谱面速度标记/timing rubato/力度分层/踏板', () => {
  const segs = []; let sec = 0;
  SCORE.tempoMap.forEach((cur, i) => {
    const nb = i + 1 < SCORE.tempoMap.length ? SCORE.tempoMap[i + 1].beat : Infinity;
    segs.push({ beat: cur.beat, bpm: cur.bpm, sec });
    if (nb !== Infinity) sec += (nb - cur.beat) * 60 / cur.bpm;
  });
  const beatToSec = (beat) => {
    let x = segs[0]; for (const y of segs) if (beat >= y.beat) x = y;
    return x.sec + (beat - x.beat) * 60 / x.bpm;
  };
  const totalSec = beatToSec(SCORE.totalBeats);
  assert.ok(totalSec > 281 && totalSec < 292, `示范总时长 ${totalSec}s 应约 286.3s`);
  // 速度照原谱标记：引子附点四分66=四分99（66×1.5，旧 198 两倍速误算已正）、17 二分50=四分100、
  // 65 Poco più mosso 二分57=四分114、104 后半 rit.、105 Meno mosso
  assert.deepEqual(SCORE.tempoMap, [
    { beat: 0, bpm: 99 }, { beat: 96, bpm: 100 },
    { beat: 288, bpm: 114 }, { beat: 446, bpm: 88 },
    { beat: 448, bpm: 76 },
  ]);

  /* timing rubato：非零、幅度钳制、平滑不锯齿、乐句尾拖 */
  assert.ok(SCORE.notes.every((n) => Math.abs(n.timing) <= 0.045), 'timing 钳 ±0.045 拍');
  assert.ok(SCORE.notes.filter((n) => n.timing !== 0).length > 2000, 'timing 普遍生效');
  assert.ok(Math.max(...SCORE.notes.map((n) => n.timing)) > 0.04, '有乐句尾拖拍');
  assert.ok(Math.min(...SCORE.notes.map((n) => n.timing)) < -0.015, '有句中微推');
  for (const hand of ['R', 'L']) {
    const ns = SCORE.notes.filter((n) => n.hand === hand);
    for (let i = 1; i < ns.length; i++) {
      if (ns[i].start === ns[i - 1].start) continue;
      assert.ok(ns[i].start + ns[i].timing >= ns[i - 1].start + ns[i - 1].timing - 1e-9,
        `${hand} onBeat 跨组单调（timing 不打乱次序）`);
    }
  }
  const groups = new Map();
  for (const n of SCORE.notes) {
    if (!groups.has(n.start)) groups.set(n.start, []);
    groups.get(n.start).push(n);
  }
  const groupTiming = [...groups.entries()].sort((a, b) => a[0] - b[0])
    .map(([start, g]) => [start, g.reduce((x, n) => x + n.timing, 0) / g.length]);
  for (let i = 1; i < groupTiming.length; i++) {
    if (groupTiming[i][0] - groupTiming[i - 1][0] <= 1) {
      assert.ok(Math.abs(groupTiming[i][1] - groupTiming[i - 1][1]) < 0.045,
        `timing 平滑 @beat ${groupTiming[i][0]}`);
    }
  }
  const avgTiming = (bars) => {
    const ns = SCORE.notes.filter((n) => bars.includes(n.bar));
    return ns.reduce((x, n) => x + n.timing, 0) / ns.length;
  };
  assert.ok(avgTiming([24, 32, 40]) > avgTiming([17, 21, 25, 29, 37]) + 0.015,
    '主题乐句尾比句首更拖（rubato 呼吸）');

  /* 力度分层：谱面力度档+段落弧+声部层，无幽灵音、声部不倒置 */
  assert.ok(SCORE.notes.every((n) => n.vel >= 0.18 && n.vel <= 0.92), 'vel 钳制 0.18–0.92');
  assert.ok(SCORE.notes.every((n) => n.soundMidi === n.midi), '发声音高=谱面音高');
  const medOf = (ns) => { const vs = ns.map((n) => n.vel).sort((x, y) => x - y); return vs[Math.floor(vs.length / 2)]; };
  const medVel = (a, b) => medOf(SCORE.notes.filter((n) => n.bar >= a && n.bar <= b));
  assert.ok(medVel(65, 88) > medVel(17, 40) + 0.08, '段落弧：高潮强于主题');
  assert.ok(medVel(1, 16) < medVel(17, 24), '段落弧：引子 p 最柔');
  assert.ok(medVel(111, 112) < medVel(89, 104), '111 p cresc 弱于再现 ff/f');
  let inversions = 0;
  for (const g of groups.values()) {
    const rh = g.filter((n) => n.hand === 'R').sort((a, b) => b.midi - a.midi);
    if (rh.length > 1 && rh[0].vel < Math.max(...rh.slice(1).map((n) => n.vel)) - 1e-9) inversions++;
  }
  assert.equal(inversions, 0, '声部层零倒置');
  assert.ok(new Set(SCORE.notes.map((n) => n.vel)).size > 100, 'vel 不再只有力度档');

  /* 踏板：con Ped./Ped./simile 逐小节、和弦变化点、密集段半小节、末尾抬起 */
  const pe = SCORE.pedalEvents;
  assert.ok(pe.length > 300, `踏板事件数 ${pe.length}`);
  assert.deepEqual(pe[0], { beat: 0, down: true }, '开局踩踏板');
  assert.equal(pe.at(-1).down, false, '末尾抬踏板收束');
  assert.ok(pe.at(-1).beat > 483 && pe.at(-1).beat < SCORE.totalBeats,
    '末尾抬踏板在调度范围内可实际触发');
  for (let i = 1; i < pe.length; i++) {
    assert.ok(pe[i].beat >= pe[i - 1].beat, '踏板事件按拍排序');
    assert.notEqual(pe[i].down, pe[i - 1].down, '踏板踩/抬交替');
  }
  const spans = [];
  pe.forEach((p, i) => { if (p.down) spans.push([p.beat, pe[i + 1].beat - p.beat]); });
  assert.ok(Math.max(...spans.map((s) => s[1])) <= 6, '最长踏板跨度 ≤6 拍（引子小节）');
  assert.ok(Math.min(...spans.map((s) => s[1])) >= 1, '无踏板闪烁短跨度');
  assert.ok(spans.filter((s) => s[0] >= 288 && s[0] < 448).every((s) => s[1] <= 2),
    '高潮/再现密集段半小节换踏板不糊');
  assert.equal(SCORE.notes.filter((n) => n.pedal).length, SCORE.notes.length,
    'con Ped. 全曲音在踏板下起音');
  // 段内和弦变化点换踏板：20 小节 Fm7/Ab 在 beat2=110 拍
  assert.ok(pe.some((e) => !e.down && Math.abs(e.beat - 110) < 1e-6)
    && pe.some((e) => e.down && Math.abs(e.beat - 110) < 1e-6),
  '20 小节 beat2 和弦变化点换踏板');
  // 40 连音小节首（188 拍）无起音：不在小节首抬踏板，190 首音处换
  assert.ok(!pe.some((e) => Math.abs(e.beat - 188) < 1e-6), '40 小节首无踏板干洞');
  assert.ok(pe.some((e) => !e.down && Math.abs(e.beat - 190) < 1e-6)
    && pe.some((e) => e.down && Math.abs(e.beat - 190) < 1e-6),
  '40 小节首音处换踏板');

  /* 停连 gate/damp：旋律连、内声部/低音脉冲、尾声更连 */
  assert.ok(SCORE.notes.every((n) => n.gate >= 0.45 && n.gate <= 1.02
    && n.damp >= 0 && n.damp <= 0.7), 'gate/damp 全曲分角色钳制');
  const med = (ns, k) => { const v = ns.map((n) => n[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
  const climax = SCORE.notes.filter((n) => n.bar >= 65 && n.bar <= 88);
  const climaxTop = [...groups.values()].flatMap((g) => {
    const rh = g.filter((n) => n.hand === 'R' && n.bar >= 65 && n.bar <= 88)
      .sort((a, b) => b.midi - a.midi);
    return rh.length ? [rh[0]] : [];
  });
  assert.ok(med(climaxTop, 'gate') >= 0.9 && med(climaxTop, 'damp') <= 0.1,
  '高潮旋律连奏 gate≈0.96/damp≈0.05');
  assert.ok(med(climax.filter((n) => n.hand === 'L' && n.dur <= 0.5), 'gate') <= 0.75
    && med(climax.filter((n) => n.hand === 'L' && n.dur <= 0.5), 'damp') >= 0.45,
    '高潮伴奏半制音脉冲（左手 gate≤0.75/damp≥0.45）');
  assert.ok(med(SCORE.notes.filter((n) => n.bar >= 105 && n.bar <= 110), 'damp')
    < med(climax, 'damp'), '尾声比高潮更连（damp 更浅）');
  // 和弦展开：尾声同组 timing 随音高递增（低→高微展开）
  let staggerOk = 0, staggerTot = 0;
  for (const g of groups.values()) {
    if (g.length < 3 || g[0].bar < 105 || g[0].bar >= 113) continue;
    const s = [...g].sort((a, b) => a.midi - b.midi);
    staggerTot++;
    if (s.at(-1).timing >= s[0].timing) staggerOk++;
  }
  assert.ok(staggerTot > 10 && staggerOk / staggerTot > 0.9,
    `和弦展开低→高 ${staggerOk}/${staggerTot}`);
  const frac = (f) => SCORE.notes.filter(f).length / SCORE.notes.length;
  assert.ok(frac((n) => n.midi >= 84) > 0.08, '高音区占比');
  assert.ok(frac((n) => n.midi < 48) > 0.08, '低音区占比');
});

test('采样布局：根音覆盖/分片/假 context 兜底/音色切换/偷声部不死循环', async () => {
  assert.ok(SAMPLE_LAYOUT.roots[0] <= 23);
  assert.equal(SAMPLE_LAYOUT.roots.at(-1), 108);
  for (let i = 1; i < SAMPLE_LAYOUT.roots.length; i++) {
    assert.ok(SAMPLE_LAYOUT.roots[i] - SAMPLE_LAYOUT.roots[i - 1] <= 4, '根音间隔 ≤4 半音');
  }
  assert.equal(SAMPLE_LAYOUT.total, SAMPLE_LAYOUT.roots.length * SAMPLE_LAYOUT.layers.length);
  assert.ok(SAMPLE_LAYOUT.chunks.length >= 2);
  /* 音分校正：逐根音实测偏差表（PP/FF 均值）与根音一一对应，
     playbackRate 把拉伸调律拉回全局 +4 音分（对齐录音调音） */
  assert.deepEqual(Object.keys(SAMPLE_CENTS).map(Number).sort((a, b) => a - b),
    SAMPLE_LAYOUT.roots, 'cents 表根音与采样布局一致');
  assert.equal(SAMPLE_TUNE_TARGET_CENTS, 4);
  for (const root of SAMPLE_LAYOUT.roots) {
    // 根音自身播放：速率只剩音分校正，校正后偏差恰为目标 +4
    const rate = samplePlaybackRate(root, root);
    const corrected = SAMPLE_CENTS[root] + 1200 * Math.log2(rate);
    assert.ok(Math.abs(corrected - SAMPLE_TUNE_TARGET_CENTS) < 1e-9,
      `根音 ${root} 校正后 ${corrected} 音分`);
    // 移调一八度速率翻倍（校正因子不变）
    assert.ok(Math.abs(samplePlaybackRate(root + 12, root) / rate - 2) < 1e-12);
  }
  assert.ok(samplePlaybackRate(108, 108) < 0.98, '极高音 108 偏高 51.6 音分须降速');
  assert.ok(samplePlaybackRate(23, 23) > 1.01, '极低音 23 偏低 13.5 音分须升速');
  assert.ok(Math.abs(samplePlaybackRate(69, 69) - 1) < 0.001, 'A4 接近目标几乎不校正');
  // 假 context 无 decodeAudioData：loadSamples resolve unsupported，合成照常发声
  const { ctx } = makeRecordingCtx();
  delete ctx.decodeAudioData;
  const audio = createPianoAudio({ context: ctx });
  const st = await audio.loadSamples();
  assert.equal(st.status, 'unsupported');
  audio.noteOn(60, 0.8);
  assert.ok(audio.activeNotes.includes(60));
  audio.setTimbre('synth');
  assert.equal(audio.timbre, 'synth');
  audio.noteOn(64, 0.8);
  assert.ok(audio.activeNotes.includes(64));
  audio.allNotesOff();
  // 偷声部回归：提前调度 100 个未来音不死循环（旧版卡死）；同刻密集发声声部有界
  const { ctx: ctx2 } = makeRecordingCtx();
  const a2 = createPianoAudio({ context: ctx2, timbre: 'synth', autoLoad: false });
  for (let i = 0; i < 100; i++) a2.noteOn(40 + (i % 40), 0.7, 10 + i * 0.01, 'demo');
  a2.allNotesOff();
  for (let i = 0; i < 100; i++) a2.noteOn(40 + (i % 40), 0.7, 0, 'demo');
  assert.ok(a2.voiceCount <= 60, `voiceCount 有界 ${a2.voiceCount}`);
  a2.allNotesOff();
});

/* ---- 2026-12-31 示范流畅/音柱修复：音频时钟调度回归 ---- */
function makeRecordingCtx() {
  const param = (v = 0) => ({
    value: v,
    setValueAtTime(x) { this.value = x; },
    exponentialRampToValueAtTime(x) { this.value = x; },
    setTargetAtTime(x) { this.value = x; },
    cancelScheduledValues() {},
  });
  const node = (extra = {}) => ({ connect() {}, disconnect() {}, ...extra });
  const oscs = [];
  const ctx = {
    currentTime: 0, sampleRate: 44100, destination: node(),
    createGain: () => node({ gain: param(1) }),
    createDynamicsCompressor: () => node({
      threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
    }),
    createAnalyser: () => node({ fftSize: 0 }),
    createConvolver: () => node({ buffer: null }),
    createBuffer: (ch, len) => ({ getChannelData: () => new Float32Array(len) }),
    createBiquadFilter: () => node({ type: '', Q: param(), frequency: param(1000), gain: param() }),
    createStereoPanner: () => node({ pan: param() }),
    createDelay: () => node({ delayTime: param() }),
    createOscillator: () => {
      const osc = node({ type: '', frequency: param(440), onended: null,
        startAt: null, stopAt: null,
        start(t) { this.startAt = t; }, stop(t) { this.stopAt = t; } });
      oscs.push(osc);
      return osc;
    },
    createBufferSource: () => node({ buffer: null, start() {}, stop() {} }),
    resume: () => Promise.resolve(),
  };
  return { ctx, oscs };
}

test('音频调度：未来调度音可被 releaseTagged 取消（暂停/跳段不串音）', () => {
  const { ctx, oscs } = makeRecordingCtx();
  const audio = createPianoAudio({ context: ctx });
  audio.noteOn(60, 0.9, 0.5, 'demo'); // 提前排进音频时钟
  audio.noteOff(60, 1.2);             // 松键也提前排（旧版此后无法取消）
  assert.equal(audio.voiceCount, 1);
  audio.releaseTagged('demo');        // 暂停：取消尚未发声的音
  assert.equal(audio.voiceCount, 0);
  assert.ok(oscs.length > 0);
  for (const osc of oscs) {
    assert.ok(osc.stopAt <= 0.5, `振荡器应在发声前 stop，实际 stop=${osc.stopAt}`);
  }
  // 用户音不受 demo 取消影响
  audio.noteOn(64, 0.9, 0, 'user');
  audio.releaseTagged('demo');
  assert.deepEqual(audio.activeNotes, [64]);
});

test('音频调度：踏板分来源时间轴，noteOff 按发声时刻踏板状态判定', () => {
  const { ctx } = makeRecordingCtx();
  const audio = createPianoAudio({ context: ctx });
  audio.setPedal(true, 0.1, 'demo');  // 示范踏板未来踩下
  audio.noteOn(60, 0.9, 0.2, 'demo');
  audio.noteOff(60, 0.4);             // 松键时刻踏板踩着 -> 延音保留
  assert.equal(audio.voiceCount, 1);
  audio.setPedal(true, 0.45, 'user'); // 用户也踩下
  audio.setPedal(false, 0.5, 'demo'); // 示范抬踏板，用户还踩着 -> 不释放
  assert.equal(audio.voiceCount, 1);
  ctx.currentTime = 0.6;
  audio.setPedal(false, 0.6, 'user'); // 全部抬起 -> 释放
  assert.equal(audio.voiceCount, 0);
  // clearPedalSchedule 取消未来示范踏板
  audio.setPedal(true, 5, 'demo');
  audio.clearPedalSchedule('demo');
  ctx.currentTime = 6;
  assert.equal(audio.pedalDown, false);
  // 停连 damp：踏板下松键不释放但半制音衰减，缺省 damp=0 旧语义
  audio.setPedal(true, 6, 'demo');
  audio.noteOn(62, 0.9, 6, 'demo');
  audio.noteOff(62, 6.4, { damp: 0.6 });
  assert.equal(audio.voiceCount, 1, '踏板下 damp 不释放声部');
  ctx.currentTime = 6.6;
  audio.setPedal(false, 6.6, 'demo');
  assert.equal(audio.voiceCount, 0, '抬踏板统一释放 damp 声部');
});

test('音频调度：声部上限偷最旧，noteParams 缓存', () => {
  const { ctx } = makeRecordingCtx();
  const audio = createPianoAudio({ context: ctx });
  for (let m = 21; m <= 108; m++) audio.noteOn(m, 0.8, 0);
  assert.ok(audio.voiceCount <= 42, `声部数 ${audio.voiceCount} 应有上限`);
  assert.equal(noteParams(60, 0.8), noteParams(60, 0.8), '同参数应命中缓存');
});

test('音频调度：示范真实顺序踏板预排，noteOff 查时间轴排释放（P0 回归）', () => {
  // 示范真实调度顺序：踏板事件提前约 5.45s 排入（先排 D0/U2/D2/U4），
  // 音符只提前 0.45s 创建。旧版 setPedal(false) 只遍历当时已存在
  // 声部，音符后创建置 heldByPedal 后无人排释放，stop 拖到 6.35s。
  const { ctx, oscs } = makeRecordingCtx();
  const audio = createPianoAudio({ context: ctx, timbre: 'synth', autoLoad: false });
  audio.setPedal(true, 0, 'demo');
  audio.setPedal(false, 2, 'demo');
  audio.setPedal(true, 2, 'demo');
  audio.setPedal(false, 4, 'demo');
  audio.setPedal(true, 4, 'demo');
  audio.setPedal(false, 6, 'demo');
  audio.noteOn(60, 0.9, 0.5, 'demo');
  audio.noteOff(60, 1.0);
  const stops = oscs.map((o) => o.stopAt).filter((t) => t !== null);
  assert.ok(stops.length > 0 && Math.max(...stops) < 3,
    `释放应在抬踏板 2s 后不久 stop，实际 max stop=${Math.max(...stops)}（旧版 6.35）`);
  assert.ok(Math.max(...stops) > 2, '踏板下松键不应立即释放');
  // 主题 35–36 小节真实事件序列：踏板整段先排、音符后排，
  // 每个声部释放不晚于其后第一次换踏板 + 释放尾巴
  const { ctx: ctx2, oscs: oscs2 } = makeRecordingCtx();
  const a2 = createPianoAudio({ context: ctx2, timbre: 'synth', autoLoad: false });
  const t0 = 10, spb = 60 / 100; // 35 小节起 168 拍、主题 100 BPM
  for (const e of SCORE.pedalEvents.filter((e) => e.beat >= 168 && e.beat <= 180)) {
    a2.setPedal(e.down, t0 + (e.beat - 168) * spb, 'demo');
  }
  const notes = SCORE.notes.filter((n) => n.bar === 35 || n.bar === 36);
  for (const n of notes) {
    const on = t0 + (n.start + n.timing - 168) * spb;
    a2.noteOn(n.midi, n.vel, on, 'demo');
    a2.noteOff(n.midi, on + n.dur * n.gate * spb, { damp: n.damp });
  }
  const stops2 = oscs2.map((o) => o.stopAt).filter((t) => t !== null);
  assert.ok(Math.max(...stops2) < t0 + 12 * spb + 0.5,
    `35–36 小节声部应在段内释放，max stop=${Math.max(...stops2).toFixed(2)}`);
  // 最早的音（168 拍）不应拖到 +5s 后才释放
  assert.ok(Math.min(...stops2) < t0 + 3 * spb,
    `首批音释放 min stop=${Math.min(...stops2).toFixed(2)} 应在换踏板附近`);
});

/* ---------------- 瀑布流视图（2027-01-02） ---------------- */

test('瀑布流数据：chordSegs/barStartBeat/projects 导出完整', () => {
  assert.equal(SCORE.barStartBeat.length, 114);
  assert.equal(SCORE.barStartBeat[0], 0);
  assert.equal(SCORE.barStartBeat[16], 96, '引子 16 小节 × 6 拍');
  assert.equal(SCORE.barStartBeat[113], 484);
  for (let i = 1; i < 114; i++) {
    const d = SCORE.barStartBeat[i] - SCORE.barStartBeat[i - 1];
    assert.equal(d, i <= 16 ? 6 : 4, `第 ${i} 小节拍数`);
  }
  assert.equal(SCORE.chordSegs.length, 132, `和弦段 ${SCORE.chordSegs.length}`);
  assert.deepEqual(SCORE.chordSegs[0], { bar: 1, beatInBar: 0, name: 'Gbmaj7', beat: 0 });
  assert.equal(SCORE.chordSegs[1].name, 'Ab7');
  assert.equal(SCORE.chordSegs[1].beat, 6);
  assert.deepEqual(SCORE.chordSegs.at(-1), { bar: 113, beatInBar: 0, name: 'Gbmaj7', beat: 480 });
  for (let i = 0; i < SCORE.chordSegs.length; i++) {
    const s = SCORE.chordSegs[i];
    assert.equal(s.beat, SCORE.barStartBeat[s.bar - 1] + s.beatInBar);
    if (i > 0) assert.ok(s.beat >= SCORE.chordSegs[i - 1].beat, '和弦段按拍升序');
  }
  // 段落跳转三段：引子+主题 / 桥+高八度+高潮 / 再现+尾声
  assert.deepEqual(SCORE.projects.map((p) => [p.id, p.startBar, p.endBar, p.startBeat, p.endBeat]), [
    [1, 1, 40, 0, 192],
    [2, 41, 88, 192, 384],
    [3, 89, 113, 384, 484],
  ]);
});

test('瀑布流定位：barBeatAt/chordAtBeat/projectAtBeat 边界', () => {
  const bb = SCORE.barStartBeat;
  assert.deepEqual(barBeatAt(bb, 0), { bar: 1, beatInBar: 0, beatsInBar: 6 });
  assert.deepEqual(barBeatAt(bb, 11.5), { bar: 2, beatInBar: 5.5, beatsInBar: 6 });
  assert.deepEqual(barBeatAt(bb, 96), { bar: 17, beatInBar: 0, beatsInBar: 4 });
  assert.deepEqual(barBeatAt(bb, 192), { bar: 41, beatInBar: 0, beatsInBar: 4 });
  assert.deepEqual(barBeatAt(bb, 384), { bar: 89, beatInBar: 0, beatsInBar: 4 });
  assert.equal(barBeatAt(bb, 484).bar, 113);
  assert.equal(barBeatAt(bb, -5).bar, 1, '负拍钳到首小节');
  assert.equal(chordAtBeat(SCORE.chordSegs, 0).name, 'Gbmaj7');
  assert.equal(chordAtBeat(SCORE.chordSegs, 5.99).name, 'Gbmaj7');
  assert.equal(chordAtBeat(SCORE.chordSegs, 6).name, 'Ab7');
  assert.equal(chordAtBeat(SCORE.chordSegs, 483).name, 'Gbmaj7');
  assert.equal(chordIndexAtBeat(SCORE.chordSegs, -1), -1);
  assert.equal(projectAtBeat(SCORE.projects, 0).id, 1);
  assert.equal(projectAtBeat(SCORE.projects, 191.99).id, 1);
  assert.equal(projectAtBeat(SCORE.projects, 192).id, 2, '段落 2 跳转拍位');
  assert.equal(projectAtBeat(SCORE.projects, 383.99).id, 2);
  assert.equal(projectAtBeat(SCORE.projects, 384).id, 3, '段落 3 跳转拍位');
  assert.equal(projectAtBeat(SCORE.projects, 484).id, 3);
  assert.equal(prettyChord('Ab7/Gb'), 'A♭7/G♭');
  assert.equal(prettyChord('Gbmaj7'), 'G♭maj7');
  assert.equal(prettyChord('Db/E#'), 'D♭/E♯');
});

test('瀑布流可视窗：二分窗口与暴力过滤一致（含高潮密集段）', () => {
  const notes = [...SCORE.notes].sort((a, b) => a.start - b.start);
  const maxDur = Math.max(...notes.map((n) => n.dur)) + 1;
  for (const beat of [0, 50, 96, 192, 288, 320.5, 384, 448, 483]) {
    const horizon = 8.5;
    const [lo, hi] = visibleRange(notes, beat, horizon, maxDur);
    const windowed = notes.slice(lo, hi)
      .filter((n) => n.start + n.dur > beat && n.start <= beat + horizon);
    const brute = notes
      .filter((n) => n.start + n.dur > beat && n.start <= beat + horizon);
    assert.equal(windowed.length, brute.length, `beat ${beat} 可见音数`);
    assert.ok(hi - lo < 260, `beat ${beat} 窗口扫描量 ${hi - lo} 应远小于全曲`);
  }
  // 空窗与越界
  assert.deepEqual(visibleRange([], 0, 8, 13), [0, 0]);
  const [lo, hi] = visibleRange(notes, 10000, 8, maxDur);
  assert.equal(lo, hi);
});

test('瀑布流指法推算：全曲 1–5、同组单调、重复音同指、分布不退化', () => {
  const notes = SCORE.notes.map((n) => ({ ...n, hand: n.hand === 'L' ? 'left' : 'right' }));
  const fingers = computeFingerings(notes);
  assert.equal(fingers.size, notes.length);
  const dist = [0, 0, 0, 0, 0, 0];
  for (const f of fingers.values()) {
    assert.ok(Number.isInteger(f) && f >= 1 && f <= 5, `指法 ${f}`);
    dist[f]++;
  }
  for (let f = 1; f <= 5; f++) {
    assert.ok(dist[f] > notes.length * 0.05, `${f} 指占比过低 ${dist[f]}`);
    assert.ok(dist[f] < notes.length * 0.45, `${f} 指占比过高 ${dist[f]}`);
  }
  // 同起音同手：右手音越高指越大，左手音越高指越小
  const groups = new Map();
  for (const n of notes) {
    const k = n.hand + '@' + n.start;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(n);
  }
  for (const g of groups.values()) {
    const s = [...g].sort((a, b) => a.midi - b.midi);
    for (let i = 1; i < s.length; i++) {
      if (s[i].midi === s[i - 1].midi) continue;
      if (s[0].hand === 'right') assert.ok(fingers.get(s[i]) >= fingers.get(s[i - 1]));
      else assert.ok(fingers.get(s[i]) <= fingers.get(s[i - 1]));
    }
  }
  // 合成例：右手五指音阶 1-2-3-4-5 走向、重复音同指、左手镜像
  const scale = [60, 62, 64, 65, 67].map((midi, i) => ({ midi, start: i, dur: 1, hand: 'right' }));
  const sf = computeFingerings(scale);
  const seq = scale.map((n) => sf.get(n));
  assert.deepEqual(seq, [3, 4, 5, 1, 2], '上行音阶 3-4-5 穿指 1-2');
  const repeat = [72, 72, 72, 72].map((midi, i) => ({ midi, start: i, dur: 1, hand: 'right' }));
  const rf = computeFingerings(repeat);
  assert.equal(new Set(repeat.map((n) => rf.get(n))).size, 1, '重复音同指');
  // 同音重复指法锁定：高潮 65 小节右手 65 顶声部整列同指
  const fingerSeq = (bar, hand, midi) => notes
    .filter((n) => n.bar === bar && n.hand === hand && n.midi === midi)
    .map((n) => fingers.get(n));
  assert.equal(fingerSeq(65, 'right', 65).length, 8, '65 小节顶音列存在');
  assert.equal(new Set(fingerSeq(65, 'right', 65)).size, 1, '65 顶音整列同指');
  const lhChord = [48, 52, 55].map((midi) => ({ midi, start: 0, dur: 4, hand: 'left' }));
  const lf = computeFingerings(lhChord);
  assert.ok(lf.get(lhChord[0]) > lf.get(lhChord[2]), '左手低音指大、高音指小');
  assert.equal(diaIndex(60), diaIndex(61), '黑键归下方白键步');
  assert.ok(diaIndex(62) > diaIndex(60));
});

test('瀑布流键盘几何：音域覆盖全曲、C4 定位、黑白键排布', () => {
  const midis = SCORE.notes.map((n) => n.soundMidi ?? n.midi);
  assert.ok(Math.min(...midis) >= WF_RANGE.lo && Math.max(...midis) <= WF_RANGE.hi,
    '全曲音高须落在瀑布流键盘音域内');
  const { whiteCount, whiteW, geom } = buildKeyGeometry(WF_RANGE.lo, WF_RANGE.hi, 1440);
  assert.equal(whiteCount, 52);
  assert.ok(Math.abs(whiteW - 1440 / 52) < 1e-9);
  assert.equal(geom.size, WF_RANGE.hi - WF_RANGE.lo + 1);
  const c4 = geom.get(60);
  assert.equal(c4.black, false);
  assert.ok(c4.cx > 1440 * 0.4 && c4.cx < 1440 * 0.5, 'C4 在键盘中左');
  for (let m = WF_RANGE.lo; m <= WF_RANGE.hi; m++) {
    const g = geom.get(m);
    assert.equal(g.black, isBlackKey(m));
    assert.ok(g.x >= -whiteW * 0.4 && g.x + g.w <= 1440 + whiteW * 0.4, `midi ${m} 几何越界`);
    if (!g.black) assert.equal(g.w, whiteW);
    else assert.ok(g.w < whiteW);
  }
  // 窄屏几何等比缩小
  const small = buildKeyGeometry(WF_RANGE.lo, WF_RANGE.hi, 390);
  assert.ok(Math.abs(small.whiteW - 390 / 52) < 1e-9);

  // ppb 比例：ppb≈whiteW×3.3 + fallH 约束一屏 7.6–9.5 拍
  // 分屏半宽 808px（用户三图几何）：旧版一屏 17.6 拍 4.4 小节
  const splitPpb = waterfallPpb(808 / 52, 704);
  assert.ok(704 / splitPpb >= 7.6 && 704 / splitPpb <= 9.5, `分屏一屏 ${704 / splitPpb} 拍`);
  assert.ok(splitPpb > 40, '分屏不再被旧下限 40 钳住');
  const fullPpb = waterfallPpb(1440 / 52, 760);
  assert.ok(Math.abs(fullPpb / (1440 / 52) - 3.3) < 0.01, '全屏 ppb/whiteW≈3.3');
  assert.ok(760 / fullPpb >= 7.6 && 760 / fullPpb <= 9.5);
  assert.equal(waterfallPpb(530 / 52, 296), 36, '参考面板几何 ppb 钳下限 36');
  assert.ok(waterfallPpb(390 / 52, 680) <= (390 / 52) * 5 + 0.01, '窄高屏 ppb/whiteW 封顶 5 保块形');
  assert.deepEqual(WF_BLOCK_W, { white: 0.82, black: 0.50 });
  assert.ok(fingerFontSize(808 / 52) >= 10 && fingerFontSize(1440 / 52) <= 12, '指法约 11px 级');

  // 分角色显示时值（2027-01-02 三图对照）
  const wfNotes = SCORE.notes.map((n) => ({ ...n, hand: n.hand === 'L' ? 'left' : 'right' }));
  const disp = classifyDisplayNotes(wfNotes);
  const inBar = (b) => wfNotes.filter((n) => n.bar === b);
  assert.equal(WF_THIN_DUR, 0.07, '细线 0.07 拍（参考2–4px）');
  assert.ok(inBar(65).every((n) => disp.get(n).thin && disp.get(n).dur === WF_THIN_DUR),
    '65 小节 48 音重复和弦全细线 0.07 拍');
  assert.equal(inBar(17).filter((n) => disp.get(n).thin).length, 0,
    '17 主题首小节零细线');
  const at = (bar, off, hand, midi) => wfNotes.find((n) => n.bar === bar
    && Math.abs(n.start - SCORE.barStartBeat[bar - 1] - off) < 1e-6
    && n.hand === hand && n.midi === midi);
  assert.equal(disp.get(at(73, 0, 'right', 65)).dur, 0.38, '73 内声部八分0.38拍');
  assert.equal(disp.get(at(73, 0, 'right', 75)).dur, 0.85, '73 旋律八分封顶0.85拍');
  assert.equal(inBar(105).filter((n) => disp.get(n).thin).length, 32,
    '105 左手震音 32 音细线、右手长和弦柱块');
  assert.ok(inBar(111).every((n) => disp.get(n).thin), '111 双手震音全细线');
  assert.equal(inBar(113).filter((n) => disp.get(n).thin).length, 0,
    '113 终和弦零细线');
  // 单音旋律重复仍 repeat-short 0.42（合成例：无和弦组/damp低）
  const singleRun = [0, 0.5, 1, 1.5].map((start) => ({
    midi: 72, start, dur: 0.5, hand: 'right', damp: 0, bar: 65,
  }));
  assert.ok([...classifyDisplayNotes(singleRun).values()]
    .every((d) => d.role === 'repeat-short' && d.dur === 0.42),
  '单音旋律重复repeat-short0.42');
  // ornament 封顶同手下一音间距×0.9：全曲 ornament 无一与同手下一音重叠
  const startsOf = { left: [], right: [] };
  for (const h of ['left', 'right']) {
    startsOf[h] = [...new Set(wfNotes.filter((n) => n.hand === h).map((n) => n.start))]
      .sort((a, b) => a - b);
  }
  for (const n of wfNotes.filter((x) => disp.get(x).role === 'ornament')) {
    const arr = startsOf[n.hand];
    const gap = arr[arr.indexOf(n.start) + 1] - n.start;
    assert.ok(disp.get(n).dur <= gap * 0.9 + 1e-9, `ornament不重叠 bar${n.bar}@${n.start}`);
  }
  // 尾声 bar≥105 内声部/accomp 八分 0.26（稀疏），105 前内声部 0.38
  assert.ok(wfNotes.filter((n) => n.bar >= 105 && n.dur <= 0.5
    && ['inner-short', 'accomp-short'].includes(disp.get(n).role))
    .every((n) => disp.get(n).dur === 0.26), '105+内声部/accomp0.26拍');
});

test('第二首《東南苦行山》：45 小节/180 拍/457 音、速度图、跟弹组', () => {
  assert.equal(SCORES.length, 2);
  assert.equal(SCORES[0], SCORE);
  assert.equal(SCORE2.title, '東南苦行山');
  assert.equal(SCORE2.bars, 45);
  assert.equal(SCORE2.totalBeats, 180);
  assert.equal(SCORE2.notes.length, 457);
  assert.match(SCORE2.keySignature, /G major/);
  assert.deepEqual(SCORE2.tempoMap.map((x) => x.bpm), [60, 100, 95, 100, 80, 90, 96, 80]);
  assert.equal(SCORE2.barStartBeat.length, 46);
  assert.equal(SCORE2.barStartBeat[45], 180);
  assert.deepEqual(SCORE2.projects.map((x) => [x.startBeat, x.endBeat]),
    [[0, 80], [80, 140], [140, 180]]);
  for (let i = 1; i < SCORE2.notes.length; i++) {
    assert.ok(SCORE2.notes[i].start >= SCORE2.notes[i - 1].start, 'notes 按 start 排序');
  }
  for (const n of SCORE2.notes) {
    assert.ok(n.midi >= 21 && n.midi <= 108 && n.dur > 0);
    assert.ok(n.start >= 0 && n.start < 180);
    assert.equal(n.soundMidi, n.midi);
    assert.ok(n.vel >= 0.18 && n.vel <= 0.92);
  }
  // 首小节琶音和弦与终小节长音（连音线合并）
  assert.deepEqual(SCORE2.notes.filter((n) => n.bar === 1 && n.hand === 'R').map((n) => n.midi),
    [59, 64, 67, 71]);
  assert.ok(SCORE2.notes.some((n) => n.bar === 44 && n.midi === 76 && n.dur === 8));
  assert.ok(createFollowState(SCORE2.notes, 'both').groups.length > 100);
  assert.ok(createFollowState(SCORE2.notes, 'R').groups.length > 50);
  assert.ok(SCORE2.pedalEvents.length > 40);
  assert.ok(SCORE2.chordSegs.length >= 40);
});
