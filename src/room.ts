// Room Durable Object：一个房间一个实例。
//
// 职责（见 CONTRACT.md）：
// - 保存房间状态（棋种、棋盘 state、历史、聊天近 50 条、两座 + 观战者）。
// - 服务端权威校验着法：只接受轮到该颜色、且 legalMoves 包含的着法，
//   否则回 { t: 'error' }；着法 / 聊天 / 胜负广播给房间内全部连接。
// - 断线 60 秒内凭同一 name 可重连回座；认输或掉线超 60 秒判另一方胜。
// - 双方都发 rematch（或 ready，表示同意重开）即新开一局，换先。
//
// 实现要点：
// - 用 WebSocket 休眠 API（state.acceptWebSocket + webSocketMessage /
//   webSocketClose 回调）；连接归属用 tags 记录（name:<昵称>），
//   DO 被唤醒后可凭 tags 找回连接。颜色不进 tag：rematch 换先后座位
//   颜色会变，颜色每次都按快照里的座位现查（见 ensureConn）。
// - 房间快照每次变更后写 ctx.storage，DO 被回收后仍能恢复；
//   掉线判负用 storage.setAlarm 实现（闹钟在 DO 休眠期间也会触发）。

import type {
  ChatMsg,
  ClientMessage,
  Color,
  GameModule,
  GameState,
  GameStatus,
  GameType,
  Move,
  PlayerInfo,
  RoomPublic,
  ServerMessage,
  Winner,
} from './protocol';
// shared/*.js 是纯 JS（无 .d.ts），tsc 会报 TS7016，
// 故三行 import 前加 @ts-ignore（只压住“找不到声明文件”这一报错，
// 导入的绑定按 any 处理；着法合法性由运行时的 legalMoves 校验兜底）。
// src/shared.d.ts 里的 ambient 声明仅在 shared/ 缺失时生效
//（模块解析失败时才走 ambient 声明；真实 .js 存在时解析会命中
// 该文件，ambient 声明不生效——已在 bundler / node 两种解析下验证）。
// @ts-ignore
import { createGame as createGomokuGame, legalMoves as gomokuLegalMoves, applyMove as gomokuApplyMove, status as gomokuStatus } from '../shared/gomoku.js';
// @ts-ignore
import { createGame as createXiangqiGame, legalMoves as xiangqiLegalMoves, applyMove as xiangqiApplyMove, status as xiangqiStatus } from '../shared/xiangqi.js';
// @ts-ignore
import { createGame as createGoGame, legalMoves as goLegalMoves, applyMove as goApplyMove, status as goStatus } from '../shared/go.js';

/** 断线重连宽限期（毫秒） */
export const RECONNECT_MS = 60_000;
/** 聊天保留条数 */
export const CHAT_LIMIT = 50;
/** 昵称最大长度 */
export const NAME_MAX_LEN = 20;
/** 房间名最大长度 */
export const ROOM_NAME_MAX_LEN = 24;
/** 房间密码最大长度（字符） */
export const PASSWORD_MAX_LEN = 64;
/** 聊天单条最大字符数 */
export const CHAT_MAX_LEN = 200;
/** 服务端心跳间隔（毫秒）：Room DO 每隔这么久给全部连接发一次 { t:'ping' } */
export const HEARTBEAT_MS = 25_000;
/** 心跳失联判定（毫秒）：连接超过这么久没有任何消息（pong / 着法 / 聊天都算），
 * 视为真正失联，服务端主动关闭它（随后走正常断线流程：60 秒内可重连回座）。 */
export const HEARTBEAT_TIMEOUT_MS = 75_000; // 约 3 次 ping 无回应

export const GAME_TYPES: readonly GameType[] = ['gomoku', 'xiangqi', 'go'];
/** 棋种中文名（默认房间名用，如“五子棋房间”） */
export const GAME_NAMES: Record<GameType, string> = {
  gomoku: '五子棋',
  xiangqi: '象棋',
  go: '围棋',
};
export const GO_SIZES: readonly number[] = [9, 13, 19];
export const DEFAULT_GO_SIZE = 19;
export const GOMOKU_SIZES: readonly number[] = [9, 13, 15];
export const DEFAULT_GOMOKU_SIZE = 15;
export const XIANGQI_SIZE = 9;

/** 棋种 -> 座位颜色（第一个为先行方） */
export const FIRST_COLORS: Record<GameType, [Color, Color]> = {
  gomoku: ['black', 'white'],
  xiangqi: ['red', 'black'],
  go: ['black', 'white'],
};

