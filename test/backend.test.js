// 后端纯函数与常量测试（node:test）。
// src/util.ts 是纯 TypeScript：Node 24 的类型剥离可直接 import（无枚举/命名空间，
// 只有可擦除的类型语法）；这里只测不依赖 DurableObject 运行时的纯逻辑，
// Lobby 协议级行为由 /tmp 的本地冒烟脚本对 wrangler dev 实测覆盖。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESENCE_HEARTBEAT_MS,
  PRESENCE_TIMEOUT_MS,
  REMATCH_PROPOSAL_MS,
  RECONNECT_MS,
  applyRematchColors,
  hashesEqual,
  hostOf,
  isProposalExpired,
  normalizeName,
  normalizeRoomName,
  resolveSize,
  sha256Hex,
} from '../src/util.ts';

test('presence 心跳：15s 上报、60s 失联（与断线重连宽限一致）', () => {
  assert.equal(PRESENCE_HEARTBEAT_MS, 15_000);
  assert.equal(PRESENCE_TIMEOUT_MS, 60_000);
  assert.equal(PRESENCE_TIMEOUT_MS, RECONNECT_MS);
});

test('重开提议与重连宽限常量', () => {
  assert.equal(REMATCH_PROPOSAL_MS, 60_000);
  assert.equal(RECONNECT_MS, 60_000);
});

test('hostOf：第一个入座（名字非空）的玩家即房主', () => {
  assert.equal(hostOf([{ name: '甲' }, { name: '乙' }]), '甲');
  assert.equal(hostOf([]), undefined);
  // 名字为空的预留座不算房主
  assert.equal(hostOf([{ name: '' }, { name: '乙' }]), '乙');
  assert.equal(hostOf([{ name: '' }]), undefined);
});

test('isProposalExpired：60 秒内有效，超 60 秒作废', () => {
  const now = 1_000_000;
  assert.equal(isProposalExpired(null, now), false);
  assert.equal(isProposalExpired({ by: '甲', kind: 'postgame', at: now - 59_000 }, now), false);
  assert.equal(isProposalExpired({ by: '甲', kind: 'postgame', at: now - 60_000 }, now), false);
  assert.equal(isProposalExpired({ by: '甲', kind: 'postgame', at: now - 60_001 }, now), true);
});

test('applyRematchColors：终局后赢者执先行色（五子棋/围棋黑，象棋红）', () => {
  // 五子棋：白胜 -> 白执黑、黑执白
  const seats1 = [
    { name: '甲', color: 'black' },
    { name: '乙', color: 'white' },
  ];
  applyRematchColors('gomoku', seats1, 'white');
  assert.deepEqual(seats1.map((s) => `${s.name}:${s.color}`), ['甲:white', '乙:black']);

  // 围棋：黑胜 -> 颜色不变（赢者已是黑）
  const seats2 = [
    { name: '甲', color: 'black' },
    { name: '乙', color: 'white' },
  ];
  applyRematchColors('go', seats2, 'black');
  assert.deepEqual(seats2.map((s) => `${s.name}:${s.color}`), ['甲:black', '乙:white']);

  // 象棋：黑胜 -> 黑执红、红执黑
  const seats3 = [
    { name: '甲', color: 'red' },
    { name: '乙', color: 'black' },
  ];
  applyRematchColors('xiangqi', seats3, 'black');
  assert.deepEqual(seats3.map((s) => `${s.name}:${s.color}`), ['甲:black', '乙:red']);

  // 象棋：红胜 -> 颜色不变
  const seats4 = [
    { name: '甲', color: 'red' },
    { name: '乙', color: 'black' },
  ];
  applyRematchColors('xiangqi', seats4, 'red');
  assert.deepEqual(seats4.map((s) => `${s.name}:${s.color}`), ['甲:red', '乙:black']);
});

test('applyRematchColors：和棋 / 作废（无赢者）时换先', () => {
  const seatsDraw = [
    { name: '甲', color: 'black' },
    { name: '乙', color: 'white' },
  ];
  applyRematchColors('gomoku', seatsDraw, 'draw');
  assert.deepEqual(seatsDraw.map((s) => s.color), ['white', 'black']);

  const seatsVoid = [
    { name: '甲', color: 'red' },
    { name: '乙', color: 'black' },
  ];
  applyRematchColors('xiangqi', seatsVoid, null);
  assert.deepEqual(seatsVoid.map((s) => s.color), ['black', 'red']);
});

test('applyRematchColors：不足两人不动', () => {
  const seats = [{ name: '甲', color: 'black' }];
  applyRematchColors('gomoku', seats, 'white');
  assert.deepEqual(seats.map((s) => s.color), ['black']);
});

test('resolveSize：三棋大小校验不变', () => {
  assert.equal(resolveSize('go', 13), 13);
  assert.equal(resolveSize('go', 15), null);
  assert.equal(resolveSize('gomoku', 15), 15);
  assert.equal(resolveSize('gomoku', 19), null);
  assert.equal(resolveSize('xiangqi', 9), 9);
  assert.equal(resolveSize('xiangqi', 13), null);
  assert.equal(resolveSize('gomoku', undefined), 15);
});

test('normalizeRoomName / normalizeName：截断与默认值不变', () => {
  assert.equal(normalizeRoomName('  我的房  ', 'gomoku'), '我的房');
  assert.equal(normalizeRoomName('', 'xiangqi'), '象棋房间');
  assert.equal(normalizeRoomName('x'.repeat(30), 'go'), 'x'.repeat(24));
  assert.equal(normalizeName('  甲  '), '甲');
  assert.match(normalizeName(''), /^棋友\d{4}$/);
});

test('sha256Hex / hashesEqual：密码摘要不变', async () => {
  const h = await sha256Hex('123456');
  assert.equal(h.length, 64);
  assert.equal(await sha256Hex('123456'), h);
  assert.notEqual(await sha256Hex('654321'), h);
  assert.equal(hashesEqual(h, h), true);
  assert.equal(hashesEqual(h, '0'.repeat(64)), false);
});
