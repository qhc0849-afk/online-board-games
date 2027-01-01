// piano-score.js —— 网页钢琴：乐谱数据 + 键盘布局/映射预设 + 跟弹判定（纯逻辑，无 DOM 依赖）
//
// 曲目：《Merry Christmas, Mr. Lawrence》坂本龙一（1983）
// 2026-12-31 按用户提供的 songscription 乐谱图（7 页）编码：同一转录
// 分三段续接（A 引子 6/4 ♩=206→主题 ♩=100 / B 桥段 ♩=96→高八度
// ♩=102→高潮 ♩=111 / C 尾声 ♩=97），全局 129 小节，段间接缝与谱面
// 死休止按用户要求平滑斟酌（填补+速度渐变），总时长约 284s（参考
// 录音 288.7s）。调性 B♭ 小调（五降号），和弦符号/力度标记照谱面。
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
 * 2026-12-31 按用户提供的 songscription 乐谱图编码（7 页）。页序判定：
 * 不是两个编曲版本，而是同一转录分三段续接——每段小节号重启、段首有
 * 标题/速度标记：A 段 58 小节（引子 6/4 ♩=206 → 主题 4/4 ♩=100，mp/mf/f）、
 * B 段 54 小节（桥段 ♩=96 mf → 主题高八度 ♩=102 → 高潮 ♩=111 mf）、
 * C 段 17 小节（♩=97 mf，主题+持续低音 → 高音三连音碎片 → 末和弦 mf）。
 * 证据：A 末小节 Abm7 → B 首小节 Gbmaj7（桥段和声进行）、B 末小节
 * Fm/Ab → C 首小节 Fm/Ab；按谱面速度三段时长约 118+122+42=282s，
 * 与参考录音 288.7s（首音 1.3s、末音 284.3s）结构吻合。全局小节
 * 1–129（A1–58 / B59–112 / C113–129），拍 = 四分音符，引子每小节
 * 6 拍、其余 4 拍，故 sections 另带 startBeat/endBeat（UI 优先用拍
 * 定位，startBar/endBar 保留兼容）。beatsPerBar 保持 4（节拍器/显示）。
 *
 * 停顿斟酌（用户：「有部分乐谱两两间停顿不恰当」）：段间接缝与谱面
 * 死休止不照搬——B 首小节/C 首小节的段首休止、B 末小节后半休止、
 * A48/A56 全休止小节均以低音持续音/主题回声填补，速度在接缝前后
 * 2 小节内渐变（tempoMap 台阶比 ≤1.08，引子→主题为拍单位切换：
 * 引子四分音符 0.29s ≈ 主题八分音符 0.30s，脉动连续），保留乐句
 * 呼吸（乐句尾微 rit. + timing ≤0.012 拍正弦微偏移）但不顿挫。
 * 力度照谱面标记映射：mp≈0.44、mf≈0.58、f≈0.74（引子 f 为相对
 * 力度，录音引子实际轻奏，取 0.55、左手持续和弦 0.34 托底）。
 * 谱面无踏板标记：按和声/乐句推断，每 1–2 小节换踏板（高潮段每
 * 小节换，避免六连音/十六分持续音糊成一团）。 */

