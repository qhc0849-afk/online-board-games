// piano.js —— 网页钢琴 UI：电脑键盘图 / 控制区 / 示范与跟弹教学 / 88 键钢琴 / 音柱。
// 乐谱与音频来自并行模块（契约）：
//   piano-score.js: KEY_LAYOUT, PRESETS, SCORE, midiToName, nameToMidi,
//                   createFollowState, followAdvance
//   piano-audio.js: createPianoAudio() -> { resume, noteOn, noteOff,
//                   setVolume, setReverb, setPedal, allNotesOff, analyser }
// 本文件对契约数据的具体形状做防御式归一化（字段别名/容器形态都兼容），
// 归一化失败时用内置兜底布局/预设/小曲，保证页面永远可弹。
import {
  KEY_LAYOUT, PRESETS, SCORE, midiToName, nameToMidi,
  createFollowState, followAdvance,
} from './piano-score.js?v=20261231a';
import { createPianoAudio } from './piano-audio.js?v=20261231a';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const hasCJK = (s) => /[㐀-鿿]/.test(String(s || ''));

/* ================= 文案 ================= */
const DICT = {
  backHome: { zh: '‹ 首页', en: '‹ Home' },
  title: { zh: '网页钢琴', en: 'Web Piano' },
  subtitle: { zh: '电脑键盘 · 88 键 · 跟弹教学', en: 'Computer keyboard · 88 keys · Follow-along lessons' },
  kbTitle: { zh: '电脑键盘', en: 'Computer Keyboard' },
  kbHint: { zh: '直接敲键盘就能弹，按住 Shift 升半音', en: 'Just type to play — hold Shift for a semitone up' },
  leftHand: { zh: '左手', en: 'Left hand' },
  rightHand: { zh: '右手', en: 'Right hand' },
  bothHands: { zh: '双手', en: 'Both hands' },
  ctlTitle: { zh: '键位与音色', en: 'Keys & Sound' },
  editLead: { zh: '你可以', en: 'You can' },
  edit: { zh: '编辑', en: 'Edit' },
  editDone: { zh: '完成编辑', en: 'Done editing' },
  editTrail: { zh: '上面的映射', en: 'the mapping above' },
  restorePreset: { zh: '恢复当前预设', en: 'Restore preset' },
  editPickKey: { zh: '先点一个电脑键', en: 'Pick a computer key first' },
  editThen: { zh: '然后点下方钢琴键，或用这里选音：', en: 'then click a piano key below, or pick a note here:' },
  octave: { zh: '八度', en: 'Octave' },
  clearKey: { zh: '清除此键', en: 'Clear this key' },
  saveLead: { zh: '或者用', en: 'Or use' },
  saveNamePh: { zh: '未命名的存档', en: 'Untitled save' },
  saveAs: { zh: '作为名称', en: 'as the name,' },
  save: { zh: '保存', en: 'Save' },
  saveToLocal: { zh: '到下方本地存档，也可以', en: 'to local saves below; or' },
  exportXkmp: { zh: '另存为', en: 'Export' },
  exportTrail: { zh: '本地 .xkmp 文件，还可以', en: 'a local .xkmp file; or' },
  importXkmp: { zh: '读取', en: 'Load' },
  importTrail: { zh: '本地保存的 .xkmp 文件。', en: 'a saved .xkmp file.' },
  localSaves: { zh: '本地存档', en: 'Local saves' },
  noSaves: { zh: '本地暂无配置存档', en: 'No saved configurations yet' },
  load: { zh: '载入', en: 'Load' },
  del: { zh: '删除', en: 'Delete' },
  keysCount: { zh: '{n} 个键', en: '{n} keys' },
  presetsTitle: { zh: '系统默认键盘配置：', en: 'Built-in keyboard layouts:' },
  use: { zh: '使用', en: 'Use' },
  inUse: { zh: '使用中', en: 'In use' },
  volume: { zh: '音量', en: 'Volume' },
  reverb: { zh: '混响', en: 'Reverb' },
  pedal: { zh: '延音踏板', en: 'Sustain pedal' },
  spacePedal: { zh: '空格作踏板（开启时空格不弹音）', en: 'Space bar as pedal (Space will not play a note)' },
  lessonTitle: { zh: '示范与跟弹', en: 'Demo & Follow-Along' },
  playDemo: { zh: '▶ 示范播放', en: '▶ Play demo' },
  pauseDemo: { zh: '⏸ 暂停', en: '⏸ Pause' },
  resumeDemo: { zh: '▶ 继续', en: '▶ Resume' },
  stop: { zh: '停止', en: 'Stop' },
  section: { zh: '分段', en: 'Section' },
  wholePiece: { zh: '全曲', en: 'Whole piece' },
  sectionN: { zh: '第 {n} 段', en: 'Section {n}' },
  loop: { zh: '循环本段', en: 'Loop section' },
  hand: { zh: '手', en: 'Hand' },
  followOff: { zh: '跟弹模式：关', en: 'Follow-along: Off' },
  followOn: { zh: '跟弹模式：开', en: 'Follow-along: On' },
  followRestart: { zh: '从本段重来', en: 'Restart section' },
  metronome: { zh: '节拍器', en: 'Metronome' },
  countIn: { zh: '预备拍', en: 'Count-in' },
  nowPlaying: { zh: '当前', en: 'Now' },
  pianoTitle: { zh: '钢琴键盘 · 88 键', en: 'Piano · 88 keys' },
  centerC: { zh: '定位中央 C', en: 'Go to Middle C' },
  middleC: { zh: '中央C', en: 'Middle C' },
  demoPiece: { zh: '示范曲', en: 'Demo piece' },
  // 动态提示
  editModeOn: { zh: '编辑模式：点一个电脑键选中，再点钢琴键完成映射。', en: 'Edit mode: click a computer key, then a piano key to map it.' },
  editModeOff: { zh: '已退出编辑模式，映射已保存到本机。', en: 'Edit mode off. Mapping saved on this device.' },
  selectedKey: { zh: '已选中 {label}（{code}）{cur}', en: 'Selected {label} ({code}){cur}' },
  currently: { zh: '，当前 = {note}', en: ', currently = {note}' },
  currentlyNone: { zh: '，当前未映射', en: ', currently unmapped' },
  mappedOk: { zh: '{label} 已映射为 {note}', en: '{label} is now {note}' },
  clearedOk: { zh: '{label} 的映射已清除', en: 'Mapping cleared for {label}' },
  pickKeyFirst: { zh: '先在上方点一个电脑键。', en: 'Pick a computer key above first.' },
  presetApplied: { zh: '已切换到「{name}」', en: 'Switched to “{name}”' },
  presetRestored: { zh: '已恢复当前预设的默认映射', en: 'Preset mapping restored' },
  savedLocal: { zh: '已保存到本地存档「{name}」', en: 'Saved locally as “{name}”' },
  loadedSave: { zh: '已载入存档「{name}」', en: 'Loaded save “{name}”' },
  deletedSave: { zh: '已删除存档「{name}」', en: 'Deleted save “{name}”' },
  exported: { zh: '已导出 {name}.xkmp', en: 'Exported {name}.xkmp' },
  imported: { zh: '已读取映射文件，共 {n} 个键', en: 'Mapping file loaded: {n} keys' },
  importBad: { zh: '读取失败：这不是有效的 .xkmp 映射文件。', en: 'Load failed: not a valid .xkmp mapping file.' },
  untitled: { zh: '未命名的存档', en: 'Untitled save' },
  customMap: { zh: '自定义映射', en: 'Custom mapping' },
  countInMsg: { zh: '预备拍…', en: 'Count-in…' },
  demoPlaying: { zh: '示范演奏中，亮起的键就是正在弹的音。', en: 'Demo playing — lit keys are the notes you hear.' },
  demoPaused: { zh: '示范已暂停。', en: 'Demo paused.' },
  demoDone: { zh: '示范演奏结束。', en: 'Demo finished.' },
  followStart: { zh: '跟弹开始：弹亮起的键（青=左手，橙=右手）。', en: 'Follow along: play the lit keys (teal = left, orange = right).' },
  followNext: { zh: '很好，继续下一个：{notes}', en: 'Nice — next: {notes}' },
  followWrong: { zh: '这个音不对，再看看亮起的键：{notes}', en: 'Not that one — look at the lit keys: {notes}' },
  followDone: { zh: '本段跟弹完成，弹得漂亮！', en: 'Section complete — beautifully played!' },
  shiftHint: { zh: '（带 ⇧ 的键要按住 Shift 一起敲）', en: ' (keys marked ⇧ need Shift held down)' },
  phraseLabel: { zh: '{section} · 第 {bar} 小节 · 第 {beat} 拍', en: '{section} · Bar {bar} · Beat {beat}' },
  themeToLight: { zh: '切换到亮色（浅木）', en: 'Switch to light (pale wood)' },
  themeToDark: { zh: '切换到暗色（舞台）', en: 'Switch to dark (stage)' },
  presetStandard: { zh: '标准白键（字母键位）', en: 'Standard White Keys (letters)' },
  presetStandardDesc: { zh: '字母行按 C 大调白键从低到高排布，数字行与小键盘作高音区辅助；按住 Shift 可升半音弹黑键。', en: 'Letter rows run up the C-major white keys, with the number row and numpad helping up high. Hold Shift to raise a semitone for black keys.' },
  presetChromatic: { zh: '完整半音（含黑键）', en: 'Full Chromatic (with black keys)' },
  presetChromaticDesc: { zh: '相邻键位连续半音排列，像真钢琴一样黑白键齐全，适合弹带升降号的曲子。', en: 'Neighbouring keys step by semitones, black and white keys all present — good for pieces with sharps and flats.' },
  presetJianpu: { zh: '数字简谱（1–7）', en: 'Numbered Notation (1–7)' },
  presetJianpuDesc: { zh: '数字 1–7 对应中音区 do–si，8/9/0 接高音，字母行为低八度白键；按住 Shift 弹黑键。', en: 'Digits 1–7 are do–si in the middle register, 8/9/0 continue upward, letter rows cover the low octave. Hold Shift for black keys.' },
};
const FAQ = [
  {
    q: { zh: '怎么用电脑键盘弹？', en: 'How do I play with the computer keyboard?' },
    a: { zh: '直接敲键盘就行：上方键盘图里白色的键都已映射成音，键帽下方蓝字就是音名。鼠标或手指点下方钢琴键也可以弹，多键同时按就是和弦。', en: 'Just type: white keys in the keyboard map above are mapped to notes, with the note name in blue under each keycap. You can also click or tap the piano keys below; several keys at once make a chord.' },
  },
  {
    q: { zh: '黑键怎么弹？Shift 是干什么的？', en: 'How do I play black keys? What does Shift do?' },
    a: { zh: '两种办法：换「完整半音」预设，黑键有自己的键位；或者在任何预设下按住 Shift 再敲键，音会升半音，正好落到相邻的黑键上。', en: 'Two ways: switch to the Full Chromatic preset where black keys have their own keys, or hold Shift while pressing any mapped key to raise it a semitone onto the neighbouring black key.' },
  },
  {
    q: { zh: '空格键到底是弹音还是踏板？', en: 'Is the space bar a note or the pedal?' },
    a: { zh: '默认空格作延音踏板：按住空格，松开琴键声音也会延续。想让空格弹它映射的音，关掉「空格作踏板」开关即可。踏板也可以点「延音踏板」按钮锁定。', en: 'By default Space is the sustain pedal: hold it and notes ring on after you release the keys. Turn off “Space bar as pedal” if you want Space to play its mapped note instead. The pedal button also latches the pedal on.' },
  },
  {
    q: { zh: '键位能自己改吗？.xkmp 是什么？', en: 'Can I remap keys? What is an .xkmp file?' },
    a: { zh: '点「编辑」后，先点一个电脑键，再点下方钢琴键（或选音名）就完成映射；也能清除单键、恢复预设。改好的映射会自动存本机，还能命名保存多份，或「另存为」.xkmp 文件带走、分享给朋友再「读取」回来。', en: 'Click Edit, pick a computer key, then click a piano key (or choose a note name). You can clear single keys or restore a preset. Your mapping is saved on this device automatically; you can also keep named saves, or export an .xkmp file to carry or share and load it back later.' },
  },
  {
    q: { zh: '跟弹教学怎么用？', en: 'How does follow-along work?' },
    a: { zh: '打开「跟弹模式」，下一步要弹的键会在电脑键盘图和钢琴上同时亮起：青色是左手、橙色是右手。可以只练一只手、只练某一段，速度先听示范再跟。弹错只会轻轻提示，不扣分。', en: 'Turn on Follow-along and the next keys light up on both the keyboard map and the piano: teal for the left hand, orange for the right. Practise one hand or one section at a time; wrong notes only get a gentle nudge, never a penalty.' },
  },
  {
    q: { zh: '手机上能弹吗？', en: 'Can I play on a phone?' },
    a: { zh: '能。钢琴键盘可以横向滑动，点「定位中央 C」回到中间；手指点按、滑动（刮奏）和多指和弦都支持。电脑键盘图在小屏幕上同样可以横滑查看。', en: 'Yes. Swipe the piano sideways and tap “Go to Middle C” to recentre; taps, glissando slides and multi-finger chords all work. The keyboard map also scrolls sideways on small screens.' },
  },
];

