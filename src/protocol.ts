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
  game: GameType;
  size?: number;
  players: PlayerInfo[];
  /** shared 棋类逻辑的 state（已转成可 JSON 序列化形式） */
  state: GameState;
  history: Move[];
  chat: ChatMsg[];
  status: GameStatus;
}

// ---------------------------------------------------------------------------
// 客户端 -> 服务端
// ---------------------------------------------------------------------------

export type ClientMessage =
  | { t: 'join'; name: string }
  | { t: 'move'; move: Move }
  | { t: 'chat'; text: string }
  | { t: 'resign' }
  | { t: 'rematch' }
  | { t: 'ready' }
  | { t: 'leave' };

// ---------------------------------------------------------------------------
// 服务端 -> 客户端
// ---------------------------------------------------------------------------

export type ServerMessage =
  | { t: 'state'; room: RoomPublic }
  | { t: 'joined'; color: Color | null; spectating: boolean }
  | { t: 'move'; move: Move; by: Color; state: GameState; events: GameEvents }
  | { t: 'chat'; name: string; text: string; ts: number }
  | { t: 'system'; text: string }
  | { t: 'gameover'; winner: Winner; reason: string }
  | { t: 'players'; players: PlayerInfo[] }
  | { t: 'error'; msg: string }
  | { t: 'matched'; roomId: string; code: string }
  | { t: 'waiting'; position: number };
