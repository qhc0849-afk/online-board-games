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
  areAllies, alliesOf, relationBetween, allianceScore, allyAccepted,
  unrestScore, peaceContribution, peaceVictoryProgress,
  ALLY_COST, ALLY_TRADE_BONUS, TRADE_WAR_COST, TECH_WAR_COST,
  PEACE_WIN_MONTHS, PEACE_WIN_CONTRIBUTION,
  NUKE_EFFECTS, NUKE_COOLDOWN, SURRENDER_RULES,
  radiationActive, falloutActive, nukeShockActive, totalTroops,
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
  assert.ok(d.ranked.length >= 14, '14 原势力（起义新势力另计）');
  assert.equal(d.totalLands, 71);
  assert.ok(d.myRank >= 1 && d.myRank <= d.ranked.length);
  assert.equal(d.myTrend[0].year, 2026);
  assert.ok(d.peak.lands >= d.me.lands);
  assert.equal(d.alive.length + d.dead.length, d.ranked.length);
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

// ---------- 沙盘大改：结盟 / 和平期 / 贸易科技战 / 和平胜利 ----------
test('结盟：接受对称入表+事件入史；拒绝收1点+冷却+记恨', () => {
  let s = createWorldGame({ player: 'china', level: 2, seed: 5 });
  s = { ...s, reserves: { ...s.reserves, china: 50 } };
  assert.ok(allyAccepted(s, 'china', 'canada'), `评分 ${allianceScore(s, 'china', 'canada')}`);
  const r = applyAction(s, { type: 'ally', actor: 'china', target: 'canada' });
  assert.equal(r.ok, true);
  assert.equal(r.event.accepted, true);
  assert.equal(areAllies(r.state, 'china', 'canada'), true);
  assert.equal(areAllies(r.state, 'canada', 'china'), true, '对称结构');
  assert.equal(r.state.reserves.china, 50 - ALLY_COST);
  assert.ok(r.event.eventNames.some((e) => e.kind === 'alliance' && e.a === 'china' && e.b === 'canada'
    && e.zh.includes('结成同盟') && e.en.includes('Alliance')));
  assert.ok(r.state.eventHistory.some((e) => e.kind === 'alliance' && e.a === 'china'));
  assert.equal(applyAction(r.state, { type: 'ally', actor: 'china', target: 'canada' }).reason, 'alreadyAlly');
  assert.equal(r.state.humanStats.ally, 1);
  // 日本军国主义拒绝结盟
  assert.equal(allyAccepted(s, 'china', 'japan'), false);
  const r2 = applyAction(s, { type: 'ally', actor: 'china', target: 'japan' });
  assert.equal(r2.ok, true);
  assert.equal(r2.event.accepted, false);
  assert.equal(r2.state.reserves.china, 49, '被拒只收 1 点');
  assert.ok(r2.event.eventNames.some((e) => e.kind === 'allianceReject' && e.a === 'china' && e.b === 'japan'));
  assert.equal(applyAction(r2.state, { type: 'ally', actor: 'china', target: 'japan' }).reason,
    'allianceCooldown', '被拒冷却内不可再提议');
  assert.equal(r2.state.humanStats.allyRefused, 1);
  assert.equal(r2.state.humanStats.ally, 0);
});

