// 围棋规则测试：提子、禁着点、劫争、双 pass 终局与数子、AI
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, legalMoves, applyMove, status, aiMove, moveToString, parseMove, score } from '../shared/go.js';

// 用棋子列表构造局面：pieces 为 [x, y, 'black'|'white']
function mkState(pieces, turn = 'black', size = 9) {
  const board = new Array(size * size).fill(0);
  for (const [x, y, c] of pieces) board[y * size + x] = c === 'black' ? 1 : 2;
  return {
    size,
    board,
    turn,
    captures: { black: 0, white: 0 },
    ko: null,
    consecutivePasses: 0,
    moveCount: pieces.length,
    winner: null,
    komi: 7.5,
    lastMove: null,
  };
}

function hasMove(moves, x, y) {
  return moves.some((m) => m.x === x && m.y === y);
}

test('提子：围住最后一气提掉对方棋子', () => {
  // 白子 (1,1) 被黑子三面包围，只剩 (1,2) 一气；黑下 (1,2) 提掉
  const s = mkState([
    [1, 1, 'white'],
    [0, 1, 'black'],
    [2, 1, 'black'],
    [1, 0, 'black'],
  ]);
  const r = applyMove(s, { x: 1, y: 2 });
  assert.deepEqual(r.events.captured, [[1, 1]]);
  assert.equal(r.state.board[1 * 9 + 1], 0);
  assert.equal(r.state.captures.black, 1);
  assert.equal(r.state.turn, 'white');
});

test('提子：一串多子同时被提', () => {
  // 白两子 (1,1)(2,1) 只剩 (2,2) 一气；黑下 (2,2) 提掉两子
  const s = mkState([
    [1, 1, 'white'],
    [2, 1, 'white'],
    [0, 1, 'black'],
    [3, 1, 'black'],
    [1, 0, 'black'],
    [2, 0, 'black'],
    [1, 2, 'black'],
  ]);
  const r = applyMove(s, { x: 2, y: 2 });
  assert.equal(r.events.captured.length, 2);
  assert.equal(r.state.captures.black, 2);
  assert.equal(r.state.board[1 * 9 + 1], 0);
  assert.equal(r.state.board[1 * 9 + 2], 0);
});

test('禁着点：自杀着法不合法', () => {
  // (1,1) 四周皆为黑子，白下此处无气又提不到子，为自杀
  const s = mkState(
    [
      [0, 1, 'black'],
      [2, 1, 'black'],
      [1, 0, 'black'],
      [1, 2, 'black'],
    ],
    'white',
  );
  assert.ok(!hasMove(legalMoves(s), 1, 1), '自杀点不在合法着法中');
  const r = applyMove(s, { x: 1, y: 1 });
  assert.equal(r.events.illegal, true);
  // 但能提子的着法不是自杀：白子 (1,1) 若可提掉黑子则合法（见提子测试的镜像）
  const s2 = mkState(
    [
      [1, 1, 'black'],
      [0, 1, 'white'],
      [2, 1, 'white'],
      [1, 0, 'white'],
    ],
    'white',
  );
  assert.ok(hasMove(legalMoves(s2), 1, 2), '能提子的着法不是自杀');
});

test('劫争：提劫后对方不可立即回提', () => {
  // 标准劫形（9 路中央）：白子 (2,2) 只剩 (2,1) 一气；
  // 黑提 (2,2) 后，黑子 (2,1) 仅剩 (2,2) 一气，形成劫
  const ko = mkState([
    [2, 2, 'white'],
    [1, 2, 'black'],
    [3, 2, 'black'],
    [2, 3, 'black'],
    [1, 1, 'white'],
    [3, 1, 'white'],
    [2, 0, 'white'],
  ]);
  // 黑下 (2,1) 提掉白 (2,2)，形成劫
  const r1 = applyMove(ko, { x: 2, y: 1 });
  assert.deepEqual(r1.events.captured, [[2, 2]]);
  assert.deepEqual(r1.state.ko, [2, 2]);
  // 白方不可立即回提 ko 点
  assert.ok(!hasMove(legalMoves(r1.state), 2, 2), 'ko 点被禁着');
  const rBad = applyMove(r1.state, { x: 2, y: 2 });
  assert.equal(rBad.events.illegal, true);
  // 白方在他处下一手后，劫争解除
  const r2 = applyMove(r1.state, { x: 5, y: 5 });
  assert.equal(r2.state.ko, null);
  const r3 = applyMove(r2.state, { x: 5, y: 6 });
  assert.equal(r3.state.ko, null);
  // 此时白方可再提黑 (2,1)
  assert.ok(hasMove(legalMoves(r3.state), 2, 2), '隔一手后 ko 解除，可回提');
  const r4 = applyMove(r3.state, { x: 2, y: 2 });
  assert.deepEqual(r4.events.captured, [[2, 1]]);
});

