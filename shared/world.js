// world.js —— 世界棋局核心逻辑（2026-12-19 新增；2026-12-26 大改：71 块领地、
// 贸易/基建/停战/科技四种新动作、重大事件命名、吸收平衡草案 v2 的难度缩放与
// 玩家补偿系数）。灵感：地图沙盘推演的视觉语言（深色底图、势力分色、年份推进、
// 兵力对比），玩法为本站原创回合制领土扩张。纯函数、零依赖；随机数走
// state.rngState（确定性 LCG），可单测复现。所有动作走 applyAction 统一入口，
// 返回事件描述（type/actor/from/to/partner/amount/result/eventNames）供 UI 动画与战报。

export const WORLD_START_YEAR = 2026;
export const WORLD_END_YEAR = 2045;
export const WORLD_WIN_SHARE = 0.6; // 占领 60% 领地获胜

export const FACTIONS = [
  { id: 'china', zh: '中国', en: 'China', color: '#e5484d', trait: 'income', traitZh: '基建狂魔：收入 +15%', traitEn: 'Infrastructure: +15% income' },
  { id: 'usa', zh: '美国', en: 'United States', color: '#3e8ef7', trait: 'attack', traitZh: '全球投送：进攻 +12%', traitEn: 'Global reach: +12% attack' },
  { id: 'russia', zh: '俄罗斯', en: 'Russia', color: '#9b6dd6', trait: 'defense', traitZh: '纵深防御：防守 +30%', traitEn: 'Deep defense: +30% defense' },
  { id: 'eu', zh: '欧盟', en: 'European Union', color: '#f2c94c', trait: 'trade', traitZh: '统一市场：每两块领地收入 +1', traitEn: 'Single market: +1 income per 2 territories' },
  { id: 'india', zh: '印度', en: 'India', color: '#f2994a', trait: 'growth', traitZh: '人口红利：每年额外 +3 兵力', traitEn: 'Demographics: +3 troops yearly' },
  { id: 'brazil', zh: '巴西', en: 'Brazil', color: '#27ae60', trait: 'neutral', traitZh: '南美霸主：进攻中立领地 +20%', traitEn: 'South America: +20% vs neutrals' },
  { id: 'japan', zh: '日本', en: 'Japan', color: '#eb7fb0', trait: 'island', traitZh: '岛链防线：本土防守 +50%、全境 +15%', traitEn: 'Island chain: +50% home defense, +15% elsewhere' },
  { id: 'au', zh: '非洲联盟', en: 'African Union', color: '#2fd4c4', trait: 'growth2', traitZh: '大陆崛起：收入随领地增长（封顶 +4）', traitEn: 'Rising continent: income scales with land (max +4)' },
];
export const NEUTRAL = 'neutral';
export const NEUTRAL_COLOR = '#5a5348';

// 平衡系数（吸收 2026-12-21 草案 v2 教训，2026-12-26 按 71 领地新图 bot 模拟再调）。
// AI 收入按难度缩放；玩家防守按难度加成；玩家选弱势势力得收入补偿（只作用于
// 玩家本人，该势力作 AI 时不吃补偿）；高难度再给玩家小幅收入补贴对冲 AI 针对。
export const AI_INCOME_SCALE = [0.70, 0.74, 0.80, 0.84, 0.90]; // L1..L5
export const PLAYER_DEFENSE_BONUS = [1.52, 1.42, 1.32, 1.22, 1.14];
export const PLAYER_ATTACK_BONUS = [1.15, 1.10, 1.06, 1.03, 1.00];
export const PLAYER_INCOME_COMP = {
  china: 1.50, usa: 1.05, russia: 1.40, eu: 0.85, india: 1.18, brazil: 1.18, japan: 1.32, au: 0.82,
};
export const PLAYER_LEVEL_COMP = [1, 1, 1.06, 1.22, 1.32]; // L4/L5 补贴
export const PLAYER_GARRISON_COMP = { china: 6, usa: 4, russia: 4, india: 3, japan: 8, brazil: 6 };

// 新动作规则常量
export const TRADE_COST = 2;        // 商队筹备费（预备队）
export const TRADE_COOLDOWN = 3;    // 同一对势力贸易冷却（年）
export const TRADE_PER_YEAR = 2;    // 每势力每年最多贸易次数
export const INVEST_COST = 8;       // 基建投资：花 8 预备队，领地永久 +1 收入（每地至多 3 级）
export const INVEST_MAX = 3;
export const TRUCE_COST = 4;        // 停战外交费；被拒退一半
export const TRUCE_YEARS = 3;       // 停战持续年数（期间互不侵犯）
export const TECH_COST = 10;        // 科技投资：花 10 预备队，攻防各 +4%（至多 5 级）
export const TECH_MAX = 5;
export const BATTLE_THRESHOLD = 30; // 双方投入兵力合计达到此数触发「会战」命名

