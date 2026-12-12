// 井字棋规则测试：三连胜负、满盘和棋、winLine、着法解析、AI 档位
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, legalMoves, applyMove, status, aiMove, moveToString, parseMove } from '../shared/tictactoe.js';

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

// 固定种子伪随机（mulberry32），保证随机对手测试稳定可复现
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('初始局面：黑先行，9 个合法着法', () => {
  const s = createGame();
  assert.equal(s.size, 3);
  assert.equal(s.turn, 'black');
  assert.equal(s.moveCount, 0);
  assert.equal(s.winner, null);
  assert.equal(s.winLine, null);
  assert.equal(s.lastMove, null);
  assert.deepEqual(s.board, new Array(9).fill(0));
  assert.equal(legalMoves(s).length, 9);
  assert.deepEqual(status(s), { phase: 'playing', winner: null, reason: '对局进行中' });
  // state 可 JSON 序列化往返
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
});

test('横向三连：黑方获胜，winLine 正确', () => {
  // 黑走上行 A1 B1 C1，白走中行
  const s = play([
    { x: 0, y: 0 }, { x: 0, y: 1 },
    { x: 1, y: 0 }, { x: 1, y: 1 },
    { x: 2, y: 0 },
  ]);
  assert.equal(s.winner, 'black');
  assert.deepEqual(s.winLine, [[0, 0], [1, 0], [2, 0]]);
  assert.deepEqual(status(s), { phase: 'finished', winner: 'black', reason: '黑方三连获胜' });
  assert.deepEqual(legalMoves(s), []);
  assert.deepEqual(s.lastMove, { x: 2, y: 0 });
});

test('斜线三连：白方获胜，winLine 正确', () => {
  // 黑走边路凑不齐，白走主对角线
  const s = play([
    { x: 1, y: 0 }, { x: 0, y: 0 },
    { x: 2, y: 0 }, { x: 1, y: 1 },
    { x: 0, y: 2 }, { x: 2, y: 2 },
  ]);
  assert.equal(s.winner, 'white');
  assert.deepEqual(s.winLine, [[0, 0], [1, 1], [2, 2]]);
  assert.equal(status(s).winner, 'white');
});

test('竖向三连与反斜线 winLine', () => {
  const col = play([
    { x: 1, y: 0 }, { x: 0, y: 0 },
    { x: 1, y: 1 }, { x: 0, y: 1 },
    { x: 1, y: 2 },
  ]);
  assert.equal(col.winner, 'black');
  assert.deepEqual(col.winLine, [[1, 0], [1, 1], [1, 2]]);

  const anti = play([
    { x: 2, y: 0 }, { x: 0, y: 0 },
    { x: 1, y: 1 }, { x: 1, y: 0 },
    { x: 0, y: 2 },
  ]);
  assert.equal(anti.winner, 'black');
  assert.deepEqual(anti.winLine, [[2, 0], [1, 1], [0, 2]]);
});

test('满盘和棋', () => {
  // × ○ × / × ○ ○ / ○ × ×，无三连
  const s = play([
    { x: 0, y: 0 }, { x: 1, y: 0 },
    { x: 2, y: 0 }, { x: 1, y: 1 },
    { x: 0, y: 1 }, { x: 2, y: 1 },
    { x: 1, y: 2 }, { x: 0, y: 2 },
    { x: 2, y: 2 },
  ]);
  assert.equal(s.winner, 'draw');
  assert.equal(s.winLine, null);
  assert.deepEqual(status(s), { phase: 'finished', winner: 'draw', reason: '棋盘下满，和棋' });
  assert.deepEqual(legalMoves(s), []);
});

test('events 带 winner 与 winLine', () => {
  let s = play([
    { x: 0, y: 0 }, { x: 0, y: 1 },
    { x: 1, y: 0 }, { x: 1, y: 1 },
  ]);
  const r = applyMove(s, { x: 2, y: 0 });
  assert.equal(r.events.winner, 'black');
  assert.deepEqual(r.events.winLine, [[0, 0], [1, 0], [2, 0]]);
  s = r.state;
  assert.equal(s.winner, 'black');
});

test('applyMove 不可变：入参 state 与 board 不被修改', () => {
  const s0 = createGame();
  const boardCopy = s0.board.slice();
  const r = applyMove(s0, { x: 1, y: 1 });
  assert.notEqual(r.state, s0);
  assert.notEqual(r.state.board, s0.board);
  assert.deepEqual(s0.board, boardCopy);
  assert.equal(s0.moveCount, 0);
  assert.equal(s0.turn, 'black');
  assert.equal(r.state.board[4], 1);
  assert.equal(r.state.turn, 'white');
});

