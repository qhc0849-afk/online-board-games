// Lobby Durable Object：全局单例（LOBBY.idFromName('global')）。
//
// 职责（见 CONTRACT.md，2026-12-05 MQTT 混合迁移后）：
// - 匹配队列：按 game(+size) 分组，先到先配对；配对成功创建房间
//   （把双方名字带过去预留座位，等得久的一方先行），给双方发
//   { t: 'matched', roomId, code }，双方再各自调 POST /api/rooms/join
//   拿 MQTT 接入信息（broker / topic / secret），然后走 MQTT 对局。
// - 排队中发 { t: 'waiting', position }；断开即出队。
// - 房间登记表：code -> roomId 映射、房间名/棋种/密码摘要、MQTT 接入信息
//   （broker、topic 密钥）、预留座位、在房 presence（列表人数的数据源）。
// - 实时对局本身不再经过 Worker：落子/聊天/认输/重开走 MQTT
//   （broker-cn.emqx.io，国内节点），房主客户端当裁判（见 public/room-host.js）。
//
// 队列与映射持久化在 ctx.storage；排队连接用 tags（qid:<id>）标记，
// DO 被唤醒后可凭 tags 找回连接。

import type { Color, GameType, ServerMessage } from './protocol';
import {
  FIRST_COLORS,
  GAME_TYPES,
  PRESENCE_TIMEOUT_MS,
  hashesEqual,
  hostOf,
  normalizeName,
  normalizeRoomName,
  resolveGoSize,
  resolveSize,
  sha256Hex,
} from './util';

/** 过期清理闹钟间隔 */
export const LOBBY_SWEEP_MS = 10 * 60 * 1000;
/** 登记项超过这么久没动静（无 presence、无座位变化），清理时注销 */
export const ROOM_STALE_MS = 30 * 60 * 1000;

/** 默认实时节点：国内（腾讯云上海） */
export const DEFAULT_BROKER = 'wss://broker-cn.emqx.io:8084/mqtt';
/** 备用实时节点：全球（AWS 俄勒冈），国内节点连不上时客户端按序 fallback */
export const FALLBACK_BROKER = 'wss://broker.emqx.io:8084/mqtt';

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
  /** 房间登记表（roomId -> 登记项），GET /api/rooms 的数据源 */
  rooms: Record<string, RoomListing>;
}

/** 在房 presence（客户端每 15 秒向 Worker 报一次，列表人数与过期清理的数据源） */
interface PresenceEntry {
  color: Color | null;
  lastSeen: number;
  /** 该客户端实际连上的实时节点（用于排障；不参与房间的 broker 选择） */
  broker?: string;
}

/** 房间登记项 */
interface RoomListing {
  roomId: string;
  code: string;
  name: string;
  game: GameType;
  size?: number;
  /** 公开房才进列表；私密房只登记映射，不列出 */
  public: boolean;
  hasPassword: boolean;
  /** 入房密码的 SHA-256 摘要（hex）；没设密码时为空串。原始密码永不保存。 */
  passwordHash: string;
  /** MQTT 主题密钥（24 位随机字符）：主题为 `obg/room/<secret>`，
   *  只在建房/加入响应里发给已验证的玩家，绝不进公开列表。 */
  secret: string;
  /** 实时节点（默认国内节点；客户端按序 fallback 时以此为首选） */
  broker: string;
  /** 预留座位（匹配建房时把双方名字带过来；手动房由 presence 上报补全） */
  seats: Array<{ name: string; color: Color }>;
  /** 在房 presence（名字 -> 到场记录） */
  presence: Record<string, PresenceEntry>;
  createdAt: number;
  /** 最近一次 presence / 座位变化的时间（过期清理用） */
  updatedAt: number;
}

function groupKey(game: GameType, size?: number): string {
  return `${game}:${size ?? ''}`;
}

/** MQTT 主题：obg/room/<secret>（secret 为房间密钥，不进公开列表） */
export function roomTopic(secret: string): string {
  return `obg/room/${secret}`;
}

/** 生成房间密钥：24 位随机字母数字（主题的唯一凭证，猜不到） */
function randomSecret(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const buf = new Uint8Array(24);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => chars[b % chars.length]).join('');
}

