// world.js —— 世界棋局核心逻辑（2026-12-19 新增，单人 vs AI）。
// 灵感：地图沙盘推演的视觉语言（深色底图、势力分色、年份推进、兵力对比），
// 玩法为本站原创回合制领土扩张：增兵 / 进攻相邻领地 / AI 势力行动 / 随机事件。
// 纯函数、零依赖；随机数走 state.rngState（确定性 LCG），可单测复现。

export const WORLD_START_YEAR = 2026;
export const WORLD_END_YEAR = 2045;
export const WORLD_WIN_SHARE = 0.6; // 占领 60% 领地获胜

export const FACTIONS = [
  { id: 'china', zh: '中国', en: 'China', color: '#e5484d', trait: 'income', traitZh: '基建狂魔：收入 +20%', traitEn: 'Infrastructure: +20% income' },
  { id: 'usa', zh: '美国', en: 'United States', color: '#3e8ef7', trait: 'attack', traitZh: '全球投送：进攻 +15%', traitEn: 'Global reach: +15% attack' },
  { id: 'russia', zh: '俄罗斯', en: 'Russia', color: '#9b6dd6', trait: 'defense', traitZh: '纵深防御：防守 +15%', traitEn: 'Deep defense: +15% defense' },
  { id: 'eu', zh: '欧盟', en: 'European Union', color: '#f2c94c', trait: 'trade', traitZh: '统一市场：每块领地收入 +1', traitEn: 'Single market: +1 income per territory' },
  { id: 'india', zh: '印度', en: 'India', color: '#f2994a', trait: 'growth', traitZh: '人口红利：每年额外 +3 兵力', traitEn: 'Demographics: +3 troops yearly' },
  { id: 'brazil', zh: '巴西', en: 'Brazil', color: '#27ae60', trait: 'neutral', traitZh: '南美霸主：进攻中立领地 +25%', traitEn: 'South America: +25% vs neutrals' },
  { id: 'japan', zh: '日本', en: 'Japan', color: '#eb7fb0', trait: 'island', traitZh: '岛链防线：本土防守 +30%', traitEn: 'Island chain: +30% home defense' },
  { id: 'au', zh: '非洲联盟', en: 'African Union', color: '#2fd4c4', trait: 'growth2', traitZh: '大陆崛起：收入随领地加速增长', traitEn: 'Rising continent: income scales with land' },
];
export const NEUTRAL = 'neutral';
export const NEUTRAL_COLOR = '#5a5348';

// poly: 简化多边形（viewBox 1000x540），原创粗轮廓，可辨认世界格局即可。
// owner: 开局归属（势力 id 或 neutral）；troops: 开局驻军；income: 每年收入。
const T = (id, zh, en, cx, cy, poly, owner, troops, income) =>
  ({ id, zh, en, cx, cy, poly, owner, troops, income });
