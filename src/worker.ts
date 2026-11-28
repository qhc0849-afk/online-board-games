// Worker 入口：路由 /api/* 与 /ws/*，其余走静态资源。
//
// 路由（见 CONTRACT.md）：
// - POST /api/rooms        建房 -> { roomId, code }（经 Lobby 统一分配房间码）
// - POST /api/rooms/join   { code } -> { roomId }
// - GET  /api/health      健康检查
// - GET  /ws?room=&name=  进房 WS，升级后转给 Room DO（ROOM.idFromName(roomId)）
// - GET  /ws/match?...    匹配 WS，升级后转给 Lobby DO 单例（LOBBY.idFromName('global')）
// - 其余请求              env.ASSETS.fetch(request)（SPA 静态资源）
// 非 WS 请求访问 /ws* 返回 426。

import type { GameType } from './protocol';
import { GAME_TYPES, resolveGoSize } from './room';

export { Room } from './room';
export { Lobby } from './lobby';

export interface Env {
  ROOM: DurableObjectNamespace;
  LOBBY: DurableObjectNamespace;
  ASSETS: Fetcher;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function handleCreateRoom(request: Request, env: Env): Promise<Response> {
  let body: { game?: unknown; size?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'invalid JSON' }, 400);
  }
  if (typeof body.game !== 'string' || !GAME_TYPES.includes(body.game as GameType)) {
    return json({ error: 'invalid game' }, 400);
  }
  const game = body.game as GameType;
  if (game === 'go' && resolveGoSize(body.size) === null) {
    return json({ error: 'invalid size' }, 400);
  }
  // 建房经由 Lobby：统一分配 6 位房间码、调 Room DO 初始化、登记映射。
  const lobby = env.LOBBY.get(env.LOBBY.idFromName('global'));
  return lobby.fetch(
    new Request('http://do/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ game, size: body.size }),
    }),
  );
}

async function handleJoinRoom(request: Request, env: Env): Promise<Response> {
  let body: { code?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'invalid JSON' }, 400);
  }
  const code = String(body.code ?? '');
  if (!/^\d{6}$/.test(code)) {
    return json({ error: 'invalid code' }, 400);
  }
  const lobby = env.LOBBY.get(env.LOBBY.idFromName('global'));
  return lobby.fetch(
    new Request('http://do/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    }),
  );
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

  if (url.pathname === '/api/rooms/join' && request.method === 'POST') {
    return handleJoinRoom(request, env);
  }

  if (url.pathname === '/ws') {
    if (!isWebSocketUpgrade(request)) {
      return new Response('Upgrade Required', { status: 426 });
    }
    const roomId = url.searchParams.get('room');
    if (!roomId) return json({ error: 'room required' }, 400);
    const stub = env.ROOM.get(env.ROOM.idFromName(roomId));
    return stub.fetch(request);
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

  // /api/* 与 /ws* 未命中路由时不落到静态资源，直接 404。
  if (url.pathname.startsWith('/api/') || url.pathname === '/ws' || url.pathname === '/ws/match') {
    return json({ error: 'not found' }, 404);
  }

  return env.ASSETS.fetch(request);
}

export default {
  fetch: handleFetch,
};
