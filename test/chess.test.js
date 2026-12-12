// 国际象棋规则测试：易位、吃过路兵、升变、将死/逼和、判和规则、AI
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, legalMoves, applyMove, status, aiMove, moveToString, parseMove,
} from '../shared/chess.js';

// 用棋子表构造局面：pieces 形如 { e1: 'K', e8: 'k' }，大写白、小写黑
function mkState(pieces, options = {}) {
  const board = new Array(64).fill(null);
  for (const [sq, ch] of Object.entries(pieces)) {
    const x = sq.charCodeAt(0) - 97;
    const y = 8 - parseInt(sq[1], 10);
    board[y * 8 + x] = { t: ch.toLowerCase(), c: ch === ch.toUpperCase() ? 'white' : 'black' };
  }
  return createGame({ board, ...options });
}

function play(state, ...ucis) {
  let s = state;
  let events = null;
  for (const uci of ucis) {
    const r = applyMove(s, parseMove(uci));
    assert.ok(!r.events.illegal, `${uci} 应为合法着法`);
    s = r.state;
    events = r.events;
  }
  return { state: s, events };
}

function hasUci(moves, uci) {
  return moves.some((m) => moveToString(m) === uci);
}

test('开局：白先，20 个合法着法，对局进行中', () => {
  const s = createGame();
  assert.equal(s.turn, 'white');
  assert.equal(legalMoves(s).length, 20);
  assert.deepEqual(status(s), { phase: 'playing', winner: null, reason: '对局进行中' });
  // state 可 JSON 序列化往返
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
});

test("fool's mate：黑方将死白方", () => {
  const { state, events } = play(createGame(), 'f2f3', 'e7e5', 'g2g4', 'd8h4');
  assert.equal(events.check, true);
  assert.equal(events.winner, 'black');
  assert.equal(state.winner, 'black');
  const st = status(state);
  assert.equal(st.phase, 'finished');
  assert.equal(st.winner, 'black');
  assert.match(st.reason, /将死/);
  assert.equal(legalMoves(state).length, 0);
});

test('逼和：无合法着法且未被将军判和', () => {
  // 黑王 a8，白后 b6 封死 a7/b7/b8，白王 c6
  const s = mkState({ a8: 'k', b6: 'Q', c6: 'K' }, { turn: 'black' });
  assert.equal(legalMoves(s).length, 0);
  const st = status(s);
  assert.equal(st.phase, 'finished');
  assert.equal(st.winner, 'draw');
  assert.match(st.reason, /逼和/);
});

test('王车易位：王翼易位合法，王车各就各位且失易位权', () => {
  const s = mkState({ e1: 'K', h1: 'R', a1: 'R', e8: 'k' });
  assert.ok(hasUci(legalMoves(s), 'e1g1'));
  assert.ok(hasUci(legalMoves(s), 'e1c1'));
  const { state, events } = play(s, 'e1g1');
  assert.equal(events.castling, 'K');
  assert.deepEqual(state.board[7 * 8 + 6], { t: 'k', c: 'white' }); // 王 g1
  assert.deepEqual(state.board[7 * 8 + 5], { t: 'r', c: 'white' }); // 车 f1
  assert.equal(state.castling.whiteK, false);
  assert.equal(state.castling.whiteQ, false);
});

test('王车易位：穿越被攻击格、被将军时均不可易位', () => {
  // 黑车 f8 攻击 f1，王翼易位须穿越 f1 → 不合法；后翼不受影响
  const s1 = mkState({ e1: 'K', h1: 'R', a1: 'R', e8: 'k', f8: 'r' });
  assert.ok(!hasUci(legalMoves(s1), 'e1g1'));
  assert.ok(hasUci(legalMoves(s1), 'e1c1'));
  // 黑车 e8 沿 e 线将军白王 → 两侧均不可易位
  const s2 = mkState({ e1: 'K', h1: 'R', a1: 'R', a8: 'k', e8: 'r' });
  assert.ok(!hasUci(legalMoves(s2), 'e1g1'));
  assert.ok(!hasUci(legalMoves(s2), 'e1c1'));
});

test('王车易位：车动过或车被吃后取消资格', () => {
  const s = mkState({ e1: 'K', h1: 'R', e8: 'k' });
  const { state } = play(s, 'h1h2', 'e8e7', 'h2h1', 'e7e8');
  assert.equal(state.castling.whiteK, false);
  assert.ok(!hasUci(legalMoves(state), 'e1g1'));
  // 黑车吃掉 h1 白车 → 白方王翼易位权消失
  const s2 = mkState({ e1: 'K', h1: 'R', e8: 'k', h8: 'r' }, { turn: 'black' });
  const r = play(s2, 'h8h1');
  assert.equal(r.events.capture, true);
  assert.equal(r.state.castling.whiteK, false);
});

test('吃过路兵：双步后可吃，被吃兵移除', () => {
  const { state } = play(createGame(), 'e2e4', 'a7a6', 'e4e5', 'd7d5');
  assert.deepEqual(state.enPassant, [3, 2]); // d6
  assert.ok(hasUci(legalMoves(state), 'e5d6'));
  const r = play(state, 'e5d6');
  assert.equal(r.events.capture, true);
  assert.deepEqual(r.state.board[2 * 8 + 3], { t: 'p', c: 'white' }); // 白兵到 d6
  assert.equal(r.state.board[3 * 8 + 3], null); // d5 黑兵被吃
  assert.equal(r.state.enPassant, null);
});