let lang = document.documentElement.dataset.lang === 'en' ? 'en' : 'zh';
const t = (key, vars) => {
  const e = DICT[key];
  let s = e ? (e[lang] || e.zh || key) : key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split('{' + k + '}').join(String(v));
  return s;
};

/* ================= 音名工具（优先契约函数，兜底自算） ================= */
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function noteName(midi) {
  try {
    const n = midiToName(midi);
    if (typeof n === 'string' && n) return n;
  } catch (e) { /* 用兜底 */ }
  return NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
}
function parseNote(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v);
  if (isObj(v)) return parseNote(v.midi ?? v.note ?? v.pitch ?? v.value);
  if (typeof v === 'string') {
    const s = v.trim();
    if (/^-?\d+$/.test(s)) return parseInt(s, 10);
    try {
      const m = nameToMidi(s);
      if (typeof m === 'number' && Number.isFinite(m)) return Math.round(m);
    } catch (e) { /* 用兜底 */ }
    const mm = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(s);
    if (mm) {
      const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[mm[1].toUpperCase()];
      const acc = mm[2] === '#' ? 1 : mm[2] === 'b' ? -1 : 0;
      return base + acc + (parseInt(mm[3], 10) + 1) * 12;
    }
  }
  return null;
}
const isBlack = (midi) => [1, 3, 6, 8, 10].includes(((midi % 12) + 12) % 12);

