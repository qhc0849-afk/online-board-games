// i18n.js —— 中/英语言切换（2026-12-19 用户要求）。
// 默认语言由地区/浏览器语言决定：navigator.language 以 zh 开头用中文，
// 否则英文；无从判断时默认中文。用户手动选择存 localStorage obg_lang，优先于检测。
// 用法：t('key', {name}) 取文案；静态 HTML 用 data-i18n / data-i18n-ph（placeholder）
// / data-i18n-title 属性，applyI18n() 统一刷；动态模块 onLangChange(cb) 重渲染。

const LANG_KEY = 'obg_lang';
const listeners = new Set();

function detectLang() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'zh' || saved === 'en') return saved;
  } catch (e) { /* 忽略 */ }
  const nav = (typeof navigator !== 'undefined' && (navigator.language || '')) || '';
  if (/^zh/i.test(nav)) return 'zh';
  if (nav) return 'en';
  return 'zh';
}

let lang = detectLang();

export function getLang() { return lang; }

export function setLang(next) {
  if (next !== 'zh' && next !== 'en') return lang;
  lang = next;
  try { localStorage.setItem(LANG_KEY, lang); } catch (e) { /* 忽略 */ }
  if (typeof document !== 'undefined') document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  applyI18n();
  for (const cb of [...listeners]) { try { cb(lang); } catch (e) { /* 单个监听失败不影响其他 */ } }
  return lang;
}

export function onLangChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function t(key, vars) {
  const entry = DICT[key];
  let s = entry ? (entry[lang] || entry.zh || key) : key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) s = s.split('{' + k + '}').join(String(v));
  }
  return s;
}

export function applyI18n(root = document) {
  if (!root || !root.querySelectorAll) return;
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
}

// 随机昵称词池：中文沿用用户定的五个关键词；英文模式用对应趣味英文词+四位随机数。
export const RANDOM_NAME_WORDS = {
  zh: ['老叟戏顽童', '老鼠洗完头', '我就炸鱼你气不气', '张雪峰老师', '棋吧'],
  en: ['OldManTeasesKid', 'MouseWashedHair', 'FishBlaster', 'ProfZhang', 'ChessBar'],
};
export function randomNameForLang() {
  const words = RANDOM_NAME_WORDS[lang] || RANDOM_NAME_WORDS.zh;
  const word = words[Math.floor(Math.random() * words.length)];
  return word + String(Math.floor(1000 + Math.random() * 9000));
}

export const GAME_NAMES_I18N = {
  zh: { gomoku: '五子棋', xiangqi: '象棋', go: '围棋', tictactoe: '井字棋', chess: '国际象棋', checkers: '跳棋', ludo: '飞行棋', world: '世界棋局' },
  en: { gomoku: 'Gomoku', xiangqi: 'Xiangqi', go: 'Go', tictactoe: 'Tic-Tac-Toe', chess: 'Chess', checkers: 'Chinese Checkers', ludo: 'Ludo', world: 'World Conquest' },
};
export function gameName(game) {
  return (GAME_NAMES_I18N[lang] && GAME_NAMES_I18N[lang][game]) || GAME_NAMES_I18N.zh[game] || game;
}