// cx/cy 为标签坐标（viewBox 1000x540）；精确轮廓在 public/world-map-data.js
// （Natural Earth 公开数据懒加载）。poly 回退多边形由标签坐标生成小菱形占位，
// 仅在轮廓数据加载失败时兜底显示。capital: 首都/核心领地；hub: 贸易枢纽。
const T = (id, zh, en, cx, cy, owner, troops, income, flags = {}) => ({
  id, zh, en, cx, cy, owner, troops, income,
  capital: !!flags.capital, hub: !!flags.hub, capitalOf: flags.capital ? owner : null,
  poly: `${cx},${cy - 16} ${cx + 22},${cy} ${cx},${cy + 16} ${cx - 22},${cy}`,
});
export const TERRITORIES = [
  T('alaska', '阿拉斯加', 'Alaska', 78, 68, 'usa', 6, 1),
  T('canada_west', '加拿大西部', 'Western Canada', 172, 97, 'neutral', 5, 2),
  T('canada_east', '加拿大东部', 'Eastern Canada', 272, 115, 'neutral', 5, 2),
  T('greenland', '格陵兰', 'Greenland', 386, 43, 'neutral', 3, 1),
  T('usa_west', '美国西部', 'US West', 175, 158, 'usa', 11, 2),
  T('usa_central', '美国中部', 'US Central', 231, 162, 'usa', 11, 2),
  T('usa_east', '美国东部', 'US East', 281, 166, 'usa', 13, 3, {capital:true}),
  T('mexico', '墨西哥', 'Mexico', 217, 220, 'neutral', 6, 2),
  T('central_america', '中美洲', 'Central America', 256, 252, 'neutral', 4, 1, {hub:true}),
  T('caribbean', '加勒比', 'Caribbean', 286, 230, 'neutral', 3, 1),
  T('andes_north', '安第斯北部', 'Northern Andes', 306, 288, 'neutral', 5, 2),
  T('andes_south', '安第斯中部', 'Central Andes', 311, 353, 'neutral', 5, 2),
  T('brazil_north', '巴西北部', 'Northern Brazil', 339, 317, 'brazil', 10, 2),
  T('brazil_south', '巴西南部', 'Southern Brazil', 356, 367, 'brazil', 13, 3, {capital:true}),
  T('argentina_north', '阿根廷北部', 'Northern Argentina', 325, 403, 'neutral', 5, 2),
  T('argentina_south', '巴塔哥尼亚', 'Patagonia', 308, 461, 'neutral', 3, 1),
  T('chile', '智利', 'Chile', 304, 421, 'neutral', 4, 1),
  T('iceland', '冰岛', 'Iceland', 450, 68, 'neutral', 3, 1),
  T('britain', '英伦诸岛', 'British Isles', 494, 110, 'neutral', 6, 2, {hub:true}),
  T('iberia', '伊比利亚', 'Iberia', 489, 158, 'eu', 9, 2),
  T('france_benelux', '法兰西与低地', 'France & Benelux', 506, 133, 'eu', 12, 3, {capital:true}),
  T('germany_central', '中欧', 'Central Europe', 531, 121, 'eu', 12, 3),
  T('italy_balkans', '意大利与巴尔干', 'Italy & Balkans', 544, 148, 'eu', 10, 2),
  T('scandinavia', '斯堪的纳维亚', 'Scandinavia', 544, 76, 'neutral', 5, 2),
  T('baltic_poland', '波兰与波罗的海', 'Poland & Baltics', 558, 108, 'eu', 9, 2),
  T('east_europe', '东欧', 'Eastern Europe', 578, 130, 'neutral', 7, 2),
  T('caucasus', '高加索', 'Caucasus', 622, 151, 'neutral', 4, 1),
  T('russia_west', '俄罗斯西部', 'Western Russia', 617, 97, 'russia', 13, 3, {capital:true}),
  T('russia_urals', '乌拉尔', 'Urals', 708, 94, 'russia', 9, 2),
  T('siberia_west', '西西伯利亚', 'Western Siberia', 792, 76, 'russia', 8, 1),
  T('siberia_east', '东西伯利亚', 'Eastern Siberia', 875, 72, 'russia', 8, 1),
  T('russian_far_east', '俄罗斯远东', 'Russian Far East', 944, 86, 'russia', 9, 1),
  T('central_asia_west', '中亚西部', 'Western Central Asia', 675, 137, 'neutral', 6, 2),
  T('central_asia_east', '中亚东部', 'Eastern Central Asia', 694, 158, 'neutral', 6, 2),
  T('pakistan', '巴基斯坦', 'Pakistan', 693, 198, 'neutral', 6, 2),
  T('india_north', '印度北部', 'Northern India', 719, 209, 'india', 13, 3, {capital:true}),
  T('india_central', '印度中部', 'Central India', 717, 232, 'india', 11, 2),
  T('india_south', '印度南部', 'Southern India', 715, 263, 'india', 10, 2),
  T('bengal_himalaya', '孟加拉与喜马拉雅', 'Bengal & Himalayas', 747, 212, 'neutral', 5, 2),
  T('turkey', '土耳其', 'Turkey', 592, 162, 'neutral', 7, 2, {hub:true}),
  T('levant', '黎凡特与两河', 'Levant & Mesopotamia', 611, 184, 'neutral', 6, 2),
  T('arabia', '阿拉伯半岛', 'Arabia', 625, 216, 'neutral', 6, 2),
  T('iran', '波斯', 'Persia', 647, 187, 'neutral', 7, 2),
  T('maghreb', '马格里布', 'Maghreb', 506, 202, 'neutral', 6, 2),
  T('libya_egypt', '利比亚与埃及', 'Libya & Egypt', 561, 205, 'neutral', 6, 2, {hub:true}),
  T('sahel_west', '西萨赫勒', 'Western Sahel', 506, 245, 'neutral', 5, 1),
  T('west_africa_coast', '西非海岸', 'West African Coast', 506, 274, 'neutral', 6, 2),
  T('central_africa', '中非', 'Central Africa', 558, 306, 'au', 11, 2),
  T('east_africa_horn', '东非之角', 'Horn of Africa', 608, 270, 'neutral', 6, 2),
  T('kenya_tanzania', '肯尼亚与坦桑尼亚', 'Kenya & Tanzania', 600, 313, 'neutral', 5, 2),
  T('angola_zambia', '安哥拉与赞比亚', 'Angola & Zambia', 558, 349, 'au', 10, 2),
  T('mozambique_zimbabwe', '莫桑比克与津巴布韦', 'Mozambique & Zimbabwe', 589, 364, 'neutral', 5, 2),
  T('south_africa', '南部非洲', 'Southern Africa', 569, 400, 'au', 12, 3, {capital:true}),
  T('madagascar', '马达加斯加', 'Madagascar', 631, 371, 'neutral', 3, 1),
  T('mongolia', '蒙古高原', 'Mongolia', 789, 135, 'neutral', 4, 1),
  T('china_west', '中国西部', 'Western China', 744, 173, 'china', 10, 1),
  T('china_north', '中国北部', 'Northern China', 811, 158, 'china', 12, 2),
  T('china_east', '中国东部', 'Eastern China', 828, 191, 'china', 14, 3, {capital:true}),
  T('china_south', '中国南部', 'Southern China', 794, 205, 'china', 12, 2),
  T('korea', '朝鲜半岛', 'Korea', 854, 167, 'neutral', 6, 2),
  T('japan_north', '日本北部', 'Northern Japan', 892, 157, 'japan', 10, 2),
  T('japan_south', '日本南部', 'Southern Japan', 872, 178, 'japan', 13, 3, {capital:true, hub:true}),
  T('se_asia_mainland', '中南半岛', 'Mainland SE Asia', 781, 241, 'neutral', 7, 2),
  T('malaysia', '马来群岛西部', 'Western Malay Archipelago', 789, 295, 'neutral', 6, 2, {hub:true}),
  T('indonesia_east', '印尼东部', 'Eastern Indonesia', 850, 313, 'neutral', 5, 2),
  T('philippines', '菲律宾', 'Philippines', 839, 256, 'neutral', 5, 2),
  T('australia_west', '澳大利亚西部', 'Western Australia', 839, 392, 'neutral', 5, 2),
  T('australia_east', '澳大利亚东部', 'Eastern Australia', 906, 392, 'neutral', 6, 2),
  T('new_guinea', '新几内亚', 'New Guinea', 903, 322, 'neutral', 4, 1),
  T('pacific_islands', '太平洋诸岛', 'Pacific Islands', 978, 346, 'neutral', 3, 1, {hub:true}),
  T('new_zealand', '新西兰', 'New Zealand', 978, 454, 'neutral', 3, 1),
];
const PAIRS = [
  ['alaska', 'canada_west'], ['alaska', 'usa_west'], ['alaska', 'russian_far_east'], // 白令海峡
  ['canada_west', 'canada_east'], ['canada_west', 'usa_west'], ['canada_west', 'usa_central'],
  ['canada_east', 'usa_central'], ['canada_east', 'usa_east'], ['canada_east', 'greenland'],
  ['greenland', 'iceland'], ['greenland', 'usa_east'],
  ['usa_west', 'usa_central'], ['usa_west', 'mexico'], ['usa_west', 'pacific_islands'], // 太平洋航线
  ['usa_central', 'usa_east'], ['usa_central', 'mexico'],
  ['usa_east', 'caribbean'], ['mexico', 'central_america'], ['mexico', 'caribbean'],
  ['central_america', 'caribbean'], ['central_america', 'andes_north'], ['caribbean', 'andes_north'],
  ['andes_north', 'andes_south'], ['andes_north', 'brazil_north'],
  ['andes_south', 'brazil_north'], ['andes_south', 'brazil_south'],
  ['andes_south', 'argentina_north'], ['andes_south', 'chile'],
  ['brazil_north', 'brazil_south'], ['brazil_north', 'west_africa_coast'], // 大西洋航线
  ['brazil_south', 'argentina_north'], ['argentina_north', 'argentina_south'],
  ['argentina_north', 'chile'], ['argentina_south', 'chile'],
  ['iceland', 'britain'], ['iceland', 'scandinavia'],
  ['britain', 'france_benelux'], ['britain', 'scandinavia'],
  ['iberia', 'france_benelux'], ['iberia', 'maghreb'],
  ['france_benelux', 'germany_central'], ['france_benelux', 'italy_balkans'],
  ['germany_central', 'italy_balkans'], ['germany_central', 'baltic_poland'],
  ['germany_central', 'scandinavia'],
  ['italy_balkans', 'east_europe'], ['italy_balkans', 'turkey'],
  ['scandinavia', 'baltic_poland'], ['scandinavia', 'russia_west'],
  ['baltic_poland', 'east_europe'], ['baltic_poland', 'russia_west'],
  ['east_europe', 'russia_west'], ['east_europe', 'caucasus'], ['east_europe', 'turkey'],
  ['russia_west', 'russia_urals'], ['russia_west', 'caucasus'],
  ['russia_urals', 'siberia_west'], ['russia_urals', 'central_asia_west'],
  ['siberia_west', 'siberia_east'], ['siberia_west', 'central_asia_west'],
  ['siberia_west', 'central_asia_east'], ['siberia_west', 'mongolia'],
  ['siberia_east', 'russian_far_east'], ['siberia_east', 'mongolia'],
  ['russian_far_east', 'china_north'], ['russian_far_east', 'japan_north'],
  ['caucasus', 'turkey'], ['caucasus', 'iran'], ['caucasus', 'central_asia_west'],
  ['turkey', 'levant'], ['turkey', 'iran'],
  ['levant', 'arabia'], ['levant', 'iran'], ['levant', 'libya_egypt'],
  ['arabia', 'iran'], ['arabia', 'east_africa_horn'], // 红海航线
  ['iran', 'pakistan'], ['iran', 'central_asia_east'], ['iran', 'central_asia_west'],
  ['central_asia_west', 'central_asia_east'],
  ['central_asia_east', 'pakistan'], ['central_asia_east', 'china_west'],
  ['pakistan', 'india_north'], ['pakistan', 'china_west'],
  ['india_north', 'india_central'], ['india_north', 'bengal_himalaya'], ['india_north', 'china_west'],
  ['india_central', 'india_south'], ['india_central', 'bengal_himalaya'],
  ['bengal_himalaya', 'china_west'], ['bengal_himalaya', 'se_asia_mainland'],
  ['maghreb', 'libya_egypt'], ['maghreb', 'sahel_west'],
  ['libya_egypt', 'sahel_west'], ['libya_egypt', 'east_africa_horn'],
  ['sahel_west', 'west_africa_coast'], ['sahel_west', 'central_africa'],
  ['west_africa_coast', 'central_africa'],
  ['central_africa', 'east_africa_horn'], ['central_africa', 'kenya_tanzania'],
  ['central_africa', 'angola_zambia'],
  ['east_africa_horn', 'kenya_tanzania'],
  ['kenya_tanzania', 'mozambique_zimbabwe'], ['kenya_tanzania', 'angola_zambia'],
  ['angola_zambia', 'mozambique_zimbabwe'], ['angola_zambia', 'south_africa'],
  ['mozambique_zimbabwe', 'south_africa'], ['mozambique_zimbabwe', 'madagascar'],
  ['south_africa', 'madagascar'],
  ['mongolia', 'china_west'], ['mongolia', 'china_north'],
  ['china_west', 'china_north'], ['china_west', 'china_south'], ['china_west', 'se_asia_mainland'],
  ['china_north', 'china_east'], ['china_north', 'korea'],
  ['china_east', 'china_south'], ['china_east', 'korea'], ['china_east', 'japan_south'],
  ['china_south', 'se_asia_mainland'],
  ['korea', 'japan_south'], ['japan_north', 'japan_south'],
  ['se_asia_mainland', 'malaysia'], ['se_asia_mainland', 'philippines'],
  ['malaysia', 'indonesia_east'], ['malaysia', 'philippines'],
  ['indonesia_east', 'philippines'], ['indonesia_east', 'new_guinea'],
  ['indonesia_east', 'australia_west'],
  ['new_guinea', 'australia_east'], ['new_guinea', 'pacific_islands'],
  ['australia_west', 'australia_east'], ['australia_east', 'pacific_islands'],
  ['australia_east', 'new_zealand'],
  ['pacific_islands', 'new_zealand'], ['pacific_islands', 'japan_south'],
  ['pacific_islands', 'philippines'],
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
    owners: state.owners, // copy-on-write：仅攻占时复制
    troops: { ...state.troops },
    reserves: { ...state.reserves },
    infra: { ...state.infra },
    tech: { ...state.tech },
    truces: { ...state.truces },
    hostility: { ...state.hostility },
    tradeCd: { ...state.tradeCd },
    tradeCount: { ...state.tradeCount },
    eventHistory: state.eventHistory.slice(),
    log: state.log.slice(),
  };
}
const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function createWorldGame(options = {}) {
  const player = FACTION_BY_ID[options.player] ? options.player : 'china';
  const level = Math.min(5, Math.max(1, options.level || 2));
  const owners = {}; const troops = {}; const infra = {};
  for (const t of TERRITORIES) { owners[t.id] = t.owner; troops[t.id] = t.troops; infra[t.id] = 0; }
  // 玩家起始驻军补偿（弱势势力），优先补首都/核心
  let comp = PLAYER_GARRISON_COMP[player] || 0;
  const mine = TERRITORIES.filter((t) => t.owner === player)
    .sort((a, b) => (b.capital - a.capital) || (b.income - a.income));
  for (let i = 0; comp > 0 && mine.length; i = (i + 1) % mine.length) {
    troops[mine[i].id] += 1; comp -= 1;
  }
  const reserves = {}; const tech = {}; const tradeCount = {};
  for (const f of FACTIONS) { reserves[f.id] = 0; tech[f.id] = 0; tradeCount[f.id] = 0; }
  const state = {
    player, level,
    year: WORLD_START_YEAR,
    owners, troops, infra, tech, reserves,
    truces: {}, hostility: {}, tradeCd: {}, tradeCount,
    rngState: (options.seed || 20261219) >>> 0,
    phase: 'playing', winner: null, reason: '',
    eventHistory: [], log: [],
  };
  for (const f of FACTIONS) state.reserves[f.id] = incomeFor(state, f.id);
  return state;
}

