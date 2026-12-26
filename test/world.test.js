// world.test.js —— 世界棋局核心逻辑单测（2026-12-26 大改：71 领地/新动作/命名事件/平衡系数）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TERRITORIES, FACTIONS, ADJACENCY, NEUTRAL,
  AI_INCOME_SCALE, PLAYER_DEFENSE_BONUS, PLAYER_ATTACK_BONUS,
  PLAYER_INCOME_COMP, PLAYER_GARRISON_COMP,
  TRADE_COST, TRADE_COOLDOWN, INVEST_COST, INVEST_MAX, TRUCE_COST, TRUCE_YEARS,
  TECH_COST, TECH_MAX, BATTLE_THRESHOLD,
  createWorldGame, applyAction, reinforce, attack, endTurn, worldStatus,
  incomeFor, territoriesOf, settle, canTrade, tradeGain, truceActive,
} from '../shared/world.js';

test('地图规模 71 块与相邻对称、全图连通', () => {
  assert.equal(TERRITORIES.length, 71);
  assert.equal(FACTIONS.length, 8);
  for (const t of TERRITORIES) {
    assert.ok(ADJACENCY[t.id].length >= 1, `${t.id} 无邻居`);
    for (const nb of ADJACENCY[t.id]) {
      assert.ok(ADJACENCY[nb].includes(t.id), `${t.id}<->${nb} 不对称`);
    }
  }
  const seen = new Set([TERRITORIES[0].id]);
  const queue = [TERRITORIES[0].id];
  while (queue.length) {
    const cur = queue.pop();
    for (const nb of ADJACENCY[cur]) if (!seen.has(nb)) { seen.add(nb); queue.push(nb); }
  }
  assert.equal(seen.size, TERRITORIES.length, '全图连通');
  // 跨海相邻存在
  assert.ok(ADJACENCY.alaska.includes('russian_far_east'), '白令海峡');
  assert.ok(ADJACENCY.brazil_north.includes('west_africa_coast'), '大西洋航线');
  assert.ok(ADJACENCY.pacific_islands.includes('usa_west'), '太平洋航线');
  // 首都与贸易枢纽标记
  assert.ok(TERRITORIES.filter((t) => t.capital).length >= 8);
  assert.ok(TERRITORIES.filter((t) => t.hub).length >= 5);
});

test('开局：玩家有领地与预备队，收入为正，各势力有地', () => {
  const s = createWorldGame({ player: 'china', level: 2, seed: 1 });
  assert.equal(s.year, 2026);
  assert.ok(territoriesOf(s, 'china').length >= 2);
  assert.ok(s.reserves.china > 0);
  assert.ok(incomeFor(s, 'china') > 0);
  for (const f of FACTIONS) {
    assert.ok(territoriesOf(s, f.id).length >= 1, f.id);
    assert.ok(s.reserves[f.id] > 0, `${f.id} 开局预备队`);
  }
});

test('平衡系数存在且方向正确（v2 教训）', () => {
  assert.equal(AI_INCOME_SCALE.length, 5);
  assert.ok(AI_INCOME_SCALE[0] < AI_INCOME_SCALE[4], 'AI 收入随难度上升');
  assert.ok(PLAYER_DEFENSE_BONUS[0] > PLAYER_DEFENSE_BONUS[4], '玩家防守加成随难度下降');
  assert.ok(PLAYER_ATTACK_BONUS[0] >= PLAYER_ATTACK_BONUS[4]);
  for (const f of FACTIONS) assert.ok(PLAYER_INCOME_COMP[f.id] > 0, f.id);
  assert.ok(PLAYER_INCOME_COMP.japan > PLAYER_INCOME_COMP.eu, '弱势势力补偿更高');
  assert.ok(PLAYER_GARRISON_COMP.japan > 0);
  // 玩家补偿只作用于玩家：同势力作玩家收入高于作 AI（中国）
  const asPlayer = incomeFor(createWorldGame({ player: 'china', level: 2, seed: 1 }), 'china');
  const asAi = incomeFor(createWorldGame({ player: 'usa', level: 2, seed: 1 }), 'china');
  assert.ok(asPlayer > asAi, `玩家中国 ${asPlayer} > AI 中国 ${asAi}`);
});

