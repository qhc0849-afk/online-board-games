// piano-score.js —— 网页钢琴：乐谱数据 + 键盘布局/映射预设 + 跟弹判定（纯逻辑，无 DOM 依赖）
//
// 曲目：《Merry Christmas, Mr. Lawrence》坂本龙一（1983）
// 调性依据（乐理核实）：原曲为 B♭ 小调（调号五降号），主旋律建立在
// B♭ 小调五声音阶（B♭ D♭ E♭ F A♭）上，标志性动机 E♭–F–E♭–B♭–E♭；
// 左手为德彪西式分解和弦，核心和声循环 G♭maj7 → A♭7 → B♭m7（→ Fm7 / D♭maj7），
// 中段经 A♭m7–G♭maj7–F7sus–F7 回到主题。本文件按上述乐理原创编码，
// 2026-12-31 按用户上传参考录音的实测分析校准（只用测量数字，未嵌入录音/
// 采样/逐音转录）：84 小节、引子 16 小节高八度（F6/E♭6/D♭6/A♭6+B♭5）
// 约 69BPM、主题乐句停顿至约 2–3s、音区两极化（高引子+低高潮 ostinato）、
// 力度弧引子/主题轻→高潮强（段间约 12dB）、踏板按乐句（2 小节）换、
// 尾声保持高潮电平后收束；示范总时长约 289s（录音 288.7s）。录音 170s 后
// 含 pad/低音层且转录低置信，该段用乐理+原编码兜底（见 fit/REPORT.md）。
//
// 接口契约（UI 按此调用）：
//   NOTE_NAMES, midiToName, nameToMidi, midiToFreq
//   KEY_LAYOUT: [{code,label,row,w,h?,x,cluster}]  x 为建议横向偏移（键宽单位）
//   PRESETS: {standard|chromatic|jianpu: {name:{zh,en},desc:{zh,en},map:{code:midi}}}
//   SCORE: {title,composer,keySignature,tempo,timeSignature,tempoMap,pedalEvents,
//           sections:[{id,name:{zh,en},startBar,endBar}],
//           notes:[{midi,start,dur,hand,vel,bar,timing,pedal}], totalBeats, bars}
//     start/dur 单位为拍（4/4，每小节 4 拍），bar 为 1 起小节号；
//     timing 为 rubato 微偏移（拍，UI 调度时 start+timing）；pedalEvents 为
//     [{beat,down}] 踏板事件；tempoMap 为 [{beat,bpm}]，UI 按拍插值/分段取速。
//   createFollowState(notes, handFilter) / followAdvance(state, playedMidis, toleranceMs?)
//   validateMapping(map) -> [{type,code,midi,message,...}]（空数组 = 无问题）

/* ---------------- 音名基础 ---------------- */

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** MIDI -> 'C4' / 'F#4'（升号拼写，中央 C = C4 = 60） */
export function midiToName(midi) {
  const m = Math.round(midi);
  return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}

/** 'C4' / 'F#4' / 'Bb3' / 'Eb5' -> MIDI；非法输入返回 NaN */
export function nameToMidi(name) {
  if (typeof name !== 'string') return NaN;
  const mt = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(name.trim());
  if (!mt) return NaN;
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[mt[1].toUpperCase()];
  const acc = mt[2] === '#' ? 1 : mt[2] === 'b' ? -1 : 0;
  return (parseInt(mt[3], 10) + 1) * 12 + base + acc;
}

/** MIDI -> 频率 Hz（A4=440 平均律） */
export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/* ---------------- 电脑键盘布局 ----------------
 * 完整键盘：功能行 / 数字行(含 Backspace) / Tab 行 / Caps 行 / Shift 行 /
 * 底行(Ctrl Win Alt Space Alt Opt Ctrl) / 导航区 / 方向键 / 小键盘。
 * row: 0 功能行 … 5 底行；w 相对宽度；h 纵向跨行（小键盘 + 与 Enter 为 2）；
 * x 为建议横向偏移（主区 0 起，导航区 15.5 起，小键盘 18.9 起），UI 可直接绝对定位，
 * 也可只按 row+cluster 顺序流式排布。label 为截图式英文键名。 */

const MAIN_X = 0, NAV_X = 15.5, NUM_X = 18.9;
function layoutRow(cluster, row, x0, keys) {
  let x = x0;
  return keys.map(([code, label, w = 1, h]) => {
    const k = { code, label, row, w, x: Math.round(x * 100) / 100, cluster };
    if (h) k.h = h;
    x += w;
    return k;
  });
}

