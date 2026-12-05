// 房主引擎（public/room-host.js）与 MQTT 频道（public/mqtt-room.js）测试（node:test）。
// 引擎是纯逻辑：用 shared/* 的真实棋类规则跑完整对局流程（分座、落子校验、
// 认输、重开、离开、断线判负、提议过期），覆盖旧 Room DO 的全部行为。
// 频道用注入的 fake mqtt 库测连接/订阅/发布/回显过滤/节点 fallback。
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHostEngine, applyRematchColors, hostOf } from '../public/room-host.js';
import { RoomChannel, MQTT_BROKER_CN, MQTT_BROKER_GLOBAL } from '../public/mqtt-room.js';
import * as gomoku from '../shared/gomoku.js';
import * as go from '../shared/go.js';
import * as xiangqi from '../shared/xiangqi.js';

const GOMOKU_MOD = {
  createGame: gomoku.createGame,
  legalMoves: gomoku.legalMoves,
  applyMove: gomoku.applyMove,
  status: gomoku.status,
};
const GO_MOD = {
  createGame: go.createGame,
  legalMoves: go.legalMoves,
  applyMove: go.applyMove,
  status: go.status,
};
const XIANGQI_MOD = {
  createGame: xiangqi.createGame,
  legalMoves: xiangqi.legalMoves,
  applyMove: xiangqi.applyMove,
  status: xiangqi.status,
};

function gomokuEngine(opts = {}) {
  return createHostEngine({
    game: 'gomoku',
    size: 15,
    mod: GOMOKU_MOD,
    roomId: 'room-1',
    code: '123456',
    name: '测试房',
    now: () => 1_000_000,
    ...opts,
  });
}

/** 两个玩家入座（甲黑、乙白），返回引擎 */
function seatedEngine(opts = {}) {
  const engine = gomokuEngine(opts);
  engine.seatPlayer('甲');
  engine.seatPlayer('乙');
  return engine;
}

test('分座：先入座者黑、后入座者白，第三人观战', () => {
  const engine = gomokuEngine();
  const a = engine.seatPlayer('甲');
  assert.equal(a.color, 'black');
  assert.equal(a.spectating, false);
  const b = engine.seatPlayer('乙');
  assert.equal(b.color, 'white');
  const c = engine.seatPlayer('丙');
  assert.equal(c.color, null);
  assert.equal(c.spectating, true);
  // seatPlayer 广播 state + players；state 里能看到三人（两座 + 一观战）
  const stateMsg = a.outgoing.find((m) => m.t === 'state');
  assert.equal(stateMsg.room.players.length, 1);
  const cState = c.outgoing.find((m) => m.t === 'state');
  assert.equal(cState.room.players.length, 3);
  assert.equal(cState.room.host, '甲');
});

test('分座：匹配预留座位按 join 顺序认领（等得久的一方先行）', () => {
  const engine = gomokuEngine({
    seats: [
      { name: '先', color: 'black' },
      { name: '后', color: 'white' },
    ],
  });
  // 后到的先 hello：仍按预留颜色认领，不抢先行色
  const b = engine.seatPlayer('后');
  assert.equal(b.color, 'white');
  const a = engine.seatPlayer('先');
  assert.equal(a.color, 'black');
  assert.equal(engine.getStateMessage().room.host, '先');
});

test('落子：轮到谁才能走，非法着法拒绝，合法着法广播 + move_ack', () => {
  const engine = seatedEngine();
  // 乙（白）抢先走：拒绝
  const early = engine.handleRequest('乙', { t: 'move', move: { x: 7, y: 7 }, seq: 1 });
  assert.deepEqual(early, [{ t: 'move_ack', seq: 1, ok: false, msg: '还没轮到你' }]);
  // 甲走非法点（已占用的点）：先下一手，再重复下同一手
  const ok1 = engine.handleRequest('甲', { t: 'move', move: { x: 7, y: 7 }, seq: 1 });
  assert.equal(ok1.find((m) => m.t === 'move_ack').ok, true);
  assert.equal(ok1.find((m) => m.t === 'move').by, 'black');
  const dup = engine.handleRequest('乙', { t: 'move', move: { x: 7, y: 7 }, seq: 1 });
  assert.equal(dup.find((m) => m.t === 'move_ack').ok, false);
  // 观战者不能走棋
  engine.seatPlayer('丙');
  const spec = engine.handleRequest('丙', { t: 'move', move: { x: 0, y: 0 }, seq: 1 });
  assert.equal(spec.find((m) => m.t === 'move_ack').ok, false);
});