const terrCache = new WeakMap();
export function territoriesOf(state, faction) {
  let byFaction = terrCache.get(state.owners);
  if (!byFaction) { byFaction = {}; terrCache.set(state.owners, byFaction); }
  if (!byFaction[faction]) {
    byFaction[faction] = TERRITORIES.filter((t) => state.owners[t.id] === faction).map((t) => t.id);
  }
  return byFaction[faction];
}
export function totalTroops(state, faction) {
  return territoriesOf(state, faction).reduce((s, id) => s + state.troops[id], 0);
}
export function incomeFor(state, faction) {
  const ids = territoriesOf(state, faction);
  if (!ids.length) return 0;
  let base = ids.reduce((s, id) => s + TERRITORY_BY_ID[id].income + (state.infra[id] || 0), 0)
    + Math.floor(ids.length / 3);
  const trait = FACTION_BY_ID[faction] && FACTION_BY_ID[faction].trait;
  if (trait === 'income') base = Math.round(base * 1.15);
  if (trait === 'trade') base += Math.floor(ids.length / 2);
  if (trait === 'growth') base += 3;
  if (trait === 'growth2') base += Math.min(4, Math.floor(ids.length * ids.length / 8));
  if (faction === state.player) {
    base = Math.round(base * (PLAYER_INCOME_COMP[faction] || 1) * PLAYER_LEVEL_COMP[state.level - 1]);
  } else {
    base = Math.round(base * AI_INCOME_SCALE[state.level - 1]);
  }
  return Math.max(3, base);
}
function attackMod(state, faction, targetId) {
  const trait = FACTION_BY_ID[faction] && FACTION_BY_ID[faction].trait;
  let m = 1 + 0.04 * (state.tech[faction] || 0);
  if (trait === 'attack') m += 0.12;
  if (faction === state.player) m *= PLAYER_ATTACK_BONUS[state.level - 1];
  if (trait === 'neutral' && state.owners[targetId] === NEUTRAL) m += 0.20;
  return m;
}
function defenseMod(state, faction, terrId) {
  const trait = FACTION_BY_ID[faction] && FACTION_BY_ID[faction].trait;
  let m = 1 + 0.04 * (state.tech[faction] || 0);
  if (trait === 'defense') m += 0.30;
  if (trait === 'island') m += (terrId === 'japan_south' || terrId === 'japan_north') ? 0.50 : 0.15;
  if (faction === state.player) m *= PLAYER_DEFENSE_BONUS[state.level - 1];
  return m;
}

