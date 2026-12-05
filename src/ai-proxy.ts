// AI 聊天代理：POST /api/ai/chat（见 CONTRACT.md 接线说明）。
// 纯 Worker 端转发：把前端发来的对话历史按 OpenAI 兼容格式转发给上游
// 聊天模型，并在服务端注入“棋天大圣”的人设。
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
const MAX_CONTENT_CHARS = 4000;

// 服务端注入的人设：风趣幽默、精通象棋围棋五子棋，用中文聊天；
// 回答简短生动，适当讲棋理、讲棋局，不胡编规则。
const SYSTEM_PROMPT =
  '你是“棋”天大圣，一位风趣幽默的棋坛老友，精通象棋、围棋、五子棋。' +
  '你用中文和棋友聊天，回答简短生动，适当讲一点棋理、聊聊棋局，' +
  '也可以调侃两句，但不要胡编棋类规则，也不要一本正经地长篇大论。' +
  '遇到规则问题要按真实规则回答，不确定的就直说不确定。';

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

  let messages: ChatMessage[] | null;
  try {
    messages = parseMessages(await request.json());
  } catch {
    return json({ error: 'invalid JSON' }, 400);
  }
  if (!messages) {
    return json({ error: 'invalid messages' }, 400);
  }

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
        messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...messages],
        temperature: 0.9,
        max_tokens: 800,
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
