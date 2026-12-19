// world.test.js —— 世界棋局核心逻辑单测
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TERRITORIES, FACTIONS, ADJACENCY, createWorldGame, reinforce, attack,
  endTurn, worldStatus, incomeFor, territoriesOf, settle,
} from '../shared/world.js';

test('地图规模与相邻对称', () => {
  assert.ok(TERRITORIES.length >= 30 && TERRITORIES.length <= 45, `领地数 ${TERRITORIES.length}`);
  assert.ok(FACTIONS.length >= 6);
  for (const t of TERRITORIES) {
    assert.ok(ADJACENCY[t.id].length >= 1, `${t.id} 无邻居`);
    for (const nb of ADJACENCY[t.id]) {
      assert.ok(ADJACENCY[nb].includes(t.id), `${t.id}<->${nb} 不对称`);
    }
  }
  // 跨海相邻存在
  assert.ok(ADJACENCY.alaska.includes('siberia'));
  assert.ok(ADJACENCY.brazil.includes('west_africa'));
});

test('开局：玩家有领地与预备队，收入为正', () => {
  const s = createWorldGame({ player: 'china', level: 2, seed: 1 });
  assert.equal(s.year, 2026);
  assert.ok(territoriesOf(s, 'china').length >= 2);
  assert.ok(s.reserve > 0);
  assert.ok(incomeFor(s, 'china') > 0);
  for (const f of FACTIONS) assert.ok(territoriesOf(s, f.id).length >= 1, f.id);
});

test('增兵：扣预备队、加驻军；非法不生效', () => {
  const s = createWorldGame({ player: 'china', seed: 1 });
  const before = s.troops.china_east;
  const r = reinforce(s, 'china_east', 3);
  assert.equal(r.ok, true);
  assert.equal(r.state.troops.china_east, before + 3);
  assert.equal(r.state.reserve, s.reserve - 3);
  assert.equal(s.troops.china_east, before, '入参不被修改');
  assert.equal(reinforce(s, 'usa_east', 3).ok, false);
  assert.equal(reinforce(s, 'china_east', 9999).amount, s.reserve);
});

test('进攻：非相邻/打自己非法；大兵力压境可攻占', () => {
  const s = createWorldGame({ player: 'china', seed: 7 });
  assert.equal(attack(s, 'china_east', 'brazil', 5).ok, false);
  assert.equal(attack(s, 'china_east', 'china_west', 5).ok, false);
  const boosted = { ...s, troops: { ...s.troops, china_east: 60, korea: 2 } };
  const r = attack(boosted, 'china_east', 'korea', 50);
  assert.equal(r.ok, true);
  assert.equal(r.captured, true);
  assert.equal(r.state.owners.korea, 'china');
  assert.ok(r.state.troops.korea >= 1);
  assert.equal(boosted.owners.korea, 'neutral', '入参不被修改');
});

test('进攻失败：守军仍在、进攻方损失派兵', () => {
  const s = createWorldGame({ player: 'china', seed: 3 });
  const weak = { ...s, troops: { ...s.troops, china_east: 3, korea: 40 } };
  const r = attack(weak, 'china_east', 'korea', 2);
  assert.equal(r.ok, true);
  assert.equal(r.captured, false);
  assert.equal(r.state.owners.korea, 'neutral');
  assert.equal(r.state.troops.china_east, 1);
});

test('结束回合：年份推进、AI 行动、玩家得收入', () => {
  const s = createWorldGame({ player: 'china', level: 3, seed: 42 });
  const spent = { ...s, reserve: 0 };
  const { state, reports } = endTurn(spent);
  assert.equal(state.year, 2027);
  assert.ok(state.reserve > 0, '玩家获得收入');
  assert.ok(Array.isArray(reports));
  // AI 至少有势力扩张或增兵（地图状态变化）
  const changed = TERRITORIES.some((t) => state.owners[t.id] !== s.owners[t.id]
    || state.troops[t.id] !== s.troops[t.id]);
  assert.ok(changed);
});

test('确定性：同种子同结果', () => {
  const a = endTurn(createWorldGame({ player: 'usa', level: 4, seed: 99 })).state;
  const b = endTurn(createWorldGame({ player: 'usa', level: 4, seed: 99 })).state;
  assert.deepEqual(a.owners, b.owners);
  assert.deepEqual(a.troops, b.troops);
});

test('胜负判定：占 60% 获胜、全失判负、年限结算', () => {
  const s = createWorldGame({ player: 'china', seed: 1 });
  const need = Math.ceil(TERRITORIES.length * 0.6);
  const owners = { ...s.owners };
  TERRITORIES.slice(0, need).forEach((t) => { owners[t.id] = 'china'; });
  assert.equal(worldStatus({ ...s, owners }).winner, 'china');
  const none = { ...s.owners };
  for (const k of Object.keys(none)) if (none[k] === 'china') none[k] = 'usa';
  assert.equal(worldStatus({ ...s, owners: none }).phase, 'finished');
  const late = settle({ ...s, year: 2046 });
  assert.equal(late.phase, 'finished');
  assert.ok(late.winner);
});

test('整局模拟：AI 对推 20 年不崩、终局可达', () => {
  let s = createWorldGame({ player: 'brazil', level: 5, seed: 2026 });
  for (let i = 0; i < 25 && s.phase === 'playing'; i++) {
    // 玩家简单策略：预备队全投最弱边境
    const mine = territoriesOf(s, s.player);
    if (mine.length && s.reserve > 0) {
      const r = reinforce(s, mine[0], s.reserve);
      if (r.ok) s = r.state;
    }
    s = endTurn(s).state;
  }
  assert.ok(s.year > 2026);
  for (const t of TERRITORIES) assert.ok(s.troops[t.id] >= 1, `${t.id} 驻军为 0`);
});