/* ================= 兜底布局/预设（契约数据为空时） ================= */
function fallbackLayout() {
  const K = (code, label, w = 1) => ({ code, label, w });
  const G = (w = 0.45) => ({ gap: true, w });
  return [
    [K('Backquote', '~'), K('Digit1', '1'), K('Digit2', '2'), K('Digit3', '3'), K('Digit4', '4'), K('Digit5', '5'), K('Digit6', '6'), K('Digit7', '7'), K('Digit8', '8'), K('Digit9', '9'), K('Digit0', '0'), K('Minus', '-'), K('Equal', '='), K('Backspace', 'Backspace', 2), G(), K('Insert', 'Insert'), K('Home', 'Home'), K('PageUp', 'PgU'), G(), K('NumLock', 'Num'), K('NumpadDivide', '/'), K('NumpadMultiply', '*'), K('NumpadSubtract', '-')],
    [K('Tab', 'Tab', 1.5), K('KeyQ', 'Q'), K('KeyW', 'W'), K('KeyE', 'E'), K('KeyR', 'R'), K('KeyT', 'T'), K('KeyY', 'Y'), K('KeyU', 'U'), K('KeyI', 'I'), K('KeyO', 'O'), K('KeyP', 'P'), K('BracketLeft', '{'), K('BracketRight', '}'), K('Backslash', '\\', 1.5), G(), K('Delete', 'Del'), K('End', 'End'), K('PageDown', 'PgD'), G(), K('Numpad7', '7'), K('Numpad8', '8'), K('Numpad9', '9'), K('NumpadAdd', '+')],
    [K('CapsLock', 'Caps Lock', 1.75), K('KeyA', 'A'), K('KeyS', 'S'), K('KeyD', 'D'), K('KeyF', 'F'), K('KeyG', 'G'), K('KeyH', 'H'), K('KeyJ', 'J'), K('KeyK', 'K'), K('KeyL', 'L'), K('Semicolon', ';'), K('Quote', '"'), K('Enter', 'Enter', 2.25), G(3.9), K('Numpad4', '4'), K('Numpad5', '5'), K('Numpad6', '6'), K('NumpadEnter', 'Enter')],
    [K('ShiftLeft', 'Shift', 2.25), K('KeyZ', 'Z'), K('KeyX', 'X'), K('KeyC', 'C'), K('KeyV', 'V'), K('KeyB', 'B'), K('KeyN', 'N'), K('KeyM', 'M'), K('Comma', '<'), K('Period', '>'), K('Slash', '?'), K('ShiftRight', 'Shift', 2.75), G(), K('__gap1', '', 1), K('ArrowUp', '↑'), K('__gap2', '', 1), G(), K('Numpad1', '1'), K('Numpad2', '2'), K('Numpad3', '3'), K('__gap3', '', 1)],
    [K('ControlLeft', 'Ctrl', 1.25), K('MetaLeft', 'Win', 1.25), K('AltLeft', 'Alt', 1.25), K('Space', 'Space', 6.25), K('AltRight', 'Alt', 1.25), K('MetaRight', 'Opt', 1.25), K('ControlRight', 'Ctrl', 1.25), G(), K('ArrowLeft', '←'), K('ArrowDown', '↓'), K('ArrowRight', '→'), G(), K('Numpad0', '0', 2), K('NumpadDecimal', '.'), K('__gap4', '', 1)],
  ];
}
function whiteRun(codes, startMidi) {
  const map = {};
  let m = startMidi;
  for (const c of codes) { while (isBlack(m)) m++; map[c] = m; m++; }
  return map;
}
function fallbackPresets() {
  const std = Object.assign(
    whiteRun(['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'], 48),
    whiteRun(['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote'], 60),
    whiteRun(['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP', 'BracketLeft', 'BracketRight', 'Backslash'], 72),
    whiteRun(['Backquote', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal', 'Backspace'], 84),
    { Space: 60, ArrowLeft: 64, ArrowDown: 65, ArrowUp: 62, ArrowRight: 67,
      Numpad0: 69, Numpad1: 72, Numpad2: 74, Numpad3: 76, Numpad4: 77, Numpad5: 79,
      Numpad6: 81, Numpad7: 83, Numpad8: 84, Numpad9: 86, NumpadAdd: 88,
      NumpadDivide: 89, NumpadMultiply: 91, NumpadSubtract: 93, NumpadDecimal: 83 },
  );
  const chroma = {};
  ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM', 'Comma', 'KeyL', 'Period', 'Semicolon', 'Slash']
    .forEach((c, i) => { chroma[c] = 48 + i; });
  ['KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU', 'KeyI', 'Digit9', 'KeyO', 'Digit0', 'KeyP']
    .forEach((c, i) => { chroma[c] = 60 + i; });
  const jianpu = Object.assign(
    whiteRun(['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ'], 48),
    whiteRun(['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM'], 36),
    { Digit1: 60, Digit2: 62, Digit3: 64, Digit4: 65, Digit5: 67, Digit6: 69, Digit7: 71,
      Digit8: 72, Digit9: 74, Digit0: 76, Space: 60 },
  );
  return [
    { id: 'standard', kind: 'standard', map: std },
    { id: 'chromatic', kind: 'chromatic', map: chroma },
    { id: 'jianpu', kind: 'jianpu', map: jianpu },
  ];
}

/* ================= 契约数据归一化 ================= */
function normKey(k) {
  if (typeof k === 'string') return { code: k, label: k.replace(/^Key/, '').replace(/^Digit/, ''), w: 1 };
  if (!isObj(k)) return null;
  if (k.gap || k.spacer || k.empty) return { gap: true, w: Number(k.w ?? k.width ?? k.units) || 0.45 };
  const code = k.code ?? k.id ?? k.key ?? k.name;
  if (!code) return null;
  return {
    code: String(code),
    label: String(k.label ?? k.text ?? k.display ?? String(code).replace(/^Key/, '').replace(/^Digit/, '')),
    w: Number(k.w ?? k.width ?? k.units ?? k.span) || 1,
    h: Number(k.h ?? k.height) || 1,
    row: k.row, col: k.col ?? k.x, x: Number(k.x),
  };
}
function normLayout(raw) {
  // 统一成扁平键表 [{code,label,row,x,w,h}]，渲染时按 x/row 绝对定位
  let flat = null;
  if (Array.isArray(raw) && raw.length && !Array.isArray(raw[0])) {
    flat = raw.map(normKey).filter((k) => k && !k.gap);
    if (flat.some((k) => !Number.isFinite(k.x))) {
      // 无 x 坐标：按 row 分组、行内顺序累加
      const cursor = {};
      for (const k of flat) {
        const r = Number(k.row ?? 0) || 0;
        k.row = r;
        k.x = cursor[r] || 0;
        cursor[r] = k.x + k.w;
      }
    } else {
      for (const k of flat) k.row = Number(k.row ?? 0) || 0;
    }
  } else {
    let rows = null;
    if (Array.isArray(raw) && raw.length && Array.isArray(raw[0])) rows = raw;
    else if (isObj(raw) && Array.isArray(raw.rows)) rows = raw.rows;
    else if (isObj(raw) && Array.isArray(raw.keys)) rows = [raw.keys];
    if (rows) {
      flat = [];
      rows.forEach((row, r) => {
        const list = Array.isArray(row) ? row : (row.keys || row.items || []);
        let x = 0;
        for (const item of list) {
          const k = normKey(item);
          if (!k) continue;
          if (k.gap || /^__gap/.test(k.code || '')) { x += k.w || 0.45; continue; }
          k.row = r; k.x = x; x += k.w;
          flat.push(k);
        }
      });
    }
  }
  return flat && flat.length ? flat : null;
}
function normMap(raw) {
  const map = {};
  if (!raw) return map;
  const entries = Array.isArray(raw)
    ? raw.map((e) => Array.isArray(e) ? e : [e && (e.code ?? e.key ?? e.id), e && (e.midi ?? e.note ?? e.pitch ?? e.value)])
    : Object.entries(raw);
  for (const [code, v] of entries) {
    if (!code) continue;
    const midi = parseNote(v);
    if (midi != null && midi >= 12 && midi <= 120) map[String(code)] = midi;
  }
  return map;
}
function presetKind(id, name) {
  const s = (String(id || '') + ' ' + String(name || '')).toLowerCase();
  if (/chroma|semitone|full|半音|完整|黑键/.test(s)) return 'chromatic';
  if (/jianpu|number|digit|简谱|数字/.test(s)) return 'jianpu';
  return 'standard';
}
function normPresets(raw) {
  let list = [];
  if (Array.isArray(raw)) list = raw;
  else if (isObj(raw)) list = Object.entries(raw).map(([id, v]) => isObj(v) ? { id, ...v } : { id, map: v });
  const out = [];
  for (const p of list) {
    if (!isObj(p)) continue;
    const map = normMap(p.map ?? p.mapping ?? p.keys ?? p.bindings ?? p.notes);
    if (!Object.keys(map).length) continue;
    const rawName = typeof p.name === 'string' ? p.name
      : (p.name && (p.name[lang] || p.name.zh || p.name.en)) || p.title || p.id || '';
    out.push({
      id: String(p.id ?? p.key ?? rawName ?? ('preset' + out.length)),
      kind: presetKind(p.id ?? p.key, rawName),
      rawName: String(rawName || ''),
      nameZh: isObj(p.name) ? p.name.zh : (typeof p.name === 'string' ? p.name : ''),
      nameEn: isObj(p.name) ? p.name.en : '',
      descZh: isObj(p.desc) ? p.desc.zh : (typeof p.desc === 'string' ? p.desc : ''),
      descEn: isObj(p.desc) ? p.desc.en : '',
      map,
    });
  }
  // 保证三张预设卡齐全：契约缺哪种就用兜底补哪种
  const fb = fallbackPresets();
  for (const f of fb) if (!out.some((p) => p.kind === f.kind)) out.push(f);
  const order = { standard: 0, chromatic: 1, jianpu: 2 };
  out.sort((a, b) => order[a.kind] - order[b.kind]);
  return out.slice(0, 3);
}
function normHand(v) {
  const s = String(v ?? '').toLowerCase();
  if (s === 'l' || s === 'left' || s === 'lh' || s === '左' || s === '左手') return 'left';
  if (s === 'r' || s === 'right' || s === 'rh' || s === '右' || s === '右手') return 'right';
  return null; // 未知/双手，稍后按音高分
}
function normScore(raw) {
  const fbNotes = [
    // 兜底小曲（原创练习句），仅契约乐谱为空时用
    [72, 0, 1, 'right'], [76, 1, 1, 'right'], [79, 2, 1, 'right'], [76, 3, 1, 'right'],
    [77, 4, 1, 'right'], [76, 5, 1, 'right'], [74, 6, 1, 'right'], [72, 7, 1, 'right'],
    [48, 0, 4, 'left'], [55, 4, 4, 'left'], [53, 8, 4, 'left'], [48, 12, 4, 'left'],
    [74, 8, 1, 'right'], [79, 9, 1, 'right'], [81, 10, 1, 'right'], [79, 11, 1, 'right'],
    [76, 12, 2, 'right'], [72, 14, 2, 'right'],
  ].map(([midi, start, dur, hand]) => ({ midi, start, dur, hand, vel: 0.8 }));
  if (!isObj(raw) && !Array.isArray(raw)) {
    return { title: '', titleEn: '', notes: fbNotes, tempoMap: [{ beat: 0, bpm: 92 }], pedals: [], sections: [], beatsPerBar: 4 };
  }
  const src = Array.isArray(raw) ? { notes: raw } : raw;
  const rawNotes = src.notes ?? src.events ?? src.melody ?? [];
  const notes = [];
  for (const n of Array.isArray(rawNotes) ? rawNotes : []) {
    if (!isObj(n)) continue;
    const midi = parseNote(n.midi ?? n.note ?? n.pitch ?? n.key);
    if (midi == null) continue;
    let start = Number(n.start ?? n.beat ?? n.onset ?? n.pos ?? n.time ?? 0);
    let dur = Number(n.dur ?? n.duration ?? n.length ?? n.len ?? 1);
    if (!Number.isFinite(start)) start = 0;
    if (!Number.isFinite(dur) || dur <= 0) dur = 1;
    let vel = Number(n.vel ?? n.velocity ?? n.volume ?? 0.8);
    if (vel > 1.5) vel /= 127;
    notes.push({
      midi, start, dur,
      hand: normHand(n.hand ?? n.side ?? n.staff) || (midi < 60 ? 'left' : 'right'),
      vel: clamp(Number.isFinite(vel) ? vel : 0.8, 0.05, 1),
      timing: Number(n.timing) || 0,
      bar: Number(n.bar ?? n.measure ?? NaN),
    });
  }
  notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
  let tempoMap = [];
  const rawTempo = src.tempoMap ?? src.tempos ?? src.tempoChanges;
  if (Array.isArray(rawTempo)) {
    tempoMap = rawTempo.map((e) => isObj(e)
      ? { beat: Number(e.beat ?? e.start ?? e.time ?? e.pos ?? 0) || 0, bpm: Number(e.bpm ?? e.tempo ?? e.value) || 90 }
      : { beat: 0, bpm: Number(e) || 90 }).filter((e) => e.bpm > 20 && e.bpm < 400);
  }
  if (!tempoMap.length) tempoMap = [{ beat: 0, bpm: Number(src.bpm ?? src.tempo) || 92 }];
  tempoMap.sort((a, b) => a.beat - b.beat);
  if (tempoMap[0].beat > 0) tempoMap.unshift({ beat: 0, bpm: tempoMap[0].bpm });
  const pedals = [];
  const rawPedals = src.pedals ?? src.pedalEvents ?? src.pedal ?? [];
  if (Array.isArray(rawPedals)) {
    for (const p of rawPedals) {
      if (!isObj(p)) continue;
      const beat = Number(p.beat ?? p.start ?? p.time ?? p.pos ?? NaN);
      if (!Number.isFinite(beat)) continue;
      const down = p.down ?? p.on ?? p.value ?? p.state;
      pedals.push({ beat, down: down === true || down === 1 || down === 'down' || down === 'on' });
    }
  }
  pedals.sort((a, b) => a.beat - b.beat);
  const sections = [];
  const rawSections = src.sections ?? src.phrases ?? src.parts ?? [];
  if (Array.isArray(rawSections)) {
    for (const s of rawSections) {
      if (!isObj(s)) continue;
      const bpb = Number(src.beatsPerBar) || 4;
      let start = Number(s.startBeat ?? s.start ?? s.from ?? s.begin ?? NaN);
      let end = Number(s.endBeat ?? s.end ?? s.to ?? NaN);
      if (!Number.isFinite(start) && Number.isFinite(Number(s.startBar))) start = (Number(s.startBar) - 1) * bpb;
      if (!Number.isFinite(end) && Number.isFinite(Number(s.endBar))) end = Number(s.endBar) * bpb;
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      const nameObj = isObj(s.name) ? s.name : (isObj(s.title) ? s.title : null);
      sections.push({
        name: String(nameObj ? (nameObj.zh || '') : (s.name ?? s.title ?? '')),
        nameEn: String(nameObj ? (nameObj.en || '') : (s.nameEn ?? s.titleEn ?? '')),
        start, end,
      });
    }
  }
  sections.sort((a, b) => a.start - b.start);
  const titleObj = isObj(src.title) ? src.title : null;
  return {
    title: String(titleObj ? (titleObj.zh || titleObj.en || '') : (src.title ?? src.name ?? '')),
    titleEn: String(src.titleEn ?? src.nameEn ?? (titleObj ? (titleObj.en || '') : '')),
    notes: notes.length ? notes : fbNotes,
    tempoMap, pedals, sections,
    beatsPerBar: Number(src.beatsPerBar ?? src.timeSignature?.[0] ?? src.meter) || 4,
  };
}

const LAYOUT = normLayout(KEY_LAYOUT) || normLayout(fallbackLayout());
const PRESET_LIST = normPresets(PRESETS);
const PIECE = normScore(SCORE);
const TOTAL_BEATS = Math.max(1, Number(SCORE && SCORE.totalBeats) || 0, ...PIECE.notes.map((n) => n.start + n.dur));
if (!PIECE.sections.length) {
  const chunk = PIECE.beatsPerBar * 4;
  for (let s = 0, i = 0; s < TOTAL_BEATS; s += chunk, i++) {
    PIECE.sections.push({ name: '', nameEn: '', start: s, end: Math.min(TOTAL_BEATS, s + chunk), auto: i });
  }
}
function sectionName(sec, idx) {
  if (lang === 'en') {
    if (sec.nameEn) return sec.nameEn;
    if (sec.name && !hasCJK(sec.name)) return sec.name;
  } else if (sec.name) return sec.name;
  return t('sectionN', { n: idx + 1 });
}
function presetName(p) {
  const fromModule = lang === 'en' ? p.nameEn : p.nameZh;
  if (fromModule && (lang === 'zh' || !hasCJK(fromModule))) {
    // 模块名较短，补上任务要求的括注
    if (p.kind === 'standard') return lang === 'en' ? fromModule : '标准白键（字母键位）';
    if (p.kind === 'chromatic') return lang === 'en' ? fromModule : '完整半音（含黑键）';
    return lang === 'en' ? fromModule : '数字简谱（1–7）';
  }
  if (p.kind === 'standard') return t('presetStandard');
  if (p.kind === 'chromatic') return t('presetChromatic');
  return t('presetJianpu');
}
function presetDesc(p) {
  const fromModule = lang === 'en' ? p.descEn : p.descZh;
  if (fromModule && (lang === 'zh' || !hasCJK(fromModule))) return fromModule;
  if (p.kind === 'standard') return t('presetStandardDesc');
  if (p.kind === 'chromatic') return t('presetChromaticDesc');
  return t('presetJianpuDesc');
}

/* ================= 状态 ================= */
const state = {
  theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
  edit: false,
  selectedCode: null,
  presetId: PRESET_LIST[0].id,
  map: { ...PRESET_LIST[0].map },
  volume: 0.8, reverb: 0.35,
  pedalLatch: false, pedalSpace: false, spacePedalMode: true, pedalDemo: false,
  speed: 1, sectionIdx: -1, // -1 = 全曲
  hand: 'both', follow: false, metronome: false, countIn: false,
};
const sectionRange = () => state.sectionIdx >= 0 && PIECE.sections[state.sectionIdx]
  ? PIECE.sections[state.sectionIdx]
  : { start: 0, end: TOTAL_BEATS };

/* ================= 音频（首次交互才建） ================= */
let audio = null;
let audioPromise = null;
function ensureAudio() {
  if (audio) { try { audio.resume && audio.resume(); } catch (e) {} return Promise.resolve(audio); }
  if (!audioPromise) {
    audioPromise = Promise.resolve()
      .then(() => createPianoAudio())
      .then((a) => {
        audio = a || {};
        try { audio.resume && audio.resume(); } catch (e) {}
        try { audio.setVolume && audio.setVolume(state.volume); } catch (e) {}
        try { audio.setReverb && audio.setReverb(state.reverb); } catch (e) {}
        applyPedal();
        return audio;
      })
      .catch(() => { audio = {}; return audio; });
  }
  return audioPromise;
}
function pedalDown() { return state.pedalLatch || state.pedalSpace || state.pedalDemo; }
function applyPedal() {
  $('#btn-pedal').classList.toggle('on', pedalDown());
  $('#btn-pedal').setAttribute('aria-pressed', pedalDown() ? 'true' : 'false');
  if (audio && audio.setPedal) { try { audio.setPedal(pedalDown()); } catch (e) {} }
}

/* ================= 映射持久化 / 存档 ================= */
const MAP_KEY = 'obg_piano_map';
const SAVES_KEY = 'obg_piano_saves';
function persistMap() {
  try { localStorage.setItem(MAP_KEY, JSON.stringify({ presetId: state.presetId, map: state.map })); } catch (e) {}
}
function loadPersistedMap() {
  try {
    const raw = JSON.parse(localStorage.getItem(MAP_KEY) || 'null');
    if (!raw) return;
    const map = normMap(raw.map ?? raw);
    if (Object.keys(map).length) {
      state.map = map;
      if (raw.presetId) state.presetId = String(raw.presetId);
    }
  } catch (e) { /* 忽略坏存档 */ }
}
function loadSaves() {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVES_KEY) || '[]');
    if (Array.isArray(raw)) return raw.filter((s) => s && s.name && isObj(s.map));
    if (isObj(raw)) return Object.entries(raw).map(([name, v]) => ({ name, map: isObj(v) ? (v.map || v) : {}, ts: v && v.ts }));
  } catch (e) { /* 忽略 */ }
  return [];
}
function storeSaves(list) {
  try { localStorage.setItem(SAVES_KEY, JSON.stringify(list)); } catch (e) {}
}
function applyMap(map, presetId) {
  state.map = { ...map };
  if (presetId !== undefined) state.presetId = presetId;
  persistMap();
  refreshMappingLabels();
  renderPresets();
}

