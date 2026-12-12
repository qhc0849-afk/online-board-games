// 中国跳棋（六角星）规则测试：棋盘几何、单步/跳跃/连跳、营地限制、
// 胜利判定、着法解析、AI 档位
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, legalMoves, applyMove, status, aiMove,
  moveToString, parseMove, BOARD_CELLS, HOME_WHITE, HOME_BLACK, isCell,
} from '../shared/checkers.js';

const key = ([q, r]) => `${q},${r}`;
const pathStr = (m) => m.path.map(key).join('>');
const hasMove = (moves, str) => moves.some((m) => pathStr(m) === str);

// 摆残局：pieces 缺省的一方为空
function setup(black, white, turn = 'black') {
  return createGame({ pieces: { black, white }, turn });
}

test('棋盘几何：121 格、两营地各 10 格且不重叠', () => {
  assert.equal(BOARD_CELLS.length, 121);
  assert.equal(new Set(BOARD_CELLS.map(key)).size, 121);
  assert.equal(HOME_WHITE.length, 10);
  assert.equal(HOME_BLACK.length, 10);
  const whiteKeys = new Set(HOME_WHITE.map(key));
  assert.ok(HOME_BLACK.every((c) => !whiteKeys.has(key(c))));
  // 营地尖格与边缘
  assert.ok(whiteKeys.has('4,-8') && whiteKeys.has('1,-5'));
  assert.ok(new Set(HOME_BLACK.map(key)).has('-4,8'));
  assert.ok(isCell(0, 0) && isCell(4, -8) && isCell(-4, 8));
  assert.ok(!isCell(5, 0) && !isCell(0, 9) && !isCell(0, -9));
});

test('初始局面：双方各 10 子在营地，黑先行，着法全是黑子', () => {
  const s = createGame();
  assert.equal(s.turn, 'black');
  assert.equal(s.pieces.black.length, 10);
  assert.equal(s.pieces.white.length, 10);
  assert.deepEqual(
    new Set(s.pieces.black.map(key)),
    new Set(HOME_BLACK.map(key)),
  );
  assert.deepEqual(
    new Set(s.pieces.white.map(key)),
    new Set(HOME_WHITE.map(key)),
  );
  const moves = legalMoves(s);
  assert.ok(moves.length > 0);
  const blackKeys = new Set(s.pieces.black.map(key));
  assert.ok(moves.every((m) => blackKeys.has(key(m.path[0]))));
  assert.equal(status(s).over, false);
  assert.equal(status(s).winner, null);
});

test('单步：移到相邻空位合法，events.jumps 为 0，轮次交换', () => {
  const s = setup([[0, 0]], [[4, -8]]);
  assert.ok(hasMove(legalMoves(s), '0,0>1,0'));
  const { state, events } = applyMove(s, { path: [[0, 0], [1, 0]] });
  assert.equal(events.illegal, undefined);
  assert.equal(events.jumps, 0);
  assert.equal(events.capture, false);
  assert.deepEqual(state.pieces.black, [[1, 0]]);
  assert.equal(state.turn, 'white');
  assert.equal(state.moveCount, 1);
  assert.deepEqual(state.lastMove, { path: [[0, 0], [1, 0]], color: 'black' });
});

test('跳跃：隔子跳到其后空位合法（隔对方子或己子均可）', () => {
  const s = setup([[0, 0]], [[1, 0]]);
  assert.ok(hasMove(legalMoves(s), '0,0>2,0'));
  const r1 = applyMove(s, { path: [[0, 0], [2, 0]] });
  assert.equal(r1.events.illegal, undefined);
  assert.equal(r1.events.jumps, 1);
  assert.deepEqual(r1.state.pieces.white, [[1, 0]]); // 不吃子

  const s2 = setup([[0, 0], [1, 0]], [[4, -8]]);
  assert.ok(hasMove(legalMoves(s2), '0,0>2,0'));
});

