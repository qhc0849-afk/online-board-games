// 飞行棋规则测试：确定性掷骰、起飞/吃子/安全格/同色跳/飞线/终点/AI
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, legalMoves, applyMove, status, aiMove, moveToString, parseMove,
  absoluteCell, TRACK_LENGTH, SAFE_CELLS, START_OFFSET,
} from '../shared/ludo.js';

// 直接构造局面（相对进度：-1 基地，0..50 轨道，51..55 跑道，56 终点）
function mk(over = {}) {
  return {
    ...createGame({ seed: 1 }),
    planes: { red: [-1, -1, -1, -1], yellow: [-1, -1, -1, -1] },
    ...over,
  };
}

test('初始局面：红先、待掷骰、飞机全在基地', () => {
  const s = createGame({ seed: 42 });
  assert.equal(s.turn, 'red');
  assert.equal(s.dice, null);
  assert.deepEqual(s.planes, { red: [-1, -1, -1, -1], yellow: [-1, -1, -1, -1] });
  assert.equal(s.winner, null);
  assert.deepEqual(legalMoves(s), [{ roll: true }]);
  assert.deepEqual(status(s), { phase: 'playing', winner: null, reason: '' });
  // state 可 JSON 序列化（房主广播用）
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
});

test('掷骰确定性：同 seed 同序列，点数覆盖 1..6', () => {
  const seq = (seed) => {
    let s = createGame({ seed });
    const out = [];
    for (let i = 0; i < 60; i++) {
      s = applyMove(s, { roll: true }).state;
      out.push(s.dice);
      s = { ...s, dice: null };
    }
    return out;
  };
  assert.deepEqual(seq(12345), seq(12345));
  assert.notDeepEqual(seq(12345), seq(999));
  const all = seq(7);
  assert.ok(all.every((d) => d >= 1 && d <= 6));
  assert.deepEqual([...new Set(all)].sort(), [1, 2, 3, 4, 5, 6]);
});

test('legalMoves 按阶段返回', () => {
  // 已掷非 6 且全在基地：无子可走，只能 pass
  assert.deepEqual(legalMoves(mk({ dice: 3 })), [{ pass: true }]);
  // 掷 6：四架都可起飞
  assert.deepEqual(legalMoves(mk({ dice: 6 })),
    [{ plane: 0 }, { plane: 1 }, { plane: 2 }, { plane: 3 }]);
  // 已分胜负：无着法
  assert.deepEqual(legalMoves(mk({ winner: 'red' })), []);
});

test('非 6 不能起飞，pass 后换手', () => {
  const s = mk({ dice: 3 });
  const bad = applyMove(s, { plane: 0 });
  assert.equal(bad.events.illegal, true);
  assert.equal(bad.state, s);
  const r = applyMove(s, { pass: true });
  assert.equal(r.state.turn, 'yellow');
  assert.equal(r.state.dice, null);
  assert.equal(r.events.extraTurn, false);
});

test('掷 6 起飞到进度 0，并额外再掷（turn 不变）', () => {
  const r = applyMove(mk({ dice: 6 }), { plane: 2 });
  assert.equal(r.events.illegal, undefined);
  assert.equal(r.state.planes.red[2], 0);
  assert.equal(r.state.turn, 'red');
  assert.equal(r.state.dice, null);
  assert.equal(r.events.extraTurn, true);
  assert.equal(r.events.takeoff, true);
});

test('非 6 移动后换手', () => {
  const s = mk({ dice: 3, planes: { red: [10, -1, -1, -1], yellow: [-1, -1, -1, -1] } });
  const r = applyMove(s, { plane: 0 });
  assert.equal(r.state.planes.red[0], 13);
  assert.equal(r.state.turn, 'yellow');
  assert.equal(r.events.extraTurn, false);
});

test('吃子：落点同绝对格，对方飞机回基地', () => {
  // 红进度 9 +2 = 11（绝对 11）；黄进度 37 的绝对位置也是 11
  const s = mk({ dice: 2, planes: { red: [9, -1, -1, -1], yellow: [37, -1, -1, -1] } });
  const r = applyMove(s, { plane: 0 });
  assert.equal(r.state.planes.red[0], 11);
  assert.equal(r.state.planes.yellow[0], -1);
  assert.equal(r.events.capture, true);
  assert.deepEqual(r.events.captured, [{ color: 'yellow', plane: 0 }]);
});

test('安全格不吃子', () => {
  // 红进度 11 +2 = 13（绝对 13 是安全格）；黄进度 39 的绝对位置也是 13
  assert.ok(SAFE_CELLS.includes(13));
  const s = mk({ dice: 2, planes: { red: [11, -1, -1, -1], yellow: [39, -1, -1, -1] } });
  const r = applyMove(s, { plane: 0 });
  assert.equal(r.state.planes.red[0], 13);
  assert.equal(r.state.planes.yellow[0], 39);
  assert.equal(r.events.capture, false);
});

test('同色格跳跃：落点进度为 4 的倍数再前进 4 格，跳后落点可吃子', () => {
  // 红进度 10 +2 = 12（4 的倍数）-> 跳到 16；黄进度 42 的绝对位置是 16
  const s = mk({ dice: 2, planes: { red: [10, -1, -1, -1], yellow: [42, -1, -1, -1] } });
  const r = applyMove(s, { plane: 0 });
  assert.equal(r.events.jumped, true);
  assert.equal(r.state.planes.red[0], 16);
  assert.equal(r.state.planes.yellow[0], -1);
  assert.equal(r.events.capture, true);
});