/* ================= 电脑键盘图 ================= */
const kbEls = new Map();   // code -> element
const keyLabelByCode = new Map();
function renderKeyboard() {
  const kb = $('#kb');
  kb.innerHTML = '';
  kbEls.clear();
  const maxX = Math.max(...LAYOUT.map((k) => k.x + k.w));
  const maxRow = Math.max(...LAYOUT.map((k) => k.row + (k.h || 1)));
  kb.style.setProperty('--kb-units', String(maxX));
  kb.style.setProperty('--kb-rows', String(maxRow));
  for (const k of LAYOUT) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'p-key';
    btn.dataset.code = k.code;
    btn.style.left = `calc(var(--ku) * ${k.x})`;
    btn.style.top = `calc(var(--kh) * ${k.row})`;
    btn.style.width = `calc(var(--ku) * ${k.w} - 5px)`;
    btn.style.height = `calc(var(--kh) * ${k.h || 1} - 5px)`;
    btn.innerHTML = `<span class="k-label"></span><span class="k-note"></span>`;
    btn.querySelector('.k-label').textContent = k.label;
    btn.title = k.code;
    keyLabelByCode.set(k.code, k.label);
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      ensureAudio();
      if (state.edit) { selectKey(k.code); return; }
      const midi = state.map[k.code];
      if (midi != null) userPress(midi, 0.85, 'kb:' + k.code);
    });
    const release = () => {
      const midi = activeSources.get('kb:' + k.code);
      if (midi != null) userRelease(midi, 'kb:' + k.code);
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointerleave', release);
    btn.addEventListener('pointercancel', release);
    kbEls.set(k.code, btn);
    kb.appendChild(btn);
  }
  refreshMappingLabels();
}
function codesForMidi(midi) {
  return Object.keys(state.map).filter((c) => state.map[c] === midi);
}
function codePriority(code) {
  if (/^Key[A-Z]$/.test(code)) return 0;
  if (/^Digit\d$/.test(code)) return 1;
  if (/^(Bracket|Semicolon|Quote|Comma|Period|Slash|Backquote|Minus|Equal|Backslash)/.test(code)) return 2;
  if (code === 'Space') return 3;
  if (/^Arrow/.test(code)) return 4;
  if (/^Numpad\d$/.test(code)) return 5;
  if (/^Numpad/.test(code)) return 6;
  if (/^F\d+$/.test(code)) return 7;
  if (/^(Insert|Home|PageUp|Delete|End|PageDown|PrintScreen|ScrollLock|Pause)$/.test(code)) return 8;
  if (/^(Tab|Enter|Backspace|CapsLock|Escape)$/.test(code)) return 9;
  return 10; // 修饰键最后
}
const layoutOrder = new Map(LAYOUT.map((k, i) => [k.code, i]));
function primaryCode(midi) {
  const codes = codesForMidi(midi);
  if (!codes.length) return null;
  return codes.sort((a, b) => codePriority(a) - codePriority(b)
    || (layoutOrder.get(a) ?? 999) - (layoutOrder.get(b) ?? 999))[0];
}
// 目标/按下时在电脑键盘图上亮哪个键：优先直达键；白键预设弹黑键时亮 Shift+低半音键
function kbHighlightFor(midi) {
  const direct = primaryCode(midi);
  if (direct) return { code: direct, needsShift: false };
  const below = primaryCode(midi - 1);
  if (below) return { code: below, needsShift: true };
  return null;
}

/* ================= 钢琴键盘 88 键 ================= */
const pianoEls = new Map(); // midi -> element
function renderPiano() {
  const piano = $('#piano');
  piano.innerHTML = '';
  pianoEls.clear();
  let whiteIdx = 0;
  const whiteCount = 52;
  for (let midi = 21; midi <= 108; midi++) {
    const el = document.createElement('button');
    el.type = 'button';
    el.dataset.midi = String(midi);
    el.setAttribute('aria-label', noteName(midi));
    if (isBlack(midi)) {
      el.className = 'p-pkey black';
      el.style.left = `calc(${(whiteIdx / whiteCount) * 100}% )`;
      el.innerHTML = `<span class="pk-code"></span>`;
    } else {
      el.className = 'p-pkey white' + (midi === 60 ? ' middle-c' : '');
      const name = midi % 12 === 0
        ? `<span class="pk-name">${midi === 60 ? '' : noteName(midi)}</span>` : '';
      el.innerHTML = `<span class="pk-code"></span>${name}`;
      whiteIdx++;
    }
    pianoEls.set(midi, el);
    piano.appendChild(el);
  }
  // 指针弹奏：多指和弦 + 刮奏；编辑模式点琴键 = 完成映射（并试听）
  const pointerNotes = new Map(); // pointerId -> midi
  const midiFromEvent = (e) => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const key = el && el.closest ? el.closest('.p-pkey') : null;
    return key ? Number(key.dataset.midi) : null;
  };
  piano.addEventListener('pointerdown', (e) => {
    const midi = midiFromEvent(e);
    if (midi == null) return;
    e.preventDefault();
    ensureAudio();
    if (state.edit) { assignSelected(midi); previewNote(midi); return; }
    pointerNotes.set(e.pointerId, midi);
    userPress(midi, 0.88, 'ptr:' + e.pointerId);
  });
  piano.addEventListener('pointermove', (e) => {
    if (!pointerNotes.has(e.pointerId) || state.edit) return;
    const midi = midiFromEvent(e);
    const prev = pointerNotes.get(e.pointerId);
    if (midi != null && midi !== prev) {
      userRelease(prev, 'ptr:' + e.pointerId);
      pointerNotes.set(e.pointerId, midi);
      userPress(midi, 0.82, 'ptr:' + e.pointerId);
    }
  });
  const endPointer = (e) => {
    const midi = pointerNotes.get(e.pointerId);
    if (midi != null) { userRelease(midi, 'ptr:' + e.pointerId); pointerNotes.delete(e.pointerId); }
  };
  piano.addEventListener('pointerup', endPointer);
  piano.addEventListener('pointercancel', endPointer);
  refreshMappingLabels();
}
function centerMiddleC(smooth = false) {
  const scroll = $('#piano-scroll');
  const el = pianoEls.get(60);
  if (!scroll || !el) return;
  const target = el.offsetLeft - scroll.clientWidth / 2 + el.offsetWidth / 2;
  scroll.scrollTo({ left: Math.max(0, target), behavior: smooth ? 'smooth' : 'auto' });
}
function refreshMappingLabels() {
  for (const [code, el] of kbEls) {
    const midi = state.map[code];
    el.classList.toggle('mapped', midi != null);
    el.querySelector('.k-note').textContent = midi != null ? `♪ = ${noteName(midi)}` : '';
    el.classList.toggle('selected', state.edit && state.selectedCode === code);
  }
  for (const [midi, el] of pianoEls) {
    const primary = primaryCode(midi);
    el.querySelector('.pk-code').textContent = primary
      ? (keyLabelByCode.get(primary) || primary.replace(/^Key/, '')) : '';
    if (midi === 60) {
      let nameEl = el.querySelector('.pk-name');
      if (!nameEl) { nameEl = document.createElement('span'); nameEl.className = 'pk-name'; el.appendChild(nameEl); }
      nameEl.textContent = t('middleC');
    }
  }
}

