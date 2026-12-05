// WS 消息协议的类型定义（仅类型，与 CONTRACT.md 一致）。
// 运行时不产生任何代码；服务端与客户端共用同一份形状约定。

/** 棋种 */
export type GameType = 'gomoku' | 'xiangqi' | 'go';

/** 棋子颜色：五子棋/围棋用 black/white，象棋用 red/black */
export type Color = 'black' | 'white' | 'red';

/** 胜负方：draw 为和棋，null 为未分胜负 */
export type Winner = Color | 'draw' | null;

/** 着法：五子棋/围棋 { x, y }，象棋 { from, to }，围棋停一手 { pass: true } */
export type Move =
  | { x: number; y: number }
  | { from: [number, number]; to: [number, number] }
  | { pass: true };

/** 对局状态（由 shared/* 的 status() 返回） */
export interface GameStatus {
  phase: 'playing' | 'finished';
  winner: Winner;
  reason: string;
}

/** applyMove 返回的事件（各棋自定字段，但必须有 winner） */
export interface GameEvents {
  winner?: Winner;
  reason?: string;
  captured?: unknown;
  [key: string]: unknown;
}

/**
 * shared/* 棋类逻辑模块的 state。
 * 围棋 board 可能是 Uint8Array，广播前由服务端转成普通数组；
 * turn 为当前轮到的颜色（五子棋/围棋 'black'|'white'，象棋 'red'|'black'）。
 */
export type GameState = {
  turn?: string;
  [key: string]: unknown;
};

/** shared/*.js 模块的统一形状（见 CONTRACT.md「棋类逻辑 API」） */
export interface GameModule {
  createGame(options: Record<string, unknown>): GameState;
  legalMoves(state: GameState): Move[];
  applyMove(state: GameState, move: Move): { state: GameState; events: GameEvents };
  status(state: GameState): GameStatus;
  aiMove(state: GameState, level: 1 | 2 | 3): Move | null;
  moveToString(move: Move): string;
  parseMove(str: string): Move | null;
}

/** 房间内一名玩家（座位为空时不出现在列表中；观战者 color 为 null） */
export interface PlayerInfo {
  name: string;
  color: Color | null;
  connected: boolean;
}

/** 聊天记录（服务端只保留近 50 条） */
export interface ChatMsg {
  name: string;
  text: string;
  ts: number;
}

/** 房间全量快照（state 消息的 room 字段） */
export interface RoomPublic {
  id: string;
  code: string;
  /** 房主起的房间名（建房时可自定义，见 CreateRoomRequest） */
  name?: string;
  game: GameType;
  size?: number;
  players: PlayerInfo[];
  /** 房主名字：第一个入座的玩家；房主离开后另一入座玩家接任 */
  host?: string;
  /** 待定的重开提议（重进房间的一方据此知道有提议在等确认） */
  rematch?: { by: string; kind: RematchKind };
  /** shared 棋类逻辑的 state（已转成可 JSON 序列化形式） */
  state: GameState;
  history: Move[];
  chat: ChatMsg[];
  status: GameStatus;
}

/** 重开提议的种类：对局中重开 / 终局后再来一把 */
export type RematchKind = 'midgame' | 'postgame';

/** 房间列表项（GET /api/rooms 返回；只含公开且可加入的房间） */
export interface RoomListItem {
  roomId: string;
  code: string;
  name: string;
  game: GameType;
  size?: number;
  /** 已占座位数（0..2）；列表只含 < 2 的房间 */
  players: number;
  /** 是否设置了入房密码 */
  hasPassword: boolean;
}

// ---------------------------------------------------------------------------
// REST 接口（见 .contract-backend.md）
// ---------------------------------------------------------------------------

/** POST /api/rooms 请求 */
export interface CreateRoomRequest {
  game: GameType;
  /** 棋盘大小（客户端传已解析的数字）：围棋 9/13/19，五子棋 9/13/15，象棋固定 9；不传用各棋默认值 */
  size?: number;
  /** 房间名（可自定义，默认“{棋种}房间”）；超长会被截断 */
  name?: string;
  /** 6 位数字房间码（可自定义；已被占用时返回 400 { error: 'code_taken' }）；不传由服务端随机生成 */
  code?: string;
  /** 入房密码（可选；服务端只存 SHA-256 摘要，绝不回显、不进日志） */
  password?: string;
  /** 是否公开列入房间列表（默认 true；false 为私密房，不出现在列表里） */
  public?: boolean;
}