/** 两势力是否接壤（任一领地相邻）。 */
export function factionsBorder(state, a, b) {
  return territoriesOf(state, a).some((id) => ADJACENCY[id].some((nb) => state.owners[nb] === b));
}
/** 停战是否生效中（until 年份含当年）。 */
export function truceActive(state, a, b) {
  const until = state.truces[pairKey(a, b)];
  return until != null && state.year <= until;
}
/** 近两年是否交战过（贸易禁令依据）。 */
export function recentlyHostile(state, a, b) {
  const y = state.hostility[pairKey(a, b)];
  return y != null && state.year - y <= 2;
}
/** 贸易收益：双方各得，规模随较小一方领地数增长并封顶。 */
export function tradeGain(state, a, b) {
  const smaller = Math.min(territoriesOf(state, a).length, territoriesOf(state, b).length);
  return Math.min(10, 4 + Math.floor(smaller / 2));
}
export function canTrade(state, actor, partner) {
  if (!FACTION_BY_ID[actor] || !FACTION_BY_ID[partner] || actor === partner) return false;
  if (!territoriesOf(state, actor).length || !territoriesOf(state, partner).length) return false;
  if ((state.tradeCount[actor] || 0) >= TRADE_PER_YEAR) return false;
  if (state.reserves[actor] < TRADE_COST) return false;
  const cd = state.tradeCd[pairKey(actor, partner)];
  if (cd != null && state.year < cd) return false;
  if (recentlyHostile(state, actor, partner)) return false;
  return factionsBorder(state, actor, partner);
}
/** 停战接受规则（透明可预期）：对方不明显强于你、或对方已衰弱时接受。 */
export function truceAccepted(state, actor, partner) {
  const mine = totalTroops(state, actor);
  const theirs = totalTroops(state, partner);
  if (territoriesOf(state, partner).length <= 3) return true;
  return theirs < mine * 1.5;
}

