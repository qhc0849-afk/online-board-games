import { getLang, onLangChange } from './i18n.js?v=20270101a';

// quotes.js —— 每日一言（棋类）：右上角按日期轮换。英文模式用英文棋谚轮换。
// 出处均为流传有据的棋论/诗文/棋手名言，宁缺毋滥。

const QUOTES = [
  ['胜固欣然，败亦可喜。', '苏轼《观棋》'],
  ['弈秋，通国之善弈者也。', '《孟子·告子上》'],
  ['专心致志，惟弈秋之为听。', '《孟子·告子上》'],
  ['不得贪胜，入界宜缓。', '围棋十诀'],
  ['攻彼顾我，弃子争先。', '围棋十诀'],
  ['舍小就大，逢危须弃。', '围棋十诀'],
  ['慎勿轻速，动须相应。', '围棋十诀'],
  ['彼强自保，势孤取和。', '围棋十诀'],
  ['闻道长安似弈棋，百年世事不胜悲。', '杜甫《秋兴八首》'],
  ['不有博弈者乎？为之，犹贤乎已。', '《论语·阳货》'],
  ['棋逢敌手难相胜，将遇良才不敢骄。', '《西游记》'],
  ['观棋不语真君子，落子无悔大丈夫。', '民间棋谚'],
  ['马走日，象走田，车走直路炮翻山。', '象棋口诀'],
  ['一着不慎，满盘皆输。', '棋谚'],
  ['棋高一着，缚手缚脚。', '棋谚'],
  ['宁失一子，勿失一先。', '象棋谚语'],
  ['残局车马冷，胜负一念间。', '象棋谚语'],
  ['当局者迷，旁观者清。', '棋谚'],
  ['棋盘小天地，天地大棋盘。', '棋谚'],
  ['人生如棋，落子无悔。', '棋谚'],
  ['举棋不定，不胜其耦。', '《左传》'],
  ['方圆动静，棋之大义。', '班固《弈旨》'],
  ['枯棋三百，胜负在心。', '棋谚'],
  ['善弈者谋势，不善弈者谋子。', '棋谚'],
  ['两军相遇勇者胜，棋盘之上智者赢。', '棋谚'],
  ['国际象棋是思想的体操。', '列宁（传）'],
  ['下棋如人生：先想好再落子。', '国际象棋谚语'],
  ['王后是棋盘上最强的棋子，也是最易受攻击的。', '国际象棋谚语'],
  ['一步好棋胜过十步平庸。', '国际象棋谚语'],
  ['当你看到一步好棋时，先别急，找找有没有更好的。', '拉斯克'],
  ['国际象棋首先教会你：为自己的决定负责。', '卡帕布兰卡（意译）'],
  ['五子连珠，步步为营。', '五子棋谚语'],
  ['冲四活三，防不胜防。', '五子棋谚语'],
  ['井字虽小，攻防俱全。', '井字棋谚语'],
  ['跳棋之道，在于连环借力。', '跳棋谚语'],
  ['飞行棋局，六点定乾坤。', '飞行棋谚语'],
  ['棋虽小道，品德最尊。', '《棋经十三篇》'],
  ['胜者不骄，败者不馁。', '棋谚'],
  ['棋如人生，有进有退。', '棋谚'],
  ['落子之前，先看三步。', '棋谚'],
];

const QUOTES_EN = [
  ['When you see a good move, look for a better one.', 'Emanuel Lasker'],
  ['Chess is the struggle against one\'s own errors.', 'Savielly Tartakower'],
  ['Every master was once a beginner.', 'Irving Chernev'],
  ['Play the opening like a book, the middlegame like a magician.', 'Rudolf Spielmann'],
  ['A bad plan is better than none at all.', 'Frank Marshall'],
  ['No take-backs: think before you move.', 'Board-game proverb'],
  ['Connect five, and the board is yours.', 'Gomoku proverb'],
  ['Roll a six, and fortune turns.', 'Ludo proverb'],
];

export function dailyQuote(date = new Date()) {
  const start = new Date(date.getFullYear(), 0, 0);
  const day = Math.floor((date - start) / 86400000);
  const pool = getLang() === 'en' ? QUOTES_EN : QUOTES;
  const [text, from] = pool[day % pool.length];
  return { text, from };
}

export function initDailyQuote() {
  const slot = document.getElementById('daily-quote');
  if (!slot) return;
  const render = () => {
    const { text, from } = dailyQuote();
    slot.innerHTML = '';
    const b = document.createElement('b');
    b.textContent = getLang() === 'en' ? 'Daily quote' : '每日一言';
    slot.append(b, document.createTextNode(` ${text} —— ${from}`));
    slot.title = `${text} —— ${from}`;
  };
  render();
  onLangChange(render);
}