test('非法着法：占位/越界/终局后落子', () => {
  const s = play([{ x: 1, y: 1 }]);
  const occupied = applyMove(s, { x: 1, y: 1 });
  assert.equal(occupied.events.illegal, true);
  assert.equal(occupied.state, s);
  assert.equal(applyMove(s, { x: 3, y: 0 }).events.illegal, true);
  assert.equal(applyMove(s, { x: 0, y: -1 }).events.illegal, true);
  assert.equal(applyMove(s, null).events.illegal, true);

  const finished = play([
    { x: 0, y: 0 }, { x: 0, y: 1 },
    { x: 1, y: 0 }, { x: 1, y: 1 },
    { x: 2, y: 0 },
  ]);
  assert.equal(applyMove(finished, { x: 2, y: 2 }).events.illegal, true);
  assert.equal(aiMove(finished, 5), null);
});

test('moveToString / parseMove 往返', () => {
  for (let y = 0; y < 3; y++) {
    for (let x = 0; x < 3; x++) {
      assert.deepEqual(parseMove(moveToString({ x, y })), { x, y });
    }
  }
  assert.equal(moveToString({ x: 1, y: 1 }), 'B2');
  assert.equal(moveToString({ x: 0, y: 0 }), 'A1');
  assert.equal(moveToString({ x: 2, y: 2 }), 'C3');
  assert.deepEqual(parseMove('b2'), { x: 1, y: 1 }); // 大小写不敏感
  assert.deepEqual(parseMove(' 2,0 '), { x: 2, y: 0 }); // 坐标形式
  assert.equal(parseMove('D1'), null);
  assert.equal(parseMove('A4'), null);
  assert.equal(parseMove('A0'), null);
  assert.equal(parseMove('3,0'), null);
  assert.equal(parseMove(''), null);
  assert.equal(parseMove(null), null);
  assert.equal(moveToString(null), '');
});

test('L3 一层攻防：能赢就赢、能堵就堵', () => {
  // 黑 A1 B1 已二连，轮到黑：应走 C1 获胜
  const winState = play([
    { x: 0, y: 0 }, { x: 0, y: 1 },
    { x: 1, y: 0 }, { x: 1, y: 1 },
  ]);
  assert.deepEqual(aiMove(winState, 3), { x: 2, y: 0 });
  assert.deepEqual(aiMove(winState, 5), { x: 2, y: 0 });

  // 白 A2 B2 已二连，轮到黑且黑无立即胜：L3 应堵 C2
  const blockState = play([
    { x: 0, y: 0 }, { x: 0, y: 1 },
    { x: 2, y: 2 }, { x: 1, y: 1 },
  ]);
  assert.deepEqual(aiMove(blockState, 3), { x: 2, y: 1 });
});

test('各档位都返回合法着法', () => {
  const s = play([{ x: 1, y: 1 }, { x: 0, y: 0 }]);
  const legal = legalMoves(s);
  for (let level = 1; level <= 5; level++) {
    for (let i = 0; i < 30; i++) {
      const m = aiMove(s, level);
      assert.ok(
        legal.some((l) => l.x === m.x && l.y === m.y),
        `L${level} 着法 ${JSON.stringify(m)} 应合法`,
      );
    }
  }
});

test('L5 对随机对手 200 局不败（黑白各 200 局，固定种子）', () => {
  for (const aiColor of ['black', 'white']) {
    const rand = mulberry32(aiColor === 'black' ? 20261212 : 987654321);
    let wins = 0;
    let draws = 0;
    for (let game = 0; game < 200; game++) {
      let s = createGame();
      while (!s.winner) {
        let move;
        if (s.turn === aiColor) {
          move = aiMove(s, 5);
        } else {
          const moves = legalMoves(s);
          move = moves[(rand() * moves.length) | 0];
        }
        const r = applyMove(s, move);
        assert.equal(r.events.illegal, undefined);
        s = r.state;
      }
      assert.notEqual(
        s.winner,
        aiColor === 'black' ? 'white' : 'black',
        `L5 执${aiColor} 不应输，第 ${game} 局`,
      );
      if (s.winner === aiColor) wins++;
      else draws++;
    }
    // 完美井字棋对随机对手应赢下多数局（ sanity check，防 aiMove 退化成乱走）
    assert.ok(wins > 100, `L5 执${aiColor} 应赢多数局，实际胜 ${wins} 和 ${draws}`);
  }
});

test('L5 对 L5 必然和棋', () => {
  for (let game = 0; game < 20; game++) {
    let s = createGame();
    while (!s.winner) {
      s = applyMove(s, aiMove(s, 5)).state;
    }
    assert.equal(s.winner, 'draw');
  }
});