export const TERRITORIES = [
  T('alaska', '阿拉斯加', 'Alaska', 62, 92, '18,78 70,58 112,74 104,112 58,126 22,112', 'usa', 6, 1),
  T('canada', '加拿大', 'Canada', 168, 92, '112,74 196,52 252,70 238,118 176,132 104,112', NEUTRAL, 7, 2),
  T('greenland', '格陵兰', 'Greenland', 292, 58, '258,34 318,26 340,58 306,88 262,76', NEUTRAL, 4, 1),
  T('usa_west', '美国西部', 'US West', 128, 168, '58,126 104,112 176,132 168,196 96,208 62,172', 'usa', 12, 3),
  T('usa_east', '美国东部', 'US East', 208, 172, '176,132 238,118 262,150 238,204 168,196', 'usa', 12, 3),
  T('mexico', '墨西哥', 'Mexico', 138, 238, '96,208 168,196 186,232 150,268 108,250', NEUTRAL, 7, 2),
  T('central_america', '中美洲', 'Central America', 190, 272, '150,268 186,232 214,252 206,292 172,292', NEUTRAL, 5, 1),
  T('andes', '安第斯北部', 'Northern Andes', 238, 322, '206,292 252,292 272,332 238,366 210,340', NEUTRAL, 6, 2),
  T('brazil', '巴西', 'Brazil', 302, 356, '252,292 330,306 348,362 302,412 252,392 238,366 272,332', 'brazil', 13, 3),
  T('argentina', '阿根廷', 'Argentina', 268, 448, '252,392 302,412 292,492 256,500 238,438', NEUTRAL, 6, 2),
  T('iceland', '冰岛', 'Iceland', 398, 78, '378,66 420,60 428,88 392,96', NEUTRAL, 3, 1),
  T('uk', '英伦诸岛', 'British Isles', 428, 128, '408,104 442,100 450,140 424,158 406,138', NEUTRAL, 6, 2),
  T('scandinavia', '斯堪的纳维亚', 'Scandinavia', 500, 92, '466,58 532,52 548,104 500,128 468,106', NEUTRAL, 5, 2),
  T('west_europe', '西欧', 'Western Europe', 462, 168, '424,158 450,140 500,128 516,176 478,204 438,192', 'eu', 11, 3),
  T('east_europe', '东欧', 'Eastern Europe', 540, 162, '500,128 548,104 592,132 576,192 516,176', 'eu', 10, 2),
  T('russia_west', '俄罗斯西部', 'Western Russia', 624, 112, '548,104 660,74 692,124 640,168 592,132', 'russia', 12, 3),
  T('siberia', '西伯利亚', 'Siberia', 772, 92, '660,74 852,52 902,96 856,148 720,150 692,124', 'russia', 11, 2),
  T('central_asia', '中亚', 'Central Asia', 668, 192, '592,132 640,168 720,150 742,204 668,232 600,214', NEUTRAL, 7, 2),
  T('middle_east', '中东', 'Middle East', 592, 244, '516,176 576,192 600,214 612,268 556,292 518,248', NEUTRAL, 8, 3),
  T('north_africa', '北非', 'North Africa', 486, 272, '438,192 478,204 518,248 556,292 520,330 448,322 424,262', NEUTRAL, 7, 2),
  T('west_africa', '西非', 'West Africa', 448, 368, '424,262 448,322 520,330 512,404 448,420 416,344', NEUTRAL, 6, 2),
  T('central_africa', '中非', 'Central Africa', 538, 372, '520,330 584,330 596,404 512,404', 'au', 10, 2),
  T('east_africa', '东非', 'East Africa', 614, 356, '556,292 612,268 648,318 620,404 596,404 584,330', NEUTRAL, 6, 2),
  T('south_africa', '南非', 'Southern Africa', 548, 452, '448,420 512,404 596,404 620,404 588,492 500,496', 'au', 10, 2),
  T('madagascar', '马达加斯加', 'Madagascar', 648, 448, '628,410 660,414 656,486 630,478', NEUTRAL, 4, 1),
  T('india', '印度', 'India', 700, 292, '668,232 742,204 762,262 724,340 676,322 652,272', 'india', 13, 3),
  T('china_west', '中国西部', 'Western China', 770, 222, '720,150 856,148 842,222 762,262 742,204', 'china', 11, 2),
  T('mongolia', '蒙古高原', 'Mongolia', 842, 178, '856,148 902,96 946,132 916,196 842,222', NEUTRAL, 5, 1),
  T('china_east', '中国东部', 'Eastern China', 838, 272, '762,262 842,222 916,196 922,272 862,322 792,310', 'china', 14, 3),
  T('korea', '朝鲜半岛', 'Korea', 916, 238, '916,196 946,132 972,168 948,258 922,272', NEUTRAL, 6, 2),
  T('japan', '日本', 'Japan', 968, 222, '948,168 986,150 992,232 962,286 948,258', 'japan', 12, 3),
  T('se_asia', '东南亚', 'Southeast Asia', 796, 348, '724,340 792,310 862,322 838,396 772,402', NEUTRAL, 7, 2),
  T('indonesia', '印尼群岛', 'Indonesia', 838, 438, '772,402 838,396 902,420 884,468 796,462', NEUTRAL, 6, 2),
  T('australia', '澳大利亚', 'Australia', 872, 478, '796,462 884,468 930,452 946,508 838,522', NEUTRAL, 7, 2),
  T('pacific', '太平洋诸岛', 'Pacific Islands', 958, 372, '902,420 962,360 990,398 946,452 930,452', NEUTRAL, 4, 1),
  T('new_zealand', '新西兰', 'New Zealand', 962, 500, '946,508 984,478 992,520 956,532', NEUTRAL, 3, 1),
];
const PAIRS = [
  ['alaska', 'canada'], ['alaska', 'usa_west'], ['alaska', 'siberia'], // 白令海峡
  ['canada', 'usa_west'], ['canada', 'usa_east'], ['canada', 'greenland'],
  ['greenland', 'iceland'], ['greenland', 'usa_east'],
  ['usa_west', 'usa_east'], ['usa_west', 'mexico'], ['usa_east', 'mexico'],
  ['mexico', 'central_america'], ['central_america', 'andes'],
  ['andes', 'brazil'], ['brazil', 'argentina'], ['brazil', 'west_africa'], // 大西洋航线
  ['iceland', 'uk'], ['iceland', 'scandinavia'],
  ['uk', 'west_europe'], ['uk', 'scandinavia'],
  ['scandinavia', 'west_europe'], ['scandinavia', 'east_europe'], ['scandinavia', 'russia_west'],
  ['west_europe', 'east_europe'], ['west_europe', 'north_africa'],
  ['east_europe', 'russia_west'], ['east_europe', 'middle_east'],
  ['russia_west', 'siberia'], ['russia_west', 'central_asia'],
  ['siberia', 'central_asia'], ['siberia', 'mongolia'], ['siberia', 'china_west'],
  ['central_asia', 'middle_east'], ['central_asia', 'india'], ['central_asia', 'china_west'],
  ['middle_east', 'north_africa'], ['middle_east', 'east_africa'], ['middle_east', 'india'],
  ['north_africa', 'west_africa'], ['north_africa', 'central_africa'], ['north_africa', 'east_africa'],
  ['west_africa', 'central_africa'], ['west_africa', 'south_africa'],
  ['central_africa', 'east_africa'], ['central_africa', 'south_africa'],
  ['east_africa', 'south_africa'], ['east_africa', 'madagascar'], ['south_africa', 'madagascar'],
  ['india', 'china_west'], ['india', 'se_asia'],
  ['china_west', 'mongolia'], ['china_west', 'china_east'],
  ['mongolia', 'china_east'], ['mongolia', 'korea'],
  ['china_east', 'korea'], ['china_east', 'se_asia'], ['china_east', 'japan'],
  ['korea', 'japan'],
  ['se_asia', 'indonesia'], ['indonesia', 'australia'], ['indonesia', 'pacific'],
  ['australia', 'pacific'], ['australia', 'new_zealand'], ['pacific', 'new_zealand'],
  ['pacific', 'japan'], ['pacific', 'usa_west'], // 太平洋航线
];
export const ADJACENCY = {};
for (const t of TERRITORIES) ADJACENCY[t.id] = [];
for (const [a, b] of PAIRS) { ADJACENCY[a].push(b); ADJACENCY[b].push(a); }
export const TERRITORY_BY_ID = Object.fromEntries(TERRITORIES.map((t) => [t.id, t]));
export const FACTION_BY_ID = Object.fromEntries(FACTIONS.map((f) => [f.id, f]));