test('落子：五连即终局，广播 gameover；终局后不能再走', () => {
  const engine = seatedEngine();
  // 甲：(7,7)(8,7)(9,7)(10,7)(11,7)；乙陪走 (0,0)(0,1)(0,2)(0,3)
  const black = [[7, 7], [8, 7], [9, 7], [10, 7], [11, 7]];
  const white = [[0, 0], [0, 1], [0, 2], [0, 3]];
  let out;
  for (let i = 0; i < 5; i++) {
    out = engine.handleRequest('甲', { t: 'move', move: { x: black[i][0], y: black[i][1] }, seq: i + 1 });
    if (i < 4) {
      engine.handleRequest('乙', { t: 'move', move: { x: white[i][0], y: white[i][1] }, seq: i + 1 });
    }
  }
  const over = out.find((m) => m.t === 'gameover');
  assert.ok(over);
  assert.equal(over.winner, 'black');
  const after = engine.handleRequest('乙', { t: 'move', move: { x: 1, y: 1 }, seq: 9 });
  assert.equal(after.find((m) => m.t === 'move_ack').ok, false);
});

test('聊天：广播带名字与时间戳，空消息忽略，超长截断到 200 字', () => {
  const engine = seatedEngine();
  const out = engine.handleRequest('甲', { t: 'chat', text: '你好' });
  const chat = out.find((m) => m.t === 'chat');
  assert.equal(chat.name, '甲');
  assert.equal(chat.text, '你好');
  assert.equal(typeof chat.ts, 'number');
  assert.equal(engine.handleRequest('甲', { t: 'chat', text: '   ' }).length, 0);
  const long = engine.handleRequest('甲', { t: 'chat', text: 'x'.repeat(300) });
  assert.equal(long.find((m) => m.t === 'chat').text.length, 200);
});

test('认输：对手胜，广播 system + gameover；观战者不能认输', () => {
  const engine = seatedEngine();
  engine.seatPlayer('丙');
  const spec = engine.handleRequest('丙', { t: 'resign' });
  assert.equal(spec[0].t, 'error');
  const out = engine.handleRequest('甲', { t: 'resign' });
  const over = out.find((m) => m.t === 'gameover');
  assert.equal(over.winner, 'white');
  assert.match(over.reason, /认输/);
});

test('重开：终局后提议 -> 同意 -> 新局赢者先行；拒绝 -> 留在原局', () => {
  const engine = seatedEngine();
  engine.handleRequest('甲', { t: 'resign' }); // 乙胜（白）
  const propose = engine.handleRequest('甲', { t: 'rematch_propose' });
  assert.equal(propose.find((m) => m.t === 'rematch_proposed').kind, 'postgame');
  const decline = engine.handleRequest('乙', { t: 'rematch_decline' });
  assert.equal(decline.find((m) => m.t === 'rematch_declined').by, '乙');
  engine.handleRequest('甲', { t: 'rematch_propose' });
  const accept = engine.handleRequest('乙', { t: 'rematch_accept' });
  assert.ok(accept.find((m) => m.t === 'rematch_accepted'));
  const state = accept.find((m) => m.t === 'state');
  // 乙是上一局赢者（白），新局赢者执黑：乙变黑、甲变白
  const seats = Object.fromEntries(state.room.players.map((p) => [p.name, p.color]));
  assert.equal(seats['乙'], 'black');
  assert.equal(seats['甲'], 'white');
  assert.equal(state.room.history.length, 0);
  assert.equal(state.room.status.phase, 'playing');
});

test('重开：对局中只有房主能提议；非房主提议被拒绝', () => {
  const engine = seatedEngine();
  const byGuest = engine.handleRequest('乙', { t: 'rematch_propose' });
  assert.equal(byGuest[0].t, 'error');
  assert.match(byGuest[0].msg, /房主/);
  const byHost = engine.handleRequest('甲', { t: 'rematch_propose' });
  assert.equal(byHost.find((m) => m.t === 'rematch_proposed').kind, 'midgame');
  // 对局中重开：同意后颜色不变
  const accept = engine.handleRequest('乙', { t: 'rematch_accept' });
  const state = accept.find((m) => m.t === 'state');
  const seats = Object.fromEntries(state.room.players.map((p) => [p.name, p.color]));
  assert.equal(seats['甲'], 'black');
  assert.equal(seats['乙'], 'white');
});

test('重开：不能接受自己的提议；60 秒无人回应自动作废', () => {
  let now = 1_000_000;
  const engine = gomokuEngine({ now: () => now });
  engine.seatPlayer('甲');
  engine.seatPlayer('乙');
  engine.handleRequest('甲', { t: 'resign' });
  engine.handleRequest('甲', { t: 'rematch_propose' });
  const self = engine.handleRequest('甲', { t: 'rematch_accept' });
  assert.equal(self[0].t, 'error');
  now += 61_000;
  const out = engine.tick(now);
  assert.ok(out.find((m) => m.t === 'rematch_expired'));
  // 作废后可重新提议
  const again = engine.handleRequest('甲', { t: 'rematch_propose' });
  assert.ok(again.find((m) => m.t === 'rematch_proposed'));
});