test('结盟：盟友互不进攻（拦截给原因）、贸易加成+跨海通商、解除后果', () => {
  let s = createWorldGame({ player: 'china', level: 2, seed: 5 });
  s = { ...s, reserves: { ...s.reserves, china: 100 } };
  s = applyAction(s, { type: 'ally', actor: 'china', target: 'india' }).state;
  assert.equal(areAllies(s, 'china', 'india'), true);
  const atk = applyAction(s, { type: 'attack', actor: 'china', from: 'china_west', to: 'india_north', amount: 5 });
  assert.equal(atk.ok, false);
  assert.equal(atk.reason, 'ally', '进攻盟友须先解除');
  assert.equal(applyAction(s, { type: 'tradeWar', actor: 'china', target: 'india' }).reason, 'ally');
  // 盟友贸易加成
  const gainAlly = tradeGain(s, 'china', 'india');
  const noAlly = { ...s, alliances: { ...s.alliances, china: [], korea: [] } };
  assert.equal(gainAlly - tradeGain(noAlly, 'china', 'india'), ALLY_TRADE_BONUS);
  // 盟友跨海通商（中国—加拿大不接壤）
  const s2 = applyAction({ ...s, reserves: { ...s.reserves, china: 100 } },
    { type: 'ally', actor: 'china', target: 'canada' }).state;
  assert.equal(canTrade(s2, 'china', 'canada'), true, '盟友可跨海贸易');
  const tr = applyAction(s2, { type: 'trade', actor: 'china', partner: 'canada' });
  assert.equal(tr.ok, true);
  assert.ok(tr.event.from && tr.event.to, '跨海商路起讫供动画');
  // 主动解除：关系下降+短期敌意+不可立即再结盟
  const br = applyAction(s, { type: 'breakAlliance', actor: 'china', target: 'india' });
  assert.equal(br.ok, true);
  assert.equal(areAllies(br.state, 'china', 'india'), false);
  assert.equal(areAllies(br.state, 'india', 'china'), false);
  assert.ok(br.event.eventNames.some((e) => e.kind === 'allianceBreak' && e.a === 'china' && e.b === 'india'));
  assert.ok(br.state.grudges['china|india'] > br.state.tick, '短期敌意');
  assert.equal(applyAction(br.state, { type: 'ally', actor: 'china', target: 'india' }).reason,
    'allianceCooldown');
  assert.equal(applyAction(br.state, { type: 'breakAlliance', actor: 'china', target: 'india' }).reason, 'notAlly');
  assert.equal(br.state.humanStats.breakAlliance, 1);
});

test('共同防御：盟友被进攻时增援参战（事件带 a/b、记恨进攻方）', () => {
  let aided = 0;
  for (let seed = 1; seed <= 30; seed++) {
    let s = createWorldGame({ player: 'china', level: 2, seed });
    s = { ...s, reserves: { ...s.reserves, china: 100, eu: 50 },
      troops: { ...s.troops, china_west: 40, india_north: 10 } };
    s = applyAction(s, { type: 'ally', actor: 'india', target: 'eu' }).state;
    if (!areAllies(s, 'india', 'eu')) continue;
    const r = applyAction(s, { type: 'attack', actor: 'china', from: 'china_west', to: 'india_north', amount: 20 });
    assert.equal(r.ok, true);
    const aid = r.event.eventNames.find((e) => e.kind === 'allianceAid');
    if (aid) {
      aided += 1;
      assert.equal(aid.a, 'eu');
      assert.equal(aid.b, 'india');
      assert.ok(aid.amount >= 2 && aid.amount <= 8);
      assert.ok(r.state.grudges['china|eu'] > r.state.tick, '增援方对进攻方记恨');
      assert.ok(r.state.eventHistory.some((e) => e.kind === 'allianceAid'));
    }
  }
  assert.ok(aided >= 3, `30 个种子中应多次触发共同防御，实际 ${aided}`);
});

test('relationBetween：self/ally/truce/war/neutral', () => {
  let s = createWorldGame({ player: 'china', level: 2, seed: 5 });
  s = { ...s, reserves: { ...s.reserves, china: 100 } };
  assert.equal(relationBetween(s, 'china', 'china'), 'self');
  assert.equal(relationBetween(s, 'china', 'brazil'), 'neutral');
  s = applyAction(s, { type: 'ally', actor: 'china', target: 'canada' }).state;
  assert.equal(relationBetween(s, 'china', 'canada'), 'ally');
  const truce = applyAction(s, { type: 'truce', actor: 'china', partner: 'india' }).state;
  assert.equal(relationBetween(truce, 'china', 'india'), 'truce');
  const war = { ...s, wars: { 'china|japan': s.tick } };
  assert.equal(relationBetween(war, 'china', 'japan'), 'war');
  const oldWar = { ...s, tick: s.tick + 13, wars: { 'china|japan': s.tick } };
  assert.equal(relationBetween(oldWar, 'china', 'japan'), 'neutral', '交战超 12 月回中立');
});