export const EVENTS = [
  { id: 'harvest', zh: '大丰收', en: 'Bumper Harvest', descZh: '粮食丰收，{faction} 获得 +6 兵力。', descEn: 'A great harvest grants {faction} +6 troops.', kind: 'troops', amount: 6 },
  { id: 'tech', zh: '科技突破', en: 'Tech Breakthrough', descZh: '{faction} 军事科技突破，获得 +8 兵力。', descEn: '{faction} makes a military breakthrough: +8 troops.', kind: 'troops', amount: 8 },
  { id: 'crisis', zh: '经济危机', en: 'Economic Crisis', descZh: '经济危机冲击 {faction}，损失 5 兵力。', descEn: 'An economic crisis hits {faction}: -5 troops.', kind: 'troops', amount: -5 },
  { id: 'alliance', zh: '联盟增援', en: 'Alliance Aid', descZh: '盟友向 {faction} 输送增援，+5 兵力。', descEn: 'Allies reinforce {faction}: +5 troops.', kind: 'troops', amount: 5 },
  { id: 'rebellion', zh: '边境叛乱', en: 'Border Rebellion', descZh: '{faction} 边境叛乱，损失 4 兵力。', descEn: 'A border rebellion costs {faction} 4 troops.', kind: 'troops', amount: -4 },
  { id: 'boom', zh: '经济腾飞', en: 'Economic Boom', descZh: '{faction} 经济腾飞，本年收入翻倍。', descEn: '{faction} booms: double income this year.', kind: 'income2', amount: 0 },
];