const CHORDS = {
  // root 为左手根音 MIDI，iv 为和弦音级（半音），pad 为引子持续和弦 voicing
  Gbmaj7: { root: 42, iv: [0, 4, 7, 11] },  // Gb Bb Db F
  Ab7:    { root: 44, iv: [0, 4, 7, 10] },  // Ab C Eb Gb
  Bbm7:   { root: 46, iv: [0, 3, 7, 10] },  // Bb Db F Ab
  Bbm:    { root: 46, iv: [0, 3, 7] },
  Fm7:    { root: 41, iv: [0, 3, 7, 10] },  // F Ab C Eb
  Fm:     { root: 41, iv: [0, 3, 7] },
  Ebm7:   { root: 39, iv: [0, 3, 7, 10] },  // Eb Gb Bb Db
  Abm7:   { root: 44, iv: [0, 3, 7, 10] },  // Ab Cb(B) Eb Gb
  Abm:    { root: 44, iv: [0, 3, 7] },
  Cm7:    { root: 48, iv: [0, 3, 7, 10] },  // C Eb G Bb（谱面还原记号）
  Cm7b5:  { root: 48, iv: [0, 3, 6, 10] },  // C Eb Gb Bb
  F7:     { root: 41, iv: [0, 4, 7, 10] },  // F A C Eb（谱面还原 A）
  Dbmaj7: { root: 49, iv: [0, 4, 7, 11] },  // Db F Ab C
  Bmaj7:  { root: 47, iv: [0, 4, 7, 11] },  // B D# F# A#（= Cbmaj7 异名）
  Eb:     { root: 39, iv: [0, 4, 7] },      // Eb G Bb
  Gb:     { root: 42, iv: [0, 4, 7] },
  Ab:     { root: 44, iv: [0, 4, 7] },
};
const chordTones = (name, base) => CHORDS[name].iv.map((i) => base + i);

// 主题乐句（[音名, 拍数] 合计 4 拍；动机 Eb–F–Eb–Bb–Eb，谱面八分音符写法）
const T1 = [['Eb4', .5], ['F4', .5], ['Eb4', .5], ['Bb3', .5], ['Eb4', 2]];
const T7 = [['Eb4', .5], ['F4', .5], ['Eb4', .5], ['Db4', .5], ['Bb3', 2]];
const T4 = [['Db5', 1], ['C5', .5], ['Ab4', .5], ['F4', 2]];
const RUN = ['Eb4', 'F4', 'Gb4', 'Ab4', 'Bb4', 'Db5', 'Eb5', 'F5']; // Ab7 小节上行八分音阶（谱面）
const BRIDGE1 = [['Bb4', .5], ['Ab4', .5], ['Bb4', .5], ['Ab4', .5], ['Gb4', 2]];
const BRIDGE2 = [['F4', .5], ['Eb4', .5], ['F4', .5], ['Eb4', .5], ['Gb4', 2]];

// 引子右手 6/4 每小节 6 个四分音符（谱面高音区，F6/Eb6/Db6 + Bb5/Ab5）
const IN_X1 = ['F6', 'Eb6', 'F6', 'Bb5', 'F6', 'Eb6'];
const IN_X2 = ['F6', 'Eb6', 'F6', 'Ab5', 'F6', 'Eb6'];
const IN_Y = ['Eb6', 'Db6', 'Eb6', 'Ab5', 'Eb6', 'Db6'];
const IN_Z = ['Eb6', 'Db6', 'C6', 'Bb5', 'C6', 'Db6'];
const IN_W = ['Db6', 'C6', 'Db6', 'Ab5', 'Bb5', 'C6'];
const INTRO_SEQ = [IN_X1, IN_X2, IN_X1, IN_Z, IN_Y, IN_Y, IN_X1, IN_W]; // 8 小节一轮
// 引子和声（谱面和弦符号，逐小节；null = 前和弦延音/休止不新起音）
const INTRO_CHORDS = [
  'Gbmaj7', null, 'Ab7', null, 'Fm7', null, 'Bbm7', 'Dbmaj7',
  'Gbmaj7', null, 'Ab7', null, 'Fm7', null, 'Bbm7', null,
  'Gbmaj7', null, 'Cm7b5', null, 'Dbmaj7', null, 'Bbm', null,
  'Dbmaj7', 'Gbmaj7', null, 'Cm7b5', null, 'Dbmaj7', 'Bbm', null,
];