/** 校验 size：围棋只接受 9/13/19，未传则默认 19；非法返回 null。接受数字或数字字符串。 */
export function resolveGoSize(size: unknown): number | null {
  if (size === undefined || size === null || size === '') return DEFAULT_GO_SIZE;
  const n = typeof size === 'string' ? Number(size) : size;
  if (typeof n === 'number' && Number.isInteger(n) && GO_SIZES.includes(n)) return n;
  return null;
}

/** 校验 size：五子棋只接受 9/13/15，未传则默认 15；非法返回 null。 */
export function resolveGomokuSize(size: unknown): number | null {
  if (size === undefined || size === null || size === '') return DEFAULT_GOMOKU_SIZE;
  const n = typeof size === 'string' ? Number(size) : size;
  if (typeof n === 'number' && Number.isInteger(n) && GOMOKU_SIZES.includes(n)) return n;
  return null;
}

/** 校验 size：象棋固定 9 列，只接受 9 或不传；非法返回 null。 */
export function resolveXiangqiSize(size: unknown): number | null {
  if (size === undefined || size === null || size === '') return XIANGQI_SIZE;
  const n = typeof size === 'string' ? Number(size) : size;
  if (typeof n === 'number' && Number.isInteger(n) && n === XIANGQI_SIZE) return n;
  return null;
}

/** 按棋种校验棋盘大小：围棋 9/13/19、五子棋 9/13/15、象棋固定 9；非法返回 null。 */
export function resolveSize(game: GameType, size: unknown): number | null {
  if (game === 'go') return resolveGoSize(size);
  if (game === 'gomoku') return resolveGomokuSize(size);
  return resolveXiangqiSize(size);
}

/** 房间名归一化：去空格、截断，空则用默认名「{棋种}房间」。 */
export function normalizeRoomName(raw: unknown, game: GameType): string {
  const name = typeof raw === 'string' ? raw.trim().slice(0, ROOM_NAME_MAX_LEN) : '';
  return name.length > 0 ? name : `${GAME_NAMES[game]}房间`;
}

/** SHA-256 摘要（hex）：房间密码只存这个，原始密码绝不落盘、不进日志、不回显。 */
export async function sha256Hex(text: string): Promise<string> {
  const data = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(data))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** 比较两个 hex 摘要（不提前返回，避免时序泄露）。 */
export function hashesEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

type ServerGameModule = Pick<GameModule, 'createGame' | 'legalMoves' | 'applyMove' | 'status'>;

const GAME_MODULES: Record<GameType, ServerGameModule> = {
  gomoku: {
    createGame: createGomokuGame,
    legalMoves: gomokuLegalMoves,
    applyMove: gomokuApplyMove,
    status: gomokuStatus,
  },
  xiangqi: {
    createGame: createXiangqiGame,
    legalMoves: xiangqiLegalMoves,
    applyMove: xiangqiApplyMove,
    status: xiangqiStatus,
  },
  go: {
    createGame: createGoGame,
    legalMoves: goLegalMoves,
    applyMove: goApplyMove,
    status: goStatus,
  },
};

function createGameState(game: GameType, size?: number): GameState {
  if (game === 'go') {
    return GAME_MODULES.go.createGame({ size: size ?? DEFAULT_GO_SIZE, komi: 7.5 });
  }
  if (game === 'gomoku') {
    return GAME_MODULES.gomoku.createGame({ size });
  }
  return GAME_MODULES[game].createGame({});
}

/** 座位 */
interface Seat {
  name: string;
  color: Color;
  connected: boolean;
  /** 断线时间戳（毫秒），在线时为 null */
  disconnectedAt: number | null;
}

/** 观战者 */
interface Spectator {
  name: string;
  connected: boolean;
}

/** 持久化的房间快照（存 ctx.storage，键 'room'） */
interface RoomSnapshot {
  id: string;
  code: string;
  /** 房间名（列表与房间头显示用） */
  name: string;
  /** 是否公开：false 为私密房，不进 GET /api/rooms 列表 */
  isPublic: boolean;
  /** 入房密码的 SHA-256 摘要（hex）；没设密码时为空串。原始密码永不保存。 */
  passwordHash: string;
  game: GameType;
  size?: number;
  gameState: GameState;
  history: Move[];
  chat: ChatMsg[];
  seats: Seat[];
  spectators: Spectator[];
  status: GameStatus;
  /** 已同意重开的颜色（rematch / ready 都算一票） */
  rematchVotes: Color[];
}

/** 一条连接的身份 */
interface ConnInfo {
  name: string;
  color: Color | null; // null = 观战
}

export interface RoomEnv {
  /** Room 用它向 Lobby 同步座位数、注销空房间（见 notifyLobby / unregisterFromLobby）。 */
  LOBBY: DurableObjectNamespace;
}