function nextRand(state) {
  // LCG 高位取随机，避免低位退化（飞行棋同款教训）
  state.rngState = (Math.imul(state.rngState, 1103515245) + 12345) >>> 0;
  return ((state.rngState >>> 9) % 100000) / 100000;
}
function clone(state) {
  return {
    ...state,
    owners: { ...state.owners },
    troops: { ...state.troops },
    log: state.log.slice(),
  };
}

export function createWorldGame(options = {}) {
  const player = FACTION_BY_ID[options.player] ? options.player : 'china';
  const level = Math.min(5, Math.max(1, options.level || 2));
  const owners = {}; const troops = {};
  for (const t of TERRITORIES) { owners[t.id] = t.owner; troops[t.id] = t.troops; }
  const state = {
    player, level,
    year: WORLD_START_YEAR,
    owners, troops,
    reserve: 0,
    rngState: (options.seed || 20261219) >>> 0,
    phase: 'playing', winner: null, reason: '',
    log: [],
  };
  state.reserve = incomeFor(state, player);
  return state;
}

export function territoriesOf(state, faction) {
  return TERRITORIES.filter((t) => state.owners[t.id] === faction).map((t) => t.id);
}
export function totalTroops(state, faction) {
  return territoriesOf(state, faction).reduce((s, id) => s + state.troops[id], 0);
}
export function incomeFor(state, faction) {
  const ids = territoriesOf(state, faction);
  if (!ids.length) return 0;
  let base = ids.reduce((s, id) => s + TERRITORY_BY_ID[id].income, 0) + Math.floor(ids.length / 3);
  const trait = FACTION_BY_ID[faction] && FACTION_BY_ID[faction].trait;
  if (trait === 'income') base = Math.round(base * 1.2);
  if (trait === 'trade') base += ids.length;
  if (trait === 'growth') base += 3;
  if (trait === 'growth2') base += Math.floor(ids.length * ids.length / 6);
  return Math.max(3, base);
}
function attackMod(state, faction, targetId) {
  const trait = FACTION_BY_ID[faction] && FACTION_BY_ID[faction].trait;
  let m = 1;
  if (trait === 'attack') m += 0.15;
  if (trait === 'neutral' && state.owners[targetId] === NEUTRAL) m += 0.25;
  return m;
}
function defenseMod(state, faction, terrId) {
  const trait = FACTION_BY_ID[faction] && FACTION_BY_ID[faction].trait;
  let m = 1;
  if (trait === 'defense') m += 0.15;
  if (trait === 'island' && terrId === 'japan') m += 0.3;
  return m;
}

/** 增兵：把预备队 n 投入己方领地。非法返回 {state, ok:false}。 */
export function reinforce(state, terrId, n) {
  if (state.phase !== 'playing' || state.owners[terrId] !== state.player) return { state, ok: false };
  const amount = Math.min(Math.max(0, Math.floor(n) || 0), state.reserve);
  if (!amount) return { state, ok: false };
  const s = clone(state);
  s.reserve -= amount;
  s.troops[terrId] += amount;
  return { state: s, ok: true, amount };
}

/**
 * 进攻结算（通用，AI 也走这里）：from 派出 commit 兵力打相邻 to。
 * 返回 { state, ok, captured, attackerLoss, defenderLoss }，不改入参。
 */