test('战争期起义概率增大：unrestScore 战争因子可查、和平期克制', () => {
  const s = createWorldGame({ player: 'china', level: 2, seed: 5 });
  // 中国新占朝鲜半岛、驻军薄
  const occupied = { ...s, owners: { ...s.owners, korea: 'china' },
    troops: { ...s.troops, korea: 3 }, occupiedSince: { ...s.occupiedSince, korea: s.tick } };
  const peaceScore = unrestScore(occupied, 'korea');
  // 与日本交战（前线：朝鲜半岛邻日本南部）
  const atWar = { ...occupied, wars: { 'china|japan': s.tick } };
  const warScore = unrestScore(atWar, 'korea');
  assert.ok(warScore > peaceScore + 2, `战争因子显著加分 ${peaceScore} -> ${warScore}`);
  // 多线作战更高
  const multiWar = { ...occupied, wars: { 'china|japan': s.tick, 'china|india': s.tick, 'china|russia': s.tick } };
  assert.ok(unrestScore(multiWar, 'korea') > warScore);
  // 和平期整体克制
  const peaceEra = { ...atWar, era: { kind: 'peace', sinceTick: s.tick, untilTick: s.tick + 36, majorWars: 0, defeats: 0 } };
  assert.ok(unrestScore(peaceEra, 'korea') < warScore * 0.7);
  // 和平国家低风险：本土厚驻军
  assert.ok(unrestScore(s, 'china_east') < 1);
});

test('和平期：触发大事件、AI 克制大国开战、到期结束', () => {
  // 世界大战结束后疲惫期进入和平期
  let s = createWorldGame({ player: 'china', level: 2, seed: 5 });
  s = forceWorldWar(s).state;
  s = { ...s, wars: {} };
  let sawStart = false;
  for (let i = 0; i < 16 && s.phase === 'playing'; i++) {
    const out = tickWorld(s, { botPlayer: true });
    s = out.state;
    if (out.reports.some((r) => r.kind === 'peaceEraStart'
      && r.eventNames[0].zh.includes('和平期') && r.eventNames[0].en.includes('Peace'))) sawStart = true;
  }
  assert.ok(sawStart || s.peaceEraCount > 0, '战后应进入和平期');
  assert.ok(s.eventHistory.some((e) => e.kind === 'peaceEraStart'));
  // 和平期 AI 不在主要势力间新开战（构造和平期跑 24 月查 wars 新增大国对）
  let p = createWorldGame({ player: 'brazil', level: 3, seed: 9 });
  p = { ...p, era: { kind: 'peace', sinceTick: 0, untilTick: 72, majorWars: 0, defeats: 0 } };
  const out = advanceMonths(p, 24, { botPlayer: true });
  const majorWars = Object.entries(out.state.wars).filter(([k]) => {
    const [a, b] = k.split('|');
    return FACTIONS.some((f) => f.id === a) && FACTIONS.some((f) => f.id === b);
  });
  assert.equal(out.state.era.majorWars, 0, '和平期无主要势力间战争');
  assert.equal(majorWars.length, 0);
  // 到期结束发事件
  let e = createWorldGame({ player: 'china', level: 2, seed: 5 });
  e = { ...e, era: { kind: 'peace', sinceTick: 0, untilTick: 3, majorWars: 0, defeats: 0 } };
  const ended = advanceMonths(e, 4);
  assert.equal(ended.state.era.kind, 'war');
  assert.ok(ended.reports.some((r) => r.kind === 'peaceEraEnd'));
  assert.ok(ended.state.eventHistory.some((x) => x.kind === 'peaceEraEnd'));
});