/* ================= 发声核心（实体键/鼠标/示范/调试共用视觉） ================= */
const activeNotes = new Map();    // midi -> {count, since, hand}
const activeSources = new Map();  // sourceId -> midi
function visualOn(midi, hand, exactCode) {
  let cur = activeNotes.get(midi);
  if (cur) { cur.count++; if (hand) cur.hand = hand; }
  else { cur = { count: 1, since: performance.now(), hand: hand || null, kbCodes: new Set() }; activeNotes.set(midi, cur); }
  const pk = pianoEls.get(midi);
  if (pk) pk.classList.add('pressed');
  const hl = exactCode ? { code: exactCode, needsShift: false } : kbHighlightFor(midi);
  if (hl && kbEls.get(hl.code)) {
    kbEls.get(hl.code).classList.add('pressed');
    if (hl.needsShift) kbEls.get(hl.code).classList.add('needs-shift');
    cur.kbCodes.add(hl.code);
  }
  spawnColumn(midi, hand);
  $('#now-note').textContent = noteName(midi);
}
function visualOff(midi) {
  const cur = activeNotes.get(midi);
  if (!cur) return;
  cur.count--;
  if (cur.count > 0) return;
  activeNotes.delete(midi);
  const pk = pianoEls.get(midi);
  if (pk) pk.classList.remove('pressed');
  for (const code of cur.kbCodes || []) {
    const el = kbEls.get(code);
    if (el) el.classList.remove('pressed', 'needs-shift');
  }
  releaseColumn(midi);
}
function soundOn(midi, vel = 0.85) {
  ensureAudio().then((a) => { if (a && a.noteOn) { try { a.noteOn(midi, vel); } catch (e) {} } });
}
function soundOff(midi) {
  if (audio && audio.noteOff) { try { audio.noteOff(midi); } catch (e) {} }
}
function userPress(midi, vel = 0.85, source = 'user') {
  if (activeSources.has(source)) userRelease(activeSources.get(source), source);
  activeSources.set(source, midi);
  const exact = /^(?:phys|kb):(.+)$/.exec(source || '');
  visualOn(midi, midi < 60 ? 'left' : 'right', exact ? exact[1] : null);
  soundOn(midi, vel);
  if (state.follow) followJudge(midi);
}
function userRelease(midi, source = 'user') {
  if (source && activeSources.get(source) === midi) activeSources.delete(source);
  visualOff(midi);
  if (![...activeSources.values()].includes(midi) && !demoActive.has(midi)) soundOff(midi);
}
function previewNote(midi) {
  visualOn(midi, midi < 60 ? 'left' : 'right');
  soundOn(midi, 0.85);
  setTimeout(() => { visualOff(midi); soundOff(midi); }, 650);
}
function allVisualOff() {
  for (const midi of [...activeNotes.keys()]) {
    activeNotes.delete(midi);
    const pk = pianoEls.get(midi);
    if (pk) pk.classList.remove('pressed');
    releaseColumn(midi);
  }
  $$('.p-key.pressed').forEach((el) => el.classList.remove('pressed'));
  activeSources.clear();
}

/* ================= 音柱 Canvas ================= */
const columns = []; // {midi, x, w, born, releasedAt, hand}
let canvasCtx = null;
let rafId = 0;
let fpsFrames = 0;
let fpsValue = 0;
let fpsLastT = performance.now();
function columnColor(midi, alpha) {
  if (state.theme === 'light') {
    const hue = ((midi - 21) / 87) * 300; // 按音高彩虹色阶
    return `hsla(${hue}, 88%, 52%, ${alpha})`;
  }
  const hue = 205 + ((midi - 21) / 87) * 55; // 暗色发亮蓝色辉光
  return `hsla(${hue}, 96%, 66%, ${alpha})`;
}
function spawnColumn(midi, hand) {
  const el = pianoEls.get(midi);
  const inner = $('#piano-inner');
  if (!el || !inner) return;
  if (columns.length > 140) columns.splice(0, columns.length - 140);
  columns.push({
    midi, hand: hand || null,
    x: el.offsetLeft + el.offsetWidth / 2,
    w: Math.max(9, el.offsetWidth * (isBlack(midi) ? 0.72 : 0.58)),
    born: performance.now(), releasedAt: 0, releaseH: 0,
  });
  startCanvasLoop();
}
function releaseColumn(midi) {
  const now = performance.now();
  for (const c of columns) {
    if (c.midi === midi && !c.releasedAt) {
      c.releasedAt = now;
      c.releaseH = columnHeight(c, now);
    }
  }
  startCanvasLoop();
}
function columnHeight(c, now) {
  const H = $('#note-canvas').clientHeight || 150;
  if (!c.releasedAt) {
    const held = (now - c.born) / 1000;
    return Math.min(H - 8, 26 + held * 130); // 按住越久音柱越长
  }
  const t = (now - c.releasedAt) / 1000;
  return c.releaseH + t * 90; // 松开后上浮
}
function sizeCanvas() {
  const canvas = $('#note-canvas');
  const inner = $('#piano-inner');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = inner.clientWidth;
  const h = canvas.clientHeight || 150;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  canvasCtx = canvas.getContext('2d');
  canvasCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { w, h };
}
function startCanvasLoop() {
  if (rafId) return;
  const tick = (now) => {
    rafId = 0;
    fpsFrames++;
    if (now - fpsLastT >= 500) {
      fpsValue = Math.round((fpsFrames * 1000) / (now - fpsLastT));
      fpsFrames = 0; fpsLastT = now;
    }
    const { w, h } = sizeCanvas();
    const ctx = canvasCtx;
    ctx.clearRect(0, 0, w, h);
    for (let i = columns.length - 1; i >= 0; i--) {
      const c = columns[i];
      const age = c.releasedAt ? (now - c.releasedAt) / 1000 : 0;
      if (c.releasedAt && (age > 0.9 || columnHeight(c, now) > h + 60)) { columns.splice(i, 1); continue; }
      const height = columnHeight(c, now);
      const alpha = c.releasedAt ? Math.max(0, 0.9 - age * 1.05) : 0.92;
      const grad = ctx.createLinearGradient(0, h, 0, h - height);
      grad.addColorStop(0, columnColor(c.midi, alpha));
      grad.addColorStop(1, columnColor(c.midi, alpha * 0.12));
      ctx.fillStyle = grad;
      if (state.theme === 'dark') { ctx.shadowColor = columnColor(c.midi, 0.9); ctx.shadowBlur = 16; }
      else ctx.shadowBlur = 0;
      const x = c.x - c.w / 2;
      const y = h - height;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, c.w, height, Math.min(7, c.w / 2));
      else ctx.rect(x, y, c.w, height);
      ctx.fill();
      // 柱头亮点
      ctx.shadowBlur = state.theme === 'dark' ? 20 : 0;
      ctx.fillStyle = columnColor(c.midi, alpha);
      ctx.beginPath();
      ctx.arc(c.x, y + 3, Math.max(3, c.w * 0.24), 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    if (columns.length || demo.playing) rafId = requestAnimationFrame(tick);
    else ctx.clearRect(0, 0, w, h);
  };
  rafId = requestAnimationFrame(tick);
}

/* ================= 提示 ================= */
let toastTimer = 0;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}
const setStatus = (sel, msg) => { $(sel).textContent = msg; };

/* ================= 编辑映射 ================= */
function selectKey(code) {
  state.selectedCode = code;
  refreshMappingLabels();
  const cur = state.map[code];
  setStatus('#edit-status', t('selectedKey', {
    label: keyLabelByCode.get(code) || code, code,
    cur: cur != null ? t('currently', { note: noteName(cur) }) : t('currentlyNone'),
  }));
  $('#edit-selected').textContent = t('selectedKey', {
    label: keyLabelByCode.get(code) || code, code,
    cur: cur != null ? t('currently', { note: noteName(cur) }) : t('currentlyNone'),
  });
  if (cur != null) $('#note-octave').value = String(clamp(Math.floor(cur / 12) - 1, 0, 8));
}
function assignSelected(midi) {
  if (!state.selectedCode) { toast(t('pickKeyFirst')); return; }
  state.map[state.selectedCode] = clamp(midi, 21, 108);
  persistMap();
  refreshMappingLabels();
  renderPresets();
  setStatus('#edit-status', t('mappedOk', {
    label: keyLabelByCode.get(state.selectedCode) || state.selectedCode,
    note: noteName(state.map[state.selectedCode]),
  }));
}
function setEdit(on) {
  state.edit = on;
  document.body.classList.toggle('editing', on);
  $('#edit-box').hidden = !on;
  const btn = $('#btn-edit');
  btn.textContent = on ? t('editDone') : t('edit');
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  if (!on) state.selectedCode = null;
  refreshMappingLabels();
  setStatus('#edit-status', on ? t('editModeOn') : t('editModeOff'));
}
function renderNotePicker() {
  const oct = $('#note-octave');
  oct.innerHTML = '';
  for (let o = 0; o <= 8; o++) {
    const opt = document.createElement('option');
    opt.value = String(o);
    opt.textContent = 'C' + o;
    if (o === 4) opt.selected = true;
    oct.appendChild(opt);
  }
  const picker = $('#note-picker');
  picker.innerHTML = '';
  NOTE_NAMES.forEach((name, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'p-note-btn' + (name.includes('#') ? ' black' : '');
    b.textContent = name;
    b.addEventListener('click', () => {
      ensureAudio();
      const midi = (Number(oct.value) + 1) * 12 + i;
      if (midi < 21 || midi > 108) return;
      assignSelected(midi);
      previewNote(midi);
    });
    picker.appendChild(b);
  });
}