export function attack(state, fromId, toId, commit) {
  const atkFaction = state.owners[fromId];
  const defFaction = state.owners[toId];
  if (!atkFaction || atkFaction === NEUTRAL || atkFaction === defFaction) return { state, ok: false };
  if (!ADJACENCY[fromId] || !ADJACENCY[fromId].includes(toId)) return { state, ok: false };
  const maxCommit = state.troops[fromId] - 1; // 至少留 1 守家
  const send = Math.min(Math.max(0, Math.floor(commit) || 0), maxCommit);
  if (send < 1) return { state, ok: false };
  const s = clone(state);
  const atkPower = send * (0.85 + nextRand(s) * 0.5) * attackMod(s, atkFaction, toId);
  const defTroops = s.troops[toId];
  const defPower = defTroops * (0.9 + nextRand(s) * 0.45) * defenseMod(s, defFaction, toId);
  s.troops[fromId] -= send;
  if (atkPower > defPower) {
    const survivors = Math.max(1, Math.round(send - (defPower / atkPower) * send * 0.7));
    s.owners[toId] = atkFaction;
    s.troops[toId] = survivors;
    return { state: s, ok: true, captured: true, attackerLoss: send - survivors, defenderLoss: defTroops, from: fromId, to: toId, by: atkFaction, against: defFaction };
  }
  const defLoss = Math.min(defTroops - 1, Math.floor((atkPower / defPower) * defTroops * 0.6));
  s.troops[toId] = defTroops - Math.max(0, defLoss);
  return { state: s, ok: true, captured: false, attackerLoss: send, defenderLoss: Math.max(0, defLoss), from: fromId, to: toId, by: atkFaction, against: defFaction };
}

export function worldStatus(state) {
  const mine = territoriesOf(state, state.player).length;
  if (mine === 0) return { phase: 'finished', winner: 'ai', reason: 'eliminated' };
  if (mine >= Math.ceil(TERRITORIES.length * WORLD_WIN_SHARE)) {
    return { phase: 'finished', winner: state.player, reason: 'domination' };
  }
  for (const f of FACTIONS) {
    if (f.id === state.player) continue;
    if (territoriesOf(state, f.id).length >= Math.ceil(TERRITORIES.length * WORLD_WIN_SHARE)) {
      return { phase: 'finished', winner: f.id, reason: 'domination' };
    }
  }
  if (state.year > WORLD_END_YEAR) {
    const ranked = FACTIONS.map((f) => ({ id: f.id, n: territoriesOf(state, f.id).length }))
      .sort((a, b) => b.n - a.n);
    return { phase: 'finished', winner: ranked[0].id, reason: 'yearLimit', ranked };
  }
  return { phase: 'playing', winner: null, reason: '' };
}

function aiTakeTurn(s, faction, reports) {
  let ids = territoriesOf(s, faction);
  if (!ids.length) return s;
  // 增兵：收入投到边境领地（与非己方相邻者优先，兵力最弱的边境优先）
  let pool = incomeFor(s, faction);
  const border = () => territoriesOf(s, faction)
    .filter((id) => ADJACENCY[id].some((nb) => s.owners[nb] !== faction))
    .sort((a, b) => s.troops[a] - s.troops[b]);
  let guard = 0;
  while (pool > 0 && guard++ < 60) {
    const b = border();
    const target = b.length ? b[0] : territoriesOf(s, faction)[0];
    const put = Math.min(pool, 4);
    s.troops[target] += put;
    pool -= put;
  }
  // 进攻：按难度决定次数与激进程度；只打有胜算（兵力占优）的目标，不送人头
  const maxAttacks = [0, 1, 1, 2, 2, 3][s.level];
  const ratioNeeded = [0, 2.0, 1.7, 1.45, 1.25, 1.1][s.level];
  for (let i = 0; i < maxAttacks; i++) {
    ids = territoriesOf(s, faction);
    let best = null;
    for (const from of ids) {
      if (s.troops[from] < 4) continue;
      for (const to of ADJACENCY[from]) {
        if (s.owners[to] === faction) continue;
        const ratio = (s.troops[from] - 1) / Math.max(1, s.troops[to]);
        // 优先打中立（扩张快）、其次打玩家（高难度更针对）、弱者优先
        let score = ratio + (s.owners[to] === NEUTRAL ? 0.25 : 0)
          + (s.owners[to] === s.player ? (s.level >= 4 ? 0.3 : 0.05) : 0)
          + nextRand(s) * (s.level <= 2 ? 0.5 : 0.12);
        if (ratio >= ratioNeeded && (!best || score > best.score)) best = { from, to, score };
      }
    }
    if (!best) break;
    const commit = Math.max(1, Math.floor((s.troops[best.from] - 1) * (s.level >= 4 ? 0.85 : 0.65)));
    const r = attack(s, best.from, best.to, commit);
    if (!r.ok) break;
    s = r.state;
    reports.push({
      kind: 'attack', by: faction, from: best.from, to: best.to,
      captured: r.captured, against: r.against, year: s.year,
      owners: { ...s.owners }, troops: { ...s.troops },
    });
    if (worldStatus(s).phase === 'finished') break;
  }
  return s;
}

