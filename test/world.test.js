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
  PERSONALITIES, CAPITALIST_FACTIONS, tickWorld, advanceMonths, switchPlayer,
  startSpectating, triggerDepression, triggerUprising, forceWorldWar,
  factionInfo, allFactions, isCoastal, terrDistance, TRUCE_MONTHS,
  AIR_COST, NAVY_COST, NUKE_COST, NUKE_TECH_REQ,
  WORLD_WAR_MIN_FACTIONS, WORLD_WAR_MIN_ORIGINAL,
  worldReviewData, buildWorldReviewPrompt, localWorldReview, emptyWorldStats,
} from '../shared/world.js';

test('地图规模 71 块与相邻对称、全图连通', () => {
  assert.equal(TERRITORIES.length, 71);
  assert.equal(FACTIONS.length, 14);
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
  assert.ok(TERRITORIES.filter((t) => t.capital).length >= 14);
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
  assert.equal(boosted.owners.korea, 'korea', '入参不被修改');
});

test('进攻失败：守军仍在、进攻方损失派兵', () => {
  const s = createWorldGame({ player: 'china', seed: 3 });
  const weak = { ...s, troops: { ...s.troops, china_east: 3, korea: 40 } };
  const r = attack(weak, 'china_east', 'korea', 2);
  assert.equal(r.ok, true);
  assert.equal(r.captured, false);
  assert.equal(r.state.owners.korea, 'korea');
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
  const cooled = { ...s, tradeCd: { 'china|india': s.tick + TRADE_COOLDOWN } };
  assert.equal(canTrade(cooled, 'china', 'india'), false);
});