/* ================= 预设 / 存档 UI ================= */
function renderPresets() {
  const list = $('#preset-list');
  list.innerHTML = '';
  for (const p of PRESET_LIST) {
    const card = document.createElement('div');
    card.className = 'p-preset' + (state.presetId === p.id ? ' active' : '');
    const h = document.createElement('h4');
    h.textContent = presetName(p);
    const desc = document.createElement('p');
    desc.textContent = presetDesc(p);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'p-btn' + (state.presetId === p.id ? ' primary' : '');
    btn.textContent = state.presetId === p.id ? t('inUse') : t('use');
    btn.addEventListener('click', () => {
      ensureAudio();
      applyMap(p.map, p.id);
      setStatus('#ctl-status', t('presetApplied', { name: presetName(p) }));
      previewNote(60); setTimeout(() => previewNote(64), 160); setTimeout(() => previewNote(67), 320);
    });
    card.append(h, desc, btn);
    list.appendChild(card);
  }
}
function renderSaves() {
  const list = $('#save-list');
  const saves = loadSaves();
  list.innerHTML = '';
  if (!saves.length) {
    const p = document.createElement('p');
    p.className = 'p-empty';
    p.textContent = t('noSaves');
    list.appendChild(p);
    return;
  }
  saves.forEach((s, idx) => {
    const item = document.createElement('div');
    item.className = 'p-save-item';
    const name = document.createElement('span');
    name.className = 's-name';
    name.textContent = s.name;
    const meta = document.createElement('span');
    meta.className = 's-meta';
    meta.textContent = t('keysCount', { n: Object.keys(normMap(s.map)).length })
      + (s.ts ? ' · ' + new Date(s.ts).toLocaleDateString(lang === 'en' ? 'en-US' : 'zh-CN') : '');
    const load = document.createElement('button');
    load.type = 'button'; load.className = 'p-btn small'; load.textContent = t('load');
    load.addEventListener('click', () => {
      applyMap(normMap(s.map), s.presetId || 'custom');
      $('#save-name').value = s.name;
      setStatus('#ctl-status', t('loadedSave', { name: s.name }));
    });
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'p-btn small danger'; del.textContent = t('del');
    del.addEventListener('click', () => {
      const cur = loadSaves();
      cur.splice(idx, 1);
      storeSaves(cur);
      renderSaves();
      setStatus('#ctl-status', t('deletedSave', { name: s.name }));
    });
    item.append(name, meta, load, del);
    list.appendChild(item);
  });
}
function saveName() {
  return ($('#save-name').value || '').trim() || t('untitled');
}
function exportXkmp() {
  const name = saveName();
  const data = {
    format: 'obg-piano-xkmp', version: 1, name,
    presetId: state.presetId, map: state.map,
    exportedAt: new Date().toISOString(),
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name.replace(/[\\/:*?"<>|]/g, '_') + '.xkmp';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  setStatus('#ctl-status', t('exported', { name }));
}
async function importXkmpFile(file) {
  try {
    if (!file || file.size > 1024 * 1024) throw new Error('size');
    const text = await file.text();
    const data = JSON.parse(text);
    const map = normMap(isObj(data) ? (data.map ?? data.mapping ?? data.keys ?? data) : null);
    if (!Object.keys(map).length) throw new Error('empty');
    applyMap(map, isObj(data) && data.presetId ? String(data.presetId) : 'custom');
    if (isObj(data) && data.name) $('#save-name').value = String(data.name).slice(0, 40);
    setStatus('#ctl-status', t('imported', { n: Object.keys(map).length }));
  } catch (e) {
    setStatus('#ctl-status', t('importBad'));
    toast(t('importBad'));
  }
}

/* ================= 实体键盘 ================= */
const physicalNotes = new Map(); // code -> midi actually sounded
function wirePhysicalKeyboard() {
  window.addEventListener('keydown', (e) => {
    const target = e.target;
    const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
      || target.tagName === 'SELECT' || target.isContentEditable);
    if (typing) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^(Shift|Control|Alt|Meta)(Left|Right)$/.test(e.code) || e.code === 'ContextMenu') return;
    ensureAudio();
    if (e.code === 'Space' && state.spacePedalMode) {
      e.preventDefault();
      if (!e.repeat) { state.pedalSpace = true; applyPedal(); }
      return;
    }
    const base = state.map[e.code];
    if (base == null) return;
    e.preventDefault();
    if (e.repeat || physicalNotes.has(e.code)) return;
    const midi = clamp(base + (e.shiftKey ? 1 : 0), 21, 108);
    physicalNotes.set(e.code, midi);
    userPress(midi, 0.88, 'phys:' + e.code);
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space' && state.pedalSpace) {
      state.pedalSpace = false;
      applyPedal();
      return;
    }
    const midi = physicalNotes.get(e.code);
    if (midi != null) {
      physicalNotes.delete(e.code);
      userRelease(midi, 'phys:' + e.code);
    }
  });
  window.addEventListener('blur', () => {
    for (const [code, midi] of physicalNotes) userRelease(midi, 'phys:' + code);
    physicalNotes.clear();
    if (state.pedalSpace) { state.pedalSpace = false; applyPedal(); }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && audio && audio.allNotesOff) { try { audio.allNotesOff(); } catch (e) {} }
  });
}

/* ================= 速度图（rubato）积分 ================= */
const tempoSegs = (() => {
  const segs = [];
  let sec = 0;
  for (let i = 0; i < PIECE.tempoMap.length; i++) {
    const cur = PIECE.tempoMap[i];
    const nextBeat = i + 1 < PIECE.tempoMap.length ? PIECE.tempoMap[i + 1].beat : Infinity;
    segs.push({ beat: cur.beat, bpm: cur.bpm, sec, nextBeat });
    if (nextBeat !== Infinity) sec += (nextBeat - cur.beat) * 60 / cur.bpm;
  }
  return segs;
})();
function beatToSec(beat) {
  let seg = tempoSegs[0];
  for (const s of tempoSegs) { if (beat >= s.beat) seg = s; else break; }
  return seg.sec + (beat - seg.beat) * 60 / seg.bpm;
}
function bpmAt(beat) {
  let bpm = tempoSegs[0].bpm;
  for (const s of tempoSegs) { if (beat >= s.beat) bpm = s.bpm; else break; }
  return bpm;
}

/* ================= 节拍器 click ================= */
let clickCtx = null;
function click(accent = false) {
  try {
    if (!clickCtx) clickCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (clickCtx.state === 'suspended') clickCtx.resume();
    const t0 = clickCtx.currentTime;
    const osc = clickCtx.createOscillator();
    const gain = clickCtx.createGain();
    osc.frequency.value = accent ? 1560 : 1040;
    gain.gain.setValueAtTime(accent ? 0.22 : 0.14, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.07);
    osc.connect(gain).connect(clickCtx.destination);
    osc.start(t0); osc.stop(t0 + 0.08);
  } catch (e) { /* 无音频环境时静默 */ }
}
let countInToken = 0;
async function runCountIn(startBeat) {
  if (!state.countIn) return true;
  const token = ++countInToken;
  setStatus('#lesson-status', t('countInMsg'));
  const interval = 60000 / bpmAt(startBeat) / state.speed;
  for (let i = 0; i < PIECE.beatsPerBar; i++) {
    click(i === 0);
    await new Promise((r) => setTimeout(r, interval));
    if (token !== countInToken) return false;
  }
  return true;
}

