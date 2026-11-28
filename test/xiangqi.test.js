// 象棋规则测试：马腿、炮隔子、将帅照面、将军与绝杀、AI
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, legalMoves, applyMove, status, aiMove, moveToString, parseMove } from '../shared/xiangqi.js';

// 用棋子列表构造局面：pieces 为 [x, y, t, c]，t 为 R/N/B/A/K/C/P
function mkState(pieces, turn = 'red') {
  const board = new Array(90).fill(null);
  for (const [x, y, t, c] of pieces) board[y * 9 + x] = { t, c };
  return { board, turn, moveCount: 0, winner: null, endReason: '' };
}

function hasMove(moves, fx, fy, tx, ty) {
  return moves.some(
    (m) => m.from[0] === fx && m.from[1] === fy && m.to[0] === tx && m.to[1] === ty,
  );
}

test('开局：红方有合法着法，含车马炮兵的典型走法', () => {
  const s = createGame();
  const moves = legalMoves(s);
  assert.ok(moves.length > 0);
  // 炮二平五
  assert.ok(hasMove(moves, 1, 7, 4, 7));
  // 马二进三
  assert.ok(hasMove(moves, 1, 9, 2, 7));
  // 炮可隔子打马：炮（1,7）隔（1,2）炮打（1,0）马
  assert.ok(hasMove(moves, 1, 7, 1, 0));
  // 兵前进
  assert.ok(hasMove(moves, 0, 6, 0, 5));
  // 士不可出宫：红方士（3,9）只能斜走宫内一格
  assert.ok(!hasMove(moves, 3, 9, 2, 8), '士不能走到宫外 (2,8)');
  assert.ok(hasMove(moves, 3, 9, 4, 8), '士可斜走宫内 (4,8)');
});

test('马腿：马腿有子则蹩马腿', () => {
  // 红马 (4,4)，上方马腿 (4,3) 有红兵蹩住，则不能跳 (3,2)/(5,2)
  const s = mkState([
    [4, 9, 'K', 'red'],
    [4, 0, 'K', 'black'],
    [4, 4, 'N', 'red'],
    [4, 3, 'P', 'red'],
  ]);
  const moves = legalMoves(s);
  assert.ok(!hasMove(moves, 4, 4, 3, 2), '马腿被蹩，不能跳 (3,2)');
  assert.ok(!hasMove(moves, 4, 4, 5, 2), '马腿被蹩，不能跳 (5,2)');
  assert.ok(hasMove(moves, 4, 4, 6, 3), '其他方向不受影响');
  // 拿掉马腿子后可以跳（双将不在同列，避免将帅照面干扰）
  const s2 = mkState([
    [3, 9, 'K', 'red'],
    [5, 0, 'K', 'black'],
    [4, 4, 'N', 'red'],
  ]);
  assert.ok(hasMove(legalMoves(s2), 4, 4, 3, 2));
});

test('象眼：象眼被塞则不能飞象', () => {
  // 红相 (2,9)，象眼 (3,8) 有子塞住，则不能飞 (4,7)（双将不在同列，避免将帅照面干扰）
  const s = mkState([
    [3, 9, 'K', 'red'],
    [5, 0, 'K', 'black'],
    [2, 9, 'B', 'red'],
    [3, 8, 'P', 'red'],
  ]);
  assert.ok(!hasMove(legalMoves(s), 2, 9, 4, 7), '象眼被塞，不能飞象');
  // 相不过河：红相不能飞到 y<5
  const s2 = mkState([
    [3, 9, 'K', 'red'],
    [5, 0, 'K', 'black'],
    [2, 5, 'B', 'red'],
  ]);
  assert.ok(!hasMove(legalMoves(s2), 2, 5, 4, 3), '红相不得过河');
  assert.ok(hasMove(legalMoves(s2), 2, 5, 4, 7), '己方半场内可飞');
});

test('炮隔子：无炮架不可打，有一子可打，有两子不可打', () => {
  // 炮 (4,4)，目标黑卒 (4,7)：中间无子，不可打（双将不在同列，避免将帅照面干扰）
  const noScreen = mkState([
    [3, 9, 'K', 'red'],
    [5, 0, 'K', 'black'],
    [4, 4, 'C', 'red'],
    [4, 7, 'P', 'black'],
  ]);
  assert.ok(!hasMove(legalMoves(noScreen), 4, 4, 4, 7), '无炮架不可吃');
  // 中间一子为炮架，可以打
  const oneScreen = mkState([
    [3, 9, 'K', 'red'],
    [5, 0, 'K', 'black'],
    [4, 4, 'C', 'red'],
    [4, 5, 'P', 'black'],
    [4, 7, 'P', 'black'],
  ]);
  assert.ok(hasMove(legalMoves(oneScreen), 4, 4, 4, 7), '恰隔一子可以打');
  // 中间两子，不可打
  const twoScreen = mkState([
    [3, 9, 'K', 'red'],
    [5, 0, 'K', 'black'],
    [4, 4, 'C', 'red'],
    [4, 5, 'P', 'black'],
    [4, 6, 'P', 'black'],
    [4, 7, 'P', 'black'],
  ]);
  assert.ok(!hasMove(legalMoves(twoScreen), 4, 4, 4, 7), '隔两子不可打');
  // 炮架本身不可落子
  assert.ok(!hasMove(legalMoves(oneScreen), 4, 4, 4, 5), '炮架不可落子');
});