test('贸易战：和平期封锁削收入+抢份额、反制、冷却、不可打盟友', () => {
  let s = createWorldGame({ player: 'china', level: 2, seed: 5 });
  s = { ...s, reserves: { ...s.reserves, china: 100, usa: 100 },
    era: { kind: 'peace', sinceTick: 0, untilTick: 60, majorWars: 0, defeats: 0 } };
  const usaIncome = incomeFor(s, 'usa');
  const r = applyAction(s, { type: 'tradeWar', actor: 'china', target: 'usa' });
  assert.equal(r.ok, true);
  assert.equal(r.event.gain, 5, '和平期抢市场份额 +5');
  assert.equal(r.state.reserves.china, 100 - TRADE_WAR_COST + 5);
  assert.ok(incomeFor(r.state, 'usa') < usaIncome, '目标收入被削');
  assert.ok(r.event.eventNames.some((e) => e.kind === 'tradeWar' && e.a === 'china' && e.b === 'usa'));
  assert.equal(applyAction(r.state, { type: 'tradeWar', actor: 'china', target: 'usa' }).reason, 'cooldown');
  assert.equal(r.state.humanStats.tradeWar, 1);
  // 目标反制：收益减半、事件标 counter
  const counter = applyAction(r.state, { type: 'tradeWar', actor: 'usa', target: 'china' });
  assert.equal(counter.ok, true);
  assert.equal(counter.event.counter, true);
  assert.equal(counter.event.gain, 2);
  // 封锁期间双方不可通商（中国—印度先封锁再贸易）
  const blocked = applyAction(s, { type: 'tradeWar', actor: 'china', target: 'india' }).state;
  assert.equal(canTrade(blocked, 'china', 'india'), false);
  // 战争期效果打折
  const warEra = { ...s, era: { kind: 'war', sinceTick: 0, untilTick: null, majorWars: 0, defeats: 0 } };
  const r2 = applyAction(warEra, { type: 'tradeWar', actor: 'china', target: 'usa' });
  assert.equal(r2.event.gain, 2, '战争期性价比打折');
});

test('科技战：成功加速己方/延缓目标、失败暴露补偿、冷却', () => {
  let successes = 0; let failures = 0;
  for (let seed = 1; seed <= 40; seed++) {
    let s = createWorldGame({ player: 'china', level: 2, seed });
    s = { ...s, reserves: { ...s.reserves, china: 100, usa: 50 },
      era: { kind: 'peace', sinceTick: 0, untilTick: 60, majorWars: 0, defeats: 0 } };
    const r = applyAction(s, { type: 'techWar', actor: 'china', target: 'usa' });
    assert.equal(r.ok, true);
    assert.equal(r.state.reserves.china, 100 - TECH_WAR_COST);
    assert.ok(r.event.eventNames.some((e) => e.kind === 'techWar' && e.a === 'china' && e.b === 'usa'));
    if (r.event.success) {
      successes += 1;
      assert.ok(r.state.pending.some((x) => x.faction === 'china' && x.kind === 'tech'
        && x.readyTick <= r.state.tick + 2), '己方科技加速立项');
      assert.ok(r.state.techDelay.usa > r.state.tick, '目标科技被封锁延缓');
      // 封锁期目标不可新立项科技
      assert.equal(applyAction(
        { ...r.state, reserves: { ...r.state.reserves, usa: 100 } },
        { type: 'tech', actor: 'usa' }).reason, 'techBlockade');
    } else {
      failures += 1;
      assert.equal(r.state.reserves.usa, 53, '失败暴露给对方补偿');
    }
    assert.equal(applyAction(r.state, { type: 'techWar', actor: 'china', target: 'usa' }).reason, 'cooldown');
  }
  assert.ok(successes >= 10 && failures >= 3, `成功 ${successes} 失败 ${failures}（成功率机制）`);
});