/** POST /api/rooms 返回 */
export interface CreateRoomResponse {
  roomId: string;
  code: string;
  name: string;
  public: boolean;
}

/** POST /api/rooms/join 请求（code 与 roomId 二选一） */
export interface JoinRoomRequest {
  code?: string;
  roomId?: string;
  /** 密码房必填；密码错误返回 403 { error: 'wrong_password' } */
  password?: string;
}

/** POST /api/rooms/join 返回 */
export interface JoinRoomResponse {
  roomId: string;
}

/** GET /api/rooms 返回 */
export interface RoomListResponse {
  rooms: RoomListItem[];
}

// ---------------------------------------------------------------------------
// 客户端 -> 服务端
// ---------------------------------------------------------------------------

export type ClientMessage =
  | { t: 'join'; name: string }
  | { t: 'move'; move: Move; seq?: number }
  | { t: 'chat'; text: string }
  | { t: 'resign' }
  /** 旧重开投票流程（已废弃）：服务端收到直接忽略，不做任何处理 */
  | { t: 'rematch' }
  /** 旧重开投票流程（已废弃）：服务端收到直接忽略，不做任何处理 */
  | { t: 'ready' }
  /** 重开提议：对局中仅房主可提；对局结束后任一方可提 */
  | { t: 'rematch_propose' }
  /** 同意对方的重开提议（提议者本人不能接受自己的提议） */
  | { t: 'rematch_accept' }
  /** 拒绝对方的重开提议 */
  | { t: 'rematch_decline' }
  | { t: 'leave' }
  /** 心跳：客户端发给服务端，服务端回 { t: 'pong' } */
  | { t: 'ping' }
  /** 心跳：客户端回服务端的 ping；任何消息都算作“还活着”，pong 只是最轻量的那种 */
  | { t: 'pong' };

// ---------------------------------------------------------------------------
// 服务端 -> 客户端
// ---------------------------------------------------------------------------

export type ServerMessage =
  | { t: 'state'; room: RoomPublic }
  | { t: 'joined'; color: Color | null; spectating: boolean }
  /** 着法广播（增量）：state 为着法后的全量棋盘，客户端据此同步本地棋盘；
   *  seq 有则原样回显发步者随 move 发来的序号，供客户端匹配乐观落子 */
  | { t: 'move'; move: Move; by: Color; state: GameState; events: GameEvents; seq?: number }
  /** 落子确认：只发给发步者。ok:false 时 msg 说明原因（非法着法 / 未轮到等）；
   *  带 seq 的拒绝只发 move_ack（不另发 error，避免新客户端重复提示） */
  | { t: 'move_ack'; seq: number; ok: boolean; msg?: string }
  | { t: 'chat'; name: string; text: string; ts: number }
  | { t: 'system'; text: string }
  | { t: 'gameover'; winner: Winner; reason: string }
  /** 座位/观战者变化时才发；host 为当前房主名字 */
  | { t: 'players'; players: PlayerInfo[]; host?: string }
  | { t: 'error'; msg: string }
  | { t: 'matched'; roomId: string; code: string }
  | { t: 'waiting'; position: number }
  /** 对方主动离开房间（干净离开，不是断连）：座位已释放，本局作废，可等新玩家加入开新局 */
  | { t: 'player_left'; name: string }
  /** 有人提议重开：by 为提议者名字，kind 为 'midgame'（对局中）或 'postgame'（终局后） */
  | { t: 'rematch_proposed'; by: string; kind: RematchKind }
  /** 对方同意重开：随后服务端广播全新全量 state 开新局 */
  | { t: 'rematch_accepted' }
  /** 对方拒绝重开：by 为拒绝者名字；棋局状态不变，可继续下棋或稍后再提 */
  | { t: 'rematch_declined'; by: string }
  /** 重开提议 60 秒无人回应，自动作废 */
  | { t: 'rematch_expired' }
  /** 心跳：服务端每 ~15 秒发给全部连接，客户端应回 { t: 'pong' } */
  | { t: 'ping' }
  /** 心跳：服务端回客户端的 ping */
  | { t: 'pong' };