test('飞线：落点进度 18 直接飞到 30，飞线落点可吃子', () => {
  // 红进度 15 +3 = 18 -> 飞到 30（绝对 30）；黄进度 4 的绝对位置是 30
  const s = mk({ dice: 3, planes: { red: [15, -1, -1, -1], yellow: [4, -1, -1, -1] } });
  const r = applyMove(s, { plane: 0 });
  assert.equal(r.events.flew, true);
  assert.equal(r.state.planes.red[0], 30);
  assert.equal(r.state.planes.yellow[0], -1);
});

test('终点需刚好到达，超出不可走', () => {
  const s = mk({ dice: 3, planes: { red: [54, -1, -1, -1], yellow: [-1, -1, -1, -1] } });
  assert.deepEqual(legalMoves(s), [{ pass: true }]);
  assert.equal(applyMove(s, { plane: 0 }).events.illegal, true);
  const r = applyMove({ ...s, dice: 2 }, { plane: 0 });
  assert.equal(r.state.planes.red[0], 56);
  assert.equal(r.events.finishedPlane, true);
});

test('掷 6 但无子可走：pass 后仍额外再掷', () => {
  const s = mk({ dice: 6, planes: { red: [56, 56, 56, 55], yellow: [-1, -1, -1, -1] } });
  assert.deepEqual(legalMoves(s), [{ pass: true }]);
  const r = applyMove(s, { pass: true });
  assert.equal(r.state.turn, 'red');
  assert.equal(r.events.extraTurn, true);
});

test('四架全到终点获胜', () => {
  const s = mk({ dice: 2, planes: { red: [56, 56, 56, 54], yellow: [10, -1, -1, -1] } });
  const r = applyMove(s, { plane: 3 });
  assert.equal(r.state.winner, 'red');
  assert.equal(r.events.winner, 'red');
  assert.match(r.events.reason, /红方/);
  assert.equal(status(r.state).phase, 'finished');
  assert.deepEqual(legalMoves(r.state), []);
  assert.equal(aiMove(r.state, 5), null);
});

test('applyMove 不可变：入参 state 不被修改', () => {
  const s = mk({ dice: 2, planes: { red: [9, -1, -1, -1], yellow: [37, -1, -1, -1] } });
  const snapshot = JSON.stringify(s);
  const r = applyMove(s, { plane: 0 });
  assert.equal(JSON.stringify(s), snapshot);
  assert.notEqual(r.state.planes, s.planes);
  assert.notEqual(r.state.planes.red, s.planes.red);
});

test('absoluteCell 与棋盘常量', () => {
  assert.equal(TRACK_LENGTH, 52);
  assert.deepEqual(SAFE_CELLS, [0, 8, 13, 21, 26, 34, 39, 47]);
  assert.deepEqual(START_OFFSET, { red: 0, yellow: 26 });
  assert.equal(absoluteCell('red', 0), 0);
  assert.equal(absoluteCell('red', 50), 50);
  assert.equal(absoluteCell('yellow', 0), 26);
  assert.equal(absoluteCell('yellow', 30), 4);
  assert.equal(absoluteCell('red', -1), null);
  assert.equal(absoluteCell('red', 51), null);
  assert.equal(absoluteCell('yellow', 56), null);
});

test('moveToString / parseMove', () => {
  assert.equal(moveToString({ roll: true }), '掷骰');
  assert.equal(moveToString({ pass: true }), '跳过');
  assert.equal(moveToString({ plane: 0 }), '飞机1');
  assert.equal(moveToString({ plane: 3 }), '飞机4');
  assert.deepEqual(parseMove('roll'), { roll: true });
  assert.deepEqual(parseMove('掷骰'), { roll: true });
  assert.deepEqual(parseMove('pass'), { pass: true });
  assert.deepEqual(parseMove('跳过'), { pass: true });
  assert.deepEqual(parseMove('plane:2'), { plane: 2 });
  assert.deepEqual(parseMove('飞机3'), { plane: 2 });
  assert.equal(parseMove('plane:4'), null);
  assert.equal(parseMove('飞机5'), null);
  assert.equal(parseMove('hello'), null);
  assert.equal(parseMove(42), null);
});

test('aiMove：待掷骰返回 roll，无子可走返回 pass，各档着法合法', () => {
  assert.deepEqual(aiMove(createGame({ seed: 1 }), 3), { roll: true });
  assert.deepEqual(aiMove(mk({ dice: 3 }), 3), { pass: true });
  const s = mk({ dice: 6, planes: { red: [10, 20, -1, 40], yellow: [-1, -1, -1, -1] } });
  const legal = legalMoves(s).map((m) => JSON.stringify(m));
  for (let lv = 1; lv <= 5; lv++) {
    assert.ok(legal.includes(JSON.stringify(aiMove(s, lv))), `L${lv} 着法应合法`);
  }
});

test('aiMove 高档优先吃子', () => {
  // 飞机1（进度 9+2=11）可吃黄进度 37；飞机2（20+2=22）只是推进
  const s = mk({ dice: 2, planes: { red: [9, 20, -1, -1], yellow: [37, -1, -1, -1] } });
  assert.deepEqual(aiMove(s, 4), { plane: 0 });
  assert.deepEqual(aiMove(s, 5), { plane: 0 });
});

test('AI 对 AI 整局能分出胜负', () => {
  let s = createGame({ seed: 20261212 });
  for (let step = 0; step < 20000 && !s.winner; step++) {
    const m = aiMove(s, s.turn === 'red' ? 3 : 3);
    const r = applyMove(s, m);
    assert.equal(r.events.illegal, undefined, `第 ${step} 步着法应合法`);
    s = r.state;
  }
  assert.ok(s.winner === 'red' || s.winner === 'yellow', `应分出胜负，实际 winner=${s.winner}`);
});
