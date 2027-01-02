// piano.js —— 网页钢琴 UI：电脑键盘图 / 控制区 / 示范与跟弹教学 / 88 键钢琴 / 音柱。
// 乐谱与音频来自并行模块（契约）：
//   piano-score.js: KEY_LAYOUT, PRESETS, SCORE, midiToName, nameToMidi,
//                   createFollowState, followAdvance
//   piano-audio.js: createPianoAudio() -> { resume, noteOn, noteOff,
//                   setVolume, setReverb, setPedal, allNotesOff, analyser }
// 本文件对契约数据的具体形状做防御式归一化（字段别名/容器形态都兼容），
// 归一化失败时用内置兜底布局/预设/小曲，保证页面永远可弹。
import {
  KEY_LAYOUT, PRESETS, SCORE, SCORES, midiToName, nameToMidi,
  createFollowState, followAdvance,
} from './piano-score.js?v=20270102o';
import { createPianoAudio } from './piano-audio.js?v=20270102o';
import { createWaterfall } from './piano-waterfall.js?v=20270102o';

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
  timbre: { zh: '音色', en: 'Timbre' },
  timbreSample: { zh: '采样钢琴', en: 'Sampled piano' },
  timbreSynth: { zh: '合成', en: 'Synth' },
  sampleLoading: { zh: '采样音色加载中，加载完自动切换…', en: 'Loading sampled piano; it switches in automatically…' },
  sampleReady: { zh: '采样音色已就绪', en: 'Sampled piano ready' },
  sampleFailed: { zh: '采样加载失败，先用合成音色', en: 'Sample load failed; using synth for now' },
  pedal: { zh: '延音踏板', en: 'Sustain pedal' },
  spacePedal: { zh: '空格作踏板（开启时空格不弹音）', en: 'Space bar as pedal (Space will not play a note)' },
  lessonTitle: { zh: '示范与跟弹', en: 'Demo & Follow-Along' },
  piece: { zh: '曲目', en: 'Piece' },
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
  wfOpen: { zh: '瀑布流 ▶', en: 'Waterfall ▶' },
  wfSubtitle: { zh: '瀑布流', en: 'Waterfall' },
  wfVertical: { zh: '纵向', en: 'Vertical' },
  wfPerform: { zh: '演奏', en: 'Perform' },
  wfPlay: { zh: '▶ 播放', en: '▶ Play' },
  wfPause: { zh: '⏸ 暂停', en: '⏸ Pause' },
  wfClickPlay: { zh: '点击播放', en: 'Click to play' },
  wfProject: { zh: '段落 {n}', en: 'Part {n}' },
  wfProject1: { zh: '引子+主题', en: 'Intro+Theme' },
  wfProject2: { zh: '桥+高潮', en: 'Bridge+Climax' },
  wfProject3: { zh: '再现+尾声', en: 'Reprise+Coda' },
  wfPos: { zh: '段落 {p} · 第 {bar} 小节 · 第 {beat} 拍 · {cur} / {total} ♩', en: 'Part {p} · Bar {bar} · Beat {beat} · {cur} / {total} ♩' },
  wfFingerNote: { zh: '块上数字为推算指法', en: 'Numbers are estimated fingering' },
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
    q: { zh: '钢琴音色是哪来的？', en: 'Where does the piano sound come from?' },
    a: { zh: '采样音色为 Splendid Grand Piano（Steinway 三角钢琴，AKAI 采样，公有领域），与 VirtualPiano.io 所用音源相同，取自 github.com/sfzinstruments/SplendidGrandPiano。本站改动：选取 26 个根音与 PP/FF 两个力度层，截尾淡出并转码为 AAC 后分片内嵌加载；混响为本站生成式大厅混响。加载完成前先用合成音色兜底，也可在「音色」处切回合成对比。', en: 'The sampled piano is Splendid Grand Piano (Steinway grand, sampled by AKAI, public domain) — the same sample set used by VirtualPiano.io — via github.com/sfzinstruments/SplendidGrandPiano. Changes made here: 26 root notes × PP/FF velocity layers selected, tails trimmed with fade-out, transcoded to AAC and embedded for lazy loading; reverb is this site’s generated hall impulse. A synth voice covers you until loading finishes, and you can switch back to it under Timbre.' },
  },
  {
    q: { zh: '瀑布流是什么？', en: 'What is the waterfall view?' },
    a: { zh: '点「瀑布流」进入纵向音符块视图：右手蓝块、左手绿块从上落下，块长就是时值，落到键盘判定线时正好发声；块上数字是按手位推算的指法（1 拇指到 5 小指），左侧是滚动的和弦标记。整首曲子是 113 小节原谱（484 拍）完整播放，可拖进度、跳段落（引子+主题 / 桥+高潮 / 再现+尾声）、切速度（0.5–1.25×）和单手/双手；点画面播放/暂停，点底部键盘也能直接弹。', en: 'Tap “Waterfall” for the falling-note view: blue right-hand and green left-hand blocks fall toward the keyboard, block length is note length, and a block sounds exactly when it reaches the line. Numbers on blocks are estimated fingering (1 thumb to 5 pinky); chord symbols scroll on the left. The piece is the full 113-bar score (484 beats), with seeking, part jumps (Intro+Theme / Bridge+Climax / Reprise+Coda), 0.5–1.25× speed and one/both hands. Click the stage to play or pause; the keyboard at the bottom is playable too.' },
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
      midi,
      // 演奏层发声音高：示范发声与音块/
      // 亮键跟随 soundMidi，谱面 midi 与跟弹目标不变；缺省=midi。
      soundMidi: parseNote(n.soundMidi) ?? midi,
      start, dur,
      hand: normHand(n.hand ?? n.side ?? n.staff) || (midi < 60 ? 'left' : 'right'),
      vel: clamp(Number.isFinite(vel) ? vel : 0.8, 0.05, 1),
      timing: Number(n.timing) || 0,
      gate: clamp(Number(n.gate) || 1, 0.4, 1.05), // 停连：键保持比例（缺省全时值）
      damp: clamp(Number(n.damp) || 0, 0, 0.75), // 停连：松键半制音深度
      bar: Number(n.bar ?? n.measure ?? NaN),
    });
  }
  notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
  let tempoMap = [];
  const rawTempo = src.tempoMap ?? src.tempos ?? src.tempoChanges;
  if (Array.isArray(rawTempo)) {
    tempoMap = rawTempo.map((e) => isObj(e)
      ? { beat: Number(e.beat ?? e.start ?? e.time ?? e.pos ?? 0) || 0, bpm: Number(e.bpm ?? e.tempo ?? e.value) || 90 }
      : { beat: 0, bpm: Number(e) || 90 }).filter((e) => e.bpm > 20 && e.bpm < 1000);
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
// 曲目列表：SCORES[0] 为 Merry Christmas, Mr. Lawrence（113 小节），
// SCORES[1] 为《東南苦行山》；教学区曲目选择切换 PIECE/TOTAL_BEATS/
// tempoSegs 与瀑布流数据，示范/跟弹/瀑布流共用同一调度器。
const SCORE_LIST = (Array.isArray(SCORES) && SCORES.length ? SCORES : [SCORE]);
let scoreIdx = 0;
let CUR_SCORE = SCORE_LIST[0];
let PIECE = normScore(CUR_SCORE);
let TOTAL_BEATS = Math.max(1, Number(CUR_SCORE && CUR_SCORE.totalBeats) || 0,
  ...PIECE.notes.map((n) => n.start + n.dur));
function ensureSections() {
  if (!PIECE.sections.length) {
    const chunk = PIECE.beatsPerBar * 4;
    for (let s = 0, i = 0; s < TOTAL_BEATS; s += chunk, i++) {
      PIECE.sections.push({ name: '', nameEn: '', start: s, end: Math.min(TOTAL_BEATS, s + chunk), auto: i });
    }
  }
}
ensureSections();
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
  timbre: (() => { try { return localStorage.getItem('obg_piano_timbre') === 'synth' ? 'synth' : 'sample'; } catch (e) { return 'sample'; } })(),
  pedalLatch: false, pedalSpace: false, spacePedalMode: true, pedalDemo: false,
  speed: 1, sectionIdx: -1, // -1 = 全曲
  hand: 'both', follow: false, metronome: false, countIn: false,
};
// 瀑布流打开时播放范围恒为全曲（113 小节原谱 484 拍），与示范
// 共用同一调度器；关闭后恢复教学区分段范围。
let wfOpen = false;
const sectionRange = () => (!wfOpen && state.sectionIdx >= 0 && PIECE.sections[state.sectionIdx])
  ? PIECE.sections[state.sectionIdx]
  : { start: 0, end: TOTAL_BEATS };

