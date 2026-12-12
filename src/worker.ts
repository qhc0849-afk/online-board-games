// Worker 入口：路由 /api/* 与 /ws/match，其余走静态资源。
//
// 路由（见 CONTRACT.md，2026-12-05 MQTT 混合迁移后）：
// - POST /api/rooms        建房 -> { roomId, code, name, public, broker, topic, secret }（经 Lobby）
// - GET  /api/rooms?game=  房间列表 -> { rooms: [...] }（只含公开且可加入的房）
// - POST /api/rooms/join   { code?, roomId?, password? } -> { roomId, broker, topic, secret, seats, host, ... }
// - POST /api/rooms/:id/presence  在房 presence 上报 -> { ok, broker, players }（经 Lobby）
// - POST /api/ai/chat     AI 聊天代理（“棋”天大圣），key 与接口地址只从环境变量读
// - GET  /api/health      健康检查
// - GET  /ws/match?...    匹配 WS，升级后转给 Lobby DO 单例（LOBBY.idFromName('global')）
// - 其余请求              env.ASSETS.fetch(request)（SPA 静态资源）
// 实时对局不再经过 Worker：落子/聊天/认输/重开走 MQTT（broker-cn.emqx.io），
// 房主客户端当裁判（见 public/room-host.js）。旧 GET /ws 房间 WS 与 Room DO 已删除。
// 非 WS 请求访问 /ws/match 返回 426。

import type { GameType } from './protocol';
import { GAME_TYPES, resolveSize } from './util';
import { handleAiChat } from './ai-proxy';
import { handleMusic } from './music-proxy';

export { Lobby } from './lobby';

export interface Env {
  LOBBY: DurableObjectNamespace;
  ASSETS: Fetcher;
  // AI 聊天代理（POST /api/ai/chat）：在 Cloudflare Dashboard 配 Secret/变量，
  // 不进 wrangler.toml、不进仓库。缺失时代理返回 503 ai_not_configured。
  AI_API_KEY?: string; // Dashboard Secret
  AI_ENDPOINT?: string; // Dashboard Variable（基地址，代码追加 /v1/chat/completions）
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function handleCreateRoom(request: Request, env: Env): Promise<Response> {
  let body: {
    game?: unknown;
    size?: unknown;
    name?: unknown;
    code?: unknown;
    password?: unknown;
    public?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'invalid JSON' }, 400);
  }
  if (typeof body.game !== 'string' || !GAME_TYPES.includes(body.game as GameType)) {
    return json({ error: 'invalid game' }, 400);
  }
  const game = body.game as GameType;
  // 棋盘大小由客户端传已解析的数字（围棋 9/13/19、五子棋 9/13/15、象棋固定 9），
  // 后端只做校验，不做“小/中/大”映射。
  if (resolveSize(game, body.size) === null) {
    return json({ error: 'invalid size' }, 400);
  }
  // 建房经由 Lobby：统一分配/校验 6 位房间码、调 Room DO 初始化、登记映射与列表。
  // name / code / password / public 原样透传给 Lobby（密码只在 Room DO 里算摘要保存）。
  const lobby = env.LOBBY.get(env.LOBBY.idFromName('global'));
  return lobby.fetch(
    new Request('http://do/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        game,
        size: body.size,
        name: body.name,
        code: body.code,
        password: body.password,
        public: body.public,
      }),
    }),
  );
}

async function handleJoinRoom(request: Request, env: Env): Promise<Response> {
  let body: { code?: unknown; roomId?: unknown; password?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'invalid JSON' }, 400);
  }
  // code 与 roomId 二选一：列表里点房间用 roomId，手动输码用 code。
  const code = typeof body.code === 'string' && body.code !== '' ? body.code : undefined;
  const roomId = typeof body.roomId === 'string' && body.roomId !== '' ? body.roomId : undefined;
  if (code !== undefined && !/^\d{6}$/.test(code)) {
    return json({ error: 'invalid code' }, 400);
  }
  if (code === undefined && roomId === undefined) {
    return json({ error: 'code or roomId required' }, 400);
  }
  const lobby = env.LOBBY.get(env.LOBBY.idFromName('global'));
  return lobby.fetch(
    new Request('http://do/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code,
        roomId,
        password: typeof body.password === 'string' ? body.password : '',
      }),
    }),
  );
}

async function handleListRooms(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const game = url.searchParams.get('game');
  if (game !== null && game !== '' && !GAME_TYPES.includes(game as GameType)) {
    return json({ error: 'invalid game' }, 400);
  }
  const lobby = env.LOBBY.get(env.LOBBY.idFromName('global'));
  const qs = game ? `?game=${encodeURIComponent(game)}` : '';
  const res = await lobby.fetch(new Request(`http://do/list${qs}`, { method: 'GET' }));
  // 房间列表必须每次实时取：显式禁缓存，否则中间缓存/浏览器启发式缓存
  // 可能把建房前的空列表发给刷新后的首页，新建房间“刷新也看不到”。
  // （前端 fetch 本来也带 cache: 'no-store'，这里是服务端侧的兜底。）
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', 'no-store');
  return new Response(res.body, { status: res.status, headers });
}

function isWebSocketUpgrade(request: Request): boolean {
  return request.headers.get('Upgrade')?.toLowerCase() === 'websocket';
}

async function handleFetch(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname === '/api/health' && request.method === 'GET') {
    return json({ ok: true, now: new Date().toISOString() });
  }

  if (url.pathname === '/api/rooms' && request.method === 'POST') {
    return handleCreateRoom(request, env);
  }

  if (url.pathname === '/api/rooms' && request.method === 'GET') {
    return handleListRooms(request, env);
  }

  if (url.pathname === '/api/rooms/join' && request.method === 'POST') {
    return handleJoinRoom(request, env);
  }

  // 在房 presence 上报：POST /api/rooms/<roomId>/presence（经 Lobby）。
  // 客户端在房期间每 15 秒报一次到场，离开时报 leave；决定列表人数与过期清理。
  const presenceMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/presence$/);
  if (presenceMatch && request.method === 'POST') {
    let body: unknown = {};
    try {
      body = await request.json();
    } catch {
      return json({ error: 'invalid JSON' }, 400);
    }
    const lobby = env.LOBBY.get(env.LOBBY.idFromName('global'));
    return lobby.fetch(
      new Request('http://do/presence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(body as Record<string, unknown>), roomId: presenceMatch[1] }),
      }),
    );
  }

  if (url.pathname === '/api/ai/chat' && request.method === 'POST') {
    return handleAiChat(request, env);
  }

  // 音乐多源代理：GET /api/music/{search,url,pic,lyric}（见 music-proxy.ts）
  if (url.pathname.startsWith('/api/music/') && request.method === 'GET') {
    return handleMusic(request);
  }

  if (url.pathname === '/ws/match') {
    if (!isWebSocketUpgrade(request)) {
      return new Response('Upgrade Required', { status: 426 });
    }
    const game = url.searchParams.get('game') ?? '';
    if (!GAME_TYPES.includes(game as GameType)) {
      return json({ error: 'invalid game' }, 400);
    }
    const stub = env.LOBBY.get(env.LOBBY.idFromName('global'));
    return stub.fetch(request);
  }

  // /api/* 与 /ws/match 未命中路由时不落到静态资源，直接 404。
  if (url.pathname.startsWith('/api/') || url.pathname === '/ws/match') {
    return json({ error: 'not found' }, 404);
  }

  return env.ASSETS.fetch(request);
}

export default {
  fetch: handleFetch,
};
