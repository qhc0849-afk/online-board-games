// 五子棋规则测试：五连胜负、满盘和棋、AI 攻防
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, legalMoves, applyMove, status, aiMove, moveToString, parseMove } from '../shared/gomoku.js';

// 按着法列表连续落子，返回最终 state
function play(moves) {
  let s = createGame();
  for (const m of moves) {
    const r = applyMove(s, m);
    assert.equal(r.events.illegal, undefined, `着法 ${JSON.stringify(m)} 应合法`);
    s = r.state;
  }
  return s;
}

test('横向五连：黑方获胜', () => {
  // 黑白交替落子，黑在 y=7 连成五子
  const s = play([
    { x: 3, y: 7 }, { x: 3, y: 8 },
    { x: 4, y: 7 }, { x: 4, y: 8 },
    { x: 5, y: 7 }, { x: 5, y: 8 },
    { x: 6, y: 7 }, { x: 6, y: 8 },
    { x: 7, y: 7 },
  ]);
  assert.equal(s.winner, 'black');
  assert.deepEqual(status(s), { phase: 'finished', winner: 'black', reason: '黑方五连获胜' });
  assert.deepEqual(legalMoves(s), []);
});

test('斜向五连：白方获胜', () => {
  const s = play([
    { x: 0, y: 0 }, { x: 3, y: 3 },
    { x: 0, y: 1 }, { x: 4, y: 4 },
    { x: 0, y: 2 }, { x: 5, y: 5 },
    { x: 0, y: 3 }, { x: 6, y: 6 },
    { x: 1, y: 0 }, { x: 7, y: 7 },
  ]);
  assert.equal(s.winner, 'white');
});

test('四子不成五连：对局继续', () => {
  const s = play([
    { x: 3, y: 7 }, { x: 3, y: 8 },
    { x: 4, y: 7 }, { x: 4, y: 8 },
    { x: 5, y: 7 }, { x: 5, y: 8 },
    { x: 6, y: 7 },
  ]);
  assert.equal(s.winner, null);
  assert.equal(status(s).phase, 'playing');
});

test('非法着法：重复落子与越界被拒绝，且原 state 不变', () => {
  const s = play([{ x: 7, y: 7 }]);
  const before = JSON.stringify(s);
  const r1 = applyMove(s, { x: 7, y: 7 });
  assert.equal(r1.events.illegal, true);
  assert.equal(r1.state, s);
  const r2 = applyMove(s, { x: 15, y: 7 });
  assert.equal(r2.events.illegal, true);
  assert.equal(JSON.stringify(s), before);
});

test('满盘和棋：无五连的满盘为和棋', () => {
  // 填满图案 (x + 2y) % 4 < 2 为黑，否则为白：任意方向最长连子为 2，不可能五连
  const board = new Array(225).fill(0);
  for (let y = 0; y < 15; y++) {
    for (let x = 0; x < 15; x++) {
      board[y * 15 + x] = (x + 2 * y) % 4 < 2 ? 1 : 2;
    }
  }
  const full = { size: 15, board, turn: 'black', moveCount: 225, winner: null, lastMove: null };
  assert.deepEqual(status(full), { phase: 'finished', winner: 'draw', reason: '棋盘下满，和棋' });
  assert.deepEqual(legalMoves(full), []);
});

test('最后一手填满棋盘：applyMove 判和棋', () => {
  // 上述图案留出 (14,14)（白子位）一格，由白方填满
  const board = new Array(225).fill(0);
  for (let y = 0; y < 15; y++) {
    for (let x = 0; x < 15; x++) {
      board[y * 15 + x] = (x + 2 * y) % 4 < 2 ? 1 : 2;
    }
  }
  board[14 * 15 + 14] = 0;
  const s = { size: 15, board, turn: 'white', moveCount: 224, winner: null, lastMove: null };
  const r = applyMove(s, { x: 14, y: 14 });
  assert.equal(r.state.winner, 'draw');
  assert.equal(r.events.reason, '棋盘下满，和棋');
});

test('AI：有四连时直接取胜', () => {
  // 黑方在 y=7 已有四连（3..6），轮到黑方走棋
  const s2 = play([
    { x: 3, y: 7 }, { x: 0, y: 0 },
    { x: 4, y: 7 }, { x: 0, y: 1 },
    { x: 5, y: 7 }, { x: 0, y: 2 },
    { x: 6, y: 7 }, { x: 0, y: 3 },
  ]);
  assert.equal(s2.turn, 'black');
  const mv = aiMove(s2, 3);
  const r = applyMove(s2, mv);
  assert.equal(r.state.winner, 'black');
});

test('AI：对手活四时优先堵', () => {
  // 白方在 y=7 已有四连（3..6），黑方必须堵 (2,7) 或 (7,7)
  const s = play([
    { x: 0, y: 0 }, { x: 3, y: 7 },
    { x: 0, y: 1 }, { x: 4, y: 7 },
    { x: 0, y: 2 }, { x: 5, y: 7 },
    { x: 1, y: 0 }, { x: 6, y: 7 },
  ]);
  assert.equal(s.turn, 'black');
  const mv = aiMove(s, 3);
  assert.ok((mv.x === 2 && mv.y === 7) || (mv.x === 7 && mv.y === 7), `AI 应堵四，实际走了 ${JSON.stringify(mv)}`);
});

test('AI：空棋盘返回合法着法；着法字符串往返', () => {
  const s = createGame();
  const mv = aiMove(s, 1);
  assert.ok(mv && mv.x >= 0 && mv.x < 15 && mv.y >= 0 && mv.y < 15);
  assert.equal(parseMove(moveToString({ x: 7, y: 7 })).x, 7);
  assert.equal(parseMove(moveToString({ x: 7, y: 7 })).y, 7);
  assert.equal(moveToString({ x: 7, y: 7 }), 'H8');
  assert.deepEqual(parseMove('h8'), { x: 7, y: 7 });
  assert.deepEqual(parseMove('7,7'), { x: 7, y: 7 });
  assert.equal(parseMove('Z9'), null);
  assert.equal(parseMove(''), null);
});
