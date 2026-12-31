// piano-score.js —— 网页钢琴：乐谱数据 + 键盘布局/映射预设 + 跟弹判定（纯逻辑，无 DOM 依赖）
//
// 曲目：《Merry Christmas, Mr. Lawrence》坂本龙一（1983）
// 调性依据（乐理核实）：原曲为 B♭ 小调（调号五降号），主旋律建立在
// B♭ 小调五声音阶（B♭ D♭ E♭ F A♭）上，标志性动机 E♭–F–E♭–B♭–E♭；
// 左手为德彪西式分解和弦，核心和声循环 G♭maj7 → A♭7 → B♭m7 → Fm7。
// 2026-12-31 按用户上传参考录音多方法转录逐音核对修正（只用测量数字，
// 未嵌入录音/采样）：84 小节结构对齐录音时间轴（引子三连音→主题→
// 高八度→稀疏片段→桥段→三连音回归→主题推进→高潮→尾声），约 69BPM、
// 左手三连音流动托住乐句停顿、tempo 平滑渐变无慢拍悬崖、力度弧
// 引子/主题轻→高潮强、踏板按乐句（2 小节）换、尾声保持高潮电平后
// Gbmaj7 收束；示范总时长约 289s（录音 288.7s）。录音 170s 后含
// pad/低音层，该段为音级一致的钢琴化写法（见 proactivity 报告）。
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
 * 84 小节 4/4（2026-12-31 逐音核对修正版）。结构按参考录音实测时间轴
 * 对齐（示范 0s ≈ 录音首音 1.3s）：引子三连音 16 小节 → 主题低音区
 * 5 小节 → 主题高八度 5 → 高音区稀疏主题片段 4 → 桥段 5 → 引子
 * 三连音回归 5 → 主题高八度推进 5 → 高潮 30 → 尾声 7。旧版中间段
 * （桥段+主题再现+四度和声变奏，约 118–200s）在录音中并不存在：
 * 录音 115s 桥段后 135s 三连音回归、153s 主题、170s 高潮已进入，
 * 旧版因此音调对不上且稀疏慢拍显得卡。本版据多方法转录（恒 Q 式
 * 音高显著度/onset 激活/频谱峰/色度 DTW，见 proactivity 报告）修正：
 * 主题第 3 乐句 Eb–F–Eb–Bb–Db、第 7 乐句 Eb–F–Eb–Db–Bb（旧版多
 * F–Eb 起头）、第 2/6 乐句补末尾 F、引子 Ab 为 Ab5 非 Ab6、桥段末
 * 音 Ab 非 A 还原、和声循环统一 Gb–Ab–Bbm–Fm（旧版 Dbmaj7/F7 误置）、
 * 末和弦 Gbmaj7（录音末音 Gb/F/Db）。录音 170s 后含 pad/低音层，
 * 高潮/尾声左手低音与右手八度震音为钢琴化写法，音级与录音一致，
 * 不声称逐音复刻 pad。节奏：主题/桥段左手三连音琶音持续流动，
 * tempoMap 段间平滑渐变（无单拍慢拍悬崖），每音 timing 为乐句级
 * 正弦微偏移（≤0.015 拍，无旧版 -0.03→+0.12 锯齿）。 */

const CHORDS = {
  Gbmaj7: { root: 42, iv: [0, 4, 7, 11] }, // Gb Bb Db F
  Ab7:    { root: 44, iv: [0, 4, 7, 10] }, // Ab C Eb Gb
  Bbm7:   { root: 46, iv: [0, 3, 7, 10] }, // Bb Db F Ab
  Fm7:    { root: 41, iv: [0, 3, 7, 10] }, // F Ab C Eb
  Abm7:   { root: 44, iv: [0, 3, 7, 10] }, // Ab Cb(B) Eb Gb
  F7sus:  { root: 41, iv: [0, 5, 7, 10] }, // F Bb C Eb
};
const CYCLE = ['Gbmaj7', 'Ab7', 'Bbm7', 'Fm7']; // 全曲和声循环 IV–V–vi–iii

// 主题乐句（[音名, 拍数]，合计 4 拍；动机 Eb–F–Eb–Bb–Eb）
const T1 = [['Eb4', 1], ['F4', 0.5], ['Eb4', 0.5], ['Bb3', 1], ['Eb4', 1]];
const T2 = [['Eb4', 0.5], ['F4', 0.5], ['Eb4', 0.5], ['F4', 0.5], ['Ab4', 1], ['F4', 1]];
const T3 = [['Eb4', 0.5], ['F4', 0.5], ['Eb4', 0.5], ['Bb3', 0.5], ['Db4', 2]];
const T4 = [['Db5', 1.5], ['C5', 0.5], ['Ab4', 1], ['F4', 1]]; // 高点 Db5 落回 F
const T7 = [['Eb4', 0.5], ['F4', 0.5], ['Eb4', 0.5], ['Db4', 0.5], ['Bb3', 2]];
const THEME_BARS = [T1, T2, T3, T4, T1, T2, T7]; // 7 小节（第 5 乐句同 T1）

