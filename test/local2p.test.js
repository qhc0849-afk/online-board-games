// local2p.test.js —— 本地双人对战（2027-01-02）：七种棋同机轮流 + 世界棋局双势力
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as gomoku from '../shared/gomoku.js';
import * as xiangqi from '../shared/xiangqi.js';
import * as go from '../shared/go.js';
import * as tictactoe from '../shared/tictactoe.js';
import * as chess from '../shared/chess.js';
import * as checkers from '../shared/checkers.js';
import * as ludo from '../shared/ludo.js';
import { createWorldGame, advanceMonths } from '../shared/world.js';

const turn = (st) => st.turn || st.current;

test('本地双人：七种棋轮流落子回合交替', () => {
  for (const [name, mod, opts] of [
    ['gomoku', gomoku, { size: 15 }], ['xiangqi', xiangqi, {}],
    ['go', go, { size: 9 }], ['tictactoe', tictactoe, {}],
    ['chess', chess, {}], ['checkers', checkers, {}],
  ]) {
    let st = mod.createGame(opts);
    const first = turn(st);
    assert.ok(first, name + ' 先手');
    for (let i = 0; i < 4; i++) {
      const moves = mod.legalMoves(st);
      assert.ok(moves.length, name + ' 有合法着法');
      const before = turn(st);
      st = mod.applyMove(st, moves[0]).state;
      assert.notEqual(turn(st), before, name + ' 回合交替');
    }
  }
  // 飞行棋：掷骰/移子/过回合循环能推进
  let st = ludo.createGame({});
  for (let i = 0; i < 40 && ludo.status(st).phase !== 'finished'; i++) {
    const moves = ludo.legalMoves(st);
    assert.ok(moves.length, 'ludo 有合法着法');
    st = ludo.applyMove(st, moves[0]).state;
  }
});

test('本地双人：井字棋完整对局分胜负、围棋双停结算', () => {
  let st = tictactoe.createGame({});
  for (const m of [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }]) {
    st = tictactoe.applyMove(st, m).state;
  }
  assert.equal(tictactoe.status(st).phase, 'finished');
  assert.equal(tictactoe.status(st).winner, 'black');
  let g = go.createGame({ size: 9 });
  g = go.applyMove(g, { x: 4, y: 4 }).state;
  g = go.applyMove(g, { pass: true }).state;
  g = go.applyMove(g, { pass: true }).state;
  assert.equal(go.status(g).phase, 'finished');
});

test('世界棋局本地双人：两名真人势力不被 AI 操控', () => {
  const st = createWorldGame({ player: 'china', humans: ['china', 'usa'], level: 2, seed: 42 });
  assert.deepEqual(st.humans, ['china', 'usa']);
  const thinkBefore = { ...st.nextThink };
  const out = advanceMonths(st, 6);
  // AI 思考会推进 nextThink；真人势力 nextThink 不变 = 未被 AI 操控
  assert.equal(out.state.nextThink.china, thinkBefore.china);
  assert.equal(out.state.nextThink.usa, thinkBefore.usa);
});

test('本地双人入口与接线存在', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.equal((html.match(/data-action="local"/g) || []).length, 7);
  assert.ok(html.includes('data-action="world-local"'));
  assert.ok(html.includes('id="btn-flip"'));
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  for (const needle of ['startLocalGame', 'openLocalSettingsModal', "session.mode === 'local'", 'openWorld(true)']) {
    assert.ok(app.includes(needle), needle);
  }
  const boards = readFileSync(new URL('../public/boards.js', import.meta.url), 'utf8');
  assert.ok(boards.includes('meta.flip'));
});