/* ================= 音频（首次交互才建） ================= */
let audio = null;
let audioPromise = null;
function ensureAudio() {
  if (audio) { try { audio.resume && audio.resume(); } catch (e) {} return Promise.resolve(audio); }
  if (!audioPromise) {
    audioPromise = Promise.resolve()
      .then(() => createPianoAudio({ timbre: state.timbre, onSampleProgress: updateSampleProgress }))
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
/* 采样加载进度 UI（真实进度，加载前合成兜底） */
function updateSampleProgress(st) {
  const row = $('#sample-progress-row');
  const label = $('#sample-status');
  if (!row || !label || !st) return;
  const pct = Math.round(Math.max(0, Math.min(1, Number(st.progress) || 0)) * 100);
  if (st.status === 'loading') {
    row.hidden = false;
    $('#rng-sample').value = pct;
    $('#sample-progress-label').textContent = pct + '%';
    label.textContent = t('sampleLoading');
  } else if (st.status === 'ready') {
    row.hidden = true;
    label.textContent = state.timbre === 'sample' ? t('sampleReady') : '';
  } else if (st.status === 'error' || st.status === 'unsupported') {
    row.hidden = true;
    label.textContent = t('sampleFailed');
  }
}
function renderTimbreSeg() {
  $$('[data-timbre]').forEach((b) => b.classList.toggle('active', b.dataset.timbre === state.timbre));
}
function pedalDown() { return state.pedalLatch || state.pedalSpace || state.pedalDemo; }
function userPedalDown() { return state.pedalLatch || state.pedalSpace; }
// 用户踏板（锁存/空格）即时送音频 'user' 来源；示范踏板由调度器提前
// 排进音频时钟 'demo' 来源，视觉事件只更新 state.pedalDemo 后调用
// applyPedalVisual。任一来源踩下即延音（音频引擎内 OR）。
function applyPedal() {
  if (audio && audio.setPedal) { try { audio.setPedal(userPedalDown(), undefined, 'user'); } catch (e) {} }
  applyPedalVisual();
}
function applyPedalVisual() {
  $('#btn-pedal').classList.toggle('on', pedalDown());
  $('#btn-pedal').setAttribute('aria-pressed', pedalDown() ? 'true' : 'false');
  if (!pedalDown()) releaseSustainedColumns();
}

/* ================= 映射持久化 / 存档 ================= */
const MAP_KEY = 'obg_piano_map';
const SAVES_KEY = 'obg_piano_saves';
let mapVersion = 0; // 映射变更计数，失效 primaryCode/kbHighlight 缓存
function persistMap() {
  mapVersion++;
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
      if (midi != null) {
        // 捕获指针：拖出键外松手也能收到 pointerup，不卡音/卡柱
        try { btn.setPointerCapture(e.pointerId); } catch (err) {}
        userPress(midi, 0.85, 'kb:' + k.code);
      }
    });
    const release = () => {
      const midi = activeSources.get('kb:' + k.code);
      if (midi != null) userRelease(midi, 'kb:' + k.code);
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    kbEls.set(k.code, btn);
    kb.appendChild(btn);
  }
  refreshMappingLabels();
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
// midi -> 主键位缓存（按 mapVersion 失效）：旧版每音全表扫描+排序，
// 密集和弦/示范时在主线程反复跑，是卡顿来源之一。
let primaryCache = null;
let primaryCacheVersion = -1;
function primaryCode(midi) {
  if (primaryCacheVersion !== mapVersion) {
    primaryCache = new Map();
    for (const [code, m] of Object.entries(state.map)) {
      const cur = primaryCache.get(m);
      if (!cur || codePriority(code) < codePriority(cur)
        || (codePriority(code) === codePriority(cur)
          && (layoutOrder.get(code) ?? 999) < (layoutOrder.get(cur) ?? 999))) {
        primaryCache.set(m, code);
      }
    }
    primaryCacheVersion = mapVersion;
  }
  return primaryCache.get(midi) || null;
}
// 目标/按下时在电脑键盘图上亮哪个键：优先直达键；白键预设弹黑键时亮 Shift+低半音键
const kbHighlightCache = new Map();
let kbHighlightVersion = -1;
function kbHighlightFor(midi) {
  if (kbHighlightVersion !== mapVersion) { kbHighlightCache.clear(); kbHighlightVersion = mapVersion; }
  if (kbHighlightCache.has(midi)) return kbHighlightCache.get(midi);
  const direct = primaryCode(midi);
  const result = direct ? { code: direct, needsShift: false }
    : (primaryCode(midi - 1) ? { code: primaryCode(midi - 1), needsShift: true } : null);
  kbHighlightCache.set(midi, result);
  return result;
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
    // 捕获指针：拖出钢琴外松手也能收到 pointerup（旧版卡音+音柱不消散）
    try { piano.setPointerCapture(e.pointerId); } catch (err) {}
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
  // 兜底：捕获失败/窗口外松手时也释放，避免卡音
  window.addEventListener('pointerup', endPointer);
  window.addEventListener('pointercancel', endPointer);
  window.addEventListener('blur', () => {
    for (const [pid, midi] of [...pointerNotes]) {
      userRelease(midi, 'ptr:' + pid);
      pointerNotes.delete(pid);
    }
  });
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
// activeNotes: midi -> 按压栈 [{column, kbCode, needsShift}]。同音多源
// 重叠（示范+用户、双指同键、乐句同音重叠）时每次松键按 FIFO 释放
// 对应的那根音柱/亮键；旧版只计数、全部松开才释放，先按的音柱会
// 一直长到最高卡住。
const activeNotes = new Map();
const activeSources = new Map();  // sourceId -> midi
// 电脑键盘图亮键引用计数：多个音可共享同一键（如 60 直达、61 借
// Shift 亮同一键），松开其一不能熄掉仍按住的另一个。
const kbPressCounts = new Map();  // code -> {pressed, shift}
const kbTargetCounts = new Map(); // code -> {left, right, shift} 跟弹目标
function refreshKbKey(code) {
  const el = kbEls.get(code);
  if (!el) return;
  const p = kbPressCounts.get(code) || { pressed: 0, shift: 0 };
  const tg = kbTargetCounts.get(code) || { left: 0, right: 0, shift: 0 };
  el.classList.toggle('pressed', p.pressed > 0);
  el.classList.toggle('target-left', tg.left > 0);
  el.classList.toggle('target-right', tg.right > 0 && tg.left === 0);
  el.classList.toggle('needs-shift', p.shift > 0 || tg.shift > 0);
}
function kbCountAdd(map, code, delta) {
  const cur = map.get(code) || { pressed: 0, shift: 0, left: 0, right: 0 };
  for (const k of Object.keys(delta)) cur[k] = Math.max(0, (cur[k] || 0) + delta[k]);
  map.set(code, cur);
  refreshKbKey(code);
}
let lastNowNote = '';
function visualOn(midi, hand, exactCode) {
  const hl = exactCode ? { code: exactCode, needsShift: false } : kbHighlightFor(midi);
  const entry = {
    column: spawnColumn(midi, hand),
    kbCode: hl && kbEls.get(hl.code) ? hl.code : null,
    needsShift: !!(hl && hl.needsShift),
  };
  if (!activeNotes.has(midi)) activeNotes.set(midi, []);
  activeNotes.get(midi).push(entry);
  const pk = pianoEls.get(midi);
  if (pk) pk.classList.add('pressed');
  if (entry.kbCode) {
    kbCountAdd(kbPressCounts, entry.kbCode,
      { pressed: 1, shift: entry.needsShift ? 1 : 0 });
  }
  const name = noteName(midi);
  if (name !== lastNowNote) { lastNowNote = name; $('#now-note').textContent = name; }
}
function visualOff(midi) {
  const stack = activeNotes.get(midi);
  if (!stack || !stack.length) return;
  const entry = stack.shift(); // FIFO：释放最早按下的那次
  if (!stack.length) {
    activeNotes.delete(midi);
    const pk = pianoEls.get(midi);
    if (pk) pk.classList.remove('pressed');
  }
  if (entry.kbCode) {
    kbCountAdd(kbPressCounts, entry.kbCode,
      { pressed: -1, shift: entry.needsShift ? -1 : 0 });
  }
  releaseColumn(entry.column);
}
function soundOn(midi, vel = 0.85) {
  // 音频已就绪时同步触发（省一跳微任务延迟）；未就绪才等创建完成。
  if (audio && audio.noteOn) { try { audio.noteOn(midi, vel); } catch (e) {} return; }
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
  // 每次松键都配对一次 noteOff（音频引擎 FIFO 对应声部），同音多源
  // 不再互相扣住不释放。
  soundOff(midi);
}
function previewNote(midi) {
  visualOn(midi, midi < 60 ? 'left' : 'right');
  soundOn(midi, 0.85);
  setTimeout(() => { visualOff(midi); soundOff(midi); }, 650);
}
function allVisualOff() {
  for (const midi of [...activeNotes.keys()]) {
    while (activeNotes.has(midi)) visualOff(midi);
  }
  activeSources.clear();
}

/* ================= 特效 Canvas（图1风格：发光音块 + 星尘） ================= */
// 设计（2026-12-31 特效改版，视觉语言对齐用户参考图）：
// · 纯黑舞台上圆角发光音块自琴键上方浮起：按住时块长随按住时长
//   增长、底端贴键盘顶部发光线；松开整块上浮飘散消退；踏板延音
//   时冻结块长渐暗、抬踏板才飘散（与声音一致）。
// · 星尘粒子：按下迸发、按住沿块身拖尾、松开沿块迸散，闪烁衰减。
// · 键盘顶部紫→蓝→青渐变发光线常驻（CSS .p-piano::before，零逐帧
//   成本）；弹奏处由 Canvas 辉光斑局部增亮（指尖光点感）。
// · 暗色音块按音高紫（低）→蓝→青（高）渐变辉光；亮色保留逐键
//   彩虹色阶，同为圆角发光块 + 粒子，辉光减弱适配亮底。
// 性能（渲染不能卡）：
// · 全部辉光烘焙进预渲染精灵（音块三切片拉伸保圆角、粒子/辉光斑
//   按色相桶缓存），逐帧只有 drawImage + globalAlpha，零 shadowBlur、
//   零逐帧渐变、零布局读（几何/尺寸/DPR 全缓存）。
// · 粒子对象池 + 硬上限 + 每帧发射预算；音块上限淘汰只动已释放/
//   延音块，绝不抽走按住的块；只清/只画横滚可见区（含粒子范围
//   并集防残影）；DPR 封顶 1.25；粒子/辉光斑暗色 'lighter' 叠加，
//   音块本体 source-over（大面积叠加在软件渲染下太贵，黑底上同样亮）。
// · 块只存 midi，x/宽每帧查几何缓存：黑键居中、resize/断点切换后
//   块随键走不脱节、横滚时 canvas 在 inner 内天然对齐（上轮修复保留）。
const columns = []; // {midi, hand, born, state:'held'|'sustained'|'released', releasedAt, releaseH, seed, lastEmit}
const columnPool = [];
const MAX_COLUMNS = 90;
const particles = []; // {x, y, vx, vy, born, ttl, size, midi, phase}
const particlePool = [];
const fxReducedMotion = typeof matchMedia === 'function'
  && matchMedia('(prefers-reduced-motion: reduce)').matches;
const MAX_PARTICLES = fxReducedMotion ? 60 : 220;
let canvasEl = null;
let canvasCtx = null;
let canvasCssW = 0;
let canvasCssH = 196;
let canvasDpr = 1;
let visibleRange = { left: 0, right: Infinity };
let lastDrawnRange = null; // 上帧实际画过的范围，与当前可见区取并集清屏防残影
let lastDrawAt = 0;
const drawMsSamples = []; // 特效绘制耗时采样（debug perf 量化用）
const keyGeom = new Map(); // midi -> {x（中心）, w}
let rafId = 0;
let fpsFrames = 0;
let fpsValue = 0;
let fpsLastT = performance.now();

function computeKeyGeometry() {
  keyGeom.clear();
  for (const [midi, el] of pianoEls) {
    // 黑键 CSS translateX(-50%)：offsetLeft 即视觉中心；白键取中心。
    const x = isBlack(midi) ? el.offsetLeft : el.offsetLeft + el.offsetWidth / 2;
    const w = isBlack(midi) ? 15 : Math.max(10, el.offsetWidth * 0.58);
    keyGeom.set(midi, { x, w });
  }
}
function updateVisibleRange() {
  const scroll = $('#piano-scroll');
  if (!scroll) return;
  visibleRange = {
    left: scroll.scrollLeft - 90,
    right: scroll.scrollLeft + scroll.clientWidth + 90,
  };
}
function sizeCanvas(force = false) {
  if (!canvasEl) canvasEl = $('#note-canvas');
  const inner = $('#piano-inner');
  const w = inner.clientWidth;
  const h = canvasEl.clientHeight || 196;
  // 特效是辉光，DPR 封顶 1.5 省填充率，肉眼无差
  const dpr = Math.min(1.25, window.devicePixelRatio || 1);
  if (force || w !== canvasCssW || h !== canvasCssH || dpr !== canvasDpr) {
    canvasCssW = w; canvasCssH = h; canvasDpr = dpr;
    canvasEl.width = Math.round(w * dpr);
    canvasEl.height = Math.round(h * dpr);
    canvasCtx = canvasEl.getContext('2d');
    lastDrawnRange = { left: 0, right: Infinity }; // 尺寸变化后全清防残影
  }
  if (!canvasCtx) canvasCtx = canvasEl.getContext('2d');
  canvasCtx.setTransform(canvasDpr, 0, 0, canvasDpr, 0, 0);
  return { w: canvasCssW, h: canvasCssH };
}
// 音高→色相：暗色紫（低音）→蓝→青（高音），对齐参考图；亮色逐键彩虹。
function fxHue(midi) {
  const t = (midi - 21) / 87;
  return state.theme === 'light' ? t * 300 : 275 - t * 92;
}
function fxSatLig() {
  return state.theme === 'light' ? [88, 50] : [96, 62];
}
function rr(c, x, y, w, h, r) {
  c.beginPath();
  if (c.roundRect) c.roundRect(x, y, w, h, r);
  else c.rect(x, y, w, h);
}
// 音块精灵 72×192：圆角块芯（底亮→顶柔）+ 多层辉光 + 内芯亮线，
// 全部一次烘焙。绘制时三切片（顶帽/中段拉伸/底帽）保圆角不变形。
const spriteCache = new Map();
function blockSprite(midi) {
  const key = 'b:' + state.theme + ':' + midi;
  let sprite = spriteCache.get(key);
  if (sprite) return sprite;
  const hue = fxHue(midi);
  const [sat, lig] = fxSatLig();
  const glowScale = state.theme === 'light' ? 0.5 : 1;
  sprite = document.createElement('canvas');
  sprite.width = 72; sprite.height = 192;
  const c = sprite.getContext('2d');
  // 外辉光（多层扩张圆角块，纵向渐隐）
  for (const [exp, a] of [[17, 0.09], [12, 0.13], [7.5, 0.19], [3.5, 0.26]]) {
    const g = c.createLinearGradient(0, 184, 0, 8);
    g.addColorStop(0, `hsla(${hue}, ${sat}%, ${lig}%, ${a * glowScale})`);
    g.addColorStop(1, `hsla(${hue}, ${sat}%, ${lig}%, ${a * 0.45 * glowScale})`);
    c.fillStyle = g;
    rr(c, 22 - exp, 16 - exp * 0.7, 28 + exp * 2, 160 + exp * 1.4, 14 + exp);
    c.fill();
  }
  // 块芯：底端近白亮（贴发光线处最亮）→ 中段饱和 → 顶端柔亮
  const core = c.createLinearGradient(0, 176, 0, 16);
  core.addColorStop(0, `hsla(${hue}, ${sat}%, ${Math.min(90, lig + 26)}%, 0.98)`);
  core.addColorStop(0.32, `hsla(${hue}, ${sat}%, ${lig + 8}%, 0.96)`);
  core.addColorStop(0.78, `hsla(${hue}, ${sat}%, ${lig}%, 0.94)`);
  core.addColorStop(1, `hsla(${hue}, ${sat}%, ${lig + 14}%, 0.92)`);
  c.fillStyle = core;
  rr(c, 22, 16, 28, 160, 14);
  c.fill();
  // 内芯亮线
  const inner = c.createLinearGradient(0, 168, 0, 24);
  inner.addColorStop(0, `rgba(255,255,255,${state.theme === 'light' ? 0.4 : 0.55})`);
  inner.addColorStop(1, 'rgba(255,255,255,0.06)');
  c.fillStyle = inner;
  rr(c, 31, 24, 10, 144, 5);
  c.fill();
  // 顶端/底端亮点（径向辉光烘焙，运行时零 shadowBlur）
  for (const [cy, r, a] of [[27, 19, 0.5], [170, 17, 0.65]]) {
    const head = c.createRadialGradient(36, cy, 0, 36, cy, r);
    head.addColorStop(0, `hsla(${hue}, ${sat}%, ${Math.min(94, lig + 30)}%, ${a})`);
    head.addColorStop(1, `hsla(${hue}, ${sat}%, ${lig}%, 0)`);
    c.fillStyle = head;
    c.fillRect(36 - r, cy - r, r * 2, r * 2);
  }
  if (spriteCache.size > 320) spriteCache.clear();
  spriteCache.set(key, sprite);
  return sprite;
}
// 星尘精灵 32×32，按色相桶缓存（每主题至多 ~16 张）。
function particleSprite(midi) {
  const hue = fxHue(midi);
  const bucket = Math.round(hue / 24);
  const key = 'p:' + state.theme + ':' + bucket;
  let sprite = spriteCache.get(key);
  if (sprite) return sprite;
  const [sat, lig] = fxSatLig();
  sprite = document.createElement('canvas');
  sprite.width = 32; sprite.height = 32;
  const c = sprite.getContext('2d');
  const g = c.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, state.theme === 'light'
    ? `hsla(${hue}, ${sat}%, ${lig + 18}%, 1)` : 'rgba(255,255,255,1)');
  g.addColorStop(0.2, `hsla(${hue}, ${sat}%, ${Math.min(88, lig + 22)}%, 0.95)`);
  g.addColorStop(0.5, `hsla(${hue}, ${sat}%, ${lig}%, 0.4)`);
  g.addColorStop(1, `hsla(${hue}, ${sat}%, ${lig}%, 0)`);
  c.fillStyle = g;
  c.fillRect(0, 0, 32, 32);
  spriteCache.set(key, sprite);
  return sprite;
}
// 发光线局部增亮斑 128×64（椭圆径向，按色相桶缓存）。
function glowSpotSprite(midi) {
  const hue = fxHue(midi);
  const bucket = Math.round(hue / 24);
  const key = 'g:' + state.theme + ':' + bucket;
  let sprite = spriteCache.get(key);
  if (sprite) return sprite;
  const [sat, lig] = fxSatLig();
  sprite = document.createElement('canvas');
  sprite.width = 128; sprite.height = 64;
  const c = sprite.getContext('2d');
  c.save();
  c.translate(64, 32);
  c.scale(1, 0.5);
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 64);
  g.addColorStop(0, `hsla(${hue}, ${sat}%, ${Math.min(92, lig + 28)}%, ${state.theme === 'light' ? 0.5 : 0.85})`);
  g.addColorStop(0.45, `hsla(${hue}, ${sat}%, ${lig}%, ${state.theme === 'light' ? 0.22 : 0.4})`);
  g.addColorStop(1, `hsla(${hue}, ${sat}%, ${lig}%, 0)`);
  c.fillStyle = g;
  c.fillRect(-64, -64, 128, 128);
  c.restore();
  spriteCache.set(key, sprite);
  return sprite;
}
// 空闲时分片预热当前主题全部精灵，首弹/密集段不现烘焙卡帧。
let prewarmToken = 0;
function prewarmFxSprites() {
  const token = ++prewarmToken;
  let midi = 21;
  const step = () => {
    if (token !== prewarmToken) return;
    const end = Math.min(108, midi + 11);
    for (; midi <= end; midi++) {
      blockSprite(midi); particleSprite(midi); glowSpotSprite(midi);
    }
    if (midi <= 108) {
      if (window.requestIdleCallback) requestIdleCallback(step, { timeout: 600 });
      else setTimeout(step, 0);
    }
  };
  if (window.requestIdleCallback) requestIdleCallback(step, { timeout: 600 });
  else setTimeout(step, 0);
}
function spawnParticles(x, y, midi, count, opts = {}) {
  const now = performance.now();
  const spread = opts.spread ?? 16;
  const up = opts.up ?? 46;
  for (let i = 0; i < count; i++) {
    if (particles.length >= MAX_PARTICLES) return;
    const pt = particlePool.pop() || {};
    pt.x = x + (Math.random() - 0.5) * spread;
    pt.y = y + (Math.random() - 0.5) * (opts.spreadY ?? 8);
    pt.vx = (Math.random() - 0.5) * 34;
    pt.vy = -(14 + Math.random() * up);
    pt.born = now;
    pt.ttl = 650 + Math.random() * 750;
    pt.size = 5.5 + Math.random() * 8.5;
    pt.midi = midi;
    pt.phase = Math.random() * Math.PI * 2;
    particles.push(pt);
  }
}
function spawnColumn(midi, hand) {
  if (columns.length >= MAX_COLUMNS) {
    // 淘汰最旧的非按住块；全是按住时才淘汰最旧按住（88 键全按的极端）
    let idx = columns.findIndex((c) => c.state !== 'held');
    if (idx < 0) idx = 0;
    columnPool.push(columns.splice(idx, 1)[0]);
  }
  const col = columnPool.pop() || {};
  col.midi = midi;
  col.hand = hand || null;
  col.born = performance.now();
  col.state = 'held';
  col.releasedAt = 0;
  col.releaseH = 0;
  col.seed = Math.random() * Math.PI * 2;
  col.lastEmit = col.born;
  columns.push(col);
  // 按下迸发星尘（仅可见区，省离屏开销）
  const geom = keyGeom.get(midi);
  if (geom && geom.x >= visibleRange.left && geom.x <= visibleRange.right) {
    spawnParticles(geom.x, (canvasCssH || 196) - 6, midi,
      fxReducedMotion ? 2 : 8, { spread: 30, up: 66 });
  }
  startCanvasLoop();
  return col;
}
function columnHeight(col, now) {
  const H = canvasCssH || 196;
  if (col.state === 'held') {
    const held = (now - col.born) / 1000;
    // 快速升起后缓长（ease-out），按住越久块越长，封顶留辉光边距
    return Math.min(H - 26, 26 + (H - 52) * (1 - Math.exp(-held * 0.85)));
  }
  return col.releaseH; // 延音/飘散：块长冻结，靠上浮+淡出消散
}
function columnLift(col, now) {
  if (col.state === 'held') return 0;
  const t = (now - col.releasedAt) / 1000;
  if (col.state === 'sustained') return Math.min(14, t * 5); // 延音缓浮
  return 72 * (1 - Math.exp(-t * 1.9)); // 松开上浮飘散
}
function releaseColumn(col) {
  if (!col || col.state !== 'held') return;
  const now = performance.now();
  col.releaseH = columnHeight(col, now);
  col.releasedAt = now;
  const geom = keyGeom.get(col.midi);
  const visible = geom && geom.x >= visibleRange.left && geom.x <= visibleRange.right;
  if (pedalDown()) {
    col.state = 'sustained'; // 踏板延音：块留住渐暗，抬踏板再飘散
    if (visible) spawnParticles(geom.x, (canvasCssH || 196) - col.releaseH,
      col.midi, fxReducedMotion ? 1 : 4, { spread: 20, up: 34 });
  } else {
    col.state = 'released';
    if (visible) spawnParticles(geom.x,
      (canvasCssH || 196) - col.releaseH * 0.55, col.midi,
      fxReducedMotion ? 2 : 8, { spread: 22, spreadY: col.releaseH * 0.8, up: 52 });
  }
  startCanvasLoop();
}
function releaseSustainedColumns() {
  const now = performance.now();
  for (const col of columns) {
    if (col.state === 'sustained') {
      col.state = 'released';
      col.releasedAt = now;
      const geom = keyGeom.get(col.midi);
      if (geom && geom.x >= visibleRange.left && geom.x <= visibleRange.right) {
        spawnParticles(geom.x, (canvasCssH || 196) - col.releaseH * 0.5,
          col.midi, fxReducedMotion ? 1 : 5,
          { spread: 20, spreadY: col.releaseH * 0.7, up: 48 });
      }
    }
  }
  startCanvasLoop();
}
function drawColumns(now) {
  const { w, h } = sizeCanvas();
  const ctx = canvasCtx;
  const dt = lastDrawAt ? Math.min(0.05, (now - lastDrawAt) / 1000) : 0.016;
  lastDrawAt = now;
  // 清屏范围 = 当前可见区 ∪ 上帧范围：resize/横滚后旧位置的像素
  // 不在当前可见区内，只清可见区会留残影（实测复现）。
  // 只清上帧实际画过的范围（残影只可能在那里；resize 时该范围被
  // 置为全幅）。比清整个可见区省大量填充。
  if (lastDrawnRange) {
    const clearLeft = Math.max(0, lastDrawnRange.left);
    const clearRight = Math.min(w, lastDrawnRange.right);
    if (clearRight > clearLeft) ctx.clearRect(clearLeft, 0, clearRight - clearLeft, h);
  }
  const dark = state.theme !== 'light';
  let drawnLeft = Infinity;
  let drawnRight = -Infinity;
  const noteBounds = (x0, x1) => {
    if (x0 < drawnLeft) drawnLeft = x0;
    if (x1 > drawnRight) drawnRight = x1;
  };
  // 1) 发光线局部增亮（按住/延音处辉光斑，暗色叠加发光）
  ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over';
  for (const col of columns) {
    if (col.state === 'released') continue;
    const geom = keyGeom.get(col.midi);
    if (!geom || geom.x < visibleRange.left || geom.x > visibleRange.right) continue;
    ctx.globalAlpha = col.state === 'held' ? 0.75 : 0.34;
    ctx.drawImage(glowSpotSprite(col.midi), geom.x - 33, h - 22, 66, 26);
    noteBounds(geom.x - 33, geom.x + 33);
  }
  // 2) 发光音块（三切片拉伸）+ 按住拖尾星尘发射（每帧预算封顶）
  ctx.globalCompositeOperation = 'source-over';
  let emitBudget = fxReducedMotion ? 3 : 16;
  for (let i = columns.length - 1; i >= 0; i--) {
    const col = columns[i];
    let alpha;
    if (col.state === 'held') {
      alpha = 0.94 + 0.05 * Math.sin(now / 190 + col.seed); // 辉光微呼吸
    } else if (col.state === 'sustained') {
      const age = (now - col.releasedAt) / 1000;
      if (age > 6) { // 踏板久踩兜底飘散，防块无限堆积
        col.state = 'released'; col.releasedAt = now;
        alpha = 0.3;
      } else {
        alpha = Math.max(0.22, 0.78 - age * 0.4);
      }
    } else {
      const age = (now - col.releasedAt) / 1000;
      if (age > 1.05) {
        columns.splice(i, 1);
        columnPool.push(col);
        continue;
      }
      alpha = 0.97 * Math.pow(1 - age / 1.05, 0.7);
    }
    const geom = keyGeom.get(col.midi);
    if (!geom || geom.x < visibleRange.left || geom.x > visibleRange.right) continue;
    const len = columnHeight(col, now);
    const lift = columnLift(col, now);
    const bottomY = h - lift + 4; // 底端贴发光线（辉光微微溢到线下）
    const drawW = geom.w * 2.35; // 精灵含辉光边距，块芯约占 39%
    const drawH = len + 28;
    const drawX = geom.x - drawW / 2;
    const drawY = bottomY - len - 14;
    const cap = Math.min(34, drawH * 0.42);
    const sprite = blockSprite(col.midi);
    ctx.globalAlpha = alpha;
    ctx.drawImage(sprite, 0, 0, 72, 44, drawX, drawY, drawW, cap);
    ctx.drawImage(sprite, 0, 44, 72, 104, drawX, drawY + cap, drawW, drawH - cap * 2);
    ctx.drawImage(sprite, 0, 148, 72, 44, drawX, drawY + drawH - cap, drawW, cap);
    noteBounds(drawX, drawX + drawW);
    // 拖尾：按住时沿块身持续冒星尘；延音少量
    const emitEvery = col.state === 'held' ? 78 : 240;
    if (col.state !== 'released' && emitBudget > 0
        && now - col.lastEmit >= emitEvery) {
      col.lastEmit = now;
      emitBudget--;
      spawnParticles(geom.x + (Math.random() - 0.5) * drawW * 0.95,
        bottomY - Math.random() * len * 0.85, col.midi, 1,
        { spread: 6, spreadY: 6, up: 30 });
    }
  }
  // 3) 星尘粒子：上浮 + 闪烁 + 衰减（对象池、上限、可见区裁剪）
  ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over';
  for (let i = particles.length - 1; i >= 0; i--) {
    const pt = particles[i];
    const age = now - pt.born;
    if (age >= pt.ttl) {
      particles[i] = particles[particles.length - 1];
      particles.pop();
      particlePool.push(pt);
      continue;
    }
    pt.vy -= 13 * dt; // 浮力上飘
    pt.vx *= 1 - 0.55 * dt;
    pt.x += (pt.vx + Math.sin(now / 260 + pt.phase) * 7) * dt;
    pt.y += pt.vy * dt;
    if (pt.x < visibleRange.left || pt.x > visibleRange.right
        || pt.y < -16 || pt.y > h + 8) continue;
    const frac = age / pt.ttl;
    const twinkle = 0.55 + 0.45 * Math.sin(now * 0.013 + pt.phase * 6.28);
    ctx.globalAlpha = Math.min(1, Math.min(1, age / 90) * (1 - frac) * twinkle * (dark ? 1 : 1.3));
    const s = pt.size * (0.75 + 0.55 * frac);
    ctx.drawImage(particleSprite(pt.midi), pt.x - s / 2, pt.y - s / 2, s, s);
    noteBounds(pt.x - s / 2, pt.x + s / 2);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  lastDrawnRange = drawnRight > drawnLeft
    ? { left: drawnLeft - 8, right: drawnRight + 8 } : null;
}
// 单一 rAF 主循环：示范视觉事件队列 + 特效绘制 + 进度 UI 节流。
// 旧版示范视觉靠逐音 setTimeout，与音频同病；现在音频提前排进
// 音频时钟，视觉事件在此按帧批量派发，不阻塞音频。
let visualQueue = []; // {t(performance.now), type:'on'|'off'|'pedal', note?, midi?, down?}
let visualQueueDirty = false;
let lastProgressUiAt = 0;
function queueVisual(ev) {
  visualQueue.push(ev);
  visualQueueDirty = true;
  startCanvasLoop();
}
function clearVisualQueue() { visualQueue = []; visualQueueDirty = false; }
function processVisualQueue(now) {
  if (!visualQueue.length) return;
  if (visualQueueDirty) {
    visualQueue.sort((a, b) => a.t - b.t);
    visualQueueDirty = false;
  }
  let n = 0;
  while (n < visualQueue.length && visualQueue[n].t <= now) {
    const ev = visualQueue[n++];
    if (ev.type === 'on') demoVisualOn(ev.note);
    else if (ev.type === 'off') demoVisualOff(ev.midi);
    else if (ev.type === 'pedal') {
      state.pedalDemo = ev.down;
      applyPedalVisual();
    }
  }
  if (n) visualQueue.splice(0, n);
}
let loopRunning = false;
function startCanvasLoop() {
  // loopRunning 守卫：tick 内派发视觉事件会经 spawnColumn 回调本函数，
  // 只靠 rafId 判断会链式增殖出多条 rAF 循环烧 CPU（实测复现）。
  if (loopRunning) return;
  loopRunning = true;
  const tick = (now) => {
    rafId = 0;
    fpsFrames++;
    if (now - fpsLastT >= 500) {
      fpsValue = Math.round((fpsFrames * 1000) / (now - fpsLastT));
      fpsFrames = 0; fpsLastT = now;
    }
    processVisualQueue(now);
    const drawT0 = performance.now();
    drawColumns(now);
    drawMsSamples.push(performance.now() - drawT0);
    if (drawMsSamples.length > 900) drawMsSamples.splice(0, 300);
    if (demo.playing && now - lastProgressUiAt >= 50) {
      lastProgressUiAt = now;
      updateProgressUI(demoBeatNow());
      updatePhrase(demoBeatNow());
    }
    if (columns.length || particles.length || visualQueue.length || demo.playing) {
      rafId = requestAnimationFrame(tick);
    } else {
      loopRunning = false;
      lastDrawAt = 0;
      const { w, h } = sizeCanvas();
      canvasCtx.clearRect(0, 0, w, h);
      lastDrawnRange = null;
    }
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
function buildTempoSegs() {
  const segs = [];
  let sec = 0;
  for (let i = 0; i < PIECE.tempoMap.length; i++) {
    const cur = PIECE.tempoMap[i];
    const nextBeat = i + 1 < PIECE.tempoMap.length ? PIECE.tempoMap[i + 1].beat : Infinity;
    segs.push({ beat: cur.beat, bpm: cur.bpm, sec, nextBeat });
    if (nextBeat !== Infinity) sec += (nextBeat - cur.beat) * 60 / cur.bpm;
  }
  return segs;
}
let tempoSegs = buildTempoSegs();
function beatToSec(beat) {
  let seg = tempoSegs[0];
  for (const s of tempoSegs) { if (beat >= s.beat) seg = s; else break; }
  return seg.sec + (beat - seg.beat) * 60 / seg.bpm;
}
function bpmAt(beat) {
  let bpm = tempoSegs[0].bpm;
  for (const s of tempoSegs) { if (beat >= s.beat) bpm = s.bpm; else break; }
  return Math.min(bpm, 240); // 节拍器/预备拍速度上限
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

/* ================= 示范演奏（音频时钟 lookahead 调度） ================= */
// 旧版：25ms setInterval + 每音 setTimeout 触发 noteOn，音频发声时刻
// = 主线程回调时刻，帧阻塞/布局抖动直接变成听感卡顿（实测 setTimeout
// 抖动 p95 约 8ms、最大 27ms，与乐谱左右手 15ms 人性化偏移同量级，
// 密集段左右手次序都会被抖乱）。
// 新版：调度器提前 0.45s 把 noteOn/noteOff/踏板排进 WebAudio 时钟
// （样本级准确，主线程卡顿不影响已排音符）；亮键/音柱视觉事件进
// rAF 队列按帧批量派发。暂停/跳段/变速用 releaseTagged 精确取消
// 已排未响的示范音，不误伤用户按住的音。
const demoActive = new Map(); // midi -> count（仅视觉层）
const DEMO_LOOKAHEAD_SEC = 0.45;
const demo = {
  playing: false, beat: 0, anchorBeat: 0, anchorSec: 0, anchorCtx: 0,
  anchorPerf: 0, timer: 0, noteIdx: 0, pedalIdx: 0, pedalAudioIdx: 0, clickBeat: 0,
  started: false, scheduledNotes: 0, tickLateMaxMs: 0, lastTickAt: 0,
};
function secToBeat(scoreSec) {
  let seg = tempoSegs[0];
  for (const s of tempoSegs) { if (scoreSec >= s.sec) seg = s; else break; }
  return seg.beat + (scoreSec - seg.sec) * seg.bpm / 60;
}
function demoCtxNow() {
  return audio && audio.ctx ? audio.ctx.currentTime : null;
}
function ctxTimeForBeat(beat) {
  return demo.anchorCtx + (beatToSec(beat) - demo.anchorSec) / state.speed;
}
function perfTimeForCtx(ctxT) {
  const now = demoCtxNow();
  if (now == null) return performance.now();
  return performance.now() + (ctxT - now) * 1000;
}
function demoBeatNow() {
  if (!demo.playing) return demo.beat;
  const ctxNow = demoCtxNow();
  if (ctxNow != null) {
    const scoreSec = demo.anchorSec + (ctxNow - demo.anchorCtx) * state.speed;
    return secToBeat(scoreSec);
  }
  const elapsedSec = (performance.now() - demo.anchorPerf) / 1000;
  return secToBeat(demo.anchorSec + elapsedSec * state.speed);
}
function demoVisualOn(note) {
  const sm = note.soundMidi ?? note.midi; // 音块/亮键与发声一致
  demoActive.set(sm, (demoActive.get(sm) || 0) + 1);
  visualOn(sm, note.hand);
}
function demoVisualOff(midi) {
  const n = (demoActive.get(midi) || 1) - 1;
  if (n <= 0) demoActive.delete(midi); else demoActive.set(midi, n);
  visualOff(midi);
}
function silenceDemo() {
  clearVisualQueue();
  for (const midi of [...demoActive.keys()]) {
    while (demoActive.has(midi)) demoVisualOff(midi);
  }
  if (audio && audio.releaseTagged) { try { audio.releaseTagged('demo'); } catch (e) {} }
  if (audio && audio.clearPedalSchedule) { try { audio.clearPedalSchedule('demo'); } catch (e) {} }
  if (state.pedalDemo) { state.pedalDemo = false; applyPedalVisual(); }
}
function demoSeek(beat) {
  const range = sectionRange();
  demo.beat = clamp(beat, range.start, range.end);
  silenceDemo();
  demo.noteIdx = PIECE.notes.findIndex((n) => n.start >= demo.beat - 1e-6 && n.start < range.end);
  if (demo.noteIdx < 0) demo.noteIdx = PIECE.notes.length;
  demo.pedalIdx = PIECE.pedals.findIndex((p) => p.beat >= demo.beat - 1e-6);
  if (demo.pedalIdx < 0) demo.pedalIdx = PIECE.pedals.length;
  demo.pedalAudioIdx = demo.pedalIdx;
  demo.clickBeat = Math.ceil(demo.beat - 1e-6);
  updateProgressUI(demo.beat);
  updatePhrase(demo.beat);
}
function pedalStateAtBeat(beat) {
  let down = false;
  for (const p of PIECE.pedals) { if (p.beat <= beat) down = p.down; else break; }
  return down;
}
function anchorDemoAt(beat, ctxTime) {
  demo.anchorBeat = beat;
  demo.anchorSec = beatToSec(beat);
  const ctxNow = demoCtxNow();
  demo.anchorCtx = ctxTime != null ? ctxTime
    : (ctxNow != null ? ctxNow + 0.06 : 0);
  demo.anchorPerf = performance.now()
    + (ctxNow != null ? (demo.anchorCtx - ctxNow) * 1000 : 60);
  // 起锚点踏板初始状态：跳进乐句中间时踏板可能正踩着，旧版只排
  // 之后的事件，延音与音柱延音态全丢。
  const pedalDownAtAnchor = pedalStateAtBeat(beat);
  if (audio && audio.setPedal) {
    try { audio.setPedal(pedalDownAtAnchor, demo.anchorCtx, 'demo'); } catch (e) {}
  }
  queueVisual({ t: perfTimeForCtx(demo.anchorCtx), type: 'pedal', down: pedalDownAtAnchor });
}
function demoScheduleTick() {
  if (!demo.playing) return;
  const tickAt = performance.now();
  if (demo.lastTickAt) {
    demo.tickLateMaxMs = Math.max(demo.tickLateMaxMs, tickAt - demo.lastTickAt - 25);
  }
  demo.lastTickAt = tickAt;
  const range = sectionRange();
  const nowBeat = demoBeatNow();
  if (nowBeat >= range.end) {
    if (state.loop && range.end > range.start) {
      const endCtx = ctxTimeForBeat(range.end);
      demoSeek(range.start);
      demo.playing = true;
      anchorDemoAt(range.start, Math.max(endCtx, (demoCtxNow() || 0) + 0.03));
    } else {
      demoStop(true);
      setStatus('#lesson-status', t('demoDone'));
      return;
    }
  }
  const ctxNow = demoCtxNow();
  const horizonCtx = ctxNow != null ? ctxNow + DEMO_LOOKAHEAD_SEC
    : demo.anchorCtx + ((performance.now() - demo.anchorPerf) / 1000 + DEMO_LOOKAHEAD_SEC);
  const horizonBeat = secToBeat(demo.anchorSec + (horizonCtx - demo.anchorCtx) * state.speed);
  // 踏板音频事件提前更久排入（覆盖最长音符时值）且先于音符：
  // noteOff 在调度时刻就要按其发声时刻的踏板状态判定延音，
  // 踏板时间轴必须先完整。视觉踏板事件仍按正常提前量走队列。
  const pedalHorizonBeat = secToBeat(demo.anchorSec
    + (horizonCtx + 5 - demo.anchorCtx) * state.speed);
  while (demo.pedalAudioIdx < PIECE.pedals.length) {
    const p = PIECE.pedals[demo.pedalAudioIdx];
    if (p.beat >= range.end || p.beat > pedalHorizonBeat) break;
    demo.pedalAudioIdx++;
    if (audio && audio.setPedal) {
      try { audio.setPedal(p.down, ctxTimeForBeat(p.beat), 'demo'); } catch (e) {}
    }
  }
  while (demo.noteIdx < PIECE.notes.length) {
    const note = PIECE.notes[demo.noteIdx];
    if (note.start >= range.end || note.start > horizonBeat) break;
    demo.noteIdx++;
    if (state.hand !== 'both' && note.hand !== state.hand) continue;
    const onBeat = note.start + (note.timing || 0); // rubato + 和弦展开微偏移
    const offBeat = onBeat + note.dur * (note.gate ?? 1); // 停连 gate（视觉 off 同步）
    const onCtx = ctxTimeForBeat(onBeat);
    const offCtx = ctxTimeForBeat(offBeat);
    const soundMidi = note.soundMidi ?? note.midi; // 演奏层发声音高
    if (audio && audio.noteOn) {
      try {
        audio.noteOn(soundMidi, note.vel, onCtx, 'demo');
        audio.noteOff(soundMidi, offCtx, { damp: note.damp || 0 }); // 半制音，踏板下也出凹口
      } catch (e) {}
    }
    demo.scheduledNotes++;
    queueVisual({ t: perfTimeForCtx(onCtx), type: 'on', note });
    queueVisual({ t: perfTimeForCtx(offCtx), type: 'off', midi: soundMidi });
  }
  while (demo.pedalIdx < PIECE.pedals.length) {
    const p = PIECE.pedals[demo.pedalIdx];
    if (p.beat >= range.end || p.beat > horizonBeat) break;
    demo.pedalIdx++;
    queueVisual({ t: perfTimeForCtx(ctxTimeForBeat(p.beat)), type: 'pedal', down: p.down });
  }
  if (state.metronome) {
    while (demo.clickBeat < range.end && demo.clickBeat <= horizonBeat) {
      const b = demo.clickBeat++;
      if (b >= 509 && b < 513.5) continue; // B→C 拼接休止压缩段不打拍
      const accent = Math.round(b) % PIECE.beatsPerBar === 0;
      const delay = Math.max(0, perfTimeForCtx(ctxTimeForBeat(b)) - performance.now());
      setTimeout(() => click(accent), delay);
    }
  } else {
    demo.clickBeat = Math.max(demo.clickBeat, Math.ceil(nowBeat));
  }
}
async function demoPlay() {
  // 先等音频引擎就绪再起锚：旧版不等，创建引擎的长任务（实测
  // 170–300ms）把开头几个音挤成一团。
  await ensureAudio();
  if (state.follow) setFollow(false);
  const range = sectionRange();
  if (demo.beat >= range.end - 1e-6 || demo.beat < range.start) demoSeek(range.start);
  const ok = await runCountIn(demo.beat);
  if (!ok) return;
  demo.playing = true;
  demo.started = true;
  demo.lastTickAt = 0;
  anchorDemoAt(demo.beat);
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
/* 示范与瀑布流共用的跳转/变速/换手：都经 demoSeek 的 silenceDemo
 * 取消已排入音频时钟的音符再重新锚定，杜绝重复调度与串音。 */
function seekBeat(beat) {
  const wasPlaying = demo.playing;
  demoSeek(beat);
  demo.started = true;
  if (wasPlaying) {
    demo.playing = true;
    anchorDemoAt(demo.beat);
    demoScheduleTick();
  }
  updateDemoButton();
}
function setSpeed(v) {
  const speed = Number(v) || 1;
  // 教学区与瀑布流两组速度按钮按值同步 active
  $$('[data-speed]').forEach((b) => b.classList.toggle('active', Number(b.dataset.speed) === speed));
  const wasPlaying = demo.playing;
  if (wasPlaying) demo.beat = demoBeatNow();
  state.speed = speed;
  if (wasPlaying) {
    demoSeek(demo.beat); // 含 silenceDemo：取消旧速度已排音符
    demo.playing = true;
    anchorDemoAt(demo.beat);
    demoScheduleTick();
  }
  if (state.follow && state.metronome) setFollow(true);
}
function setHand(v) {
  state.hand = ['left', 'right'].includes(v) ? v : 'both';
  const sel = $('#sel-hand');
  if (sel) sel.value = state.hand;
  $$('[data-wf-hand]').forEach((b) => b.classList.toggle('active', b.dataset.wfHand === state.hand));
  if (state.follow) { resetFollow(); setStatus('#lesson-status', t('followStart')); }
  // 播放中换手：已排入 lookahead 的另一只手音符必须取消，
  // 保证发声与瀑布流显示的手过滤一致。
  if (demo.playing) seekBeat(demoBeatNow());
}
let lastProgressText = '';
let lastProgressSlider = -1;
function updateProgressUI(beat) {
  const range = sectionRange();
  const span = Math.max(0.001, range.end - range.start);
  const pct = clamp((beat - range.start) / span, 0, 1);
  const slider = $('#rng-progress');
  const sliderVal = Math.round(pct * 1000);
  if (document.activeElement !== slider && sliderVal !== lastProgressSlider) {
    lastProgressSlider = sliderVal;
    slider.value = String(sliderVal);
  }
  const text = `${Math.max(0, Math.floor(beat - range.start))} / ${Math.round(span)} ♩`;
  if (text !== lastProgressText) {
    lastProgressText = text;
    $('#progress-label').textContent = text;
  }
}
let lastPhraseText = '';
function updatePhrase(beat) {
  const idx = PIECE.sections.findIndex((s) => beat >= s.start && beat < s.end);
  const sec = idx >= 0 ? PIECE.sections[idx] : PIECE.sections[PIECE.sections.length - 1];
  // 小节号按当前曲 barStartBeat 算（首曲引子 12/8 每小节 6 拍，
  // 第二首全程 4/4），无表时退回 beatsPerBar 均分。
  const bsb = CUR_SCORE && CUR_SCORE.barStartBeat;
  let bar = Math.floor(beat / PIECE.beatsPerBar) + 1;
  let beatInBar = Math.floor(beat % PIECE.beatsPerBar) + 1;
  if (Array.isArray(bsb) && bsb.length > 1) {
    let lo = 0, hi = bsb.length - 2;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (bsb[mid] <= beat + 1e-9) lo = mid; else hi = mid - 1;
    }
    bar = lo + 1;
    beatInBar = Math.floor(beat - bsb[lo]) + 1;
  }
  const text = t('phraseLabel', {
    section: sec ? sectionName(sec, Math.max(0, idx)) : t('wholePiece'),
    bar, beat: beatInBar,
  });
  if (text !== lastPhraseText) {
    lastPhraseText = text;
    $('#phrase-label').textContent = text;
  }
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
let targetPianoEls = [];
function clearTargetHighlight() {
  for (const el of targetPianoEls) el.classList.remove('target-left', 'target-right');
  targetPianoEls = [];
  // 电脑键盘图目标走引用计数，与 pressed/needs-shift 互不误熄
  for (const code of [...kbTargetCounts.keys()]) {
    kbTargetCounts.set(code, { pressed: 0, shift: 0, left: 0, right: 0 });
    refreshKbKey(code);
  }
}
function highlightFollowTarget() {
  clearTargetHighlight();
  const group = followGroups[followIdx];
  if (!state.follow || !group) return;
  for (const note of group.notes) {
    if (!followRemaining.has(note.midi)) continue;
    const cls = note.hand === 'left' ? 'target-left' : 'target-right';
    const pk = pianoEls.get(note.midi);
    if (pk) { pk.classList.add(cls); targetPianoEls.push(pk); }
    const hl = kbHighlightFor(note.midi);
    if (hl && kbEls.get(hl.code)) {
      kbCountAdd(kbTargetCounts, hl.code, {
        left: note.hand === 'left' ? 1 : 0,
        right: note.hand === 'left' ? 0 : 1,
        shift: hl.needsShift ? 1 : 0,
      });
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
  $$('[data-wf-project]').forEach((b, i2) => {
    let proj = null; try { proj = wfHost.projects[i2]; } catch { proj = null; }
    if (proj && proj.name) b.textContent = lang === 'en' && proj.nameEn ? proj.nameEn : proj.name;
  });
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
  renderPieceOptions();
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
  if (typeof waterfall !== 'undefined') waterfall.refreshLang();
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
  prewarmFxSprites();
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

  /* 音色切换 + 采样预载（空闲时建音频实例后台加载，合成兜底可弹） */
  renderTimbreSeg();
  $$('[data-timbre]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.timbre = btn.dataset.timbre === 'synth' ? 'synth' : 'sample';
      try { localStorage.setItem('obg_piano_timbre', state.timbre); } catch (e) {}
      renderTimbreSeg();
      ensureAudio().then((a) => {
        if (a && a.setTimbre) try { a.setTimbre(state.timbre); } catch (e) {}
        if (a && a.getSampleState) updateSampleProgress(a.getSampleState());
      });
    });
  });
  if (state.timbre === 'sample') {
    const preload = () => { ensureAudio(); };
    if ('requestIdleCallback' in window) requestIdleCallback(preload, { timeout: 2500 });
    else setTimeout(preload, 900);
  }

  /* 教学 */
  $('#btn-demo').addEventListener('click', () => {
    if (demo.playing) demoPause();
    else demoPlay();
  });
  $('#btn-demo-stop').addEventListener('click', () => demoStop(false));
  $$('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => setSpeed(btn.dataset.speed));
  });
  $('#rng-progress').addEventListener('input', (e) => {
    const range = sectionRange();
    seekBeat(range.start + (Number(e.target.value) / 1000) * (range.end - range.start));
  });
  $('#btn-waterfall').addEventListener('click', () => {
    ensureAudio();
    waterfall.open();
  });
  const selPiece = $('#sel-piece');
  if (selPiece) selPiece.addEventListener('change', (e) => setPiece(Number(e.target.value)));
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
  $('#sel-hand').addEventListener('change', (e) => setHand(e.target.value));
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

  let resizeQueued = false;
  window.addEventListener('resize', () => {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => {
      resizeQueued = false;
      sizeCanvas();
      computeKeyGeometry(); // 柱按 midi 查几何，resize 后自动对齐
      updateVisibleRange();
      startCanvasLoop();
    });
  });
  const pianoScroll = $('#piano-scroll');
  if (pianoScroll) {
    pianoScroll.addEventListener('scroll', () => {
      updateVisibleRange();
      startCanvasLoop();
    }, { passive: true });
  }
  document.addEventListener('pointerdown', () => ensureAudio(), { once: true });
}

/* ================= 瀑布流视图 =================
 * 与示范共用同一播放调度（demoBeatNow 即发声时间轴），打开时
 * 范围切全曲（113 小节原谱），关闭时暂停并恢复教学区分段。 */
const wfHost = {
  notes: PIECE.notes,
  chordSegs: (CUR_SCORE && CUR_SCORE.chordSegs) || [],
  barStartBeat: (CUR_SCORE && CUR_SCORE.barStartBeat)
    || Array.from({ length: Math.ceil(TOTAL_BEATS / 4) + 1 }, (_, i) => i * 4),
  projects: (CUR_SCORE && CUR_SCORE.projects)
    || [{ id: 1, startBar: 1, endBar: CUR_SCORE.bars || 1, startBeat: 0, endBeat: TOTAL_BEATS }],
  totalBeats: TOTAL_BEATS,
  getBeat: () => (demo.playing ? demoBeatNow() : demo.beat),
  isPlaying: () => demo.playing,
  togglePlay: () => { if (demo.playing) demoPause(); else demoPlay(); },
  seekBeat,
  setHand,
  getHand: () => state.hand,
  userPress: (midi, src) => { ensureAudio(); userPress(midi, 0.88, src); },
  userRelease: (midi, src) => userRelease(midi, src),
  userActiveMidis: () => [...activeNotes.keys()],
  t,
  onOpen() {
    wfOpen = true;
    if (state.follow) setFollow(false);
    updateProgressUI(demo.playing ? demoBeatNow() : demo.beat);
    updatePhrase(demo.playing ? demoBeatNow() : demo.beat);
  },
  onClose() {
    if (demo.playing) demoPause();
    wfOpen = false;
    updateProgressUI(demo.beat);
    updatePhrase(demo.beat);
    updateDemoButton();
  },
};
const waterfall = createWaterfall(wfHost, $('#wf'));

/* ================= 曲目切换 ================= */
function renderPieceOptions() {
  const sel = $('#sel-piece');
  if (!sel) return;
  sel.innerHTML = '';
  SCORE_LIST.forEach((sc, i) => {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = lang === 'en' && sc.titleEn ? sc.titleEn : sc.title;
    sel.appendChild(opt);
  });
  sel.value = String(scoreIdx);
}
function setPiece(idx) {
  const next = Math.max(0, Math.min(SCORE_LIST.length - 1, Number(idx) || 0));
  if (next === scoreIdx && PIECE.notes.length) { renderPieceOptions(); return; }
  if (demo.playing) demoPause();
  if (state.follow) setFollow(false);
  scoreIdx = next;
  CUR_SCORE = SCORE_LIST[scoreIdx];
  PIECE = normScore(CUR_SCORE);
  TOTAL_BEATS = Math.max(1, Number(CUR_SCORE.totalBeats) || 0,
    ...PIECE.notes.map((n) => n.start + n.dur));
  ensureSections();
  tempoSegs = buildTempoSegs();
  state.sectionIdx = -1;
  wfHost.notes = PIECE.notes;
  wfHost.chordSegs = CUR_SCORE.chordSegs || [];
  wfHost.barStartBeat = CUR_SCORE.barStartBeat
    || Array.from({ length: Math.ceil(TOTAL_BEATS / 4) + 1 }, (_, i) => i * 4);
  wfHost.projects = CUR_SCORE.projects
    || [{ id: 1, startBar: 1, endBar: CUR_SCORE.bars || 1, startBeat: 0, endBeat: TOTAL_BEATS }];
  wfHost.totalBeats = TOTAL_BEATS;
  waterfall.setData();
  // 瀑布流标题与段落按钮随曲目
  const wfName = document.querySelector('.wf-title-name');
  if (wfName) wfName.textContent = '♪ ' + (lang === 'en' && CUR_SCORE.titleEn ? CUR_SCORE.titleEn : CUR_SCORE.title);
  const wfSub = document.querySelector('.wf-title-sub');
  if (wfSub) wfSub.textContent = t('wfSubtitle') + ' · ' + CUR_SCORE.bars + (lang === 'en' ? ' bars' : ' 小节');
  $$('[data-wf-project]').forEach((b, i) => {
    const proj = wfHost.projects[i];
    b.hidden = !proj;
    if (proj && proj.name) b.textContent = lang === 'en' && proj.nameEn ? proj.nameEn : proj.name;
  });
  renderPieceOptions();
  renderSections();
  applyLang();
  demoSeek(0);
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
  openWaterfall() { waterfall.open(); },
  closeWaterfall() { waterfall.close(); },
  waterfall() { return waterfall.debugState(); },
  seekBeat(beat) { seekBeat(beat); },
  setHand(v) { setHand(v); },
  setSpeed(v) { setSpeed(v); },
  setFollow(on) { setFollow(!!on); },
  setPiece(i) { setPiece(i); },
  pieceIdx() { return scoreIdx; },
  setTheme(theme) { setTheme(theme); },
  setEdit(on) { setEdit(!!on); },
  selectKey(code) { selectKey(code); },
  fps() { return fpsValue; },
  // 性能/音柱量化（实测用）：调度提前量、已排音符、调度 tick 最大迟到、
  // 音柱分状态计数、某音柱中心几何。
  perf() {
    const byState = { held: 0, sustained: 0, released: 0 };
    for (const c of columns) byState[c.state]++;
    return {
      lookaheadSec: DEMO_LOOKAHEAD_SEC,
      scheduledNotes: demo.scheduledNotes,
      tickLateMaxMs: Math.round(demo.tickLateMaxMs),
      visualQueue: visualQueue.length,
      columnsByState: byState,
      particles: particles.length,
      maxParticles: MAX_PARTICLES,
      fxDrawMs: (() => {
        if (!drawMsSamples.length) return null;
        const s = [...drawMsSamples].sort((a, b) => a - b);
        const q = (f) => +s[Math.min(s.length - 1, Math.floor(f * s.length))].toFixed(2);
        return { n: s.length, p50: q(0.5), p95: q(0.95), max: +s[s.length - 1].toFixed(2) };
      })(),
      voiceCount: audio && audio.voiceCount != null ? audio.voiceCount : null,
    };
  },
  resetFxPerf() { drawMsSamples.length = 0; },
  columnCentre(midi) {
    const g = keyGeom.get(midi);
    return g ? g.x : null;
  },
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
  sizeCanvas(true);
  computeKeyGeometry();
  updateVisibleRange();
  prewarmFxSprites();
  document.documentElement.classList.add('piano-ready');
});