/** 在房人数：60 秒内报过到的 distinct 名字数（与断线重连宽限一致） */
function presentCount(entry: RoomListing, now: number): number {
  return Object.values(entry.presence).filter(
    (p) => now - p.lastSeen < PRESENCE_TIMEOUT_MS,
  ).length;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export class Lobby {
  private readonly ctx: DurableObjectState;
  private queue: QueueEntry[] = [];
  private codes: Record<string, string> = {};
  /** 房间登记表（roomId -> 登记项）；持久化在 ctx.storage。 */
  private rooms: Record<string, RoomListing> = {};
  /** 内存中的排队连接表（qid -> socket）；DO 被唤醒后凭 tags 重新找回。 */
  private readonly sockets = new Map<string, WebSocket>();

  constructor(ctx: DurableObjectState) {
    this.ctx = ctx;
    this.ctx.blockConcurrencyWhile(async () => {
      const saved = await this.ctx.storage.get<LobbySnapshot>('lobby');
      if (saved) {
        this.queue = saved.queue;
        this.codes = saved.codes;
        this.rooms = saved.rooms ?? {};
        // 旧版快照兼容：MQTT 迁移前的登记项没有 secret/broker/passwordHash
        // /seats/presence，补默认值（旧房 30 分钟内会被过期清理扫掉）。
        for (const entry of Object.values(this.rooms)) {
          if (!entry.secret) entry.secret = randomSecret();
          if (!entry.broker) entry.broker = DEFAULT_BROKER;
          if (entry.passwordHash === undefined) entry.passwordHash = '';
          if (!Array.isArray(entry.seats)) entry.seats = [];
          if (!entry.presence) entry.presence = {};
        }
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
  // 对外 HTTP：WS 升级（匹配队列）+ 内部房间接口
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

    // --- 内部接口：按房间码查 roomId 并返回 MQTT 接入信息（由 Worker 的 POST /api/rooms/join 调用）---
    if (request.method === 'POST' && url.pathname.endsWith('/lookup')) {
      return this.handleLookup(request);
    }

    // --- 内部接口：房间列表（由 Worker 的 GET /api/rooms 调用）---
    if (request.method === 'GET' && url.pathname.endsWith('/list')) {
      return this.handleList(request);
    }

    // --- 内部接口：在房 presence（由客户端每 15 秒调用，供列表人数与过期清理）---
    if (request.method === 'POST' && url.pathname.endsWith('/presence')) {
      return this.handlePresence(request);
    }

    return json({ error: 'not found' }, 404);
  }

  /**
   * POST /create { game, size?, name?, code?, password?, public? }
   * -> { roomId, code, name, public, broker, topic, secret }；
   * 自定义码被占用返回 400 { error: 'code_taken' }。
   * 密码只算一次 SHA-256 摘要存进登记项，原始密码不保存、不记日志。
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
      return json({
        roomId: created.roomId,
        code: created.code,
        name,
        public: isPublic,
        broker: created.broker,
        topic: created.topic,
        secret: created.secret,
      });
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : 'create room failed' }, 500);
    }
  }

  /**
   * POST /lookup { code?, roomId?, password? }
   * -> { roomId, broker, topic, secret, seats, host, game, size, name, code }。
   * 房间不存在 404 { error: 'room_not_found' }；密码错误 403 { error: 'wrong_password' }。
   * secret 只发给通过校验的加入者，绝不进公开列表。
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
      const password = typeof body.password === 'string' ? body.password : '';
      const hash = await sha256Hex(password);
      if (!hashesEqual(hash, entry.passwordHash)) {
        return json({ error: 'wrong_password' }, 403);
      }
    }
    // 加入者看到的座位：正在房里的人（60 秒内报过到）+ 还没来报到的匹配预留座；
    // 早已离开（presence 超 60 秒）的人不算在内，否则新加入者的引擎会以为房间里
    // 还有两个掉线的人、迟迟开不了局。
    const now = Date.now();
    const seats = entry.seats.filter((s) => {
      const p = entry.presence[s.name];
      if (!p) return true; // 匹配预留座：还没报到，保留
      return now - p.lastSeen < PRESENCE_TIMEOUT_MS;
    });
    return json({
      roomId: entry.roomId,
      broker: entry.broker,
      topic: roomTopic(entry.secret),
      secret: entry.secret,
      seats,
      host: hostOf(seats),
      game: entry.game,
      ...(entry.size !== undefined ? { size: entry.size } : {}),
      name: entry.name,
      code: entry.code,
    });
  }

  /**
   * GET /list?game= -> { rooms: [...] }
   * 只列公开（public=true）且可加入（在房人数 < 2）的房间，按建房时间倒序。
   * 人数是在房 presence（60 秒内报过到）的人数，不是座位快照。
   */
  private async handleList(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const game = url.searchParams.get('game');
    if (game !== null && game !== '' && !GAME_TYPES.includes(game as GameType)) {
      return json({ error: 'invalid game' }, 400);
    }
    const now = Date.now();
    const rooms = Object.values(this.rooms)
      .filter(
        (r) => r.public && presentCount(r, now) < 2 && (game === null || game === '' || r.game === game),
      )
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => ({
        roomId: r.roomId,
        code: r.code,
        name: r.name,
        game: r.game,
        ...(r.size !== undefined ? { size: r.size } : {}),
        players: presentCount(r, now),
        hasPassword: r.hasPassword,
      }));
    return json({ rooms });
  }

  /**
   * POST /presence { roomId, name, action: 'join'|'leave'|'heartbeat', color?, broker? }
   * -> { ok, broker, players }。
   * 客户端在房期间每 15 秒报一次到场（join/heartbeat），离开时报 leave。
   * presence 决定列表人数（60 秒内报过到的名字才算）与过期清理（30 分钟无人报到注销）。
   * 上报 color 时同步登记项的 seats（供后加入者从 join 响应里看到当前座位颜色）。
   */
  private async handlePresence(request: Request): Promise<Response> {
    let body: { roomId?: unknown; name?: unknown; action?: unknown; color?: unknown; broker?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return json({ error: 'invalid JSON' }, 400);
    }
    const roomId = typeof body.roomId === 'string' ? body.roomId : '';
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 20) : '';
    const action = body.action;
    const entry = this.rooms[roomId];
    if (!roomId || !entry || !name) return json({ ok: false });
    const now = Date.now();
    if (action === 'leave') {
      delete entry.presence[name];
      // 干净离开：座位也释放（后加入者不再从 join 响应里看到这个座位）。
      entry.seats = entry.seats.filter((s) => s.name !== name);
    } else if (action === 'join' || action === 'heartbeat') {
      const color = typeof body.color === 'string' ? (body.color as Color) : null;
      entry.presence[name] = {
        color,
        lastSeen: now,
        ...(typeof body.broker === 'string' ? { broker: body.broker } : {}),
      };
      if (color) {
        const seat = entry.seats.find((s) => s.name === name);
        if (seat) seat.color = color;
        else if (entry.seats.length < 2) entry.seats.push({ name, color });
      }
    } else {
      return json({ ok: false });
    }
    entry.updatedAt = now;
    await this.save();
    return json({ ok: true, broker: entry.broker, players: presentCount(entry, now) });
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
   * 超过 ROOM_STALE_MS 没动静（无 presence、无座位变化）的登记项注销；
   * 60 秒内还有人报到就只刷新时间。登记为空时停闹钟，下次建房再起。
   * （MQTT 迁移后不再探针 Room DO：房间的“活着”只由客户端 presence 证明。）
   */
  async alarm(): Promise<void> {
    const now = Date.now();
    let changed = false;
    // Object.values 是快照，循环里删登记项是安全的。
    for (const entry of Object.values(this.rooms)) {
      if (now - entry.updatedAt <= ROOM_STALE_MS) continue;
      if (presentCount(entry, now) > 0) {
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
   * 连接不断开，由客户端收到 matched 后自己关闭匹配连接、再调 join 拿 MQTT 接入信息。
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
   * 建房：分配 roomId + 房间码 + 主题密钥，登记 code -> roomId 映射与列表项。
   * 匹配建房默认 public=false（只给配对的两人，不进公开列表）；
   * 手动建房由调用方传 public（默认 true）。
   * 密码只算一次 SHA-256 摘要存进登记项，原始密码不保存。
   */
  private async createRoom(
    game: GameType,
    size: number | undefined,
    players: Array<{ name: string; color: Color }>,
    opts: { name?: string; code?: string; password?: string; public?: boolean } = {},
  ): Promise<{ roomId: string; code: string; broker: string; topic: string; secret: string }> {
    const roomId = crypto.randomUUID();
    const code = opts.code ?? this.allocCode();
    const name = opts.name ?? normalizeRoomName(undefined, game);
    const isPublic = opts.public ?? false;
    const password = opts.password ?? '';
    const secret = randomSecret();
    const passwordHash = password.length > 0 ? await sha256Hex(password) : '';
    const now = Date.now();
    this.codes[code] = roomId;
    this.rooms[roomId] = {
      roomId,
      code,
      name,
      game,
      size,
      public: isPublic,
      hasPassword: password.length > 0,
      passwordHash,
      secret,
      broker: DEFAULT_BROKER,
      seats: [...players],
      presence: {},
      createdAt: now,
      updatedAt: now,
    };
    await this.save();
    await this.ensureSweepAlarm();
    return { roomId, code, broker: DEFAULT_BROKER, topic: roomTopic(secret), secret };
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