test('将帅照面：移开中间子造成照面为禁着', () => {
  // 双将同列 (4,9)/(4,0)，中间红车 (4,5)；车横移会造成照面
  const s = mkState([
    [4, 9, 'K', 'red'],
    [4, 0, 'K', 'black'],
    [4, 5, 'R', 'red'],
  ]);
  const moves = legalMoves(s);
  assert.ok(!hasMove(moves, 4, 5, 3, 5), '车横移会造成将帅照面，禁着');
  assert.ok(!hasMove(moves, 4, 5, 5, 5), '车横移会造成将帅照面，禁着');
  assert.ok(hasMove(moves, 4, 5, 4, 6), '车沿将帅线移动仍隔在中间，合法');
  assert.ok(hasMove(moves, 4, 5, 4, 1), '车沿线吃子方向也合法（仍在两将之间）');
});

test('将军：被将军时只能走解将的棋', () => {
  // 红车 (4,5) 将军黑将 (4,0)；黑马 (1,0) 的着法不能解将
  const s = mkState(
    [
      [4, 9, 'K', 'red'],
      [4, 0, 'K', 'black'],
      [4, 5, 'R', 'red'],
      [1, 0, 'N', 'black'],
    ],
    'black',
  );
  const moves = legalMoves(s);
  assert.ok(!hasMove(moves, 1, 0, 2, 2), '马的着法不能解将，禁着');
  assert.ok(!hasMove(moves, 1, 0, 0, 2), '马的着法不能解将，禁着');
  assert.ok(hasMove(moves, 4, 0, 3, 0), '将可平移解将');
  assert.ok(hasMove(moves, 4, 0, 5, 0), '将可平移解将');
  assert.ok(!hasMove(moves, 4, 0, 4, 1), '将不能迎向车（仍在车线攻击下）');
});

test('绝杀：无子可解将时判红胜', () => {
  // 黑将 (4,0) 被红车 (4,1) 将军；红马 (2,2) 护住 (3,0)，红马 (6,2) 护住 (5,0)，
  // 两马亦护住车所在格 (4,1)，黑将无路可逃、无子可挡
  const s = mkState(
    [
      [4, 9, 'K', 'red'],
      [4, 0, 'K', 'black'],
      [4, 1, 'R', 'red'],
      [2, 2, 'N', 'red'],
      [6, 2, 'N', 'red'],
    ],
    'black',
  );
  assert.deepEqual(legalMoves(s), []);
  const st = status({ ...s, winner: 'red', endReason: '将死' });
  assert.equal(st.phase, 'finished');
  assert.equal(st.winner, 'red');
});

test('绝杀由 applyMove 判定：红车将军成绝杀', () => {
  // 轮到红方：红车 (4,4) 走到 (4,1) 将军，成绝杀
  const s = mkState([
    [4, 9, 'K', 'red'],
    [4, 0, 'K', 'black'],
    [4, 4, 'R', 'red'],
    [2, 2, 'N', 'red'],
    [6, 2, 'N', 'red'],
  ]);
  const r = applyMove(s, { from: [4, 4], to: [4, 1] });
  assert.equal(r.events.check, true);
  assert.equal(r.state.winner, 'red');
  assert.equal(r.events.reason, '将死');
  assert.equal(status(r.state).winner, 'red');
});

test('兵卒过河：未过河只能直走，过河后可平移', () => {
  const before = mkState([
    [3, 9, 'K', 'red'],
    [5, 0, 'K', 'black'],
    [4, 6, 'P', 'red'],
  ]);
  const m1 = legalMoves(before);
  assert.ok(hasMove(m1, 4, 6, 4, 5), '未过河可直走');
  assert.ok(!hasMove(m1, 4, 6, 3, 6), '未过河不可平移');
  const after = mkState([
    [3, 9, 'K', 'red'],
    [5, 0, 'K', 'black'],
    [4, 4, 'P', 'red'],
  ]);
  const m2 = legalMoves(after);
  assert.ok(hasMove(m2, 4, 4, 4, 3), '过河后仍可直走');
  assert.ok(hasMove(m2, 4, 4, 3, 4), '过河后可平移');
  assert.ok(!hasMove(m2, 4, 4, 4, 5), '兵永不后退');
});

test('士将不出宫：士/将着法限制在九宫内', () => {
  const s = mkState([
    [4, 9, 'K', 'red'],
    [4, 0, 'K', 'black'],
    [3, 9, 'A', 'red'],
  ]);
  const moves = legalMoves(s);
  assert.ok(hasMove(moves, 3, 9, 4, 8), '士可斜走宫内');
  assert.ok(!hasMove(moves, 4, 9, 4, 8), '将上移会造成将帅照面（红士不在 4 路上挡着）');
  assert.ok(!hasMove(moves, 4, 9, 2, 9), '将不可出宫');
});