test('双 pass 终局：两次停一手后数子定胜负', () => {
  const s = mkState([
    [0, 0, 'black'],
    [1, 0, 'black'],
    [0, 1, 'black'],
  ]);
  const r1 = applyMove(s, { pass: true });
  assert.equal(r1.state.winner, null);
  assert.equal(status(r1.state).phase, 'playing');
  const r2 = applyMove(r1.state, { pass: true });
  assert.ok(r2.state.winner, '双 pass 后终局');
  assert.equal(status(r2.state).phase, 'finished');
  // 黑 3 子 + 全部空点皆黑空（无白子）= 81，贴目后白 7.5，黑胜
  assert.equal(r2.state.winner, 'black');
  assert.equal(legalMoves(r2.state).length, 0);
});

test('数子：空棋盘白胜 7.5 点；单方围空计入', () => {
  const empty = createGame({ size: 9 });
  const se = score(empty);
  assert.equal(se.blackScore, 0);
  assert.equal(se.whiteScore, 7.5);
  assert.equal(se.winner, 'white');
  assert.equal(se.diff, -7.5);
  // 黑墙隔开左右：左半为黑空，右半有白子为公气
  const s = mkState(
    [
      [4, 0, 'black'],
      [4, 1, 'black'],
      [4, 2, 'black'],
      [4, 3, 'black'],
      [4, 4, 'black'],
      [4, 5, 'black'],
      [4, 6, 'black'],
      [4, 7, 'black'],
      [4, 8, 'black'],
      [7, 8, 'white'],
      [8, 7, 'white'],
      [8, 8, 'white'],
    ],
    'black',
    9,
  );
  const sc = score(s);
  assert.equal(sc.blackScore, 9 + 36); // 9 子 + 左侧 36 空
  assert.equal(sc.whiteScore, 3 + 7.5); // 3 子 + 贴目，右侧为空气不计
  assert.equal(sc.winner, 'black');
  assert.equal(sc.diff, 45 - 10.5);
});

test('数子等价性：黑子数超过半数+3.75 即黑胜', () => {
  // 19 路满盘无空点：黑 185 子即黑胜（361/2+3.75=184.25，185>184.25）
  const size = 19;
  const board = new Array(size * size).fill(0);
  for (let i = 0; i < 185; i++) board[i] = 1;
  for (let i = 185; i < size * size; i++) board[i] = 2;
  const s = { size, board, turn: 'white', captures: { black: 0, white: 0 }, ko: null, consecutivePasses: 2, moveCount: 361, winner: null, komi: 7.5, lastMove: null };
  assert.equal(score(s).blackScore, 185);
  assert.equal(score(s).whiteScore, 176 + 7.5);
  assert.equal(score(s).winner, 'black');
  // 黑 184 子则白胜（184<184.25，即黑 184、白 184.5）
  const board2 = new Array(size * size).fill(0);
  for (let i = 0; i < 184; i++) board2[i] = 1;
  for (let i = 184; i < size * size; i++) board2[i] = 2;
  const s2 = { size, board: board2, turn: 'white', captures: { black: 0, white: 0 }, ko: null, consecutivePasses: 2, moveCount: 361, winner: null, komi: 7.5, lastMove: null };
  assert.equal(score(s2).blackScore, 184);
  assert.equal(score(s2).whiteScore, 177 + 7.5);
  assert.equal(score(s2).winner, 'white');
});

test('AI 5 档：开局与中局每档返回合法着法且不超时（9 路）', () => {
  // 中局：9 路星位附近 8 手
  let mid = createGame({ size: 9 });
  for (const m of [
    { x: 2, y: 2 }, { x: 6, y: 2 },
    { x: 2, y: 6 }, { x: 6, y: 6 },
    { x: 4, y: 4 }, { x: 3, y: 5 },
    { x: 5, y: 3 }, { x: 4, y: 6 },
  ]) {
    mid = applyMove(mid, m).state;
  }
  // 耗时上限：1-2 档 200ms、3 档 800ms、4-5 档目标 2000ms（最坏不超过 3000ms）
  const limit = { 1: 200, 2: 200, 3: 800, 4: 3000, 5: 3000 };
  for (const s of [createGame({ size: 9 }), mid]) {
    const legal = legalMoves(s);
    for (let level = 1; level <= 5; level++) {
      const t0 = Date.now();
      const mv = aiMove(s, level);
      const dt = Date.now() - t0;
      assert.ok(mv, `level${level} 应返回着法`);
      assert.ok(
        legal.some((m) => (m.pass === true && mv.pass === true) || (m.x === mv.x && m.y === mv.y)),
        `level${level} 的着法必须合法：${JSON.stringify(mv)}`,
      );
      assert.ok(dt <= limit[level], `level${level} 耗时 ${dt}ms 超限（上限 ${limit[level]}ms）`);
    }
  }
});

