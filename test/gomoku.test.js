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

test('AI 5 档：开局与中局每档返回合法着法且不超时', () => {
  // 中局：中心附近已下 10 手
  const mid = play([
    { x: 7, y: 7 }, { x: 7, y: 8 },
    { x: 8, y: 7 }, { x: 6, y: 7 },
    { x: 8, y: 8 }, { x: 6, y: 6 },
    { x: 9, y: 7 }, { x: 7, y: 6 },
    { x: 5, y: 7 }, { x: 8, y: 6 },
  ]);
  const limit = { 1: 200, 2: 200, 3: 800, 4: 2000, 5: 2000 };
  for (const s of [createGame(), mid]) {
    const legal = legalMoves(s);
    for (let level = 1; level <= 5; level++) {
      const t0 = Date.now();
      const mv = aiMove(s, level);
      const dt = Date.now() - t0;
      assert.ok(mv, `level${level} 应返回着法`);
      assert.ok(
        legal.some((m) => m.x === mv.x && m.y === mv.y),
        `level${level} 的着法必须合法：${JSON.stringify(mv)}`,
      );
      assert.ok(dt <= limit[level] + 100, `level${level} 耗时 ${dt}ms 超限（上限 ${limit[level]}ms）`);
    }
  }
});

test('AI L4/L5：有活四时能成五', () => {
  // 黑方在 y=7 已有活四（3..6），轮到黑方走棋
  const s = play([
    { x: 3, y: 7 }, { x: 0, y: 0 },
    { x: 4, y: 7 }, { x: 0, y: 1 },
    { x: 5, y: 7 }, { x: 0, y: 2 },
    { x: 6, y: 7 }, { x: 0, y: 3 },
  ]);
  for (const level of [4, 5]) {
    const mv = aiMove(s, level);
    const r = applyMove(s, mv);
    assert.equal(r.state.winner, 'black', `level${level} 应走成五，实际走了 ${JSON.stringify(mv)}`);
  }
});

test('AI L4/L5：对手活四时堵四', () => {
  // 白方在 y=7 已有活四（3..6），黑方应堵 (2,7) 或 (7,7)
  const s = play([
    { x: 0, y: 0 }, { x: 3, y: 7 },
    { x: 0, y: 1 }, { x: 4, y: 7 },
    { x: 0, y: 2 }, { x: 5, y: 7 },
    { x: 1, y: 0 }, { x: 6, y: 7 },
  ]);
  for (const level of [4, 5]) {
    const mv = aiMove(s, level);
    assert.ok(
      (mv.x === 2 && mv.y === 7) || (mv.x === 7 && mv.y === 7),
      `level${level} 应堵四，实际走了 ${JSON.stringify(mv)}`,
    );
  }
});

test('AI L1：会随手走棋、有时漏堵四；L5 每档走法确定', () => {
  // 白方活四（3..6），黑方必须堵 (2,7)/(7,7)；L1 20 次中至少漏堵一次
  const s = play([
    { x: 0, y: 0 }, { x: 3, y: 7 },
    { x: 0, y: 1 }, { x: 4, y: 7 },
    { x: 0, y: 2 }, { x: 5, y: 7 },
    { x: 1, y: 0 }, { x: 6, y: 7 },
  ]);
  let miss = 0;
  for (let i = 0; i < 20; i++) {
    const mv = aiMove(s, 1);
    if (!((mv.x === 2 && mv.y === 7) || (mv.x === 7 && mv.y === 7))) miss++;
  }
  assert.ok(miss >= 1, `L1 20 次应至少漏堵一次，实际漏堵 ${miss} 次`);
  // L5 无随机性：同一局面多次调用走法相同
  const first = JSON.stringify(aiMove(s, 5));
  for (let i = 0; i < 3; i++) assert.equal(JSON.stringify(aiMove(s, 5)), first, 'L5 走法应确定');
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

test('棋盘大小 9/13 路：createGame({ size }) 生效，规则与 AI 都按该路数走', () => {
  for (const size of [9, 13]) {
    const s = createGame({ size });
    assert.equal(s.size, size);
    assert.equal(s.board.length, size * size);
    const moves = legalMoves(s);
    assert.equal(moves.length, size * size);
    assert.ok(moves.every((m) => m.x < size && m.y < size));
    // 9 路天元 (4,4) / 13 路天元 (6,6) 落子合法
    const c = Math.floor((size - 1) / 2);
    const r = applyMove(s, { x: c, y: c });
    assert.equal(r.events.illegal, undefined);
    assert.equal(r.state.board[c * size + c], 1);
    // 越界着法被拒绝：(size, 0) 不在棋盘内
    const bad = applyMove(s, { x: size, y: 0 });
    assert.equal(bad.events.illegal, true);
    // AI 各档在该路数上返回合法着法且不超时
    for (const level of [1, 2, 3, 4, 5]) {
      const t0 = Date.now();
      const mv = aiMove(s, level);
      const dt = Date.now() - t0;
      assert.ok(mv && mv.x >= 0 && mv.x < size && mv.y >= 0 && mv.y < size, `size${size} level${level} 着法越界`);
      assert.ok(dt <= 2000, `size${size} level${level} 耗时 ${dt}ms 超限`);
    }
    // 9 路上五连仍判胜（横向 y=0，x=0..4）
    let st = createGame({ size });
    for (let i = 0; i < 4; i++) {
      st = applyMove(st, { x: i, y: 0 }).state; // 黑
      st = applyMove(st, { x: i, y: 1 }).state; // 白垫子
    }
    const win = applyMove(st, { x: 4, y: 0 });
    assert.equal(win.state.winner, 'black');
    assert.equal(status(win.state).phase, 'finished');
  }
  // 非法 size 回落到默认 15 路
  assert.equal(createGame({ size: 11 }).size, 15);
  assert.equal(createGame().size, 15);
});