// 桥段：Bb–Ab 摇摆，Gb 落点；末小节 Bb–Ab–Gb（录音实测，无 A 还原音）
const BRIDGE_BARS = [
  [['Bb4', 1], ['Ab4', 0.5], ['Bb4', 0.5], ['Ab4', 1], ['Bb4', 1]],
  [['Bb4', 0.5], ['Ab4', 0.5], ['Bb4', 0.5], ['Ab4', 0.5], ['Bb4', 1], ['Gb4', 1]],
  [['F4', 1], ['Eb4', 0.5], ['F4', 0.5], ['Eb4', 1], ['F4', 1]],
  [['F4', 0.5], ['Eb4', 0.5], ['F4', 0.5], ['Eb4', 0.5], ['F4', 1], ['Gb4', 1]],
  [['Bb4', 1.5], ['Ab4', 1], ['Gb4', 1.5]],
];
const BRIDGE_CHORDS = ['Abm7', 'Gbmaj7', 'Abm7', 'F7sus', 'Gbmaj7'];

// 高音区稀疏主题片段（录音 96–115s：主题碎片 + 长停顿，左手三连音托底）
const SPARSE_BARS = [
  [['Eb5', 1], ['F5', 0.5], ['Eb5', 0.5], ['Db5', 2]],
  T4,
  [['Bb4', 1], ['C5', 0.5], ['Eb5', 0.5], ['F5', 1], ['Eb5', 1]],
  [['Eb5', 2], ['Bb3', 1], ['Ab4', 1]], // 桥段引子音
];

// 引子三连音织体（每小节 12 个三连音八分；实际音高 F6/Eb6/Db6/C6 高八度，
// Bb5/Ab5 保持原位——旧版把 Ab 误升为 Ab6，录音基频为 Ab5）
const INTRO_X = ['F5', 'Eb5', 'F5', 'Bb5', 'F5', 'Eb5', 'F5', 'Eb5', 'F5', 'Ab5', 'F5', 'Eb5'];
const INTRO_Y = ['Eb5', 'Db5', 'Eb5', 'Ab5', 'Eb5', 'Db5', 'Eb5', 'Db5', 'Eb5', 'Ab5', 'Eb5', 'Db5'];
const INTRO_Z = ['Eb5', 'Db5', 'Eb5', 'Ab5', 'Eb5', 'Db5', 'C5', 'Bb4', 'C5', 'F5', 'C5', 'Bb4'];
const INTRO_CYCLE = [INTRO_X, INTRO_X, INTRO_Y, INTRO_Z]; // 4 小节一轮，和声 Gb–Ab–Bbm–Fm
const introMidi = (name) => nameToMidi(name) + (name === 'Bb5' || name === 'Ab5' ? 0 : 12);

// 高潮右手震音音高（每和弦的录音 ostinato 音级：Gb→F、Ab→Eb、Bbm→Db、Fm→C）
const CLIMAX_TONE = { Gbmaj7: 'F4', Ab7: 'Eb4', Bbm7: 'Db4', Fm7: 'C4' };

