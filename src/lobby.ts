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
import {
  FIRST_COLORS,
  GAME_TYPES,
  normalizeName,
  normalizeRoomName,
  resolveGoSize,
  resolveSize,
} from './room';

/** 过期清理闹钟间隔 */
export const LOBBY_SWEEP_MS = 10 * 60 * 1000;
/** 登记项超过这么久没动静（无座位变化、无在线探针确认），清理时探针核实后注销 */
export const ROOM_STALE_MS = 30 * 60 * 1000;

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
  /** 房间登记表（roomId -> 列表项），GET /api/rooms 的数据源 */
  rooms: Record<string, RoomListing>;
}

/** 房间列表登记项 */
interface RoomListing {
  roomId: string;
  code: string;
  name: string;
  game: GameType;
  size?: number;
  /** 公开房才进列表；私密房只登记映射，不列出 */
  public: boolean;
  hasPassword: boolean;
  /** 已占座位数（0..2）；< 2 才可加入 */
  players: number;
  /** 座位版本号（Room DO 的 seatVersion）：只接受版本号更大的 /sync，
   *  乱序到达的旧同步不会把人数写回去（见 handleSync） */
  playersVersion: number;
  createdAt: number;
  /** 最近一次座位变化 / 存活探针确认的时间（过期清理用） */
  updatedAt: number;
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
  /** 房间登记表（roomId -> 列表项）；持久化在 ctx.storage。 */
  private rooms: Record<string, RoomListing> = {};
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
        this.rooms = saved.rooms ?? {};
        // 唤醒后对账：连接已不在的排队项直接出队。
        try {
          const before = this.queue.length;
          this.queue = this.queue.filter(
            (e) => this.ctx.getWebSockets(`qid:${e.qid}`).length > 0,
          );
          if (this.queue.length !== before) await this.save();
          await this.updateWaitingPositions();
          // 有登记房间时恢复过期清理闹钟。
          if (Object.keys(this.rooms).length > 0) await this.ensureSweepAlarm();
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

    // --- 内部接口：房间列表（由 Worker 的 GET /api/rooms 调用）---
    if (request.method === 'GET' && url.pathname.endsWith('/list')) {
      return this.handleList(request);
    }

    // --- 内部接口：座位数同步（由 Room DO 在座位变化时调用）---
    if (request.method === 'POST' && url.pathname.endsWith('/sync')) {
      return this.handleSync(request);
    }

    // --- 内部接口：注销空房间（由 Room DO 在座位清零时调用）---
    if (request.method === 'POST' && url.pathname.endsWith('/unregister')) {
      return this.handleUnregister(request);
    }

    return json({ error: 'not found' }, 404);
  }