test('增兵：扣预备队、加驻军；非法不生效；入参不改', () => {
  const s = createWorldGame({ player: 'china', seed: 1 });
  const before = s.troops.china_east;
  const r = reinforce(s, 'china_east', 3);
  assert.equal(r.ok, true);
  assert.equal(r.state.troops.china_east, before + 3);
  assert.equal(r.state.reserves.china, s.reserves.china - 3);
  assert.equal(s.troops.china_east, before, '入参不被修改');
  assert.equal(reinforce(s, 'usa_east', 3).ok, false);
  assert.equal(reinforce(s, 'china_east', 9999).amount, s.reserves.china);
});

test('进攻：非相邻/打自己非法；大兵力压境可攻占', () => {
  const s = createWorldGame({ player: 'china', seed: 7 });
  assert.equal(attack(s, 'china_east', 'brazil_south', 5).ok, false);
  assert.equal(attack(s, 'china_east', 'china_south', 5).ok, false);
  const boosted = { ...s, troops: { ...s.troops, china_east: 60, korea: 2 } };
  const r = attack(boosted, 'china_east', 'korea', 50);
  assert.equal(r.ok, true);
  assert.equal(r.captured, true);
  assert.equal(r.state.owners.korea, 'china');
  assert.ok(r.state.troops.korea >= 1);
  assert.equal(boosted.owners.korea, NEUTRAL, '入参不被修改');
});

test('进攻失败：守军仍在、进攻方损失派兵', () => {
  const s = createWorldGame({ player: 'china', seed: 3 });
  const weak = { ...s, troops: { ...s.troops, china_east: 3, korea: 40 } };
  const r = attack(weak, 'china_east', 'korea', 2);
  assert.equal(r.ok, true);
  assert.equal(r.captured, false);
  assert.equal(r.state.owners.korea, NEUTRAL);
  assert.equal(r.state.troops.china_east, 1);
});

test('贸易：接壤未交战可通商，双方得益、扣筹备费、冷却防刷', () => {
  const s = createWorldGame({ player: 'china', seed: 5 });
  // 中国与印度接壤（china_west—india_north）
  assert.equal(canTrade(s, 'china', 'india'), true);
  const gain = tradeGain(s, 'china', 'india');
  const r = applyAction(s, { type: 'trade', actor: 'china', partner: 'india' });
  assert.equal(r.ok, true);
  assert.equal(r.event.gain, gain);
  assert.equal(r.state.reserves.china, s.reserves.china + gain - TRADE_COST);
  assert.equal(r.state.reserves.india, s.reserves.india + gain);
  assert.ok(r.event.from && r.event.to, '商路起讫供动画');
  // 冷却期内不可再与同一对贸易
  assert.equal(canTrade(r.state, 'china', 'india'), false);
  assert.equal(applyAction(r.state, { type: 'trade', actor: 'china', partner: 'india' }).ok, false);
  // 不接壤不可贸易（中国—巴西）
  assert.equal(canTrade(s, 'china', 'brazil'), false);
  // 交战后两年内不可贸易
  const war = { ...s, hostility: { 'china|india': s.year } };
  assert.equal(canTrade(war, 'china', 'india'), false);
  const cooled = { ...s, tradeCd: { 'china|india': s.year + TRADE_COOLDOWN } };
  assert.equal(canTrade(cooled, 'china', 'india'), false);
});