function buildScore() {
  const notes = [];
  const pedalEvents = [];
  let bar = 0; // 0 起内部计数，输出 bar = bar+1
  const round3 = (v) => Math.round(v * 1000) / 1000;
  const push = (midi, start, dur, hand, vel, timing = 0, pedal = true) => {
    notes.push({
      midi, start: round3(start), dur: round3(dur), hand,
      vel: Math.round(Math.min(1, Math.max(0, vel)) * 100) / 100,
      bar: bar + 1, timing: round3(timing), pedal,
    });
  };
  // 乐句级 rubato：正弦微偏移，句首/句尾归零、句中最大 0.015 拍，
  // 相邻音 timing 差 ≤0.01 拍，不产生 IOI 锯齿顿挫
  const phraseTiming = (i, n) => 0.015 * Math.sin(Math.PI * (i + 0.5) / n);

  function pedalBar() { // 踏板按 2 小节乐句换（近全程融合，录音实测）
    if (bar % 2 === 0) pedalEvents.push({ beat: bar * 4, down: true });
    else pedalEvents.push({ beat: bar * 4 + 3.96, down: false });
  }
  // 左手疏落琶音（引子）：四分音符 根–五–三(高)–七(高)
  function lhSparse(chordName, vel) {
    const { root, iv } = CHORDS[chordName];
    [root, root + iv[2], root + 12 + iv[1], root + 12 + iv[3]]
      .forEach((m, i) => push(m, bar * 4 + i, 1.9, 'L', vel + (i === 0 ? 0.05 : 0)));
  }
  // 左手三连音琶音（主题/桥段/稀疏段）：12 槽持续流动，托住乐句停顿不卡
  function lhTriplet(chordName, vel, { slots = 12, offset = 0 } = {}) {
    const { root, iv } = CHORDS[chordName];
    const seq = [root, root + iv[2], root + 12 + iv[1], root + iv[3],
                 root + iv[2], root + 12 + iv[1]]; // 最高约 Bb3，不盖旋律
    for (let i = 0; i < slots; i++) {
      push(seq[i % seq.length], bar * 4 + offset + i / 3, 0.34, 'L',
        vel + (i % 6 === 0 ? 0.04 : 0));
    }
  }
  // 左手高潮三连音 ostinato：根–五–根(高)–五 循环（录音低音层钢琴化）
  function lhOstinato(chordName, vel, { slots = 12, offset = 0 } = {}) {
    const { root, iv } = CHORDS[chordName];
    const seq = [root, root + iv[2], root, root + 12 + iv[1],
                 root, root + iv[3]]; // 根音加密（录音低音层）
    for (let i = 0; i < slots; i++) {
      push(seq[i % seq.length], bar * 4 + offset + i / 3, 0.34, 'L',
        vel + (i % 3 === 0 ? 0.06 : 0));
    }
  }
  // 右手旋律小节
  function melodyBar(seq, { transpose = 0, vel = 0.5 } = {}) {
    let t = bar * 4;
    seq.forEach(([name, dur], i) => {
      push(nameToMidi(name) + transpose, t, dur * 0.96, 'R',
        vel + (i === 0 ? 0.04 : 0), phraseTiming(i, seq.length));
      t += dur;
    });
  }
  // 两乐句拼一小节三连音流动（11 音占 12 槽，末音延 2 槽）
  function melodyTripletBar(names, { transpose = 0, vel = 0.55 } = {}) {
    names.forEach((name, i) => {
      const last = i === names.length - 1;
      push(nameToMidi(name) + transpose, bar * 4 + i / 3, last ? 0.64 : 0.32, 'R',
        vel + (i % 3 === 0 ? 0.05 : 0), phraseTiming(i, names.length));
    });
  }
  const namesOf = (seq) => seq.map(([n]) => n);
  function introBar(seq, chordName, rhVel, lhVel) {
    pedalBar(); lhSparse(chordName, lhVel);
    seq.forEach((name, j) => push(introMidi(name), bar * 4 + j / 3, 0.62, 'R',
      rhVel + (j % 3 === 0 ? 0.08 : 0), 0.01 * Math.sin(Math.PI * (j + 0.5) / 12)));
    bar++;
  }
  // 主题高八度 5 小节（T1 / T2+T3 / T4 / T1+T2 / T7），左手和声随乐句切换
  function themeSection(vel, lhVel, transpose) {
    const plan = [
      () => { lhTriplet('Gbmaj7', lhVel); melodyBar(T1, { transpose, vel }); },
      () => { lhTriplet('Ab7', lhVel, { slots: 6 }); lhTriplet('Bbm7', lhVel, { slots: 6, offset: 2 });
              melodyTripletBar([...namesOf(T2), ...namesOf(T3)], { transpose, vel }); },
      () => { lhTriplet('Fm7', lhVel); melodyBar(T4, { vel: vel + 0.04 }); },
      () => { lhTriplet('Gbmaj7', lhVel, { slots: 6 }); lhTriplet('Ab7', lhVel, { slots: 6, offset: 2 });
              melodyTripletBar([...namesOf(T1), ...namesOf(T2)], { transpose, vel }); },
      () => { lhTriplet('Bbm7', lhVel); melodyBar(T7, { transpose, vel }); },
    ];
    plan.forEach((fn) => { pedalBar(); fn(); bar++; });
  }
  // 高潮一小节：右手八度震音三连音（低-高-高）或高音区重复音
  // 高潮一小节含两个半小节和声（录音高潮和声节奏约 2 拍一换，
  // Gb–Ab / Bbm–Fm 交替），右手震音音高随和声切换
  function climaxBar(chordA, chordB, vel, mode) {
    pedalBar();
    [chordA, chordB].forEach((chordName, half) => {
      lhOstinato(chordName, 0.38, { slots: 6, offset: half * 2 });
      const tone = nameToMidi(CLIMAX_TONE[chordName]);
      for (let i = 0; i < 6; i++) {
        const slot = half * 6 + i;
        if (mode === 'high') { // 高音区重复音（组首重音）
          push(tone + 12, bar * 4 + slot / 3, 0.32, 'R', vel + (i % 3 === 0 ? 0.06 : -0.04));
        } else { // 八度震音：tone-12 / tone 交替（原版尾声震音写法）
          push(i % 3 === 0 ? tone - 12 : tone, bar * 4 + slot / 3, 0.32, 'R',
            vel + (i % 3 === 0 ? 0.05 : -0.03));
        }
      }
    });
    bar++;
  }
  const halfChords = (i) => [CYCLE[(2 * i) % 4], CYCLE[(2 * i + 1) % 4]];

  // 1–16 引子：三连音 4 轮（录音约 56s），力度轻起伏
  const INTRO_VEL = [0.34, 0.31, 0.28, 0.30, 0.37, 0.34, 0.30, 0.29,
                     0.36, 0.33, 0.30, 0.32, 0.41, 0.36, 0.32, 0.30];
  for (let i = 0; i < 16; i++) introBar(INTRO_CYCLE[i % 4], CYCLE[i % 4], INTRO_VEL[i], 0.15);

  // 17–21 主题 A（中音区，录音 57–73s；T2+T3、T1+T2 拼小节三连音连奏，
  // 与录音乐句压缩/停顿位置一致，左手三连音流动托底）
  themeSection(0.44, 0.17, 0);

  // 22–26 主题 A 高八度（录音 76–92s）
  themeSection(0.52, 0.19, 12);

  // 27–30 高音区稀疏主题片段（录音 96–115s 长停顿，左手托底不中断）
  SPARSE_BARS.forEach((seq, i) => {
    pedalBar(); lhTriplet(CYCLE[i % 4], 0.16); melodyBar(seq, { vel: 0.50 }); bar++;
  });

  // 31–35 桥段 B（录音 115–133s）
  BRIDGE_BARS.forEach((seq, i) => {
    pedalBar(); lhTriplet(BRIDGE_CHORDS[i], 0.20); melodyBar(seq, { vel: 0.55 }); bar++;
  });

  // 36–40 引子三连音回归（录音 135–153s，旧版此处误作主题再现慢拍）
  [INTRO_X, INTRO_X, INTRO_Y, INTRO_Z, INTRO_X].forEach((seq, i) => {
    introBar(seq, CYCLE[i % 4], 0.58 + i * 0.02, 0.22);
  });

  // 41–45 主题高八度推进（录音 153–170s，力度爬升至高潮）
  themeSection(0.66, 0.26, 12);

  // 46–75 高潮（录音 170–262s，pad/低音层钢琴化；和声循环 Gb–Ab–Bbm–Fm）
  for (let cycle = 0; cycle < 7; cycle++) {
    for (let i = 0; i < 4; i++) {
      const b = bar + 1;
      if (cycle === 3) { // 60–63 高音三连音爆发（录音 225–240s F6/Bb5/Eb6）
        introBar(INTRO_CYCLE[i], CYCLE[i], 0.88, 0.34);
      } else if (cycle === 4) { // 64–67 高潮中主题高八度（录音约 251s 主题再现）
        pedalBar(); lhOstinato(halfChords(i)[0], 0.38, { slots: 6 }); lhOstinato(halfChords(i)[1], 0.38, { slots: 6, offset: 2 });
        const seqs = [T1, null, T4, T7];
        if (seqs[i]) melodyBar(seqs[i], { transpose: i === 2 ? 0 : 12, vel: 0.86 });
        else melodyTripletBar([...namesOf(T2), ...namesOf(T3)], { transpose: 12, vel: 0.86 });
        bar++;
      } else {
        climaxBar(...halfChords(i), 0.84 + cycle * 0.015, cycle % 2 === 1 ? 'high' : 'tremolo');
      }
      void b;
    }
  }
  climaxBar('Gbmaj7', 'Ab7', 0.92, 'tremolo'); // 74
  climaxBar('Bbm7', 'Fm7', 0.92, 'high');       // 75

  // 76–84 尾声（录音 262–284s：保持高潮电平，高音 F6 碎片，末和弦收束）
  climaxBar('Gbmaj7', 'Ab7', 0.88, 'tremolo');   // 76
  climaxBar('Bbm7', 'Fm7', 0.88, 'high');       // 77
  introBar(INTRO_X, 'Gbmaj7', 0.86, 0.34); // 78 高音三连音碎片
  climaxBar('Ab7', 'Bbm7', 0.88, 'high');       // 79
  introBar(INTRO_Y, 'Bbm7', 0.86, 0.34); // 80 高音三连音碎片
  pedalBar(); lhOstinato('Fm7', 0.38, { slots: 6 }); lhOstinato('Gbmaj7', 0.38, { slots: 6, offset: 2 }); // 81 主题收束句
  melodyBar([['Eb5', 0.5], ['F5', 0.5], ['Eb5', 0.5], ['Db5', 0.5], ['Bb4', 2]], { vel: 0.86 });
  bar++;
  climaxBar('Gbmaj7', 'Ab7', 0.88, 'tremolo'); // 82
  climaxBar('Gbmaj7', 'Ab7', 0.86, 'high');       // 83 末和弦前 Gb–Ab
  // 84 末小节：Gbmaj7 长和弦（录音末音 Gb/F/Db，强收束不渐弱）
  pedalEvents.push({ beat: bar * 4, down: true }, { beat: bar * 4 + 3.98, down: false });
  push(nameToMidi('Gb2'), bar * 4, 4, 'L', 0.82);
  push(nameToMidi('Db3'), bar * 4, 4, 'L', 0.70, 0.005);
  push(nameToMidi('Bb3'), bar * 4, 4, 'R', 0.78, 0.01);
  push(nameToMidi('Db4'), bar * 4, 4, 'R', 0.80, 0.012);
  push(nameToMidi('F4'), bar * 4, 4, 'R', 0.85, 0.014);
  push(nameToMidi('Bb4'), bar * 4, 4, 'R', 0.82, 0.015);
  bar++;

  notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
  return { notes, pedalEvents, bars: bar };
}