test('基建投资：花预备队永久 +收入，满级与无钱拒绝', () => {
  let s = createWorldGame({ player: 'china', seed: 5 });
  s = { ...s, reserves: { ...s.reserves, china: 100 } };
  const incomeBefore = incomeFor(s, 'china');
  const r = applyAction(s, { type: 'invest', actor: 'china', to: 'china_east' });
  assert.equal(r.ok, true);
  assert.equal(r.state.infra.china_east, 0, '建造中未完工');
  assert.equal(r.state.reserves.china, 100 - INVEST_COST);
  const done = advanceMonths(r.state, 3).state;
  assert.equal(done.infra.china_east, 1, '3 个月后完工');
  assert.ok(incomeFor(done, 'china') > incomeBefore, '收入提升');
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
  assert.equal(r.state.tech.china, 0, '研究中未完成');
  assert.equal(r.state.reserves.china, 100 - TECH_COST);
  assert.equal(advanceMonths(r.state, 4).state.tech.china, 1, '4 个月后完成');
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
  const expired = { ...r.state, tick: s.tick + TRUCE_MONTHS };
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
  assert.ok(r4.event.eventNames.some((e) => e.kind === 'defeat' && e.zh === '日本战败（被中国所灭）'));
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
  const fallen = worldStatus({ ...s, owners: none });
  assert.equal(fallen.phase, 'playing', '玩家战败不直接终局，可旁观/换势力');
  assert.equal(fallen.playerDefeated, true);
  const late = settle({ ...s, year: 2046, tick: 240 });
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

test('实时制：tick 推进月份、月收入到账、AI 同时行动、无需结束回合', () => {
  let s = createWorldGame({ player: 'china', level: 2, seed: 42 });
  const spent = { ...s, reserves: { ...s.reserves, china: 0 } };
  const out = advanceMonths(spent, 12);
  s = out.state;
  assert.equal(s.tick, 12);
  assert.equal(s.year, 2027);
  assert.equal(s.month, 0);
  assert.ok(s.reserves.china > 0, '月收入累积到账');
  const kinds = new Set(out.reports.map((r) => r.kind));
  assert.ok(kinds.has('attack') || kinds.has('reinforce') || kinds.has('trade'), 'AI 在时间流逝中行动');
  // 确定性
  const a = advanceMonths(createWorldGame({ player: 'usa', level: 4, seed: 99 }), 24).state;
  const b = advanceMonths(createWorldGame({ player: 'usa', level: 4, seed: 99 }), 24).state;
  assert.deepEqual(a.owners, b.owners);
  assert.deepEqual(a.troops, b.troops);
});

test('进攻冷却：同一出发地 2 个月内不能连打', () => {
  let s = createWorldGame({ player: 'china', seed: 7 });
  s = { ...s, troops: { ...s.troops, china_east: 60, korea: 40 } };
  const r1 = applyAction(s, { type: 'attack', actor: 'china', from: 'china_east', to: 'korea', amount: 10 });
  assert.equal(r1.ok, true);
  const r2 = applyAction(r1.state, { type: 'attack', actor: 'china', from: 'china_east', to: 'korea', amount: 10 });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'cooldown');
  const later = advanceMonths(r1.state, 2).state;
  assert.equal(applyAction(
    { ...later, troops: { ...later.troops, china_east: 60 } },
    { type: 'attack', actor: 'china', from: 'china_east', to: 'korea', amount: 5 }).ok, true);
});

test('AI 性格与资本主义判定', () => {
  assert.ok(PERSONALITIES.china.aggression < PERSONALITIES.japan.aggression, '中国少进攻、日本扩张');
  assert.ok(PERSONALITIES.china.retaliation > 1.5, '中国强力反击');
  assert.ok(PERSONALITIES.japan.military > 0.9, '日本扩军优先');
  assert.ok(PERSONALITIES.eu.trade > PERSONALITIES.russia.trade, '欧盟重贸易');
  assert.deepEqual(CAPITALIST_FACTIONS, ['usa', 'eu', 'japan', 'india', 'brazil',
    'canada', 'uk', 'korea', 'australia', 'indonesia', 'turkey']);
  for (const f of FACTIONS) {
    assert.ok(PERSONALITIES[f.id].labelZh && PERSONALITIES[f.id].labelEn, f.id);
    assert.ok(PERSONALITIES[f.id].descZh && PERSONALITIES[f.id].descEn, f.id);
  }
});

test('空军：组建耗时、空袭非相邻目标、防空拦截字段', () => {
  let s = createWorldGame({ player: 'china', seed: 5 });
  s = { ...s, reserves: { ...s.reserves, china: 100 } };
  const build = applyAction(s, { type: 'buildAir', actor: 'china' });
  assert.equal(build.ok, true);
  assert.equal(build.state.reserves.china, 100 - AIR_COST);
  s = advanceMonths(build.state, 3).state;
  assert.equal(s.air.china, 1, '3 个月后成军');
  // 菲律宾与中国不相邻但在 3 跳航程内
  assert.ok(terrDistance('china_south', 'philippines', 3) <= 3);
  assert.ok(!ADJACENCY.china_south.includes('philippines'));
  const before = s.troops.philippines;
  const strike = applyAction(
    { ...s, troops: { ...s.troops, philippines: 20 } },
    { type: 'airstrike', actor: 'china', to: 'philippines' });
  assert.equal(strike.ok, true);
  assert.ok(strike.state.troops.philippines <= 20);
  assert.equal(typeof strike.event.intercepted, 'boolean');
  assert.ok(before > 0);
  // 超航程拒绝（巴西）
  assert.equal(applyAction(s, { type: 'airstrike', actor: 'china', to: 'brazil_south' }).ok, false);
  // 冷却内不能连炸
  assert.equal(applyAction(strike.state, { type: 'airstrike', actor: 'china', to: 'philippines' }).reason, 'cooldown');
});

test('海军：沿海限制、封锁港口、登陆非相邻沿海目标', () => {
  let s = createWorldGame({ player: 'japan', seed: 5 });
  s = { ...s, reserves: { ...s.reserves, japan: 100 } };
  const build = applyAction(s, { type: 'buildNavy', actor: 'japan' });
  assert.equal(build.ok, true);
  assert.equal(build.state.reserves.japan, 100 - NAVY_COST);
  s = advanceMonths(build.state, 4).state;
  assert.equal(s.navy.japan, 1);
  assert.equal(isCoastal('mongolia'), false);
  assert.equal(isCoastal('korea'), true);
  // 封锁内陆拒绝、封锁沿海敌港成功且收入受损
  const war = { ...s, owners: { ...s.owners, korea: 'china', mongolia: 'china' } };
  assert.equal(applyAction(war, { type: 'blockade', actor: 'japan', to: 'mongolia' }).reason, 'inland');
  const incomeBefore = incomeFor(war, 'china');
  const block = applyAction(war, { type: 'blockade', actor: 'japan', to: 'korea' });
  assert.equal(block.ok, true);
  assert.ok(incomeFor(block.state, 'china') < incomeBefore, '封锁削收入');
  // 登陆：日本南部到菲律宾（非相邻、沿海、3 跳内）
  const d = terrDistance('japan_south', 'philippines', 3);
  assert.ok(d >= 2 && d <= 3, `距离 ${d}`);
  const land = applyAction(
    { ...s, troops: { ...s.troops, japan_south: 60, philippines: 2 } },
    { type: 'landing', actor: 'japan', from: 'japan_south', to: 'philippines', amount: 40 });
  assert.equal(land.ok, true);
  assert.equal(land.event.captured, true);
  assert.equal(land.state.owners.philippines, 'japan');
  // 无海军不能登陆
  const noNavy = { ...s, navy: { ...s.navy, japan: 0 } };
  assert.equal(applyAction(noNavy,
    { type: 'landing', actor: 'japan', from: 'japan_south', to: 'philippines', amount: 5 }).reason, 'noNavy');
});

test('核武器：科技门槛、研发耗时、打击后果与制裁', () => {
  let s = createWorldGame({ player: 'usa', seed: 5 });
  s = { ...s, reserves: { ...s.reserves, usa: 200 } };
  assert.equal(applyAction(s, { type: 'researchNuke', actor: 'usa' }).reason, 'techReq');
  s = { ...s, tech: { ...s.tech, usa: NUKE_TECH_REQ } };
  const research = applyAction(s, { type: 'researchNuke', actor: 'usa' });
  assert.equal(research.ok, true);
  assert.equal(research.state.reserves.usa, 200 - NUKE_COST);
  s = advanceMonths(research.state, 12).state;
  assert.equal(s.nukes.usa, 1, '12 个月后研发成功');
  const target = { ...s, troops: { ...s.troops, china_east: 50 },
    infra: { ...s.infra, china_east: 3 } };
  const incomeBefore = incomeFor(target, 'usa');
  const launch = applyAction(target, { type: 'nukeLaunch', actor: 'usa', to: 'china_east' });
  assert.equal(launch.ok, true);
  assert.equal(launch.state.nukes.usa, 0);
  assert.ok(launch.state.troops.china_east <= 10, '驻军重创');
  assert.equal(launch.state.infra.china_east, 0);
  assert.ok(launch.state.radiation.china_east > launch.state.tick, '辐射区');
  assert.ok(incomeFor(launch.state, 'usa') < incomeBefore, '制裁削收入');
  assert.ok(launch.event.eventNames.some((e) => e.kind === 'nuke' && e.zh.includes('核打击') && e.zh.includes('事件')));
  assert.ok(launch.state.eventHistory.some((e) => e.kind === 'nuke'));
});

test('经济大萧条：预警/爆发/恢复阶段与资本主义判定', () => {
  let s = createWorldGame({ player: 'china', seed: 5 });
  const r = triggerDepression(s, 'usa');
  assert.equal(r.ok, true);
  s = r.state;
  assert.equal(s.depression.phase, 'warning');
  assert.ok(s.depression.affected.includes('usa'));
  assert.ok(!s.depression.affected.includes('china'), '中国不直接爆发');
  assert.ok(r.event.eventNames[0].zh.includes('事件'), '导火索命名');
  const usaIncomeWarn = incomeFor(s, 'usa');
  s = advanceMonths(s, 3).state;
  assert.equal(s.depression.phase, 'crash');
  assert.ok(incomeFor(s, 'usa') < usaIncomeWarn, '爆发期收入大跌');
  s = advanceMonths(s, 12).state;
  assert.equal(s.depression.phase, 'recovery');
  s = advanceMonths(s, 6).state;
  assert.equal(s.depression, null, '恢复后结束');
  assert.ok(s.eventHistory.some((e) => e.kind === 'depression' && e.zh.includes('经济大萧条爆发')));
  assert.ok(s.eventHistory.some((e) => e.kind === 'depressionEnd'));
});

test('世界大战：从第三次起命名、参战方、结束判定', () => {
  let s = createWorldGame({ player: 'china', seed: 5 });
  const r = forceWorldWar(s);
  assert.equal(r.ok, true);
  s = r.state;
  assert.equal(s.worldWar.n, 3);
  assert.ok(s.worldWar.participants.length >= 8);
  assert.ok(r.event.eventNames.some((e) => e.zh.includes('第三次世界大战') && e.zh.includes('导火索')));
  assert.ok(r.event.eventNames.some((e) => e.en.includes('Third World War')));
  // 停火 7 个月后结束
  s = { ...s, wars: {} };
  const out = advanceMonths(s, 8);
  assert.equal(out.state.worldWar, null);
  assert.ok(out.state.eventHistory.some((e) => e.kind === 'worldwarEnd' && e.zh.includes('第三次世界大战结束')));
});

test('人民起义：叛军独立、新势力正式成立、进外交系统', () => {
  let s = createWorldGame({ player: 'china', seed: 5 });
  // 构造中国占领朝鲜半岛后起义
  s = { ...s, owners: { ...s.owners, korea: 'china' }, troops: { ...s.troops, korea: 3 } };
  const r = triggerUprising(s, 'korea');
  assert.equal(r.ok, true);
  s = r.state;
  const rebelId = r.event.actor;
  assert.ok(territoriesOf(s, rebelId).length >= 1);
  assert.equal(s.owners.korea, rebelId);
  assert.ok(factionInfo(s, rebelId).zh.includes('起义军'));
  assert.ok(r.event.eventNames.some((e) => e.kind === 'uprising' && e.zh.includes('人民起义事件')));
  // 站稳 12 个月后正式成立新势力（给足驻军防镇压，旁观模式让 AI 推进）
  s = startSpectating({ ...s, troops: { ...s.troops, korea: 60 } });
  s = advanceMonths(s, 13).state;
  const info = factionInfo(s, rebelId);
  if (territoriesOf(s, rebelId).length > 0) {
    assert.equal(info.formal, true);
    assert.ok(info.zh.includes('人民共和国') || info.zh.includes('共和国'));
    assert.ok(info.en.length > 0 && !/[一-鿿]/.test(info.en), '英文名无中文');
  }
  assert.ok(allFactions(s).some((f) => f.id === rebelId));
});

test('战败登记与旁观/换势力', () => {
  let s = createWorldGame({ player: 'japan', seed: 5 });
  // 日本只剩南部，中国攻占之
  s = { ...s, owners: { ...s.owners, japan_north: 'china', korea: 'china' },
    troops: { ...s.troops, korea: 80, japan_south: 2 } };
  const r = applyAction(s, { type: 'attack', actor: 'china', from: 'korea', to: 'japan_south', amount: 60 });
  assert.equal(r.event.captured, true);
  s = r.state;
  assert.ok(s.defeated.japan && s.defeated.japan.by === 'china', '战败登记含被谁灭');
  assert.equal(s.playerDefeated, true);
  assert.equal(s.phase, 'playing', '不直接终局');
  // 换势力继续操控
  const switched = switchPlayer(s, 'usa');
  assert.equal(switched.ok, true);
  assert.equal(switched.state.player, 'usa');
  assert.equal(switchPlayer(s, 'japan').ok, false, '不能换已战败势力');
  // 旁观：时间继续、AI 操控全部
  const spectating = startSpectating(s);
  const out = advanceMonths(spectating, 6);
  assert.equal(out.state.tick, s.tick + 6);
  assert.equal(out.state.spectating, true);
});

test('导火索命名：和平期首次开战生成 XX 事件', () => {
  let found = false;
  for (let seed = 1; seed <= 40 && !found; seed++) {
    let s = createWorldGame({ player: 'china', seed });
    s = { ...s, troops: { ...s.troops, china_west: 60, india_north: 30 } };
    const r = applyAction(s, { type: 'attack', actor: 'china', from: 'china_west', to: 'india_north', amount: 40 });
    if (r.event.eventNames.some((e) => e.kind === 'incident' && e.zh.endsWith('事件'))) found = true;
  }
  assert.ok(found, '应能生成导火索事件');
});

test('实时整局模拟不崩：bot 玩家推进到结算', () => {
  let s = createWorldGame({ player: 'brazil', level: 5, seed: 2026 });
  let guard = 0;
  while (s.phase === 'playing' && guard++ < 300) {
    s = tickWorld(s, { botPlayer: true }).state;
  }
  assert.equal(s.phase, 'finished');
  assert.ok(s.winner);
  for (const t of TERRITORIES) assert.ok(s.troops[t.id] >= 1, `${t.id} 驻军为 0`);
});

test('新增 6 势力：起始领地/首都/颜色/性格/特性与资本主义判定', () => {
  const expected = {
    canada: ['canada_west', 'canada_east'],
    uk: ['britain'],
    turkey: ['turkey'],
    korea: ['korea'],
    indonesia: ['malaysia', 'indonesia_east'],
    australia: ['australia_west', 'australia_east'],
  };
  const s = createWorldGame({ player: 'china', level: 2, seed: 1 });
  assert.equal(territoriesOf(s, NEUTRAL).length, 34, '中立领地 43-9=34');
  const colors = new Set(FACTIONS.map((f) => f.color));
  assert.equal(colors.size, FACTIONS.length, '14 势力颜色互不相同');
  for (const [id, lands] of Object.entries(expected)) {
    assert.deepEqual(territoriesOf(s, id).slice().sort(), lands.slice().sort(), id);
    assert.ok(TERRITORIES.some((t) => t.capitalOf === id), `${id} 有首都`);
    const pers = PERSONALITIES[id];
    assert.ok(pers.labelZh && pers.labelEn && pers.descZh && pers.descEn, `${id} 性格双语`);
    assert.ok(!/[一-鿿]/.test(pers.labelEn + pers.descEn), `${id} 英文性格无中文`);
    const info = FACTIONS.find((f) => f.id === id);
    assert.ok(info.traitZh && info.traitEn && !/[一-鿿]/.test(info.traitEn), `${id} 特性双语`);
    assert.ok(CAPITALIST_FACTIONS.includes(id), `${id} 计入资本主义判定`);
    assert.ok(PLAYER_INCOME_COMP[id] > 0 && PLAYER_GARRISON_COMP[id] > 0, `${id} 玩家补偿`);
    // 可选开局且能推进
    const g = createWorldGame({ player: id, level: 2, seed: 3 });
    assert.equal(g.player, id);
    const out = advanceMonths(g, 6, { botPlayer: true });
    assert.equal(out.state.tick, 6);
  }
  // 特性生效：英国金融收入、土耳其海峡贸易收益
  const ukGame = createWorldGame({ player: 'uk', level: 2, seed: 1 });
  assert.ok(incomeFor(ukGame, 'uk') >= 6, '英国单领地收入靠金融特性撑起');
  assert.equal(canTrade(s, 'turkey', 'eu'), true, '土耳其与欧盟接壤可贸易');
  const gainWithStraits = tradeGain(s, 'turkey', 'eu');
  assert.equal(gainWithStraits, 6, '单领地基础收益 4 + 海峡枢纽 2');
  assert.ok(gainWithStraits > tradeGain(s, 'korea', 'japan'), '海峡枢纽贸易收益更高');
  // 大萧条波及新资本主义势力、不直接波及中国
  const dep = triggerDepression(s, 'uk');
  assert.equal(dep.ok, true);
  assert.ok(dep.state.depression.affected.includes('korea'));
  assert.ok(dep.state.depression.affected.includes('turkey'));
  assert.ok(!dep.state.depression.affected.includes('china'));
});

test('世界大战阈值：14 势力后至少 8 个原势力互战', () => {
  assert.equal(WORLD_WAR_MIN_FACTIONS, 8);
  assert.equal(WORLD_WAR_MIN_ORIGINAL, 8);
  const s = createWorldGame({ player: 'canada', level: 2, seed: 5 });
  const r = forceWorldWar(s);
  assert.equal(r.ok, true);
  assert.ok(r.state.worldWar.participants.length >= 8);
});

test('终局评析计数：玩家动作记 humanStats、AI 动作只记势力账、失败不计数', () => {
  let s = createWorldGame({ player: 'china', level: 2, seed: 42 });
  s = { ...s, reserves: { ...s.reserves, china: 200, usa: 200 },
    troops: { ...s.troops, china_east: 60, korea: 2 } };
  let r = applyAction(s, { type: 'trade', actor: 'china', partner: 'india' });
  assert.equal(r.ok, true); s = r.state;
  r = applyAction(s, { type: 'tech', actor: 'china' });
  assert.equal(r.ok, true); s = r.state;
  r = applyAction(s, { type: 'attack', actor: 'china', from: 'china_east', to: 'korea', amount: 50 });
  assert.equal(r.ok, true); assert.equal(r.event.captured, true); s = r.state;
  // 非法动作不计数
  r = applyAction(s, { type: 'trade', actor: 'china', partner: 'brazil' });
  assert.equal(r.ok, false); s = r.state;
  // AI 势力动作：记 stats.usa，不记 humanStats
  const before = { ...s.humanStats };
  r = applyAction(s, { type: 'tech', actor: 'usa' });
  assert.equal(r.ok, true); s = r.state;
  assert.equal(s.humanStats.trade, 1);
  assert.equal(s.humanStats.tech, 1);
  assert.equal(s.humanStats.attack, 1);
  assert.equal(s.humanStats.captured, 1);
  assert.equal(s.humanStats.tech, before.tech, 'AI 科技不算玩家的');
  assert.equal(s.stats.usa.tech, 1);
  assert.equal(s.stats.korea.lostTerritories, 1, '被攻占一方记丢失');
  // 入参不被计数污染
  const fresh = createWorldGame({ player: 'china', seed: 1 });
  const r2 = applyAction(fresh, { type: 'tech', actor: 'china' });
  assert.equal(fresh.humanStats.tech, 0);
  assert.equal(r2.state.humanStats.tech, 1);
  // 旁观期玩家势力由 AI 操控，动作不算真人的
  const spec = startSpectating({ ...s, reserves: { ...s.reserves, china: 200 } });
  const r3 = applyAction(spec, { type: 'invest', actor: 'china', to: 'china_east' });
  assert.equal(r3.ok, true);
  assert.equal(r3.state.humanStats.invest, s.humanStats.invest);
  assert.equal(r3.state.stats.china.invest, s.stats.china.invest + 1);
});

test('终局评析数据：走势采样、排名与事件汇总', () => {
  let s = createWorldGame({ player: 'japan', level: 3, seed: 9 });
  assert.equal(s.landHistory.length, 1, '开局采样');
  assert.equal(s.landHistory[0].lands.japan, territoriesOf(s, 'japan').length);
  const out = advanceMonths(s, 36, { botPlayer: true });
  s = out.state;
  assert.ok(s.landHistory.length >= 4, '每年 1 月采样');
  const d = worldReviewData(s);
  assert.equal(d.ranked.length, 14);
  assert.equal(d.totalLands, 71);
  assert.ok(d.myRank >= 1 && d.myRank <= 14);
  assert.equal(d.myTrend[0].year, 2026);
  assert.ok(d.peak.lands >= d.me.lands);
  assert.equal(d.alive.length + d.dead.length, 14);
});

test('终局评析提示词：中英双语、含真实数据、不带个人信息', () => {
  let s = createWorldGame({ player: 'china', level: 2, seed: 42 });
  s = { ...s, reserves: { ...s.reserves, china: 200 } };
  s = applyAction(s, { type: 'trade', actor: 'china', partner: 'india' }).state;
  const out = advanceMonths(s, 240);
  s = settle(out.state);
  assert.equal(s.phase, 'finished');
  const zh = buildWorldReviewPrompt(s, 'zh');
  assert.match(zh, /世界棋局/);
  assert.match(zh, /最终排名/);
  assert.match(zh, /玩家关键动作/);
  assert.match(zh, /贸易 1 次/);
  assert.match(zh, /算你牛逼|菜就多练/);
  assert.match(zh, /不要编造/);
  assert.doesNotMatch(zh, /2046/, '结算年份封顶 2045');
  const en = buildWorldReviewPrompt(s, 'en');
  assert.match(en, /World Conquest/);
  assert.match(en, /Final ranking/);
  assert.match(en, /trades 1/);
  assert.match(en, /Write the review in English/);
  assert.doesNotMatch(en, /[一-鿿]/, '英文提示词无中文残留');
});

test('本地兜底评析：引用真实排名/动作数字，中英双语，旁观与胜负语气', () => {
  // 构造落败终局：玩家只剩 1 块、美国占大头
  let s = createWorldGame({ player: 'korea', level: 4, seed: 7 });
  const owners = { ...s.owners };
  const mine = territoriesOf(s, 'korea');
  for (const t of TERRITORIES) if (owners[t.id] !== 'korea') owners[t.id] = 'usa';
  s = { ...s, owners, phase: 'finished', winner: 'usa', reason: 'domination',
    tick: 120, year: 2036, month: 0,
    humanStats: { ...emptyWorldStats(), attack: 6, captured: 2, repelled: 4,
      lostTerritories: 5, trade: 3, invest: 1, tech: 2 } };
  assert.equal(mine.length >= 1, true);
  const zh = localWorldReview(s, 'zh');
  assert.match(zh, /菜就多练/);
  assert.match(zh, /韩国/);
  assert.match(zh, /第 2\/14 名/);
  assert.match(zh, /进攻 6 次|进攻动作 6 次/);
  assert.match(zh, /建议/);
  const en = localWorldReview(s, 'en');
  assert.match(en, /Back to training/);
  assert.match(en, /South Korea/);
  assert.match(en, /#2\/14/);
  assert.doesNotMatch(en, /[一-鿿]/, '英文兜底无中文残留');
  // 获胜语气
  const win = { ...s, player: 'usa', winner: 'usa', spectating: false,
    playerPath: [{ faction: 'usa', tick: 0 }] };
  assert.match(localWorldReview(win, 'zh'), /算你牛逼/);
  assert.match(localWorldReview(win, 'en'), /Fair play, you smashed it/);
  // 旁观语气：不喊输赢口号，报胜者与玩家名次
  const spec = { ...s, spectating: true };
  assert.match(localWorldReview(spec, 'zh'), /旁观到终局/);
  assert.match(localWorldReview(spec, 'en'), /Spectating to the end/);
});