test('基建投资：花预备队永久 +收入，满级与无钱拒绝', () => {
  let s = createWorldGame({ player: 'china', seed: 5 });
  s = { ...s, reserves: { ...s.reserves, china: 100 } };
  const incomeBefore = incomeFor(s, 'china');
  const r = applyAction(s, { type: 'invest', actor: 'china', to: 'china_east' });
  assert.equal(r.ok, true);
  assert.equal(r.state.infra.china_east, 1);
  assert.equal(r.state.reserves.china, 100 - INVEST_COST);
  assert.ok(incomeFor(r.state, 'china') > incomeBefore, '收入提升');
  assert.equal(applyAction(s, { type: 'invest', actor: 'china', to: 'usa_east' }).ok, false, '非己方拒绝');
  const maxed = { ...s, infra: { ...s.infra, china_east: INVEST_MAX } };
  assert.equal(applyAction(maxed, { type: 'invest', actor: 'china', to: 'china_east' }).ok, false);
  const broke = { ...s, reserves: { ...s.reserves, china: INVEST_COST - 1 } };
  assert.equal(applyAction(broke, { type: 'invest', actor: 'china', to: 'china_east' }).ok, false);
});

test('科技投资：升级扣费、满级拒绝', () => {
  let s = createWorldGame({ player: 'china', seed: 5 });
  s = { ...s, reserves: { ...s.reserves, china: 100 } };
  const r = applyAction(s, { type: 'tech', actor: 'china' });
  assert.equal(r.ok, true);
  assert.equal(r.state.tech.china, 1);
  assert.equal(r.state.reserves.china, 100 - TECH_COST);
  const maxed = { ...s, tech: { ...s.tech, china: TECH_MAX } };
  assert.equal(applyAction(maxed, { type: 'tech', actor: 'china' }).ok, false);
});

test('停战：达成后互不侵犯、命名事件入史；被拒退一半', () => {
  let s = createWorldGame({ player: 'china', seed: 5 });
  s = { ...s, reserves: { ...s.reserves, china: 50 } };
  const r = applyAction(s, { type: 'truce', actor: 'china', partner: 'india' });
  assert.equal(r.ok, true);
  assert.equal(r.event.accepted, true);
  assert.equal(r.state.reserves.china, 50 - TRUCE_COST);
  assert.equal(truceActive(r.state, 'china', 'india'), true);
  assert.ok(r.event.eventNames.some((e) => e.kind === 'truce' && e.zh.includes('停战协定')));
  assert.ok(r.state.eventHistory.some((e) => e.kind === 'truce'));
  // 停战期间进攻被拒（china_west 与 india_north 相邻）
  const atk = applyAction(
    { ...r.state, troops: { ...r.state.troops, china_west: 30 } },
    { type: 'attack', actor: 'china', from: 'china_west', to: 'india_north', amount: 20 });
  assert.equal(atk.ok, false);
  assert.equal(atk.reason, 'truce');
  // 对方明显更强时拒绝，退一半
  const strong = {
    ...s, owners: { ...s.owners, pakistan: 'india' },
    troops: Object.fromEntries(Object.entries(s.troops).map(([k, v]) => [k, s.owners[k] === 'india' ? 200 : v])),
  };
  const r2 = applyAction(strong, { type: 'truce', actor: 'china', partner: 'india' });
  assert.equal(r2.ok, true);
  assert.equal(r2.event.accepted, false);
  assert.equal(r2.state.reserves.china, 50 - Math.ceil(TRUCE_COST / 2));
  // 停战到期后可进攻
  const expired = { ...r.state, year: s.year + TRUCE_YEARS };
  assert.equal(truceActive(expired, 'china', 'india'), false);
});

