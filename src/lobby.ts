// Lobby Durable Object：全局单例（LOBBY.idFromName('global')）。
//
// 职责（见 CONTRACT.md）：
// - 匹配队列：按 game(+size) 分组，先到先配对；配对成功创建 Room
//   （把双方名字带过去预留座位，等得久的一方先行），给双方发
//   { t: 'matched', roomId, code }，双方再各自连房间 WS。
// - 排队中发 { t: 'waiting', position }；断开即出队。
// - 保存 code -> roomId 映射，供 POST /api/rooms/join 查询；
//   POST /api/rooms 建房也经由这里（统一分配房间码，保证不重复）。
//
// 队列与映射持久化在 ctx.storage；排队连接用 tags（qid:<id>）标记，
// DO 被唤醒后可凭 tags 找回连接。

import type { Color, GameType, ServerMessage } from './protocol';
import { FIRST_COLORS, GAME_TYPES, normalizeName, resolveGoSize } from './room';

export interface LobbyEnv {
  ROOM: DurableObjectNamespace;
}

interface QueueEntry {
  qid: string;
  name: string;
  game: GameType;
  size?: number;
  enqueuedAt: number;
}

interface LobbySnapshot {
  queue: QueueEntry[];
  codes: Record<string, string>;
}

function groupKey(game: GameType, size?: number): string {
  return `${game}:${size ?? ''}`;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export class Lobby {
  private readonly ctx: DurableObjectState;
  private readonly env: LobbyEnv;
  private queue: QueueEntry[] = [];
  private codes: Record<string, string> = {};
  /** 内存中的排队连接表（qid -> socket）；DO 被唤醒后凭 tags 重新找回。 */
  private readonly sockets = new Map<string, WebSocket>();

  constructor(ctx: DurableObjectState, env: LobbyEnv) {
    this.ctx = ctx;
    this.env = env;
    this.ctx.blockConcurrencyWhile(async () => {
      const saved = await this.ctx.storage.get<LobbySnapshot>('lobby');
      if (saved) {
        this.queue = saved.queue;
        this.codes = saved.codes;
        // 唤醒后对账：连接已不在的排队项直接出队。
        try {
          const before = this.queue.length;
          this.queue = this.queue.filter(
            (e) => this.ctx.getWebSockets(`qid:${e.qid}`).length > 0,
          );
          if (this.queue.length !== before) await this.save();
          await this.updateWaitingPositions();
        } catch {
          // 对账失败不阻塞，靠 close 回调兜底。
        }
      }
    });
  }

  // ------------------------------------------------------------------
  // 对外 HTTP：WS 升级 + 内部建房/查码接口
  // ------------------------------------------------------------------

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // --- WebSocket 升级：进匹配队列 ---
    if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      return this.handleUpgrade(request, url);
    }

    // --- 内部接口：建房（由 Worker 的 POST /api/rooms 调用）---
    if (request.method === 'POST' && url.pathname.endsWith('/create')) {
      return this.handleCreate(request);
    }

    // --- 内部接口：按房间码查 roomId（由 Worker 的 POST /api/rooms/join 调用）---
    if (request.method === 'POST' && url.pathname.endsWith('/lookup')) {
      return this.handleLookup(request);
    }

    return json({ error: 'not found' }, 404);
  }

  /** POST /create { game, size? } -> { roomId, code } */
  private async handleCreate(request: Request): Promise<Response> {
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
    let size: number | undefined;
    if (game === 'go') {
      const s = resolveGoSize(body.size);
      if (s === null) return json({ error: 'invalid size' }, 400);
      size = s;
    }
    try {
      const created = await this.createRoom(game, size, []);
      return json(created);
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : 'create room failed' }, 500);
    }
  }

  /** POST /lookup { code } -> { roomId }，未知返回 404 */
  private async handleLookup(request: Request): Promise<Response> {
    let body: { code?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return json({ error: 'invalid JSON' }, 400);
    }
    const code = String(body.code ?? '');
    if (!/^\d{6}$/.test(code)) return json({ error: 'invalid code' }, 400);
    const roomId = this.codes[code];
    if (!roomId) return json({ error: 'room not found' }, 404);
    return json({ roomId });
  }

  /** WS 升级：进队；能配对则立即配对，否则发 waiting 位置。 */
  private async handleUpgrade(request: Request, url: URL): Promise<Response> {
    const game = url.searchParams.get('game') ?? '';
    if (!GAME_TYPES.includes(game as GameType)) {
      return json({ error: 'invalid game' }, 400);
    }
    const gameType = game as GameType;
    let size: number | undefined;
    if (gameType === 'go') {
      const s = resolveGoSize(url.searchParams.get('size'));
      if (s === null) return json({ error: 'invalid size' }, 400);
      size = s;
    }
    const name = normalizeName(url.searchParams.get('name'));

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    const entry: QueueEntry = {
      qid: crypto.randomUUID(),
      name,
      game: gameType,
      size,
      enqueuedAt: Date.now(),
    };
    this.ctx.acceptWebSocket(server, [`qid:${entry.qid}`, 'queue']);
    this.sockets.set(entry.qid, server);
    this.queue.push(entry);
    await this.save();

    // 先到先配对：同组里找等得最久的另一人。
    const key = groupKey(entry.game, entry.size);
    const other = this.queue.find((e) => e.qid !== entry.qid && groupKey(e.game, e.size) === key);
    if (other) {
      await this.matchPair(other, entry);
    } else {
      await this.updateWaitingPositions();
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  // ------------------------------------------------------------------
  // WebSocket 回调（休眠 API）
  // ------------------------------------------------------------------

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    let msg: { t?: unknown };
    try {
      msg = JSON.parse(message) as { t?: unknown };
    } catch {
      return;
    }
    // 排队中只处理主动离开；其余消息忽略。
    if (msg.t === 'leave') {
      const entry = this.findEntryBySocket(ws);
      if (entry) {
        await this.dequeue(entry.qid);
      }
      try {
        ws.close(1000, 'leave');
      } catch {
        // ignore
      }
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const entry = this.findEntryBySocket(ws);
    if (entry) await this.dequeue(entry.qid);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    const entry = this.findEntryBySocket(ws);
    if (entry) await this.dequeue(entry.qid);
  }

  // ------------------------------------------------------------------
  // 匹配
  // ------------------------------------------------------------------

  /**
   * 配对成功：建房（等得久的一方先行），双方出队并收到 matched。
   * 连接不断开，由客户端收到 matched 后自己关闭匹配连接、再连房间 WS。
   */
  private async matchPair(first: QueueEntry, second: QueueEntry): Promise<void> {
    const [firstColor, secondColor] = FIRST_COLORS[first.game];
    const players: Array<{ name: string; color: Color }> = [
      { name: first.name, color: firstColor },
      { name: second.name, color: secondColor },
    ];
    let created: { roomId: string; code: string };
    try {
      created = await this.createRoom(first.game, first.size, players);
    } catch {
      // 建房失败：双方留在队列里继续等，并通知客户端。
      this.sendTo(first.qid, { t: 'error', msg: '建房失败，请重试' });
      this.sendTo(second.qid, { t: 'error', msg: '建房失败，请重试' });
      return;
    }

    // 先发 matched，再出队（发送要用到连接表）。
    this.sendTo(first.qid, { t: 'matched', roomId: created.roomId, code: created.code });
    this.sendTo(second.qid, { t: 'matched', roomId: created.roomId, code: created.code });

    this.queue = this.queue.filter((e) => e.qid !== first.qid && e.qid !== second.qid);
    this.sockets.delete(first.qid);
    this.sockets.delete(second.qid);
    await this.save();
    await this.updateWaitingPositions();
  }

  /**
   * 建房：分配 roomId + 6 位房间码，调 Room DO 初始化（可预留座位），
   * 登记 code -> roomId 映射。
   */
  private async createRoom(
    game: GameType,
    size: number | undefined,
    players: Array<{ name: string; color: Color }>,
  ): Promise<{ roomId: string; code: string }> {
    const roomId = crypto.randomUUID();
    const code = this.allocCode();
    const stub = this.env.ROOM.get(this.env.ROOM.idFromName(roomId));
    const res = await stub.fetch(
      new Request('http://do/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId, code, game, size, players }),
      }),
    );
    if (!res.ok) {
      throw new Error(`room init failed: ${res.status}`);
    }
    this.codes[code] = roomId;
    await this.save();
    return { roomId, code };
  }

  /** 分配一个未被占用的 6 位数字房间码。 */
  private allocCode(): string {
    for (let i = 0; i < 100; i++) {
      const code = String(100000 + Math.floor(Math.random() * 900000));
      if (!this.codes[code]) return code;
    }
    throw new Error('no available room code');
  }

  private async dequeue(qid: string): Promise<void> {
    const before = this.queue.length;
    this.queue = this.queue.filter((e) => e.qid !== qid);
    this.sockets.delete(qid);
    if (this.queue.length !== before) {
      await this.save();
      await this.updateWaitingPositions();
    }
  }

  /** 给每组队列里的每个人发当前排队位置（组内 1 起）。 */
  private async updateWaitingPositions(): Promise<void> {
    const groups = new Map<string, QueueEntry[]>();
    for (const entry of this.queue) {
      const key = groupKey(entry.game, entry.size);
      const arr = groups.get(key) ?? [];
      arr.push(entry);
      groups.set(key, arr);
    }
    for (const arr of groups.values()) {
      arr.forEach((entry, i) => {
        this.sendTo(entry.qid, { t: 'waiting', position: i + 1 });
      });
    }
  }

  // ------------------------------------------------------------------
  // 内部工具
  // ------------------------------------------------------------------

  private async save(): Promise<void> {
    await this.ctx.storage.put<LobbySnapshot>('lobby', {
      queue: this.queue,
      codes: this.codes,
    });
  }

  private sendTo(qid: string, msg: ServerMessage): void {
    const ws = this.ensureSocket(qid);
    if (!ws) return;
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // 坏连接由 close 回调清理。
    }
  }

  /** 取排队连接；DO 被唤醒后内存表是空的，此时凭 qid tag 找回。 */
  private ensureSocket(qid: string): WebSocket | undefined {
    const known = this.sockets.get(qid);
    if (known) return known;
    const found = this.ctx.getWebSockets(`qid:${qid}`)[0];
    if (found) this.sockets.set(qid, found);
    return found;
  }

  /** 凭连接找排队项（内存表优先，唤醒后凭 tags 找回）。 */
  private findEntryBySocket(ws: WebSocket): QueueEntry | undefined {
    for (const [qid, socket] of this.sockets) {
      if (socket === ws) return this.queue.find((e) => e.qid === qid);
    }
    for (const entry of this.queue) {
      if (this.ctx.getWebSockets(`qid:${entry.qid}`).includes(ws)) {
        this.sockets.set(entry.qid, ws);
        return entry;
      }
    }
    return undefined;
  }
}