function buildScore() {
  const notes = [];
  const pedalEvents = [];
  const barStartBeat = [0]; // barStartBeat[bar-1] = 该小节起始拍
  let bar = 0;               // 0 起内部计数，输出 bar = bar+1
  let beat = 0;              // 当前小节起始拍
  const round3 = (v) => Math.round(v * 1000) / 1000;
  const push = (midi, start, dur, hand, vel, timing = 0) => {
    notes.push({
      midi, start: round3(start), dur: round3(dur), hand,
      vel: Math.round(Math.min(1, Math.max(0, vel)) * 100) / 100,
      bar: bar + 1, timing: round3(timing), pedal: true,
    });
  };
  const phraseTiming = (i, n) => 0.012 * Math.sin(Math.PI * (i + 0.5) / n);
  // 踏板：每小节开始踩下、下一小节前抬起（和声变换处换）；引子 2 小节一换
  function pedalBar(beatsInBar, every = 1) {
    if (bar % every === 0) pedalEvents.push({ beat, down: true });
    if ((bar + 1) % every === 0) pedalEvents.push({ beat: beat + beatsInBar - 0.04, down: false });
  }
  function nextBar(beatsInBar) { bar++; beat += beatsInBar; barStartBeat[bar] = beat; }

  /* ---- A 引子 1–32：6/4 ♩=206，f（相对），左手持续和弦 ---- */
  for (let i = 0; i < 32; i++) {
    pedalBar(6, 2);
    const ch = INTRO_CHORDS[i];
    if (ch) { // 左手附点二分和弦延音（谱面双高音谱表，中音区 voicing）
      const base = CHORDS[ch].root + 12;
      chordTones(ch, base).slice(0, 3).forEach((m, j) =>
        push(m, beat, 11.4, 'L', 0.34 - j * 0.02));
      if (i === 6) push(CHORDS[ch].root, beat, 5.8, 'L', 0.40); // mf 小节加低根音
    }
    if (i === 31) { // 末小节高音长音（谱面附点二分，收束进主题）
      push(nameToMidi('F6'), beat, 5.6, 'R', 0.52);
      push(nameToMidi('Bb5'), beat, 5.6, 'R', 0.44);
    } else {
      const seq = INTRO_SEQ[i % 8];
      const vel = 0.55 + (i % 8 === 6 ? 0.04 : 0) + Math.floor(i / 8) * 0.015;
      seq.forEach((name, j) => {
        push(nameToMidi(name), beat + j, 1.7, 'R',
          vel + (j % 3 === 0 ? 0.05 : 0), phraseTiming(j, 6));
        if (j === 0 && (i % 8 === 6 || i % 8 === 7)) // 谱面小节首双音
          push(nameToMidi(name) - 7, beat, 1.7, 'R', vel - 0.10);
      });
    }
    nextBar(6);
  }

  // 右手旋律小节（可加三度/六度和声、移调）；左手根音全/二分
  function melodyBar(seq, { transpose = 0, vel = 0.5, harmony = 0 } = {}) {
    let t = beat;
    seq.forEach(([name, dur], i) => {
      const m = nameToMidi(name) + transpose;
      push(m, t, Math.max(0.42, dur * 0.94), 'R', vel + (i === 0 ? 0.03 : 0), phraseTiming(i, seq.length));
      if (harmony) push(m - harmony, t, Math.max(0.42, dur * 0.94), 'R', vel - 0.12, phraseTiming(i, seq.length));
      t += dur;
    });
  }
  function runBar({ transpose = 0, vel = 0.55, harmony = 0 } = {}) { // Ab7 上行八分音阶
    RUN.forEach((name, i) => {
      const m = nameToMidi(name) + transpose;
      push(m, beat + i * 0.5, 0.47, 'R', vel + i * 0.008, phraseTiming(i, 8));
      if (harmony) push(m - harmony, beat + i * 0.5, 0.47, 'R', vel - 0.12, phraseTiming(i, 8));
    });
  }
  function lhRoot(chordName, vel = 0.38, { fifth = false } = {}) {
    const { root, iv } = CHORDS[chordName];
    push(root, beat, 3.8, 'L', vel);
    if (fifth) push(root + iv[2], beat + 2, 1.8, 'L', vel - 0.06);
  }
  function themeBar(chordName, kind, opts = {}) {
    pedalBar(4);
    lhRoot(chordName, opts.lhVel ?? 0.38, { fifth: opts.fifth });
    if (kind === 'run') runBar(opts);
    else melodyBar(kind, opts);
    nextBar(4);
  }

  /* ---- A 主题 33–58：4/4 ♩=100，mp→mf→f 交替（谱面标记） ---- */
  themeBar('Ebm7', T1, { vel: 0.44 });                    // 33 mp
  themeBar('Ab7', 'run', { vel: 0.50 });                  // 34
  themeBar('Bbm7', T7, { vel: 0.58 });                    // 35 mf
  themeBar('Fm7', T4, { vel: 0.46, harmony: 4 });         // 36 mp 和声
  themeBar('Gbmaj7', [['Eb5', 2], ['Db5', 2]], { vel: 0.48, harmony: 3, fifth: true }); // 37
  themeBar('Ab7', 'run', { vel: 0.54, harmony: 4 });      // 38
  themeBar('Bbm7', T7, { vel: 0.74 });                    // 39 f
  themeBar('Fm7', [['Db5', 4]], { vel: 0.44, harmony: 4, fifth: true }); // 40 mp
  themeBar('Gbmaj7', [['Eb5', 2], ['F5', 2]], { vel: 0.50, harmony: 3 }); // 41
  themeBar('Ab7', 'run', { vel: 0.58, harmony: 4 });      // 42
  themeBar('Bbm7', T4, { vel: 0.58, harmony: 4 });        // 43 mf
  themeBar('Fm7', [['Eb6', 1], ['Db6', 1], ['Bb5', 2]], { vel: 0.56, fifth: true }); // 44 高音
  themeBar('Gbmaj7', T1, { vel: 0.52, transpose: 12, harmony: 4 }); // 45 高八度
  themeBar('Ab7', 'run', { vel: 0.60, harmony: 4 });      // 46
  themeBar('Bbm', T7, { vel: 0.44, harmony: 3 });         // 47 mp
  // 48 谱面全休止 → 主题回声填补（停顿斟酌：不死停，弱回声+低音持续）
  pedalBar(4); lhRoot('Fm7', 0.30, { fifth: true });
  melodyBar([['Eb5', 1], ['Db5', 1], ['Bb4', 2]], { vel: 0.36 });
  nextBar(4);
  themeBar('Gbmaj7', T1, { vel: 0.54, transpose: 12 });   // 49
  themeBar('Ab7', 'run', { vel: 0.60, harmony: 4 });      // 50
  themeBar('Bbm7', T7, { vel: 0.58, transpose: 12, harmony: 4 }); // 51
  themeBar('Fm7', [['Eb6', 1], ['Db6', 1], ['Bb5', 2]], { vel: 0.58, fifth: true }); // 52
  themeBar('Gbmaj7', T1, { vel: 0.54, transpose: 12, harmony: 4 }); // 53
  themeBar('Ab7', 'run', { vel: 0.62, harmony: 4 });      // 54
  themeBar('Bbm', T7, { vel: 0.56, harmony: 3 });         // 55
  // 56 谱面休止小节 → 弱持续音填补，呼吸后进桥段
  pedalBar(4); lhRoot('Bbm7', 0.30);
  melodyBar([['Eb5', 2], ['Db5', 2]], { vel: 0.34 });
  nextBar(4);
  themeBar('Bmaj7', BRIDGE1, { vel: 0.52, harmony: 4 });  // 57 桥段进入
  themeBar('Abm7', BRIDGE2, { vel: 0.52, harmony: 3 });   // 58 → 接 B 段 Gbmaj7

  /* ---- B 桥段 59–64：♩=96 mf（谱面 B1–6） ---- */
  // 59 谱面段首休止 → 左手根音先行填补接缝，右手桥段动机
  pedalBar(4); lhRoot('Gbmaj7', 0.40, { fifth: true });
  melodyBar(BRIDGE1, { vel: 0.58 });
  nextBar(4);
  themeBar('Ebm7', BRIDGE2, { vel: 0.56, harmony: 3 });   // 60
  themeBar('Abm7', BRIDGE1, { vel: 0.56 });               // 61
  pedalBar(4); lhRoot('Abm', 0.40);                       // 62 三连音上行
  ['Ab4', 'Bb4', 'Db5', 'Eb5', 'Gb5', 'Ab5'].forEach((n, i) =>
    push(nameToMidi(n), beat + 1 + i / 3, 0.32, 'R', 0.54 + i * 0.01));
  melodyBar([['Gb4', 1]], { vel: 0.52 });
  nextBar(4);
  themeBar('Cm7', [['Eb5', 1], ['D5', .5], ['Eb5', .5], ['G4', 2]], { vel: 0.54, harmony: 3 }); // 63 谱面还原记号
  themeBar('F7', [['F5', 1], ['Eb5', .5], ['Db5', .5], ['C5', 2]], { vel: 0.56, harmony: 4 }); // 64

  /* ---- B 主题高八度 65–72：8va，♩=102（谱面 B7–14） ---- */
  themeBar('Gbmaj7', T1, { vel: 0.58, transpose: 12, harmony: 4 }); // 65
  themeBar('Ab7', 'run', { vel: 0.60, harmony: 4 });      // 66
  themeBar('Bbm7', T7, { vel: 0.58, transpose: 12, harmony: 4 }); // 67
  themeBar('Bbm', T4, { vel: 0.58, harmony: 4 });         // 68
  themeBar('Fm7', [['Eb5', 2], ['Db5', 2]], { vel: 0.56, harmony: 3, fifth: true }); // 69
  themeBar('Gbmaj7', T1, { vel: 0.58, transpose: 12, harmony: 4 }); // 70
  themeBar('Ab7', 'run', { vel: 0.62, harmony: 4 });      // 71
  themeBar('Bbm7', T7, { vel: 0.60, transpose: 12, harmony: 4 }); // 72

  /* ---- B 主题推进 73–81：♩=102，mp→mf→f（谱面 B15–23） ---- */
  themeBar('Fm7', [['Eb5', 2], ['F5', 2]], { vel: 0.54, harmony: 3, fifth: true }); // 73
  themeBar('Gbmaj7', T1, { vel: 0.58, transpose: 12 });   // 74
  themeBar('Ab7', 'run', { vel: 0.62, harmony: 4 });      // 75
  themeBar('Bbm7', T7, { vel: 0.60, transpose: 12, harmony: 4 }); // 76
  themeBar('Fm7', [['Eb6', 1], ['Db6', 1], ['Bb5', 2]], { vel: 0.60, fifth: true }); // 77
  themeBar('Eb', [['G4', 2], ['Bb4', 2]], { vel: 0.56, harmony: 4 }); // 78 Eb/G
  themeBar('Ab7', 'run', { vel: 0.44, harmony: 4 });      // 79 mp
  themeBar('Eb', [['Eb5', 2], ['Db5', 1], ['Bb4', 1]], { vel: 0.58, harmony: 4 }); // 80 mf Db/E#-Eb7
  // 81 f：双手重复和弦八分音符推向高潮（谱面 B23）
  pedalBar(4);
  for (let i = 0; i < 8; i++) {
    const ch = i < 4 ? 'Fm7' : 'Gbmaj7';
    chordTones(ch, CHORDS[ch].root + 24).slice(0, 3).forEach((m) =>
      push(m, beat + i * 0.5, 0.46, 'R', 0.72));
    chordTones(ch, CHORDS[ch].root).slice(0, 2).forEach((m) =>
      push(m, beat + i * 0.5, 0.46, 'L', 0.58));
  }
  nextBar(4);

  /* ---- B 高潮 82–112：♩=111 mf（谱面 B24–54） ----
   * 左手八分持续音（根–五–和弦音双音）、右手八分和弦旋律；
   * 82–88 重复和弦型，89–104 主题型，105–112 高音和弦+长音型。 */
  function lhOstinato(chordName, vel, { sixteenth = false } = {}) {
    const { root, iv } = CHORDS[chordName];
    const steps = sixteenth ? 16 : 8;
    const seq = [root, root + iv[2], root + 12 + iv[1], root + iv[2]];
    for (let i = 0; i < steps; i++) {
      const m = seq[i % seq.length];
      push(m, beat + i * (4 / steps), sixteenth ? 0.24 : 0.47, 'L',
        vel + (i % 4 === 0 ? 0.05 : 0));
      if (!sixteenth) push(m + 12, beat + i * 0.5, 0.47, 'L', vel - 0.10);
    }
  }
  function climaxBar(chordName, kind, vel) {
    pedalBar(4);
    lhOstinato(chordName, 0.50);
    if (kind === 'repeat') { // 右手重复和弦八分（谱面 B24–27）
      const tones = chordTones(chordName, CHORDS[chordName].root + 24).slice(0, 2);
      for (let i = 0; i < 8; i++) tones.forEach((m) =>
        push(m, beat + i * 0.5, 0.46, 'R', vel + (i % 4 === 0 ? 0.04 : 0)));
    } else if (kind === 'held') { // 高音和弦八分 + 长音（谱面 B47–54）
      const top = CHORDS[chordName].root + 36;
      for (let i = 0; i < 4; i++) [top, top - 4].forEach((m) =>
        push(m, beat + i * 0.5, 0.46, 'R', vel));
      [top - 1, top - 5].forEach((m) => push(m, beat + 2, 1.9, 'R', vel - 0.04));
    } else { // 主题旋律八分 + 和声（谱面 B28–46）
      melodyBar(kind, { vel, harmony: 4 });
    }
    nextBar(4);
  }
  const CLIMAX_A = ['Gb', 'Cm7b5', 'Fm7', 'Bbm7', 'Fm7', 'Gbmaj7', 'Gb']; // 82–88
  CLIMAX_A.forEach((ch, i) => climaxBar(ch, i < 4 ? 'repeat' : T1, 0.62 + i * 0.01));
  const CLIMAX_CYCLE = ['Ebm7', 'Fm7', 'Bbm', 'Fm7']; // 谱面 Ebm/Gb–Fm7/Ab–Bbm–Fm/Ab 循环
  const CLIMAX_MEL = [T1, T7, T4, [['Eb5', 1], ['Db5', 1], ['Bb4', 2]]];
  for (let c = 0; c < 4; c++) {
    CLIMAX_CYCLE.forEach((ch, i) => {
      const mel = CLIMAX_MEL[(i + c) % 4];
      climaxBar(ch, mel, 0.66 + c * 0.02);
    });
  } // 89–104
  ['Gbmaj7', 'Ab', 'Bbm', 'Fm7', 'Gbmaj7', 'Ab', 'Bbm'].forEach((ch) =>
    climaxBar(ch, 'held', 0.72)); // 105–111
  // 112 谱面后半休止 → 左手持续音不断、右手弱回声，接 C 段（停顿斟酌）
  pedalBar(4); lhOstinato('Fm7', 0.48);
  melodyBar([['Eb5', 1], ['Db5', 1], ['Bb4', 2]], { vel: 0.52, harmony: 4 });
  nextBar(4);

  /* ---- C 尾声 113–129：♩=97 mf（谱面 C1–17） ---- */
  function codaBar(chordName, kind, vel = 0.58) {
    pedalBar(4);
    lhOstinato(chordName, 0.48);
    if (kind === 'run') runBar({ vel, harmony: 4 });
    else melodyBar(kind, { vel, harmony: 4 });
    nextBar(4);
  }
  // 113 谱面段首休止 → 左手持续音先行（lhOstinato 全小节）填补接缝
  codaBar('Fm7', T1, 0.58);                               // 113 mf
  codaBar('Gbmaj7', [['Eb5', 2], ['Db5', 2]], 0.56);     // 114
  codaBar('Ab7', 'run', 0.60);                            // 115
  codaBar('Bbm7', T7, 0.58);                              // 116
  codaBar('Fm7', [['Eb6', 1], ['Db6', 1], ['Bb5', 2]], 0.60); // 117
  codaBar('Eb', [['G4', 2], ['Bb4', 2]], 0.56);          // 118 Eb/G
  codaBar('Ab7', 'run', 0.58);                            // 119
  codaBar('Eb', [['Eb5', 2], ['Db5', 1], ['Bb4', 1]], 0.56); // 120 Db/E#-Eb
  // 121 Ab7/Ab 稀疏和弦 → 122 Gbmaj7 长和弦 + 左手十六分持续音
  pedalBar(4); lhRoot('Ab7', 0.42, { fifth: true });
  melodyBar([['Eb5', 1.5], ['Db5', .5], ['C5', 2]], { vel: 0.54, harmony: 4 });
  nextBar(4);
  pedalBar(4); lhOstinato('Gbmaj7', 0.46, { sixteenth: true });
  chordTones('Gbmaj7', 66).slice(0, 3).forEach((m) => push(m, beat, 3.8, 'R', 0.50));
  nextBar(4);
  // 123 mp 三连音碎片（谱面 C11），左手十六分持续
  pedalBar(4); lhOstinato('Gbmaj7', 0.46, { sixteenth: true });
  ['Eb5', 'Db5', 'Bb4', 'Ab4', 'Bb4', 'Db5'].forEach((n, i) =>
    push(nameToMidi(n), beat + 2 + i / 3, 0.32, 'R', 0.44 + i * 0.01));
  push(nameToMidi('Gb4'), beat, 1.9, 'R', 0.44);
  nextBar(4);
  // 124–126 稀疏高音长音（谱面 C12–14），左手十六分持续不断
  [['Eb6', 2], ['Db6', 2]].forEach(([n, d], i) => {
    pedalBar(4); lhOstinato('Gbmaj7', 0.44, { sixteenth: true });
    push(nameToMidi(n), beat, d * 1.9, 'R', 0.48);
    if (i === 1) push(nameToMidi('Bb5'), beat + 2, 1.9, 'R', 0.44);
    nextBar(4);
  });
  pedalBar(4); lhOstinato('Ab7', 0.44, { sixteenth: true }); // 126 mf 三连音
  ['Eb5', 'Db5', 'Bb4'].forEach((n, i) =>
    push(nameToMidi(n), beat + 1 + i / 3, 0.32, 'R', 0.58));
  push(nameToMidi('F5'), beat + 2.5, 0.5, 'R', 0.56);
  push(nameToMidi('Eb5'), beat + 3, 0.9, 'R', 0.54);
  nextBar(4);
  // 127 mp 三连音碎片（谱面 C15）
  pedalBar(4); lhOstinato('Gbmaj7', 0.44, { sixteenth: true });
  ['Db5', 'Bb4', 'Ab4'].forEach((n, i) =>
    push(nameToMidi(n), beat + 1 + i / 3, 0.32, 'R', 0.44));
  push(nameToMidi('Eb5'), beat + 3, 0.9, 'R', 0.46);
  nextBar(4);
  // 128 8va 右手十六分重复和弦（谱面 C16），左手十六分持续
  pedalBar(4); lhOstinato('Gbmaj7', 0.48, { sixteenth: true });
  for (let i = 0; i < 16; i++) {
    push(nameToMidi('F6'), beat + i * 0.25, 0.23, 'R', 0.60 + (i % 4 === 0 ? 0.04 : 0));
    push(nameToMidi('Db6'), beat + i * 0.25, 0.23, 'R', 0.50);
  }
  nextBar(4);
  // 129 末和弦 mf（谱面 C17：右手 Gbmaj7 和弦 + 左手低 Gb 全音符）
  pedalEvents.push({ beat, down: true }, { beat: beat + 3.98, down: false });
  push(nameToMidi('Gb2'), beat, 4, 'L', 0.58);
  push(nameToMidi('Gb3'), beat, 4, 'L', 0.50, 0.005);
  [nameToMidi('Bb4'), nameToMidi('Db5'), nameToMidi('F5')].forEach((m, i) =>
    push(m, beat, 4, 'R', 0.58 - i * 0.02, 0.008 + i * 0.004));
  nextBar(4);

  notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
  pedalEvents.sort((a, b) => a.beat - b.beat);
  return { notes, pedalEvents, bars: bar, totalBeats: beat, barStartBeat };
}

