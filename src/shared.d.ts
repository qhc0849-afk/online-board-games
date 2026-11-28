// shared/*.js 的类型声明（契约见 CONTRACT.md「棋类逻辑 API」）。
//
// 用途：shared/ 由另一位开发编写、尚未落盘时，让 `tsc --noEmit` 仍能通过；
// wrangler 打包时用的是真实的 shared/*.js 文件，本文件只参与类型检查。
// 注意：本文件只声明了契约规定的 7 个具名导出，与真实模块的导出一一对应。
import type { GameModule } from './protocol';

export {};

declare module '../shared/gomoku.js' {
  export const createGame: GameModule['createGame'];
  export const legalMoves: GameModule['legalMoves'];
  export const applyMove: GameModule['applyMove'];
  export const status: GameModule['status'];
  export const aiMove: GameModule['aiMove'];
  export const moveToString: GameModule['moveToString'];
  export const parseMove: GameModule['parseMove'];
}

declare module '../shared/xiangqi.js' {
  export const createGame: GameModule['createGame'];
  export const legalMoves: GameModule['legalMoves'];
  export const applyMove: GameModule['applyMove'];
  export const status: GameModule['status'];
  export const aiMove: GameModule['aiMove'];
  export const moveToString: GameModule['moveToString'];
  export const parseMove: GameModule['parseMove'];
}

declare module '../shared/go.js' {
  export const createGame: GameModule['createGame'];
  export const legalMoves: GameModule['legalMoves'];
  export const applyMove: GameModule['applyMove'];
  export const status: GameModule['status'];
  export const aiMove: GameModule['aiMove'];
  export const moveToString: GameModule['moveToString'];
  export const parseMove: GameModule['parseMove'];
}
