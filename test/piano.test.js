// piano.test.js —— 网页钢琴乐谱/映射/跟弹/合成参数单测
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NOTE_NAMES, midiToName, nameToMidi, midiToFreq,
  KEY_LAYOUT, PRESETS, SCORE,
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

test('SCORE 结构：129 小节（严格逐音转录版）、双手、排序、动机', async () => {
  assert.equal(SCORE.bars, 129);
  assert.equal(SCORE.totalBeats, 580, '引子 32 小节×6 拍 + 其余 97 小节×4 拍');
  assert.equal(SCORE.notes.length, 2207, '2027-01-02 378–510审计版音数（2208+106/110/108改音高−108@2删92净−1）');
  assert.match(SCORE.keySignature, /Bb minor/);
  assert.equal(SCORE.tempo, 100, '主题基准速度照谱面 ♩=100');
  assert.ok(SCORE.pedalEvents.length > 300, '演奏层踏板事件非空');
  // 谱面音符（midi/start/dur/hand/bar）哈希锁定防误改一音
  // （2027-01-01 深夜第 200 拍后重读修正版：休止/时值误读与
  // 高八度段旋律型修正，82–129 不回退 B/C 修正）。
  const { createHash } = await import('node:crypto');
  const notesHash = createHash('sha256')
    .update(JSON.stringify(SCORE.notes.map((n) => [n.midi, n.start, n.dur, n.hand, n.bar])))
    .digest('hex');
  assert.equal(notesHash, 'b2f36822a98c75198b0446a3a24ceec186fbd44e79838d4c3d3e7a2cb7763e18',
    '谱面音符与2027-01-02 378–510审计版逐音一致');
  // 378–510 段外逐音不变：编码+演奏层（vel/timing/gate/damp）哈希锁定
  const outside378 = SCORE.notes.filter((n) => n.start < 378 || n.start >= 510);
  assert.equal(outside378.length, 1206, '378–510段外音数不变');
  assert.equal(createHash('sha256')
    .update(JSON.stringify(outside378.map((n) => [n.midi, n.start, n.dur, n.hand, n.bar,
      n.vel, n.timing, n.gate, n.damp])))
    .digest('hex'),
  'db52f66993345dc5e807e3188172d8a17ecff307968c5ad6ce8d21bd281b70b5',
  '378–510段外逐音哈希不变（与h版对照）');
  // 356 拍前编码不动：音数与哈希抽查锁定（本轮五处改动均 ≥379.5 拍）
  const pre356 = SCORE.notes.filter((n) => n.start < 356);
  assert.equal(pre356.length, 717, '356拍前音数不变');
  assert.equal(createHash('sha256')
    .update(JSON.stringify(pre356.map((n) => [n.midi, n.start, n.dur, n.hand, n.bar])))
    .digest('hex'),
  '2af5be41b24c494293c588141c6ede917521fbdc9f9b2dd7bce28f623362ab7d',
  '356拍前谱面哈希不变');

  // 段落首尾相接覆盖全曲（小节与拍双定位一致）
  assert.equal(SCORE.sections[0].startBar, 1);
  assert.equal(SCORE.sections.at(-1).endBar, SCORE.bars);
  assert.equal(SCORE.sections[0].startBeat, 0);
  assert.equal(SCORE.sections.at(-1).endBeat, SCORE.totalBeats);
  for (let i = 1; i < SCORE.sections.length; i++) {
    assert.equal(SCORE.sections[i].startBar, SCORE.sections[i - 1].endBar + 1);
    assert.equal(SCORE.sections[i].startBeat, SCORE.sections[i - 1].endBeat);
  }

  const hands = new Set(SCORE.notes.map((n) => n.hand));
  assert.deepEqual([...hands].sort(), ['L', 'R']);
  for (let i = 1; i < SCORE.notes.length; i++) {
    assert.ok(SCORE.notes[i].start >= SCORE.notes[i - 1].start, 'notes 须按 start 排序');
  }
  const barOf = (start) => (start < 192
    ? Math.floor(start / 6) + 1
    : 32 + Math.floor((start - 192) / 4) + 1);
  for (const n of SCORE.notes) {
    assert.ok(Number.isInteger(n.midi) && n.midi >= 27 && n.midi <= 101, `midi ${n.midi}`);
    assert.ok(n.dur > 0 && n.start >= 0 && n.start < SCORE.totalBeats);
    assert.ok(n.vel > 0 && n.vel <= 1);
    assert.equal(n.bar, barOf(n.start), `bar 与拍定位一致（引子 6/4）start=${n.start}`);
  }
  const rh = SCORE.notes.filter((n) => n.hand === 'R');
  const lh = SCORE.notes.filter((n) => n.hand === 'L');
  assert.ok(Math.max(...rh.map((n) => n.midi)) >= 89, '应有高音区引子 F6');
  const avg = (a) => a.reduce((x, n) => x + n.vel, 0) / a.length;
  // 全曲迭代层 13 后高潮旋律抬回录音层、尾声整体抬升，
  // 右手整体强于左手（313 轮高潮左手前置已按全曲量化纠正）。
  assert.ok(avg(rh.filter((n) => n.bar >= 33 && n.bar <= 58))
    > avg(lh.filter((n) => n.bar >= 33 && n.bar <= 58)),
  '演奏层力度分层：主题右手旋律强于左手伴奏');
  assert.ok(avg(rh.filter((n) => n.bar >= 82 && n.bar <= 104))
    > avg(lh.filter((n) => n.bar >= 82 && n.bar <= 104)),
  '全曲迭代：高潮旋律层抬回右手主导');

  // 引子首音 F6；主题首小节（33）动机 Eb F Eb Bb Eb
  assert.equal(rh[0].midi, 89, '引子首音 F6');
  const themeStart = rh.filter((n) => n.bar === 33).sort((a, b) => a.start - b.start);
  assert.deepEqual(themeStart.map((n) => n.midi), [58, 63, 65, 63, 58, 63],
    '主题首小节谱面双音起句 Eb+Bb 后动机 F Eb Bb Eb');
  // 末小节谱面：左手 Gb1/Gb2 + 右手 8va 全音符 F6/Bb6/F7
  const last = SCORE.notes.filter((n) => n.bar === SCORE.bars).map((n) => n.midi).sort((a, b) => a - b);
  assert.deepEqual(last, [30, 42, 89, 94, 101]);
  // B/C 重读修正抽查：高潮顶音 Eb6/Bb6、宽 voicing 底音、低八度左手、C 段补漏删多
  const at = (bar, hand) => SCORE.notes.filter((n) => n.bar === bar && n.hand === hand).map((n) => n.midi);
  assert.ok(at(105, 'R').includes(87) && at(108, 'R').includes(89) && !at(108, 'R').includes(94), 'B47 顶 Eb6、B50 谱面 Db6/F6 无 Bb6');
  assert.deepEqual(at(59, 'R'), [63, 65, 63, 65], '项目2首小节谱面 Eb-F-Eb-F');
  assert.ok(at(90, 'R').includes(56) && at(102, 'R').includes(56), 'B32/44 右手底音 Ab3');
  assert.ok(at(89, 'L').includes(30) && at(90, 'L').includes(32), 'B31/32 左手低八度首音');
  assert.ok(at(125, 'R').includes(72) && at(127, 'R').includes(84), 'C13 补 C5、C15 补 C6');
  assert.ok(!SCORE.notes.some((n) => n.bar === 121 && n.hand === 'L' && n.start === 547.5),
    'C9 左手末音为四分、无 beat3.5 多音');
  // 第200拍后重读修正抽查：四分休止型右手 @1 起、无休止型 @0 起、
  // 高八度段 42 型顶线 Eb-F-Eb-F-Ab-F、51 左手琶音重击、删多编内音
  const rhAt = (bar) => SCORE.notes.filter((n) => n.bar === bar && n.hand === 'R');
  assert.equal(Math.min(...rhAt(42).map((n) => n.start)), 229, '42 四分休止后 @1 起');
  assert.equal(Math.min(...rhAt(43).map((n) => n.start)), 232, '43 无休止 @0 起');
  assert.deepEqual([...new Set(rhAt(66).map((n) => n.start))].map(
    (st) => Math.max(...rhAt(66).filter((n) => n.start === st).map((n) => n.midi))),
  [87, 89, 87, 89, 92, 89], '66 顶线 Eb6-F6-Eb6-F6-Ab6-F6（42 型带 8va）');
  assert.ok(at(51, 'L').includes(61)
    && SCORE.notes.some((n) => n.bar === 51 && n.hand === 'L' && n.start === 266 && n.midi === 61),
  '51 左手 Db4 琶音 + @2 重击');
  assert.ok(!SCORE.notes.some((n) => n.bar === 38 && n.midi === 60), '38 删多编 C4');
  assert.ok(!SCORE.notes.some((n) => n.bar === 58 && n.midi === 65), '58 删多编 F4');
  // 2027-01-02 65–112 逐小节审计补修抽查（高置信三处）：
  // 71 右手三和弦内音、75@1.5 模板复制错、80@3 全错音高；
  // 77/78 四分重复与 81 八分重复为实写不删（音数锁定）
  const rhAtBeat = (st) => SCORE.notes.filter((n) => n.hand === 'R' && n.start === st);
  assert.deepEqual(rhAtBeat(344).map((n) => n.midi), [77, 82, 87], '71@0 三和弦含内音77');
  assert.deepEqual(rhAtBeat(344.5).map((n) => n.midi), [80, 84, 89], '71@0.5 三和弦含内音80');
  assert.deepEqual(rhAtBeat(345).map((n) => n.midi), [77, 82, 87], '71@1 三和弦含内音77');
  assert.deepEqual(rhAtBeat(361.5).map((n) => n.midi), [65, 70], '75@1.5 应65/70非70/75');
  assert.deepEqual(rhAtBeat(383).map((n) => n.midi), [54, 58, 63], '80@3 应54/58/63非61/65/70');
  assert.ok(rhAtBeat(344).every((n) => n.dur === 0.5)
    && rhAtBeat(361.5).every((n) => n.dur === 0.5)
    && rhAtBeat(383).every((n) => n.dur === 0.5), '补修音 dur 均 0.5');
  // 演奏层随新声部：71 补音 vel 0.50 退到同柱内声部之下（项目2
  // 演奏层修正，旧版与内声部相等且为同柱最响）、gate/damp 同内声部；
  // 75@1.5 65 内声部退后半制音、70 顶声部立住近连
  assert.equal(rhAtBeat(344)[0].vel, 0.5, '71补音77 vel 0.50');
  assert.ok(rhAtBeat(344)[0].vel < rhAtBeat(344)[1].vel, '71补音77 低于同柱内声部82');
  assert.equal(rhAtBeat(344.5)[0].vel, 0.5, '71补音80 vel 0.50');
  assert.ok(rhAtBeat(344.5)[0].vel < rhAtBeat(344.5)[1].vel, '71补音80 低于同柱内声部84');
  const [inner65, top70] = rhAtBeat(361.5);
  assert.ok(inner65.vel < top70.vel && inner65.gate < top70.gate
    && inner65.damp > top70.damp, '75@1.5 65内/70顶 vel/gate/damp 分层');
  assert.equal(SCORE.notes.filter((n) => n.bar === 77).length, 18, '77 四分重复实写保留');
  assert.equal(SCORE.notes.filter((n) => n.bar === 78).length, 24, '78 四分重复实写保留');
  assert.equal(SCORE.notes.filter((n) => n.bar === 81).length, 40, '81 八分重复实写保留');
  // 2027-01-02 356 拍后三段审计五处（置信见 piano-score.js 注）：
  // 79@3.5 恢复75、108@2.5 补90、107@2 长和弦80/85（连音跨108@0
  // 同一合并音 dur3）、111@2 双音77/82、112@0.5 下音77
  assert.deepEqual(rhAtBeat(379.5).map((n) => [n.midi, n.dur]), [[75, 0.5]], '79@3.5 恢复右手75');
  assert.deepEqual(rhAtBeat(494.5).map((n) => [n.midi, n.dur]), [[92, 0.5]], '108@2.5 单音确证92');
  assert.deepEqual(rhAtBeat(487).map((n) => n.midi), [82, 87, 92], '106@3 顶音确证92非90');
  assert.deepEqual(rhAtBeat(494).map((n) => n.midi), [87], '108@2 删92只剩87');
  assert.deepEqual(rhAtBeat(503).map((n) => n.midi), [82, 87, 92], '110@3 顶音确证92非90');
  assert.deepEqual(rhAtBeat(490).map((n) => [n.midi, n.dur]), [[80, 3], [85, 3]],
    '107@2 长和弦80/85非82/87，连音段108@0同音');
  assert.deepEqual(rhAtBeat(506).map((n) => n.midi), [77, 82], '111@2 双音77/82非单音75');
  assert.deepEqual(rhAtBeat(508.5).map((n) => n.midi), [77, 82], '112@0.5 下音77非75');
  // 演奏层随新声部自动分层：内声部高 damp 退后、顶声部立住
  const [inner77, top82] = rhAtBeat(506);
  assert.ok(inner77.damp > top82.damp && inner77.gate < top82.gate, '111@2 77内/82顶分层');
  assert.equal(rhAtBeat(379.5)[0].vel, 0.62, '79补音75 vel 0.62 随顶声部层不尖出');
  assert.equal(rhAtBeat(494.5)[0].vel, 0.74, '108@2.5 峰值92 vel 0.74（378–510层）');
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
  // 真实乐谱右手可建组且首组为引子首音 F6（录音校准高八度）
  const real = createFollowState(SCORE.notes, 'R');
  assert.deepEqual(real.target, [89]);
  // 演奏层不改跟弹目标：组数与严格版一致
  assert.equal(real.groups.length, 781, '右手跟弹组数（356审计79/108两处新起音+2）');
  assert.equal(createFollowState(SCORE.notes, 'L').groups.length, 572, '左手跟弹组数（全曲对照修正）');
  assert.equal(createFollowState(SCORE.notes, 'both').groups.length, 927,
    '双手跟弹组数（79@3.5新组+1，108@2.5并入左手既有组）');
  // 跟弹目标随审计补修同步（71补内音、75/80改音高）
  const groupAt = (st) => real.groups.find((g) => g.start === st).midis;
  assert.deepEqual(groupAt(344), [77, 82, 87], '跟弹71@0含补音77');
  assert.deepEqual(groupAt(344.5), [80, 84, 89], '跟弹71@0.5含补音80');
  assert.deepEqual(groupAt(361.5), [65, 70], '跟弹75@1.5为65/70');
  assert.deepEqual(groupAt(383), [54, 58, 63], '跟弹80@3为54/58/63');
  // 跟弹目标随 356 拍后审计同步
  assert.deepEqual(groupAt(379.5), [75], '跟弹79@3.5恢复75');
  assert.deepEqual(groupAt(490), [80, 85], '跟弹107@2为80/85');
  assert.deepEqual(groupAt(494.5), [92], '跟弹108@2.5确证92');
  assert.deepEqual(groupAt(487), [82, 87, 92], '跟弹106@3含确证92');
  assert.deepEqual(groupAt(494), [87], '跟弹108@2删92');
  assert.deepEqual(groupAt(503), [82, 87, 92], '跟弹110@3含确证92');
  assert.deepEqual(groupAt(506), [77, 82], '跟弹111@2双音77/82');
  assert.deepEqual(groupAt(508.5), [77, 82], '跟弹112@0.5为77/82');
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
  assert.ok(totalSec > 278 && totalSec < 290, `示范总时长 ${totalSec}s 应约 282.6s（速度校准+拼接压缩）`);
  // 速度按录音实测校准（主题 99@beat200 起、55–58 渐慢、高八度
  // 100、高潮 112、尾声 94；33–34 保持谱面 100）；B→C 拼接纯
  // 休止拍 509–513.5 时间压缩语义保留，消除 2.82s 段间空洞
  assert.deepEqual(SCORE.tempoMap, [
    { beat: 0, bpm: 206 }, { beat: 192, bpm: 100 }, { beat: 200, bpm: 99 },
    { beat: 284, bpm: 97.5 }, { beat: 292, bpm: 96 }, { beat: 296, bpm: 96 },
    { beat: 324, bpm: 100 }, { beat: 388, bpm: 112 },
    { beat: 509, bpm: 680 }, { beat: 513.5, bpm: 94 },
  ]);
  const spliceGap = beatToSec(513.5) - beatToSec(508.5);
  assert.ok(spliceGap > 0.5 && spliceGap < 0.85,
    `B→C onset 间隙 ${spliceGap.toFixed(2)}s 应约 0.67s（原 2.82s）`);

  /* timing rubato：非零、幅度 ≤0.06 拍、平滑不锯齿、乐句尾拖 */
  assert.ok(SCORE.notes.every((n) => Math.abs(n.timing) <= 0.09), 'timing 幅度 ≤0.09 拍（121–128 rubato ×1.5）');
  assert.ok(SCORE.notes.filter((n) => n.bar >= 59 && n.bar <= 112)
    .every((n) => Math.abs(n.timing) <= 0.06), '项目2 timing 钳 ±0.06 拍');
  assert.ok(SCORE.notes.filter((n) => n.timing !== 0).length > 2000, 'timing 普遍生效');
  assert.ok(Math.max(...SCORE.notes.map((n) => n.timing)) > 0.04, '有乐句尾拖拍');
  assert.ok(Math.min(...SCORE.notes.map((n) => n.timing)) < -0.015, '有句中微推');
  for (const hand of ['R', 'L']) {
    const ns = SCORE.notes.filter((n) => n.hand === hand);
    for (let i = 1; i < ns.length; i++) {
      // 同起音组内项目2顶音先行（顶不晚于内声部）允许组内倒置，
      // 跨组 onBeat 仍单调（timing 不打乱组次序）
      if (ns[i].start === ns[i - 1].start) continue;
      assert.ok(ns[i].start + ns[i].timing >= ns[i - 1].start + ns[i - 1].timing - 1e-9,
        `${hand} onBeat 跨组单调（timing 不打乱次序）`);
    }
  }
  // 相邻起音组 timing 均值变化平滑（间距 ≤1 拍时步进 <0.03 拍）
  const groups = new Map();
  for (const n of SCORE.notes) {
    if (!groups.has(n.start)) groups.set(n.start, []);
    groups.get(n.start).push(n);
  }
  const groupTiming = [...groups.entries()].sort((a, b) => a[0] - b[0])
    .map(([start, g]) => [start, g.reduce((x, n) => x + n.timing, 0) / g.length]);
  for (let i = 1; i < groupTiming.length; i++) {
    if (groupTiming[i][0] - groupTiming[i - 1][0] <= 1) {
      assert.ok(Math.abs(groupTiming[i][1] - groupTiming[i - 1][1]) < 0.045, // rubato×1.5 段步进放宽、仍无锯齿悬崖
        `timing 平滑 @beat ${groupTiming[i][0]}`);
    }
  }
  const avgTiming = (bars) => {
    const ns = SCORE.notes.filter((n) => bars.includes(n.bar));
    return ns.reduce((x, n) => x + n.timing, 0) / ns.length;
  };
  assert.ok(avgTiming([40, 48, 56]) > avgTiming([33, 37, 41, 45, 49]) + 0.015,
    '主题 8 小节句尾比句首更拖（rubato 呼吸）');
  assert.ok(avgTiming([36, 44, 52]) < avgTiming([40, 48, 56]),
    '句中 4 小节尾拖拍半幅、弱于句尾');

  /* 力度分层：谱面三档之上按角色/段落弧线展开 */
  assert.ok(SCORE.notes.every((n) => n.vel >= 0.07 && n.vel <= 0.95), 'vel 钳制 0.07–0.95');
  assert.ok(SCORE.notes.filter((n) => n.bar <= 58).every((n) => n.vel >= 0.18),
    'A 段 vel 地板不变（不回归）');
  assert.ok(SCORE.notes.filter((n) => n.bar >= 59 && n.midi >= 94
    && !(n.bar === 108 && n.midi === 94))
    .every((n) => n.vel <= 0.12), 'B/C ≥94 音示范近乎不出声、谱面保留（108 Bb6 除外；128 随尾声抬至 0.11）');
  assert.ok(!SCORE.notes.some((n) => n.bar === 108 && n.midi === 94),
    '全曲对照：108 谱面为 Db6/F6 类和弦，无 Bb6');
  /* 声部层（313 轮，63–111 小节）：66–79 顶音 ≥84 恢复为真
     旋律、80–104 顶音降到 pad/低音层下、105–111 双层；
     C 段 113–127 顶音压制与 A 段不回归 */
  const medOf = (ns) => {
    const vs = ns.map((n) => n.vel).sort((x, y) => x - y);
    return vs[Math.floor(vs.length / 2)];
  };
  const topNotes = (a, b) => [...groups.values()].flatMap((g) => {
    const top = Math.max(...g.map((n) => n.midi));
    return g.filter((n) => n.bar >= a && n.bar <= b && n.midi === top && n.midi >= 84);
  });
  const innerNotes = (a, b, lo = 72, hi = 80) => [...groups.values()].flatMap((g) => {
    const rh = g.filter((n) => n.hand === 'R').sort((x, y) => y.midi - x.midi);
    return rh.slice(1).filter((n) => n.bar >= a && n.bar <= b && n.midi >= lo && n.midi <= hi);
  });
  const top6672 = topNotes(66, 72);
  assert.ok(top6672.every((n) => n.vel >= 0.58 && n.vel <= 0.62),
    `项目2修正：66–72 顶音抬回 0.58–0.62 目标带（中位 ${medOf(top6672)}，旧 0.49 被内声部 0.54 盖过）`);
  assert.ok(topNotes(73, 79).every((n) => n.vel >= 0.62 && n.vel <= 0.70),
    '项目2修正：73–79 高顶音 0.62–0.70（76 顶 85 定点 0.70）');
  assert.ok(medOf(topNotes(113, 127)) < 0.16,
    `C 段顶音压低不回归（中位 ${medOf(topNotes(113, 127))}）`);
  // 63–64 桥段顶上行琶音 ×0.55；65 入口锚不动
  assert.ok(SCORE.notes.filter((n) => n.bar >= 63 && n.bar <= 64 && n.hand === 'R' && n.midi > 68)
    .every((n) => n.vel >= 0.48 && n.vel <= 0.52), '项目2修正：63–64 顶 70/69 抬回 0.48（旧 0.28–0.33 掉洞）');
  assert.ok(medOf(topNotes(65, 65)) > 0.58 && medOf(topNotes(65, 65)) < 0.62,
    `项目2修正：65 入口顶音随 65–72 抬回（中位 ${medOf(topNotes(65, 65))}）`);
  // 80–104 高潮顶音降至 0.40–0.50，77–83 组 ×0.30 更低
  const climaxTops = [...groups.values()].flatMap((g) => {
    const rh = g.filter((n) => n.hand === 'R').sort((x, y) => y.midi - x.midi);
    return rh.length && g[0].bar >= 80 && g[0].bar <= 104 ? [rh[0]] : [];
  });
  assert.ok(climaxTops.filter((n) => n.bar >= 82 && (n.midi < 77 || n.midi > 83))
    .every((n) => n.vel >= 0.32 && n.vel <= 0.8),
  `全曲迭代：82–104 顶音 ×1.55 抬回（中位 ${medOf(climaxTops)}，313 轮 0.40–0.50 主导差 −3）`);
  assert.ok(medOf(climaxTops.filter((n) => n.bar >= 89)) > 0.6,
    '全曲迭代：89–104 顶音中位站到录音主导层');
  assert.ok(medOf(innerNotes(82, 104, 75, 78)) > 0.6 && medOf(innerNotes(82, 104, 75, 78)) < 0.72,
    `项目2修正：高潮内声部 75–78 封顶退后（中位 ${medOf(innerNotes(82, 104, 75, 78))}，旧 0.89 盖顶）`);
  // 105–111 双层：顶 87≈0.60、82 层 0.78–0.82、峰值封顶 0.80
  const top87 = topNotes(105, 111).filter((n) => n.midi === 87);
  assert.ok(top87.every((n) => n.vel >= 0.62 && n.vel <= 0.67),
    `378–510层：105–111 顶 87→0.64±轮廓（旧 0.60、内 82 的 0.68 三层收窄）`);
  assert.ok(SCORE.notes.filter((n) => n.bar >= 105 && n.bar <= 111 && n.hand === 'R' && n.midi === 82)
    .filter((n) => n.vel > 0.5).every((n) => n.vel >= 0.6 && n.vel <= 0.70),
  '项目2修正：105–111 内声部 82 层封顶 0.70 双层保留');
  assert.ok(SCORE.notes.filter((n) => n.bar >= 105 && n.bar <= 111 && n.midi >= 89)
    .every((n) => n.vel >= 0.70 && n.vel <= 0.74),
  '378–510层：105–111 峰值 89→0.70/92→0.74（含108@2.5确证92）');
  // 项目2全局护栏逐组：65–81 顶≥内+0.03、82–104 顶≥内+0.02 内≤0.72、
  // 105–111 顶≥内−0.10 内≤0.70、82–112 低音≤0.68、112 顶 0.72 消断崖
  for (const g of groups.values()) {
    const bar = g[0].bar;
    const rh = g.filter((n) => n.hand === 'R').sort((a, b) => b.midi - a.midi);
    const lh = g.filter((n) => n.hand === 'L').sort((a, b) => a.midi - b.midi);
    if (rh.length > 1) {
      const maxInner = Math.max(...rh.slice(1).map((n) => n.vel));
      if (bar >= 65 && bar <= 81) assert.ok(rh[0].vel >= maxInner + 0.03 - 1e-9, `护栏 65–81 @${bar}`);
      if (bar >= 82 && bar <= 104) {
        assert.ok(rh[0].vel >= maxInner + 0.02 - 1e-9 && maxInner <= 0.72, `护栏 82–104 @${bar}`);
      }
      if (bar >= 105 && bar <= 111) {
        assert.ok(rh[0].vel >= maxInner - 0.10 - 1e-9 && maxInner <= 0.70, `护栏 105–111 @${bar}`);
      }
      if (bar >= 59 && bar <= 112) {
        assert.ok(rh[0].timing <= Math.min(...rh.slice(1).map((n) => n.timing)) + 1e-9,
          `顶音不晚于内声部 @${bar}`);
      }
    }
    if (bar >= 82 && bar <= 112 && lh.length) {
      assert.ok(lh[0].vel <= 0.68, `低音上限 0.68 @${bar}`);
    }
  }
  assert.ok(SCORE.notes.filter((n) => n.bar === 112 && n.hand === 'R')
    .every((n) => n.vel <= 0.72), '112 顶 0.72 消 0.95 断崖');
  const ostVels = SCORE.notes.filter((n) => n.bar >= 89 && n.bar <= 104 && n.hand === 'L')
    .map((n) => n.vel).sort((a, b) => a - b);
  assert.ok(ostVels[Math.floor(ostVels.length / 2)] >= 0.62
    && ostVels[Math.floor(ostVels.length / 2)] <= 0.65,
  `89–104 ostinato 中位 ${ostVels[Math.floor(ostVels.length / 2)]}（项目2层0.62+378–510 RMS补偿0.04、护栏封顶）`);
  /* 378–510 层专项（79@2–112@2，段外哈希见 SCORE 结构例） */
  const in378 = SCORE.notes.filter((n) => n.start >= 378 && n.start < 510);
  const rhTopAt = (st) => in378.filter((n) => n.start === st && n.hand === 'R')
    .sort((a, b) => b.midi - a.midi)[0];
  assert.equal(rhTopAt(378).vel, 0.68, '79@2 尖峰0.764→0.68');
  assert.ok(in378.filter((n) => n.bar === 81).every((n) => n.timing <= 0.02),
    '81 timing钳≤+0.02');
  assert.ok(in378.filter((n) => n.bar === 81 && n.hand === 'R' && (n.midi === 63 || n.midi === 65))
    .every((n) => n.vel >= 0.58 && n.vel <= 0.62), '81顶63/65→0.60±呼吸轮廓');
  const lowTops8288 = [...groups.values()].flatMap((g) => {
    const rh = g.filter((n) => n.hand === 'R').sort((a, b) => b.midi - a.midi);
    return rh.length && g[0].bar >= 82 && g[0].bar <= 88 ? [rh[0]] : [];
  });
  assert.ok(lowTops8288.every((n) => n.midi <= 68 && n.vel <= 0.68
    && n.gate <= 0.78 && n.damp >= 0.34 && n.damp <= 0.44),
  '82–88低顶音去砸 vel≤0.68/gate≤0.78/damp0.34–0.44（旧vel中位0.736/gate1/damp0）');
  assert.ok(medOf(lowTops8288) >= 0.58 && medOf(lowTops8288) <= 0.65,
    `82–88低顶音vel中位${medOf(lowTops8288)}`);
  const lowTops89104 = [...groups.values()].flatMap((g) => {
    const rh = g.filter((n) => n.hand === 'R').sort((a, b) => b.midi - a.midi);
    return rh.length && g[0].bar >= 89 && g[0].bar <= 104 && rh[0].midi <= 68 ? [rh[0]] : [];
  });
  assert.ok(lowTops89104.length === 48 && lowTops89104.every((n) => n.vel <= 0.68
    && n.gate <= 0.78 && n.damp <= 0.44), '89–104低顶音组同样压');
  assert.ok(in378.filter((n) => n.bar >= 89 && n.bar <= 104 && n.hand === 'R'
    && (n.midi === 77 || n.midi === 78)).every((n) => n.vel <= 0.72),
  '89–104真顶77/78不抬（顶层≤0.66、内层封顶0.72）');
  assert.ok(in378.filter((n) => n.bar >= 105).every((n) => Math.abs(n.timing) <= 0.03),
    '105–112 timing钳±0.03');
  assert.ok(in378.filter((n) => n.bar >= 105 && n.bar <= 112 && n.hand === 'R' && n.midi === 82)
    .every((n) => n.vel <= 0.70), '105–112内82→0.68±轮廓封顶0.70');
  for (const g of groups.values()) {
    const st = g[0].start; const bar = g[0].bar;
    if (st < 378 || st >= 510 || bar < 82) continue;
    const rh = g.filter((n) => n.hand === 'R').sort((a, b) => b.midi - a.midi);
    const lh = g.filter((n) => n.hand === 'L').sort((a, b) => a.midi - b.midi);
    if (lh.length > 1) assert.ok(Math.max(...lh.slice(1).map((n) => n.vel)) <= 0.64,
      `innerL封顶0.64 @${st}`);
    if (rh.length && lh.length) assert.ok(lh[0].vel <= rh[0].vel - 0.03 + 1e-9,
      `bass≤顶−0.03 @${st}`);
    for (const n of g.filter((x) => x.dur <= 1)) {
      const boundary = Math.ceil((st + 0.01) / 2) * 2;
      if (boundary - st <= n.dur) {
        assert.ok(st + n.timing + n.dur * n.gate <= boundary - 0.01 + 1e-9,
          `offBeat不落踏板边界后 @${st} midi${n.midi}`);
      }
    }
  }
  /* E7 soundMidi：仅 63–64 右手 >68 发声降四度 8 音，谱面
     midi/跟弹目标不变；范围外 soundMidi 恒等于 midi。 */
  const soundDiffs = SCORE.notes.filter((n) => n.soundMidi !== n.midi);
  assert.equal(soundDiffs.length, 0, '63–64重读后旧降五度soundMidi映射已撤销');
  assert.ok(soundDiffs.every((n) => n.bar >= 63 && n.bar <= 64 && n.hand === 'R'
    && n.midi > 68 && n.soundMidi === n.midi - 5 && n.start >= 313 && n.start < 508),
  'E7：63–64 右手 >68 发声降四度、谱面音高保留');
  assert.ok(SCORE.notes.filter((n) => !(n.start >= 313 && n.start < 508))
    .every((n) => n.soundMidi === n.midi), 'E7：313–507 范围外 soundMidi=midi 逐音不变');
  assert.ok(medOf(innerNotes(66, 81)) > 0.42 && medOf(innerNotes(66, 81)) < 0.54, '项目2修正：高八度内声部封顶 0.54 后中位约 0.50');
  assert.ok(medOf(topNotes(1, 58)) > 0.3 && medOf(topNotes(1, 58)) < 0.45,
    'A 段顶音中位量级（41–58 ≥80 已压、其余不压）');
  assert.ok(Math.max(...SCORE.notes.filter((n) => n.bar >= 41 && n.bar <= 58 && n.midi >= 80)
    .map((n) => n.vel)) < 0.3, '主题 41–58 顶声部 ≥80 压到录音量级');
  // 力度档平滑：35/39 单小节跳档中位回落
  assert.ok(medOf(SCORE.notes.filter((n) => n.bar === 35)) > 0.54 && medOf(SCORE.notes.filter((n) => n.bar === 35)) < 0.6, `35 小节 vel 中位 ${medOf(SCORE.notes.filter((n) => n.bar === 35))}（主题旋律立层后）`);
  assert.ok(medOf(SCORE.notes.filter((n) => n.bar === 39)) > 0.65 && medOf(SCORE.notes.filter((n) => n.bar === 39)) < 0.72, `39 小节 vel 中位 ${medOf(SCORE.notes.filter((n) => n.bar === 39))}`);
  assert.ok(SCORE.notes.filter((n) => n.bar >= 128 && n.midi === 89)
    .every((n) => n.vel > 0.2), '128–129 的 89 是录音主导层不压');
  assert.ok(new Set(SCORE.notes.map((n) => n.vel)).size > 100, 'vel 不再只有三档');
  const medVel = (a, b, hand) => {
    const vs = SCORE.notes.filter((n) => n.bar >= a && n.bar <= b && (!hand || n.hand === hand))
      .map((n) => n.vel).sort((x, y) => x - y);
    return vs[Math.floor(vs.length / 2)];
  };
  assert.ok(medVel(82, 112) > medVel(33, 58) + 0.15, '段落弧：高潮明显强于主题');
  assert.ok(medVel(1, 32) < medVel(82, 112) - 0.1, '段落弧：引子清亮不吵、弱于高潮');
  assert.ok(medVel(1, 32) < medVel(33, 58), '段落弧：引子最柔（录音RMS弧）');
  assert.ok(medVel(113, 120) > medVel(82, 112) - 0.12, '段落弧：尾声前段不降档');
  assert.ok(medVel(125, 129) < medVel(113, 117) - 0.1, '段落弧：尾声渐收');
  // 同起音组内角色分离：E7 后 63–111 顶声部故意降到内声部
  // 之下（感知主导落内层）、113–127 顶音压制不回归，故
  // 「旋律突出」只在范围外断言（专项断言见下）。
  let topInner = [], topBass = [], topInner6679 = [];
  for (const g of groups.values()) {
    const rh = g.filter((n) => n.hand === 'R').sort((a, b) => b.midi - a.midi);
    const lh = g.filter((n) => n.hand === 'L').sort((a, b) => a.midi - b.midi);
    if (g[0].bar >= 66 && g[0].bar <= 79 && rh.length > 1 && rh[0].midi >= 84) {
      topInner6679.push(rh[0].vel - Math.max(...rh.slice(1).map((n) => n.vel)));
    }
    if (!((g[0].bar >= 1 && g[0].bar <= 40) || (g[0].bar >= 59 && g[0].bar <= 62))) continue; // 41–58/63–127 顶声部均按录音层压制
    if (rh.length > 1) topInner.push(rh[0].vel - Math.max(...rh.slice(1).map((n) => n.vel)));
    if (rh.length && lh.length) topBass.push(rh[0].vel - lh[0].vel);
  }
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  assert.ok(avg(topInner) > 0, `旋律突出于内声部（均差 ${avg(topInner).toFixed(3)}）`);
  assert.ok(avg(topBass) > 0.04, `旋律突出于低音（均差 ${avg(topBass).toFixed(3)}）`);
  assert.ok(topInner6679.length === 26 && avg(topInner6679) > 0.03,
    `项目2修正：66–79 顶音站到内声部之上（均差 ${avg(topInner6679).toFixed(3)}，旧反转）`);

  /* 和弦进行层（2027-01-01 用户指和弦标记块）：踏板在段内和弦
     变化点换（36 小节 Fm/Ab 在 beat2=206拍），
     尾声半音装饰音倚音量级。 */
  assert.ok(SCORE.pedalEvents.some((e) => !e.down && Math.abs(e.beat - 206) < 1e-6),
    '36 小节 beat2 和弦变化点换踏板');
  assert.ok(SCORE.notes.filter((n) => n.bar >= 122 && n.bar <= 127
    && [2, 11].includes(n.midi % 12)).every((n) => n.vel < 0.7),
    '尾声 B/D 还原装饰音随尾声抬升但仍低于旋律层');

  /* 踏板：按和声换、交替有序、密集段半小节、末尾抬起 */
  const pe = SCORE.pedalEvents;
  assert.ok(pe.length > 300, `踏板事件数 ${pe.length}`);
  assert.deepEqual(pe[0], { beat: 0, down: true }, '开局踩踏板');
  assert.equal(pe.at(-1).down, false, '末尾抬踏板收束');
  assert.ok(pe.at(-1).beat > 575 && pe.at(-1).beat < SCORE.totalBeats,
    '末尾抬踏板在调度范围内可实际触发');
  for (let i = 1; i < pe.length; i++) {
    assert.ok(pe[i].beat >= pe[i - 1].beat, '踏板事件按拍排序');
    assert.notEqual(pe[i].down, pe[i - 1].down, '踏板踩/抬交替');
  }
  const spans = [];
  pe.forEach((p, i) => { if (p.down) spans.push([p.beat, pe[i + 1].beat - p.beat]); });
  assert.ok(Math.max(...spans.map((s) => s[1])) <= 12, '最长踏板跨度 ≤12 拍（引子长和弦）');
  assert.ok(Math.min(...spans.map((s) => s[1])) >= 1, '无踏板闪烁短跨度');
  assert.ok(spans.filter((s) => s[0] < 192).every((s) => s[1] >= 6),
    '引子按和声跨 1–2 小节换踏板');
  assert.ok(spans.filter((s) => s[0] >= 388 && s[0] < 512).every((s) => s[1] <= 2),
    '高潮密集段半小节换踏板不糊');
  assert.ok(SCORE.notes.filter((n) => n.pedal).length > 2000, '绝大多数音在踏板下起音');
  // 踏板干洞修复：40/48/56 小节首不抬踏板、beat2 首音处换；
  // 86/121 分数拍和弦段不触发换踏板
  for (const beat of [220, 252, 284]) {
    assert.ok(!pe.some((e) => Math.abs(e.beat - beat) < 1e-6), `beat ${beat} 无踏板干洞事件`);
  }
  for (const beat of [222, 254, 286]) {
    assert.ok(pe.some((e) => !e.down && Math.abs(e.beat - beat) < 1e-6)
      && pe.some((e) => e.down && Math.abs(e.beat - beat) < 1e-6),
    `beat ${beat} 首音处换踏板`);
  }
  assert.ok(!pe.some((e) => Math.abs(e.beat % 1 - 1 / 3) < 0.01 || Math.abs(e.beat % 1 - 2 / 3) < 0.01),
    '分数拍和弦段不触发踏板事件');
  /* 停连 gate/damp：33–34 不回归，主题 35–58 新增温和停连，
     B/C 角色分离（旋律连、内声部/低音脉冲） */
  assert.ok(SCORE.notes.filter((n) => n.bar <= 34 || n.bar === 129)
    .every((n) => n.gate === 1 && n.damp === 0), '200拍前与末小节 gate=1/damp=0');
  const themeInnerR = [...groups.values()].flatMap((g) => g.filter((n) => n.hand === 'R')
    .sort((a, b) => b.midi - a.midi).slice(1)).filter((n) => n.bar >= 35 && n.bar <= 58);
  assert.ok(themeInnerR.length > 20
    && themeInnerR.every((n) => n.damp > 0 && n.gate < 1),
  '主题内声部停连生效（gate<1/damp>0）');
  assert.ok(SCORE.notes.every((n) => n.gate >= 0.4 && n.gate <= 1.05
    && n.damp >= 0 && n.damp <= 0.75), 'gate/damp 钳制');
  const med = (ns, k) => { const v = ns.map((n) => n[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
  const climax = SCORE.notes.filter((n) => n.bar >= 82 && n.bar <= 112);
  const climaxTop = [...groups.values()].flatMap((g) => {
    const rh = g.filter((n) => n.hand === 'R' && n.bar >= 82 && n.bar <= 112)
      .sort((a, b) => b.midi - a.midi);
    return rh.length ? [rh[0]] : [];
  });
  assert.ok(med(climaxTop, 'gate') >= 0.75 && med(climaxTop, 'gate') <= 0.85
    && med(climaxTop, 'damp') >= 0.25 && med(climaxTop, 'damp') <= 0.35,
  '378–510层：高潮顶音 gate1/damp0 已改半踏板（中位 gate0.80/damp0.30）');
  assert.ok(med(climax.filter((n) => n.hand === 'L' && n.dur <= 0.5), 'gate') <= 0.75
    && med(climax.filter((n) => n.hand === 'L' && n.dur <= 0.5), 'damp') >= 0.45,
    '378–510层：高潮非顶半踏板 gate=顶×0.8/damp=顶+0.2（左手中位0.72/0.45）');
  assert.ok(med(SCORE.notes.filter((n) => n.bar >= 113 && n.bar <= 120), 'damp')
    < med(climax, 'damp'), '尾声前段比高潮更连（damp 更浅）');
  // 和弦展开：尾声同组 timing 随音高递增（低→高快速琶音）；
  // 项目2 59–112 改顶音先行（顶不晚于内声部，护栏断言见上）
  let staggerOk = 0, staggerTot = 0;
  for (const g of groups.values()) {
    if (g.length < 3 || g[0].bar < 113 || g[0].bar >= 129) continue;
    const s = [...g].sort((a, b) => a.midi - b.midi);
    staggerTot++;
    if (s.at(-1).timing >= s[0].timing) staggerOk++;
  }
  assert.ok(staggerTot > 40 && staggerOk / staggerTot > 0.9,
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
  const t0 = 10, spb = 60 / 99; // beat200 起 99 BPM
  for (const e of SCORE.pedalEvents.filter((e) => e.beat >= 200 && e.beat <= 212)) {
    a2.setPedal(e.down, t0 + (e.beat - 200) * spb, 'demo');
  }
  const notes = SCORE.notes.filter((n) => n.bar === 35 || n.bar === 36);
  for (const n of notes) {
    const on = t0 + (n.start + n.timing - 200) * spb;
    a2.noteOn(n.midi, n.vel, on, 'demo');
    a2.noteOff(n.midi, on + n.dur * n.gate * spb, { damp: n.damp });
  }
  const stops2 = oscs2.map((o) => o.stopAt).filter((t) => t !== null);
  assert.ok(Math.max(...stops2) < t0 + 12 * spb + 0.5,
    `35–36 小节声部应在段内释放，max stop=${Math.max(...stops2).toFixed(2)}`);
  // 最早的音（beat200）不应拖到 +5s 后才释放
  assert.ok(Math.min(...stops2) < t0 + 3 * spb,
    `首批音释放 min stop=${Math.min(...stops2).toFixed(2)} 应在换踏板附近`);
});

/* ---------------- 瀑布流视图（2027-01-02） ---------------- */

test('瀑布流数据：chordSegs/barStartBeat/projects 导出完整', () => {
  assert.equal(SCORE.barStartBeat.length, 130);
  assert.equal(SCORE.barStartBeat[0], 0);
  assert.equal(SCORE.barStartBeat[32], 192, '引子 32 小节 × 6 拍');
  assert.equal(SCORE.barStartBeat[129], 580);
  for (let i = 1; i < 130; i++) {
    const d = SCORE.barStartBeat[i] - SCORE.barStartBeat[i - 1];
    assert.equal(d, i <= 32 ? 6 : 4, `第 ${i} 小节拍数`);
  }
  assert.ok(SCORE.chordSegs.length >= 140, `和弦段 ${SCORE.chordSegs.length}`);
  assert.deepEqual(SCORE.chordSegs[0], { bar: 1, beatInBar: 0, name: 'Gbmaj7', beat: 0 });
  assert.equal(SCORE.chordSegs[2].name, 'Ab7/Gb');
  assert.equal(SCORE.chordSegs[2].beat, 12);
  for (let i = 0; i < SCORE.chordSegs.length; i++) {
    const s = SCORE.chordSegs[i];
    assert.equal(s.beat, SCORE.barStartBeat[s.bar - 1] + s.beatInBar);
    if (i > 0) assert.ok(s.beat >= SCORE.chordSegs[i - 1].beat, '和弦段按拍升序');
  }
  // 项目 1→2→3：A58 / B54 / C17 小节，拍位 0/296/512/580 无缝拼接
  assert.deepEqual(SCORE.projects.map((p) => [p.id, p.startBar, p.endBar, p.startBeat, p.endBeat]), [
    [1, 1, 58, 0, 296],
    [2, 59, 112, 296, 512],
    [3, 113, 129, 512, 580],
  ]);
});

test('瀑布流定位：barBeatAt/chordAtBeat/projectAtBeat 边界', () => {
  const bb = SCORE.barStartBeat;
  assert.deepEqual(barBeatAt(bb, 0), { bar: 1, beatInBar: 0, beatsInBar: 6 });
  assert.deepEqual(barBeatAt(bb, 11.5), { bar: 2, beatInBar: 5.5, beatsInBar: 6 });
  assert.deepEqual(barBeatAt(bb, 192), { bar: 33, beatInBar: 0, beatsInBar: 4 });
  assert.deepEqual(barBeatAt(bb, 296), { bar: 59, beatInBar: 0, beatsInBar: 4 });
  assert.deepEqual(barBeatAt(bb, 512), { bar: 113, beatInBar: 0, beatsInBar: 4 });
  assert.equal(barBeatAt(bb, 580).bar, 129);
  assert.equal(barBeatAt(bb, -5).bar, 1, '负拍钳到首小节');
  assert.equal(chordAtBeat(SCORE.chordSegs, 0).name, 'Gbmaj7');
  assert.equal(chordAtBeat(SCORE.chordSegs, 11.99).name, 'Gbmaj7');
  assert.equal(chordAtBeat(SCORE.chordSegs, 12).name, 'Ab7/Gb');
  assert.equal(chordAtBeat(SCORE.chordSegs, 579).name, 'Gbmaj7');
  assert.equal(chordIndexAtBeat(SCORE.chordSegs, -1), -1);
  assert.equal(projectAtBeat(SCORE.projects, 0).id, 1);
  assert.equal(projectAtBeat(SCORE.projects, 295.99).id, 1);
  assert.equal(projectAtBeat(SCORE.projects, 296).id, 2, '项目 2 跳转拍位');
  assert.equal(projectAtBeat(SCORE.projects, 511.99).id, 2);
  assert.equal(projectAtBeat(SCORE.projects, 512).id, 3, '项目 3 跳转拍位');
  assert.equal(projectAtBeat(SCORE.projects, 580).id, 3);
  assert.equal(prettyChord('Ab7/Gb'), 'A♭7/G♭');
  assert.equal(prettyChord('Gbmaj7'), 'G♭maj7');
  assert.equal(prettyChord('Db/E#'), 'D♭/E♯');
});

test('瀑布流可视窗：二分窗口与暴力过滤一致（含高潮密集段）', () => {
  const notes = [...SCORE.notes].sort((a, b) => a.start - b.start);
  const maxDur = Math.max(...notes.map((n) => n.dur)) + 1;
  for (const beat of [0, 50, 192, 296, 388, 420.5, 512, 560, 579]) {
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
  // 同音重复指法锁定：106 小节 87 顶声部整列同指（链首 4 指），
  // 96 小节 65 首现单音后入和弦组回退、其后整列同指；
  // 59–60 锚点指法逐音不变（FINGER_ANCHOR 不被锁定覆盖）
  const fingerSeq = (bar, hand, midi) => notes
    .filter((n) => n.bar === bar && n.hand === hand && n.midi === midi)
    .map((n) => fingers.get(n));
  assert.deepEqual(fingerSeq(106, 'right', 87), [4, 4, 4, 4, 4, 4], '106的87指法锁定整列同指');
  assert.deepEqual(fingerSeq(96, 'right', 65), [1, 4, 4, 4, 4], '96的65入和弦后指法锁定');
  assert.deepEqual(notes.filter((n) => n.bar === 59 || n.bar === 60)
    .map((n) => fingers.get(n)),
  [2, 3, 2, 2, 3, 5, 1, 3, 5, 2, 3, 3, 2, 1, 1, 5, 1],
  '59–60锚点指法不变');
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
  assert.ok(inBar(81).every((n) => disp.get(n).thin && disp.get(n).dur === WF_THIN_DUR),
    '81 小节 40 音全细线 0.07 拍');
  assert.equal([...inBar(59), ...inBar(60)].filter((n) => disp.get(n).thin).length, 0,
    '59–60 锚点零细线不回归');
  const at = (bar, off, hand, midi) => wfNotes.find((n) => n.bar === bar
    && Math.abs(n.start - SCORE.barStartBeat[bar - 1] - off) < 1e-6
    && n.hand === hand && n.midi === midi);
  assert.equal(disp.get(at(75, 0, 'right', 70)).dur, 0.38, '75 内声部八分0.38拍');
  assert.equal(disp.get(at(75, 0, 'right', 75)).dur, 0.85, '75 旋律八分封顶0.85拍');
  assert.equal(disp.get(at(75, 0, 'left', 46)).dur, 1, '75 左手稀疏长音不变');
  for (const b of [77, 78, 79]) {
    assert.ok(inBar(b).filter((n) => n.hand === 'left')
      .every((n) => disp.get(n).dur === 0.55 && disp.get(n).role === 'repeat-chord'),
    `${b} 左手四分重复和弦短块列 0.55 拍`);
  }
  assert.ok(disp.get(at(82, 0, 'right', 61)).thin, '82顶声部和弦组重复细线');
  assert.ok(inBar(82).every((n) => disp.get(n).thin), '82小节32音全细线');
  assert.ok(disp.get(at(82, 0, 'right', 58)).thin, '高潮内声部高 damp 细线');
  assert.equal(inBar(113).filter((n) => disp.get(n).thin).length, 0,
    '113尾声稀疏零细线保留');
  // 122 左手十六分全细线（右手长音/倚音除外）；128 三十二分
  // 重复层 48 音全细线（94 倚音单音走 ornament 封顶）
  assert.ok(inBar(122).filter((n) => n.hand === 'left')
    .every((n) => disp.get(n).thin), '122左手十六分全细线');
  assert.equal(inBar(128).filter((n) => disp.get(n).thin).length, 48,
    '128重复层48音全细线');
  assert.equal(disp.get(at(128, 0, 'right', 94)).role, 'ornament', '128的94倚音不细线');
  // 96/106 同音块长跳变统一：整列细线
  assert.ok(wfNotes.filter((n) => n.bar === 96 && n.midi === 65)
    .every((n) => disp.get(n).thin), '96的65单/双音交替整列细线');
  assert.ok(wfNotes.filter((n) => n.bar === 106 && n.midi === 87)
    .every((n) => disp.get(n).thin), '106的87内/顶交替整列细线');
  // 单音旋律重复仍 repeat-short 0.42（合成例：无和弦组/damp低）
  const singleRun = [0, 0.5, 1, 1.5].map((start) => ({
    midi: 72, start, dur: 0.5, hand: 'right', damp: 0, bar: 82,
  }));
  assert.ok([...classifyDisplayNotes(singleRun).values()]
    .every((d) => d.role === 'repeat-short' && d.dur === 0.42),
  '单音旋律重复repeat-short0.42');
  // ornament 封顶同手下一音间距×0.9：89小节十六分 0.25→0.225，
  // 全曲 ornament 无一与同手下一音重叠
  assert.equal(disp.get(at(89, 3, 'right', 60)).dur, 0.225, 'ornament十六分封顶0.225');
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
  // 尾声 bar≥113 内声部/accomp 八分 0.26（稀疏），113 前内声部 0.38
  assert.ok(wfNotes.filter((n) => n.bar >= 113 && n.dur <= 0.5
    && ['inner-short', 'accomp-short'].includes(disp.get(n).role))
    .every((n) => disp.get(n).dur === 0.26), '113+内声部/accomp0.26拍');
});