/* ================= 示范演奏（lookahead 调度） ================= */
const demoActive = new Map(); // midi -> count
const demo = {
  playing: false, beat: 0, anchorBeat: 0, anchorTime: 0,
  timer: 0, timeouts: [], noteIdx: 0, pedalIdx: 0, clickBeat: 0, started: false,
};
function demoBeatNow() {
  if (!demo.playing) return demo.beat;
  const elapsedSec = (performance.now() - demo.anchorTime) / 1000;
  // 由秒反推拍：用 anchor 附近速度近似积分（速度图分段内精确）
  let beat = demo.anchorBeat;
  let remain = elapsedSec * state.speed; // 乐谱秒
  for (const seg of tempoSegs) {
    if (seg.nextBeat <= beat) continue;
    const segEndSec = seg.nextBeat === Infinity ? Infinity : beatToSec(seg.nextBeat);
    const curSec = beatToSec(beat);
    const avail = segEndSec - curSec;
    if (remain <= avail) { beat += remain * seg.bpm / 60; remain = 0; break; }
    remain -= avail;
    beat = seg.nextBeat;
  }
  return beat;
}
function clearDemoTimeouts() {
  demo.timeouts.forEach(clearTimeout);
  demo.timeouts = [];
}
function demoNoteOn(note) {
  demoActive.set(note.midi, (demoActive.get(note.midi) || 0) + 1);
  visualOn(note.midi, note.hand);
  soundOn(note.midi, note.vel);
}
function demoNoteOff(midi) {
  const n = (demoActive.get(midi) || 1) - 1;
  if (n <= 0) demoActive.delete(midi); else demoActive.set(midi, n);
  visualOff(midi);
  if (!demoActive.has(midi) && ![...activeSources.values()].includes(midi)) soundOff(midi);
}
function silenceDemo() {
  clearDemoTimeouts();
  for (const midi of [...demoActive.keys()]) {
    demoActive.delete(midi);
    visualOff(midi);
    soundOff(midi);
  }
  if (state.pedalDemo) { state.pedalDemo = false; applyPedal(); }
  if (audio && audio.allNotesOff) { try { audio.allNotesOff(); } catch (e) {} }
}
function demoSeek(beat) {
  const range = sectionRange();
  demo.beat = clamp(beat, range.start, range.end);
  demo.anchorBeat = demo.beat;
  demo.anchorTime = performance.now();
  silenceDemo();
  demo.noteIdx = PIECE.notes.findIndex((n) => n.start >= demo.beat - 1e-6 && n.start < range.end);
  if (demo.noteIdx < 0) demo.noteIdx = PIECE.notes.length;
  demo.pedalIdx = PIECE.pedals.findIndex((p) => p.beat >= demo.beat - 1e-6);
  if (demo.pedalIdx < 0) demo.pedalIdx = PIECE.pedals.length;
  demo.clickBeat = Math.ceil(demo.beat - 1e-6);
  updateProgressUI(demo.beat);
  updatePhrase(demo.beat);
}
function demoScheduleTick() {
  if (!demo.playing) return;
  const range = sectionRange();
  const nowBeat = demoBeatNow();
  if (nowBeat >= range.end) {
    if (state.loop && range.end > range.start) {
      demoSeek(range.start);
    } else {
      demoStop(true);
      setStatus('#lesson-status', t('demoDone'));
      return;
    }
  }
  const lookaheadBeat = demoBeatNow() + (0.16 * bpmAt(nowBeat) / 60) * state.speed;
  const msUntil = (beat) => Math.max(0, ((beatToSec(beat) - beatToSec(demoBeatNow())) / state.speed) * 1000);
  while (demo.noteIdx < PIECE.notes.length) {
    const note = PIECE.notes[demo.noteIdx];
    if (note.start >= range.end || note.start > lookaheadBeat) break;
    demo.noteIdx++;
    if (state.hand !== 'both' && note.hand !== state.hand) continue;
    const onBeat = note.start + (note.timing || 0); // rubato 微偏移
    const onDelay = msUntil(onBeat);
    const offDelay = msUntil(onBeat + note.dur);
    demo.timeouts.push(setTimeout(() => demoNoteOn(note), onDelay));
    demo.timeouts.push(setTimeout(() => demoNoteOff(note.midi), Math.max(onDelay + 30, offDelay)));
  }
  while (demo.pedalIdx < PIECE.pedals.length) {
    const p = PIECE.pedals[demo.pedalIdx];
    if (p.beat >= range.end || p.beat > lookaheadBeat) break;
    demo.pedalIdx++;
    demo.timeouts.push(setTimeout(() => { state.pedalDemo = p.down; applyPedal(); }, msUntil(p.beat)));
  }
  if (state.metronome) {
    while (demo.clickBeat < range.end && demo.clickBeat <= lookaheadBeat) {
      const b = demo.clickBeat++;
      const accent = Math.round(b) % PIECE.beatsPerBar === 0;
      demo.timeouts.push(setTimeout(() => click(accent), msUntil(b)));
    }
  } else {
    demo.clickBeat = Math.max(demo.clickBeat, Math.ceil(nowBeat));
  }
  updateProgressUI(demoBeatNow());
  updatePhrase(demoBeatNow());
}
async function demoPlay() {
  ensureAudio();
  if (state.follow) setFollow(false);
  const range = sectionRange();
  if (demo.beat >= range.end - 1e-6 || demo.beat < range.start) demoSeek(range.start);
  const ok = await runCountIn(demo.beat);
  if (!ok) return;
  demo.playing = true;
  demo.started = true;
  demo.anchorBeat = demo.beat;
  demo.anchorTime = performance.now();
  clearInterval(demo.timer);
  demo.timer = setInterval(demoScheduleTick, 25);
  demoScheduleTick();
  startCanvasLoop();
  updateDemoButton();
  setStatus('#lesson-status', t('demoPlaying'));
}
function demoPause() {
  demo.beat = demoBeatNow();
  demo.playing = false;
  countInToken++;
  clearInterval(demo.timer);
  silenceDemo();
  updateDemoButton();
  setStatus('#lesson-status', t('demoPaused'));
}
function demoStop(finished = false) {
  demo.playing = false;
  countInToken++;
  clearInterval(demo.timer);
  silenceDemo();
  const range = sectionRange();
  demoSeek(finished ? range.end : range.start);
  demo.started = false;
  updateDemoButton();
}
function updateDemoButton() {
  $('#btn-demo').textContent = demo.playing ? t('pauseDemo') : (demo.started ? t('resumeDemo') : t('playDemo'));
}
function updateProgressUI(beat) {
  const range = sectionRange();
  const span = Math.max(0.001, range.end - range.start);
  const pct = clamp((beat - range.start) / span, 0, 1);
  const slider = $('#rng-progress');
  if (document.activeElement !== slider) slider.value = String(Math.round(pct * 1000));
  $('#progress-label').textContent =
    `${Math.max(0, Math.floor(beat - range.start))} / ${Math.round(span)} ♩`;
}
function updatePhrase(beat) {
  const idx = PIECE.sections.findIndex((s) => beat >= s.start && beat < s.end);
  const sec = idx >= 0 ? PIECE.sections[idx] : PIECE.sections[PIECE.sections.length - 1];
  const bar = Math.floor(beat / PIECE.beatsPerBar) + 1;
  const beatInBar = Math.floor(beat % PIECE.beatsPerBar) + 1;
  $('#phrase-label').textContent = t('phraseLabel', {
    section: sec ? sectionName(sec, Math.max(0, idx)) : t('wholePiece'),
    bar, beat: beatInBar,
  });
}

/* ================= 跟弹教学 ================= */
let followGroups = [];
let followIdx = 0;
let followRemaining = new Set();
let followStateObj = null;
let followLastVerdict = null;
let followMetroTimer = 0;
function buildFollowGroups() {
  const range = sectionRange();
  const byStart = new Map();
  for (const n of PIECE.notes) {
    if (n.start < range.start - 1e-6 || n.start >= range.end - 1e-6) continue;
    if (state.hand !== 'both' && n.hand !== state.hand) continue;
    const key = Math.round(n.start * 1000) / 1000;
    if (!byStart.has(key)) byStart.set(key, { start: n.start, notes: [] });
    byStart.get(key).notes.push(n);
  }
  followGroups = [...byStart.values()].sort((a, b) => a.start - b.start);
}
function makeFollowState() {
  followStateObj = null;
  try {
    const range = sectionRange();
    const notes = PIECE.notes
      .filter((n) => n.start >= range.start - 1e-6 && n.start < range.end - 1e-6)
      .map((n) => ({ ...n, hand: n.hand === 'left' ? 'L' : 'R' }));
    const handFilter = state.hand === 'left' ? 'L' : state.hand === 'right' ? 'R' : 'both';
    const s = createFollowState(notes, handFilter);
    if (s && typeof s === 'object') followStateObj = s;
  } catch (e) { /* 契约判定不可用时以本地判定为准 */ }
}
function clearTargetHighlight() {
  $$('.target-left, .target-right').forEach((el) => el.classList.remove('target-left', 'target-right', 'needs-shift'));
}
function highlightFollowTarget() {
  clearTargetHighlight();
  const group = followGroups[followIdx];
  if (!state.follow || !group) return;
  for (const note of group.notes) {
    if (!followRemaining.has(note.midi)) continue;
    const cls = note.hand === 'left' ? 'target-left' : 'target-right';
    const pk = pianoEls.get(note.midi);
    if (pk) pk.classList.add(cls);
    const hl = kbHighlightFor(note.midi);
    if (hl && kbEls.get(hl.code)) {
      kbEls.get(hl.code).classList.add(cls);
      if (hl.needsShift) kbEls.get(hl.code).classList.add('needs-shift');
    }
  }
  updatePhrase(group.start);
  updateProgressUI(group.start);
}
function followTargetNames() {
  const group = followGroups[followIdx];
  if (!group) return '';
  const notes = group.notes.filter((n) => followRemaining.has(n.midi));
  const names = notes.map((n) => noteName(n.midi)).join(' + ');
  const needsShift = notes.some((n) => {
    const hl = kbHighlightFor(n.midi);
    return hl && hl.needsShift;
  });
  return needsShift ? names + t('shiftHint') : names;
}
function resetFollow() {
  buildFollowGroups();
  followIdx = 0;
  followRemaining = new Set(followGroups[0] ? followGroups[0].notes.map((n) => n.midi) : []);
  makeFollowState();
  highlightFollowTarget();
}
function setFollow(on) {
  state.follow = on;
  const btn = $('#btn-follow');
  btn.textContent = on ? t('followOn') : t('followOff');
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  clearInterval(followMetroTimer);
  if (on) {
    if (demo.playing) demoPause();
    ensureAudio();
    resetFollow();
    setStatus('#lesson-status', t('followStart'));
    runCountIn(sectionRange().start);
    if (state.metronome) {
      let beat = 0;
      const interval = 60000 / bpmAt(sectionRange().start) / state.speed;
      followMetroTimer = setInterval(() => click(beat++ % PIECE.beatsPerBar === 0), interval);
    }
  } else {
    clearTargetHighlight();
  }
}
function followJudge(midi) {
  const group = followGroups[followIdx];
  if (!group) return;
  // 契约判定（签名防御）：结果作参考，与本地和弦组判定取并集
  let verdictOk = null;
  if (followStateObj) {
    try {
      const r = followAdvance(followStateObj, [midi]);
      followLastVerdict = r;
      if (typeof r === 'boolean') verdictOk = r;
      else if (isObj(r)) {
        if (r.status === 'correct' || r.status === 'partial' || r.status === 'done') verdictOk = true;
        else if (r.status === 'wrong') verdictOk = false;
        else if (typeof r.correct === 'boolean') verdictOk = r.correct;
        else if (typeof r.ok === 'boolean') verdictOk = r.ok;
        else if (typeof r.accepted === 'boolean') verdictOk = r.accepted;
        else if (typeof r.advanced === 'boolean') verdictOk = r.advanced;
        if (r.state && typeof r.state === 'object' && r.state.groups) followStateObj = r.state;
      }
    } catch (e) { /* 契约判定异常时以本地判定为准 */ }
  }
  if (followRemaining.has(midi) || verdictOk === true) {
    followRemaining.delete(midi);
    if (followRemaining.size === 0) {
      followIdx++;
      const next = followGroups[followIdx];
      if (!next) {
        clearTargetHighlight();
        setStatus('#lesson-status', t('followDone'));
        toast(t('followDone'));
        return;
      }
      followRemaining = new Set(next.notes.map((n) => n.midi));
      highlightFollowTarget();
      setStatus('#lesson-status', t('followNext', { notes: followTargetNames() }));
    } else {
      highlightFollowTarget();
    }
    return;
  }
  // 弹错：轻提示，抖动 + 红闪，不惩罚
  const pk = pianoEls.get(midi);
  const flash = (el) => {
    if (!el) return;
    el.classList.remove('shake', 'wrong-flash');
    void el.offsetWidth;
    el.classList.add('shake', 'wrong-flash');
    setTimeout(() => el.classList.remove('shake', 'wrong-flash'), 380);
  };
  flash(pk);
  const wrongHl = kbHighlightFor(midi); if (wrongHl) flash(kbEls.get(wrongHl.code));
  setStatus('#lesson-status', t('followWrong', { notes: followTargetNames() }));
}