const built = buildScore();
const barBeat = (bar1) => built.barStartBeat[bar1 - 1]; // 1 起小节 -> 起始拍

// tempoMap：谱面速度标记为锚（206/100/96/102/111/97），接缝与乐句尾
// 前后 1–2 小节渐变台阶，避免速度悬崖与段间死停顿；总时长约 284s。
function buildTempoMap() {
  const B = barBeat;
  return [
    { beat: 0, bpm: 206 },            // A 引子 ♩=206（6/4）
    { beat: B(31), bpm: 200 },        // 引子末两小节微收
    { beat: B(32), bpm: 194 },
    { beat: B(33), bpm: 97 },         // 主题 ♩=100（八分脉动与引子连续）
    { beat: B(34), bpm: 100 },
    { beat: B(48), bpm: 95 },         // 回声小节呼吸
    { beat: B(49), bpm: 100 },
    { beat: B(56), bpm: 95 },         // 桥段前呼吸
    { beat: B(57), bpm: 98 },
    { beat: B(59), bpm: 96 },         // B 桥段 ♩=96
    { beat: B(65), bpm: 99 },         // 高八度主题渐入
    { beat: B(66), bpm: 102 },        // ♩=102
    { beat: B(81), bpm: 106 },        // 高潮前推进
    { beat: B(82), bpm: 111 },        // 高潮 ♩=111
    { beat: B(111), bpm: 106 },       // 接缝前渐收
    { beat: B(112), bpm: 101 },
    { beat: B(113), bpm: 97 },        // C 尾声 ♩=97
    { beat: B(122), bpm: 94 },        // 稀疏段呼吸（左手持续不断）
    { beat: B(126), bpm: 97 },
    { beat: B(129), bpm: 90 },        // 末和弦收束
  ];
}