test('AI：各档返回合法着法；开局不超时', () => {
  const s = createGame();
  for (const level of [1, 2, 3]) {
    const t0 = Date.now();
    const mv = aiMove(s, level);
    const dt = Date.now() - t0;
    assert.ok(mv, `level${level} 应返回着法`);
    assert.ok(
      legalMoves(s).some(
        (m) =>
          m.from[0] === mv.from[0] && m.from[1] === mv.from[1] && m.to[0] === mv.to[0] && m.to[1] === mv.to[1],
      ),
      `level${level} 的着法必须合法`,
    );
    assert.ok(dt <= (level === 1 ? 200 : level === 2 ? 800 : 2000), `level${level} 耗时 ${dt}ms 超限`);
  }
});

test('AI 5 档：开局与中局每档返回合法着法且不超时', () => {
  // 中局：红炮二平五、黑马 8 进 7、红马二进三、黑车 9 平 8 之后
  let mid = createGame();
  for (const m of [
    { from: [1, 7], to: [4, 7] },
    { from: [7, 0], to: [6, 2] },
    { from: [1, 9], to: [2, 7] },
    { from: [8, 0], to: [7, 0] },
  ]) {
    const r = applyMove(mid, m);
    assert.equal(r.events.illegal, undefined, `中局着法 ${JSON.stringify(m)} 应合法`);
    mid = r.state;
  }
  // 耗时上限：1-2 档 200ms、3 档 800ms、4-5 档目标 2000ms（最坏不超过 3000ms）
  const limit = { 1: 200, 2: 200, 3: 800, 4: 3000, 5: 3000 };
  for (const s of [createGame(), mid]) {
    const legal = legalMoves(s);
    for (let level = 1; level <= 5; level++) {
      const t0 = Date.now();
      const mv = aiMove(s, level);
      const dt = Date.now() - t0;
      assert.ok(mv, `level${level} 应返回着法`);
      assert.ok(
        legal.some(
          (m) =>
            m.from[0] === mv.from[0] && m.from[1] === mv.from[1] &&
            m.to[0] === mv.to[0] && m.to[1] === mv.to[1],
        ),
        `level${level} 的着法必须合法：${JSON.stringify(mv)}`,
      );
      assert.ok(dt <= limit[level], `level${level} 耗时 ${dt}ms 超限（上限 ${limit[level]}ms）`);
    }
  }
});

test('AI L4/L5：一步将死时能将死', () => {
  // 红车 (4,4) 沿将帅线走到任意一格都将军成绝杀（双马封住黑将逃路）；
  // AI 走出的着法必须立即将死黑方（不指定具体一格）
  const s = mkState([
    [4, 9, 'K', 'red'],
    [4, 0, 'K', 'black'],
    [4, 4, 'R', 'red'],
    [2, 2, 'N', 'red'],
    [6, 2, 'N', 'red'],
  ]);
  for (const level of [4, 5]) {
    const mv = aiMove(s, level);
    const r = applyMove(s, mv);
    assert.equal(r.state.winner, 'red', `level${level} 应一步将死，实际走了 ${JSON.stringify(mv)}`);
    assert.equal(r.events.reason, '将死');
  }
});

test('AI L1：会随手走棋，L5 每次走同一着法', () => {
  // 开局 L1 跑 40 次：25% 随手棋，着法应不止一种；L5 无随机性，走法应确定
  const s = createGame();
  const seen = new Set();
  for (let i = 0; i < 40; i++) seen.add(JSON.stringify(aiMove(s, 1)));
  assert.ok(seen.size >= 2, `L1 40 次应走出至少两种着法，实际 ${seen.size} 种`);
  // 中局 L5 确定性（开局 L5 每次约 2 秒，用中局测）
  let mid = createGame();
  for (const m of [
    { from: [1, 7], to: [4, 7] },
    { from: [7, 0], to: [6, 2] },
    { from: [1, 9], to: [2, 7] },
    { from: [8, 0], to: [7, 0] },
  ]) {
    mid = applyMove(mid, m).state;
  }
  const first = JSON.stringify(aiMove(mid, 5));
  for (let i = 0; i < 2; i++) assert.equal(JSON.stringify(aiMove(mid, 5)), first, 'L5 走法应确定');
});

test('AI：有吃子机会时倾向吃子；着法字符串往返', () => {
  // 红炮可吃黑马（隔子），AI 应优先考虑吃子（双将不在同列，避免将帅照面干扰）
  const s = mkState([
    [3, 9, 'K', 'red'],
    [5, 0, 'K', 'black'],
    [1, 7, 'C', 'red'],
    [1, 2, 'P', 'black'],
    [1, 0, 'N', 'black'],
  ]);
  const mv = aiMove(s, 3);
  assert.deepEqual([mv.from, mv.to], [[1, 7], [1, 0]]);
  assert.equal(moveToString({ from: [1, 7], to: [1, 0] }), '1,7-1,0');
  assert.deepEqual(parseMove('1,7-1,0'), { from: [1, 7], to: [1, 0] });
  assert.equal(parseMove('x'), null);
});