test('重大事件命名：会战/首都陷落/枢纽易主/势力灭亡', () => {
  const s = createWorldGame({ player: 'china', seed: 11 });
  // 会战：双方投入合计超阈值
  const big = { ...s, troops: { ...s.troops, china_east: 60, korea: 25 } };
  assert.ok(50 + 25 >= BATTLE_THRESHOLD);
  const r1 = applyAction(big, { type: 'attack', actor: 'china', from: 'china_east', to: 'korea', amount: 50 });
  assert.ok(r1.event.eventNames.some((e) => e.kind === 'battle' && e.zh === '朝鲜半岛会战' && e.en === 'Battle of Korea'));
  // 首都陷落：攻占日本南部（日本首都）且原属日本
  const cap = { ...s, owners: { ...s.owners, korea: 'china' }, troops: { ...s.troops, korea: 80, japan_south: 2 } };
  const r2 = applyAction(cap, { type: 'attack', actor: 'china', from: 'korea', to: 'japan_south', amount: 60 });
  assert.equal(r2.event.captured, true);
  assert.ok(r2.event.eventNames.some((e) => e.kind === 'capital' && e.zh === '日本南部陷落'));
  // 枢纽易主：攻占土耳其（枢纽，原属欧盟时触发）
  const hub = {
    ...s, owners: { ...s.owners, italy_balkans: 'china', turkey: 'eu' },
    troops: { ...s.troops, italy_balkans: 80, turkey: 2 },
  };
  const r3 = applyAction(hub, { type: 'attack', actor: 'china', from: 'italy_balkans', to: 'turkey', amount: 60 });
  assert.ok(r3.event.eventNames.some((e) => e.kind === 'hub' && e.zh.includes('贸易枢纽易主')));
  // 势力灭亡：日本只剩南部时被攻占
  const elim = {
    ...cap, owners: { ...cap.owners, japan_north: 'china' },
  };
  const r4 = applyAction(elim, { type: 'attack', actor: 'china', from: 'korea', to: 'japan_south', amount: 60 });
  assert.ok(r4.event.eventNames.some((e) => e.kind === 'elimination' && e.zh === '日本灭亡'));
  assert.ok(r4.state.eventHistory.length >= 2, '事件入史');
});

test('结束回合：年份推进、AI 用新动作、玩家得收入', () => {
  const s = createWorldGame({ player: 'china', level: 3, seed: 42 });
  const spent = { ...s, reserves: { ...s.reserves, china: 0 } };
  const { state, reports } = endTurn(spent);
  assert.equal(state.year, 2027);
  assert.ok(state.reserves.china > 0, '玩家获得收入');
  assert.ok(Array.isArray(reports) && reports.length > 0);
  const kinds = new Set(reports.map((r) => r.kind));
  assert.ok(kinds.has('attack') || kinds.has('reinforce'), 'AI 有行动战报');
  // 多跑几年，AI 应出现贸易等新动作
  let cur = state; const seen = new Set(kinds);
  for (let i = 0; i < 6 && cur.phase === 'playing'; i++) {
    const out = endTurn(cur); cur = out.state;
    out.reports.forEach((r) => seen.add(r.kind));
  }
  assert.ok(seen.has('trade'), `AI 应会贸易，实际 ${[...seen].join(',')}`);
});

test('确定性：同种子同结果', () => {
  const a = endTurn(createWorldGame({ player: 'usa', level: 4, seed: 99 })).state;
  const b = endTurn(createWorldGame({ player: 'usa', level: 4, seed: 99 })).state;
  assert.deepEqual(a.owners, b.owners);
  assert.deepEqual(a.troops, b.troops);
  assert.deepEqual(a.reserves, b.reserves);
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

test('整局模拟：玩家用新动作 + AI 对推 20 年不崩、终局可达', () => {
  let s = createWorldGame({ player: 'brazil', level: 5, seed: 2026 });
  for (let i = 0; i < 25 && s.phase === 'playing'; i++) {
    for (const f of FACTIONS) {
      if (f.id !== s.player && canTrade(s, s.player, f.id)) {
        const r = applyAction(s, { type: 'trade', actor: s.player, partner: f.id });
        if (r.ok) s = r.state;
      }
    }
    const mine = territoriesOf(s, s.player);
    if (mine.length && s.reserves[s.player] > 0) {
      const r = reinforce(s, mine[0], s.reserves[s.player]);
      if (r.ok) s = r.state;
    }
    s = endTurn(s).state;
  }
  assert.ok(s.year > 2026);
  for (const t of TERRITORIES) assert.ok(s.troops[t.id] >= 1, `${t.id} 驻军为 0`);
});