export const KEY_LAYOUT = [
  // row 0 功能行
  ...layoutRow('main', 0, MAIN_X, [
    ['Escape', 'Esc'], ['F1', 'F1'], ['F2', 'F2'], ['F3', 'F3'], ['F4', 'F4'],
    ['F5', 'F5'], ['F6', 'F6'], ['F7', 'F7'], ['F8', 'F8'], ['F9', 'F9'],
    ['F10', 'F10'], ['F11', 'F11'], ['F12', 'F12'],
  ]),
  ...layoutRow('nav', 0, NAV_X, [
    ['PrintScreen', 'Print'], ['ScrollLock', 'Scroll'], ['Pause', 'Pause'],
  ]),
  // row 1 数字行
  ...layoutRow('main', 1, MAIN_X, [
    ['Backquote', '`'], ['Digit1', '1'], ['Digit2', '2'], ['Digit3', '3'], ['Digit4', '4'],
    ['Digit5', '5'], ['Digit6', '6'], ['Digit7', '7'], ['Digit8', '8'], ['Digit9', '9'],
    ['Digit0', '0'], ['Minus', '-'], ['Equal', '='], ['Backspace', 'Backspace', 2],
  ]),
  ...layoutRow('nav', 1, NAV_X, [
    ['Insert', 'Insert'], ['Home', 'Home'], ['PageUp', 'PgUp'],
  ]),
  ...layoutRow('numpad', 1, NUM_X, [
    ['NumLock', 'Num'], ['NumpadDivide', '/'], ['NumpadMultiply', '*'], ['NumpadSubtract', '-'],
  ]),
  // row 2 Tab 行
  ...layoutRow('main', 2, MAIN_X, [
    ['Tab', 'Tab', 1.5],
    ['KeyQ', 'Q'], ['KeyW', 'W'], ['KeyE', 'E'], ['KeyR', 'R'], ['KeyT', 'T'],
    ['KeyY', 'Y'], ['KeyU', 'U'], ['KeyI', 'I'], ['KeyO', 'O'], ['KeyP', 'P'],
    ['BracketLeft', '['], ['BracketRight', ']'], ['Backslash', '\\', 1.5],
  ]),
  ...layoutRow('nav', 2, NAV_X, [
    ['Delete', 'Del'], ['End', 'End'], ['PageDown', 'PgDn'],
  ]),
  ...layoutRow('numpad', 2, NUM_X, [
    ['Numpad7', '7'], ['Numpad8', '8'], ['Numpad9', '9'], ['NumpadAdd', '+', 1, 2],
  ]),
  // row 3 Caps 行
  ...layoutRow('main', 3, MAIN_X, [
    ['CapsLock', 'Caps', 1.75],
    ['KeyA', 'A'], ['KeyS', 'S'], ['KeyD', 'D'], ['KeyF', 'F'], ['KeyG', 'G'],
    ['KeyH', 'H'], ['KeyJ', 'J'], ['KeyK', 'K'], ['KeyL', 'L'],
    ['Semicolon', ';'], ['Quote', "'", 1], ['Enter', 'Enter', 2.25],
  ]),
  ...layoutRow('numpad', 3, NUM_X, [
    ['Numpad4', '4'], ['Numpad5', '5'], ['Numpad6', '6'],
  ]),
  // row 4 Shift 行（方向键上键在导航区中列）
  ...layoutRow('main', 4, MAIN_X, [
    ['ShiftLeft', 'Shift', 2.25],
    ['KeyZ', 'Z'], ['KeyX', 'X'], ['KeyC', 'C'], ['KeyV', 'V'], ['KeyB', 'B'],
    ['KeyN', 'N'], ['KeyM', 'M'], ['Comma', ','], ['Period', '.'], ['Slash', '/'],
    ['ShiftRight', 'Shift', 2.75],
  ]),
  ...layoutRow('nav', 4, NAV_X + 1, [['ArrowUp', '↑']]),
  ...layoutRow('numpad', 4, NUM_X, [
    ['Numpad1', '1'], ['Numpad2', '2'], ['Numpad3', '3'], ['NumpadEnter', 'Enter', 1, 2],
  ]),
  // row 5 底行
  ...layoutRow('main', 5, MAIN_X, [
    ['ControlLeft', 'Ctrl', 1.25], ['MetaLeft', 'Win', 1.25], ['AltLeft', 'Alt', 1.25],
    ['Space', 'Space', 6.25],
    ['AltRight', 'Alt', 1.25], ['MetaRight', 'Opt', 1.25], ['ContextMenu', 'Menu', 1.25],
    ['ControlRight', 'Ctrl', 1.25],
  ]),
  ...layoutRow('nav', 5, NAV_X, [
    ['ArrowLeft', '←'], ['ArrowDown', '↓'], ['ArrowRight', '→'],
  ]),
  ...layoutRow('numpad', 5, NUM_X, [
    ['Numpad0', '0', 2], ['NumpadDecimal', '.'],
  ]),
];

const LAYOUT_CODES = new Set(KEY_LAYOUT.map((k) => k.code));

/* ---------------- 映射预设 ----------------
 * 三套 map 均覆盖 KEY_LAYOUT 全部键，音高落在 MIDI 36–96。
 * 白键序列生成器：从某 MIDI 起按 C 大调白键上行。 */