const DICT = {
  // 顶栏 / 首页静态
  'brand.name': { zh: '棋友汇', en: 'Qiyouhui' },
  'brand.sub': { zh: '七种棋 · 世界棋局 · 真人对战', en: 'Seven board games · World Conquest · Play real people' },
  'conn.title': { zh: '连接状态', en: 'Connection status' },
  'conn.offline': { zh: '未连接', en: 'Offline' },
  'conn.online': { zh: '已连接', en: 'Connected' },
  'conn.connecting': { zh: '连接中…', en: 'Connecting…' },
  'conn.ai': { zh: '人机模式', en: 'vs Computer' },
  'nav.tutorial': { zh: '新手教程', en: 'Tutorial' },
  'nav.blog': { zh: '棋谱博客', en: 'Blog' },
  'nav.piano': { zh: '网页钢琴', en: 'Web Piano' },
  'piano.cardTitle': { zh: '网页钢琴', en: 'Web Piano' },
  'piano.cardDesc': { zh: '电脑键盘就是钢琴：88 键、自定义键位映射、示范演奏与跟弹教学，敲键盘弹一首坂本龙一。', en: 'Your computer keyboard is the piano: 88 keys, custom key mapping, demo playback and follow-along lessons — type your way through Sakamoto.' },
  'piano.cardStart': { zh: '开始弹奏', en: 'Start Playing' },
  'nav.soundOn': { zh: '音效：开', en: 'Sound: On' },
  'nav.soundOff': { zh: '音效：关', en: 'Sound: Off' },
  'nav.hello': { zh: '你好，{name}', en: 'Hi, {name}' },
  'nav.helloDefault': { zh: '你好，棋友', en: 'Hi, player' },
  'nav.nicknameTitle': { zh: '点击修改昵称', en: 'Click to change nickname' },
  'nav.lang': { zh: 'EN', en: '中文' },
  'nav.langTitle': { zh: 'Switch to English', en: '切换到中文' },
  'hero.title': { zh: '落子无悔，棋逢对手', en: 'No take-backs. Find your match.' },
  'hero.sub': { zh: '真人实时对战 · 快速匹配 · 房间约战 · 人机练手 · 新手教程', en: 'Real-time play · Quick match · Private rooms · vs Computer · Tutorials' },
  'hero.note': { zh: '选一种棋，点“快速匹配”立即开局；也可以创建房间，把 6 位房间码发给朋友。', en: 'Pick a game and hit “Quick Match” to play now, or create a room and share the 6-digit code with a friend.' },
  'card.match': { zh: '快速匹配', en: 'Quick Match' },
  'card.create': { zh: '创建房间', en: 'Create Room' },
  'card.joinPh': { zh: '输入 6 位房间码', en: 'Enter 6-digit room code' },
  'card.join': { zh: '加入', en: 'Join' },
  'card.ai': { zh: '人机对战', en: 'vs Computer' },
  'card.local': { zh: '本地双人', en: 'Local 2P' },
  'local.title': { zh: '{game} · 本地双人', en: '{game} · Local 2 Players' },
  'local.note': { zh: '同一台设备轮流操作：玩家1执先手，玩家2执后手。', en: 'Share one device: Player 1 moves first, Player 2 second.' },
  'local.start': { zh: '开始双人对战', en: 'Start 2P Game' },
  'local.mode': { zh: '本地双人', en: 'Local 2P' },
  'local.player1': { zh: '玩家1', en: 'Player 1' },
  'local.player2': { zh: '玩家2', en: 'Player 2' },
  'local.turn': { zh: '{player}（{color}）回合', en: '{player} ({color}) to move' },
  'local.started': { zh: '本地双人开始：玩家1先行，两人轮流落子。', en: 'Local 2P started: Player 1 first, take turns.' },
  'local.chatNo': { zh: '本地双人不用聊天，对面就坐着呢', en: 'Local 2P: just talk to each other!' },
  'local.flip': { zh: '翻转棋盘', en: 'Flip Board' },
  'local.world': { zh: '本地双人推演', en: 'Local 2P Conquest' },
  'card.tutorial': { zh: '新手教程', en: 'Tutorial' },
  'game.gomoku.desc': { zh: '15×15 棋盘，黑先白后，先连成五子者胜。规则简单，上手最快。', en: '15×15 board, Black first. First to connect five stones wins. Simple rules, quick to learn.' },
  'game.xiangqi.desc': { zh: '楚河汉界，马走日、象走田、炮打隔子。红先黑后，将死对方获胜。', en: 'Chinese chess across the river: horses, elephants and cannons. Red first; checkmate to win.' },
  'game.go.desc': { zh: '黑先白后，围地多者胜。支持 9 / 13 / 19 路棋盘，中国规则数子。', en: 'Black first, surround more territory to win. 9 / 13 / 19 boards, Chinese scoring.' },
  'game.tictactoe.desc': { zh: '3×3 小棋盘，× 先行。横竖斜连成三子获胜，一分钟一局。', en: '3×3 board, X first. Connect three in a row to win. One minute a game.' },
  'game.chess.desc': { zh: '白先黑后，王车易位、吃过路兵、兵升变全规则。将死对方获胜。', en: 'White first. Castling, en passant and promotion included. Checkmate to win.' },
  'game.checkers.desc': { zh: '中国跳棋六角星：十子竞速，借子连跳，先全部进驻对方营地获胜。', en: 'Six-pointed star: race ten pieces home with chain jumps. First to fill the opposite camp wins.' },
  'game.ludo.desc': { zh: '掷骰起飞，四架飞机竞速回家。掷 6 再来一次，撞上对方打回基地。', en: 'Roll to launch four planes home. Roll a 6 for another turn; land on rivals to send them back.' },
  'game.world.desc': { zh: '实时制地图沙盘：选势力、时间流逝各国同时发展，空海军与核武器、大萧条与世界大战，占领六成世界称霸全球（单人 vs AI）。', en: 'Real-time map sandbox: pick a power as time flows and nations develop at once — air, naval and nuclear forces, depression and world wars. Hold 60% of the world (solo vs AI).' },
  'card.worldStart': { zh: '开始推演', en: 'Begin Conquest' },
  'card.worldRules': { zh: '玩法说明', en: 'How to Play' },
  'go.size9': { zh: '9 路', en: '9×9' },
  'go.size13': { zh: '13 路', en: '13×13' },
  'go.size19': { zh: '19 路', en: '19×19' },
  'go.sizeLabel': { zh: '匹配棋盘大小', en: 'Match board size' },
  'server.title': { zh: '在线服务器区', en: 'Open Rooms' },
  'server.refresh': { zh: '刷新', en: 'Refresh' },
  'server.note': { zh: '这里是大家公开的房间，点“加入”直接开局；带 🔒 的房间需要密码。私密房间不会出现在这里，只能凭房间码加入。', en: 'Public rooms live here — hit “Join” to play. 🔒 rooms need a password. Private rooms only join by code.' },
  'server.loading': { zh: '正在加载房间列表…', en: 'Loading rooms…' },
  'howto.title': { zh: '怎么玩', en: 'How to play' },
  'howto.1': { zh: '快速匹配：点一下，系统自动找对手，配对成功直接开局。', en: 'Quick Match: one click and we find you an opponent.' },
  'howto.2': { zh: '创建房间：可以自定义房间名、6 位房间码、密码和是否公开；公开的房间会出现在“在线服务器区”。', en: 'Create Room: set a name, 6-digit code, password and visibility. Public rooms appear under Open Rooms.' },
  'howto.3': { zh: '在线服务器区：看看有哪些公开房间，直接点“加入”就能和真人对战。', en: 'Open Rooms: browse public rooms and join a real opponent instantly.' },
  'howto.4': { zh: '人机对战：点开后先选棋盘大小（小/中/大）、难度（拉完了 → 夯，共五档）和执子；可悔棋，适合练手；卡住时点「棋天大圣指点」，AI 会分析局面推荐一步（真人对战没有此功能）。', en: 'vs Computer: pick board size, difficulty (five levels) and side. Undo is allowed; stuck? Ask the AI coach for a suggested move (not available vs humans).' },
  'howto.5': { zh: '对战中：棋盘旁有聊天栏和着法记录；轮到你时棋盘边缘会发光并有提示音；中途离开会先问你确认。', en: 'In game: chat and move list sit beside the board; the board glows on your turn. Leaving mid-game asks first.' },
  'howto.6': { zh: '棋谱博客：想先学规则、看看技巧？点顶栏“棋谱博客”，有各种棋的入门科普与实战文章。', en: 'Blog: learn rules and tips for every game from the top bar.' },
  'foot': { zh: '棋友汇 · 房间列表由 Cloudflare Workers 驱动，实时对局走 MQTT 国内节点', en: 'Qiyouhui · Rooms powered by Cloudflare Workers, live play over MQTT' },
  // 房间
  'room.home': { zh: '‹ 首页', en: '‹ Home' },
  'room.copyCode': { zh: '复制房间码', en: 'Copy code' },
  'room.pass': { zh: '停一手', en: 'Pass' },
  'room.dice': { zh: '🎲 掷骰', en: '🎲 Roll' },
  'room.undo': { zh: '悔棋', en: 'Undo' },
  'room.guide': { zh: '棋天大圣指点', en: 'AI Coach Hint' },
  'room.rematchMid': { zh: '重开一局', en: 'Restart' },
  'room.rematch': { zh: '再来一局', en: 'Rematch' },
  'room.resign': { zh: '认输', en: 'Resign' },
  'room.leave': { zh: '离开房间', en: 'Leave' },
  'room.tabBoard': { zh: '棋盘', en: 'Board' },
  'room.tabChat': { zh: '聊天', en: 'Chat' },
  'room.tabMoves': { zh: '记录', en: 'Moves' },
  'room.players': { zh: '对局', en: 'Players' },
  'room.moves': { zh: '着法记录', en: 'Move list' },
  'room.chat': { zh: '聊天', en: 'Chat' },
  'room.chatPh': { zh: '输入消息，Enter 发送（最多 200 字）', en: 'Type a message, Enter to send (200 chars max)' },
  'room.chatPhAi': { zh: '人机模式暂不支持聊天', en: 'Chat is off vs Computer' },
  'room.send': { zh: '发送', en: 'Send' },
  'room.code': { zh: '房间码 {code}', en: 'Room code {code}' },
  'room.aiMode': { zh: '人机对战', en: 'vs Computer' },
  'room.sizeSuffix': { zh: '（{size} 路）', en: ' ({size}×{size})' },
  // 教程
  'tut.back': { zh: '‹ 返回首页', en: '‹ Back home' },
  'tut.title': { zh: '新手教程', en: 'Tutorial' },
  'tut.sub': { zh: '每课都有小互动：在棋盘上点一点试试，答对打勾。', en: 'Every lesson is hands-on: tap the board and get it right to tick it off.' },
  // 通用
  'common.cancel': { zh: '取消', en: 'Cancel' },
  'common.confirm': { zh: '确定', en: 'OK' },
  'common.random': { zh: '随机一个', en: 'Random' },
  'common.you': { zh: '（你）', en: ' (you)' },
  'color.black': { zh: '黑方', en: 'Black' },
  'color.white': { zh: '白方', en: 'White' },
  'color.red': { zh: '红方', en: 'Red' },
  'color.yellow': { zh: '黄方', en: 'Yellow' },
  'color.draw': { zh: '和棋', en: 'Draw' },
  'level.1': { zh: '拉完了', en: 'Clueless' },
  'level.2': { zh: 'NPC', en: 'NPC' },
  'level.3': { zh: '人上人', en: 'Pro' },
  'level.4': { zh: '顶级', en: 'Master' },
  'level.5': { zh: '夯', en: 'Legend' },
  'size.small': { zh: '小', en: 'Small' },
  'size.medium': { zh: '中', en: 'Medium' },
  'size.large': { zh: '大', en: 'Large' },
  'size.lines': { zh: '{size} 路', en: '{size}×{size}' },
  'size.standard': { zh: '标准棋盘', en: 'Standard board' },
  // 昵称
  'nick.title': { zh: '给自己起个昵称', en: 'Pick a nickname' },
  'nick.note': { zh: '昵称会显示给对手和聊天栏里，保存在本机浏览器。', en: 'Shown to opponents and in chat. Saved in this browser.' },
  'nick.ph': { zh: '例如：老叟戏顽童9527', en: 'e.g. FishBlaster9527' },
  // 人机设置
  'ai.title': { zh: '人机对战 · {game}', en: 'vs Computer · {game}' },
  'ai.boardSize': { zh: '棋盘大小', en: 'Board size' },
  'ai.standardNote': { zh: '{game}为标准棋盘，不用选大小。', en: '{game} uses a standard board — no size to pick.' },
  'ai.level': { zh: '难度（从易到难）', en: 'Difficulty (easy → hard)' },
  'ai.side': { zh: '执子', en: 'Play as' },
  'ai.start': { zh: '开始对弈', en: 'Start game' },
  'side.red': { zh: '执红', en: 'Red' },
  'side.black': { zh: '执黑', en: 'Black' },
  'side.white': { zh: '执白', en: 'White' },
  'side.whiteFirst': { zh: '执白（先行）', en: 'White (first)' },
  'side.redFirst': { zh: '红方（先行）', en: 'Red (first)' },
  'side.yellow': { zh: '黄方', en: 'Yellow' },
  'side.xFirst': { zh: '执×（先行）', en: '× (first)' },
  'side.o': { zh: '执○', en: '○' },
  'side.random': { zh: '随机', en: 'Random' },
  'ai.computer': { zh: '电脑·{level}', en: 'CPU · {level}' },
  'ai.started': { zh: '人机对战开始，你执{color}，难度{level}。悔棋仅人机可用。', en: 'Game started. You play {color}, difficulty {level}. Undo is available vs Computer.' },
  'ai.thinking': { zh: '电脑思考中…', en: 'Computer is thinking…' },
  'ai.thinkingWait': { zh: '电脑思考中，稍等一下', en: 'Computer is thinking, one moment' },
  'ai.noUndo': { zh: '没有可悔的棋', en: 'Nothing to undo' },
  'ai.undone': { zh: '已悔棋', en: 'Move undone' },
  'ai.moduleFail': { zh: '棋类逻辑模块尚未就绪（./shared/{game}.js 加载失败）', en: 'Game logic not ready (failed to load ./shared/{game}.js)' },
  // 建房 / 加入
  'create.title': { zh: '创建房间 · {game}', en: 'Create Room · {game}' },
  'create.defaultName': { zh: '{name}的房间', en: "{name}'s room" },
  'create.roomName': { zh: '房间名', en: 'Room name' },
  'create.codeLabel': { zh: '6 位房间码（可自定义，留空自动生成）', en: '6-digit room code (optional, auto if blank)' },
  'create.codePh': { zh: '例如：227533', en: 'e.g. 227533' },
  'create.pwLabel': { zh: '密码（可选，不填就是不设密码）', en: 'Password (optional)' },
  'create.pwPh': { zh: '留空表示公开进入', en: 'Blank = anyone can join' },
  'create.public': { zh: '公开房间（出现在“在线服务器区”）', en: 'Public room (listed under Open Rooms)' },
  'create.confirm': { zh: '创建房间', en: 'Create' },
  'join.pwNote': { zh: '这个房间设置了密码，请输入密码加入。', en: 'This room has a password. Enter it to join.' },
  'join.pwPh': { zh: '房间密码', en: 'Room password' },
  'join.titleCode': { zh: '加入房间 · 房间码 {code}', en: 'Join room · code {code}' },
  'join.titleName': { zh: '加入房间 · {name}', en: 'Join room · {name}' },
  'err.code6': { zh: '房间码是 6 位数字', en: 'Room code must be 6 digits' },
  'err.code6Auto': { zh: '房间码是 6 位数字，不填则自动生成', en: 'Room code must be 6 digits, or leave blank to auto-generate' },
  'err.codeTaken': { zh: '房间码已被占用，换一个', en: 'That code is taken, try another' },
  'err.createFail': { zh: '服务器未就绪：创建房间失败，请稍后再试，或先试试人机对战', en: 'Server not ready: could not create the room. Try again later, or play vs Computer.' },
  'err.wrongPw': { zh: '密码不对，请重试', en: 'Wrong password, try again' },
  'err.roomGone': { zh: '房间已经没了，刷新列表试试', en: 'That room is gone. Refresh the list.' },
  'err.joinFail': { zh: '加入失败：服务器未就绪', en: 'Join failed: server not ready' },
  'err.codeNotFound': { zh: '加入失败：房间码不存在', en: 'Join failed: no such room code' },
  'err.illegal': { zh: '这步不合法', en: 'Illegal move' },
  'err.spectating': { zh: '观战中不能落子', en: 'Spectators cannot move' },
  'err.notYourTurn': { zh: '还没轮到你', en: 'Not your turn yet' },
  'err.opFailed': { zh: '操作失败', en: 'Action failed' },
  // 终局 / 结算
  'over.title': { zh: '对局结束', en: 'Game over' },
  'over.abandoned': { zh: '对局作废', en: 'Game void' },
  'over.draw': { zh: '和棋！', en: 'Draw!' },
  'over.youWin': { zh: '你赢了！', en: 'You win!' },
  'over.youLose': { zh: '你输了', en: 'You lose' },
  'over.colorWin': { zh: '{color}获胜', en: '{color} wins' },
  'over.handshake': { zh: '双方握手言和', en: 'Honours even' },
  'over.evalDraw': { zh: '平分秋色，再接再厉', en: 'Dead even — go again' },
  'over.evalWin': { zh: '算你牛逼！', en: 'Absolute legend!' },
  'over.evalLose': { zh: '菜就多练', en: 'Practice more, rookie' },
  'over.analysisHead': { zh: '棋天大圣复盘', en: 'AI Coach Review' },
  'over.analysisLocal': { zh: '本局复盘', en: 'Game review' },
  'over.analysisLoading': { zh: '正在复盘这局棋…', en: 'Reviewing the game…' },
  'over.home': { zh: '返回首页', en: 'Back home' },
  'over.captionWin': { zh: '你 赢 了', en: 'YOU WIN' },
  'over.captionLose': { zh: '你 输 了', en: 'YOU LOSE' },
  'over.resigned': { zh: '你认输了', en: 'You resigned' },
  'pk.skip': { zh: '点击跳过', en: 'Tap to skip' },
  'waiting.opponent': { zh: '等待对手加入…', en: 'Waiting for an opponent…' },

  'server.refreshing': { zh: '刷新中…', en: 'Refreshing…' },
  'server.updated': { zh: '上次更新 {time}', en: 'Updated {time}' },
  'server.count': { zh: '共 {n} 个公开房间', en: '{n} open rooms' },
  'server.none': { zh: '暂无公开房间', en: 'No open rooms' },
  'server.noneNote': { zh: '暂无公开房间，你可以创建一个房间，等别人来加入。', en: 'No open rooms yet. Create one and wait for a challenger.' },
  'server.unavailable': { zh: '服务器区暂不可用（后端未就绪），可以先试试人机对战或房间码加入。', en: 'Open Rooms unavailable (server not ready). Try vs Computer or join by code.' },
  'server.refreshFail': { zh: '刷新失败，点我重试', en: 'Refresh failed — tap to retry' },
  'server.refreshFailToast': { zh: '刷新失败：服务器未就绪', en: 'Refresh failed: server not ready' },
  'server.unnamed': { zh: '未命名房间', en: 'Unnamed room' },
  'server.codeMeta': { zh: ' · 码 {code}', en: ' · code {code}' },
  'server.players': { zh: '{n}/2 人', en: '{n}/2 players' },
  'server.hasPw': { zh: '有密码', en: 'Password protected' },
  'match.title': { zh: '正在匹配…', en: 'Finding a match…' },
  'match.note': { zh: '已进入{game}匹配队列，配对成功后自动进入房间。', en: 'In the {game} queue. You will enter the room once matched.' },
  'match.queued': { zh: '排队中…', en: 'In queue…' },
  'match.ahead': { zh: '排队中，前面还有 {n} 人', en: 'In queue, {n} ahead of you' },
  'match.cancel': { zh: '取消匹配', en: 'Cancel match' },
  'match.ing': { zh: '匹配中…', en: 'Matching…' },
  'match.fail': { zh: '匹配失败', en: 'Match failed' },
  'match.joinFail': { zh: '匹配成功但加入房间失败，请重试', en: 'Matched but joining failed. Please retry.' },
  'match.unready': { zh: '匹配服务未就绪，请稍后再试，或先试试人机对战', en: 'Match service not ready. Try again later, or play vs Computer.' },
  'banner.yourTurn': { zh: '轮到你了', en: 'Your turn' },
  'banner.oppThinking': { zh: '对方思考中…', en: 'Opponent is thinking…' },
  'banner.spectating': { zh: '观战中', en: 'Spectating' },
  'banner.ludoRoll': { zh: '轮到你了，点「掷骰」', en: 'Your turn — hit Roll' },
  'banner.ludoPick': { zh: '掷出 {dice} 点，点一架发光的飞机', en: 'Rolled {dice} — tap a glowing plane' },
  'banner.rematchOther': { zh: '对方想再来一局，点「再来一局」同意', en: 'Opponent wants a rematch — hit Rematch to accept' },
  'banner.rematchSent': { zh: '已发送重开请求，等对方确认', en: 'Rematch requested, waiting for opponent' },
  'banner.over': { zh: '对局已结束，点「再来一局」重开一局', en: 'Game over — hit Rematch to play again' },
  'dice.roll': { zh: '🎲 掷骰', en: '🎲 Roll' },
  'dice.points': { zh: '🎲 {dice} 点', en: '🎲 Rolled {dice}' },
  'dice.noMove': { zh: '掷出 {dice} 点，没有飞机可走，自动跳过', en: 'Rolled {dice}, no plane can move — skipping' },
  'players.online': { zh: '在线', en: 'online' },
  'players.offline': { zh: '已断线', en: 'disconnected' },
  'players.waiting': { zh: '等待加入', en: 'waiting' },
  'players.waitOpp': { zh: '等待对手…', en: 'Waiting for opponent…' },
  'history.empty': { zh: '暂无着法', en: 'No moves yet' },
  'history.count': { zh: '共 {n} 手', en: '{n} moves' },
  'history.pass': { zh: '停一手', en: 'Pass' },
  'chat.tooLong': { zh: '聊天消息最多 200 字', en: 'Messages are limited to 200 characters' },
  'chat.aiNo': { zh: '人机对战暂不支持聊天', en: 'Chat is off vs Computer' },
  'chat.notConnected': { zh: '未连接到房间，消息发不出去', en: 'Not connected to the room — message not sent' },
  'copy.done': { zh: '房间码已复制', en: 'Room code copied' },
  'copy.manual': { zh: '复制失败，房间码是 {code}', en: 'Copy failed. The code is {code}' },

  'promo.title': { zh: '兵升变', en: 'Promotion' },
  'promo.note': { zh: '选择升变成什么棋子：', en: 'Promote to:' },
  'rematch.reqTitle': { zh: '对方请求重开', en: 'Rematch requested' },
  'rematch.winnerFirst': { zh: '（新局由赢者先行）', en: ' (winner moves first)' },
  'rematch.agree': { zh: '同意', en: 'Accept' },
  'rematch.onlyHost': { zh: '只有房主可以提议重开', en: 'Only the host can propose a restart' },
  'rematch.pending': { zh: '已有重开请求在等待对方确认', en: 'A rematch request is already pending' },
  'rematch.sent': { zh: '已发送重开请求，等对方确认', en: 'Rematch requested, waiting for opponent' },
  'rematch.accepted': { zh: '对方同意重开，新局马上开始', en: 'Opponent accepted — new game starting' },
  'rematch.expired': { zh: '重开请求已过期，可以再提一次', en: 'Rematch request expired, try again' },
  'rematch.newGame': { zh: '新局开始，赢者先行', en: 'New game — winner moves first' },
  'leave.title': { zh: '确定要离开对局吗？', en: 'Leave this game?' },
  'leave.note': { zh: '离开后本局作废，对方会收到你已离开的提示。', en: 'Leaving voids the game and notifies your opponent.' },
  'leave.stay': { zh: '取消，继续下', en: 'Stay and play' },
  'leave.confirm': { zh: '确认离开', en: 'Leave' },
  'resign.title': { zh: '认输？', en: 'Resign?' },
  'resign.note': { zh: '认输后本局直接判负。', en: 'Resigning loses the game immediately.' },
  'resign.confirm': { zh: '确认认输', en: 'Resign' },
  'oppLeft.title': { zh: '对手已离开房间', en: 'Opponent left' },
  'oppLeft.note': { zh: '{name} 离开了房间。你可以留下来等新对手加入，也可以离开房间。', en: '{name} left the room. Stay for a new opponent, or leave.' },
  'oppLeft.wait': { zh: '等待', en: 'Wait' },
  'toast.rollFirst': { zh: '先点「掷骰」', en: 'Roll the dice first' },
  'toast.notConnected': { zh: '未连接到房间', en: 'Not connected to the room' },
  'toast.logicUnready': { zh: '棋类逻辑尚未就绪', en: 'Game logic not ready' },
  'toast.noGuide': { zh: '这局没什么好指点的了', en: 'Nothing to hint in this position' },
  'toast.nodeFail': { zh: '实时节点连不上：{msg}', en: 'Live node unreachable: {msg}' },
  'toast.checkNet': { zh: '请检查网络后重试', en: 'check your network and retry' },
  'toast.disconnected': { zh: '连接断开，请点击“重新连接”', en: 'Disconnected — tap Reconnect' },
  'toast.spectateFull': { zh: '房间已满，你以观战身份加入', en: 'Room full — you joined as a spectator' },
  'copy.doneCode': { zh: '房间码已复制：{code}', en: 'Room code copied: {code}' },
  'copy.codeIs': { zh: '房间码是 {code}', en: 'Room code: {code}' },
  "music.fab": { zh: "♫ 音乐", en: "♫ Music" },
  "music.fabTitle": { zh: "音乐", en: "Music" },
  "music.title": { zh: "音乐", en: "Music" },
  "music.collapse": { zh: "收起", en: "Close" },
  "music.search": { zh: "搜索", en: "Search" },
  "music.searchPlaceholder": { zh: "搜歌名 / 歌手", en: "Search song / artist" },
  "music.statusIdle": { zh: "搜一首歌，边下棋边听", en: "Search a song and listen while you play" },
  "music.noSongSelected": { zh: "还没选歌", en: "No song selected" },
  "music.unknownSong": { zh: "未知歌曲", en: "Unknown song" },
  "music.volume": { zh: "音量", en: "Volume" },
  "music.prev": { zh: "上一首", en: "Previous" },
  "music.next": { zh: "下一首", en: "Next" },
  "music.playPause": { zh: "播放/暂停", en: "Play/Pause" },
  "music.recentSearches": { zh: "最近搜索", en: "Recent searches" },
  "music.clearHistory": { zh: "清空", en: "Clear" },
  "music.searching": { zh: "搜索中…", en: "Searching…" },
  "music.found": { zh: "找到 {n} 首", en: "Found {n} songs" },
  "music.notFound": { zh: "没找到，换个关键词试试", en: "Nothing found — try another keyword" },
  "music.searchFailed": { zh: "搜索失败，稍后再试", en: "Search failed, try again later" },
  "music.loadingSong": { zh: "正在加载《{name}》…", en: "Loading “{name}”…" },
  "music.songFailedSkip": { zh: "《{name}》放不了，跳到下一首", en: "“{name}” will not play, skipping to next" },
  "music.songFailed": { zh: "这首放不了，换一首试试", en: "This song will not play, try another" },
  "music.playFailed": { zh: "播放失败，点一下再试", en: "Playback failed, tap to retry" },
  "music.playInterrupted": { zh: "播放被打断，点播放继续", en: "Playback interrupted, tap play to resume" },
  "music.restoredSongAt": { zh: "已恢复上次的《{name}》（{time}），点播放继续听", en: "Restored “{name}” at {time} — tap play to continue" },
  "music.restoredSong": { zh: "已恢复上次的《{name}》，点播放继续听", en: "Restored “{name}” — tap play to continue" },
  "music.restoredResults": { zh: "已恢复上次的搜索结果（{n} 首）", en: "Restored last search ({n} songs)" },
  "music.islandExpand": { zh: "展开灵动岛", en: "Expand island" },
  "music.islandMini": { zh: "缩小灵动岛", en: "Shrink island" },
  "music.lyricsPlaceholder": { zh: "歌词", en: "Lyrics" },
  "music.noLyrics": { zh: "暂无歌词", en: "No lyrics" },
  "music.sourceAll": { zh: "聚合", en: "All sources" },
  "music.sourceKuwo": { zh: "酷我", en: "Kuwo" },
  "music.sourceNetease": { zh: "网易云", en: "NetEase" },
  "chat.fab": { zh: "棋天大圣", en: "AI Coach" },
  "chat.fabClose": { zh: "收起", en: "Close" },
  "chat.fabTitle": { zh: "和棋天大圣聊聊", en: "Chat with the AI coach" },
  "chat.fabAria": { zh: "打开 AI 聊天", en: "Open AI chat" },
  "chat.title": { zh: "棋天大圣", en: "AI Coach" },
  "chat.collapse": { zh: "收起", en: "Close" },
  "chat.clearHistory": { zh: "清空记录", en: "Clear history" },
  "chat.clearHistoryTitle": { zh: "清空聊天记录", en: "Clear chat history" },
  "chat.greeting": { zh: "我是棋天大圣，棋局内外都能聊。想问规则、技巧，还是复盘一局？", en: "I am your AI coach. Ask me about rules, tactics, or review a game." },
  "chat.inputPlaceholder": { zh: "问点什么…", en: "Ask something…" },
  "chat.send": { zh: "发送", en: "Send" },
  "chat.thinking": { zh: "大圣思考中…", en: "Coach is thinking…" },
  "chat.thinkingWaited": { zh: "大圣思考中…（已等 {s} 秒）", en: "Coach is thinking… ({s}s)" },
  "chat.slowFirstResponse": { zh: "首次响应可能慢一点", en: "First reply may take a while" },
  "chat.timeout": { zh: "等太久了，大圣没回上，再发一次试试", en: "Timed out — send again" },
  "chat.networkError": { zh: "网络出了点问题，再试一次", en: "Network hiccup — try again" },
  "chat.notConfigured": { zh: "AI 还没配置好，先下棋吧", en: "AI is not configured yet — enjoy the game" },
  "chat.emptyReply": { zh: "大圣没说话，再问一次", en: "No reply — ask again" },
  "chat.noResponse": { zh: "大圣没回上，再试一次", en: "No response — try again" },
  'waiting.code': { zh: '房间码：', en: 'Room code: ' },
};

if (typeof document !== 'undefined') {
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
}