test('升变：到底线生成四种着法，升后为后', () => {
  const s = mkState({ e7: 'P', e1: 'K', a8: 'k' });
  const moves = legalMoves(s).filter((m) => moveToString(m).startsWith('e7e8'));
  assert.deepEqual(moves.map(moveToString).sort(), ['e7e8b', 'e7e8n', 'e7e8q', 'e7e8r']);
  const { state, events } = play(s, 'e7e8q');
  assert.equal(events.promotion, 'q');
  assert.deepEqual(state.board[0 * 8 + 4], { t: 'q', c: 'white' });
  // 不写升变子种类的着法非法
  const bad = applyMove(s, { from: [4, 1], to: [4, 0] });
  assert.equal(bad.events.illegal, true);
  assert.equal(bad.state, s);
});

test('送将禁着：被牵制的车不能横走，只能沿牵制线走或吃攻击者', () => {
  const s = mkState({ e1: 'K', e2: 'R', e8: 'r', a8: 'k' });
  const moves = legalMoves(s);
  assert.ok(!hasUci(moves, 'e2d2'));
  assert.ok(!hasUci(moves, 'e2f2'));
  assert.ok(hasUci(moves, 'e2e5'));
  assert.ok(hasUci(moves, 'e2e8'));
});

test('parseMove / moveToString 往返与非法输入', () => {
  for (const uci of ['e2e4', 'g1f3', 'e7e8q', 'a7a8n', 'e1g1']) {
    assert.equal(moveToString(parseMove(uci)), uci);
  }
  assert.deepEqual(parseMove('E2E4'), parseMove('e2e4')); // 大小写不敏感
  assert.deepEqual(parseMove('e7e8Q').promotion, 'q');
  for (const bad of ['e9e4', 'i2e4', 'e2e', 'abcd', '', 'e2e4x', null, 42]) {
    assert.equal(parseMove(bad), null, `${bad} 应解析失败`);
  }
});

test('非法着法：返回原 state 与 illegal 标记', () => {
  const s = createGame();
  const r = applyMove(s, parseMove('e2e5'));
  assert.equal(r.events.illegal, true);
  assert.equal(r.state, s);
});

test('applyMove 不可变：原 state 不被修改', () => {
  const s = createGame();
  const snapshot = JSON.stringify(s);
  const { state } = play(s, 'e2e4');
  assert.equal(JSON.stringify(s), snapshot);
  assert.notEqual(state.board, s.board);
  assert.notEqual(state.castling, s.castling);
  assert.equal(state.turn, 'black');
  assert.deepEqual(state.enPassant, [4, 5]); // e3
});

test('三次重复判和：双马来回跳', () => {
  const { state, events } = play(
    createGame(),
    'g1f3', 'g8f6', 'f3g1', 'f6g8',
    'g1f3', 'g8f6', 'f3g1', 'f6g8',
  );
  assert.equal(events.winner, 'draw');
  assert.match(status(state).reason, /三次重复/);
});

test('50 回合规则与子力不足判和', () => {
  const s = mkState(
    { e1: 'K', e8: 'k', a1: 'R', a8: 'r' },
    { halfmove: 99 },
  );
  const { state, events } = play(s, 'a1a2'); // 非吃子非兵步，halfmove 到 100
  assert.equal(events.winner, 'draw');
  assert.match(status(state).reason, /50回合/);
  assert.equal(status(mkState({ e1: 'K', e8: 'k' })).winner, 'draw');
  assert.match(status(mkState({ e1: 'K', c1: 'B', e8: 'k' })).reason, /子力不足/);
  assert.match(status(mkState({ e1: 'K', g1: 'N', e8: 'k' })).reason, /子力不足/);
  assert.equal(status(mkState({ e1: 'K', a1: 'R', e8: 'k' })).phase, 'playing');
});

test('aiMove：各档返回合法着法', () => {
  const s = createGame();
  const legal = legalMoves(s).map(moveToString);
  for (let level = 1; level <= 5; level++) {
    const m = aiMove(s, level);
    assert.ok(m && legal.includes(moveToString(m)), `L${level} 着法应合法`);
  }
  // 终局返回 null
  const { state } = play(createGame(), 'f2f3', 'e7e5', 'g2g4', 'd8h4');
  assert.equal(aiMove(state, 5), null);
});

test('aiMove L5：一步将死（底线杀）', () => {
  // 黑王 g8 被自家兵 f7/g7/h7 堵住，白车 d1-d8 底线将死
  const s = mkState({ g1: 'K', d1: 'R', g8: 'k', f7: 'p', g7: 'p', h7: 'p' });
  const m = aiMove(s, 5);
  assert.equal(moveToString(m), 'd1d8');
  const { events } = play(s, moveToString(m));
  assert.equal(events.winner, 'white');
});

test('aiMove L5：不送后（吃免费兵优于送死）', () => {
  // 白后 d1，黑兵 d5 无保护、黑车 a5 横扫第 5 横线：Qxd5 会被车吃后
  const s = mkState({ e1: 'K', d1: 'Q', e8: 'k', d5: 'p', a5: 'r' });
  const m = aiMove(s, 5);
  assert.notEqual(moveToString(m), 'd1d5');
});