test('离开：进行中的对局作废（winner null），对方收到 player_left，座位释放', () => {
  const engine = seatedEngine();
  const out = engine.handleRequest('甲', { t: 'leave' });
  assert.ok(out.find((m) => m.t === 'player_left'));
  const over = out.find((m) => m.t === 'gameover');
  assert.equal(over.winner, null);
  assert.match(over.reason, /离开.*作废/);
  const state = engine.getStateMessage();
  assert.equal(state.room.players.length, 1);
  assert.equal(state.room.players[0].name, '乙');
  // 新玩家可加入占空座
  const c = engine.seatPlayer('丙');
  assert.equal(c.color, 'black');
});

test('断线：60 秒内回座保留颜色；超 60 秒未回且对方在线判对方胜', () => {
  let now = 1_000_000;
  const engine = gomokuEngine({ now: () => now });
  engine.seatPlayer('甲');
  engine.seatPlayer('乙');
  // 甲掉线 30 秒：tick 不判负
  engine.markDisconnected('甲', now);
  now += 30_000;
  assert.equal(engine.tick(now).length, 0);
  // 甲在 60 秒内回座：颜色不变
  const back = engine.seatPlayer('甲');
  assert.equal(back.color, 'black');
  // 甲再掉线，超 60 秒：判乙胜
  engine.markDisconnected('甲', now);
  now += 61_000;
  const out = engine.tick(now);
  const over = out.find((m) => m.t === 'gameover');
  assert.ok(over);
  assert.equal(over.winner, 'white');
  assert.match(over.reason, /掉线超时/);
});

test('断线：双方都掉线不判负', () => {
  let now = 1_000_000;
  const engine = gomokuEngine({ now: () => now });
  engine.seatPlayer('甲');
  engine.seatPlayer('乙');
  engine.markDisconnected('甲', now);
  engine.markDisconnected('乙', now);
  now += 61_000;
  assert.equal(engine.tick(now).find((m) => m.t === 'gameover'), undefined);
});

test('resync：回全量 state + players；旧 rematch/ready 直接忽略', () => {
  const engine = seatedEngine();
  const out = engine.handleRequest('甲', { t: 'resync' });
  assert.equal(out[0].t, 'state');
  assert.equal(out[1].t, 'players');
  assert.deepEqual(engine.handleRequest('甲', { t: 'rematch' }), []);
  assert.deepEqual(engine.handleRequest('甲', { t: 'ready' }), []);
});

test('围棋 state 可 JSON 序列化（Uint8Array 转数组）', () => {
  const engine = createHostEngine({
    game: 'go',
    size: 9,
    mod: GO_MOD,
    roomId: 'room-go',
    code: '654321',
    name: '围棋房',
    now: () => 1_000_000,
  });
  engine.seatPlayer('甲');
  engine.seatPlayer('乙');
  const out = engine.handleRequest('甲', { t: 'move', move: { x: 4, y: 4 }, seq: 1 });
  const move = out.find((m) => m.t === 'move');
  assert.ok(Array.isArray(move.state.board));
  assert.equal(move.state.board.length, 81);
  // 序列化往返不丢信息
  const roundTrip = JSON.parse(JSON.stringify(move.state));
  assert.equal(roundTrip.board[4 * 9 + 4], 1);
});

test('象棋：房主引擎校验马腿等规则（非法着法拒绝）', () => {
  const engine = createHostEngine({
    game: 'xiangqi',
    size: 9,
    mod: XIANGQI_MOD,
    roomId: 'room-xq',
    code: '111111',
    name: '象棋房',
    now: () => 1_000_000,
  });
  engine.seatPlayer('甲'); // 红
  engine.seatPlayer('乙'); // 黑
  // 红马（1,9）->（2,7）是合法马走日；先试一个非法着法：红炮（1,7）->（1,2），
  // 目标是黑炮、中间（1,6）~（1,3）全空、没有隔子，炮不能直接吃子。
  const bad = engine.handleRequest('甲', { t: 'move', move: { from: [1, 7], to: [1, 2] }, seq: 1 });
  assert.equal(bad.find((m) => m.t === 'move_ack').ok, false);
  const good = engine.handleRequest('甲', { t: 'move', move: { from: [1, 9], to: [2, 7] }, seq: 2 });
  assert.equal(good.find((m) => m.t === 'move_ack').ok, true);
});

test('applyRematchColors / hostOf：与 src/util.ts 同源行为', () => {
  assert.equal(hostOf([{ name: '甲' }, { name: '乙' }]), '甲');
  const seats = [
    { name: '甲', color: 'black' },
    { name: '乙', color: 'white' },
  ];
  applyRematchColors('gomoku', seats, 'white');
  assert.deepEqual(seats.map((s) => s.color), ['white', 'black']);
});