test('世界和平胜利：满期+无大国战争+排名+贡献才达成，挂机不能赢', () => {
  let s = createWorldGame({ player: 'china', level: 2, seed: 5 });
  const base = { ...s, tick: 100, year: 2034, month: 4,
    era: { kind: 'peace', sinceTick: 100 - PEACE_WIN_MONTHS, untilTick: 160, majorWars: 0, defeats: 0 } };
  // 挂机：贡献 0 不达成
  assert.equal(peaceVictoryProgress(base).met, false);
  assert.equal(peaceContribution(base), 0);
  assert.equal(worldStatus(base).phase, 'playing');
  // 贡献达标 + 排名靠前（中国开局领地数居前列需核对：给足领地保前 4）
  const owners = { ...base.owners };
  ['mongolia', 'korea', 'se_asia_mainland', 'pakistan'].forEach((id) => { owners[id] = 'china'; });
  const contributor = { ...base, owners,
    humanStats: { ...emptyWorldStats(), trade: 6, ally: 2, tech: 3, invest: 2, truce: 1 } };
  assert.ok(peaceContribution(contributor) >= PEACE_WIN_CONTRIBUTION,
    `贡献 ${peaceContribution(contributor)}`);
  const prog = peaceVictoryProgress(contributor);
  assert.ok(prog.rank <= 4, `排名 ${prog.rank}`);
  assert.equal(prog.met, true);
  const st = worldStatus(contributor);
  assert.equal(st.phase, 'finished');
  assert.equal(st.winner, 'china');
  assert.equal(st.reason, 'peace');
  assert.equal(st.result.kind, 'peace');
  const settled = settle(contributor);
  assert.equal(settled.result.kind, 'peace');
  // 期间有大国战争则不达成
  const broken = { ...contributor, era: { ...contributor.era, majorWars: 1 } };
  assert.equal(peaceVictoryProgress(broken).met, false);
  // 期间有势力灭亡则不达成
  const dead = { ...contributor, era: { ...contributor.era, defeats: 1 } };
  assert.equal(peaceVictoryProgress(dead).met, false);
  // 时长不足不达成
  const short = { ...contributor, era: { ...contributor.era, sinceTick: 90 } };
  assert.equal(peaceVictoryProgress(short).met, false);
  // 评析适配和平结局
  const zh = buildWorldReviewPrompt(settled, 'zh');
  assert.match(zh, /世界和平胜利/);
  assert.match(zh, /和平贡献分/);
  const en = buildWorldReviewPrompt(settled, 'en');
  assert.match(en, /World Peace Victory/);
  assert.doesNotMatch(en, /[一-鿿]/);
  assert.match(localWorldReview(settled, 'zh'), /世界和平胜利/);
  assert.match(localWorldReview(settled, 'en'), /World Peace Victory/);
});

test('conflicts 活跃冲突对：交战登记、过期自动移除', () => {
  let s = createWorldGame({ player: 'china', level: 2, seed: 5 });
  s = { ...s, troops: { ...s.troops, china_west: 40, india_north: 10 } };
  const r = applyAction(s, { type: 'attack', actor: 'china', from: 'china_west', to: 'india_north', amount: 20 });
  assert.equal(r.ok, true);
  const c = r.state.conflicts.find((x) =>
    (x.a === 'china' && x.b === 'india') || (x.a === 'india' && x.b === 'china'));
  assert.ok(c, '冲突对登记');
  assert.equal(c.territoryId, 'india_north');
  assert.equal(c.sinceTick, r.state.tick);
  // 7 个月无新交战后自动移除（旁观推进，AI 可能再战印度——只查该对 lastTick 过期逻辑）
  const stale = { ...r.state, conflicts: [{ a: 'china', b: 'brazil', territoryId: 'brazil_north',
    sinceTick: r.state.tick - 10, lastTick: r.state.tick - 7 }] };
  const later = tickWorld(stale).state;
  assert.equal(later.conflicts.some((x) => x.b === 'brazil'), false, '过期冲突移除');
});

test('AI 会结盟与打贸易/科技战（整局事件与计数）', () => {
  let s = createWorldGame({ player: 'brazil', level: 2, seed: 42 });
  let guard = 0;
  while (s.phase === 'playing' && guard++ < 300) s = tickWorld(s, { botPlayer: true }).state;
  assert.equal(s.phase, 'finished');
  assert.ok(s.eventHistory.some((e) => e.kind === 'alliance'), 'AI 之间结盟');
  const totals = Object.values(s.stats).reduce((acc, st) => ({
    tradeWar: acc.tradeWar + st.tradeWar, techWar: acc.techWar + st.techWar,
    ally: acc.ally + st.ally,
  }), { tradeWar: 0, techWar: 0, ally: 0 });
  assert.ok(totals.ally >= 1 && totals.tradeWar >= 1 && totals.techWar >= 1,
    JSON.stringify(totals));
  assert.notEqual(s.reason, 'peace', 'bot 操控不触发和平胜利（贡献只记真人）');
  assert.ok(s.result && s.result.kind === s.reason, '终局 result 与 reason 一致');
});