const SECTIONS = [
  { id: 'intro', name: { zh: '引子', en: 'Intro' }, startBar: 1, endBar: 32 },
  { id: 'theme-a', name: { zh: '主题 A', en: 'Theme A' }, startBar: 33, endBar: 58 },
  { id: 'bridge', name: { zh: '桥段', en: 'Bridge' }, startBar: 59, endBar: 64 },
  { id: 'theme-a-oct', name: { zh: '主题 A（高八度）', en: 'Theme A (octave up)' }, startBar: 65, endBar: 72 },
  { id: 'theme-build', name: { zh: '主题推进', en: 'Theme build' }, startBar: 73, endBar: 81 },
  { id: 'climax', name: { zh: '高潮', en: 'Climax' }, startBar: 82, endBar: 112 },
  { id: 'coda', name: { zh: '尾声', en: 'Coda' }, startBar: 113, endBar: 129 },
];

export const SCORE = {
  title: 'Merry Christmas, Mr. Lawrence',
  composer: 'Ryuichi Sakamoto（坂本龙一）',
  keySignature: 'Bb minor（五降号）',
  tempo: 100, // 主题基准速度 BPM（引子 206/高潮 111 等见 tempoMap，照谱面标记）
  timeSignature: [4, 4], // 主题段拍号；引子为 6/4（见 sections 拍定位）
  beatsPerBar: 4,
  tempoMap: buildTempoMap(),
  pedalEvents: built.pedalEvents,
  sections: SECTIONS.map((s) => ({
    ...s,
    startBeat: barBeat(s.startBar),
    endBeat: s.endBar < built.bars ? barBeat(s.endBar + 1) : built.totalBeats,
  })),
  notes: built.notes,
  totalBeats: built.totalBeats,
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