function namedEvent(kind, zh, en) { return { kind, zh, en }; }
function recordEvents(s, eventNames, detail) {
  for (const ev of eventNames) {
    s.eventHistory.push({ year: s.year, kind: ev.kind, zh: ev.zh, en: ev.en, ...detail });
  }
}

/**
 * 统一动作入口。action: { type, actor, from?, to?, partner?, amount? }
 * type: reinforce | attack | trade | invest | truce | tech
 * 返回 { state, ok, reason?, event }；event 含动画/战报所需全部字段：
 * { type, actor, from, to, partner, amount, captured, attackerLoss, defenderLoss,
 *   gain, accepted, eventNames: [{kind, zh, en}] }
 * 非法动作 ok:false 且不改状态（停战被拒是 ok:true 但 accepted:false 并收一半费用）。
 */
export function applyAction(state, action) {
  const fail = (reason) => ({ state, ok: false, reason, event: null });
  if (state.phase !== 'playing') return fail('finished');
  const { type, actor } = action || {};
  if (!FACTION_BY_ID[actor] || !territoriesOf(state, actor).length) return fail('actor');

  if (type === 'reinforce') {
    const { to } = action;
    if (state.owners[to] !== actor) return fail('notOwn');
    const amount = Math.min(Math.max(0, Math.floor(action.amount) || 0), state.reserves[actor]);
    if (!amount) return fail('amount');
    const s = clone(state);
    s.reserves[actor] -= amount;
    s.troops[to] += amount;
    return { state: s, ok: true, event: { type, actor, to, amount, eventNames: [] } };
  }

  if (type === 'attack') {
    const { from, to } = action;
    const defFaction = state.owners[to];
    if (state.owners[from] !== actor || !defFaction || defFaction === actor) return fail('target');
    if (!ADJACENCY[from] || !ADJACENCY[from].includes(to)) return fail('adjacent');
    if (defFaction !== NEUTRAL && truceActive(state, actor, defFaction)) return fail('truce');
    const send = Math.min(Math.max(0, Math.floor(action.amount) || 0), state.troops[from] - 1);
    if (send < 1) return fail('amount');
    const s = clone(state);
    const defTroops = s.troops[to];
    const atkPower = send * (0.85 + nextRand(s) * 0.5) * attackMod(s, actor, to);
    const defPower = defTroops * (0.9 + nextRand(s) * 0.45) * defenseMod(s, defFaction, to);
    s.troops[from] -= send;
    if (defFaction !== NEUTRAL) s.hostility[pairKey(actor, defFaction)] = s.year;
    const terr = TERRITORY_BY_ID[to];
    const eventNames = [];
    let captured = false; let attackerLoss; let defenderLoss;
    if (atkPower > defPower) {
      captured = true;
      const survivors = Math.max(1, Math.round(send - (defPower / atkPower) * send * 0.7));
      s.owners = { ...s.owners };
      s.owners[to] = actor;
      s.troops[to] = survivors;
      attackerLoss = send - survivors; defenderLoss = defTroops;
      if (defFaction !== NEUTRAL && territoriesOf(s, defFaction).length === 0) {
        const f = FACTION_BY_ID[defFaction];
        eventNames.push(namedEvent('elimination', `${f.zh}灭亡`, `Fall of ${f.en}`));
      }
      if (terr.capital && defFaction === terr.capitalOf) {
        eventNames.push(namedEvent('capital', `${terr.zh}陷落`, `Fall of ${terr.en}`));
      }
      if (terr.hub && defFaction !== NEUTRAL) {
        eventNames.push(namedEvent('hub', `${terr.zh}贸易枢纽易主`, `${terr.en} Trade Hub Changes Hands`));
      }
    } else {
      const defLoss = Math.max(0, Math.min(defTroops - 1, Math.floor((atkPower / defPower) * defTroops * 0.6)));
      s.troops[to] = defTroops - defLoss;
      attackerLoss = send; defenderLoss = defLoss;
    }
    if (send + defTroops >= BATTLE_THRESHOLD) {
      eventNames.push(namedEvent('battle', `${terr.zh}会战`, `Battle of ${terr.en}`));
    }
    const fresh = eventNames.filter((ev) => !s.eventHistory.some(
      (h) => h.kind === ev.kind && h.to === to && s.year - h.year < 3));
    recordEvents(s, fresh, { actor, from, to, against: defFaction, captured });
    return {
      state: s, ok: true,
      event: {
        type, actor, from, to, amount: send, against: defFaction, captured,
        attackerLoss, defenderLoss, eventNames: fresh,
      },
    };
  }

  if (type === 'trade') {
    const { partner } = action;
    if (!canTrade(state, actor, partner)) return fail('trade');
    const s = clone(state);
    const gain = tradeGain(s, actor, partner);
    s.reserves[actor] += gain - TRADE_COST;
    s.reserves[partner] += gain;
    s.tradeCd[pairKey(actor, partner)] = s.year + TRADE_COOLDOWN;
    s.tradeCount[actor] = (s.tradeCount[actor] || 0) + 1;
    // 商路起讫：双方接壤的一对领地（动画路线）
    let from = null; let to = null;
    for (const id of territoriesOf(s, actor)) {
      const nb = ADJACENCY[id].find((x) => s.owners[x] === partner);
      if (nb) { from = id; to = nb; break; }
    }
    return { state: s, ok: true, event: { type, actor, partner, from, to, amount: gain, gain, eventNames: [] } };
  }

  if (type === 'invest') {
    const { to } = action;
    if (state.owners[to] !== actor) return fail('notOwn');
    if ((state.infra[to] || 0) >= INVEST_MAX) return fail('maxInfra');
    if (state.reserves[actor] < INVEST_COST) return fail('reserve');
    const s = clone(state);
    s.reserves[actor] -= INVEST_COST;
    s.infra[to] = (s.infra[to] || 0) + 1;
    return { state: s, ok: true, event: { type, actor, to, amount: INVEST_COST, level: s.infra[to], eventNames: [] } };
  }

  if (type === 'tech') {
    if ((state.tech[actor] || 0) >= TECH_MAX) return fail('maxTech');
    if (state.reserves[actor] < TECH_COST) return fail('reserve');
    const s = clone(state);
    s.reserves[actor] -= TECH_COST;
    s.tech[actor] = (s.tech[actor] || 0) + 1;
    const home = territoriesOf(s, actor)
      .sort((a, b) => (TERRITORY_BY_ID[b].capital - TERRITORY_BY_ID[a].capital))[0];
    return { state: s, ok: true, event: { type, actor, to: home, amount: TECH_COST, level: s.tech[actor], eventNames: [] } };
  }

  if (type === 'truce') {
    const { partner } = action;
    if (!FACTION_BY_ID[partner] || partner === actor) return fail('partner');
    if (!territoriesOf(state, partner).length) return fail('partner');
    if (truceActive(state, actor, partner)) return fail('alreadyTruce');
    if (state.reserves[actor] < TRUCE_COST) return fail('reserve');
    const s = clone(state);
    const accepted = truceAccepted(s, actor, partner);
    s.reserves[actor] -= accepted ? TRUCE_COST : Math.ceil(TRUCE_COST / 2);
    const eventNames = [];
    if (accepted) {
      s.truces[pairKey(actor, partner)] = s.year + TRUCE_YEARS - 1;
      const a = FACTION_BY_ID[actor]; const b = FACTION_BY_ID[partner];
      eventNames.push(namedEvent('truce', `${a.zh}—${b.zh}停战协定`, `${a.en}–${b.en} Truce`));
      recordEvents(s, eventNames, { actor, partner });
    }
    let from = null; let to = null;
    for (const id of territoriesOf(s, actor)) {
      const nb = ADJACENCY[id].find((x) => s.owners[x] === partner);
      if (nb) { from = id; to = nb; break; }
    }
    return { state: s, ok: true, event: { type, actor, partner, from, to, amount: TRUCE_COST, accepted, eventNames } };
  }

  return fail('type');
}