test('投降：领土中立化、驻军解散、基建降级、关系解除、转入观战', () => {
  let s = createWorldGame({ player: 'china', level: 2, seed: 7 });
  const lands = territoriesOf(s, 'china').slice();
  s = { ...s,
    reserves: { ...s.reserves, china: 50 },
    troops: { ...s.troops, china_east: 40 },
    infra: { ...s.infra, china_east: 3, china_north: 1 },
    air: { ...s.air, china: 2 }, navy: { ...s.navy, china: 1 },
    nukes: { ...s.nukes, china: 1 },
    pending: [{ faction: 'china', kind: 'tech', to: 'china_east', readyTick: 99 }],
    alliances: { ...s.alliances, china: ['russia'], russia: ['china'] },
    truces: { 'china|india': 99 }, tradeCd: { 'china|korea': 99 },
    tradePartners: { 'china|korea': 0 }, wars: { 'china|japan': 0 },
    grudges: { 'china|japan': 99 },
    embargoes: { china: { by: 'usa', untilTick: 99, mult: 0.82 },
      india: { by: 'china', untilTick: 99, mult: 0.82 } },
    conflicts: [{ a: 'china', b: 'japan', territoryId: 'korea', sinceTick: 0, lastTick: 0 }],
  };
  const r = applyAction(s, { type: 'surrender', actor: 'china' });
  assert.equal(r.ok, true);
  const t = r.state;
  assert.equal(territoriesOf(t, 'china').length, 0, '全部领土不再属玩家');
  for (const id of lands) {
    assert.equal(t.owners[id], NEUTRAL, `${id} 转中立`);
    assert.ok(t.troops[id] >= SURRENDER_RULES.garrisonMin
      && t.troops[id] <= SURRENDER_RULES.garrisonMax, `${id} 中立驻军低值`);
  }
  assert.equal(t.troops.china_east, 6, '40 兵解散后中立驻军封顶 6');
  assert.equal(t.infra.china_east, 2, '基建降 1 级保留');
  assert.equal(t.infra.china_north, 0, '基建降级不为负');
  assert.equal(t.reserves.china, 0, '预备队清零');
  assert.equal(t.air.china + t.navy.china + t.nukes.china, 0, '空海核解散');
  assert.equal(t.pending.length, 0, '在建队列取消');
  assert.deepEqual(t.alliances.china, [], '同盟解除');
  assert.deepEqual(t.alliances.russia, [], '同盟对称解除');
  assert.deepEqual(t.truces, {}, '停战解除');
  assert.deepEqual(t.tradeCd, {}, '贸易冷却解除');
  assert.deepEqual(t.wars, {}, '交战记录解除');
  assert.deepEqual(t.embargoes, {}, '贸易战封锁解除');
  assert.deepEqual(t.conflicts, [], '冲突对解除');
  assert.equal(t.spectating, true, '转入观战');
  assert.equal(t.playerSurrendered, true);
  assert.equal(t.surrendered.faction, 'china');
  assert.equal(t.surrendered.landCount, lands.length);
  assert.equal(t.defeated.china.surrendered, true, '战败登记带投降标记');
  assert.equal(r.event.eventNames[0].kind, 'surrender');
  assert.equal(r.event.eventNames[0].zh, '中国投降');
  assert.equal(r.event.eventNames[0].major, true, '大事件标记供 UI 大字呈现');
  const hist = t.eventHistory.find((e) => e.kind === 'surrender');
  assert.ok(hist && hist.major === true && hist.landCount === lands.length, '事件史入大事件');
  assert.equal(t.humanStats.surrender, 1, '真人动作计数');
  assert.equal(worldStatus(t).playerSurrendered, true);
  // 观战推进不崩、AI 打完结算
  let end = t; let guard = 0;
  while (end.phase === 'playing' && guard++ < 300) end = tickWorld(end).state;
  assert.equal(end.phase, 'finished', '投降后观战到结算');
  assert.notEqual(end.winner, 'china');
});