/**
 * 结束玩家回合：各 AI 势力行动 → 年份 +1 → 随机事件 → 玩家发收入。
 * 返回 { state, reports }，reports 含每步快照供 UI 逐步动画。
 */
export function endTurn(state) {
  if (state.phase !== 'playing') return { state, reports: [] };
  let s = clone(state);
  const reports = [];
  for (const f of FACTIONS) {
    if (f.id === s.player) continue;
    s = aiTakeTurn(s, f.id, reports);
    const st = worldStatus(s);
    if (st.phase === 'finished') {
      s.phase = 'finished'; s.winner = st.winner; s.reason = st.reason;
      return { state: s, reports };
    }
  }
  s.year += 1;
  // 随机事件（约 65% 触发，作用于随机存活势力，含玩家）
  let incomeBoost = 1;
  if (nextRand(s) < 0.65) {
    const alive = FACTIONS.filter((f) => territoriesOf(s, f.id).length > 0);
    const target = alive[Math.floor(nextRand(s) * alive.length)];
    const ev = EVENTS[Math.floor(nextRand(s) * EVENTS.length)];
    if (ev.kind === 'troops') {
      const ids = territoriesOf(s, target.id);
      if (ev.amount > 0) {
        // 加到最弱边境
        const border = ids.filter((id) => ADJACENCY[id].some((nb) => s.owners[nb] !== target.id));
        const t = (border.length ? border : ids).sort((a, b) => s.troops[a] - s.troops[b])[0];
        s.troops[t] += ev.amount;
      } else {
        let left = -ev.amount;
        const sorted = ids.slice().sort((a, b) => s.troops[b] - s.troops[a]);
        for (const id of sorted) {
          if (left <= 0) break;
          const cut = Math.min(left, s.troops[id] - 1);
          if (cut > 0) { s.troops[id] -= cut; left -= cut; }
        }
      }
    } else if (ev.kind === 'income2' && target.id === s.player) {
      incomeBoost = 2;
    } else if (ev.kind === 'income2') {
      const ids = territoriesOf(s, target.id);
      s.troops[ids[0]] += incomeFor(s, target.id);
    }
    reports.push({
      kind: 'event', eventId: ev.id, faction: target.id, year: s.year,
      owners: { ...s.owners }, troops: { ...s.troops },
    });
  }
  const st = worldStatus(s);
  if (st.phase === 'finished') {
    s.phase = 'finished'; s.winner = st.winner; s.reason = st.reason;
    return { state: s, reports };
  }
  s.reserve += incomeFor(s, s.player) * incomeBoost;
  return { state: s, reports };
}

/** 玩家进攻后检查终局（UI 调用）。 */
export function settle(state) {
  const st = worldStatus(state);
  if (st.phase === 'finished' && state.phase !== 'finished') {
    const s = clone(state);
    s.phase = 'finished'; s.winner = st.winner; s.reason = st.reason;
    return s;
  }
  return state;
}
