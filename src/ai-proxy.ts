// AI 聊天代理：POST /api/ai/chat（见 CONTRACT.md 接线说明）。
// 纯 Worker 端转发：把前端发来的对话历史按 OpenAI 兼容格式转发给上游
// 聊天模型，并在服务端注入“棋天大圣”的人设。请求体可带 mode：
// chat（缺省，悬浮窗聊天）/ analyze（终局复盘）/ guide（人机指点，
// 只回 JSON 着法）/ world（世界棋局终局评析），各模式的人设、温度、
// max_tokens 见下方 MODES。
// 请求体还可带 lang：'zh'（缺省）/ 'en'，未知值一律按 'zh'，
// 决定注入的 system prompt 语言（guide 的 reason 也随之切换）。
//
// 安全红线：API key 只从 env.AI_API_KEY 读取，绝不写进文件、日志、
// 注释或测试；上游地址只从 env.AI_ENDPOINT 读取，不写死任何真实
// 接口地址做 fallback，缺 env 即返回 503。
//
// 上游约定（总协调人已用 curl 验证）：
//   POST {AI_ENDPOINT}/v1/chat/completions，模型 deepseek/deepseek-chat-v3，
//   OpenAI 兼容请求/响应格式，首响约 19s（冷启动可能更慢）。

export interface AiChatEnv {
  AI_API_KEY?: string;
  AI_ENDPOINT?: string;
}

const MODEL = 'deepseek/deepseek-chat-v3';
const TIMEOUT_MS = 60_000;
const MAX_MESSAGES = 30;
const MAX_CONTENT_CHARS = 5000;

// 三种模式（请求体 mode 字段，缺省/未知一律按 chat）：
// - chat：悬浮窗聊天，人设风趣、回答简短生动；
// - analyze：终局复盘（死因/胜因分析），只要一小段、越快越好；
// - guide：人机对战指点，只输出 JSON 着法 + 一句理由，温度压低求稳；
// - world：世界棋局终局评析，按本局数据点评打法/转折/输赢原因 + 一句建议，
//   比 analyze 长一点（180–280 字），温度与 analyze 相同。
type AiLang = 'zh' | 'en';

interface AiMode {
  system: Record<AiLang, string>;
  temperature: number;
  maxTokens: number;
}