/* ================= 语言 / 主题 ================= */
function applyLang() {
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  document.documentElement.dataset.lang = lang;
  document.title = lang === 'en' ? 'Web Piano · Qiyouhui' : '网页钢琴 · 棋友汇';
  $$('[data-t]').forEach((el) => { el.textContent = t(el.dataset.t); });
  $$('[data-tph]').forEach((el) => { el.placeholder = t(el.dataset.tph); });
  $('#btn-lang').textContent = lang === 'en' ? '中文' : 'EN';
  $('#btn-lang').title = lang === 'en' ? '切换到中文' : 'Switch to English';
  const title = lang === 'en'
    ? (PIECE.titleEn || (PIECE.title && !hasCJK(PIECE.title) ? PIECE.title : t('demoPiece')))
    : (PIECE.title || t('demoPiece'));
  $('#score-title').textContent = '♪ ' + title;
  renderPresets();
  renderSaves();
  renderSections();
  renderFaq();
  refreshMappingLabels();
  updateDemoButton();
  $('#btn-edit').textContent = state.edit ? t('editDone') : t('edit');
  $('#btn-follow').textContent = state.follow ? t('followOn') : t('followOff');
  applyThemeButton();
  // 清掉切换前语言的动态状态文案，避免英文界面残留中文
  ['#edit-status', '#ctl-status', '#lesson-status'].forEach((sel) => { $(sel).textContent = ''; });
  $('#toast').hidden = true; $('#toast').textContent = '';
  updatePhrase(demo.playing ? demoBeatNow() : demo.beat);
  if (state.follow) highlightFollowTarget();
}
function applyThemeButton() {
  const btn = $('#btn-theme');
  btn.textContent = state.theme === 'dark' ? '☀' : '☾';
  btn.title = state.theme === 'dark' ? t('themeToLight') : t('themeToDark');
  btn.setAttribute('aria-pressed', state.theme === 'light' ? 'true' : 'false');
}
function setTheme(theme) {
  state.theme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = state.theme;
  try { localStorage.setItem('obg_piano_theme', state.theme); } catch (e) {}
  applyThemeButton();
  startCanvasLoop();
}
function renderFaq() {
  const list = $('#faq-list');
  list.innerHTML = '';
  for (const item of FAQ) {
    const d = document.createElement('details');
    const s = document.createElement('summary');
    s.textContent = item.q[lang] || item.q.zh;
    const p = document.createElement('p');
    p.textContent = item.a[lang] || item.a.zh;
    d.append(s, p);
    list.appendChild(d);
  }
}
function renderSections() {
  const sel = $('#sel-section');
  const cur = state.sectionIdx;
  sel.innerHTML = '';
  const whole = document.createElement('option');
  whole.value = '-1';
  whole.textContent = t('wholePiece');
  sel.appendChild(whole);
  PIECE.sections.forEach((sec, i) => {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = sectionName(sec, i);
    sel.appendChild(opt);
  });
  sel.value = String(cur);
}

/* ================= 接线 ================= */
function wireControls() {
  $('#btn-lang').addEventListener('click', () => {
    lang = lang === 'en' ? 'zh' : 'en';
    try { localStorage.setItem('obg_lang', lang); } catch (e) {}
    applyLang();
  });
  $('#btn-theme').addEventListener('click', () => setTheme(state.theme === 'dark' ? 'light' : 'dark'));
  $('#btn-edit').addEventListener('click', () => { ensureAudio(); setEdit(!state.edit); });
  $('#btn-clear-key').addEventListener('click', () => {
    if (!state.selectedCode) { toast(t('pickKeyFirst')); return; }
    delete state.map[state.selectedCode];
    persistMap();
    refreshMappingLabels();
    renderPresets();
    setStatus('#edit-status', t('clearedOk', { label: keyLabelByCode.get(state.selectedCode) || state.selectedCode }));
  });
  $('#btn-restore-preset').addEventListener('click', () => {
    const p = PRESET_LIST.find((x) => x.id === state.presetId) || PRESET_LIST[0];
    applyMap(p.map, p.id);
    setStatus('#ctl-status', t('presetRestored'));
  });
  $('#btn-save-local').addEventListener('click', () => {
    const name = saveName();
    const saves = loadSaves().filter((s) => s.name !== name);
    saves.unshift({ name, map: state.map, presetId: state.presetId, ts: Date.now() });
    storeSaves(saves.slice(0, 30));
    renderSaves();
    setStatus('#ctl-status', t('savedLocal', { name }));
  });
  $('#btn-export').addEventListener('click', exportXkmp);
  $('#btn-import').addEventListener('click', () => $('#file-import').click());
  $('#file-import').addEventListener('change', (e) => {
    importXkmpFile(e.target.files && e.target.files[0]);
    e.target.value = '';
  });
  const vol = $('#rng-volume');
  const rev = $('#rng-reverb');
  vol.addEventListener('input', () => {
    state.volume = Number(vol.value) / 100;
    $('#out-volume').textContent = vol.value;
    ensureAudio().then((a) => { if (a && a.setVolume) try { a.setVolume(state.volume); } catch (e) {} });
  });
  rev.addEventListener('input', () => {
    state.reverb = Number(rev.value) / 100;
    $('#out-reverb').textContent = rev.value;
    ensureAudio().then((a) => { if (a && a.setReverb) try { a.setReverb(state.reverb); } catch (e) {} });
  });
  $('#btn-pedal').addEventListener('click', () => {
    ensureAudio();
    state.pedalLatch = !state.pedalLatch;
    applyPedal();
  });
  $('#chk-space-pedal').addEventListener('change', (e) => {
    state.spacePedalMode = e.target.checked;
    if (!state.spacePedalMode && state.pedalSpace) { state.pedalSpace = false; applyPedal(); }
  });
  $('#btn-center-c').addEventListener('click', () => centerMiddleC(true));

  /* 教学 */
  $('#btn-demo').addEventListener('click', () => {
    if (demo.playing) demoPause();
    else demoPlay();
  });
  $('#btn-demo-stop').addEventListener('click', () => demoStop(false));
  $$('.p-seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('.p-seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      const wasPlaying = demo.playing;
      if (wasPlaying) demo.beat = demoBeatNow();
      state.speed = Number(btn.dataset.speed) || 1;
      if (wasPlaying) {
        silenceDemo();
        demo.anchorBeat = demo.beat;
        demo.anchorTime = performance.now();
        demoSeek(demo.beat);
        demo.playing = true;
        demoScheduleTick();
      }
      if (state.follow && state.metronome) setFollow(true);
    });
  });
  $('#rng-progress').addEventListener('input', (e) => {
    const range = sectionRange();
    const beat = range.start + (Number(e.target.value) / 1000) * (range.end - range.start);
    const wasPlaying = demo.playing;
    demoSeek(beat);
    demo.started = true;
    if (wasPlaying) {
      demo.playing = true;
      demo.anchorBeat = demo.beat;
      demo.anchorTime = performance.now();
      demoScheduleTick();
    }
    updateDemoButton();
  });
  $('#sel-section').addEventListener('change', (e) => {
    state.sectionIdx = Number(e.target.value);
    const wasPlaying = demo.playing;
    if (wasPlaying) { demo.playing = false; clearInterval(demo.timer); }
    demoSeek(sectionRange().start);
    demo.started = false;
    updateDemoButton();
    if (state.follow) { resetFollow(); setStatus('#lesson-status', t('followStart')); }
  });
  $('#chk-loop').addEventListener('change', (e) => { state.loop = e.target.checked; });
  $('#sel-hand').addEventListener('change', (e) => {
    state.hand = e.target.value;
    if (state.follow) { resetFollow(); setStatus('#lesson-status', t('followStart')); }
  });
  $('#btn-follow').addEventListener('click', () => setFollow(!state.follow));
  $('#btn-follow-restart').addEventListener('click', () => {
    if (!state.follow) setFollow(true);
    else { resetFollow(); setStatus('#lesson-status', t('followStart')); }
  });
  $('#chk-metronome').addEventListener('change', (e) => {
    state.metronome = e.target.checked;
    if (state.follow) setFollow(true);
  });
  $('#chk-countin').addEventListener('change', (e) => { state.countIn = e.target.checked; });

  window.addEventListener('resize', () => { sizeCanvas(); startCanvasLoop(); });
  document.addEventListener('pointerdown', () => ensureAudio(), { once: true });
}

/* ================= 调试接口（供实测） ================= */
window.__pianoDebug = {
  state() {
    return {
      theme: state.theme, lang, edit: state.edit, follow: state.follow,
      demoPlaying: demo.playing, beat: demo.playing ? demoBeatNow() : demo.beat,
      totalBeats: TOTAL_BEATS, speed: state.speed, hand: state.hand,
      sectionIdx: state.sectionIdx, presetId: state.presetId,
      mappingCount: Object.keys(state.map).length,
      active: [...activeNotes.keys()],
      target: state.follow && followGroups[followIdx]
        ? followGroups[followIdx].notes.filter((n) => followRemaining.has(n.midi))
          .map((n) => ({ midi: n.midi, hand: n.hand })) : [],
      followIdx, followGroups: followGroups.length,
      pedal: pedalDown(), columns: columns.length,
      scoreNotes: PIECE.notes.length, sections: PIECE.sections.length,
      lastVerdict: followLastVerdict,
    };
  },
  press(midi, vel = 0.88) { ensureAudio(); userPress(clamp(midi, 21, 108), vel, 'debug:' + midi); },
  release(midi) { userRelease(clamp(midi, 21, 108), 'debug:' + midi); },
  playDemo() { return demoPlay(); },
  pauseDemo() { demoPause(); },
  setFollow(on) { setFollow(!!on); },
  setTheme(theme) { setTheme(theme); },
  setEdit(on) { setEdit(!!on); },
  selectKey(code) { selectKey(code); },
  fps() { return fpsValue; },
};

/* ================= 初始化 ================= */
loadPersistedMap();
renderKeyboard();
renderPiano();
renderNotePicker();
wireControls();
wirePhysicalKeyboard();
applyLang();
applyPedal();
demoSeek(0);
requestAnimationFrame(() => {
  centerMiddleC(false);
  sizeCanvas();
  document.documentElement.classList.add('piano-ready');
});