test('AI 5 档：19 路开局每档返回合法着法且不超时', () => {
  const s = createGame({ size: 19 });
  const limit = { 1: 200, 2: 200, 3: 800, 4: 3000, 5: 3000 };
  const legal = legalMoves(s);
  for (let level = 1; level <= 5; level++) {
    const t0 = Date.now();
    const mv = aiMove(s, level);
    const dt = Date.now() - t0;
    assert.ok(mv && mv.pass !== true, `level${level} 开局应落子而非停一手`);
    assert.ok(
      legal.some((m) => m.x === mv.x && m.y === mv.y),
      `level${level} 的着法必须合法：${JSON.stringify(mv)}`,
    );
    assert.ok(dt <= limit[level], `level${level} 耗时 ${dt}ms 超限（上限 ${limit[level]}ms）`);
  }
});

test('AI L5：救被打吃的棋串而非贪吃；L3 会贪吃', () => {
  // 黑两子 (4,4)(5,4) 只剩 (5,5) 一气；白子 (1,1) 只剩 (1,2) 一气。
  // 1 层贪心会走 (1,2) 提掉白子（+100），却放任己方两子下手被提；
  // L4/L5 应走 (5,5) 救棋
  const s = mkState([
    [4, 4, 'black'], [5, 4, 'black'],
    [3, 4, 'white'], [6, 4, 'white'], [4, 3, 'white'], [5, 3, 'white'], [4, 5, 'white'],
    [1, 1, 'white'],
    [0, 1, 'black'], [2, 1, 'black'], [1, 0, 'black'],
  ]);
  const mv3 = aiMove(s, 3);
  assert.deepEqual([mv3.x, mv3.y], [1, 2], `L3 应贪吃 (1,2)，实际走了 ${JSON.stringify(mv3)}`);
  for (const level of [4, 5]) {
    const mv = aiMove(s, level);
    assert.deepEqual([mv.x, mv.y], [5, 5], `level${level} 应救棋 (5,5)，实际走了 ${JSON.stringify(mv)}`);
  }
});

test('AI L1：会随手走棋，L5 每次走同一着法', () => {
  // 9 路中局 L1 跑 40 次：30% 随手棋，着法应不止一种；L5 无随机性，走法应确定
  let mid = createGame({ size: 9 });
  for (const m of [
    { x: 2, y: 2 }, { x: 6, y: 2 },
    { x: 2, y: 6 }, { x: 6, y: 6 },
    { x: 4, y: 4 }, { x: 3, y: 5 },
    { x: 5, y: 3 }, { x: 4, y: 6 },
  ]) {
    mid = applyMove(mid, m).state;
  }
  const seen = new Set();
  for (let i = 0; i < 40; i++) seen.add(JSON.stringify(aiMove(mid, 1)));
  assert.ok(seen.size >= 2, `L1 40 次应走出至少两种着法，实际 ${seen.size} 种`);
  const first = JSON.stringify(aiMove(mid, 5));
  for (let i = 0; i < 2; i++) assert.equal(JSON.stringify(aiMove(mid, 5)), first, 'L5 走法应确定');
});

test('AI：返回合法着法；有提子机会时优先提子', () => {
  // 白子 (1,1) 只剩 (1,2) 一气，轮到黑方，AI 应提掉
  const s = mkState([
    [1, 1, 'white'],
    [0, 1, 'black'],
    [2, 1, 'black'],
    [1, 0, 'black'],
  ]);
  const mv = aiMove(s, 3);
  assert.deepEqual([mv.x, mv.y], [1, 2]);
  // 空棋盘 AI 落子合法且不为 pass
  const s2 = createGame({ size: 9 });
  const mv2 = aiMove(s2, 1);
  assert.ok(mv2 && mv2.pass !== true);
  assert.ok(hasMove(legalMoves(s2), mv2.x, mv2.y));
  // 终局后 AI 返回 null
  const r1 = applyMove(s2, { pass: true });
  const r2 = applyMove(r1.state, { pass: true });
  assert.equal(aiMove(r2.state, 2), null);
});

test('AI：不会自填单眼（非提子时）', () => {
  // 黑棋围成单眼 (1,1)；轮到黑方，AI 不应填自己的眼
  const s = mkState([
    [0, 1, 'black'],
    [2, 1, 'black'],
    [1, 0, 'black'],
    [1, 2, 'black'],
    [0, 0, 'black'],
    [2, 0, 'black'],
    [0, 2, 'black'],
    [2, 2, 'black'],
    [5, 5, 'white'],
    [5, 6, 'white'],
  ]);
  const mv = aiMove(s, 3);
  assert.ok(!(mv.x === 1 && mv.y === 1), 'AI 不应自填单眼');
});

test('着法字符串往返与 pass 解析', () => {
  assert.equal(moveToString({ x: 3, y: 3 }), 'D4');
  assert.deepEqual(parseMove('D4'), { x: 3, y: 3 });
  assert.deepEqual(parseMove('d4'), { x: 3, y: 3 });
  assert.equal(moveToString({ pass: true }), 'pass');
  assert.deepEqual(parseMove('pass'), { pass: true });
  assert.equal(parseMove('Z9'), null);
  assert.equal(parseMove(''), null);
  // 19 路跳过 I 列：第 8 列为 H，第 9 列为 J
  assert.equal(moveToString({ x: 8, y: 0 }), 'J1');
  assert.deepEqual(parseMove('J1'), { x: 8, y: 0 });
});