/** 着法是否为合法形状（深层校验交给 legalMoves） */
function isMove(value: unknown): value is Move {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 与键顺序无关的深比较（着法比对用） */
function movesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => movesEqual(v, b[i]));
  }
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const ka = Object.keys(ra);
  const kb = Object.keys(rb);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => movesEqual(ra[k], rb[k]));
}

/**
 * 把 state 转成可 JSON 序列化的形式再发给客户端。
 * 围棋 board 可能是 Uint8Array，直接 JSON.stringify 会变成 {"0":0,...}，
 * 这里递归转成普通数组；其余值原样返回。
 */
function toJSONable(value: unknown): unknown {
  if (value instanceof Uint8Array) return Array.from(value);
  if (Array.isArray(value)) return value.map(toJSONable);
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = toJSONable(v);
    }
    return out;
  }
  return value;
}

/** 昵称归一化：去空格、截断、空则随机生成「棋友XXXX」 */
export function normalizeName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim().slice(0, NAME_MAX_LEN) : '';
  if (name.length > 0) return name;
  return `棋友${String(Math.floor(1000 + Math.random() * 9000))}`;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export class Room {
  private readonly ctx: DurableObjectState;
  private readonly env: RoomEnv;
  private snap: RoomSnapshot | null = null;
  /** 内存中的连接表；DO 被唤醒后凭 tags 重新找回。 */
  private readonly conns = new Map<WebSocket, ConnInfo>();
  /**
   * 心跳：每条连接最后一次有消息的时间（pong / 着法 / 聊天都算）。
   * 内存态，DO 被唤醒后为空——闹钟里对没有记录的连接先按“刚见到”宽限，
   * 只有确实记录到、且超时未活动的连接才会被关闭，不会误杀刚唤醒的连接。
   */
  private readonly lastSeen = new Map<WebSocket, number>();

  constructor(ctx: DurableObjectState, env: RoomEnv) {
    this.ctx = ctx;
    this.env = env;
    // 先恢复快照，再处理任何请求/消息。
    this.ctx.blockConcurrencyWhile(async () => {
      const saved = await this.ctx.storage.get<RoomSnapshot>('room');
      if (saved) {
        this.snap = saved;
        // 唤醒后对账：快照里标在线、但连接已不在的座位，视为刚断线。
        try {
          for (const seat of this.snap.seats) {
            if (seat.connected && this.ctx.getWebSockets(`name:${seat.name}`).length === 0) {
              seat.connected = false;
              seat.disconnectedAt = Date.now();
            }
          }
          this.snap.spectators = this.snap.spectators.filter(
            (sp) => this.ctx.getWebSockets(`name:${sp.name}`).length > 0,
          );
          await this.save();
          await this.scheduleAlarm();
        } catch {
          // 对账失败不阻塞建房，靠 webSocketClose / 闹钟兜底。
        }
      }
    });
  }

  // ------------------------------------------------------------------
  // 对外 HTTP：WS 升级 + 内部建房接口
  // ------------------------------------------------------------------

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // --- WebSocket 升级 ---
    if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      return this.handleUpgrade(request, url);
    }

    // --- 内部接口：建房（由 Lobby 调用）---
    if (request.method === 'POST' && url.pathname.endsWith('/init')) {
      return this.handleInit(request);
    }

    // --- 内部接口：校验入房密码（由 Lobby 的 join 流程调用）---
    // 没设密码的房间永远返回 ok；设了密码的，摘要比对通过才 ok。
    if (request.method === 'POST' && url.pathname.endsWith('/verify')) {
      return this.handleVerify(request);
    }

    // --- 内部接口：房间存活探针（由 Lobby 的过期清理调用）---
    if (request.method === 'GET' && url.pathname.endsWith('/status')) {
      return this.handleStatus();
    }

    return json({ error: 'not found' }, 404);
  }

  /** POST /verify { password? } -> { ok: true } 或 403 { error: 'wrong_password' } */
  private async handleVerify(request: Request): Promise<Response> {
    const snap = this.snap;
    if (!snap) return json({ error: 'room not found' }, 404);
    if (!snap.passwordHash) return json({ ok: true });
    let body: { password?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return json({ error: 'wrong_password' }, 403);
    }
    const password = typeof body.password === 'string' ? body.password : '';
    const hash = await sha256Hex(password);
    if (hashesEqual(hash, snap.passwordHash)) return json({ ok: true });
    return json({ error: 'wrong_password' }, 403);
  }

  /** GET /status -> { players, connected, game, size }；房间未初始化返回 404 */
  private async handleStatus(): Promise<Response> {
    const snap = this.snap;
    if (!snap) return json({ error: 'room not found' }, 404);
    return json({
      players: snap.seats.length,
      connected: snap.seats.filter((s) => s.connected).length,
      game: snap.game,
      size: snap.size ?? null,
    });
  }

  /**
   * POST /init { roomId, code, game, size?, name?, public?, password?, players?: [{name, color}] }
   * 密码只在内存里算一次 SHA-256 摘要后存进快照，原始密码不保存、不记日志。
   */
  private async handleInit(request: Request): Promise<Response> {
    let body: {
      roomId?: unknown;
      code?: unknown;
      game?: unknown;
      size?: unknown;
      name?: unknown;
      public?: unknown;
      password?: unknown;
      players?: unknown;
    };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return json({ error: 'invalid JSON' }, 400);
    }
    const { roomId, code, game, size } = body;
    if (typeof roomId !== 'string' || roomId.length === 0) {
      return json({ error: 'roomId required' }, 400);
    }
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      return json({ error: 'code must be 6 digits' }, 400);
    }
    if (typeof game !== 'string' || !GAME_TYPES.includes(game as GameType)) {
      return json({ error: 'invalid game' }, 400);
    }
    const gameType = game as GameType;
    const resolvedSize = resolveSize(gameType, size);
    if (resolvedSize === null) return json({ error: 'invalid size' }, 400);
    const name = normalizeRoomName(body.name, gameType);
    const isPublic = typeof body.public === 'boolean' ? body.public : true;
    let passwordHash = '';
    if (typeof body.password === 'string' && body.password.length > 0) {
      if (body.password.length > PASSWORD_MAX_LEN) {
        return json({ error: 'password too long' }, 400);
      }
      passwordHash = await sha256Hex(body.password);
    }

    // 已建房且已有对局/玩家时拒绝重复初始化；
    // 刚建好、还是空房时允许重设（供 worker/Lobby 换码重试）。
    if (this.snap) {
      const fresh =
        this.snap.history.length === 0 &&
        this.snap.seats.every((s) => s.name === '') &&
        this.snap.chat.length === 0;
      if (!fresh) return json({ error: 'room already initialized' }, 409);
    }

    // 预留座位（匹配建房时把双方名字带过来）
    const seats: Seat[] = [];
    if (Array.isArray(body.players)) {
      for (const p of body.players as Array<{ name?: unknown; color?: unknown }>) {
        const color = p.color as Color;
        if (
          typeof p.name === 'string' &&
          FIRST_COLORS[gameType].includes(color) &&
          !seats.some((s) => s.color === color)
        ) {
          seats.push({ name: p.name, color, connected: false, disconnectedAt: null });
        }
      }
    }

    const gameState = createGameState(gameType, resolvedSize);
    this.snap = {
      id: roomId,
      code,
      name,
      isPublic,
      passwordHash,
      game: gameType,
      size: resolvedSize,
      gameState,
      history: [],
      chat: [],
      seats,
      spectators: [],
      status: GAME_MODULES[gameType].status(gameState),
      rematchVotes: [],
    };
    await this.save();
    return json({ ok: true, roomId, code });
  }

  /** WS 升级：分座（或重连回座、或观战），随后发 joined + 全量 state。 */
  private async handleUpgrade(request: Request, url: URL): Promise<Response> {
    const snap = this.snap;
    if (!snap) return json({ error: 'room not found' }, 404);

    const name = normalizeName(url.searchParams.get('name'));
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    // 分座：同名座位优先（60 秒内重连回座；匹配预留的座位也是同名认领）；
    // 其次补空座；都没了就观战。
    let color: Color | null = null;
    let spectating = false;
    let seatAdded = false;
    const ownSeat = snap.seats.find((s) => s.name === name);
    if (ownSeat) {
      color = ownSeat.color;
      ownSeat.connected = true;
      ownSeat.disconnectedAt = null;
    } else {
      const used = new Set(snap.seats.map((s) => s.color));
      const free = FIRST_COLORS[snap.game].find((c) => !used.has(c));
      if (free !== undefined) {
        snap.seats.push({ name, color: free, connected: true, disconnectedAt: null });
        color = free;
        seatAdded = true;
      } else {
        spectating = true;
        if (!snap.spectators.some((s) => s.name === name)) {
          snap.spectators.push({ name, connected: true });
        }
      }
    }

    // 只打 name tag：颜色不进 tag（rematch 换先后会变，见 ensureConn）。
    this.ctx.acceptWebSocket(server, [`name:${name}`]);
    this.conns.set(server, { name, color });
    this.lastSeen.set(server, Date.now());
    // 同名新连接顶掉旧连接（例如玩家开了第二个标签页，或 DO 唤醒后残留的旧连接）。
    // 先把旧连接从连接表里摘掉再关闭，这样随后的 webSocketClose 会被忽略，
    // 不会把刚回座的玩家又标成掉线。
    for (const old of this.ctx.getWebSockets(`name:${name}`)) {
      if (old !== server) {
        this.conns.delete(old);
        try {
          old.close(1000, 'replaced');
        } catch {
          // ignore
        }
      }
    }

    await this.save();
    await this.scheduleAlarm();
    // 新占了座位才同步 Lobby（重连回座不改变人数，不用同步）。
    if (seatAdded) this.notifyLobby();

    try {
      server.send(JSON.stringify({ t: 'joined', color, spectating } satisfies ServerMessage));
      server.send(JSON.stringify(this.stateMessage()));
    } catch {
      // 发送失败则由 close 回调清理。
    }
    this.broadcast({ t: 'players', players: this.publicPlayers() });

    return new Response(null, { status: 101, webSocket: client });
  }

  // ------------------------------------------------------------------
  // WebSocket 回调（休眠 API）
  // ------------------------------------------------------------------

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    const conn = this.ensureConn(ws);
    if (!conn || !this.snap) return;

    // 收到任何消息都证明该连接还活着：更新心跳时间戳，断线标记自愈。
    this.lastSeen.set(ws, Date.now());
    const seat = this.snap.seats.find((s) => s.name === conn.name);
    if (seat && !seat.connected) {
      seat.connected = true;
      seat.disconnectedAt = null;
      await this.save();
      this.broadcast({ t: 'players', players: this.publicPlayers() });
    }

    let msg: ClientMessage;
    try {
      msg = JSON.parse(message) as ClientMessage;
    } catch {
      this.sendError(ws, '消息格式错误');
      return;
    }
    if (!msg || typeof msg.t !== 'string') {
      this.sendError(ws, '消息格式错误');
      return;
    }

    switch (msg.t) {
      case 'join':
        // 连接建立时已按 URL 的 name 分座；join 只是补发一次全量状态。
        this.send(ws, this.stateMessage());
        break;
      case 'move':
        await this.handleMove(ws, conn, (msg as { move?: unknown }).move);
        break;
      case 'chat':
        await this.handleChat(ws, conn, (msg as { text?: unknown }).text);
        break;
      case 'resign':
        await this.handleResign(ws, conn);
        break;
      case 'rematch':
      case 'ready':
        await this.handleRematchVote(ws, conn);
        break;
      case 'leave':
        // 干净离开（区别于断连）：释放座位、通知对方、本局作废，不走 60 秒断线宽限。
        await this.handleLeave(ws, conn);
        break;
      case 'ping':
        // 客户端发起的心跳：回 pong（客户端据此判断连接还活着）。
        this.send(ws, { t: 'pong' });
        break;
      case 'pong':
        // 回服务端 ping：上面已更新 lastSeen，这里不用再做什么。
        break;
      default:
        this.sendError(ws, '未知消息类型');
        break;
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.lastSeen.delete(ws);
    await this.handleSocketGone(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.lastSeen.delete(ws);
    await this.handleSocketGone(ws);
  }

  /** 连接断开：座位标掉线并启动 60 秒判负计时；观战者直接移除。 */
  private async handleSocketGone(ws: WebSocket): Promise<void> {
    const conn = this.conns.get(ws);
    this.conns.delete(ws);
    const snap = this.snap;
    if (!conn || !snap) return;

    if (conn.color !== null) {
      // 只按名字找座位：颜色可能在 rematch 换先后变了，名字才是稳定身份。
      const seat = snap.seats.find((s) => s.name === conn.name);
      if (seat && seat.connected) {
        seat.connected = false;
        seat.disconnectedAt = Date.now();
        await this.save();
        this.broadcast({ t: 'players', players: this.publicPlayers() });
        await this.scheduleAlarm();
      }
    } else {
      const before = snap.spectators.length;
      snap.spectators = snap.spectators.filter((s) => s.name !== conn.name);
      if (snap.spectators.length !== before) {
        await this.save();
        this.broadcast({ t: 'players', players: this.publicPlayers() });
      }
    }
  }

  /**
   * 干净离开（客户端主动发 { t:'leave' }，区别于意外断连）：
   * - 座位立即释放（不走 60 秒断线宽限），对方收到 { t:'player_left', name }；
   * - 进行中的对局作废（不判胜负，winner 为 null），房间可被新玩家加入开新局；
   * - 座位清零后房间从 Lobby 列表注销。
   * 座位先删、后关连接：随后的 webSocketClose 里已找不到座位，
   * 不会再把它标成掉线。
   */
  private async handleLeave(ws: WebSocket, conn: ConnInfo): Promise<void> {
    const snap = this.snap;
    if (!snap) return;
    if (conn.color !== null) {
      const idx = snap.seats.findIndex((s) => s.name === conn.name);
      if (idx === -1) {
        try {
          ws.close(1000, 'leave');
        } catch {
          // ignore
        }
        return;
      }
      snap.seats.splice(idx, 1);
      snap.rematchVotes = snap.rematchVotes.filter((c) => c !== conn.color);
      const wasPlaying = snap.status.phase === 'playing';
      if (wasPlaying) {
        snap.status = { phase: 'finished', winner: null, reason: `${conn.name} 离开了房间，对局作废` };
      }
      await this.save();
      this.broadcast({ t: 'player_left', name: conn.name });
      this.broadcast({ t: 'system', text: `${conn.name} 离开了房间` });
      if (wasPlaying) {
        this.broadcast({ t: 'gameover', winner: null, reason: snap.status.reason });
      }
      this.broadcastState();
      this.broadcast({ t: 'players', players: this.publicPlayers() });
      this.notifyLobby();
      if (snap.seats.length === 0) this.unregisterFromLobby();
      await this.scheduleAlarm();
    } else {
      const before = snap.spectators.length;
      snap.spectators = snap.spectators.filter((s) => s.name !== conn.name);
      if (snap.spectators.length !== before) {
        await this.save();
        this.broadcast({ t: 'players', players: this.publicPlayers() });
      }
    }
    try {
      ws.close(1000, 'leave');
    } catch {
      // ignore
    }
  }

  /**
   * 统一闹钟（心跳 + 掉线判负，二者共用一个闹钟）：
   * 1. 心跳：给全部连接发 { t:'ping' }；超过 HEARTBEAT_TIMEOUT_MS 没有任何消息
   *    （pong / 着法 / 聊天都算）的连接视为真正失联，主动关闭它
   *    （随后走正常断线流程：60 秒内可重连回座）。
   *    DO 被唤醒后 lastSeen 为空的连接先按“刚见到”宽限，不会误杀。
   * 2. 掉线判负：掉线超 60 秒且对方在线，判对方胜（原有逻辑不变）。
   * 3. 按需排下一个闹钟（见 scheduleAlarm）。
   */
  async alarm(): Promise<void> {
    const snap = this.snap;
    if (!snap) {
      await this.scheduleAlarm();
      return;
    }
    const now = Date.now();
    // --- 心跳 ---
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) {
      const last = this.lastSeen.get(ws);
      if (last === undefined) {
        this.lastSeen.set(ws, now);
        continue;
      }
      if (now - last > HEARTBEAT_TIMEOUT_MS) {
        this.lastSeen.delete(ws);
        try {
          ws.close(1001, 'heartbeat timeout');
        } catch {
          // 关闭失败由 close 回调兜底。
        }
      }
    }
    if (sockets.length > 0) {
      this.broadcast({ t: 'ping' });
    }
    // --- 掉线判负（仅进行中的对局）---
    if (snap.status.phase === 'playing') {
      for (const seat of snap.seats) {
        if (seat.connected || seat.disconnectedAt === null) continue;
        if (now - seat.disconnectedAt < RECONNECT_MS) continue;
        const opponent = snap.seats.find((s) => s.color !== seat.color);
        if (!opponent || !opponent.connected) continue; // 双方都掉线不判
        snap.status = { phase: 'finished', winner: opponent.color, reason: '对方掉线超时' };
        await this.save();
        this.broadcast({ t: 'system', text: `${seat.name} 掉线超时` });
        this.broadcast({ t: 'gameover', winner: opponent.color, reason: snap.status.reason });
        this.broadcastState();
        break;
      }
    }
    await this.scheduleAlarm();
  }

  // ------------------------------------------------------------------
  // 消息处理
  // ------------------------------------------------------------------

  private async handleMove(ws: WebSocket, conn: ConnInfo, move: unknown): Promise<void> {
    const snap = this.snap;
    if (!snap) return;
    if (conn.color === null) {
      this.sendError(ws, '观战者不能走棋');
      return;
    }
    if (snap.status.phase !== 'playing') {
      this.sendError(ws, '对局已结束');
      return;
    }
    if (!isMove(move)) {
      this.sendError(ws, '着法格式错误');
      return;
    }
    const mod = GAME_MODULES[snap.game];
    const turn = typeof snap.gameState.turn === 'string' ? snap.gameState.turn : null;
    if (turn !== null && turn !== conn.color) {
      this.sendError(ws, '还没轮到你');
      return;
    }
    const legal = mod.legalMoves(snap.gameState);
    if (!legal.some((m) => movesEqual(m, move))) {
      this.sendError(ws, '非法着法');
      return;
    }
    const { state, events } = mod.applyMove(snap.gameState, move);
    snap.gameState = state;
    snap.history.push(move);
    snap.status = mod.status(state);
    await this.save();
    this.broadcast({
      t: 'move',
      move,
      by: conn.color,
      state: toJSONable(state) as GameState,
      events,
    });
    if (snap.status.phase === 'finished') {
      this.broadcast({ t: 'gameover', winner: snap.status.winner, reason: snap.status.reason });
    }
  }

  private async handleChat(ws: WebSocket, conn: ConnInfo, text: unknown): Promise<void> {
    const snap = this.snap;
    if (!snap) return;
    if (typeof text !== 'string') {
      this.sendError(ws, '消息格式错误');
      return;
    }
    const clean = text.trim().slice(0, CHAT_MAX_LEN);
    if (clean.length === 0) return; // 空消息直接忽略
    const msg: ChatMsg = { name: conn.name, text: clean, ts: Date.now() };
    snap.chat.push(msg);
    if (snap.chat.length > CHAT_LIMIT) snap.chat.splice(0, snap.chat.length - CHAT_LIMIT);
    await this.save();
    this.broadcast({ t: 'chat', name: msg.name, text: msg.text, ts: msg.ts });
  }

  private async handleResign(ws: WebSocket, conn: ConnInfo): Promise<void> {
    const snap = this.snap;
    if (!snap) return;
    if (conn.color === null) {
      this.sendError(ws, '观战者不能认输');
      return;
    }
    if (snap.status.phase !== 'playing') {
      this.sendError(ws, '对局已结束');
      return;
    }
    const opponent = snap.seats.find((s) => s.color !== conn.color);
    const winner: Winner = opponent ? opponent.color : null;
    snap.status = { phase: 'finished', winner, reason: `${conn.name} 认输` };
    await this.save();
    this.broadcast({ t: 'system', text: `${conn.name} 认输` });
    this.broadcast({ t: 'gameover', winner, reason: snap.status.reason });
    this.broadcastState();
    await this.scheduleAlarm();
  }

  /**
   * rematch / ready 都算「同意重开」的一票：
   * 既支持双方都发 rematch，也支持一方发 rematch、另一方发 ready 同意。
   * 双方都投票后新开一局，换先（两座互换颜色）。
   */
  private async handleRematchVote(ws: WebSocket, conn: ConnInfo): Promise<void> {
    const snap = this.snap;
    if (!snap) return;
    if (conn.color === null) {
      this.sendError(ws, '观战者不能发起重开');
      return;
    }
    if (snap.status.phase !== 'finished') {
      this.sendError(ws, '对局尚未结束');
      return;
    }
    if (snap.seats.length < 2) {
      this.sendError(ws, '需要双方都在房间内');
      return;
    }
    if (!snap.rematchVotes.includes(conn.color)) {
      snap.rematchVotes.push(conn.color);
    }
    const other = snap.seats.find((s) => s.color !== conn.color);
    if (other && snap.rematchVotes.includes(other.color)) {
      // 双方都同意：换先重开
      const [first, second] = snap.seats;
      if (first && second) {
        const tmp = first.color;
        first.color = second.color;
        second.color = tmp;
      }
      snap.gameState = createGameState(snap.game, snap.size);
      snap.history = [];
      snap.status = GAME_MODULES[snap.game].status(snap.gameState);
      snap.rematchVotes = [];
      await this.save();
      this.broadcast({ t: 'system', text: '双方同意重开，新的一局开始，换先' });
      this.broadcastState();
      this.broadcast({ t: 'players', players: this.publicPlayers() });
    } else {
      await this.save();
      this.broadcast({ t: 'system', text: `${conn.name} 想再来一局，等对方同意` });
    }
  }

  // ------------------------------------------------------------------
  // 内部工具
  // ------------------------------------------------------------------

  private async save(): Promise<void> {
    if (this.snap) {
      await this.ctx.storage.put('room', this.snap);
    }
  }

  /** 向 Lobby 同步座位数（fire-and-forget：列表人数变化时调用，不阻塞客户端响应）。 */
  private notifyLobby(): void {
    const snap = this.snap;
    if (!snap) return;
    try {
      const stub = this.env.LOBBY.get(this.env.LOBBY.idFromName('global'));
      this.ctx.waitUntil(
        stub
          .fetch(
            new Request('http://do/sync', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ roomId: snap.id, players: snap.seats.length }),
            }),
          )
          .catch(() => undefined),
      );
    } catch {
      // Lobby 同步失败不影响对局本身，靠 Lobby 的过期清理兜底。
    }
  }

  /** 座位清零时从 Lobby 列表注销房间（fire-and-forget）。 */
  private unregisterFromLobby(): void {
    const snap = this.snap;
    if (!snap) return;
    try {
      const stub = this.env.LOBBY.get(this.env.LOBBY.idFromName('global'));
      this.ctx.waitUntil(
        stub
          .fetch(
            new Request('http://do/unregister', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ roomId: snap.id }),
            }),
          )
          .catch(() => undefined),
      );
    } catch {
      // 注销失败由 Lobby 的过期清理兜底。
    }
  }

  /**
   * 排下一个闹钟：只要还有在线连接（需要心跳保活），或进行中的对局里有
   * 待判负的掉线座位，就排闹钟；否则清掉闹钟，空房不空转。
   * 下次响铃取心跳间隔与最近判负截止时间二者中较早的，
   * 这样 60 秒判负仍能准时执行，不会被 25 秒心跳节拍拖后。
   */
  private async scheduleAlarm(): Promise<void> {
    const snap = this.snap;
    if (!snap) {
      await this.ctx.storage.deleteAlarm().catch(() => undefined);
      return;
    }
    const hasLiveSocket = this.ctx.getWebSockets().length > 0;
    let nextTick = Date.now() + HEARTBEAT_MS;
    let pendingJudgment = false;
    if (snap.status.phase === 'playing') {
      for (const seat of snap.seats) {
        if (seat.connected || seat.disconnectedAt === null) continue;
        const opponent = snap.seats.find((s) => s.color !== seat.color);
        if (!opponent || !opponent.connected) continue;
        pendingJudgment = true;
        const deadline = seat.disconnectedAt + RECONNECT_MS;
        if (deadline < nextTick) nextTick = Math.max(deadline, Date.now() + 1000);
      }
    }
    if (!hasLiveSocket && !pendingJudgment) {
      await this.ctx.storage.deleteAlarm().catch(() => undefined);
      return;
    }
    await this.ctx.storage.setAlarm(nextTick).catch(() => undefined);
  }

  private publicPlayers(): PlayerInfo[] {
    const snap = this.snap;
    if (!snap) return [];
    const list: PlayerInfo[] = snap.seats
      .filter((s) => s.name !== '')
      .map((s) => ({ name: s.name, color: s.color, connected: s.connected }));
    for (const sp of snap.spectators) {
      if (sp.connected) list.push({ name: sp.name, color: null, connected: true });
    }
    return list;
  }

  private stateMessage(): ServerMessage {
    const snap = this.snap;
    if (!snap) throw new Error('room not initialized');
    const room: RoomPublic = {
      id: snap.id,
      code: snap.code,
      name: snap.name,
      game: snap.game,
      players: this.publicPlayers(),
      state: toJSONable(snap.gameState) as GameState,
      history: snap.history,
      chat: snap.chat,
      status: snap.status,
    };
    if (snap.size !== undefined) room.size = snap.size;
    return { t: 'state', room };
  }

  private broadcastState(): void {
    this.broadcast(this.stateMessage());
  }

  private broadcast(msg: ServerMessage): void {
    const data = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(data);
      } catch {
        // 坏连接由 close 回调清理。
      }
    }
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // ignore
    }
  }

  private sendError(ws: WebSocket, msg: string): void {
    this.send(ws, { t: 'error', msg });
  }

  /**
   * 取连接的身份。DO 被唤醒后内存表是空的，此时凭 tags 找回：
   * 对快照里的每个名字查 getWebSockets(`name:<名字>`) 是否包含本连接。
   *
   * 颜色每次都按快照现查：rematch 换先后两座互换颜色，建连时缓存的
   * 颜色会过期——若用缓存颜色，换先后该执子的一方会被判「还没轮到你」，
   * 且掉线处理按名字+颜色找座位会找不到座位，60 秒判负也失效。
   */
  private ensureConn(ws: WebSocket): ConnInfo | undefined {
    const snap = this.snap;
    if (!snap) return undefined;
    const known = this.conns.get(ws);
    if (known) {
      const seat = snap.seats.find((s) => s.name === known.name);
      known.color = seat ? seat.color : null;
      return known;
    }
    const names = new Set<string>();
    for (const s of snap.seats) names.add(s.name);
    for (const s of snap.spectators) names.add(s.name);
    for (const name of names) {
      if (name === '') continue;
      const sockets = this.ctx.getWebSockets(`name:${name}`);
      if (sockets.includes(ws)) {
        const seat = snap.seats.find((s) => s.name === name);
        const info: ConnInfo = { name, color: seat ? seat.color : null };
        this.conns.set(ws, info);
        return info;
      }
    }
    return undefined;
  }
}