const built = buildScore();

// tempoMap：段速度锚点 + 段间 16 拍线性渐变（每 4 拍一档），
// 无单拍慢拍悬崖；总时长约 289s（录音 288.7s，首音偏移 1.3s）。
function buildTempoMap() {
  const anchors = [ // [起始拍, bpm] 段落：引子/主题/高八度/稀疏/桥段/回归/推进/高潮/尾声
    [0, 69], [64, 63], [84, 70], [104, 46], [120, 54],
    [140, 68], [160, 71], [180, 78], [300, 79],
  ];
  const bpmAt = (beat) => {
    for (let i = 0; i < anchors.length; i++) {
      const [b0, v0] = anchors[i];
      const next = anchors[i + 1];
      if (!next) return v0;
      const [b1, v1] = next;
      if (beat < b1 - 8) return v0;
      if (beat < b1 + 8) return v0 + (v1 - v0) * (beat - (b1 - 8)) / 16;
    }
    return anchors.at(-1)[1];
  };
  const map = [];
  for (let beat = 0; beat < 336; beat += 4) {
    map.push({ beat, bpm: Math.round(bpmAt(beat) * 10) / 10 });
  }
  return map;
}

export const SCORE = {
  title: 'Merry Christmas, Mr. Lawrence',
  composer: 'Ryuichi Sakamoto（坂本龙一）',
  keySignature: 'Bb minor（五降号）',
  tempo: 69, // 基准速度 BPM（录音引子三连音 IOI 0.29s → 拍 0.87s），呼吸见 tempoMap
  timeSignature: [4, 4],
  beatsPerBar: 4,
  tempoMap: buildTempoMap(),
  pedalEvents: built.pedalEvents,
  sections: [
    { id: 'intro', name: { zh: '引子', en: 'Intro' }, startBar: 1, endBar: 16 },
    { id: 'theme-a', name: { zh: '主题 A', en: 'Theme A' }, startBar: 17, endBar: 21 },
    { id: 'theme-a-oct', name: { zh: '主题 A（高八度）', en: 'Theme A (octave up)' }, startBar: 22, endBar: 26 },
    { id: 'theme-sparse', name: { zh: '主题片段', en: 'Theme fragments' }, startBar: 27, endBar: 30 },
    { id: 'bridge', name: { zh: '桥段', en: 'Bridge' }, startBar: 31, endBar: 35 },
    { id: 'intro-return', name: { zh: '引子回归', en: 'Intro return' }, startBar: 36, endBar: 40 },
    { id: 'theme-build', name: { zh: '主题推进', en: 'Theme build' }, startBar: 41, endBar: 45 },
    { id: 'climax', name: { zh: '高潮', en: 'Climax' }, startBar: 46, endBar: 75 },
    { id: 'coda', name: { zh: '尾声', en: 'Coda' }, startBar: 76, endBar: 84 },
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