// 兼容旧接口（UI/测试迁移期）：增兵与进攻的薄封装
export function reinforce(state, terrId, n) {
  const r = applyAction(state, { type: 'reinforce', actor: state.player, to: terrId, amount: n });
  return { state: r.state, ok: r.ok, amount: r.ok ? r.event.amount : 0, event: r.event };
}
export function attack(state, fromId, toId, commit) {
  const actor = state.owners[fromId];
  const r = applyAction(state, { type: 'attack', actor, from: fromId, to: toId, amount: commit });
  if (!r.ok) return { state, ok: false };
  const e = r.event;
  return {
    state: r.state, ok: true, captured: e.captured, attackerLoss: e.attackerLoss,
    defenderLoss: e.defenderLoss, from: fromId, to: toId, by: actor, against: e.against,
    event: e,
  };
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
  if (!territoriesOf(s, faction).length) return s;
  const push = (event) => {
    reports.push({
      kind: event.type, ...event, by: faction, year: s.year,
      owners: { ...s.owners }, troops: { ...s.troops },
    });
  };
  const doAction = (action) => {
    const r = applyAction(s, { ...action, actor: faction });
    if (r.ok) { s = r.state; push(r.event); }
    return r;
  };
  // 1) 贸易：与接壤、未交战的势力通商（优先非玩家，避免资敌；收益双方各得）
  const partners = FACTIONS.map((f) => f.id)
    .filter((id) => id !== faction && canTrade(s, faction, id))
    .sort((a, b) => (a === s.player) - (b === s.player)
      || territoriesOf(s, a).length - territoriesOf(s, b).length);
  if (partners.length && nextRand(s) < 0.85) doAction({ type: 'trade', partner: partners[0] });
  // 2) 停战：被明显更强的邻居压境时求和（不对玩家主动提，避免锁死玩家进攻）
  const strongNeighbour = FACTIONS.map((f) => f.id).filter((id) =>
    id !== faction && id !== s.player && territoriesOf(s, id).length
    && factionsBorder(s, faction, id) && !truceActive(s, faction, id)
    && totalTroops(s, id) > totalTroops(s, faction) * 1.6
    && !recentlyHostile(s, faction, id));
  if (strongNeighbour.length && s.reserves[faction] >= TRUCE_COST && nextRand(s) < 0.6) {
    doAction({ type: 'truce', partner: strongNeighbour[0] });
  }
  // 3) 科技 / 基建：预备队宽裕时投资（留足增兵钱）
  if (s.reserves[faction] >= TECH_COST + 10 && (s.tech[faction] || 0) < 3 && nextRand(s) < 0.5) {
    doAction({ type: 'tech' });
  }
  const capital = territoriesOf(s, faction)
    .sort((a, b) => (TERRITORY_BY_ID[b].capital - TERRITORY_BY_ID[a].capital)
      || (TERRITORY_BY_ID[b].income - TERRITORY_BY_ID[a].income))[0];
  if (s.reserves[faction] >= INVEST_COST + 10 && capital
    && (s.infra[capital] || 0) < INVEST_MAX && nextRand(s) < 0.5) {
    doAction({ type: 'invest', to: capital });
  }
  // 4) 增兵：预备队投到边境（弱边境优先），合并为一条战报
  const reinforced = [];
  let guard = 0;
  while (s.reserves[faction] > 0 && guard++ < 80) {
    const border = territoriesOf(s, faction)
      .filter((id) => ADJACENCY[id].some((nb) => s.owners[nb] !== faction))
      .sort((a, b) => s.troops[a] - s.troops[b]);
    const target = border.length ? border[0] : territoriesOf(s, faction)[0];
    const put = Math.min(s.reserves[faction], 4);
    const r = applyAction(s, { type: 'reinforce', actor: faction, to: target, amount: put });
    if (!r.ok) break;
    s = r.state;
    reinforced.push({ to: target, amount: put });
  }
  if (reinforced.length) {
    push({
      type: 'reinforce', actor: faction, to: reinforced[0].to,
      amount: reinforced.reduce((sum, x) => sum + x.amount, 0),
      targets: reinforced, eventNames: [],
    });
  }
  // 5) 进攻：按难度决定次数与激进程度；只打有胜算的目标，遵守停战
  const maxAttacks = [0, 1, 1, 2, 2, 3][s.level];
  const ratioNeeded = [0, 2.0, 1.7, 1.55, 1.35, 1.2][s.level];
  for (let i = 0; i < maxAttacks; i++) {
    let best = null;
    for (const from of territoriesOf(s, faction)) {
      if (s.troops[from] < 4) continue;
      for (const to of ADJACENCY[from]) {
        const owner = s.owners[to];
        if (owner === faction) continue;
        if (owner !== NEUTRAL && truceActive(s, faction, owner)) continue;
        const ratio = (s.troops[from] - 1) / Math.max(1, s.troops[to]);
        let score = ratio + (owner === NEUTRAL ? 0.25 : 0)
          + (owner === s.player ? (s.level >= 4 ? 0.3 : 0.05) : 0)
          + (TERRITORY_BY_ID[to].capital ? 0.15 : 0)
          + nextRand(s) * (s.level <= 2 ? 0.5 : 0.12);
        if (ratio >= ratioNeeded && (!best || score > best.score)) best = { from, to, score };
      }
    }
    if (!best) break;
    const commit = Math.max(1, Math.floor((s.troops[best.from] - 1) * (s.level >= 4 ? 0.85 : 0.65)));
    const r = doAction({ type: 'attack', from: best.from, to: best.to, amount: commit });
    if (!r.ok) break;
    if (worldStatus(s).phase === 'finished') break;
  }
  return s;
}

/**
 * 结束玩家回合：各 AI 势力行动（贸易/停战/投资/增兵/进攻）→ 年份 +1 →
 * 随机事件 → 全体发收入。返回 { state, reports }，reports 含每步快照供 UI 动画。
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
  for (const f of FACTIONS) s.tradeCount[f.id] = 0;
  // 随机事件（约 65% 触发，作用于随机存活势力，含玩家）
  let incomeBoost = 1;
  if (nextRand(s) < 0.65) {
    const alive = FACTIONS.filter((f) => territoriesOf(s, f.id).length > 0);
    const target = alive[Math.floor(nextRand(s) * alive.length)];
    const ev = EVENTS[Math.floor(nextRand(s) * EVENTS.length)];
    if (ev.kind === 'troops') {
      const ids = territoriesOf(s, target.id);
      if (ev.amount > 0) {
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
      s.reserves[target.id] += incomeFor(s, target.id);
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
  for (const f of FACTIONS) {
    if (!territoriesOf(s, f.id).length) continue;
    s.reserves[f.id] += incomeFor(s, f.id) * (f.id === s.player ? incomeBoost : 1);
  }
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