test('投降防重复/AI 不可投降/已战败与已结束不可投降/投降后不可换势力', () => {
  const s = createWorldGame({ player: 'china', level: 2, seed: 7 });
  assert.equal(applyAction(s, { type: 'surrender', actor: 'usa' }).reason, 'notPlayer',
    'AI 势力不可投降');
  const r = applyAction(s, { type: 'surrender', actor: 'china' });
  assert.equal(r.ok, true);
  assert.equal(applyAction(r.state, { type: 'surrender', actor: 'china' }).reason,
    'alreadySurrendered', '不可重复投降');
  assert.equal(switchPlayer(r.state, 'usa').ok, false, '投降后操控结束不可换势力');
  // 已战败（无领土）不可投降
  const owners = { ...s.owners };
  for (const id of territoriesOf(s, 'china')) owners[id] = NEUTRAL;
  const defeated = { ...s, owners, playerDefeated: true };
  assert.equal(applyAction(defeated, { type: 'surrender', actor: 'china' }).reason, 'defeated');
  // 旁观期不可投降
  assert.equal(applyAction(startSpectating(s), { type: 'surrender', actor: 'china' }).reason,
    'notPlayer');
  // 已终局不可投降
  const finished = { ...s, phase: 'finished', winner: 'usa', reason: 'yearLimit' };
  assert.equal(applyAction(finished, { type: 'surrender', actor: 'china' }).reason, 'finished');
  // 整局 bot 模拟 AI 从不投降
  let g = createWorldGame({ player: 'brazil', level: 2, seed: 42 });
  let guard = 0;
  while (g.phase === 'playing' && guard++ < 300) g = tickWorld(g, { botPlayer: true }).state;
  assert.equal(g.surrendered, null, 'AI 不主动投降');
  assert.ok(!g.eventHistory.some((e) => e.kind === 'surrender'));
});

test('投降评析：数据/提示词/本地兜底带投降结局标记', () => {
  let s = createWorldGame({ player: 'china', level: 2, seed: 7 });
  s = advanceMonths(s, 24).state;
  s = applyAction(s, { type: 'surrender', actor: 'china' }).state;
  let guard = 0;
  while (s.phase === 'playing' && guard++ < 300) s = tickWorld(s).state;
  assert.equal(s.phase, 'finished');
  const d = worldReviewData(s);
  assert.equal(d.playerSurrendered, true);
  assert.equal(d.surrendered.faction, 'china');
  assert.equal(d.won, false);
  assert.equal(d.ranked.find((x) => x.id === 'china').surrendered, true);
  assert.ok(d.majorEvents.some((e) => e.kind === 'surrender'), '重大事件含投降');
  assert.ok(buildWorldReviewPrompt(s, 'zh').includes('主动投降'), '中文提示词标投降');
  assert.ok(buildWorldReviewPrompt(s, 'en').includes('surrendered'), '英文提示词标投降');
  assert.ok(localWorldReview(s, 'zh').includes('投降'), '本地兜底中文标投降');
  assert.ok(localWorldReview(s, 'en').includes('surrendered'), '本地兜底英文标投降');
});