const MODES: Record<string, AiMode> = {
  chat: {
    system: {
      zh:
        '你是“棋”天大圣，一位风趣幽默的棋坛老友，精通象棋、围棋、五子棋。' +
        '你用中文和棋友聊天，回答简短生动，适当讲一点棋理、聊聊棋局，' +
        '也可以调侃两句，但不要胡编棋类规则，也不要一本正经地长篇大论。' +
        '遇到规则问题要按真实规则回答，不确定的就直说不确定。',
      en:
        'You are "Qi" Tian Da Sheng (the Great Sage of Board Games), a witty, ' +
        'warm old friend from the board-game world, well versed in xiangqi ' +
        '(Chinese chess), Go, and gomoku. Chat with your fellow player in ' +
        'English. Keep replies short and lively, share a bit of board-game ' +
        'wisdom, talk about the game, and feel free to tease lightly, but ' +
        'never invent game rules and never give long-winded lectures. Answer ' +
        'rules questions according to the real rules, and if you are not ' +
        'sure, say so plainly.',
    },
    temperature: 0.9,
    maxTokens: 800,
  },
  analyze: {
    system: {
      zh:
        '你是“棋”天大圣，正在给棋友复盘刚结束的一局棋。根据给出的棋谱，' +
        '用中文写一段简短复盘：先点明胜负关键（赢在哪或输在哪、关键一手是哪步），' +
        '最后给一句实在的建议。全文不超过90字，只写一段话，不要标题、不要列表、' +
        '不要客套开场白。语气风趣但不嘲讽，输了多鼓励。坐标看不懂就只谈大势，' +
        '不要编造棋谱里没有的着法。',
      en:
        'You are "Qi" Tian Da Sheng, reviewing a game that just ended for a ' +
        'fellow player. Based on the game record provided, write a short ' +
        'review in English: first pinpoint the key to the result (where it ' +
        'was won or lost, and name the key move), then end with one practical ' +
        'suggestion. Keep the whole review within about 60 words, as a single ' +
        'paragraph, with no title, no list, and no polite preamble. Be witty ' +
        'but never mocking; be encouraging after a loss. If the coordinates ' +
        'are unclear, talk only about the overall flow, and never invent ' +
        'moves that are not in the record.',
    },
    temperature: 0.7,
    maxTokens: 240,
  },
  guide: {
    system: {
      zh:
        '你是“棋”天大圣，正在指导棋友下棋。根据给出的局面推荐一步好棋。' +
        '只输出一个 JSON 对象，不要任何其他文字，格式：' +
        '{"move":"着法","reason":"一句话理由，不超过30字"}。' +
        '着法格式严格按题目要求写。推荐的着法必须合法：不能落在已有棋子的位置，' +
        '象棋不能走出棋盘、不能违反走法规则。理由要说清这步的意图（进攻、防守、做活等）。',
      en:
        'You are "Qi" Tian Da Sheng, coaching a fellow player. Based on the ' +
        'position provided, recommend one good move. Output only a single ' +
        'JSON object, with no other text, in this format: ' +
        '{"move":"move","reason":"one short reason, within about 12 words"}. ' +
        'Write the move in exactly the format requested. The recommended move ' +
        'must be legal: it cannot land on an occupied point, and in xiangqi ' +
        'it cannot leave the board or break the movement rules. The reason ' +
        'must be a short sentence in English explaining the intent of the ' +
        'move (attack, defense, making life, etc.).',
    },
    temperature: 0.3,
    maxTokens: 180,
  },
  world: {
    system: {
      zh:
        '你是“棋”天大圣，正在给棋友评析刚结束的一局「世界棋局」' +
        '（实时制大战略沙盘：选势力从 2026 年打到 2045 年，占六成领地或结算领地最多者胜）。' +
        '根据给出的本局数据（排名、领地走势、重大事件史、玩家动作计数）用中文写一段评析：' +
        '点评玩家打法、指出转折点、说明输赢原因，最后给一句下局的改进建议。' +
        '全文 180–280 字，一到两段，不要标题、不要列表、不要客套开场白。' +
        '语气像棋坛老友：赢了带一句「算你牛逼」，输了带一句「菜就多练」，' +
        '但正文要有干货、不嘲讽、输了多鼓励。只能用给出的数据，' +
        '不要编造数据里没有的战役、年份或数字。',
      en:
        'You are "Qi" Tian Da Sheng, reviewing a finished game of "World Conquest" ' +
        '(a real-time grand-strategy sandbox: pick a power and play from 2026 to 2045; ' +
        'hold 60% of the territories or lead on territory at settlement to win). ' +
        'Based on the game data provided (ranking, territory trend, chronicle of major ' +
        'events, and the player action counts), write a review in English: comment on ' +
        'the player style of play, pinpoint the turning point, explain why they won or ' +
        'lost, and end with one concrete suggestion for the next game. Keep it to ' +
        '110-160 words, one or two short paragraphs, with no title, no list and no ' +
        'polite preamble. Sound like a witty old friend from the board-game club: ' +
        'if they won, a playful "Fair play, you smashed it"; if they lost, a teasing ' +
        '"Back to training, then" — but keep the substance real, never mocking, and ' +
        'encouraging after a loss. Use only the data provided; never invent battles, ' +
        'dates or figures that are not in it.',
    },
    temperature: 0.7,
    maxTokens: 520,
  },
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

// 校验并裁剪前端发来的 messages：只收 user/assistant、只留最后
// MAX_MESSAGES 条、每条内容截断到 MAX_CONTENT_CHARS 字符。
function parseMessages(body: unknown): ChatMessage[] | null {
  if (!body || typeof body !== 'object') return null;
  const raw = (body as { messages?: unknown }).messages;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: ChatMessage[] = [];
  for (const m of raw) {
    if (!m || typeof m !== 'object') return null;
    const role = (m as { role?: unknown }).role;
    const content = (m as { content?: unknown }).content;
    if (role !== 'user' && role !== 'assistant') return null;
    if (typeof content !== 'string' || content.trim() === '') return null;
    out.push({ role, content: content.slice(0, MAX_CONTENT_CHARS) });
  }
  return out.slice(-MAX_MESSAGES);
}

export async function handleAiChat(request: Request, env: AiChatEnv): Promise<Response> {
  if (request.method !== 'POST') {
    return json({ error: 'method not allowed' }, 405);
  }
  const apiKey = env.AI_API_KEY;
  const endpoint = env.AI_ENDPOINT;
  if (!apiKey || !endpoint) {
    return json({ error: 'ai_not_configured' }, 503);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid JSON' }, 400);
  }
  const messages = parseMessages(body);
  if (!messages) {
    return json({ error: 'invalid messages' }, 400);
  }
  const modeName = (body as { mode?: unknown }).mode;
  const mode = (typeof modeName === 'string' && MODES[modeName]) || MODES.chat;
  const lang: AiLang = (body as { lang?: unknown }).lang === 'en' ? 'en' : 'zh';

  const url = endpoint.replace(/\/+$/, '') + '/v1/chat/completions';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let upstream: Response;
  try {
    upstream = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: 'system', content: mode.system[lang] }, ...messages],
        temperature: mode.temperature,
        max_tokens: mode.maxTokens,
      }),
      signal: controller.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    const timedOut = e instanceof Error && e.name === 'AbortError';
    return json(
      {
        error: 'ai_upstream_error',
        message: timedOut ? '上游服务响应超时，请稍后再试' : '上游服务不可达，请稍后再试',
      },
      502,
    );
  } finally {
    clearTimeout(timer);
  }

  if (!upstream.ok) {
    let detail = '';
    try {
      detail = (await upstream.text()).slice(0, 200);
    } catch {
      detail = '';
    }
    return json(
      {
        error: 'ai_upstream_error',
        message: `上游服务返回 ${upstream.status}，请稍后再试`,
        detail: detail || undefined,
      },
      502,
    );
  }

  let data: unknown;
  try {
    data = await upstream.json();
  } catch {
    return json({ error: 'ai_upstream_error', message: '上游返回了无法解析的响应' }, 502);
  }
  const choices = (data as { choices?: unknown })?.choices;
  const reply =
    Array.isArray(choices) && choices[0] && typeof choices[0] === 'object'
      ? (choices[0] as { message?: { content?: unknown } }).message?.content
      : undefined;
  if (typeof reply !== 'string' || reply === '') {
    return json({ error: 'ai_upstream_error', message: '上游返回了空回复' }, 502);
  }
  return json({ reply });
}
