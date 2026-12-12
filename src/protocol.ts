// MQTT 消息协议的类型定义（仅类型，与 CONTRACT.md 一致）。
// 运行时不产生任何代码；房主引擎（public/room-host.js）与前端共用同一份形状约定。

/** 棋种 */
export type GameType = 'gomoku' | 'xiangqi' | 'go' | 'tictactoe' | 'chess' | 'checkers' | 'ludo';

/** 棋子颜色：五子棋/围棋/井字棋/跳棋 black/white，象棋 red/black，国际象棋 white/black，飞行棋 red/yellow */
export type Color = 'black' | 'white' | 'red' | 'yellow';

/** 胜负方：draw 为和棋，null 为未分胜负 */
export type Winner = Color | 'draw' | null;

/** 着法：五子棋/围棋 { x, y }，象棋 { from, to }，围棋停一手 { pass: true } */
export type Move =
  | { x: number; y: number }
  | { from: [number, number]; to: [number, number]; promotion?: string }
  | { path: Array<[number, number]> }
  | { roll: true }
  | { plane: number }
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

/** POST /api/rooms 返回（2026-12-05 MQTT 混合迁移：建房直接返回 MQTT 接入信息，创建者凭此连接） */
export interface CreateRoomResponse {
  roomId: string;
  code: string;
  name: string;
  public: boolean;
  /** 实时节点（默认国内节点 broker-cn） */
  broker: string;
  /** MQTT 主题 `obg/room/<secret>` */
  topic: string;
  /** 主题密钥（只发给建房者，绝不进公开列表） */
  secret: string;
}

/** 房间内一个座位（预留座位 / 当前座位，名字 + 颜色） */
export interface RoomSeat {
  name: string;
  color: Color;
}

/** POST /api/rooms/join 返回（2026-12-05 MQTT 混合迁移：加入者凭此连接 MQTT 对局） */
export interface JoinRoomResponse {
  roomId: string;
  /** 实时节点（默认国内节点 broker-cn） */
  broker: string;
  /** MQTT 主题 `obg/room/<secret>` */
  topic: string;
  /** 主题密钥（只发给通过密码校验的加入者，绝不进公开列表） */
  secret: string;
  /** 预留座位（匹配建房的双方；手动房为空，由房主引擎在 hello 时分座） */
  seats: RoomSeat[];
  /** 房主名字（第一个入座者；无预留座位时为空） */
  host?: string;
  game: GameType;
  size?: number;
  name: string;
  code: string;
}

/** 客户端连接 MQTT 房间所需的全部信息（create 与 join 响应共用的子集） */
export interface RoomJoinInfo {
  roomId: string;
  broker: string;
  topic: string;
  secret: string;
  seats: RoomSeat[];
  host?: string;
  game: GameType;
  size?: number;
  name: string;
  code: string;
}

/** POST /api/rooms/join 请求（code 与 roomId 二选一） */
export interface JoinRoomRequest {
  code?: string;
  roomId?: string;
  /** 密码房必填；密码错误返回 403 { error: 'wrong_password' } */
  password?: string;
}

/** POST /api/rooms/:id/presence 请求：在房 presence 上报 */
export interface PresenceRequest {
  /** 房间内名字 */
  name: string;
  /** join：入房；heartbeat：每 15 秒一次；leave：离开 */
  action: 'join' | 'leave' | 'heartbeat';
  /** 入座颜色（入座后才有；供登记项同步座位） */
  color?: Color | null;
  /** 该客户端实际连上的实时节点（排障用） */
  broker?: string;
}

/** POST /api/rooms/:id/presence 返回 */
export interface PresenceResponse {
  ok: boolean;
  broker: string;
  /** 在房人数（60 秒内报过到的名字数） */
  players: number;
}

/** GET /api/rooms 返回 */
export interface RoomListResponse {
  rooms: RoomListItem[];
}

// ---------------------------------------------------------------------------
// 房间消息：经 MQTT 主题广播（JSON，见 public/mqtt-room.js）。
// 2026-12-05 MQTT 混合迁移后不再有 Room DO：
// - 客户端 -> 主题：落子/聊天/认输/重开/离开等“请求”，由房主客户端的
//   引擎（public/room-host.js）校验并生成下面的“服务端”消息再广播；
// - “服务端”消息由房主客户端生成（与旧 Room DO 发的形状完全一致），
//   前端 handleServerMessage 不用改；房主同时把生成的结果本地过一遍。
// 每条消息带 `_from`（发送方 clientId），接收方忽略自己发的消息。
// ---------------------------------------------------------------------------

/** MQTT 主题上的控制消息（不经过游戏引擎，由频道层处理） */
export type MqttControlMessage =
  /** 入房打招呼：房主据此分座 / 回全量 state；带 at 时间戳供房主选举（先到的当房主引擎） */
  | { t: 'hello'; name: string; at: number; clientId: string }
  /** 在房心跳（每 5 秒）：对端据此判断谁还在线（15 秒无声判掉线） */
  | { t: 'presence'; name: string }
  /** 请求全量 state（重连后同步用）：房主回 { t: 'state' } */
  | { t: 'resync'; name: string };

export type ClientMessage =
  | { t: 'join'; name: string }
  | { t: 'move'; move: Move; seq?: number }
  | { t: 'chat'; text: string }
  | { t: 'resign' }
  /** 旧重开投票流程（已废弃）：房主引擎收到直接忽略，不做任何处理 */
  | { t: 'rematch' }
  /** 旧重开投票流程（已废弃）：房主引擎收到直接忽略，不做任何处理 */
  | { t: 'ready' }
  /** 重开提议：对局中仅房主可提；对局结束后任一方可提 */
  | { t: 'rematch_propose' }
  /** 同意对方的重开提议（提议者本人不能接受自己的提议） */
  | { t: 'rematch_accept' }
  /** 拒绝对方的重开提议 */
  | { t: 'rematch_decline' }
  | { t: 'leave' }
  /** 客户端 -> 房主引擎的落子请求已在上面；MQTT 层的心跳是 presence（见 MqttControlMessage），
   *  旧 WS 的 ping/pong 已随 Room DO 删除，不再使用。 */
  ;

// ---------------------------------------------------------------------------
// 房主引擎 -> 客户端（经 MQTT 主题广播，与旧 Room DO 发的形状一致）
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
  | { t: 'rematch_expired' };