test('核打击加强：驻军消灭约92%、基建清零、辐射60月、邻近波及、整体惩罚', () => {
  let s = createWorldGame({ player: 'usa', level: 2, seed: 5 });
  s = { ...s,
    nukes: { ...s.nukes, usa: 1 },
    troops: { ...s.troops, china_east: 50, china_north: 20, korea: 16 },
    infra: { ...s.infra, china_east: 3, china_north: 2, korea: 1 },
    reserves: { ...s.reserves, china: 100 },
  };
  const incomeBefore = incomeFor(s, 'china');
  const r = applyAction(s, { type: 'nukeLaunch', actor: 'usa', to: 'china_east' });
  assert.equal(r.ok, true);
  const t = r.state; const ev = r.event;
  assert.equal(t.troops.china_east, 4, '50 兵只剩 4（消灭 92%）');
  assert.ok(ev.defenderLoss / 50 >= 0.8 && ev.defenderLoss / 50 <= 0.95, '消灭率 80-95%');
  assert.equal(t.infra.china_east, 0, '基建清零');
  assert.equal(ev.infraLoss, 3);
  assert.ok(radiationActive(t, 'china_east'), '辐射区生效');
  assert.equal(t.radiation.china_east - t.tick, NUKE_EFFECTS.radiationMonths, '辐射 60 个月');
  // 邻近波及：驻军 -30%、基建 -1、fallout 24 个月（含第三方韩国）
  assert.equal(t.troops.china_north, 14, '邻近驻军 20→14');
  assert.equal(t.infra.china_north, 1, '邻近基建 -1');
  assert.equal(t.troops.korea, 12, '第三方邻地同样波及');
  assert.equal(t.infra.korea, 0);
  assert.ok(falloutActive(t, 'china_north') && falloutActive(t, 'korea'));
  assert.equal(t.fallout.china_north - t.tick, NUKE_EFFECTS.falloutMonths);
  assert.ok(ev.neighborLosses.length >= 3 && ev.neighborTroopsLoss > 0, '战报带邻近损失数字');
  assert.ok(ev.eventNames[0].zh.includes(`驻军-${ev.defenderLoss}`), '事件名带具体损失');
  // 被打击国家整体：预备队 -35%、核冲击 18 个月、收入大跌
  assert.equal(ev.reservesLoss, 35, '预备队损失 35%');
  assert.equal(t.reserves.china, 65);
  assert.ok(nukeShockActive(t, 'china'), '核冲击期');
  assert.equal(t.nukeShock.china - t.tick, NUKE_EFFECTS.shockMonths);
  assert.ok(ev.victimIncomeAfter < incomeBefore * 0.6,
    `收入大跌 ${incomeBefore}→${ev.victimIncomeAfter}`);
  assert.equal(incomeFor(t, 'china'), ev.victimIncomeAfter);
  // 起义风险：辐射区与 fallout 区都显著高于打击前
  assert.ok(unrestScore(t, 'china_east') > unrestScore(s, 'china_east') + 2, '辐射区起义风险升');
  assert.ok(unrestScore(t, 'china_north') > unrestScore(s, 'china_north'), 'fallout 区起义风险升');
  // 辐射区增兵效率减半（驻军恢复受限）
  const rf = applyAction(t, { type: 'reinforce', actor: 'china', to: 'china_east', amount: 10 });
  assert.equal(rf.ok, true);
  assert.equal(rf.event.added, 5, '辐射区增兵 10 只入驻 5');
  assert.equal(rf.state.troops.china_east, 9);
  // 打击方制裁与发射冷却
  assert.ok(t.sanctions.usa - t.tick === NUKE_EFFECTS.sanctionMonths, '制裁 18 个月');
  const again = { ...t, nukes: { ...t.nukes, usa: 1 } };
  assert.equal(applyAction(again, { type: 'nukeLaunch', actor: 'usa', to: 'india_north' }).reason,
    'cooldown', '发射冷却防连刷');
  assert.equal(NUKE_COOLDOWN, 18);
});

test('核打击后恢复：冲击/辐射到期解除，被打击势力不瞬间必死', () => {
  let s = createWorldGame({ player: 'usa', level: 2, seed: 5 });
  s = { ...s, nukes: { ...s.nukes, usa: 1 },
    troops: { ...s.troops, china_east: 50 },
    reserves: { ...s.reserves, china: 100 } };
  const hit = applyAction(s, { type: 'nukeLaunch', actor: 'usa', to: 'china_east' }).state;
  assert.ok(territoriesOf(hit, 'china').length >= 4, '领土未被核打击直接夺走');
  assert.ok(totalTroops(hit, 'china') > 0 && incomeFor(hit, 'china') >= 2, '元气大伤但有收入下限');
  // 冲击 18 个月后解除、fallout 24 个月后解除、辐射 60 个月后解除
  const afterShock = { ...hit, tick: hit.tick + NUKE_EFFECTS.shockMonths + 1 };
  assert.equal(nukeShockActive(afterShock, 'china'), false, '核冲击到期');
  const afterFallout = { ...hit, tick: hit.tick + NUKE_EFFECTS.falloutMonths + 1 };
  assert.equal(falloutActive(afterFallout, 'china_north'), false, 'fallout 到期');
  assert.equal(radiationActive(afterFallout, 'china_east'), true, '辐射仍在');
  const afterRad = { ...hit, tick: hit.tick + NUKE_EFFECTS.radiationMonths + 1 };
  assert.equal(radiationActive(afterRad, 'china_east'), false, '辐射到期');
  assert.ok(incomeFor(afterRad, 'china') > incomeFor(hit, 'china'), '收入逐步恢复');
});
