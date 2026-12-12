// 纯函数与常量（原在 src/room.ts；Room DO 随 MQTT 迁移删除后，
// 棋种/房间/密码等纯逻辑集中在这里，供 Lobby 与测试复用）。
// 不含任何 Durable Object / WebSocket 运行时依赖，可直接 node --test。

import type { Color, GameType, RematchKind, Winner } from './protocol';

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
/** 客户端 presence 心跳间隔（毫秒）：在房玩家每隔这么久向 Worker 报一次到场 */
export const PRESENCE_HEARTBEAT_MS = 15_000;
/** presence 失联判定（毫秒）：超过这么久没报到，座位不再计入列表人数（与 60 秒断线重连宽限一致） */
export const PRESENCE_TIMEOUT_MS = 60_000;
/** 重开提议有效期（毫秒）：60 秒内对方无回应，提议自动作废 */
export const REMATCH_PROPOSAL_MS = 60_000;

export const GAME_TYPES: readonly GameType[] = ['gomoku', 'xiangqi', 'go', 'tictactoe', 'chess', 'checkers', 'ludo'];
/** 棋种中文名（默认房间名用，如“五子棋房间”） */
export const GAME_NAMES: Record<GameType, string> = {
  gomoku: '五子棋',
  xiangqi: '象棋',
  go: '围棋',
  tictactoe: '井字棋',
  chess: '国际象棋',
  checkers: '跳棋',
  ludo: '飞行棋',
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
  tictactoe: ['black', 'white'],
  chess: ['white', 'black'],
  checkers: ['black', 'white'],
  ludo: ['red', 'yellow'],
};

/** 房主：第一个入座（名字非空）的玩家；没人入座时为 undefined */
export function hostOf(seats: Array<{ name: string }>): string | undefined {
  return seats.find((s) => s.name !== '')?.name;
}

/** 待定的重开提议 */
export interface RematchProposal {
  by: string;
  kind: RematchKind;
  /** 提议时间戳（毫秒），过期判定与闹钟排期都靠它 */
  at: number;
}

/** 提议是否已过有效期（60 秒无回应即作废） */
export function isProposalExpired(proposal: RematchProposal | null, now: number): boolean {
  return proposal !== null && now - proposal.at > REMATCH_PROPOSAL_MS;
}

/**
 * 重开时的座位颜色分配（纯函数，改 seats 数组本身）：
 * - 终局后：上一局赢者执先行色（五子棋/围棋黑方，象棋红方），另一方执后行色；
 * - 赢者为空（和棋 / 对局作废）或对局中重开：两座互换颜色（换先）。
 * 座位数不足 2 时不动。
 */
export function applyRematchColors(
  game: GameType,
  seats: Array<{ name: string; color: Color }>,
  winner: Winner,
): void {
  if (seats.length < 2) return;
  const [first, second] = FIRST_COLORS[game];
  const winnerSeat = winner !== null && winner !== 'draw'
    ? seats.find((s) => s.color === winner)
    : undefined;
  if (winnerSeat) {
    const other = seats.find((s) => s !== winnerSeat);
    if (!other) return;
    winnerSeat.color = first;
    other.color = second;
  } else {
    const tmp = seats[0].color;
    seats[0].color = seats[1].color;
    seats[1].color = tmp;
  }
}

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
  if (game === 'xiangqi') return resolveXiangqiSize(size);
  // 固定棋盘：井字棋 3、国际象棋/跳棋 8、飞行棋 15；只接受该值或不传
  const fixed: Partial<Record<GameType, number>> = {
    tictactoe: 3, chess: 8, checkers: 8, ludo: 15,
  };
  const want = fixed[game];
  if (want === undefined) return null;
  if (size === undefined || size === null || size === '') return want;
  const n = typeof size === 'string' ? Number(size) : size;
  return typeof n === 'number' && Number.isInteger(n) && n === want ? n : null;
}

/** 房间名归一化：去空格、截断，空则用默认名「{棋种}房间」。 */
export function normalizeRoomName(raw: unknown, game: GameType): string {
  const name = typeof raw === 'string' ? raw.trim().slice(0, ROOM_NAME_MAX_LEN) : '';
  return name.length > 0 ? name : `${GAME_NAMES[game]}房间`;
}

/** 昵称归一化：去空格、截断、空则随机生成「棋友XXXX」 */
export function normalizeName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim().slice(0, NAME_MAX_LEN) : '';
  if (name.length > 0) return name;
  return `棋友${String(Math.floor(1000 + Math.random() * 9000))}`;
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