const WHITE_STEPS = [0, 2, 4, 5, 7, 9, 11]; // C D E F G A B 的半音偏移
function whiteSeq(startMidi, count) {
  // startMidi 须为白键；返回 count 个上行白键 MIDI
  const out = [];
  let m = startMidi;
  while (out.length < count) {
    if (WHITE_STEPS.includes(((m % 12) + 12) % 12)) out.push(m);
    m++;
  }
  return out;
}
function assign(map, codes, midis) {
  codes.forEach((c, i) => { if (midis[i] !== undefined) map[c] = midis[i]; });
  return map;
}
const F_ROW = ['Escape', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'];
const NAV_KEYS = ['PrintScreen', 'ScrollLock', 'Pause', 'Insert', 'Home', 'PageUp', 'Delete', 'End', 'PageDown'];
const NUM_OPS = ['NumLock', 'NumpadDivide', 'NumpadMultiply', 'NumpadSubtract', 'NumpadAdd', 'NumpadEnter', 'NumpadDecimal'];
const BOTTOM_MODS = ['ControlLeft', 'MetaLeft', 'AltLeft', 'AltRight', 'MetaRight', 'ContextMenu', 'ControlRight'];

/* standard —— 标准白键：每行字母从低到高排白键（借鉴参考站截图的映射思路，原创排布）
 *   Z 行 C2 起、A 行 C3 起、Q 行 C4 起、数字行 C5 起（` 为其前 B4）、
 *   Space = C4、方向键 ↑E4 ↓F4 →G4 ←D4、小键盘按数字大小上行白键。
 *   行间有意重叠同音（如 Space 与 Q 同为 C4），方便双手就近够键。 */
function buildStandard() {
  const map = {};
  assign(map, ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'], whiteSeq(36, 10)); // C2…
  assign(map, ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote'], whiteSeq(48, 11)); // C3…
  assign(map, ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP', 'BracketLeft', 'BracketRight', 'Backslash'], whiteSeq(60, 13)); // C4…
  assign(map, ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal', 'Backspace'], whiteSeq(72, 13)); // C5…
  map.Backquote = 71; // B4，数字行前一白键
  assign(map, F_ROW, whiteSeq(72, 13)); // 功能行 C5 起白键（高音辅助）
  assign(map, NAV_KEYS, whiteSeq(72, 9));
  // 小键盘：1–9 按数字上行白键（C4 起），0 为其下 B3，运算符续排高音
  assign(map, ['Numpad1', 'Numpad2', 'Numpad3', 'Numpad4', 'Numpad5', 'Numpad6', 'Numpad7', 'Numpad8', 'Numpad9'], whiteSeq(60, 9));
  map.Numpad0 = 59;
  assign(map, NUM_OPS, whiteSeq(76, 7));
  map.Space = 60; // C4
  map.ArrowUp = 64; map.ArrowDown = 65; map.ArrowRight = 67; map.ArrowLeft = 62; // E4 F4 G4 D4
  assign(map, BOTTOM_MODS, whiteSeq(36, 7)); // 底行修饰键低音白键
  map.ShiftLeft = 36; map.ShiftRight = 48; map.CapsLock = 47; map.Tab = 59; map.Enter = 67;
  return map;
}

/* chromatic —— 完整半音（钢琴式双排）：下排字母为白键、上一排为黑键，连续半音
 *   Z S X D C V G B H N J M , … = C3 C#3 D3 D#3 E3 F3 F#3 …（Z=C3）
 *   Q 2 W 3 E R 5 T 6 Y 7 U I … = C4 C#4 D4 D#4 E4 F4 …（Q=C4，数字行作黑键）
 *   E–F、B–C 之间无黑键的位置（F、K、4、8 等键）给相邻白键作别名，其余键续排半音。 */
function buildChromatic() {
  const map = {};
  // 低八度：Z 行白键 C3 起，A 行黑键
  assign(map, ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'],
    [48, 50, 52, 53, 55, 57, 59, 60, 62, 64]);
  Object.assign(map, {
    KeyA: 47, KeyS: 49, KeyD: 51, KeyF: 52, KeyG: 54, KeyH: 56, KeyJ: 58,
    KeyK: 60, KeyL: 61, Semicolon: 63, Quote: 66,
  });
  // 高八度：Q 行白键 C4 起，数字行黑键
  assign(map, ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP', 'BracketLeft', 'BracketRight', 'Backslash'],
    [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81]);
  Object.assign(map, {
    Backquote: 59, Digit1: 60, Digit2: 61, Digit3: 63, Digit4: 64, Digit5: 66,
    Digit6: 68, Digit7: 70, Digit8: 71, Digit9: 73, Digit0: 75,
    Minus: 78, Equal: 80, Backspace: 82,
  });
  assign(map, F_ROW, F_ROW.map((_, i) => 82 + i)); // 功能行半音续排 82–94
  assign(map, NAV_KEYS, NAV_KEYS.map((_, i) => 72 + i));
  assign(map, ['Numpad1', 'Numpad2', 'Numpad3', 'Numpad4', 'Numpad5', 'Numpad6', 'Numpad7', 'Numpad8', 'Numpad9'],
    [60, 61, 62, 63, 64, 65, 66, 67, 68]);
  map.Numpad0 = 59;
  assign(map, NUM_OPS, [75, 74, 73, 72, 71, 70, 69]);
  map.Space = 60;
  map.ArrowLeft = 60; map.ArrowUp = 61; map.ArrowDown = 62; map.ArrowRight = 63;
  assign(map, BOTTOM_MODS, [36, 37, 38, 39, 40, 41, 42]);
  map.ShiftLeft = 43; map.ShiftRight = 44; map.CapsLock = 45; map.Tab = 46; map.Enter = 72;
  return map;
}

/* jianpu —— 数字简谱：1–7 = 中音 do–si（C4 起白键），8/9/0 接高音 do/re/mi，
 *   Q 行字母为低八度白键（C3 起），A 行再低一八度（C2 起），Z 行 F2 起白键补位，
 *   小键盘数字与简谱同义，Space = do(C4)。 */
function buildJianpu() {
  const map = {};
  assign(map, ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal', 'Backspace'],
    whiteSeq(60, 13)); // 1=do(C4) … 7=si(B4)，8=高音do(C5)…
  map.Backquote = 59; // 低音 si
  assign(map, ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP', 'BracketLeft', 'BracketRight', 'Backslash'],
    whiteSeq(48, 13)); // 低八度白键 C3 起
  assign(map, ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote'],
    whiteSeq(36, 11)); // 再低一八度 C2 起
  assign(map, ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'],
    whiteSeq(41, 10)); // F2 起白键补位
  assign(map, F_ROW, whiteSeq(72, 13));
  assign(map, NAV_KEYS, whiteSeq(72, 9));
  assign(map, ['Numpad1', 'Numpad2', 'Numpad3', 'Numpad4', 'Numpad5', 'Numpad6', 'Numpad7', 'Numpad8', 'Numpad9'],
    whiteSeq(60, 9)); // 小键盘 1–9 与简谱一致
  map.Numpad0 = 76; // 高音 mi，与主键盘 0 一致
  assign(map, NUM_OPS, whiteSeq(77, 7));
  map.Space = 60; // do
  map.ArrowLeft = 62; map.ArrowUp = 64; map.ArrowDown = 65; map.ArrowRight = 67;
  assign(map, BOTTOM_MODS, whiteSeq(36, 7));
  map.ShiftLeft = 36; map.ShiftRight = 48; map.CapsLock = 47; map.Tab = 59; map.Enter = 67;
  return map;
}

export const PRESETS = {
  standard: {
    name: { zh: '标准白键', en: 'Standard (white keys)' },
    desc: {
      zh: '每行字母从低到高排白键：Z 行 C2、A 行 C3、Q 行 C4、数字行 C5 起，空格为 C4。适合顺着白键弹旋律。',
      en: 'White keys low-to-high on each letter row: Z row from C2, A row C3, Q row C4, number row C5; Space is C4.',
    },
    map: buildStandard(),
  },
  chromatic: {
    name: { zh: '完整半音', en: 'Chromatic (piano-style)' },
    desc: {
      zh: '钢琴式双排半音：Z S X D C V… 连续半音（Z=C3），Q 行高一八度（Q=C4），数字行作黑键。黑白键齐全。',
      en: 'Piano-style semitones: Z S X D C V… runs chromatically (Z=C3), Q row an octave up (Q=C4), number row as black keys.',
    },
    map: buildChromatic(),
  },
  jianpu: {
    name: { zh: '数字简谱', en: 'Numbered notation (jianpu)' },
    desc: {
      zh: '1–7 为中音 do–si，8/9/0 接高音；字母行为低八度白键，小键盘数字与简谱同义，空格为 do。',
      en: '1–7 are middle do–si, 8/9/0 continue into the high octave; letter rows are lower-octave white keys, Space is do.',
    },
    map: buildJianpu(),
  },
};

/**
 * 校验一份 code->midi 映射，返回问题列表（空 = 无问题）：
 *   {type:'unknown-code'|'invalid-midi'|'out-of-range'|'duplicate', code, midi, message, codes?}
 * 合法音高范围 MIDI 36–96。duplicate 表示多个键映射到同一音高——
 * 预设中有意设置别名键（如 Space 与 Q 同为 C4），UI 可据此提示但不必视为错误。
 */
export function validateMapping(map) {
  const issues = [];
  if (!map || typeof map !== 'object') {
    return [{ type: 'invalid-midi', code: null, midi: null, message: 'map 不是对象' }];
  }
  const byMidi = new Map();
  for (const [code, midi] of Object.entries(map)) {
    if (!LAYOUT_CODES.has(code)) {
      issues.push({ type: 'unknown-code', code, midi, message: `未知键位 code: ${code}` });
    }
    if (!Number.isInteger(midi)) {
      issues.push({ type: 'invalid-midi', code, midi, message: `${code} 的 MIDI 不是整数: ${midi}` });
      continue;
    }
    if (midi < 36 || midi > 96) {
      issues.push({ type: 'out-of-range', code, midi, message: `${code} 的 MIDI ${midi} 超出 36–96` });
    }
    if (!byMidi.has(midi)) byMidi.set(midi, []);
    byMidi.get(midi).push(code);
  }
  for (const [midi, codes] of byMidi) {
    if (codes.length > 1) {
      issues.push({
        type: 'duplicate', code: codes[0], codes: [...codes], midi,
        message: `${codes.join('/')} 同为 ${midiToName(midi)}(${midi})`,
      });
    }
  }
  return issues;
}

/* ---------------- 乐谱编码 ----------------
 * 84 小节 4/4（录音校准版）。右手主旋律（五声音阶动机），左手分解和弦/
 * 低音 ostinato 伴奏。乐句呼吸：tempoMap 分段速度（含乐句尾慢拍停顿）+
 * 每音 timing 偏移（乐句级，句首略推、长音/句尾拖）；力度弧：引子 R 约
 * 0.3、主题约 0.42、高潮 0.85–0.98（录音 velocity 中位 32–61→27–59→
 * 90–102/127）；踏板近全程融合、按 2 小节乐句换（长停顿处抬起）。 */

// 和弦字典：root 为左手根音 MIDI，iv 为和弦音半音间隔（根/三/五/七）
const CHORDS = {
  Gbmaj7: { root: 42, iv: [0, 4, 7, 11] }, // Gb Bb Db F
  Ab7:    { root: 44, iv: [0, 4, 7, 10] }, // Ab C Eb Gb
  Bbm7:   { root: 46, iv: [0, 3, 7, 10] }, // Bb Db F Ab
  Fm7:    { root: 41, iv: [0, 3, 7, 10] }, // F Ab C Eb
  Dbmaj7: { root: 37, iv: [0, 4, 7, 11] }, // Db F Ab C
  Ebm7:   { root: 39, iv: [0, 3, 7, 10] }, // Eb Gb Bb Db
  Abm7:   { root: 44, iv: [0, 3, 7, 10] }, // Ab Cb(B) Eb Gb
  F7sus:  { root: 41, iv: [0, 5, 7, 10] }, // F Bb C Eb
  F7:     { root: 41, iv: [0, 4, 7, 10] }, // F A C Eb（A 还原音，属功能）
};

// 主题乐句（每小节 [音名, 拍数] 序列，合计 4 拍）。动机 Eb–F–Eb–Bb–Eb。
const THEME = [
  [['Eb4', 1], ['F4', 0.5], ['Eb4', 0.5], ['Bb3', 1], ['Eb4', 1]],
  [['Eb4', 1], ['F4', 0.5], ['Eb4', 0.5], ['F4', 1], ['Ab4', 1]],
  [['F4', 1], ['Eb4', 0.5], ['F4', 0.5], ['Eb4', 1], ['Bb3', 0.5], ['Db4', 0.5]],
  [['Db5', 1.5], ['C5', 0.5], ['Ab4', 1], ['F4', 1]], // 高点 Db5 落回 F
  [['Eb4', 1], ['F4', 0.5], ['Eb4', 0.5], ['Bb3', 1], ['Eb4', 1]],
  [['Eb4', 1], ['F4', 0.5], ['Eb4', 0.5], ['F4', 1], ['Ab4', 1]],
  [['F4', 1], ['Eb4', 0.5], ['F4', 0.5], ['Eb4', 1], ['Db4', 0.5], ['Bb3', 0.5]],
];
const THEME_END_DOM = [[ 'F3', 3 ]];                    // 半终止：低 F（属）长音 + 休止
const THEME_END_LEAD = [['Bb3', 1], ['C4', 1], ['Db4', 2]]; // 引向桥段
const THEME_END_FALL = [['Eb5', 1], ['Db5', 1], ['C5', 1], ['Bb4', 1]]; // 高八度回落
const THEME_END_SOFT = [['F4', 2], ['Eb4', 2]];
const THEME_CHORDS = ['Gbmaj7', 'Ab7', 'Bbm7', 'Dbmaj7', 'Gbmaj7', 'Ab7', 'Bbm7'];

// 桥段（B 段）：Bb–Ab 摇摆动机，Gb/F/Eb 盘旋，末小节 A 还原音作属功能回主题
const BRIDGE = [
  [['Bb4', 1], ['Ab4', 0.5], ['Bb4', 0.5], ['Ab4', 1], ['Bb4', 1]],
  [['Bb4', 1], ['Ab4', 0.5], ['Bb4', 0.5], ['Ab4', 0.5], ['Bb4', 0.5], ['Gb4', 1]],
  [['F4', 1], ['Eb4', 0.5], ['F4', 0.5], ['Eb4', 1], ['F4', 1]],
  [['F4', 1], ['Eb4', 0.5], ['F4', 0.5], ['Eb4', 0.5], ['F4', 0.5], ['Gb4', 1]],
  [['Bb4', 1], ['Ab4', 0.5], ['Bb4', 0.5], ['Ab4', 1], ['Bb4', 1]],
  [['Bb4', 1], ['Ab4', 0.5], ['Bb4', 0.5], ['Ab4', 0.5], ['Bb4', 0.5], ['Gb4', 1]],
  [['F4', 1], ['Eb4', 0.5], ['F4', 0.5], ['Bb4', 1], ['F4', 1]],
  [['F4', 1], ['Eb4', 0.5], ['F4', 0.5], ['A4', 2]],
];
const BRIDGE_CHORDS = ['Abm7', 'Gbmaj7', 'Abm7', 'F7sus', 'Abm7', 'Gbmaj7', 'F7sus', 'F7'];

// 引子三连音织体（每小节 12 个三连音八分音符，组首重音）
const INTRO_X = ['F5', 'Eb5', 'F5', 'Bb5', 'F5', 'Eb5', 'F5', 'Eb5', 'F5', 'Ab5', 'F5', 'Eb5'];
const INTRO_Y = ['Eb5', 'Db5', 'Eb5', 'Ab5', 'Eb5', 'Db5', 'Eb5', 'Db5', 'Eb5', 'Ab5', 'Eb5', 'Db5'];
const INTRO_Z = ['Eb5', 'Db5', 'Eb5', 'Ab5', 'Eb5', 'Db5', 'C5', 'Bb4', 'C5', 'F5', 'C5', 'Bb4'];
const INTRO_BARS = [INTRO_X, INTRO_X, INTRO_Y, INTRO_Z, INTRO_X, INTRO_X, INTRO_Y, INTRO_Z];
const INTRO_CHORDS = ['Gbmaj7', 'Ab7', 'Bbm7', 'Fm7', 'Gbmaj7', 'Ab7', 'Bbm7', 'Dbmaj7'];

// 高潮段：重复音 ostinato 渐强（八分音符）
const rep = (name, n) => Array.from({ length: n }, () => [name, 0.5]);
const CLIMAX = [
  rep('F4', 8),
  [...rep('F4', 4), ...rep('Eb4', 4)],
  [...rep('Eb4', 4), ...rep('Db4', 4)],
  [...rep('Db4', 2), ...rep('Eb4', 2), ...rep('Ab4', 4)],
  rep('F4', 8),
  rep('Ab4', 8),
  [...rep('C5', 4), ...rep('Db5', 2), ...rep('Eb5', 2)],
  [['F5', 1], ['Eb5', 1], ['Db5', 1], ['C5', 1]],
];
const CLIMAX_CHORDS = ['Gbmaj7', 'Ab7', 'Bbm7', 'Dbmaj7', 'Gbmaj7', 'Ab7', 'F7', 'Bbm7'];

// 尾声：主题片段 + 下行收束，末小节 B♭m 主和弦长音
const CODA = [
  THEME[0], THEME[1],
  [['F4', 2], ['Eb4', 2]],
  [['Db4', 2], ['C4', 2]],
  [['Bb3', 4]],
  [['Ab3', 2], ['Gb3', 2]],
  [['F3', 4]],
  null, // 末小节特殊处理：双手主和弦
];
const CODA_CHORDS = ['Gbmaj7', 'Ab7', 'Bbm7', 'Fm7', 'Gbmaj7', 'Ab7', 'Bbm7', 'Bbm7'];

function buildScore() {
  const notes = [];
  const pedalEvents = [];
  let bar = 0; // 0 起内部计数，输出 bar = bar+1

  const push = (midi, start, dur, hand, vel, timing = 0, pedal = true) => {
    notes.push({
      midi, start: round3(start), dur: round3(dur), hand,
      vel: Math.round(Math.min(1, Math.max(0, vel)) * 100) / 100,
      bar: bar + 1, timing: round3(timing), pedal,
    });
  };
  const round3 = (v) => Math.round(v * 1000) / 1000;

  // 左手分解和弦：一小节八分音符琶音 根–五–三(高)–七(高)–五(高)–三(高)–七(高)–五(高)
  function leftHand(chordName, style, velBase) {
    const { root, iv } = CHORDS[chordName];
    const t0 = bar * 4;
    if (style === 'sparse') { // 引子：四分音符疏落琶音（低音区，与高引子两极化）
      const seq = [root, root + iv[2], root + 12 + iv[1], root + 12 + iv[3]];
      seq.forEach((m, i) => push(m, t0 + i, 1.9, 'L', velBase + (i === 0 ? 0.06 : 0), -0.02));
    } else if (style === 'ostinato') { // 高潮/尾声：低八度根–五重复音（录音高潮低音层，钢琴化）
      const seq = [root, root + iv[2], root, root + iv[2],
                   root, root + iv[2], root + 12, root + iv[2]]; // 根音 37–46 已在低音区
      seq.forEach((m, i) => push(m, t0 + i * 0.5, 0.92, 'L',
        velBase + (i % 2 === 0 ? 0.07 : 0), -0.02));
    } else { // 标准八分琶音
      // 低声部 voicing（最高约 MIDI 56）：与高音旋律拉开音区（录音两极化），
      // 不再挤在中音区
      const seq = [root, root + iv[2], root + iv[1], root + iv[3],
                   root + iv[2], root + iv[1], root + iv[3], root + iv[2]];
      seq.forEach((m, i) => push(m, t0 + i * 0.5, 0.95, 'L',
        velBase + (i === 0 ? 0.07 : i % 2 === 0 ? 0.03 : 0), -0.02));
    }
  }

  // 右手旋律小节：[音名,拍数] 序列；乐句呼吸——句首微推、长音/句尾微拖
  function melodyBar(seq, { transpose = 0, vel = 0.8, harmony = false, pedal = true } = {}) {
    let t = bar * 4;
    seq.forEach(([name, dur], i) => {
      const midi = nameToMidi(name) + transpose;
      const isLast = i === seq.length - 1;
      // 乐句级 rubato：句首略推、长音拖、句尾长音明显拖（配合 tempoMap 慢拍停顿）
      const timing = i === 0 ? -0.03 : isLast && dur >= 1 ? 0.12 : dur >= 1.5 ? 0.06 : dur >= 1 ? 0.02 : 0;
      const v = vel + (i === 0 ? 0.04 : 0) - (isLast && dur >= 2 ? 0.04 : 0);
      push(midi, t, dur * 0.96, 'R', v, timing, pedal);
      if (harmony) push(midi - 5, t, dur * 0.96, 'R', v - 0.34, timing, pedal); // 纯四度下方和声
      t += dur;
    });
  }

  function nextBar(chordName, lhStyle, lhVel) {
    // 踏板近全程融合：按 2 小节乐句换踏板（句首踩下、句末 +3.96 抬起），
    // 不再每小节生硬抬；和声在乐句内融合与录音残响融合一致。
    if (bar % 2 === 0) pedalEvents.push({ beat: bar * 4, down: true });
    else pedalEvents.push({ beat: bar * 4 + 3.96, down: false });
    if (chordName) leftHand(chordName, lhStyle, lhVel);
  }
  const endBar = () => { bar++; };

  // 1–16 引子：三连音织体两轮（录音引子约 56s ≈16 小节 @69BPM），
  // 右手高八度 F6/E♭6/D♭6/A♭6（B♭5 保持原位，录音实测），力度弧轻起伏
  const INTRO_VEL = [0.34, 0.30, 0.27, 0.30, 0.38, 0.34, 0.30, 0.28,
                     0.36, 0.32, 0.29, 0.33, 0.42, 0.36, 0.31, 0.29];
  for (let cycle = 0; cycle < 2; cycle++) {
    INTRO_BARS.forEach((seq, i) => {
      const idx = cycle * 8 + i;
      nextBar(INTRO_CHORDS[i], 'sparse', 0.15);
      seq.forEach((name, j) => {
        const midi = nameToMidi(name) + (name === 'Bb5' ? 0 : 12);
        push(midi, bar * 4 + j / 3, 0.62, 'R',
          INTRO_VEL[idx] + (j % 3 === 0 ? 0.09 : 0), j === 0 ? -0.02 : 0);
      });
      endBar();
    });
  }

  // 主题段生成器（8 小节：7 小节主题 + 结尾小节）
  function themeSection(endSeq, endChord, { transpose = 0, vel = 0.5, harmony = false, lhVel = 0.2 } = {}) {
    THEME.forEach((seq, i) => {
      nextBar(THEME_CHORDS[i], 'arp', lhVel);
      melodyBar(seq, { transpose, vel, harmony });
      endBar();
    });
    nextBar(endChord, 'arp', lhVel);
    melodyBar(endSeq, { transpose: endSeq === THEME_END_FALL ? 0 : transpose, vel, harmony });
    endBar();
  }

  themeSection(THEME_END_DOM, 'F7', { vel: 0.42, lhVel: 0.17 });                    // 17–24 主题 A（中音区，录音主题稀疏轻）
  themeSection(THEME_END_LEAD, 'Ab7', { transpose: 12, vel: 0.52, lhVel: 0.20 });   // 25–32 主题 A 高八度（回归爬升）

  // 33–40 桥段 B
  BRIDGE.forEach((seq, i) => {
    nextBar(BRIDGE_CHORDS[i], 'arp', 0.21);
    melodyBar(seq, { vel: 0.55 });
    endBar();
  });

  themeSection(THEME_END_FALL, 'Dbmaj7', { transpose: 12, vel: 0.62, lhVel: 0.24 }); // 41–48 主题再现（明亮爬升）
  themeSection(THEME_END_SOFT, 'Bbm7', { vel: 0.58, harmony: true, lhVel: 0.23 });  // 49–56 主题变奏（四度和声）

  // 57–76 高潮（20 小节）：重复音 ostinato 两轮+收束 4 小节，左手低八度
  // ostinato、右手第二轮高八度（音区两极化）；力度强（录音 velocity 90–102）。
  // 170s 后录音含 pad 且转录低置信，此段为乐理兜底的钢琴化高潮。
  for (let cycle = 0; cycle < 2; cycle++) {
    CLIMAX.forEach((seq, i) => {
      nextBar(CLIMAX_CHORDS[i], 'ostinato', 0.44 + cycle * 0.12 + i * 0.015);
      melodyBar(seq, {
        transpose: cycle === 1 && i >= 2 ? 12 : 0,
        vel: cycle === 0 ? 0.74 + i * 0.025 : 0.88 + i * 0.012,
      });
      endBar();
    });
  }
  [rep('F5', 8), rep('Ab5', 8), [...rep('C5', 4), ...rep('Db5', 2), ...rep('Eb5', 2)],
   [['F5', 1], ['Eb5', 1], ['Db5', 1], ['C5', 1]]].forEach((seq, i) => {
    nextBar(CLIMAX_CHORDS[4 + i], 'ostinato', 0.62);
    melodyBar(seq, { vel: 0.93 });
    endBar();
  });

  // 77–84 尾声：保持高潮电平（录音尾声不渐弱，281s 后 3 秒内收束+淡出），
  // 主题片段强奏 + 低音 ostinato，末两小节收束到主和弦长音。
  CODA.forEach((seq, i) => {
    if (seq === null) { // 末小节：B♭m 主和弦长音收束（强而不渐弱）
      pedalEvents.push({ beat: bar * 4, down: true }, { beat: bar * 4 + 3.98, down: false });
      push(nameToMidi('Bb2'), bar * 4, 4, 'L', 0.82, 0);
      push(nameToMidi('F3'), bar * 4, 4, 'L', 0.70, 0.01);
      push(nameToMidi('Db4'), bar * 4, 4, 'R', 0.78, 0.02);
      push(nameToMidi('Bb4'), bar * 4, 4, 'R', 0.85, 0.03);
      push(nameToMidi('F5'), bar * 4, 4, 'R', 0.80, 0.04);
    } else {
      nextBar(CODA_CHORDS[i], i < 2 ? 'arp' : 'ostinato', i < 2 ? 0.34 : 0.55);
      melodyBar(seq, { vel: i < 6 ? 0.86 : 0.82 });
    }
    endBar();
  });

  notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
  return { notes, pedalEvents, bars: bar };
}

const built = buildScore();

export const SCORE = {
  title: 'Merry Christmas, Mr. Lawrence',
  composer: 'Ryuichi Sakamoto（坂本龙一）',
  keySignature: 'Bb minor（五降号）',
  tempo: 69, // 基准速度 BPM（录音引子三连音 IOI 0.29s → 拍 0.87s），呼吸见 tempoMap
  timeSignature: [4, 4],
  beatsPerBar: 4,
  // rubato：引子 69 稳定三连音；主题慢+乐句尾慢拍停顿（beat79/95 的
  // 26–30BPM 单拍 = 2.0–2.3s 停顿，录音最大间隙 4.39s 含残响）；回归/
  // 高潮推进至 76–80；尾声保持电平、末拍放慢收束。总时长约 289s。
  tempoMap: [
    { beat: 0, bpm: 69 }, { beat: 64, bpm: 62 }, { beat: 79, bpm: 30 },
    { beat: 80, bpm: 64 }, { beat: 95, bpm: 26 }, { beat: 96, bpm: 67 },
    { beat: 127, bpm: 38 }, { beat: 128, bpm: 70 }, { beat: 143, bpm: 44 },
    { beat: 144, bpm: 72 }, { beat: 159, bpm: 42 }, { beat: 160, bpm: 73 },
    { beat: 191, bpm: 46 }, { beat: 192, bpm: 71 }, { beat: 223, bpm: 48 },
    { beat: 224, bpm: 76 }, { beat: 256, bpm: 79 }, { beat: 288, bpm: 80 },
    { beat: 303, bpm: 54 }, { beat: 304, bpm: 74 }, { beat: 328, bpm: 68 },
    { beat: 335, bpm: 42 },
  ],
  pedalEvents: built.pedalEvents,
  sections: [
    { id: 'intro', name: { zh: '引子', en: 'Intro' }, startBar: 1, endBar: 16 },
    { id: 'theme-a', name: { zh: '主题 A', en: 'Theme A' }, startBar: 17, endBar: 24 },
    { id: 'theme-a-oct', name: { zh: '主题 A（高八度）', en: 'Theme A (octave up)' }, startBar: 25, endBar: 32 },
    { id: 'bridge', name: { zh: '桥段', en: 'Bridge' }, startBar: 33, endBar: 40 },
    { id: 'theme-return', name: { zh: '主题再现', en: 'Theme return' }, startBar: 41, endBar: 48 },
    { id: 'theme-variation', name: { zh: '主题变奏', en: 'Theme variation' }, startBar: 49, endBar: 56 },
    { id: 'climax', name: { zh: '高潮', en: 'Climax' }, startBar: 57, endBar: 76 },
    { id: 'coda', name: { zh: '尾声', en: 'Coda' }, startBar: 77, endBar: 84 },
  ],
  notes: built.notes,
  totalBeats: built.bars * 4,
  bars: built.bars,
};

/* ---------------- 跟弹判定（纯逻辑） ----------------
 * 用法：
 *   const state = createFollowState(SCORE.notes, 'R'); // handFilter: 'R'|'L'|'both'|['R']
 *   // 用户每按下一批键（单个或同时按下的和弦）调用一次：
 *   const r = followAdvance(state, [63]);       // 或 new Set([63])
 *   // r.status: 'correct' 本组弹对并前进 / 'partial' 和弦弹对一部分、等其余音 /
 *   //           'wrong' 含错音、不前进 / 'done' 全部完成
 *   // r.expected: 当前（或下一）目标音组 MIDI 数组；r.remaining: 本组还差的音；
 *   // r.wrong: 本次错音；r.index/r.total: 进度。state 被原地更新。
 * 同 start（容差 1e-3 拍内）的音构成一组目标和弦，须全部弹对才前进；
 * 错音不前进且不清空已弹对的部分（容错地等用户补对）。toleranceMs 目前仅作
 * 接口预留（记录在 state 上），判定本身不依赖真实时间，保证可测与确定性。 */

export function createFollowState(notes, handFilter = 'both', toleranceMs = 0) {
  const hands = handFilter === 'both' || handFilter == null
    ? null
    : new Set(Array.isArray(handFilter) ? handFilter : [handFilter]);
  const sorted = [...(notes || [])]
    .filter((n) => !hands || hands.has(n.hand))
    .sort((a, b) => a.start - b.start || a.midi - b.midi);
  const groups = [];
  for (const n of sorted) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(n.start - g.start) < 1e-3) {
      if (!g.midis.includes(n.midi)) g.midis.push(n.midi);
      g.notes.push(n);
    } else {
      groups.push({ start: n.start, midis: [n.midi], notes: [n] });
    }
  }
  groups.forEach((g) => g.midis.sort((a, b) => a - b));
  return {
    groups, index: 0, pending: new Set(), mistakes: 0,
    done: groups.length === 0, toleranceMs,
    get target() { return this.done ? [] : [...this.groups[this.index].midis]; },
  };
}

export function followAdvance(state, playedMidis, toleranceMs) {
  if (toleranceMs !== undefined) state.toleranceMs = toleranceMs;
  const total = state.groups.length;
  if (state.done) {
    return { status: 'done', expected: [], remaining: [], wrong: [], index: state.index, total, done: true };
  }
  const target = state.groups[state.index].midis;
  const played = [...(playedMidis instanceof Set ? playedMidis : playedMidis || [])];
  const wrong = played.filter((m) => !target.includes(m));
  if (wrong.length) {
    state.mistakes++;
    // 错音不前进；同批里弹对的音仍记入 pending，方便用户只补差的音
    played.filter((m) => target.includes(m)).forEach((m) => state.pending.add(m));
    return {
      status: 'wrong', expected: [...target], wrong,
      remaining: target.filter((m) => !state.pending.has(m)),
      index: state.index, total, done: false,
    };
  }
  played.forEach((m) => state.pending.add(m));
  const remaining = target.filter((m) => !state.pending.has(m));
  if (remaining.length) {
    return { status: 'partial', expected: [...target], wrong: [], remaining, index: state.index, total, done: false };
  }
  state.index++;
  state.pending.clear();
  state.done = state.index >= total;
  return {
    status: state.done ? 'done' : 'correct',
    expected: state.done ? [] : [...state.groups[state.index].midis],
    wrong: [], remaining: [], index: state.index, total, done: state.done,
  };
}