test('连跳：两跳合法，中途停也合法', () => {
  const s = setup([[0, 0]], [[1, 0], [3, 0]]);
  const moves = legalMoves(s);
  assert.ok(hasMove(moves, '0,0>2,0'));
  assert.ok(hasMove(moves, '0,0>2,0>4,0'));
  const { state, events } = applyMove(s, { path: [[0, 0], [2, 0], [4, 0]] });
  assert.equal(events.illegal, undefined);
  assert.equal(events.jumps, 2);
  assert.deepEqual(state.pieces.black, [[4, 0]]);
});

test('非法：落点被占、隔空跳、单步后继续走', () => {
  const s = setup([[0, 0]], [[1, 0]]);
  assert.equal(applyMove(s, { path: [[0, 0], [1, 0]] }).events.illegal, true);

  const s2 = setup([[0, 0]], [[4, -8]]);
  assert.equal(applyMove(s2, { path: [[0, 0], [2, 0]] }).events.illegal, true);

  // 第一步单步则不能再走第二步
  assert.equal(
    applyMove(s2, { path: [[0, 0], [1, 0], [2, 0]] }).events.illegal,
    true,
  );
  // 跳跃与单步混走也不行
  const s3 = setup([[0, 0]], [[1, 0]]);
  assert.equal(
    applyMove(s3, { path: [[0, 0], [2, 0], [3, 0]] }).events.illegal,
    true,
  );
});

test('非法：走对方子、起点无子、路径出棋盘', () => {
  const s = setup([[0, 0]], [[2, 0]]);
  assert.equal(applyMove(s, { path: [[2, 0], [3, 0]] }).events.illegal, true);
  assert.equal(applyMove(s, { path: [[-1, 0], [0, 0]] }).events.illegal, true);
  assert.equal(applyMove(s, { path: [[0, 0], [0, 9]] }).events.illegal, true);
  assert.equal(applyMove(s, { path: [[0, 0]] }).events.illegal, true);
  assert.equal(applyMove(s, null).events.illegal, true);
});

test('连跳不能重复落回已访问格（防环）', () => {
  // 围成一圈的梯子：0,0 -> 2,0 -> 2,-2 -> 0,-2 -> 回 0,0 应非法
  const s = setup([[0, 0]], [[1, 0], [2, -1], [1, -2], [0, -1]]);
  assert.ok(hasMove(legalMoves(s), '0,0>2,0>2,-2>0,-2'));
  assert.equal(
    applyMove(s, { path: [[0, 0], [2, 0], [2, -2], [0, -2], [0, 0]] })
      .events.illegal,
    true,
  );
  assert.ok(!legalMoves(s).some((m) => key(m.path[m.path.length - 1]) === '0,0'
    && key(m.path[0]) === '0,0'));
});

test('已进对方营地的子不能移出营地，营地内可移动', () => {
  // 黑子在白营地边缘 (1,-5)，(1,-4) 是营地外中央格
  const s = setup([[1, -5]], [[-4, 8]]);
  assert.equal(applyMove(s, { path: [[1, -5], [1, -4]] }).events.illegal, true);
  const moves = legalMoves(s);
  const homeKeys = new Set(HOME_WHITE.map(key));
  assert.ok(moves.length > 0);
  assert.ok(moves.every((m) => m.path.every((pt) => homeKeys.has(key(pt)))));
  const { events } = applyMove(s, { path: [[1, -5], [2, -5]] });
  assert.equal(events.illegal, undefined);
});

test('胜利：黑 9 子已在白营地，最后 1 子一步进入获胜', () => {
  const inCamp = HOME_WHITE.filter(([q, r]) => !(q === 1 && r === -5));
  const white = [];
  for (let q = -4; q <= 0; q++) white.push([q, 4], [q, 3]);
  const s = setup([...inCamp, [0, -4]], white);
  assert.equal(status(s).over, false);
  const { state, events } = applyMove(s, { path: [[0, -4], [1, -5]] });
  assert.equal(events.illegal, undefined);
  assert.equal(events.winner, 'black');
  assert.equal(state.winner, 'black');
  assert.match(events.reason, /黑方十子全部到达对方营地/);
  const st = status(state);
  assert.equal(st.over, true);
  assert.equal(st.winner, 'black');
  // 终局后无合法着法、再走非法
  assert.deepEqual(legalMoves(state), []);
  assert.equal(
    applyMove(state, { path: [[1, -5], [2, -5]] }).events.illegal,
    true,
  );
  assert.equal(aiMove(state, 5), null);
});