  /**
   * POST /create { game, size?, name?, code?, password?, public? }
   * -> { roomId, code, name, public }；自定义码被占用返回 400 { error: 'code_taken' }。
   * 密码只原样传给 Room DO 由它算摘要保存，Lobby 不存密码、不记日志。
   */
  private async handleCreate(request: Request): Promise<Response> {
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
    const size = resolveSize(game, body.size);
    if (size === null) return json({ error: 'invalid size' }, 400);
    let code: string;
    if (typeof body.code === 'string' && body.code !== '') {
      if (!/^\d{6}$/.test(body.code)) return json({ error: 'invalid code' }, 400);
      if (this.codes[body.code]) return json({ error: 'code_taken' }, 400);
      code = body.code;
    } else {
      code = this.allocCode();
    }
    const name = normalizeRoomName(body.name, game);
    const isPublic = typeof body.public === 'boolean' ? body.public : true;
    const password = typeof body.password === 'string' ? body.password : '';
    try {
      const created = await this.createRoom(game, size, [], {
        name,
        code,
        password,
        public: isPublic,
      });
      return json({ roomId: created.roomId, code: created.code, name, public: isPublic });
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : 'create room failed' }, 500);
    }
  }

  /**
   * POST /lookup { code?, roomId?, password? } -> { roomId }
   * 房间不存在 404 { error: 'room_not_found' }；密码错误 403 { error: 'wrong_password' }。
   * 密码校验问 Room DO（摘要只存在 Room 快照里），Lobby 只认 ok / 403。
   */
  private async handleLookup(request: Request): Promise<Response> {
    let body: { code?: unknown; roomId?: unknown; password?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return json({ error: 'invalid JSON' }, 400);
    }
    let roomId: string | undefined;
    if (typeof body.code === 'string' && body.code !== '') {
      if (!/^\d{6}$/.test(body.code)) return json({ error: 'invalid code' }, 400);
      roomId = this.codes[body.code];
    } else if (typeof body.roomId === 'string' && body.roomId !== '') {
      roomId = body.roomId;
    }
    if (!roomId) return json({ error: 'room_not_found' }, 404);
    const entry = this.rooms[roomId];
    if (!entry) return json({ error: 'room_not_found' }, 404);
    if (entry.hasPassword) {
      const stub = this.env.ROOM.get(this.env.ROOM.idFromName(roomId));
      let res: Response;
      try {
        res = await stub.fetch(
          new Request('http://do/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              password: typeof body.password === 'string' ? body.password : '',
            }),
          }),
        );
      } catch {
        return json({ error: 'room_not_found' }, 404);
      }
      if (res.status === 403) return json({ error: 'wrong_password' }, 403);
      if (!res.ok) return json({ error: 'room_not_found' }, 404);
    }
    return json({ roomId });
  }

  /**
   * GET /list?game= -> { rooms: [...] }
   * 只列公开（public=true）且可加入（人数 < 2）的房间，按建房时间倒序。
   */
  private async handleList(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const game = url.searchParams.get('game');
    if (game !== null && game !== '' && !GAME_TYPES.includes(game as GameType)) {
      return json({ error: 'invalid game' }, 400);
    }
    const rooms = Object.values(this.rooms)
      .filter(
        (r) => r.public && r.players < 2 && (game === null || game === '' || r.game === game),
      )
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => ({
        roomId: r.roomId,
        code: r.code,
        name: r.name,
        game: r.game,
        ...(r.size !== undefined ? { size: r.size } : {}),
        players: r.players,
        hasPassword: r.hasPassword,
      }));
    return json({ rooms });
  }

  /** POST /sync { roomId, players, version? }：Room 座位数变化时同步列表人数。
   *  座位同步是 fire-and-forget 的 DO 间调用，到达顺序不保证：
   *  带版本号的同步只在 version 大于登记的 playersVersion 时才采纳，
   *  否则丢弃——否则先到的 sync(players=2) 可能盖掉后到的 sync(players=1)，
   *  把一个只剩 1 人的可加入房间从列表里藏起来（服务器区刷新丢房间的成因之一）。
   *  不带 version 的旧同步（兼容）直接采纳。 */
  private async handleSync(request: Request): Promise<Response> {
    let body: { roomId?: unknown; players?: unknown; version?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return json({ error: 'invalid JSON' }, 400);
    }
    const roomId = typeof body.roomId === 'string' ? body.roomId : '';
    const players = typeof body.players === 'number' ? body.players : -1;
    const entry = this.rooms[roomId];
    if (!roomId || !entry || players < 0) return json({ ok: false });
    if (typeof body.version === 'number') {
      if (body.version <= (entry.playersVersion ?? 0)) return json({ ok: false, stale: true });
      entry.playersVersion = body.version;
    }
    entry.players = players;
    entry.updatedAt = Date.now();
    await this.save();
    return json({ ok: true });
  }

  /** POST /unregister { roomId }：房间座位清零时注销（列表项 + 房间码映射一起清）。 */
  private async handleUnregister(request: Request): Promise<Response> {
    let body: { roomId?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return json({ error: 'invalid JSON' }, 400);
    }
    const roomId = typeof body.roomId === 'string' ? body.roomId : '';
    if (!roomId) return json({ ok: false });
    this.deleteRoom(roomId);
    await this.save();
    return json({ ok: true });
  }

  /** 注销房间登记（列表项 + 房间码映射一起清，房间码可被重新使用）。 */
  private deleteRoom(roomId: string): void {
    const entry = this.rooms[roomId];
    if (entry) delete this.codes[entry.code];
    delete this.rooms[roomId];
  }

  /** 有登记房间时保证过期清理闹钟在跑。 */
  private async ensureSweepAlarm(): Promise<void> {
    try {
      const existing = await this.ctx.storage.getAlarm();
      if (existing === null) {
        await this.ctx.storage.setAlarm(Date.now() + LOBBY_SWEEP_MS);
      }
    } catch {
      // ignore
    }
  }

  /**
   * 过期清理闹钟（每 LOBBY_SWEEP_MS 跑一次）：
   * 超过 ROOM_STALE_MS 没动静的登记项，探针问 Room DO——没人在线就注销
   * （列表项 + 房间码映射一起清）；还有人在就只刷新时间。
   * 探针结论分三种：活着（connected > 0，或有人在 60 秒重连宽限内刚断线）
   * / 死了（探针明确返回无人在线）/ 未知（探针请求失败或非 200）。
   * “未知”时不删也不刷新，下次 sweep 再探——探针失败就删房会把活房
   * （例如 DO 刚被唤醒、子请求瞬时失败）从列表里误删。
   * 登记为空时停闹钟，下次建房再起。
   */
  async alarm(): Promise<void> {
    const now = Date.now();
    let changed = false;
    // Object.values 是快照，循环里删登记项是安全的。
    for (const entry of Object.values(this.rooms)) {
      if (now - entry.updatedAt <= ROOM_STALE_MS) continue;
      let alive: boolean | null = null;
      try {
        const stub = this.env.ROOM.get(this.env.ROOM.idFromName(entry.roomId));
        const res = await stub.fetch(new Request('http://do/status', { method: 'GET' }));
        if (res.ok) {
          const status = (await res.json()) as { connected?: unknown; recentDisconnect?: unknown };
          alive =
            (typeof status.connected === 'number' && status.connected > 0) ||
            status.recentDisconnect === true;
        }
      } catch {
        alive = null;
      }
      if (alive === null) continue; // 探针未知：不动，下次 sweep 再探
      if (alive) {
        entry.updatedAt = now;
        changed = true;
      } else {
        this.deleteRoom(entry.roomId);
        changed = true;
      }
    }
    if (changed) await this.save();
    if (Object.keys(this.rooms).length > 0) {
      await this.ctx.storage.setAlarm(Date.now() + LOBBY_SWEEP_MS).catch(() => undefined);
    }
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
   * 建房：分配 roomId + 房间码，调 Room DO 初始化（可预留座位），
   * 登记 code -> roomId 映射与列表项。
   * 匹配建房默认 public=false（只给配对的两人，不进公开列表）；
   * 手动建房由调用方传 public（默认 true）。
   */
  private async createRoom(
    game: GameType,
    size: number | undefined,
    players: Array<{ name: string; color: Color }>,
    opts: { name?: string; code?: string; password?: string; public?: boolean } = {},
  ): Promise<{ roomId: string; code: string }> {
    const roomId = crypto.randomUUID();
    const code = opts.code ?? this.allocCode();
    const name = opts.name ?? normalizeRoomName(undefined, game);
    const isPublic = opts.public ?? false;
    const password = opts.password ?? '';
    const stub = this.env.ROOM.get(this.env.ROOM.idFromName(roomId));
    const res = await stub.fetch(
      new Request('http://do/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId, code, game, size, name, public: isPublic, password, players }),
      }),
    );
    if (!res.ok) {
      throw new Error(`room init failed: ${res.status}`);
    }
    this.codes[code] = roomId;
    const now = Date.now();
    this.rooms[roomId] = {
      roomId,
      code,
      name,
      game,
      size,
      public: isPublic,
      hasPassword: password.length > 0,
      players: players.length,
      playersVersion: 0,
      createdAt: now,
      updatedAt: now,
    };
    await this.save();
    await this.ensureSweepAlarm();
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
      rooms: this.rooms,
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