// ---------------------------------------------------------------------------
// RoomChannel（fake mqtt 库）
// ---------------------------------------------------------------------------

class FakeClient extends EventEmitter {
  constructor(url, opts) {
    super();
    this.url = url;
    this.opts = opts;
    this.connected = false;
    this.ended = false;
    this.subscriptions = [];
    this.published = [];
  }
  subscribe(topic, cb) {
    this.subscriptions.push(topic);
    if (cb) cb(null);
  }
  publish(topic, payload, opts) {
    this.published.push({ topic, payload, opts });
  }
  end(force) {
    this.ended = true;
    this.connected = false;
  }
  /** 模拟连上 */
  succeed() {
    this.connected = true;
    this.emit('connect');
  }
  /** 模拟收到一条别人的消息 */
  receive(topic, obj) {
    this.emit('message', topic, Buffer.from(JSON.stringify(obj)));
  }
}

/** fake mqtt 库：按 URL 决定行为（ok：立即连上；never：永不连上） */
function makeFakeMqtt(behaviors) {
  const clients = [];
  return {
    clients,
    connect(url, opts) {
      const client = new FakeClient(url, opts);
      clients.push(client);
      const behavior = behaviors[url] || 'ok';
      if (behavior === 'ok') {
        setTimeout(() => { if (!client.ended) client.succeed(); }, 0);
      }
      // 'never'：什么都不做，等 RoomChannel 超时切下一个节点
      return client;
    },
  };
}

test('RoomChannel：连上后订阅主题，发布带 _from，自己发的回显被过滤', async () => {
  const fake = makeFakeMqtt({});
  const received = [];
  const channel = new RoomChannel({
    broker: MQTT_BROKER_CN,
    topic: 'obg/room/secret1',
    clientId: 'obg_test1',
    mqttLib: fake,
    onMessage: (msg) => received.push(msg),
  });
  const url = await channel.connect();
  assert.equal(url, MQTT_BROKER_CN);
  assert.deepEqual(fake.clients[0].subscriptions, ['obg/room/secret1']);
  assert.equal(channel.isConnected(), true);
  channel.publish({ t: 'chat', text: 'hi' });
  const sent = JSON.parse(fake.clients[0].published[0].payload);
  assert.equal(sent._from, 'obg_test1');
  assert.equal(sent.text, 'hi');
  // 自己的回显被过滤
  fake.clients[0].receive('obg/room/secret1', { t: 'chat', text: 'hi', _from: 'obg_test1' });
  // 别人的消息到达
  fake.clients[0].receive('obg/room/secret1', { t: 'chat', text: 'hello', _from: 'obg_other' });
  assert.equal(received.length, 1);
  assert.equal(received[0].text, 'hello');
  channel.end();
  assert.equal(channel.isConnected(), false);
});

test('RoomChannel：首选节点超时后 fallback 到全球节点', async () => {
  const fake = makeFakeMqtt({ [MQTT_BROKER_CN]: 'never', [MQTT_BROKER_GLOBAL]: 'ok' });
  const channel = new RoomChannel({
    broker: MQTT_BROKER_CN,
    topic: 'obg/room/secret2',
    clientId: 'obg_test2',
    mqttLib: fake,
    connectTimeoutMs: 50,
    onMessage: () => {},
  });
  const url = await channel.connect();
  assert.equal(url, MQTT_BROKER_GLOBAL);
  assert.equal(fake.clients.length, 2);
  assert.equal(fake.clients[0].ended, true); // 第一个尝试被掐掉
  assert.equal(channel.connectedBroker, MQTT_BROKER_GLOBAL);
  channel.end();
});

test('RoomChannel：两个节点都连不上时 reject', async () => {
  const fake = makeFakeMqtt({ [MQTT_BROKER_CN]: 'never', [MQTT_BROKER_GLOBAL]: 'never' });
  const channel = new RoomChannel({
    broker: MQTT_BROKER_CN,
    topic: 'obg/room/secret3',
    clientId: 'obg_test3',
    mqttLib: fake,
    connectTimeoutMs: 30,
    onMessage: () => {},
  });
  await assert.rejects(() => channel.connect(), /实时节点连接失败/);
});

test('RoomChannel：未加载 mqtt.js 时 connect 直接 reject', async () => {
  const channel = new RoomChannel({
    broker: MQTT_BROKER_CN,
    topic: 'obg/room/secret4',
    clientId: 'obg_test4',
    mqttLib: null,
    onMessage: () => {},
  });
  await assert.rejects(() => channel.connect(), /mqtt\.js 未加载/);
});