test('applyMove 不可变，state 可 JSON 往返', () => {
  const s = createGame();
  const snapshot = JSON.stringify(s);
  const move = legalMoves(s)[0];
  const { state } = applyMove(s, move);
  assert.equal(JSON.stringify(s), snapshot);
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
  // 非法着法返回原 state 本身
  const bad = applyMove(s, { path: [[0, 0], [1, 0]] });
  assert.equal(bad.state, s);
});

test('moveToString / parseMove 往返与非法输入', () => {
  const move = { path: [[-1, 5], [-1, 4], [-1, 2]] };
  assert.equal(moveToString(move), '-1,5>-1,4>-1,2');
  assert.deepEqual(parseMove('-1,5>-1,4>-1,2'), move);
  assert.deepEqual(parseMove(' -4,8 > -4,7 '), { path: [[-4, 8], [-4, 7]] });
  assert.equal(parseMove(''), null);
  assert.equal(parseMove('abc'), null);
  assert.equal(parseMove('0,0'), null);
  assert.equal(parseMove('0,0>'), null);
  assert.equal(parseMove('0;0>1;0'), null);
  assert.equal(parseMove('0,0>9,9'), null); // 出棋盘
  assert.equal(parseMove(null), null);
  assert.equal(moveToString(null), '');
});

test('createGame options 可覆盖摆残局与先行方', () => {
  const s = setup([[0, 0]], [[1, 0]], 'white');
  assert.equal(s.turn, 'white');
  assert.deepEqual(s.pieces.black, [[0, 0]]);
  // 改动入参不影响 state（深拷贝）
  const pieces = { black: [[0, 0]], white: [[1, 0]] };
  const s2 = createGame({ pieces });
  pieces.black[0][0] = 3;
  assert.deepEqual(s2.pieces.black, [[0, 0]]);
});

test('aiMove 各档返回合法着法', () => {
  const s = createGame();
  const legal = new Set(legalMoves(s).map(pathStr));
  for (let level = 1; level <= 5; level++) {
    const mv = aiMove(s, level);
    assert.ok(mv && legal.has(pathStr(mv)), `L${level} 着法应合法`);
  }
  // 中盘局面（双方各走若干随机步后）各档仍合法
  let mid = createGame();
  for (let i = 0; i < 30 && !mid.winner; i++) {
    mid = applyMove(mid, aiMove(mid, 1)).state;
  }
  const legalMid = new Set(legalMoves(mid).map(pathStr));
  for (let level = 1; level <= 5; level++) {
    const mv = aiMove(mid, level);
    assert.ok(mv && legalMid.has(pathStr(mv)), `中盘 L${level} 着法应合法`);
  }
});

// 总进度：各子到目标营地最近格的距离之和（越小越领先）
function totalDist(state, color) {
  const home = color === 'black' ? HOME_WHITE : HOME_BLACK;
  let sum = 0;
  for (const [q, r] of state.pieces[color]) {
    let best = Infinity;
    for (const [hq, hr] of home) {
      const dq = q - hq;
      const dr = r - hr;
      const d = (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
      if (d < best) best = d;
    }
    sum += best;
  }
  return sum;
}

test('L5 对 L1 对弈：L5 获胜或进度明显领先', () => {
  let s = createGame();
  for (let i = 0; i < 300 && !s.winner; i++) {
    const level = s.turn === 'black' ? 5 : 1;
    const mv = aiMove(s, level);
    assert.ok(mv, 'AI 应有着法');
    const { state, events } = applyMove(s, mv);
    assert.equal(events.illegal, undefined);
    s = state;
  }
  assert.ok(
    s.winner === 'black' || totalDist(s, 'black') < totalDist(s, 'white'),
    `L5 应获胜或领先（winner=${s.winner}, 黑距=${totalDist(s, 'black')}, 白距=${totalDist(s, 'white')}）`,
  );
});
