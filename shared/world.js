// world.js —— 世界棋局核心逻辑（2026-12-19 新增；2026-12-26 71 领地大改；
// 2026-12-26 晚实时制重构：1 tick = 1 游戏月，时间连续流逝，AI 各势力按性格
// 错峰思考同时发展；新增空军/海军/核武器、经济大萧条、世界大战、人民起义
// 与新势力、导火索事件命名、战败提示与旁观/换势力；2026-12-26 晚新增
// 6 个国家势力至 14 个：加拿大/英国/土耳其/韩国/印度尼西亚/澳大利亚，
// 起始领地从中立领地划出，71 块总数与地图轮廓/相邻不变）。纯函数、零依赖；
// 随机数走 state.rngState（确定性 LCG），可单测复现。所有动作走 applyAction
// 统一入口，时间推进走 tickWorld，返回事件描述供 UI 动画与战报。
// 兼容层：endTurn = 推进 12 个月（旧测试/调用方），UI 已无结束回合按钮。
// 终局评析（2026-12-26 晚）：applyAction 统一计数各势力与真人玩家的动作
// （state.stats / state.humanStats），tickWorld 每年采样领地走势
// （state.landHistory）；worldReviewData/buildWorldReviewPrompt/
// localWorldReview 供结算页 AI 评析与本地兜底共用同一份本局数据。
// 沙盘大改（2026-12-26 晚）：结盟系统（state.alliances 对称表、共同防御、
// 盟友互不进攻）、战争期起义概率增大（unrestScore 战争因子）、和平期
// （state.era，1–6 年相对和平，AI 克制大国间开战）与贸易战/科技战、
// 世界和平胜利（state.result.kind='peace'）、活跃冲突对 state.conflicts
// 供 UI 悬浮对仗标识。全部向后兼容：旧 state 缺新字段时 clone 补默认值。
// 投降与核打击加强（2026-12-26 晚）：玩家可 applyAction type:'surrender'
// 投降（全部领土中立化、关系解除、转入观战，AI 永不投降）；核打击
// 驻军消灭约 92%、基建清零、辐射 60 月、邻近领地 fallout 波及、被打击
// 国家整体预备队/士气/收入惩罚（state.fallout / state.nukeShock），
// 数值集中在 NUKE_EFFECTS / SURRENDER_RULES 常量。

export const WORLD_START_YEAR = 2026;
export const WORLD_END_YEAR = 2045;
export const WORLD_WIN_SHARE = 0.6; // 占领 60% 领地（43/71）获胜
export const WORLD_TOTAL_MONTHS = (WORLD_END_YEAR - WORLD_START_YEAR + 1) * 12; // 240 个月后结算
export const MONTH_SECONDS_1X = 2.5; // UI 1 倍速：1 游戏月约 2.5 秒

export const FACTIONS = [
  { id: 'china', zh: '中国', en: 'China', color: '#e5484d', trait: 'income', traitZh: '基建狂魔：收入 +15%', traitEn: 'Infrastructure: +15% income' },
  { id: 'usa', zh: '美国', en: 'United States', color: '#3e8ef7', trait: 'attack', traitZh: '全球投送：进攻 +12%', traitEn: 'Global reach: +12% attack' },
  { id: 'russia', zh: '俄罗斯', en: 'Russia', color: '#9b6dd6', trait: 'defense', traitZh: '纵深防御：防守 +30%', traitEn: 'Deep defense: +30% defense' },
  { id: 'eu', zh: '欧盟', en: 'European Union', color: '#f2c94c', trait: 'trade', traitZh: '统一市场：每两块领地收入 +1', traitEn: 'Single market: +1 income per 2 territories' },
  { id: 'india', zh: '印度', en: 'India', color: '#f2994a', trait: 'growth', traitZh: '人口红利：每年额外 +3 兵力', traitEn: 'Demographics: +3 troops yearly' },
  { id: 'brazil', zh: '巴西', en: 'Brazil', color: '#27ae60', trait: 'neutral', traitZh: '南美霸主：进攻中立领地 +20%', traitEn: 'South America: +20% vs neutrals' },
  { id: 'japan', zh: '日本', en: 'Japan', color: '#eb7fb0', trait: 'island', traitZh: '岛链防线：本土防守 +50%、全境 +15%', traitEn: 'Island chain: +50% home defense, +15% elsewhere' },
  { id: 'au', zh: '非洲联盟', en: 'African Union', color: '#2fd4c4', trait: 'growth2', traitZh: '大陆崛起：收入随领地增长（封顶 +4）', traitEn: 'Rising continent: income scales with land (max +4)' },
  { id: 'canada', zh: '加拿大', en: 'Canada', color: '#d90452', trait: 'alliance', traitZh: '北境同盟：收入 +2、防守 +20%', traitEn: 'Northern alliance: +2 income, +20% defense' },
  { id: 'uk', zh: '英国', en: 'United Kingdom', color: '#4a6fa5', trait: 'finance', traitZh: '海洋金融：收入 +3、本土防守 +40%', traitEn: 'Maritime finance: +3 income, +40% home defense' },
  { id: 'turkey', zh: '土耳其', en: 'Turkey', color: '#b87333', trait: 'straits', traitZh: '海峡枢纽：收入 +3、贸易收益 +2、本土防守 +40%', traitEn: 'Straits hub: +3 income, +2 trade gain, +40% home defense' },
  { id: 'korea', zh: '韩国', en: 'South Korea', color: '#4361ee', trait: 'semiconductor', traitZh: '半导体强国：收入 +3、本土防守 +40%', traitEn: 'Semiconductor power: +3 income, +40% home defense' },
  { id: 'indonesia', zh: '印度尼西亚', en: 'Indonesia', color: '#7cb342', trait: 'archipelago', traitZh: '群岛海权：收入 +2、进攻沿海领地 +15%', traitEn: 'Archipelago sea power: +2 income, +15% attacking coastal lands' },
  { id: 'australia', zh: '澳大利亚', en: 'Australia', color: '#c0a062', trait: 'resources', traitZh: '资源出口：收入 +2、防守 +15%', traitEn: 'Resource exports: +2 income, +15% defense' },
];
export const NEUTRAL = 'neutral';
export const NEUTRAL_COLOR = '#5a5348';

// AI 性格（游戏化呈现，规则弹窗与博客同文）：影响进攻门槛、扩军/经济投入比、
// 外交贸易倾向、核武意愿与事件反应。数值 0..1（retaliation 可大于 1）。
export const PERSONALITIES = {
  china: { aggression: 0.18, neutralFocus: 0.45, defense: 0.95, economy: 0.85, trade: 0.9, diplomacy: 0.85, military: 0.55, nuke: 0.15, retaliation: 1.7, intervention: 0.1,
    labelZh: '反对战争 · 严守疆土', labelEn: 'Anti-war · Homeland defense',
    descZh: '反对战争、严守疆土：极少主动进攻他国，重贸易与外交；一旦被侵犯则强力反击、收复失地。',
    descEn: 'Opposes war and guards its homeland: rarely attacks other powers, favours trade and diplomacy, but retaliates hard when invaded.' },
  usa: { aggression: 0.68, neutralFocus: 0.4, defense: 0.55, economy: 0.6, trade: 0.6, diplomacy: 0.45, military: 0.9, nuke: 0.5, retaliation: 1.1, intervention: 0.95,
    labelZh: '全球干预', labelEn: 'Global intervention',
    descZh: '全球干预：扩军优先，爱对最强势力与核打击者出手，空海军发展快。',
    descEn: 'Global intervention: builds forces first, strikes at the strongest power and at nuclear attackers, fields air and naval power early.' },
  russia: { aggression: 0.66, neutralFocus: 0.55, defense: 0.85, economy: 0.4, trade: 0.35, diplomacy: 0.3, military: 0.85, nuke: 0.55, retaliation: 1.3, intervention: 0.4,
    labelZh: '安全扩张 · 纵深防御', labelEn: 'Security expansion · Deep defense',
    descZh: '以安全为名扩张缓冲地带，纵深防御强，核威慑意愿高，不轻易停战。',
    descEn: 'Expands buffer zones in the name of security, defends in depth, leans on nuclear deterrence and rarely sues for peace.' },
  eu: { aggression: 0.24, neutralFocus: 0.5, defense: 0.6, economy: 0.95, trade: 0.98, diplomacy: 0.95, military: 0.35, nuke: 0.1, retaliation: 0.8, intervention: 0.3,
    labelZh: '外交贸易优先', labelEn: 'Diplomacy & trade first',
    descZh: '外交与贸易优先：爱通商、爱停战、重基建科技，军事扩张克制。',
    descEn: 'Diplomacy and trade first: loves commerce, truces, infrastructure and technology; military expansion is restrained.' },
  india: { aggression: 0.34, neutralFocus: 0.6, defense: 0.8, economy: 0.7, trade: 0.55, diplomacy: 0.6, military: 0.55, nuke: 0.3, retaliation: 1.0, intervention: 0.15,
    labelZh: '不结盟 · 区域防御', labelEn: 'Non-aligned · Regional defense',
    descZh: '不结盟、重区域防御：先稳周边中立地带，不主动卷入远方战争。',
    descEn: 'Non-aligned and regionally defensive: secures nearby neutral lands first and avoids distant wars.' },
  brazil: { aggression: 0.2, neutralFocus: 0.8, defense: 0.55, economy: 0.9, trade: 0.8, diplomacy: 0.85, military: 0.3, nuke: 0.05, retaliation: 0.7, intervention: 0.05,
    labelZh: '和平发展', labelEn: 'Peaceful development',
    descZh: '和平发展：重经济与贸易，主要吸收南美中立领地，几乎不用核武器。',
    descEn: 'Peaceful development: economy and trade first, absorbs South American neutrals, almost never touches nuclear weapons.' },
  japan: { aggression: 0.85, neutralFocus: 0.3, defense: 0.5, economy: 0.45, trade: 0.35, diplomacy: 0.2, military: 0.98, nuke: 0.45, retaliation: 1.2, intervention: 0.5,
    labelZh: '军国主义扩张', labelEn: 'Militarist expansion',
    descZh: '军国主义扩张：进攻性极强、扩军优先，敢以较低兵力比开战，停战意愿低。',
    descEn: 'Militarist expansion: highly aggressive, arms first, attacks at lower odds and seldom accepts truces.' },
  au: { aggression: 0.42, neutralFocus: 0.85, defense: 0.6, economy: 0.65, trade: 0.75, diplomacy: 0.7, military: 0.5, nuke: 0.08, retaliation: 0.9, intervention: 0.2,
    labelZh: '区域合作 · 大陆整合', labelEn: 'Regional cooperation · Continental unity',
    descZh: '区域合作：优先整合非洲大陆中立领地，贸易与外交并重。',
    descEn: 'Regional cooperation: integrates neutral African lands first, balancing trade and diplomacy.' },
  canada: { aggression: 0.30, neutralFocus: 0.70, defense: 0.8, economy: 0.85, trade: 0.9, diplomacy: 0.95, military: 0.4, nuke: 0.03, retaliation: 0.9, intervention: 0.35,
    labelZh: '和平同盟 · 多边外交', labelEn: 'Peaceful alliance · Multilateral diplomacy',
    descZh: '和平同盟：极少主动开战，重贸易、多边外交与停战，靠同盟与纵深守住北境。',
    descEn: 'Peaceful alliance: rarely starts wars, favours trade, multilateral diplomacy and truces, and holds the north through alliances and depth.' },
  uk: { aggression: 0.50, neutralFocus: 0.55, defense: 0.75, economy: 0.9, trade: 0.95, diplomacy: 0.8, military: 0.7, nuke: 0.35, retaliation: 1.1, intervention: 0.65,
    labelZh: '海洋同盟 · 全球金融', labelEn: 'Maritime alliance · Global finance',
    descZh: '海洋同盟：以金融贸易立国，海空军优先，愿为同盟与秩序干预远方，核威慑不弃。',
    descEn: 'Maritime alliance: built on finance and trade, prioritises air and naval power, intervenes abroad for allies and order, and keeps its nuclear deterrent.' },
  turkey: { aggression: 0.58, neutralFocus: 0.55, defense: 0.8, economy: 0.6, trade: 0.7, diplomacy: 0.55, military: 0.85, nuke: 0.2, retaliation: 1.25, intervention: 0.55,
    labelZh: '区域扩张 · 两边下注', labelEn: 'Regional expansion · Hedging both ways',
    descZh: '区域扩张、两边下注：在欧亚之间扩张势力范围，既通商也扩军，谁强就与谁谈条件。',
    descEn: 'Regional expansion and hedging: extends its sphere between Europe and Asia, trading and arming at once, and bargains with whoever is strongest.' },
  korea: { aggression: 0.40, neutralFocus: 0.45, defense: 0.95, economy: 0.9, trade: 0.85, diplomacy: 0.7, military: 0.75, nuke: 0.12, retaliation: 1.45, intervention: 0.2,
    labelZh: '对朝防御 · 同盟威慑', labelEn: 'Peninsula defense · Alliance deterrence',
    descZh: '对朝防御、同盟威慑：本土防守拉满、重经济与贸易，不主动挑起战争，被侵犯则强力反击。',
    descEn: 'Peninsula defense and alliance deterrence: maximal home defense, economy and trade first, never starts a war lightly, but retaliates hard when invaded.' },
  indonesia: { aggression: 0.42, neutralFocus: 0.75, defense: 0.65, economy: 0.8, trade: 0.85, diplomacy: 0.85, military: 0.55, nuke: 0.04, retaliation: 0.85, intervention: 0.1,
    labelZh: '海洋不结盟 · 区域枢纽', labelEn: 'Maritime non-alignment · Regional hub',
    descZh: '海洋不结盟：不站队大国之争，以群岛海权与贸易枢纽整合东南亚中立地带。',
    descEn: 'Maritime non-alignment: stays out of great-power blocs and integrates neutral Southeast Asia through archipelago sea power and trade.' },
  australia: { aggression: 0.38, neutralFocus: 0.70, defense: 0.8, economy: 0.85, trade: 0.85, diplomacy: 0.85, military: 0.6, nuke: 0.05, retaliation: 0.95, intervention: 0.45,
    labelZh: '同盟防御 · 南太门户', labelEn: 'Alliance defense · South Pacific gateway',
    descZh: '同盟防御：靠同盟与海空军守住南太平洋门户，重贸易与资源出口，不主动扩张大陆。',
    descEn: 'Alliance defense: guards the South Pacific gateway with allies and air-naval power, lives on trade and resource exports, and does not push onto continents.' },
};
export const DEFAULT_PERSONALITY = { aggression: 0.55, neutralFocus: 0.5, defense: 0.6, economy: 0.5, trade: 0.5, diplomacy: 0.45, military: 0.6, nuke: 0.25, retaliation: 1.0, intervention: 0.25,
  labelZh: '解放阵线', labelEn: 'Liberation front',
  descZh: '起义新势力：优先巩固起义成果、收复故土，军事与外交并行。',
  descEn: 'A risen power: consolidates its uprising and reclaims its homeland, mixing arms and diplomacy.' };

// 资本主义国家判定（大萧条规则写明）：市场经济主导的美国/欧盟/日本/印度/
// 巴西/加拿大/英国/韩国/澳大利亚/印度尼西亚/土耳其；中国（国家主导）、
// 俄罗斯（能源国家资本）、非洲联盟（区域联盟）不直接爆发，但可被贸易连锁波及。
export const CAPITALIST_FACTIONS = ['usa', 'eu', 'japan', 'india', 'brazil',
  'canada', 'uk', 'korea', 'australia', 'indonesia', 'turkey'];

// 平衡系数（吸收 2026-12-21 草案 v2 教训；实时制按 bot 模拟再调，见
// proactivity/20261226-rt/world/REPORT.md）。AI 收入与思考节奏按难度缩放，
// 玩家防守/进攻/收入补偿只作用于玩家本人。
export const AI_INCOME_SCALE = [0.80, 0.86, 0.92, 0.98, 1.05]; // 14 势力后下调：AI 数量变多、集体更强 // L1..L5
export const AI_THINK_MONTHS = [7.0, 5.6, 4.6, 3.7, 3.0]; // AI 平均思考间隔（月）
export const PLAYER_DEFENSE_BONUS = [1.35, 1.25, 1.16, 1.08, 1.02];
export const PLAYER_ATTACK_BONUS = [1.08, 1.05, 1.02, 1.00, 0.98];
export const PLAYER_INCOME_COMP = {
  china: 1.28, usa: 1.18, russia: 1.02, eu: 0.82, india: 1.22, brazil: 1.32, japan: 2.15, au: 0.80,
  canada: 1.68, uk: 1.58, turkey: 1.30, korea: 1.78, indonesia: 1.95, australia: 1.72,
};
export const PLAYER_LEVEL_COMP = [1, 1, 1.06, 1.30, 1.45]; // L4/L5 补贴
export const PLAYER_GARRISON_COMP = { china: 6, usa: 4, russia: 4, india: 3, japan: 18, brazil: 6,
  canada: 8, uk: 10, turkey: 10, korea: 8, indonesia: 8, australia: 8 };

// 动作规则常量（时间单位：月）
export const TRADE_COST = 2;
export const TRADE_COOLDOWN = 36;   // 同一对势力贸易冷却（月，旧版 3 年）
export const TRADE_PER_YEAR = 2;
export const INVEST_COST = 8;
export const INVEST_MAX = 3;
export const INVEST_MONTHS = 3;     // 基建建造时间
export const TRUCE_COST = 4;
export const TRUCE_MONTHS = 36;     // 停战持续（月，旧版 3 年）
export const TRUCE_YEARS = 3;       // 兼容旧文案
export const TECH_COST = 10;
export const TECH_MAX = 5;
export const TECH_MONTHS = 4;       // 科技研究时间
export const ATTACK_COOLDOWN = 2;   // 同一出发地进攻冷却（月）
export const BATTLE_THRESHOLD = 30; // 双方投入合计触发「会战」命名
export const AIR_COST = 12; export const AIR_MONTHS = 3; export const AIR_MAX = 6;
export const AIR_RANGE = 3;         // 空袭航程（相邻跳数）
export const AIR_COOLDOWN = 2;
export const NAVY_COST = 14; export const NAVY_MONTHS = 4; export const NAVY_MAX = 5;
export const BLOCKADE_MONTHS = 6; export const NAVY_COOLDOWN = 3;
export const LANDING_RANGE = 3;     // 登陆航程（跳数，非相邻的沿海目标）
export const NUKE_COST = 32; export const NUKE_MONTHS = 12; export const NUKE_MAX = 3;
export const NUKE_TECH_REQ = 3; export const NUKE_COOLDOWN = 18; // 发射冷却拉长防连刷
export const RADIATION_MONTHS = 60; export const SANCTION_MONTHS = 18;
// 核打击效果（集中可调，2026-12-26 加强）：目标驻军只剩约 8%（消灭
// 约 92%）、基建清零、辐射区持续 60 个月（该地收入归零、防守 ×0.55、
// 增兵效率减半、起义风险大升）；相邻领地 fallout 波及 24 个月（驻军
// 损失 30%、基建 -1 级、收入减半、防守 ×0.85，含中立与打击方自己
// 的邻地）；被打击国家整体 18 个月「核冲击」：预备队当场损失 35%，
// 期间收入 ×0.75、进攻 ×0.80、防守 ×0.85、全境起义风险上升。打击方
// 仍招全球敌意 + 18 个月制裁（收入 ×0.82）。门槛不变：科技 Lv.3、
// 研发 32 预备队/12 个月、库存 ≤3、发射冷却 18 个月，AI 使用克制
// （绝境或世界大战中高意愿性格小概率，见 aiThink）。
export const NUKE_EFFECTS = {
  targetSurviveRate: 0.08,      // 目标驻军存活率（消灭约 92%）
  radiationMonths: RADIATION_MONTHS,
  radiationDefenseMult: 0.55,
  radiationReinforceRate: 0.5,  // 辐射区增兵效率（驻军恢复受限）
  radiationUnrest: 2.5,
  falloutMonths: 24,
  falloutTroopLossRate: 0.30,   // 邻近领地驻军损失率
  falloutInfraLoss: 1,          // 邻近领地基建损失级数
  falloutIncomeMult: 0.5,       // 邻近领地收入倍率
  falloutDefenseMult: 0.85,
  falloutReinforceRate: 0.75,
  falloutUnrest: 1.0,
  shockMonths: 18,              // 被打击国家整体惩罚持续（月）
  shockReserveLossRate: 0.35,   // 预备队当场损失率
  shockIncomeMult: 0.75,
  shockAttackMult: 0.80,        // 士气崩溃：进攻惩罚
  shockDefenseMult: 0.85,       // 士气崩溃：防守惩罚
  shockUnrest: 0.7,
  sanctionMonths: SANCTION_MONTHS,
  sanctionIncomeMult: 0.82,     // 打击方制裁收入倍率
};
// 投降规则（集中可调）：仅真人玩家当前操控的势力可投降，AI 永不投降。
// 投降后全部领土转为中立：驻军解散大部，余部转为中立地方武装（保留
// 约 25%，每块下限 1、上限 6）；基建降 1 级保留；预备队清零，空军/
// 海军/核弹头解散，在建队列取消；同盟/停战/贸易/记恨/交战/封锁等
// 关系全部解除。玩家操控结束、转入观战（不可再换势力），事件史记
// 「X投降」大事件，结算评析带投降结局标记。
export const SURRENDER_RULES = {
  garrisonKeepRate: 0.25,
  garrisonMin: 1,
  garrisonMax: 6,
  infraLoss: 1,
};
// 结盟（沙盘大改）：提议花外交筹备费，被拒退大半；每势力盟友上限防超级集团；
// 被拒/解除后同对冷却；盟友贸易收益加成、共同防御增援（见 resolveAttack）。
export const ALLY_COST = 3;
export const ALLY_MAX = 3;
export const ALLY_REJECT_COOLDOWN = 12;  // 提议被拒后同对再提议冷却（月）
export const ALLY_BREAK_COOLDOWN = 24;   // 主动解除后同对再结盟冷却（月）
export const ALLY_TRADE_BONUS = 3;       // 盟友贸易双方额外收益
export const ALLY_AID_CAP = 8;          // 单次共同防御增援总上限（兵）
// 和平期（沙盘大改）：世界大战结束后的疲惫期或长期安静时进入 1–6 年
// 相对和平；期间 AI 基本不在主要势力间开战，竞争转贸易战/科技战。
export const PEACE_MIN_MONTHS = 12;
export const PEACE_MAX_MONTHS = 72;
export const PEACE_GAP_MONTHS = 48;      // 两段和平期最小间隔（月）
// 贸易战/科技战：和平期效果最佳，和平期外可用但性价比打折。
export const TRADE_WAR_COST = 6;
export const TRADE_WAR_MONTHS = 12;      // 封锁/关税持续（月）
export const TRADE_WAR_COOLDOWN = 24;    // 同对贸易战冷却（月）
export const TECH_WAR_COST = 8;
export const TECH_WAR_COOLDOWN = 24;     // 同对科技战冷却（月）
// 世界和平胜利：和平期持续满 48 个月、期间无主要势力间战争、无势力灭亡，
// 且玩家存活、排名前 4、外交/贸易/科技贡献分达标（挂机贡献为 0 不能赢）。
export const PEACE_WIN_MONTHS = 48;
export const PEACE_WIN_RANK = 4;
export const PEACE_WIN_CONTRIBUTION = 36;
export const CONFLICT_MONTHS = 6;        // 冲突对保留窗口（近 N 月交战）
export const DEPRESSION_WARN_MONTHS = 3;
export const DEPRESSION_CRASH_MONTHS = 12;
export const DEPRESSION_RECOVER_MONTHS = 6;
export const WORLD_WAR_MIN_FACTIONS = 8; // 至少 7 个势力卷入互战触发世界大战
export const WORLD_WAR_MIN_ORIGINAL = 8; // 其中至少 8 个为原势力（14 势力后由 6 上调，见下）
export const REBEL_COLORS = ['#ff8c42', '#c0ca33', '#26a69a', '#ab47bc', '#ef5350', '#5c6bc0', '#d4a017', '#78909c'];
// 内陆领地（海军不可用：不能在此建舰队、封锁或登陆）
export const INLAND_TERRITORIES = new Set([
  'usa_central', 'andes_north', 'andes_south', 'argentina_north', 'germany_central',
  'east_europe', 'russia_urals', 'central_asia_west', 'central_asia_east', 'mongolia',
  'china_west', 'india_central', 'sahel_west', 'central_africa',
]);
export const isCoastal = (terrId) => !INLAND_TERRITORIES.has(terrId);
const AFRICA_TERRS = new Set(['maghreb', 'libya_egypt', 'sahel_west', 'west_africa_coast',
  'central_africa', 'east_africa_horn', 'kenya_tanzania', 'angola_zambia',
  'mozambique_zimbabwe', 'south_africa', 'madagascar']);
const ORDINAL_ZH = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
const ORDINAL_EN = ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth'];
export const worldWarName = (n) => ({
  zh: `第${ORDINAL_ZH[n] || n}次世界大战`,
  en: `${ORDINAL_EN[n] || n} World War`,
});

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
  T('canada_west', '加拿大西部', 'Western Canada', 172, 97, 'canada', 11, 2),
  T('canada_east', '加拿大东部', 'Eastern Canada', 272, 115, 'canada', 13, 2, {capital:true}),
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
  T('britain', '英伦诸岛', 'British Isles', 494, 110, 'uk', 16, 3, {capital:true, hub:true}),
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
  T('turkey', '土耳其', 'Turkey', 592, 162, 'turkey', 19, 3, {capital:true, hub:true}),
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
  T('korea', '朝鲜半岛', 'Korea', 854, 167, 'korea', 16, 3, {capital:true}),
  T('japan_north', '日本北部', 'Northern Japan', 892, 157, 'japan', 10, 2),
  T('japan_south', '日本南部', 'Southern Japan', 872, 178, 'japan', 13, 3, {capital:true, hub:true}),
  T('se_asia_mainland', '中南半岛', 'Mainland SE Asia', 781, 241, 'neutral', 7, 2),
  T('malaysia', '马来群岛西部', 'Western Malay Archipelago', 789, 295, 'indonesia', 11, 2, {capital:true, hub:true}),
  T('indonesia_east', '印尼东部', 'Eastern Indonesia', 850, 313, 'indonesia', 9, 2),
  T('philippines', '菲律宾', 'Philippines', 839, 256, 'neutral', 5, 2),
  T('australia_west', '澳大利亚西部', 'Western Australia', 839, 392, 'australia', 9, 2),
  T('australia_east', '澳大利亚东部', 'Eastern Australia', 906, 392, 'australia', 11, 2, {capital:true}),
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
/** 动作计数空表（评析用）：进攻/攻占/贸易/停战/基建科技/空海核等。 */
export function emptyWorldStats() {
  return {
    attack: 0, landing: 0, captured: 0, repelled: 0, lostTerritories: 0,
    airstrike: 0, blockade: 0, nukeLaunch: 0,
    trade: 0, truce: 0, truceRefused: 0,
    ally: 0, allyRefused: 0, breakAlliance: 0, tradeWar: 0, techWar: 0,
    invest: 0, tech: 0, buildAir: 0, buildNavy: 0, researchNuke: 0,
    reinforce: 0, reinforceTroops: 0, defeatsInflicted: 0, surrender: 0,
  };
}
function clone(state) {
  return {
    ...state,
    owners: state.owners, // copy-on-write：仅攻占/起义时复制
    troops: { ...state.troops },
    reserves: { ...state.reserves },
    infra: { ...state.infra },
    tech: { ...state.tech },
    truces: { ...state.truces },
    hostility: { ...state.hostility },
    tradeCd: { ...state.tradeCd },
    tradeCount: { ...state.tradeCount },
    extraFactions: Object.fromEntries(Object.entries(state.extraFactions || {})
      .map(([k, v]) => [k, { ...v, personality: { ...v.personality } }])),
    air: { ...(state.air || {}) }, navy: { ...(state.navy || {}) }, nukes: { ...(state.nukes || {}) },
    pending: (state.pending || []).map((p) => ({ ...p })),
    cooldowns: { ...(state.cooldowns || {}) },
    occupiedSince: { ...(state.occupiedSince || {}) },
    blockades: Object.fromEntries(Object.entries(state.blockades || {}).map(([k, v]) => [k, { ...v }])),
    radiation: { ...(state.radiation || {}) },
    fallout: { ...(state.fallout || {}) },
    nukeShock: { ...(state.nukeShock || {}) },
    surrendered: state.surrendered ? { ...state.surrendered,
      lands: (state.surrendered.lands || []).slice() } : null,
    playerSurrendered: !!state.playerSurrendered,
    sanctions: { ...(state.sanctions || {}) },
    wars: { ...(state.wars || {}) },
    grudges: { ...(state.grudges || {}) },
    tradePartners: { ...(state.tradePartners || {}) },
    defeated: Object.fromEntries(Object.entries(state.defeated || {}).map(([k, v]) => [k, { ...v }])),
    nextThink: { ...(state.nextThink || {}) },
    depression: state.depression ? { ...state.depression,
      affected: state.depression.affected.slice(), contagion: state.depression.contagion.slice() } : null,
    worldWar: state.worldWar ? { ...state.worldWar, participants: state.worldWar.participants.slice() } : null,
    eventHistory: state.eventHistory.slice(),
    log: state.log.slice(),
    stats: Object.fromEntries(Object.entries(state.stats || {})
      .map(([k, v]) => [k, { ...emptyWorldStats(), ...v }])),
    humanStats: { ...emptyWorldStats(), ...(state.humanStats || {}) },
    landHistory: (state.landHistory || []).map((h) => ({ ...h, lands: { ...h.lands } })),
    playerPath: (state.playerPath || []).map((p) => ({ ...p })),
    // 沙盘大改新字段（旧 state 缺失时补默认，向后兼容）
    alliances: Object.fromEntries(Object.entries(state.alliances || {})
      .map(([k, v]) => [k, v.slice()])),
    allianceSince: { ...(state.allianceSince || {}) },
    allianceCd: { ...(state.allianceCd || {}) },
    era: state.era ? { ...state.era }
      : { kind: 'war', sinceTick: 0, untilTick: null, majorWars: 0, defeats: 0 },
    peaceEraCount: state.peaceEraCount || 0,
    peaceMonths: state.peaceMonths || 0,
    lastPeaceEndTick: state.lastPeaceEndTick != null ? state.lastPeaceEndTick : -999,
    peaceDueTick: state.peaceDueTick != null ? state.peaceDueTick : null,
    embargoes: Object.fromEntries(Object.entries(state.embargoes || {})
      .map(([k, v]) => [k, { ...v }])),
    techDelay: { ...(state.techDelay || {}) },
    conflicts: (state.conflicts || []).map((c) => ({ ...c })),
    result: state.result ? { ...state.result } : null,
  };
}
const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function factionInfo(state, id) {
  if (id === NEUTRAL) return { id: NEUTRAL, zh: '中立', en: 'Neutral', color: NEUTRAL_COLOR };
  return FACTION_BY_ID[id] || (state && state.extraFactions && state.extraFactions[id]) || null;
}
export function allFactions(state) {
  return [...FACTIONS, ...Object.values((state && state.extraFactions) || {})];
}
export function aliveFactions(state) {
  return allFactions(state).filter((f) => territoriesOf(state, f.id).length > 0);
}
export function personalityOf(state, id) {
  if (PERSONALITIES[id]) return PERSONALITIES[id];
  const extra = state && state.extraFactions && state.extraFactions[id];
  return (extra && extra.personality) || DEFAULT_PERSONALITY;
}

export function createWorldGame(options = {}) {
  const player = FACTION_BY_ID[options.player] ? options.player : 'china';
  const humans = [...new Set((options.humans || [player]).filter((id) => FACTION_BY_ID[id]))];
  if (!humans.includes(player)) humans.unshift(player);
  const level = Math.min(5, Math.max(1, options.level || 2));
  const owners = {}; const troops = {}; const infra = {}; const occupiedSince = {};
  for (const t of TERRITORIES) {
    owners[t.id] = t.owner; troops[t.id] = t.troops; infra[t.id] = 0; occupiedSince[t.id] = -999;
  }
  let comp = PLAYER_GARRISON_COMP[player] || 0;
  const mine = TERRITORIES.filter((t) => t.owner === player)
    .sort((a, b) => (b.capital - a.capital) || (b.income - a.income));
  for (let i = 0; comp > 0 && mine.length; i = (i + 1) % mine.length) {
    troops[mine[i].id] += 1; comp -= 1;
  }
  const reserves = {}; const tech = {}; const tradeCount = {};
  const air = {}; const navy = {}; const nukes = {}; const nextThink = {};
  FACTIONS.forEach((f, i) => {
    reserves[f.id] = 0; tech[f.id] = 0; tradeCount[f.id] = 0;
    air[f.id] = 0; navy[f.id] = 0; nukes[f.id] = 0;
    nextThink[f.id] = 1 + (i % 5); // AI 思考错峰，避免同月齐动
  });
  const state = {
    player, humans, level,
    tick: 0, month: 0, year: WORLD_START_YEAR,
    owners, troops, infra, tech, reserves,
    truces: {}, hostility: {}, tradeCd: {}, tradeCount,
    extraFactions: {}, air, navy, nukes, pending: [], cooldowns: {},
    occupiedSince, blockades: {}, radiation: {}, fallout: {}, nukeShock: {},
    surrendered: null, playerSurrendered: false, sanctions: {},
    wars: {}, grudges: {}, tradePartners: {}, defeated: {}, nextThink,
    depression: null, lastDepressionTick: -999,
    worldWar: null, worldWarCount: 0, lastWorldWarEndTick: -999,
    lastUprisingTick: -999, rebelSeq: 0,
    spectating: false, playerDefeated: false, spectateSinceTick: null,
    rngState: (options.seed || 20261219) >>> 0,
    phase: 'playing', winner: null, reason: '',
    eventHistory: [], log: [],
    stats: Object.fromEntries(FACTIONS.map((f) => [f.id, emptyWorldStats()])),
    humanStats: emptyWorldStats(),
    landHistory: [], playerPath: [{ faction: player, tick: 0 }],
    alliances: Object.fromEntries(FACTIONS.map((f) => [f.id, []])),
    allianceSince: {}, allianceCd: {},
    era: { kind: 'war', sinceTick: 0, untilTick: null, majorWars: 0, defeats: 0 },
    peaceEraCount: 0, peaceMonths: 0, lastPeaceEndTick: -999, peaceDueTick: null,
    embargoes: {}, techDelay: {}, conflicts: [], result: null,
  };
  for (const f of FACTIONS) state.reserves[f.id] = incomeFor(state, f.id);
  state.landHistory.push(landSample(state));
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
/** 领地走势采样点：各势力当前领地数（开局、每年 1 月、终局各记一次）。 */
function landSample(state) {
  const lands = {};
  for (const f of allFactions(state)) lands[f.id] = territoriesOf(state, f.id).length;
  return { tick: state.tick, year: state.year, month: state.month + 1, lands };
}
/** 相邻跳数距离（预计算全图 BFS 缓存）。 */
const DIST = (() => {
  const dist = {};
  for (const t of TERRITORIES) {
    dist[t.id] = { [t.id]: 0 };
    let frontier = [t.id];
    for (let d = 1; frontier.length; d++) {
      const next = [];
      for (const cur of frontier) for (const nb of ADJACENCY[cur]) {
        if (dist[t.id][nb] == null) { dist[t.id][nb] = d; next.push(nb); }
      }
      frontier = next;
    }
  }
  return dist;
})();
export function terrDistance(fromId, toId, maxDist = 99) {
  const d = DIST[fromId] && DIST[fromId][toId];
  return d == null || d > maxDist ? Infinity : d;
}
/** 领地是否在核辐射区内（state.radiation 存截止 tick，含当月）。 */
export function radiationActive(state, terrId) {
  return !!(state.radiation && state.radiation[terrId] != null
    && state.tick <= state.radiation[terrId]);
}
/** 领地是否受邻近核打击 fallout 波及（state.fallout 存截止 tick）。 */
export function falloutActive(state, terrId) {
  return !!(state.fallout && state.fallout[terrId] != null
    && state.tick <= state.fallout[terrId]);
}
/** 势力是否处于被核打击后的整体冲击期（士气/收入惩罚，含当月）。 */
export function nukeShockActive(state, faction) {
  return !!(state.nukeShock && state.nukeShock[faction] != null
    && state.tick <= state.nukeShock[faction]);
}
function depressionMult(state, faction) {
  const dep = state.depression;
  if (!dep) return 1;
  const hit = dep.affected.includes(faction);
  const chained = dep.contagion.includes(faction);
  if (dep.phase === 'warning') return hit ? 0.9 : 1;
  if (dep.phase === 'crash') return hit ? 0.45 : (chained ? 0.7 : 1);
  if (dep.phase === 'recovery') return hit ? 0.75 : (chained ? 0.9 : 1);
  return 1;
}
export function incomeFor(state, faction) {
  const ids = territoriesOf(state, faction);
  if (!ids.length) return 0;
  let base = 0;
  for (const id of ids) {
    if (radiationActive(state, id)) continue; // 辐射区收入归零（60 个月）
    if (state.blockades && state.blockades[id] && state.tick <= state.blockades[id].untilTick) continue;
    let contribution = TERRITORY_BY_ID[id].income + (state.infra[id] || 0);
    if (falloutActive(state, id)) contribution *= NUKE_EFFECTS.falloutIncomeMult;
    base += contribution;
  }
  base += Math.floor(ids.length / 3);
  const info = factionInfo(state, faction);
  const trait = info && info.trait;
  if (trait === 'income') base = Math.round(base * 1.15);
  if (trait === 'trade') base += Math.floor(ids.length / 2);
  if (trait === 'growth') base += 3;
  if (trait === 'growth2') base += Math.min(4, Math.floor(ids.length * ids.length / 8));
  if (trait === 'alliance' || trait === 'resources') base += 2;
  if (trait === 'finance' || trait === 'semiconductor' || trait === 'straits') base += 3;
  if (trait === 'archipelago') base += 2;
  if (faction === state.player && !state.spectating) {
    base = Math.round(base * (PLAYER_INCOME_COMP[faction] || 1.1) * PLAYER_LEVEL_COMP[state.level - 1]);
  } else if (FACTION_BY_ID[faction]) {
    base = Math.round(base * AI_INCOME_SCALE[state.level - 1]);
  } else {
    base = Math.round(base * 0.9); // 起义新势力
  }
  base = Math.round(base * depressionMult(state, faction));
  if (state.sanctions && state.sanctions[faction] != null && state.tick <= state.sanctions[faction]) {
    base = Math.round(base * NUKE_EFFECTS.sanctionIncomeMult);
  }
  if (nukeShockActive(state, faction)) {
    base = Math.round(base * NUKE_EFFECTS.shockIncomeMult); // 被核打击国家整体收入惩罚
  }
  const embargo = state.embargoes && state.embargoes[faction];
  if (embargo && state.tick <= embargo.untilTick) {
    base = Math.round(base * embargo.mult); // 贸易战关税/封锁削收入
  }
  return Math.max(2, base);
}
function attackMod(state, faction, targetId) {
  const info = factionInfo(state, faction);
  const trait = info && info.trait;
  let m = 1 + 0.04 * (state.tech[faction] || 0);
  if (trait === 'attack') m += 0.12;
  if (faction === state.player && !state.spectating) m *= PLAYER_ATTACK_BONUS[state.level - 1];
  if (trait === 'neutral' && state.owners[targetId] === NEUTRAL) m += 0.20;
  if (trait === 'archipelago' && isCoastal(targetId)) m += 0.15;
  if (state.depression && state.depression.phase === 'crash'
    && state.depression.affected.includes(faction)) m *= 0.85; // 萧条战斗力下降
  if (nukeShockActive(state, faction)) m *= NUKE_EFFECTS.shockAttackMult; // 核冲击士气崩溃
  return m;
}
function defenseMod(state, faction, terrId) {
  const info = factionInfo(state, faction);
  const trait = info && info.trait;
  let m = 1 + 0.04 * (state.tech[faction] || 0);
  if (trait === 'defense') m += 0.30;
  if (trait === 'island') m += (terrId === 'japan_south' || terrId === 'japan_north') ? 0.50 : 0.15;
  if (trait === 'alliance') m += 0.20;
  if (trait === 'resources') m += 0.15;
  if (trait === 'finance') m += terrId === 'britain' ? 0.40 : 0.10;
  if (trait === 'semiconductor') m += terrId === 'korea' ? 0.40 : 0.10;
  if (trait === 'straits') m += terrId === 'turkey' ? 0.40 : 0.10;
  if (faction === state.player && !state.spectating) m *= PLAYER_DEFENSE_BONUS[state.level - 1];
  if (state.depression && state.depression.phase === 'crash'
    && state.depression.affected.includes(faction)) m *= 0.85;
  if (nukeShockActive(state, faction)) m *= NUKE_EFFECTS.shockDefenseMult;
  if (radiationActive(state, terrId)) m *= NUKE_EFFECTS.radiationDefenseMult;
  else if (falloutActive(state, terrId)) m *= NUKE_EFFECTS.falloutDefenseMult;
  return m;
}

export function factionsBorder(state, a, b) {
  return territoriesOf(state, a).some((id) => ADJACENCY[id].some((nb) => state.owners[nb] === b));
}
/** 停战是否生效中（truces 存截止 tick，含当月）。 */
export function truceActive(state, a, b) {
  const until = state.truces[pairKey(a, b)];
  return until != null && state.tick <= until;
}
/** 近两年（24 个月）是否交战过（贸易禁令依据）。 */
export function recentlyHostile(state, a, b) {
  const t = state.wars && state.wars[pairKey(a, b)];
  if (t != null) return state.tick - t <= 24;
  const y = state.hostility[pairKey(a, b)];
  return y != null && state.year - y <= 2;
}
export function tradeGain(state, a, b) {
  const smaller = Math.min(territoriesOf(state, a).length, territoriesOf(state, b).length);
  let gain = Math.min(10, 4 + Math.floor(smaller / 2));
  const traitOf = (id) => { const i = factionInfo(state, id); return i && i.trait; };
  if (traitOf(a) === 'straits' || traitOf(b) === 'straits') gain = Math.min(12, gain + 2); // 海峡枢纽
  if (areAllies(state, a, b)) gain = Math.min(14, gain + ALLY_TRADE_BONUS); // 盟友贸易加成
  if (state.era && state.era.kind === 'peace') gain = Math.min(15, gain + 2); // 和平期商路繁荣
  if (state.depression && state.depression.phase === 'crash'
    && (state.depression.affected.includes(a) || state.depression.affected.includes(b))) {
    gain = Math.max(1, Math.floor(gain / 2)); // 萧条贸易大跌
  }
  return gain;
}
export function canTrade(state, actor, partner) {
  if (!factionInfo(state, actor) || !factionInfo(state, partner) || actor === partner) return false;
  if (actor === NEUTRAL || partner === NEUTRAL) return false;
  if (!territoriesOf(state, actor).length || !territoriesOf(state, partner).length) return false;
  if ((state.tradeCount[actor] || 0) >= TRADE_PER_YEAR) return false;
  if (state.reserves[actor] < TRADE_COST) return false;
  const cd = state.tradeCd[pairKey(actor, partner)];
  if (cd != null && state.tick < cd) return false;
  if (recentlyHostile(state, actor, partner) && !areAllies(state, actor, partner)) return false;
  // 贸易战封锁期间双方不可通商（盟友之间本就不可打贸易战）
  const embA = state.embargoes && state.embargoes[actor];
  const embB = state.embargoes && state.embargoes[partner];
  if ((embA && embA.by === partner && state.tick <= embA.untilTick)
    || (embB && embB.by === actor && state.tick <= embB.untilTick)) return false;
  // 接壤可贸易；盟友可跨海通商（同盟商路）
  return factionsBorder(state, actor, partner) || areAllies(state, actor, partner);
}

/** 是否盟友（state.alliances 对称表；旧 state 无此字段时为 false）。 */
export function areAllies(state, a, b) {
  return !!(state.alliances && state.alliances[a] && state.alliances[a].includes(b));
}
export function alliesOf(state, faction) {
  return ((state.alliances && state.alliances[faction]) || [])
    .filter((id) => territoriesOf(state, id).length > 0);
}
/**
 * 两势力当前关系：'self' | 'ally' | 'truce' | 'war' | 'neutral'。
 * war = 近 12 个月交战过；优先级 ally > truce > war > neutral。
 */
export function relationBetween(state, a, b) {
  if (a === b) return 'self';
  if (areAllies(state, a, b)) return 'ally';
  if (truceActive(state, a, b)) return 'truce';
  const t = state.wars && state.wars[pairKey(a, b)];
  if (t != null && state.tick - t <= 12) return 'war';
  return 'neutral';
}
/**
 * 关系分（约 -1..1，供结盟判定）：贸易伙伴/停战加分，
 * 怨恨/近期交战/贸易封锁扣分。
 */
export function relationScore(state, a, b) {
  let score = 0;
  const tp = state.tradePartners && state.tradePartners[pairKey(a, b)];
  if (tp != null && state.tick - tp <= 36) score += 0.35;
  if (truceActive(state, a, b)) score += 0.3;
  const grudge = state.grudges && state.grudges[pairKey(a, b)];
  if (grudge != null && state.tick <= grudge) score -= 0.55;
  const war = state.wars && state.wars[pairKey(a, b)];
  if (war != null && state.tick - war <= 12) score -= 0.9;
  else if (war != null && state.tick - war <= 36) score -= 0.35;
  const emb = state.embargoes && state.embargoes[b];
  if (emb && emb.by === a && state.tick <= emb.untilTick) score -= 0.4;
  const emb2 = state.embargoes && state.embargoes[a];
  if (emb2 && emb2.by === b && state.tick <= emb2.untilTick) score -= 0.4;
  return score;
}
/** 共同敌人：与 a、b 近 12 个月都交战过（或都记恨）的第三方数量。 */
export function commonEnemies(state, a, b) {
  return allFactions(state).map((f) => f.id).filter((id) => {
    if (id === a || id === b || !territoriesOf(state, id).length) return false;
    const hostile = (x) => {
      const w = state.wars && state.wars[pairKey(x, id)];
      const g = state.grudges && state.grudges[pairKey(x, id)];
      return (w != null && state.tick - w <= 12) || (g != null && state.tick <= g);
    };
    return hostile(a) && hostile(b);
  });
}
/**
 * 结盟接受评分（确定性，>= 0.5 接受）：目标外交性格、双边关系、
 * 共同敌人、实力对比（弱者愿抱团、过强者令人忌惮）、和平期加成；
 * 扩张性格与近期交战大幅扣分。
 */
export function allianceScore(state, actor, target) {
  const pers = personalityOf(state, target);
  let score = 0.18 + pers.diplomacy * 0.5 - pers.aggression * 0.22;
  score += relationScore(state, actor, target) * 0.45;
  score += Math.min(2, commonEnemies(state, actor, target).length) * 0.16;
  const mine = totalTroops(state, actor); const theirs = totalTroops(state, target);
  if (theirs > 0) {
    const ratio = mine / theirs;
    if (ratio >= 0.7 && ratio <= 1.8) score += 0.1;       // 势均力敌好结盟
    else if (ratio > 3) score -= 0.18;                    // 对方太强怕被吞
    else if (ratio < 0.35) score -= 0.12;                 // 对方太弱没价值
  }
  if (state.era && state.era.kind === 'peace') score += 0.1;
  if (alliesOf(state, target).length >= 2) score -= 0.12; // 已有盟友圈
  return score;
}
export function allyAccepted(state, actor, target) {
  return allianceScore(state, actor, target) >= 0.5;
}
/** 停战接受：对方不明显强于你、或已衰弱时接受；性格外交倾向调门槛。 */
export function truceAccepted(state, actor, partner) {
  const mine = totalTroops(state, actor);
  const theirs = totalTroops(state, partner);
  if (territoriesOf(state, partner).length <= 3) return true;
  const diplomacy = personalityOf(state, partner).diplomacy;
  return theirs < mine * (1.1 + diplomacy * 0.8);
}
function cdReady(state, key) {
  const until = state.cooldowns && state.cooldowns[key];
  return until == null || state.tick >= until;
}
export function cooldownLeft(state, key) {
  const until = state.cooldowns && state.cooldowns[key];
  return until == null ? 0 : Math.max(0, until - state.tick);
}
function pendingCount(state, faction, kind, to) {
  return (state.pending || []).filter((p) => p.faction === faction && p.kind === kind
    && (to == null || p.to === to)).length;
}

function namedEvent(kind, zh, en, extra = {}) { return { kind, zh, en, ...extra }; }
function recordEvents(s, eventNames, detail) {
  for (const ev of eventNames) {
    s.eventHistory.push({ year: s.year, month: s.month + 1, tick: s.tick,
      kind: ev.kind, zh: ev.zh, en: ev.en, ...detail });
  }
}
const INCIDENT_KINDS = [
  { zh: '边境冲突事件', en: 'Border Clash Incident' },
  { zh: '误击事件', en: 'Friendly-Fire Incident' },
  { zh: '封锁事件', en: 'Blockade Incident' },
  { zh: '刺杀事件', en: 'Assassination Incident' },
  { zh: '军演误判事件', en: 'Exercise Misjudgment Incident' },
];
/** 生成导火索命名事件（「xxxx事件」），记入事件史并留怨恨标记。 */
function makeIncident(s, actor, against, terrId) {
  const terr = TERRITORY_BY_ID[terrId];
  const kind = INCIDENT_KINDS[Math.floor(nextRand(s) * INCIDENT_KINDS.length)];
  const ev = namedEvent('incident', `${terr.zh}${kind.zh}`, `${terr.en} ${kind.en}`,
    { incident: true, actor, against, to: terrId });
  s.grudges[pairKey(actor, against)] = s.tick + 12;
  recordEvents(s, [ev], { actor, against, to: terrId });
  return ev;
}
/** 势力战败登记：失全部领土立即记录（被谁灭），返回命名事件或 null。 */
function checkDefeat(s, faction, by) {
  if (!faction || faction === NEUTRAL) return null;
  if (territoriesOf(s, faction).length > 0) return null;
  if (s.defeated[faction]) return null;
  const info = factionInfo(s, faction);
  s.defeated[faction] = { tick: s.tick, year: s.year, month: s.month + 1, by: by || null };
  if (s.era && s.era.kind === 'peace') s.era.defeats = (s.era.defeats || 0) + 1;
  // 灭亡势力退出同盟网（对称清理）
  if (s.alliances) {
    for (const ally of (s.alliances[faction] || [])) {
      if (s.alliances[ally]) s.alliances[ally] = s.alliances[ally].filter((x) => x !== faction);
    }
    s.alliances[faction] = [];
  }
  if (faction === s.player) s.playerDefeated = true;
  const byInfo = by ? factionInfo(s, by) : null;
  const ev = namedEvent('defeat',
    byInfo ? `${info.zh}战败（被${byInfo.zh}所灭）` : `${info.zh}战败`,
    byInfo ? `${info.en} Defeated (by ${byInfo.en})` : `${info.en} Defeated`,
    { defeated: faction, by: by || null });
  recordEvents(s, [ev], { actor: by, against: faction });
  return ev;
}
/** 世界大战判定：近 6 个月互战势力数达阈值（≥8 原势力）则宣布第 N 次（N 从 3 起）。 */
function maybeDeclareWorldWar(s, incidentEv) {
  if (s.worldWar) return null;
  if (s.tick - s.lastWorldWarEndTick < 60) return null;
  const fighters = new Set(); let pairs = 0;
  for (const [key, t] of Object.entries(s.wars)) {
    if (s.tick - t > 6) continue;
    const [a, b] = key.split('|');
    if (!territoriesOf(s, a).length || !territoriesOf(s, b).length) continue;
    fighters.add(a); fighters.add(b); pairs += 1;
  }
  const originalFighters = [...fighters].filter((id) => FACTION_BY_ID[id]).length;
  // 势力 8→14 后阈值 6→8：过半原势力互战才算世界大战，避免区域冲突
  // （如东亚三方+东南亚）动辄触发；pairs 同步 4→6，要求战线真正连成片。
  if (fighters.size < WORLD_WAR_MIN_FACTIONS || originalFighters < WORLD_WAR_MIN_ORIGINAL || pairs < 6) return null;
  s.worldWarCount += 1;
  const n = 2 + s.worldWarCount;
  const name = worldWarName(n);
  const participants = [...fighters];
  s.worldWar = { n, participants, startTick: s.tick,
    incidentZh: incidentEv ? incidentEv.zh : null, incidentEn: incidentEv ? incidentEv.en : null };
  const ev = namedEvent('worldwar',
    incidentEv ? `${name.zh}爆发（导火索：${incidentEv.zh}）` : `${name.zh}爆发`,
    incidentEv ? `${name.en} Erupts (spark: ${incidentEv.en})` : `${name.en} Erupts`,
    { worldWar: n, participants: participants.slice() });
  recordEvents(s, [ev], { participants: participants.slice() });
  return ev;
}
function maybeEndWorldWar(s) {
  if (!s.worldWar || s.tick - s.worldWar.startTick < 6) return null;
  let pairs = 0;
  for (const [key, t] of Object.entries(s.wars)) {
    if (s.tick - t > 6) continue;
    const [a, b] = key.split('|');
    if (s.worldWar.participants.includes(a) && s.worldWar.participants.includes(b)
      && territoriesOf(s, a).length && territoriesOf(s, b).length) pairs += 1;
  }
  if (pairs > 1) return null;
  const name = worldWarName(s.worldWar.n);
  const ev = namedEvent('worldwarEnd', `${name.zh}结束`, `${name.en} Ends`,
    { worldWar: s.worldWar.n, participants: s.worldWar.participants.slice() });
  recordEvents(s, [ev], { participants: s.worldWar.participants.slice() });
  s.worldWar = null;
  s.lastWorldWarEndTick = s.tick;
  // 大战争后疲惫期：85% 概率在 3 个月后进入和平期（见 eraStep）
  if (nextRand(s) < 0.85) s.peaceDueTick = s.tick + 3;
  return ev;
}

/** 进入和平期（1–6 年）：大事件横幅 + 事件史，重置和平胜利计数。 */
function startPeaceEra(s, reports) {
  const months = PEACE_MIN_MONTHS
    + Math.floor((PEACE_MAX_MONTHS - PEACE_MIN_MONTHS + 1) * Math.pow(nextRand(s), 0.75));
  s.era = { kind: 'peace', sinceTick: s.tick, untilTick: s.tick + months, majorWars: 0, defeats: 0 };
  s.peaceEraCount = (s.peaceEraCount || 0) + 1;
  s.peaceDueTick = null;
  const years = Math.round(months / 12 * 10) / 10;
  const ev = namedEvent('peaceEraStart',
    `世界进入和平期（预计约 ${years} 年）：大国罢兵，竞争转入贸易与科技`,
    `World Enters an Era of Peace (~${years} years): great powers stand down, rivalry turns to trade and technology`,
    { months });
  recordEvents(s, [ev], { months });
  reports.push({ kind: 'peaceEraStart', type: 'peaceEraStart', actor: null, by: null,
    months, eventNames: [ev] });
}
function endPeaceEra(s, reports, broken) {
  const months = s.tick - s.era.sinceTick;
  const ev = namedEvent('peaceEraEnd',
    broken ? '和平期被战火打破，世界重回动荡' : '和平期结束，列强重新磨刀',
    broken ? 'The Era of Peace Is Shattered by War' : 'The Era of Peace Ends; the Powers Rearm',
    { months });
  recordEvents(s, [ev], { months });
  reports.push({ kind: 'peaceEraEnd', type: 'peaceEraEnd', actor: null, by: null,
    months, broken: !!broken, eventNames: [ev] });
  s.era = { kind: 'war', sinceTick: s.tick, untilTick: null, majorWars: 0, defeats: 0 };
  s.lastPeaceEndTick = s.tick;
}
/**
 * 和平期推进：到期结束；期间若主要势力间战争累计 >=4 次或世界大战
 * 爆发则提前打破。触发：世界大战结束后的疲惫期（peaceDueTick），或
 * 长期安静（近 6 月无主要势力间交战、距上段和平 >=48 月、tick>=36）
 * 时每月 2.5% 随机进入。和平期月份累计 peaceMonths 供评析/模拟。
 */
function eraStep(s, reports) {
  if (!s.era) s.era = { kind: 'war', sinceTick: 0, untilTick: null, majorWars: 0, defeats: 0 };
  if (s.era.kind === 'peace') {
    s.peaceMonths = (s.peaceMonths || 0) + 1;
    if (s.worldWar || (s.era.majorWars || 0) >= 4) { endPeaceEra(s, reports, true); return; }
    if (s.tick >= s.era.untilTick) endPeaceEra(s, reports, false);
    return;
  }
  if (s.worldWar) return;
  if (s.tick - (s.lastPeaceEndTick != null ? s.lastPeaceEndTick : -999) < PEACE_GAP_MONTHS
    && s.peaceEraCount > 0) return;
  if (s.peaceDueTick != null && s.tick >= s.peaceDueTick) { startPeaceEra(s, reports); return; }
  if (s.tick < 36) return;
  const majorPairs = Object.entries(s.wars || {}).filter(([k, t]) => {
    if (s.tick - t > 6) return false;
    const [a, b] = k.split('|');
    return FACTION_BY_ID[a] && FACTION_BY_ID[b]
      && territoriesOf(s, a).length && territoriesOf(s, b).length;
  }).length;
  if (majorPairs === 0 && nextRand(s) < 0.025) startPeaceEra(s, reports);
}

/**
 * 记录一次敌对行动：维护 state.conflicts 活跃冲突对（供 UI 悬浮对仗标识，
 * 近 CONFLICT_MONTHS 月交战对、冲突结束自动移除，见 tickWorld 清理），
 * 并统计和平期内主要势力间战争次数（和平胜利判定用）。
 */
function noteHostility(s, actor, against, terrId) {
  if (!actor || !against || actor === against || against === NEUTRAL) return;
  if (!s.conflicts) s.conflicts = [];
  const found = s.conflicts.find((c) =>
    (c.a === actor && c.b === against) || (c.a === against && c.b === actor));
  if (found) { found.territoryId = terrId; found.lastTick = s.tick; }
  else s.conflicts.push({ a: actor, b: against, territoryId: terrId, sinceTick: s.tick, lastTick: s.tick });
  if (s.era && s.era.kind === 'peace' && FACTION_BY_ID[actor] && FACTION_BY_ID[against]) {
    s.era.majorWars = (s.era.majorWars || 0) + 1;
  }
}
function pruneConflicts(s) {
  s.conflicts = (s.conflicts || []).filter((c) =>
    s.tick - c.lastTick <= CONFLICT_MONTHS
    && territoriesOf(s, c.a).length > 0 && territoriesOf(s, c.b).length > 0);
}

/** 地面进攻结算（attack 与 landing 共用），在克隆态 s 上原地结算。 */
function resolveAttack(s, actor, from, to, send, powerMult, via) {
  const defFaction = s.owners[to];
  let defTroops = s.troops[to];
  const wasPeace = defFaction !== NEUTRAL
    && (s.wars[pairKey(actor, defFaction)] == null || s.tick - s.wars[pairKey(actor, defFaction)] > 12);
  // 共同防御：守方盟友有概率参战援助——从预备队（不足则首都驻军）派出
  // 援军加入守军，并对进攻方记恨/进入交战记录。每盟友概率
  // 0.25 + 外交性格×0.35（上限 0.65），援军为其总兵力 6%（2–6 兵），
  // 单次总援军上限 ALLY_AID_CAP。援助事件 kind:'allianceAid' 带 a/b。
  const aidEvents = [];
  if (defFaction !== NEUTRAL && defTroops < send && cdReady(s, `aid|${defFaction}`)) {
    s.cooldowns[`aid|${defFaction}`] = s.tick + 6;
    let aidTotal = 0;
    for (const ally of alliesOf(s, defFaction)) {
      if (ally === actor || aidTotal >= ALLY_AID_CAP) continue;
      const p = Math.min(0.65, 0.25 + personalityOf(s, ally).diplomacy * 0.35);
      if (nextRand(s) >= p) continue;
      let aid = Math.min(6, Math.max(2, Math.round(totalTroops(s, ally) * 0.06)));
      aid = Math.min(aid, ALLY_AID_CAP - aidTotal);
      const fromReserves = Math.min(aid, Math.floor(s.reserves[ally] || 0));
      s.reserves[ally] = (s.reserves[ally] || 0) - fromReserves;
      let rest = aid - fromReserves;
      if (rest > 0) {
        const home = territoriesOf(s, ally).slice().sort((x, y) => s.troops[y] - s.troops[x])[0];
        const take = Math.min(rest, Math.max(0, s.troops[home] - 1));
        s.troops[home] -= take; rest -= take; aid -= rest;
      }
      if (aid < 1) continue;
      aidTotal += aid;
      defTroops += aid;
      s.troops[to] += aid;
      s.grudges[pairKey(ally, actor)] = s.tick + 12;
      s.wars[pairKey(ally, actor)] = s.tick;
      noteHostility(s, ally, actor, to);
      const aInfo = factionInfo(s, ally); const dInfo = factionInfo(s, defFaction);
      const ev = namedEvent('allianceAid',
        `${aInfo.zh}履行同盟义务，增援${dInfo.zh} ${aid} 兵`,
        `${aInfo.en} honours the alliance, reinforcing ${dInfo.en} with ${aid} troops`,
        { a: ally, b: defFaction, against: actor, to, amount: aid });
      recordEvents(s, [ev], { a: ally, b: defFaction, actor: ally, against: actor, to });
      aidEvents.push(ev);
    }
  }
  noteHostility(s, actor, defFaction, to);
  const atkPower = send * (0.85 + nextRand(s) * 0.5) * attackMod(s, actor, to) * (powerMult || 1);
  const defPower = defTroops * (0.9 + nextRand(s) * 0.45) * defenseMod(s, defFaction, to);
  s.troops[from] -= send;
  const eventNames = aidEvents.slice();
  let incidentEv = null;
  if (defFaction !== NEUTRAL) {
    s.hostility[pairKey(actor, defFaction)] = s.year;
    s.wars[pairKey(actor, defFaction)] = s.tick;
    if (wasPeace && nextRand(s) < 0.12) {
      incidentEv = makeIncident(s, actor, defFaction, to);
      eventNames.push(incidentEv);
    }
  }
  const terr = TERRITORY_BY_ID[to];
  let captured = false; let attackerLoss; let defenderLoss;
  if (atkPower > defPower) {
    captured = true;
    const survivors = Math.max(1, Math.round(send - (defPower / atkPower) * send * 0.7));
    s.owners = { ...s.owners };
    s.owners[to] = actor;
    s.troops[to] = survivors;
    s.occupiedSince[to] = s.tick;
    attackerLoss = send - survivors; defenderLoss = defTroops;
    if (terr.capital && defFaction === terr.capitalOf) {
      eventNames.push(namedEvent('capital', `${terr.zh}陷落`, `Fall of ${terr.en}`));
    }
    if (terr.hub && defFaction !== NEUTRAL) {
      eventNames.push(namedEvent('hub', `${terr.zh}贸易枢纽易主`, `${terr.en} Trade Hub Changes Hands`));
    }
    const defeatEv = checkDefeat(s, defFaction, actor);
    if (defeatEv) eventNames.push(defeatEv);
  } else {
    const defLoss = Math.max(0, Math.min(defTroops - 1, Math.floor((atkPower / defPower) * defTroops * 0.6)));
    s.troops[to] = defTroops - defLoss;
    attackerLoss = send; defenderLoss = defLoss;
  }
  if (send + defTroops >= BATTLE_THRESHOLD) {
    eventNames.push(namedEvent('battle',
      incidentEv ? `${terr.zh}会战（导火索：${incidentEv.zh}）` : `${terr.zh}会战`,
      incidentEv ? `Battle of ${terr.en} (spark: ${incidentEv.en})` : `Battle of ${terr.en}`));
  }
  const fresh = eventNames.filter((ev) => ev.kind === 'incident' || ev.kind === 'defeat'
    || ev.kind === 'allianceAid'
    || !s.eventHistory.some((h) => h.kind === ev.kind && h.to === to && s.tick - h.tick < 36));
  recordEvents(s, fresh.filter((ev) => ev.kind !== 'incident' && ev.kind !== 'defeat'
    && ev.kind !== 'allianceAid'),
    { actor, from, to, against: defFaction, captured });
  const wwEv = maybeDeclareWorldWar(s, incidentEv);
  if (wwEv) fresh.push(wwEv);
  return { captured, attackerLoss, defenderLoss, against: defFaction, eventNames: fresh, via: via || 'attack' };
}

/**
 * 玩家投降（type:'surrender'，仅真人当前操控势力，AI 永不投降）：
 * 全部领土转为中立（驻军解散大部、余部为中立地方武装 1–6 兵，基建
 * 降 1 级保留），预备队清零、空海核解散、在建队列取消，同盟/停战/
 * 贸易/记恨/交战/封锁关系全部解除；登记 defeated（surrendered:true）
 * 与 state.surrendered，玩家转入观战且不可再换势力。事件史记大事件
 * 「X投降」（kind:'surrender', major:true，供 UI 大字呈现）。
 * 失败原因：finished（已终局）/ alreadySurrendered（重复投降）/
 * notPlayer（非玩家操控势力，含旁观期）/ defeated（已战败无领土）。
 */
function surrenderAction(state, actor) {
  const fail = (reason) => ({ state, ok: false, reason, event: null });
  if (state.surrendered) return fail('alreadySurrendered');
  if (!factionInfo(state, actor) || actor === NEUTRAL) return fail('actor');
  if (actor !== state.player || state.spectating) return fail('notPlayer');
  const lands = territoriesOf(state, actor).slice();
  if (!lands.length || (state.defeated && state.defeated[actor])) return fail('defeated');
  const s = clone(state);
  const info = factionInfo(s, actor);
  let troopsBefore = 0; let troopsKept = 0;
  s.owners = { ...s.owners };
  for (const id of lands) {
    troopsBefore += s.troops[id];
    const kept = Math.max(SURRENDER_RULES.garrisonMin,
      Math.min(SURRENDER_RULES.garrisonMax,
        Math.ceil(s.troops[id] * SURRENDER_RULES.garrisonKeepRate)));
    s.owners[id] = NEUTRAL;
    s.troops[id] = kept;
    troopsKept += kept;
    s.infra[id] = Math.max(0, (s.infra[id] || 0) - SURRENDER_RULES.infraLoss);
    s.occupiedSince[id] = -999; // 中立化后视为长期中立地
    delete s.blockades[id];
  }
  const reservesLost = Math.floor(s.reserves[actor] || 0);
  s.reserves[actor] = 0;
  s.air[actor] = 0; s.navy[actor] = 0; s.nukes[actor] = 0;
  s.pending = s.pending.filter((p) => p.faction !== actor);
  // 关系全部解除：同盟（对称）、停战/贸易/记恨/交战/敌意（双边表）、
  // 贸易战封锁（对内对外）、制裁/核冲击/科技封锁、冲突对、相关冷却。
  for (const ally of (s.alliances[actor] || [])) {
    if (s.alliances[ally]) s.alliances[ally] = s.alliances[ally].filter((x) => x !== actor);
  }
  s.alliances[actor] = [];
  for (const table of [s.truces, s.tradeCd, s.tradePartners, s.grudges,
    s.wars, s.hostility, s.allianceSince, s.allianceCd]) {
    for (const key of Object.keys(table)) {
      if (key.split('|').includes(actor)) delete table[key];
    }
  }
  for (const [id, emb] of Object.entries(s.embargoes)) {
    if (id === actor || emb.by === actor) delete s.embargoes[id];
  }
  for (const [id, blk] of Object.entries(s.blockades)) {
    if (blk.by === actor) delete s.blockades[id];
  }
  delete s.sanctions[actor];
  delete s.nukeShock[actor];
  delete s.techDelay[actor];
  s.conflicts = (s.conflicts || []).filter((c) => c.a !== actor && c.b !== actor);
  for (const key of Object.keys(s.cooldowns)) {
    if (key.startsWith(`${actor}|`)) delete s.cooldowns[key];
  }
  // 终局/观战标记：操控结束，转入观战看 AI 打完结算（不可换势力）。
  s.surrendered = { faction: actor, tick: s.tick, year: s.year,
    month: s.month + 1, lands: lands.slice(), landCount: lands.length };
  s.playerSurrendered = true;
  s.playerDefeated = true;
  s.spectating = true;
  s.spectateSinceTick = s.tick;
  s.defeated[actor] = { tick: s.tick, year: s.year, month: s.month + 1,
    by: null, surrendered: true };
  if (s.era && s.era.kind === 'peace') s.era.defeats = (s.era.defeats || 0) + 1;
  const ev = namedEvent('surrender', `${info.zh}投降`, `${info.en} Surrenders`, {
    major: true, surrendered: actor, actor, lands: lands.slice(),
    landCount: lands.length,
    descZh: `${info.zh}宣布投降，全部 ${lands.length} 块领土转为中立，军队解散。`,
    descEn: `${info.en} surrenders: all ${lands.length} territories become neutral and its forces disband.`,
  });
  recordEvents(s, [ev], { actor, against: null, major: true,
    surrendered: actor, landCount: lands.length });
  return { state: s, ok: true, event: { type: 'surrender', actor,
    amount: lands.length, lands: lands.slice(), landCount: lands.length,
    troopsDisbanded: troopsBefore - troopsKept, reservesLost,
    surrendered: true, spectating: true, eventNames: [ev] } };
}

/**
 * 统一动作入口。action: { type, actor, from?, to?, partner?, amount? }
 * type: reinforce | attack | trade | invest | truce | tech |
 *       buildAir | buildNavy | researchNuke | airstrike | blockade | landing | nukeLaunch |
 *       ally | breakAlliance | tradeWar | techWar | surrender
 * invest/tech/buildAir/buildNavy/researchNuke 进入建造/研究队列，tickWorld 到期完成。
 * 返回 { state, ok, reason?, event }；非法动作 ok:false 且不改状态
 *（停战被拒是 ok:true 但 accepted:false 并收一半费用）。
 */
function applyActionInner(state, action) {
  const fail = (reason) => ({ state, ok: false, reason, event: null });
  if (state.phase !== 'playing') return fail('finished');
  const { type, actor } = action || {};
  if (type === 'surrender') return surrenderAction(state, actor);
  if (!factionInfo(state, actor) || actor === NEUTRAL || !territoriesOf(state, actor).length) return fail('actor');

  if (type === 'reinforce') {
    const { to } = action;
    if (state.owners[to] !== actor) return fail('notOwn');
    const amount = Math.min(Math.max(0, Math.floor(action.amount) || 0), Math.floor(state.reserves[actor]));
    if (!amount) return fail('amount');
    const s = clone(state);
    s.reserves[actor] -= amount;
    // 辐射区/fallout 区驻军恢复受限：预备队照扣，实际入驻打折。
    const rate = radiationActive(s, to) ? NUKE_EFFECTS.radiationReinforceRate
      : falloutActive(s, to) ? NUKE_EFFECTS.falloutReinforceRate : 1;
    const added = rate >= 1 ? amount : Math.max(1, Math.ceil(amount * rate));
    s.troops[to] += added;
    return { state: s, ok: true, event: { type, actor, to, amount, added,
      wasted: amount - added, eventNames: [] } };
  }

  if (type === 'attack') {
    const { from, to } = action;
    const defFaction = state.owners[to];
    if (state.owners[from] !== actor || !defFaction || defFaction === actor) return fail('target');
    if (!ADJACENCY[from] || !ADJACENCY[from].includes(to)) return fail('adjacent');
    if (defFaction !== NEUTRAL && areAllies(state, actor, defFaction)) return fail('ally');
    if (defFaction !== NEUTRAL && truceActive(state, actor, defFaction)) return fail('truce');
    if (!cdReady(state, `${actor}|attack|${from}`)) return fail('cooldown');
    const send = Math.min(Math.max(0, Math.floor(action.amount) || 0), state.troops[from] - 1);
    if (send < 1) return fail('amount');
    const s = clone(state);
    s.cooldowns[`${actor}|attack|${from}`] = s.tick + ATTACK_COOLDOWN;
    const r = resolveAttack(s, actor, from, to, send, 1, 'attack');
    return { state: s, ok: true, event: { type, actor, from, to, amount: send, ...r } };
  }

  if (type === 'landing') {
    const { from, to } = action;
    const defFaction = state.owners[to];
    if (state.owners[from] !== actor || !defFaction || defFaction === actor) return fail('target');
    if (!isCoastal(from) || !isCoastal(to)) return fail('inland');
    const dist = terrDistance(from, to, LANDING_RANGE);
    if (dist < 2 || dist > LANDING_RANGE) return fail('range');
    if ((state.navy[actor] || 0) < 1) return fail('noNavy');
    if (defFaction !== NEUTRAL && areAllies(state, actor, defFaction)) return fail('ally');
    if (defFaction !== NEUTRAL && truceActive(state, actor, defFaction)) return fail('truce');
    if (!cdReady(state, `${actor}|navy`)) return fail('cooldown');
    const send = Math.min(Math.max(0, Math.floor(action.amount) || 0), state.troops[from] - 1);
    if (send < 1) return fail('amount');
    const s = clone(state);
    s.cooldowns[`${actor}|navy`] = s.tick + NAVY_COOLDOWN;
    const support = 1.15 + Math.min(0.15, (s.navy[actor] || 0) * 0.03); // 舰队支援登陆
    const r = resolveAttack(s, actor, from, to, send, support, 'landing');
    return { state: s, ok: true, event: { type, actor, from, to, amount: send, ...r } };
  }

  if (type === 'airstrike') {
    const { to } = action;
    const defFaction = state.owners[to];
    if (!defFaction || defFaction === actor) return fail('target');
    if ((state.air[actor] || 0) < 1) return fail('noAir');
    if (defFaction !== NEUTRAL && areAllies(state, actor, defFaction)) return fail('ally');
    if (defFaction !== NEUTRAL && truceActive(state, actor, defFaction)) return fail('truce');
    if (!cdReady(state, `${actor}|air`)) return fail('cooldown');
    const from = territoriesOf(state, actor)
      .filter((id) => terrDistance(id, to, AIR_RANGE) <= AIR_RANGE)
      .sort((a, b) => terrDistance(a, to, AIR_RANGE) - terrDistance(b, to, AIR_RANGE))[0];
    if (!from) return fail('range');
    const s = clone(state);
    s.cooldowns[`${actor}|air`] = s.tick + AIR_COOLDOWN;
    const eventNames = [];
    let incidentEv = null;
    if (defFaction !== NEUTRAL) {
      const wasPeace = s.wars[pairKey(actor, defFaction)] == null
        || s.tick - s.wars[pairKey(actor, defFaction)] > 12;
      s.hostility[pairKey(actor, defFaction)] = s.year;
      s.wars[pairKey(actor, defFaction)] = s.tick;
      noteHostility(s, actor, defFaction, to);
      if (wasPeace && nextRand(s) < 0.5) { incidentEv = makeIncident(s, actor, defFaction, to); eventNames.push(incidentEv); }
    }
    const aaChance = Math.min(0.45, 0.12 + 0.05 * (s.tech[defFaction] || 0) + 0.04 * (s.air[defFaction] || 0));
    const intercepted = nextRand(s) < aaChance;
    let damage = Math.round((3 + 2 * Math.min(s.air[actor], 4)) * (0.8 + nextRand(s) * 0.5));
    let airLoss = 0;
    if (intercepted) {
      damage = Math.floor(damage / 2);
      if (nextRand(s) < 0.3 && s.air[actor] > 0) { s.air[actor] -= 1; airLoss = 1; }
    }
    const before = s.troops[to];
    s.troops[to] = Math.max(1, before - damage);
    let infraLoss = 0;
    if (!intercepted && (s.infra[to] || 0) > 0 && nextRand(s) < 0.45) { s.infra[to] -= 1; infraLoss = 1; }
    const wwEv = maybeDeclareWorldWar(s, incidentEv);
    if (wwEv) eventNames.push(wwEv);
    return { state: s, ok: true, event: { type, actor, from, to, against: defFaction,
      amount: damage, defenderLoss: before - s.troops[to], intercepted, airLoss, infraLoss, eventNames } };
  }

  if (type === 'blockade') {
    const { to } = action;
    const defFaction = state.owners[to];
    if (!defFaction || defFaction === actor || defFaction === NEUTRAL) return fail('target');
    if (!isCoastal(to)) return fail('inland');
    if ((state.navy[actor] || 0) < 1) return fail('noNavy');
    if (areAllies(state, actor, defFaction)) return fail('ally');
    if (truceActive(state, actor, defFaction)) return fail('truce');
    if (!cdReady(state, `${actor}|navy`)) return fail('cooldown');
    const from = territoriesOf(state, actor).filter((id) => isCoastal(id)
      && terrDistance(id, to, LANDING_RANGE + 1) <= LANDING_RANGE + 1)[0]
      || territoriesOf(state, actor).filter((id) => isCoastal(id))[0];
    if (!from) return fail('inland');
    const s = clone(state);
    s.cooldowns[`${actor}|navy`] = s.tick + NAVY_COOLDOWN;
    s.blockades[to] = { by: actor, untilTick: s.tick + BLOCKADE_MONTHS };
    const eventNames = [];
    const wasPeace = s.wars[pairKey(actor, defFaction)] == null
      || s.tick - s.wars[pairKey(actor, defFaction)] > 12;
    s.hostility[pairKey(actor, defFaction)] = s.year;
    s.wars[pairKey(actor, defFaction)] = s.tick;
    noteHostility(s, actor, defFaction, to);
    if (wasPeace && nextRand(s) < 0.6) eventNames.push(makeIncident(s, actor, defFaction, to));
    const wwEv = maybeDeclareWorldWar(s, eventNames[0]);
    if (wwEv) eventNames.push(wwEv);
    return { state: s, ok: true, event: { type, actor, from, to, against: defFaction,
      amount: BLOCKADE_MONTHS, eventNames } };
  }

  if (type === 'nukeLaunch') {
    const { to } = action;
    const defFaction = state.owners[to];
    if (!defFaction || defFaction === actor || defFaction === NEUTRAL) return fail('target');
    if (areAllies(state, actor, defFaction)) return fail('ally');
    if ((state.nukes[actor] || 0) < 1) return fail('noNuke');
    if (!cdReady(state, `${actor}|nuke`)) return fail('cooldown');
    const s = clone(state);
    const fx = NUKE_EFFECTS;
    const victimIncomeBefore = incomeFor(s, defFaction);
    s.nukes[actor] -= 1;
    s.cooldowns[`${actor}|nuke`] = s.tick + NUKE_COOLDOWN;
    const from = territoriesOf(s, actor)[0];
    // 目标领地：驻军消灭约 92%、基建清零、辐射 60 个月。
    const before = s.troops[to];
    s.troops[to] = Math.max(1, Math.floor(before * fx.targetSurviveRate));
    const infraLoss = s.infra[to] || 0;
    s.infra[to] = 0;
    s.radiation[to] = s.tick + fx.radiationMonths;
    delete s.fallout[to];
    // 邻近领地 fallout 波及（不分归属，含中立与打击方自己的邻地）：
    // 驻军损失 30%、基建 -1 级、24 个月收入减半/防守打折。
    const neighborLosses = [];
    let neighborTroopsLoss = 0;
    for (const nb of ADJACENCY[to]) {
      const nbBefore = s.troops[nb];
      s.troops[nb] = Math.max(1, nbBefore - Math.floor(nbBefore * fx.falloutTroopLossRate));
      const nbInfraLoss = Math.min(fx.falloutInfraLoss, s.infra[nb] || 0);
      s.infra[nb] = (s.infra[nb] || 0) - nbInfraLoss;
      if (!radiationActive(s, nb)) {
        s.fallout[nb] = Math.max(s.fallout[nb] || 0, s.tick + fx.falloutMonths);
      }
      const loss = nbBefore - s.troops[nb];
      neighborTroopsLoss += loss;
      neighborLosses.push({ id: nb, owner: s.owners[nb],
        troopsLoss: loss, infraLoss: nbInfraLoss });
    }
    // 被打击国家整体：预备队损失 35% + 18 个月核冲击（收入/攻防惩罚）。
    const reservesLoss = Math.floor((s.reserves[defFaction] || 0) * fx.shockReserveLossRate);
    s.reserves[defFaction] = (s.reserves[defFaction] || 0) - reservesLoss;
    s.nukeShock[defFaction] = Math.max(s.nukeShock[defFaction] || 0, s.tick + fx.shockMonths);
    s.sanctions[actor] = s.tick + fx.sanctionMonths;
    const victimIncomeAfter = incomeFor(s, defFaction);
    const terr = TERRITORY_BY_ID[to];
    const aInfo = factionInfo(s, actor);
    const defenderLoss = before - s.troops[to];
    const eventNames = [namedEvent('nuke',
      `${aInfo.zh}核打击${terr.zh}事件（驻军-${defenderLoss}、基建清零、邻近波及-${neighborTroopsLoss}）`,
      `${aInfo.en} Nuclear Strike on ${terr.en} Incident (garrison -${defenderLoss}, infrastructure wiped out, fallout -${neighborTroopsLoss} nearby)`,
      { incident: true, major: true, actor, against: defFaction, to,
        defenderLoss, neighborTroopsLoss, reservesLoss })];
    recordEvents(s, eventNames, { actor, against: defFaction, to, major: true,
      defenderLoss, neighborTroopsLoss, reservesLoss });
    for (const f of aliveFactions(s)) {
      if (f.id === actor) continue;
      s.hostility[pairKey(actor, f.id)] = s.year;
      s.grudges[pairKey(actor, f.id)] = s.tick + 24; // 外交后果：普遍敌意
    }
    s.wars[pairKey(actor, defFaction)] = s.tick;
    noteHostility(s, actor, defFaction, to);
    const wwEv = maybeDeclareWorldWar(s, eventNames[0]);
    if (wwEv) eventNames.push(wwEv);
    return { state: s, ok: true, event: { type, actor, from, to, against: defFaction,
      amount: defenderLoss, defenderLoss,
      targetTroopsBefore: before, targetTroopsAfter: s.troops[to],
      infraLoss, neighborLosses, neighborTroopsLoss, reservesLoss,
      radiationMonths: fx.radiationMonths, falloutMonths: fx.falloutMonths,
      shockMonths: fx.shockMonths, sanctionMonths: fx.sanctionMonths,
      victimIncomeBefore, victimIncomeAfter, eventNames } };
  }

  if (type === 'buildAir' || type === 'buildNavy' || type === 'researchNuke'
    || type === 'invest' || type === 'tech') {
    const spec = {
      buildAir: { cost: AIR_COST, months: AIR_MONTHS, kind: 'air' },
      buildNavy: { cost: NAVY_COST, months: NAVY_MONTHS, kind: 'navy' },
      researchNuke: { cost: NUKE_COST, months: NUKE_MONTHS, kind: 'nuke' },
      invest: { cost: INVEST_COST, months: INVEST_MONTHS, kind: 'invest' },
      tech: { cost: TECH_COST, months: TECH_MONTHS, kind: 'tech' },
    }[type];
    const { to } = action;
    if (type === 'invest' && state.owners[to] !== actor) return fail('notOwn');
    if (type === 'invest'
      && (state.infra[to] || 0) + pendingCount(state, actor, 'invest', to) >= INVEST_MAX) return fail('maxInfra');
    if (type === 'tech'
      && (state.tech[actor] || 0) + pendingCount(state, actor, 'tech') >= TECH_MAX) return fail('maxTech');
    if (type === 'tech' && state.techDelay && state.techDelay[actor] != null
      && state.tick <= state.techDelay[actor]) return fail('techBlockade'); // 科技战封锁期
    if (type === 'buildAir' && (state.air[actor] || 0) + pendingCount(state, actor, 'air') >= AIR_MAX) return fail('maxAir');
    if (type === 'buildNavy') {
      if (!territoriesOf(state, actor).some((id) => isCoastal(id))) return fail('inland');
      if ((state.navy[actor] || 0) + pendingCount(state, actor, 'navy') >= NAVY_MAX) return fail('maxNavy');
    }
    if (type === 'researchNuke') {
      if ((state.tech[actor] || 0) < NUKE_TECH_REQ) return fail('techReq');
      if ((state.nukes[actor] || 0) + pendingCount(state, actor, 'nuke') >= NUKE_MAX) return fail('maxNuke');
      if (pendingCount(state, actor, 'nuke') >= 1) return fail('busy');
    }
    if (state.reserves[actor] < spec.cost) return fail('reserve');
    const s = clone(state);
    s.reserves[actor] -= spec.cost;
    const home = type === 'invest' ? to : territoriesOf(s, actor)
      .sort((a, b) => (TERRITORY_BY_ID[b].capital - TERRITORY_BY_ID[a].capital)
        || (TERRITORY_BY_ID[b].income - TERRITORY_BY_ID[a].income))[0];
    s.pending.push({ faction: actor, kind: spec.kind, to: home, readyTick: s.tick + spec.months });
    const level = type === 'tech' ? (s.tech[actor] || 0) + pendingCount(s, actor, 'tech')
      : type === 'invest' ? (s.infra[to] || 0) + pendingCount(s, actor, 'invest', to) : null;
    return { state: s, ok: true, event: { type, actor, to: home, amount: spec.cost,
      months: spec.months, level, pending: true, eventNames: [] } };
  }

  if (type === 'trade') {
    const { partner } = action;
    if (!canTrade(state, actor, partner)) return fail('trade');
    const s = clone(state);
    const gain = tradeGain(s, actor, partner);
    s.reserves[actor] += gain - TRADE_COST;
    s.reserves[partner] = (s.reserves[partner] || 0) + gain;
    s.tradeCd[pairKey(actor, partner)] = s.tick + TRADE_COOLDOWN;
    s.tradeCount[actor] = (s.tradeCount[actor] || 0) + 1;
    s.tradePartners[pairKey(actor, partner)] = s.tick;
    let from = null; let to = null;
    for (const id of territoriesOf(s, actor)) {
      const nb = ADJACENCY[id].find((x) => s.owners[x] === partner);
      if (nb) { from = id; to = nb; break; }
    }
    if (!from) { // 盟友跨海通商：商路走双方首都/核心领地
      const cap = (f) => territoriesOf(s, f).slice().sort((x, y) =>
        (TERRITORY_BY_ID[y].capital - TERRITORY_BY_ID[x].capital)
        || (TERRITORY_BY_ID[y].income - TERRITORY_BY_ID[x].income))[0];
      from = cap(actor); to = cap(partner);
    }
    return { state: s, ok: true, event: { type, actor, partner, from, to, amount: gain, gain, eventNames: [] } };
  }

  if (type === 'truce') {
    const { partner } = action;
    if (!factionInfo(state, partner) || partner === NEUTRAL || partner === actor) return fail('partner');
    if (!territoriesOf(state, partner).length) return fail('partner');
    if (truceActive(state, actor, partner)) return fail('alreadyTruce');
    if (state.reserves[actor] < TRUCE_COST) return fail('reserve');
    const s = clone(state);
    const accepted = truceAccepted(s, actor, partner);
    s.reserves[actor] -= accepted ? TRUCE_COST : Math.ceil(TRUCE_COST / 2);
    const eventNames = [];
    if (accepted) {
      s.truces[pairKey(actor, partner)] = s.tick + TRUCE_MONTHS - 1;
      const a = factionInfo(s, actor); const b = factionInfo(s, partner);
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

  if (type === 'ally') {
    const target = action.target || action.partner;
    if (!factionInfo(state, target) || target === NEUTRAL || target === actor) return fail('target');
    if (!territoriesOf(state, target).length) return fail('target');
    if (areAllies(state, actor, target)) return fail('alreadyAlly');
    if (alliesOf(state, actor).length >= ALLY_MAX || alliesOf(state, target).length >= ALLY_MAX) {
      return fail('allyLimit');
    }
    const cd = state.allianceCd && state.allianceCd[pairKey(actor, target)];
    if (cd != null && state.tick < cd) return fail('allianceCooldown');
    if (state.reserves[actor] < ALLY_COST) return fail('reserve');
    const s = clone(state);
    const score = allianceScore(s, actor, target);
    const accepted = score >= 0.5;
    s.reserves[actor] -= accepted ? ALLY_COST : 1; // 被拒只收 1 点筹备费
    const a = factionInfo(s, actor); const b = factionInfo(s, target);
    const eventNames = [];
    if (accepted) {
      if (!s.alliances[actor]) s.alliances[actor] = [];
      if (!s.alliances[target]) s.alliances[target] = [];
      s.alliances[actor].push(target);
      s.alliances[target].push(actor);
      s.allianceSince[pairKey(actor, target)] = s.tick;
      // 结盟同时解除双方停战/怨恨记录，关系翻篇
      delete s.grudges[pairKey(actor, target)];
      const ev = namedEvent('alliance', `${a.zh}—${b.zh}结成同盟`, `${a.en}–${b.en} Alliance Formed`,
        { a: actor, b: target });
      recordEvents(s, [ev], { a: actor, b: target, actor, partner: target });
      eventNames.push(ev);
    } else {
      s.allianceCd[pairKey(actor, target)] = s.tick + ALLY_REJECT_COOLDOWN;
      s.grudges[pairKey(actor, target)] = Math.max(s.grudges[pairKey(actor, target)] || 0, s.tick + 6);
      const ev = namedEvent('allianceReject', `${b.zh}拒绝与${a.zh}结盟`,
        `${b.en} Declines Alliance with ${a.en}`, { a: actor, b: target });
      recordEvents(s, [ev], { a: actor, b: target, actor, partner: target });
      eventNames.push(ev);
    }
    return { state: s, ok: true, event: { type, actor, target, partner: target,
      amount: ALLY_COST, accepted, score: Math.round(score * 100) / 100, eventNames } };
  }

  if (type === 'breakAlliance') {
    const target = action.target || action.partner;
    if (!areAllies(state, actor, target)) return fail('notAlly');
    const s = clone(state);
    s.alliances[actor] = (s.alliances[actor] || []).filter((x) => x !== target);
    s.alliances[target] = (s.alliances[target] || []).filter((x) => x !== actor);
    delete s.allianceSince[pairKey(actor, target)];
    s.allianceCd[pairKey(actor, target)] = s.tick + ALLY_BREAK_COOLDOWN;
    s.grudges[pairKey(actor, target)] = s.tick + 18; // 短期敌意：对方记恨
    s.hostility[pairKey(actor, target)] = s.year;    // 两年内不可通商
    const a = factionInfo(s, actor); const b = factionInfo(s, target);
    const ev = namedEvent('allianceBreak', `${a.zh}解除与${b.zh}的同盟`,
      `${a.en} Dissolves Alliance with ${b.en}`, { a: actor, b: target });
    recordEvents(s, [ev], { a: actor, b: target, actor, partner: target });
    return { state: s, ok: true, event: { type, actor, target, partner: target,
      amount: 0, accepted: true, eventNames: [ev] } };
  }

  if (type === 'tradeWar') {
    const target = action.target || action.partner;
    if (!factionInfo(state, target) || target === NEUTRAL || target === actor) return fail('target');
    if (!territoriesOf(state, target).length) return fail('target');
    if (areAllies(state, actor, target)) return fail('ally');
    if (!cdReady(state, `${actor}|tradeWar|${target}`)
      || !cdReady(state, `${actor}|tradeWar`)) return fail('cooldown');
    if (state.reserves[actor] < TRADE_WAR_COST) return fail('reserve');
    const s = clone(state);
    const peace = s.era && s.era.kind === 'peace';
    // 和平期关税/封锁效果最佳：目标收入 ×0.82、己方抢市场份额 +5；
    // 战争期效果打折（×0.90、+2）。目标已在封锁己方时属反制，
    // 己方收益减半且双方关系进一步恶化。
    const counter = !!(s.embargoes[actor] && s.embargoes[actor].by === target
      && s.tick <= s.embargoes[actor].untilTick);
    const mult = peace ? 0.82 : 0.90;
    let gain = peace ? 5 : 2;
    if (counter) gain = Math.floor(gain / 2);
    s.reserves[actor] += gain - TRADE_WAR_COST;
    s.embargoes[target] = { by: actor, untilTick: s.tick + TRADE_WAR_MONTHS, mult };
    s.cooldowns[`${actor}|tradeWar|${target}`] = s.tick + TRADE_WAR_COOLDOWN;
    s.cooldowns[`${actor}|tradeWar`] = s.tick + 12;
    s.grudges[pairKey(actor, target)] = Math.max(s.grudges[pairKey(actor, target)] || 0,
      s.tick + (counter ? 18 : 12));
    const a = factionInfo(s, actor); const b = factionInfo(s, target);
    const ev = namedEvent('tradeWar',
      counter ? `${a.zh}反制${b.zh}贸易封锁` : `${a.zh}对${b.zh}发动贸易战`,
      counter ? `${a.en} Retaliates Against ${b.en} Trade Blockade`
        : `${a.en} Launches Trade War on ${b.en}`,
      { a: actor, b: target, counter });
    recordEvents(s, [ev], { a: actor, b: target, actor, partner: target });
    return { state: s, ok: true, event: { type, actor, target, partner: target,
      amount: TRADE_WAR_COST, gain, counter, months: TRADE_WAR_MONTHS, eventNames: [ev] } };
  }

  if (type === 'techWar') {
    const target = action.target || action.partner;
    if (!factionInfo(state, target) || target === NEUTRAL || target === actor) return fail('target');
    if (!territoriesOf(state, target).length) return fail('target');
    if (areAllies(state, actor, target)) return fail('ally');
    if (!cdReady(state, `${actor}|techWar|${target}`)
      || !cdReady(state, `${actor}|techWar`)) return fail('cooldown');
    if (state.reserves[actor] < TECH_WAR_COST) return fail('reserve');
    const s = clone(state);
    const peace = s.era && s.era.kind === 'peace';
    // 成功率：基础 55% + 科技差×8% + 和平期 10%（钳制 25%–85%）。
    // 成功：窃取/封锁——己方在研科技提前 2 月（无在研且未满级则以
    // 2 个月快速立项），目标在研科技延后 3 月（无在研则封锁其
    // 新立项 4 月）。失败：行动暴露，对方记恨并获 +3 补偿。
    const p = Math.min(0.85, Math.max(0.25,
      0.55 + ((s.tech[actor] || 0) - (s.tech[target] || 0)) * 0.08 + (peace ? 0.1 : 0)));
    const success = nextRand(s) < p;
    s.reserves[actor] -= TECH_WAR_COST;
    s.cooldowns[`${actor}|techWar|${target}`] = s.tick + TECH_WAR_COOLDOWN;
    s.cooldowns[`${actor}|techWar`] = s.tick + 12;
    const a = factionInfo(s, actor); const b = factionInfo(s, target);
    let ev;
    if (success) {
      const myPending = s.pending.find((x) => x.faction === actor && x.kind === 'tech');
      if (myPending) myPending.readyTick = Math.max(s.tick + 1, myPending.readyTick - 2);
      else if ((s.tech[actor] || 0) < TECH_MAX) {
        const home = territoriesOf(s, actor)[0];
        s.pending.push({ faction: actor, kind: 'tech', to: home, readyTick: s.tick + 2 });
      }
      const theirPending = s.pending.find((x) => x.faction === target && x.kind === 'tech');
      if (theirPending) theirPending.readyTick += 3;
      else s.techDelay[target] = s.tick + 4;
      s.grudges[pairKey(actor, target)] = Math.max(s.grudges[pairKey(actor, target)] || 0, s.tick + 12);
      ev = namedEvent('techWar', `${a.zh}对${b.zh}发动科技战并得手`,
        `${a.en} Wins Tech War Move Against ${b.en}`, { a: actor, b: target, success: true });
    } else {
      s.reserves[target] = (s.reserves[target] || 0) + 3;
      s.grudges[pairKey(actor, target)] = Math.max(s.grudges[pairKey(actor, target)] || 0, s.tick + 18);
      ev = namedEvent('techWar', `${a.zh}对${b.zh}的科技战行动暴露`,
        `${a.en} Tech War Move Against ${b.en} Exposed`, { a: actor, b: target, success: false });
    }
    recordEvents(s, [ev], { a: actor, b: target, actor, partner: target });
    return { state: s, ok: true, event: { type, actor, target, partner: target,
      amount: TECH_WAR_COST, success, chance: Math.round(p * 100) / 100, eventNames: [ev] } };
  }

  return fail('type');
}

/**
 * 统一动作入口（计数包装）：成功动作记入 state.stats[actor]；真人玩家
 * 亲自操控期间（actor 为当前玩家势力且未旁观）的动作另记 humanStats，
 * 换势力后继续累积、旁观期 AI 动作不算玩家的——结算评析据此点评打法。
 * 被攻占一方记 lostTerritories，灭亡事件记 defeatsInflicted。
 */
export function applyAction(state, action) {
  const r = applyActionInner(state, action);
  if (!r.ok || !r.event) return r;
  const s = r.state; // inner 成功时已 clone，改计数不污染入参
  const ev = r.event;
  const actor = ev.actor;
  if (!s.stats) s.stats = {};
  if (!s.stats[actor]) s.stats[actor] = emptyWorldStats();
  if (!s.humanStats) s.humanStats = emptyWorldStats();
  const humanTurn = actor === state.player && !state.spectating && !state.botControlled;
  const bump = (bucket) => {
    if (bucket[ev.type] != null) bucket[ev.type] += 1;
    if (ev.type === 'attack' || ev.type === 'landing') {
      if (ev.captured) bucket.captured += 1; else bucket.repelled += 1;
    }
    if (ev.type === 'truce') {
      // type 计数已记一次：达成记 truce，被拒改记 truceRefused
      if (ev.accepted) { /* truce 已 +1 */ }
      else { bucket.truce -= 1; bucket.truceRefused += 1; }
    }
    if (ev.type === 'ally' && !ev.accepted) {
      bucket.ally -= 1; bucket.allyRefused += 1;
    }
    if (ev.type === 'reinforce') bucket.reinforceTroops += ev.amount || 0;
    if ((ev.eventNames || []).some((ne) => ne.kind === 'defeat' && ne.by === actor)) {
      bucket.defeatsInflicted += 1;
    }
  };
  bump(s.stats[actor]);
  if (humanTurn) bump(s.humanStats);
  if (ev.captured && ev.against && ev.against !== NEUTRAL) {
    if (!s.stats[ev.against]) s.stats[ev.against] = emptyWorldStats();
    s.stats[ev.against].lostTerritories += 1;
    if (ev.against === state.player && !state.spectating) s.humanStats.lostTerritories += 1;
  }
  return r;
}

export function reinforce(state, terrId, n) {
  const r = applyAction(state, { type: 'reinforce', actor: state.player, to: terrId, amount: n });
  return { state: r.state, ok: r.ok, amount: r.ok ? r.event.amount : 0,
    added: r.ok ? r.event.added : 0, event: r.event };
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

/**
 * 玩家和平贡献分（和平胜利门槛）：亲自操控期间的贸易/结盟/停战/科技/
 * 基建/贸易战/科技战加权。挂机为 0，bot/旁观期动作不计（humanStats 口径）。
 */
export function peaceContribution(state) {
  const h = { ...emptyWorldStats(), ...(state.humanStats || {}) };
  return h.trade * 2 + h.ally * 8 + h.truce * 3 + h.tech * 3
    + h.invest * 2 + h.tradeWar * 2 + h.techWar * 2;
}
/** 当前排名（领地、兵力降序）与玩家名次，供和平胜利/UI 共用。 */
export function worldRanking(state) {
  return allFactions(state)
    .map((f) => ({ id: f.id, n: territoriesOf(state, f.id).length, troops: totalTroops(state, f.id) }))
    .sort((a, b) => b.n - a.n || b.troops - a.troops);
}
/**
 * 世界和平胜利判定（纯函数）：和平期持续满 PEACE_WIN_MONTHS 个月、
 * 期间无主要势力间战争（era.majorWars=0）、无势力灭亡（era.defeats=0），
 * 且玩家未旁观、存活、排名前 PEACE_WIN_RANK、贡献分达标。
 * 返回进度明细供 UI 展示（met 为是否达成）。
 */
export function peaceVictoryProgress(state) {
  const era = state.era || { kind: 'war', sinceTick: 0, majorWars: 0, defeats: 0 };
  const ranked = worldRanking(state);
  const rank = ranked.findIndex((r) => r.id === state.player) + 1;
  const months = era.kind === 'peace' ? Math.max(0, state.tick - era.sinceTick) : 0;
  const contribution = peaceContribution(state);
  const alive = territoriesOf(state, state.player).length > 0;
  const met = era.kind === 'peace' && months >= PEACE_WIN_MONTHS
    && !(era.majorWars > 0) && !(era.defeats > 0)
    && alive && !state.spectating
    && rank >= 1 && rank <= PEACE_WIN_RANK
    && contribution >= PEACE_WIN_CONTRIBUTION;
  return { met, months, needMonths: PEACE_WIN_MONTHS,
    majorWars: era.majorWars || 0, defeats: era.defeats || 0,
    rank, needRank: PEACE_WIN_RANK, contribution,
    needContribution: PEACE_WIN_CONTRIBUTION, alive };
}

export function worldStatus(state) {
  const need = Math.ceil(TERRITORIES.length * WORLD_WIN_SHARE);
  for (const f of allFactions(state)) {
    if (territoriesOf(state, f.id).length >= need) {
      return { phase: 'finished', winner: f.id, reason: 'domination',
        result: { kind: 'domination', winner: f.id, tick: state.tick } };
    }
  }
  const peace = peaceVictoryProgress(state);
  if (peace.met) {
    return { phase: 'finished', winner: state.player, reason: 'peace',
      result: { kind: 'peace', winner: state.player, tick: state.tick,
        months: peace.months, rank: peace.rank, contribution: peace.contribution } };
  }
  if (state.tick >= WORLD_TOTAL_MONTHS || state.year > WORLD_END_YEAR) {
    const ranked = worldRanking(state);
    return { phase: 'finished', winner: ranked[0].id, reason: 'yearLimit', ranked,
      result: { kind: 'yearLimit', winner: ranked[0].id, tick: state.tick } };
  }
  // 玩家战败不再直接终局：UI 弹旁观/换势力选择，时间可继续。
  // 玩家投降则操控结束、只可观战（playerSurrendered 标记）。
  return { phase: 'playing', winner: null, reason: '',
    playerDefeated: territoriesOf(state, state.player).length === 0,
    playerSurrendered: !!state.surrendered,
    surrendered: state.surrendered || null };
}
export function settle(state) {
  const st = worldStatus(state);
  if (st.phase === 'finished' && state.phase !== 'finished') {
    const s = clone(state);
    s.phase = 'finished'; s.winner = st.winner; s.reason = st.reason;
    s.result = st.result || { kind: st.reason, winner: st.winner, tick: s.tick };
    const last = s.landHistory[s.landHistory.length - 1];
    if (!last || last.tick !== s.tick) s.landHistory.push(landSample(s));
    return s;
  }
  return state;
}
/** 玩家战败后换一个存活势力继续操控（投降后操控结束，不可换势力）。 */
export function switchPlayer(state, factionId) {
  if (state.surrendered) return { state, ok: false, reason: 'surrendered' };
  if (!factionInfo(state, factionId) || factionId === NEUTRAL) return { state, ok: false };
  if (!territoriesOf(state, factionId).length) return { state, ok: false };
  const s = clone(state);
  s.player = factionId;
  s.spectating = false;
  s.playerDefeated = false;
  s.spectateSinceTick = null;
  s.playerPath.push({ faction: factionId, tick: s.tick });
  return { state: s, ok: true };
}
/** 玩家战败后继续旁观：时间继续，AI 操控全部存活势力。 */
export function startSpectating(state) {
  const s = clone(state);
  s.spectating = true;
  if (s.spectateSinceTick == null) s.spectateSinceTick = s.tick;
  return s;
}

/** 触发经济大萧条（预警阶段）：资本主义国家爆发，贸易伙伴连锁波及。 */
export function triggerDepression(state, originId) {
  if (state.depression) return { state, ok: false, event: null };
  const s = clone(state);
  const capitalists = CAPITALIST_FACTIONS.filter((id) => territoriesOf(s, id).length > 0);
  if (!capitalists.length) return { state, ok: false, event: null };
  const origin = capitalists.includes(originId)
    ? originId : capitalists[Math.floor(nextRand(s) * capitalists.length)];
  const contagion = allFactions(s).map((f) => f.id).filter((id) => {
    if (capitalists.includes(id) || !territoriesOf(s, id).length) return false;
    return capitalists.some((c) => {
      const t = s.tradePartners[pairKey(id, c)];
      return t != null && s.tick - t <= 24;
    });
  });
  s.depression = { phase: 'warning', origin, affected: capitalists, contagion,
    phaseUntilTick: s.tick + DEPRESSION_WARN_MONTHS, startTick: s.tick };
  s.lastDepressionTick = s.tick;
  const o = factionInfo(s, origin);
  const cap = TERRITORIES.find((t) => t.capitalOf === origin);
  const ev = namedEvent('depressionWarn',
    `${cap ? cap.zh : o.zh}股市崩盘事件：经济大萧条预警`,
    `${cap ? cap.en : o.en} Market Crash Incident: Great Depression Warning`,
    { incident: true, actor: origin, to: cap ? cap.id : null });
  recordEvents(s, [ev], { actor: origin, to: cap ? cap.id : null });
  return { state: s, ok: true, event: { type: 'depression', phase: 'warning', actor: origin,
    to: cap ? cap.id : null, affected: capitalists.slice(), contagion: contagion.slice(),
    eventNames: [ev] } };
}
function depressionStep(s, reports) {
  const dep = s.depression;
  if (!dep || s.tick < dep.phaseUntilTick) return;
  const o = factionInfo(s, dep.origin);
  if (dep.phase === 'warning') {
    dep.phase = 'crash';
    dep.phaseUntilTick = s.tick + DEPRESSION_CRASH_MONTHS;
    const ev = namedEvent('depression',
      `经济大萧条爆发（导火索：${o.zh}金融崩盘事件）`,
      `Great Depression Erupts (spark: ${o.en} Financial Crash Incident)`,
      { incident: true, actor: dep.origin });
    recordEvents(s, [ev], { actor: dep.origin });
    reports.push({ kind: 'depression', type: 'depression', phase: 'crash', actor: dep.origin,
      affected: dep.affected.slice(), contagion: dep.contagion.slice(), eventNames: [ev] });
  } else if (dep.phase === 'crash') {
    dep.phase = 'recovery';
    dep.phaseUntilTick = s.tick + DEPRESSION_RECOVER_MONTHS;
    const ev = namedEvent('depressionRecover', '经济大萧条进入恢复期', 'Great Depression Enters Recovery',
      { actor: dep.origin });
    recordEvents(s, [ev], { actor: dep.origin });
    reports.push({ kind: 'depression', type: 'depression', phase: 'recovery', actor: dep.origin,
      affected: dep.affected.slice(), contagion: dep.contagion.slice(), eventNames: [ev] });
  } else {
    const ev = namedEvent('depressionEnd', '经济大萧条结束', 'Great Depression Ends', { actor: dep.origin });
    recordEvents(s, [ev], { actor: dep.origin });
    reports.push({ kind: 'depression', type: 'depression', phase: 'end', actor: dep.origin,
      affected: dep.affected.slice(), contagion: dep.contagion.slice(), eventNames: [ev] });
    s.depression = null;
  }
}

const REBEL_NAME_PATTERNS = [
  { zh: (t) => `${t.zh}解放阵线`, en: (t) => `${t.en} Liberation Front`, formalZh: (t) => `${t.zh}人民共和国`, formalEn: (t) => `People's Republic of ${t.en}` },
  { zh: (t) => `自由${t.zh}`, en: (t) => `Free ${t.en}`, formalZh: (t) => `自由${t.zh}共和国`, formalEn: (t) => `Free Republic of ${t.en}` },
  { zh: (t) => `${t.zh}人民军`, en: (t) => `${t.en} People's Army`, formalZh: (t) => `${t.zh}人民共和国`, formalEn: (t) => `People's Republic of ${t.en}` },
];
/** 人民起义：在指定领地（或自动挑风险最高处）爆发，叛军独立成军。 */
export function triggerUprising(state, terrId) {
  const s = clone(state);
  const r = uprisingInternal(s, terrId, true);
  if (!r) return { state, ok: false, event: null };
  return { state: s, ok: true, event: r };
}
function uprisingInternal(s, terrId, forced) {
  let target = terrId;
  if (!target || s.owners[target] === NEUTRAL || !s.owners[target]) {
    const candidates = TERRITORIES.filter((t) => s.owners[t.id] !== NEUTRAL && !t.capital
      && territoriesOf(s, s.owners[t.id]).length >= 4);
    if (!candidates.length) return null;
    candidates.sort((a, b) => unrestScore(s, b.id) - unrestScore(s, a.id));
    target = candidates[0].id;
  }
  const origin = s.owners[target];
  if (origin === NEUTRAL) return null;
  s.rebelSeq += 1;
  const id = `rebel${s.rebelSeq}`;
  const terr = TERRITORY_BY_ID[target];
  const pattern = REBEL_NAME_PATTERNS[(s.rebelSeq - 1) % REBEL_NAME_PATTERNS.length];
  const color = REBEL_COLORS[(s.rebelSeq - 1) % REBEL_COLORS.length];
  const personality = { ...DEFAULT_PERSONALITY,
    aggression: 0.45 + nextRand(s) * 0.35, diplomacy: 0.35 + nextRand(s) * 0.4,
    economy: 0.4 + nextRand(s) * 0.4, nuke: 0.05 + nextRand(s) * 0.2 };
  s.extraFactions[id] = {
    id, zh: `${terr.zh}起义军`, en: `${terr.en} Uprising Army`, color,
    trait: null, traitZh: '起义新势力', traitEn: 'Risen power',
    rebel: true, formal: false, origin, bornTick: s.tick,
    formalZh: pattern.formalZh(terr), formalEn: pattern.formalEn(terr),
    provisionalZh: pattern.zh(terr), provisionalEn: pattern.en(terr),
    personality,
  };
  s.reserves[id] = 6; s.tech[id] = Math.max(0, (s.tech[origin] || 0) - 1);
  s.air[id] = 0; s.navy[id] = 0; s.nukes[id] = 0; s.tradeCount[id] = 0;
  s.nextThink[id] = s.tick + 2;
  // 叛军夺取 1 至数块相连的原势力领地（驻军越薄越容易蔓延）
  const seized = [target];
  const spread = ADJACENCY[target].filter((nb) => s.owners[nb] === origin && !TERRITORY_BY_ID[nb].capital)
    .sort((a, b) => s.troops[a] - s.troops[b]);
  for (const nb of spread) {
    if (seized.length >= 3) break;
    if (forced || s.troops[nb] <= 6 || nextRand(s) < 0.4) seized.push(nb);
  }
  s.owners = { ...s.owners };
  for (const id2 of seized) {
    s.owners[id2] = id;
    s.troops[id2] = Math.max(3, Math.round(s.troops[id2] * 0.8) + 3);
    s.occupiedSince[id2] = s.tick;
  }
  s.lastUprisingTick = s.tick;
  s.hostility[pairKey(id, origin)] = s.year;
  s.wars[pairKey(id, origin)] = s.tick;
  noteHostility(s, id, origin, target);
  s.grudges[pairKey(id, origin)] = s.tick + 18;
  const oInfo = factionInfo(s, origin);
  const ev = namedEvent('uprising',
    `${terr.zh}人民起义事件（${oInfo.zh}占领区）`,
    `${terr.en} People's Uprising Incident (in ${oInfo.en} territory)`,
    { incident: true, actor: id, against: origin, to: target });
  recordEvents(s, [ev], { actor: id, against: origin, to: target });
  const eventNames = [ev];
  const defeatEv = checkDefeat(s, origin, id);
  if (defeatEv) eventNames.push(defeatEv);
  const wwEv = maybeDeclareWorldWar(s, ev);
  if (wwEv) eventNames.push(wwEv);
  return { type: 'uprising', actor: id, against: origin, from: target, to: target,
    seized: seized.slice(), eventNames };
}
/**
 * 领地不安分（起义风险，导出供测试/UI）：新占领、驻军薄、萧条、辐射
 * 之外，战争因子显著加分——交战国每条活跃战线 +0.9（封顶 2.7）、
 * 前线领地（与交战敌国接壤）+1.2、新占领区在战争期再 +1.0、
 * 被占领方（首都易主/领地大失）+0.8；和平期整体 ×0.55 克制。
 */
export function unrestScore(s, terrId) {
  const owner = s.owners[terrId];
  let score = 0;
  const since = s.occupiedSince[terrId];
  const newlyOccupied = since != null && since > -900 && s.tick - since < 24;
  if (newlyOccupied) score += 2.2 * (1 - (s.tick - since) / 24);
  if (s.troops[terrId] <= 4) score += 1.4;
  else if (s.troops[terrId] <= 7) score += 0.6;
  if (s.depression && s.depression.phase === 'crash'
    && (s.depression.affected.includes(owner) || s.depression.contagion.includes(owner))) score += 1.6;
  const warEnemies = Object.entries(s.wars || {})
    .filter(([k, t]) => s.tick - t <= 6 && k.split('|').includes(owner))
    .map(([k]) => k.split('|').find((x) => x !== owner));
  if (warEnemies.length) {
    score += Math.min(2.7, warEnemies.length * 0.9); // 战争疲惫：战线越多越动荡
    if (ADJACENCY[terrId].some((nb) => warEnemies.includes(s.owners[nb]))) score += 1.2; // 前线
    if (newlyOccupied && s.tick - since < 12) score += 1.0; // 战争期新占领区
  }
  const capitalTerr = TERRITORIES.find((t) => t.capitalOf === owner);
  if (capitalTerr && s.owners[capitalTerr.id] !== owner) score += 0.8; // 被占领方亡国之痛
  if (radiationActive(s, terrId)) score += NUKE_EFFECTS.radiationUnrest;
  else if (falloutActive(s, terrId)) score += NUKE_EFFECTS.falloutUnrest;
  if (nukeShockActive(s, owner)) score += NUKE_EFFECTS.shockUnrest; // 被核国家全境动荡
  if (TERRITORY_BY_ID[terrId].capital) score -= 2;
  if (s.era && s.era.kind === 'peace') score *= 0.55; // 和平期克制
  return score;
}
function maybeUprising(s, reports) {
  // 全局间隔：战争期（尤其世界大战）缩短到 30 月，和平/常态 42 月
  const warIntensity = Object.entries(s.wars || {})
    .filter(([, t]) => s.tick - t <= 6).length;
  const gap = (s.worldWar || warIntensity >= 5) ? 30 : 42;
  if (s.tick < 24 || s.tick - s.lastUprisingTick < gap) return s;
  if (Object.values(s.extraFactions).filter((f) => territoriesOf(s, f.id).length > 0).length >= 5) return s;
  const threshold = warIntensity >= 3 ? 2.7 : 3.2; // 战争期起义门槛降低
  const risky = TERRITORIES.filter((t) => s.owners[t.id] !== NEUTRAL && !t.capital
    && territoriesOf(s, s.owners[t.id]).length >= 4)
    .map((t) => ({ id: t.id, score: unrestScore(s, t.id) }))
    .filter((x) => x.score >= threshold)
    .sort((a, b) => b.score - a.score);
  if (!risky.length) return s;
  const p = Math.min(0.10, 0.006 * risky[0].score + (warIntensity >= 3 ? 0.012 : 0));
  if (nextRand(s) >= p) return s;
  const ev = uprisingInternal(s, risky[0].id, false);
  if (ev) reports.push({ kind: 'uprising', ...ev, by: ev.actor });
  return s;
}
function formalizeRebels(s, reports) {
  for (const f of Object.values(s.extraFactions)) {
    if (f.formal) continue;
    const lands = territoriesOf(s, f.id).length;
    if (!lands) continue;
    const originLands = f.origin ? territoriesOf(s, f.origin).length : 0;
    if (s.tick - f.bornTick >= 12 || lands >= 3 || originLands === 0) {
      f.formal = true;
      f.zh = f.formalZh; f.en = f.formalEn;
      const ev = namedEvent('formalize', `${f.zh}成立`, `${f.en} Proclaimed`, { actor: f.id });
      recordEvents(s, [ev], { actor: f.id });
      reports.push({ kind: 'formalize', type: 'formalize', actor: f.id, by: f.id,
        to: territoriesOf(s, f.id)[0], eventNames: [ev] });
    }
  }
}
/** 调试/演示：强制按真实规则宣布世界大战（让八大势力互战后走判定）。 */
export function forceWorldWar(state) {
  const s = clone(state);
  const alive = aliveFactions(s).sort((a, b) =>
    territoriesOf(s, b.id).length - territoriesOf(s, a.id).length).slice(0, WORLD_WAR_MIN_ORIGINAL);
  if (alive.length < WORLD_WAR_MIN_ORIGINAL) return { state, ok: false, event: null };
  let incidentEv = null;
  for (let i = 0; i + 1 < alive.length; i++) {
    const a = alive[i].id; const b = alive[i + 1].id;
    s.wars[pairKey(a, b)] = s.tick;
    s.hostility[pairKey(a, b)] = s.year;
  }
  const borderTerr = territoriesOf(s, alive[0].id)[0];
  incidentEv = makeIncident(s, alive[0].id, alive[1].id, borderTerr);
  s.lastWorldWarEndTick = -999;
  const wwEv = maybeDeclareWorldWar(s, incidentEv);
  if (!wwEv) return { state, ok: false, event: null };
  return { state: s, ok: true, event: { type: 'worldwar', actor: alive[0].id, to: borderTerr,
    eventNames: [incidentEv, wwEv] } };
}

function aiThink(s, faction, reports) {
  if (!territoriesOf(s, faction).length) return s;
  const pers = personalityOf(s, faction);
  const push = (event) => {
    reports.push({ kind: event.type, ...event, by: faction, year: s.year, month: s.month + 1 });
  };
  const doAction = (action) => {
    const r = applyAction(s, { ...action, actor: faction });
    if (r.ok) { s = r.state; push(r.event); }
    return r;
  };
  const lands = () => territoriesOf(s, faction);
  // 1) 贸易：性格越爱贸易越主动；优先非玩家（避免资敌），欧盟/巴西/中国也愿与玩家通商
  const partners = allFactions(s).map((f) => f.id)
    .filter((id) => id !== faction && canTrade(s, faction, id))
    .sort((a, b) => (a === s.player && !s.spectating ? 1 : 0) - (b === s.player && !s.spectating ? 1 : 0)
      || territoriesOf(s, a).length - territoriesOf(s, b).length);
  if (partners.length && nextRand(s) < 0.25 + pers.trade * 0.65) {
    doAction({ type: 'trade', partner: partners[0] });
  }
  // 2) 停战：被明显更强的邻居压境时求和（外交性格更主动；不对玩家主动提）
  const strongNeighbour = allFactions(s).map((f) => f.id).filter((id) =>
    id !== faction && !(id === s.player && !s.spectating) && territoriesOf(s, id).length
    && factionsBorder(s, faction, id) && !truceActive(s, faction, id)
    && totalTroops(s, id) > totalTroops(s, faction) * 1.6
    && !recentlyHostile(s, faction, id));
  if (strongNeighbour.length && s.reserves[faction] >= TRUCE_COST
    && nextRand(s) < 0.2 + pers.diplomacy * 0.55) {
    doAction({ type: 'truce', partner: strongNeighbour[0] });
  }
  // 2b) 结盟：外交性格主动找盟友（AI 之间；不向真人玩家提议，结盟与否
  //     由玩家自己决定）。选接受评分最高者，评分太低不提议免吃闭门羹。
  const peaceEra = s.era && s.era.kind === 'peace';
  if (alliesOf(s, faction).length < 2 && s.reserves[faction] >= ALLY_COST + 4
    && nextRand(s) < 0.03 + pers.diplomacy * 0.15) {
    const candidates = allFactions(s).map((f) => f.id).filter((id) =>
      id !== faction && territoriesOf(s, id).length
      && !(id === s.player && !s.spectating && !s.botControlled)
      && !areAllies(s, faction, id)
      && alliesOf(s, id).length < ALLY_MAX
      && !(s.allianceCd && s.allianceCd[pairKey(faction, id)] > s.tick))
      .map((id) => ({ id, score: allianceScore(s, faction, id) }))
      .filter((x) => x.score >= 0.52)
      .sort((x, y) => y.score - x.score);
    if (candidates.length) doAction({ type: 'ally', target: candidates[0].id });
  }
  // 2c) 解除同盟：盟友过强令人忌惮、或与己方记恨对象结盟时小概率退出
  for (const ally of alliesOf(s, faction)) {
    const threatening = territoriesOf(s, ally).length > territoriesOf(s, faction).length * 2.2
      && pers.aggression > 0.5;
    const betrayed = Object.entries(s.grudges || {}).some(([k, t]) =>
      s.tick <= t && k.split('|').includes(faction)
      && areAllies(s, ally, k.split('|').find((x) => x !== faction)));
    if ((threatening || betrayed) && nextRand(s) < 0.015 + pers.aggression * 0.03) {
      doAction({ type: 'breakAlliance', target: ally });
      break;
    }
  }
  // 2d) 贸易战/科技战：和平期主动竞争（打领先者/科技领先者），
  //     战争期偶尔为之。不打盟友；被封锁时优先反制封锁者。
  const rivals = allFactions(s).map((f) => f.id).filter((id) =>
    id !== faction && territoriesOf(s, id).length && !areAllies(s, faction, id));
  const embargoedBy = s.embargoes && s.embargoes[faction]
    && s.tick <= s.embargoes[faction].untilTick ? s.embargoes[faction].by : null;
  if (s.reserves[faction] >= TRADE_WAR_COST + 8
    && nextRand(s) < (peaceEra ? 0.05 + pers.economy * 0.13 : 0.01 + pers.economy * 0.04)) {
    const target = (embargoedBy && rivals.includes(embargoedBy)) ? embargoedBy
      : rivals.filter((id) => cdReady(s, `${faction}|tradeWar|${id}`))
        .sort((x, y) => incomeFor(s, y) - incomeFor(s, x))[0];
    if (target && cdReady(s, `${faction}|tradeWar|${target}`)) {
      doAction({ type: 'tradeWar', target });
    }
  }
  if (s.reserves[faction] >= TECH_WAR_COST + 8
    && nextRand(s) < (peaceEra ? 0.04 + Math.max(pers.economy, pers.military) * 0.12
      : 0.01 + pers.military * 0.03)) {
    const target = rivals.filter((id) => cdReady(s, `${faction}|techWar|${id}`))
      .sort((x, y) => ((s.tech[y] || 0) - (s.tech[x] || 0))
        || (territoriesOf(s, y).length - territoriesOf(s, x).length))[0];
    if (target && ((s.tech[target] || 0) >= (s.tech[faction] || 0) || peaceEra)) {
      doAction({ type: 'techWar', target });
    }
  }
  // 3) 经济/军备投资：按性格在基建、科技、空军、海军、核研间分配
  const reserve = () => s.reserves[faction];
  if (reserve() >= TECH_COST + 8 && (s.tech[faction] || 0) < 4
    && nextRand(s) < 0.2 + Math.max(pers.economy, pers.military) * 0.45) {
    doAction({ type: 'tech' });
  }
  const capital = lands().slice().sort((a, b) =>
    (TERRITORY_BY_ID[b].capital - TERRITORY_BY_ID[a].capital)
    || (TERRITORY_BY_ID[b].income - TERRITORY_BY_ID[a].income))[0];
  if (reserve() >= INVEST_COST + 8 && capital && (s.infra[capital] || 0) < INVEST_MAX
    && nextRand(s) < 0.15 + pers.economy * 0.5) {
    doAction({ type: 'invest', to: capital });
  }
  if (reserve() >= AIR_COST + 10 && (s.air[faction] || 0) < 4
    && nextRand(s) < pers.military * 0.4) {
    doAction({ type: 'buildAir' });
  }
  if (reserve() >= NAVY_COST + 10 && (s.navy[faction] || 0) < 3
    && lands().some((id) => isCoastal(id)) && nextRand(s) < pers.military * 0.32) {
    doAction({ type: 'buildNavy' });
  }
  const desperate = lands().length <= 3;
  if (reserve() >= NUKE_COST + 6 && (s.tech[faction] || 0) >= NUKE_TECH_REQ
    && (s.nukes[faction] || 0) < 2 && nextRand(s) < pers.nuke * (desperate ? 0.85 : 0.5)) {
    doAction({ type: 'researchNuke' });
  }
  // 4) 增兵：预备队投边境（弱边境优先；防御性格留更多在边境与首都）
  const keep = Math.round((1 - pers.military) * 6 + pers.economy * 4);
  const reinforced = [];
  let guard = 0;
  while (Math.floor(reserve()) > keep && guard++ < 60) {
    const border = lands()
      .filter((id) => ADJACENCY[id].some((nb) => s.owners[nb] !== faction))
      .sort((a, b) => s.troops[a] - s.troops[b]);
    const target = border.length ? border[0] : lands()[0];
    const put = Math.min(Math.floor(reserve()) - keep, 4);
    if (put < 1) break;
    const r = applyAction(s, { type: 'reinforce', actor: faction, to: target, amount: put });
    if (!r.ok) break;
    s = r.state;
    reinforced.push({ to: target, amount: put });
  }
  if (reinforced.length) {
    push({ type: 'reinforce', actor: faction, to: reinforced[0].to,
      amount: reinforced.reduce((sum, x) => sum + x.amount, 0),
      targets: reinforced, eventNames: [] });
  }
  // 5) 核打击：克制——绝境或世界大战中高意愿性格才小概率使用；
  //    fallout 会波及自家邻地（驻军>=8）时放弃，避免伤敌一千自损八百。
  if ((s.nukes[faction] || 0) > 0 && cdReady(s, `${faction}|nuke`)) {
    const enemies = allFactions(s).map((f) => f.id).filter((id) => id !== faction
      && territoriesOf(s, id).length
      && (s.wars[pairKey(faction, id)] != null && s.tick - s.wars[pairKey(faction, id)] <= 12));
    const wantNuke = !peaceEra && (desperate || (s.worldWar && pers.nuke >= 0.45));
    if (enemies.length && wantNuke && nextRand(s) < 0.03 + pers.nuke * 0.06) {
      const targetFaction = enemies.sort((a, b) => totalTroops(s, b) - totalTroops(s, a))[0];
      const target = territoriesOf(s, targetFaction).slice()
        .sort((a, b) => s.troops[b] - s.troops[a])[0];
      const selfFallout = ADJACENCY[target].some((nb) =>
        s.owners[nb] === faction && s.troops[nb] >= 8);
      if (!selfFallout) doAction({ type: 'nukeLaunch', to: target });
    }
  }
  // 6) 空袭/封锁：交战中优先削弱敌边境与港口
  const warEnemies = allFactions(s).map((f) => f.id).filter((id) => id !== faction
    && territoriesOf(s, id).length && s.wars[pairKey(faction, id)] != null
    && s.tick - s.wars[pairKey(faction, id)] <= 12 && !truceActive(s, faction, id)
    && !areAllies(s, faction, id) && !(peaceEra && FACTION_BY_ID[id]));
  if ((s.air[faction] || 0) > 0 && warEnemies.length && nextRand(s) < 0.3 + pers.military * 0.4) {
    const targets = warEnemies.flatMap((id) => territoriesOf(s, id))
      .filter((id) => lands().some((own) => terrDistance(own, id, AIR_RANGE) <= AIR_RANGE))
      .sort((a, b) => s.troops[b] - s.troops[a]);
    if (targets.length) doAction({ type: 'airstrike', to: targets[0] });
  }
  if ((s.navy[faction] || 0) > 0 && warEnemies.length && nextRand(s) < 0.25 + pers.military * 0.35) {
    const targets = warEnemies.flatMap((id) => territoriesOf(s, id))
      .filter((id) => isCoastal(id) && (TERRITORY_BY_ID[id].hub || TERRITORY_BY_ID[id].capital))
      .sort((a, b) => TERRITORY_BY_ID[b].income - TERRITORY_BY_ID[a].income);
    if (targets.length) doAction({ type: 'blockade', to: targets[0] });
  }
  // 7) 地面进攻：门槛由难度与性格共同决定；中国少打他国、被侵犯强反击，
  //    日本低门槛扩张，美国爱打最强者/核打击者，欧盟巴西偏好中立。
  const baseRatio = [0, 2.1, 1.85, 1.65, 1.45, 1.28][s.level];
  let best = null;
  for (const from of lands()) {
    if (s.troops[from] < 4 || !cdReady(s, `${faction}|attack|${from}`)) continue;
    for (const to of ADJACENCY[from]) {
      const owner = s.owners[to];
      if (owner === faction) continue;
      if (owner !== NEUTRAL && areAllies(s, faction, owner)) continue;
      if (owner !== NEUTRAL && truceActive(s, faction, owner)) continue;
      // 和平期克制：主要势力间基本不开战（仅反击记恨/已交战者且门槛大涨），
      // 中立与起义势力仍可吸收/镇压（小冲突）。
      const peaceRestraint = peaceEra && owner !== NEUTRAL && FACTION_BY_ID[owner]
        && FACTION_BY_ID[faction];
      // 仅对近 6 月真正交战者反击（贸易战/科技战/摩擦的记恨不构成开战理由）
      const retaliating = owner !== NEUTRAL
        && s.wars[pairKey(faction, owner)] != null
        && s.tick - s.wars[pairKey(faction, owner)] <= 6;
      if (peaceRestraint && !retaliating) continue;
      const ratio = (s.troops[from] - 1) / Math.max(1, s.troops[to]);
      let needed = baseRatio * (1.25 - pers.aggression * 0.55);
      const grudge = owner !== NEUTRAL && s.grudges[pairKey(faction, owner)] != null
        && s.tick <= s.grudges[pairKey(faction, owner)];
      const atWar = owner !== NEUTRAL && s.wars[pairKey(faction, owner)] != null
        && s.tick - s.wars[pairKey(faction, owner)] <= 12;
      const rebelOfMine = owner !== NEUTRAL && s.extraFactions[owner]
        && s.extraFactions[owner].origin === faction;
      if (owner === NEUTRAL) needed *= 1.05 - pers.neutralFocus * 0.25;
      else if (!atWar && !grudge) needed *= faction === 'china' ? 1.9 : 1.18; // 主动开战更谨慎
      if (peaceRestraint) needed *= 1.8; // 和平期即便反击也克制
      if (grudge || rebelOfMine) needed /= Math.max(0.7, pers.retaliation * 0.75);
      let score = ratio - needed
        + (owner === NEUTRAL ? pers.neutralFocus * 0.35 : 0)
        + (owner === s.player && !s.spectating ? (s.level >= 4 ? 0.25 : 0.02) : 0)
        + (TERRITORY_BY_ID[to].capital ? 0.18 : 0)
        + (TERRITORY_BY_ID[to].hub ? 0.1 : 0)
        + (grudge ? 0.4 * pers.retaliation : 0)
        + (rebelOfMine ? 0.55 : 0)
        + (faction === 'au' && AFRICA_TERRS.has(to) ? 0.3 : 0)
        + (owner !== NEUTRAL && s.sanctions[owner] != null && s.tick <= s.sanctions[owner]
          ? pers.intervention * 0.5 : 0)
        + nextRand(s) * (s.level <= 2 ? 0.45 : 0.12);
      if (ratio >= needed && (!best || score > best.score)) best = { from, to, score };
    }
  }
  // 登陆候选：有海军时考虑非相邻沿海目标
  let landing = null;
  if ((s.navy[faction] || 0) > 0 && cdReady(s, `${faction}|navy`) && pers.military > 0.5) {
    for (const from of lands().filter((id) => isCoastal(id) && s.troops[id] >= 8)) {
      for (const t of TERRITORIES) {
        const owner = s.owners[t.id];
        if (owner === faction || !isCoastal(t.id)) continue;
        if (owner !== NEUTRAL && areAllies(s, faction, owner)) continue;
        if (peaceEra && owner !== NEUTRAL && FACTION_BY_ID[owner]) continue;
        if (owner !== NEUTRAL && truceActive(s, faction, owner)) continue;
        const d = terrDistance(from, t.id, LANDING_RANGE);
        if (d < 2 || d > LANDING_RANGE) continue;
        const ratio = (s.troops[from] - 1) / Math.max(1, s.troops[t.id]);
        if (ratio >= baseRatio * 1.1 && (!landing || ratio > landing.ratio)) {
          landing = { from, to: t.id, ratio };
        }
      }
    }
  }
  if (landing && (!best || nextRand(s) < 0.35)) {
    const commit = Math.max(1, Math.floor((s.troops[landing.from] - 1) * 0.7));
    doAction({ type: 'landing', from: landing.from, to: landing.to, amount: commit });
  } else if (best) {
    const commit = Math.max(1, Math.floor((s.troops[best.from] - 1) * (s.level >= 4 ? 0.85 : 0.68)));
    doAction({ type: 'attack', from: best.from, to: best.to, amount: commit });
  }
  return s;
}

/**
 * 推进 1 个游戏月：收入到账、建造完成、大萧条阶段、随机事件/导火索、
 * 起义判定、AI 错峰思考、世界大战起止、战败登记、胜负判定。
 * opts.botPlayer=true 时玩家势力也由 AI 操控（平衡模拟用）。
 * 返回 { state, reports }。
 */
export function tickWorld(state, opts = {}) {
  if (state.phase !== 'playing') return { state, reports: [] };
  let s = clone(state);
  s.botControlled = !!opts.botPlayer; // bot 模拟动作不记真人贡献（和平胜利防挂机/误判）
  const reports = [];
  s.tick += 1;
  s.year = WORLD_START_YEAR + Math.floor(s.tick / 12);
  s.month = s.tick % 12;
  if (s.month === 0) {
    for (const f of allFactions(s)) s.tradeCount[f.id] = 0;
    s.landHistory.push(landSample(s)); // 每年 1 月采样领地走势（评析用）
  }
  // 建造/研究完成
  const done = s.pending.filter((p) => p.readyTick <= s.tick);
  s.pending = s.pending.filter((p) => p.readyTick > s.tick);
  for (const p of done) {
    if (!territoriesOf(s, p.faction).length && p.kind !== 'invest') continue;
    let level = null;
    if (p.kind === 'invest') { s.infra[p.to] = Math.min(INVEST_MAX, (s.infra[p.to] || 0) + 1); level = s.infra[p.to]; }
    if (p.kind === 'tech') { s.tech[p.faction] = Math.min(TECH_MAX, (s.tech[p.faction] || 0) + 1); level = s.tech[p.faction]; }
    if (p.kind === 'air') { s.air[p.faction] = (s.air[p.faction] || 0) + 1; level = s.air[p.faction]; }
    if (p.kind === 'navy') { s.navy[p.faction] = (s.navy[p.faction] || 0) + 1; level = s.navy[p.faction]; }
    if (p.kind === 'nuke') { s.nukes[p.faction] = (s.nukes[p.faction] || 0) + 1; level = s.nukes[p.faction]; }
    const type = { invest: 'investDone', tech: 'techDone', air: 'airDone', navy: 'navyDone', nuke: 'nukeDone' }[p.kind];
    reports.push({ kind: type, type, actor: p.faction, by: p.faction, to: p.to, level,
      year: s.year, month: s.month + 1, eventNames: [] });
  }
  // 和平期推进/触发（大事件进 reports 横幅队列）
  eraStep(s, reports);
  pruneConflicts(s);
  // 大萧条：阶段推进 + 随机爆发（2029 年后，间隔至少 5 年）
  depressionStep(s, reports);
  if (!s.depression && s.tick >= 36 && s.tick - s.lastDepressionTick >= 96
    && nextRand(s) < 0.007) {
    const r = triggerDepression(s);
    if (r.ok) {
      s = r.state;
      reports.push({ kind: 'depression', ...r.event, by: r.event.actor });
    }
  }
  // 月收入到账（年收入 / 12，分数预备队累积）
  for (const f of aliveFactions(s)) {
    s.reserves[f.id] = (s.reserves[f.id] || 0) + incomeFor(s, f.id) / 12;
  }
  // 随机小事件（约每年 0.65 次）
  if (nextRand(s) < 0.055) {
    const alive = aliveFactions(s);
    if (alive.length) {
      const target = alive[Math.floor(nextRand(s) * alive.length)];
      const ev = EVENTS[Math.floor(nextRand(s) * EVENTS.length)];
      if (ev.kind === 'troops') {
        const ids = territoriesOf(s, target.id);
        if (ev.amount > 0) {
          const border = ids.filter((id) => ADJACENCY[id].some((nb) => s.owners[nb] !== target.id));
          const t = (border.length ? border : ids).slice().sort((a, b) => s.troops[a] - s.troops[b])[0];
          s.troops[t] += ev.amount;
        } else {
          let left = -ev.amount;
          for (const id of ids.slice().sort((a, b) => s.troops[b] - s.troops[a])) {
            if (left <= 0) break;
            const cut = Math.min(left, s.troops[id] - 1);
            if (cut > 0) { s.troops[id] -= cut; left -= cut; }
          }
        }
      } else if (ev.kind === 'income2') {
        s.reserves[target.id] += incomeFor(s, target.id);
      }
      reports.push({ kind: 'event', type: 'event', eventId: ev.id, faction: target.id,
        actor: target.id, by: target.id, year: s.year, month: s.month + 1, eventNames: [] });
    }
  }
  // 随机导火索：接壤势力间小概率摩擦事件（不直接开战，但留怨恨）
  if (s.tick > 12 && nextRand(s) < (s.era && s.era.kind === 'peace' ? 0.003 : 0.01)) {
    const alive = aliveFactions(s).map((f) => f.id);
    const pairs = [];
    for (const a of alive) for (const b of alive) {
      if (a < b && factionsBorder(s, a, b) && !truceActive(s, a, b)
        && !areAllies(s, a, b)) pairs.push([a, b]);
    }
    if (pairs.length) {
      const [a, b] = pairs[Math.floor(nextRand(s) * pairs.length)];
      const terr = territoriesOf(s, b).find((id) =>
        ADJACENCY[id].some((nb) => s.owners[nb] === a)) || territoriesOf(s, b)[0];
      const ev = makeIncident(s, a, b, terr);
      reports.push({ kind: 'incident', type: 'incident', actor: a, by: a, against: b,
        to: terr, eventNames: [ev] });
    }
  }
  // 人民起义判定
  s = maybeUprising(s, reports);
  // AI 错峰思考（玩家势力除外；旁观或 bot 模拟时全部 AI 操控）
  for (const f of allFactions(s)) {
    if (!territoriesOf(s, f.id).length) continue;
    if (((s.humans || [s.player]).includes(f.id)) && !s.spectating && !opts.botPlayer) continue;
    if (s.tick < (s.nextThink[f.id] || 0)) continue;
    s = aiThink(s, f.id, reports);
    const interval = AI_THINK_MONTHS[s.level - 1] * (0.8 + nextRand(s) * 0.5);
    s.nextThink[f.id] = s.tick + Math.max(2, Math.round(interval));
    const st = worldStatus(s);
    if (st.phase === 'finished') break;
  }
  formalizeRebels(s, reports);
  const wwEnd = maybeEndWorldWar(s);
  if (wwEnd) reports.push({ kind: 'worldwarEnd', type: 'worldwarEnd', actor: null, by: null,
    eventNames: [wwEnd] });
  // 战败扫尾（起义等非攻占路径）
  for (const f of allFactions(s)) {
    const ev = checkDefeat(s, f.id, s.defeated[f.id] ? s.defeated[f.id].by : null);
    if (ev) reports.push({ kind: 'defeat', type: 'defeat', actor: ev.by, by: ev.by,
      against: f.id, eventNames: [ev] });
  }
  if (territoriesOf(s, s.player).length === 0) s.playerDefeated = true;
  pruneConflicts(s);
  const st = worldStatus(s);
  if (st.phase === 'finished') {
    s.phase = 'finished'; s.winner = st.winner; s.reason = st.reason;
    s.result = st.result || { kind: st.reason, winner: st.winner, tick: s.tick };
    const last = s.landHistory[s.landHistory.length - 1];
    if (!last || last.tick !== s.tick) s.landHistory.push(landSample(s));
  }
  return { state: s, reports };
}
export function advanceMonths(state, months, opts = {}) {
  let s = state; const reports = [];
  for (let i = 0; i < months && s.phase === 'playing'; i++) {
    const out = tickWorld(s, opts);
    s = out.state; reports.push(...out.reports);
  }
  return { state: s, reports };
}
/** 兼容旧接口：推进 12 个月。UI 实时制不再使用。 */
export function endTurn(state) {
  return advanceMonths(state, 12);
}

// ---------- 终局评析（结算页 AI 评析与本地兜底共用本局数据） ----------
// 只汇总本局游戏数据（势力/排名/走势/事件史/动作计数），不含昵称等个人信息。
const REVIEW_LEVEL_NAMES = {
  zh: ['', '拉完了', 'NPC', '人上人', '顶级', '夯'],
  en: ['', 'Clueless', 'NPC', 'Pro', 'Master', 'Legend'],
};
const REVIEW_EVENT_PRIORITY = {
  worldwar: 0, depression: 1, nuke: 2, surrender: 3, defeat: 3, formalize: 4,
  worldwarEnd: 5, depressionWarn: 6, uprising: 7, capital: 8,
  peaceEraStart: 9, peaceEraEnd: 10, alliance: 11, allianceBreak: 12,
  battle: 13, incident: 14, hub: 15, truce: 16, tradeWar: 17, techWar: 18,
};

/** 汇总一局终局评析要用的全部数据（纯函数，可单测）。 */
export function worldReviewData(state) {
  const ranked = allFactions(state).map((f) => ({
    id: f.id, zh: f.zh, en: f.en,
    lands: territoriesOf(state, f.id).length,
    troops: totalTroops(state, f.id),
    alive: territoriesOf(state, f.id).length > 0,
    defeated: (state.defeated && state.defeated[f.id]) || null,
    surrendered: !!(state.surrendered && state.surrendered.faction === f.id),
  })).sort((a, b) => b.lands - a.lands || b.troops - a.troops);
  const me = ranked.find((r) => r.id === state.player) || null;
  const winner = ranked.find((r) => r.id === state.winner) || ranked[0] || null;
  const myRank = me ? ranked.indexOf(me) + 1 : null;
  const won = !state.spectating && state.winner === state.player;
  // 走势：每年采样 + 终局当前值（采样可能缺终局点，补上）
  const samples = (state.landHistory || []).slice();
  const lastSample = samples[samples.length - 1];
  if (!lastSample || lastSample.tick !== state.tick) samples.push(landSample(state));
  const trendOf = (id) => samples.map((h) => ({
    // tick 240 即 2045 年底结算点，年份封顶 2045 不写成 2046
    year: Math.min(h.year, WORLD_END_YEAR), lands: (h.lands && h.lands[id]) || 0,
  }));
  const myTrend = trendOf(state.player);
  const peak = myTrend.reduce((best, p) => (p.lands > best.lands ? p : best),
    { year: WORLD_START_YEAR, lands: 0 });
  const history = state.eventHistory || [];
  const eventCounts = {};
  for (const h of history) eventCounts[h.kind] = (eventCounts[h.kind] || 0) + 1;
  const majorEvents = history
    .filter((h) => REVIEW_EVENT_PRIORITY[h.kind] != null)
    .slice()
    .sort((a, b) => (REVIEW_EVENT_PRIORITY[a.kind] - REVIEW_EVENT_PRIORITY[b.kind])
      || (a.tick - b.tick))
    .slice(0, 16)
    .sort((a, b) => a.tick - b.tick)
    .map((h) => ({ kind: h.kind, year: h.year, month: h.month, zh: h.zh, en: h.en,
      actor: h.actor || null, against: h.against || null }));
  const startLandsOf = (id) => TERRITORIES.filter((t) => t.owner === id).length;
  return {
    player: state.player, winner: state.winner, reason: state.reason || '',
    spectating: !!state.spectating, won, level: state.level,
    surrendered: state.surrendered ? { ...state.surrendered } : null,
    playerSurrendered: !!state.surrendered,
    endYear: Math.min(state.year, WORLD_END_YEAR),
    endMonth: state.year > WORLD_END_YEAR ? 12 : state.month + 1,
    ticks: state.tick,
    ranked, me, winnerRow: winner, myRank, totalFactions: ranked.length,
    totalLands: TERRITORIES.length,
    playerPath: (state.playerPath || [{ faction: state.player, tick: 0 }]).slice(),
    spectateSinceTick: state.spectateSinceTick != null ? state.spectateSinceTick : null,
    startLands: startLandsOf(state.player),
    myTrend, winnerTrend: winner ? trendOf(winner.id) : [],
    peak, eventCounts, majorEvents,
    alive: ranked.filter((r) => r.alive).map((r) => r.id),
    dead: ranked.filter((r) => !r.alive).map((r) => r.id),
    human: { ...emptyWorldStats(), ...(state.humanStats || {}) },
    winnerStats: { ...emptyWorldStats(), ...((state.stats || {})[state.winner] || {}) },
    result: state.result || (state.reason
      ? { kind: state.reason, winner: state.winner, tick: state.tick } : null),
    peaceWin: state.reason === 'peace',
    era: state.era ? { ...state.era } : { kind: 'war' },
    peaceEraCount: state.peaceEraCount || 0,
    peaceMonths: state.peaceMonths || 0,
    myAllies: alliesOf(state, state.player),
    peaceContribution: peaceContribution(state),
    myTech: (state.tech || {})[state.player] || 0,
    myAir: (state.air || {})[state.player] || 0,
    myNavy: (state.navy || {})[state.player] || 0,
    myNukes: (state.nukes || {})[state.player] || 0,
  };
}

function reviewName(state, id, lang) {
  const info = factionInfo(state, id);
  return info ? (lang === 'en' ? info.en : info.zh) : id;
}
function trendText(trend) {
  // 走势压成「2026:4 → 2030:9 → … → 2045:12」，隔年取样防过长
  const pts = trend.filter((p, i) => i === 0 || i === trend.length - 1 || i % 2 === 0);
  return pts.map((p) => `${p.year}:${p.lands}`).join(' → ');
}

/** 把本局数据压成给 AI 的评析提示词（语言跟随界面，只含游戏数据）。 */
export function buildWorldReviewPrompt(state, lang = 'zh') {
  const d = worldReviewData(state);
  const en = lang === 'en';
  const name = (id) => reviewName(state, id, lang);
  const h = d.human;
  const rankLine = d.ranked.map((r, i) => en
    ? `${i + 1}. ${name(r.id)} ${r.lands} lands/${r.troops} troops${r.surrendered ? ' (surrendered)' : r.alive ? '' : ' (defeated)'}`
    : `${i + 1}. ${name(r.id)} ${r.lands}领地/${r.troops}兵${r.surrendered ? '（已投降）' : r.alive ? '' : '（已灭亡）'}`).join(en ? '; ' : '；');
  const eventLine = d.majorEvents.length
    ? d.majorEvents.map((e) => `${e.year}/${e.month} ${en ? e.en : e.zh}`).join(en ? '; ' : '；')
    : (en ? 'none recorded' : '无重大事件记录');
  const pathLine = d.playerPath.map((p) => name(p.faction)).join(' → ');
  const result = d.peaceWin
    ? (en ? `The player achieved a World Peace Victory: a long era of peace with no great-power war, rank #${d.myRank} and peace contribution ${d.peaceContribution}.`
      : `玩家达成世界和平胜利：和平期长期持续、无大国战争，排名第 ${d.myRank}、和平贡献分 ${d.peaceContribution}。`)
    : d.playerSurrendered
    ? (en ? `The player surrendered in ${d.surrendered.month}/${d.surrendered.year} with ${d.surrendered.landCount} territories left, then spectated to the end; ${name(d.winner)} won. Judge the surrender decision in the review.`
      : `玩家于 ${d.surrendered.year} 年 ${d.surrendered.month} 月主动投降（当时还剩 ${d.surrendered.landCount} 块领地），之后旁观到终局，${name(d.winner)}获胜。评析时要点评这次投降决定。`)
    : d.spectating
    ? (en ? `The player was defeated and spectated to the end; ${name(d.winner)} won.`
      : `玩家战败后旁观到终局，${name(d.winner)}获胜。`)
    : d.won
      ? (en ? `The player won (${d.reason === 'domination' ? 'held 60% of the world' : 'led on territory at the 2045 settlement'}).`
        : `玩家获胜（${d.reason === 'domination' ? '占领六成世界' : '2045 结算领地最多'}）。`)
      : (en ? `The player lost; ${name(d.winner)} won (${d.reason === 'domination' ? 'held 60% of the world' : 'led on territory at the 2045 settlement'}).`
        : `玩家落败，${name(d.winner)}获胜（${d.reason === 'domination' ? '占领六成世界' : '2045 结算领地最多'}）。`);
  if (en) {
    return [
      'Review this finished game of "World Conquest" (real-time grand strategy, 2026-2045, '
        + `${d.totalLands} territories, ${d.totalFactions} powers).`,
      `Result: ${result} Ended ${d.endMonth}/${d.endYear}. AI difficulty: ${REVIEW_LEVEL_NAMES.en[d.level]} (level ${d.level}/5).`,
      `Player power: ${name(d.player)} (path: ${pathLine}), started with ${d.startLands} lands, `
        + `finished rank #${d.myRank}/${d.totalFactions} with ${d.me ? d.me.lands : 0} lands and ${d.me ? d.me.troops : 0} troops; `
        + `peak ${d.peak.lands} lands in ${d.peak.year}. Final tech Lv.${d.myTech}, air squadrons ${d.myAir}, fleets ${d.myNavy}, warheads stocked ${d.myNukes}.`,
      `Player territory trend by year: ${trendText(d.myTrend)}`,
      `Winner territory trend by year: ${trendText(d.winnerTrend)}`,
      `Final ranking: ${rankLine}`,
      `Survivors: ${d.alive.map(name).join(', ') || 'none'}. Destroyed: ${d.dead.map(name).join(', ') || 'none'}.`,
      `Player actions (only while personally in control): attacks ${h.attack}, landings ${h.landing}, `
        + `territories captured ${h.captured}, attacks repelled ${h.repelled}, territories lost ${h.lostTerritories}, `
        + `trades ${h.trade}, truces made ${h.truce} (refused ${h.truceRefused}), infrastructure builds ${h.invest}, `
        + `tech researches ${h.tech}, air squadrons raised ${h.buildAir}, fleets raised ${h.buildNavy}, `
        + `airstrikes ${h.airstrike}, blockades ${h.blockade}, nuclear weapons researched ${h.researchNuke}, `
        + `nuclear strikes launched ${h.nukeLaunch}, reinforcements ${h.reinforce} (${h.reinforceTroops} troops), `
        + `powers destroyed by the player ${h.defeatsInflicted}; alliances formed ${h.ally} (refused ${h.allyRefused}), `
        + `alliances dissolved ${h.breakAlliance}, trade wars ${h.tradeWar}, tech wars ${h.techWar}. `
        + `Peace eras this game: ${d.peaceEraCount} (${d.peaceMonths} months total); player's allies at the end: `
        + `${d.myAllies.map(name).join(', ') || 'none'}; peace contribution score ${d.peaceContribution}.`,
      `Major events (chronicle): ${eventLine}`,
      'Write the review in English, 110-160 words, one or two short paragraphs, no title, no list. '
        + 'Cover: the player style of play (judge from the action counts), the turning point, why they won or lost, '
        + 'and end with one concrete suggestion for next game. Tone: a witty old friend from the board-game club — '
        + 'if they won, open with a playful "Fair play, you smashed it"; if they lost, a teasing "Back to training, then" '
        + 'but stay encouraging, never mocking. Use only the numbers and events given above; never invent battles, '
        + 'dates or figures that are not in this data.',
    ].join('\n');
  }
  return [
    `请评析这局刚结束的「世界棋局」（实时制大战略，2026–2045 年，${d.totalLands} 块领地、${d.totalFactions} 个势力）。`,
    `结果：${result}终局时间 ${d.endYear} 年 ${d.endMonth} 月。AI 难度「${REVIEW_LEVEL_NAMES.zh[d.level]}」（${d.level}/5 档）。`,
    `玩家势力：${name(d.player)}（操控路径：${pathLine}），初始 ${d.startLands} 块领地，`
      + `最终第 ${d.myRank}/${d.totalFactions} 名、${d.me ? d.me.lands : 0} 块领地、${d.me ? d.me.troops : 0} 兵力；`
      + `巅峰是 ${d.peak.year} 年的 ${d.peak.lands} 块。终局科技 Lv.${d.myTech}、空军中队 ${d.myAir}、舰队 ${d.myNavy}、库存核弹头 ${d.myNukes}。`,
    `玩家领地走势（年份:领地）：${trendText(d.myTrend)}`,
    `胜者领地走势（年份:领地）：${trendText(d.winnerTrend)}`,
    `最终排名：${rankLine}`,
    `存活势力：${d.alive.map(name).join('、') || '无'}。已灭亡：${d.dead.map(name).join('、') || '无'}。`,
    `玩家关键动作（仅亲自操控期间）：进攻 ${h.attack} 次、登陆 ${h.landing} 次、攻占领地 ${h.captured} 块、`
      + `进攻被击退 ${h.repelled} 次、丢失领地 ${h.lostTerritories} 块、贸易 ${h.trade} 次、停战达成 ${h.truce} 次`
      + `（被拒 ${h.truceRefused} 次）、基建 ${h.invest} 次、科技 ${h.tech} 次、组建空军 ${h.buildAir} 次、`
      + `组建舰队 ${h.buildNavy} 次、空袭 ${h.airstrike} 次、封锁 ${h.blockade} 次、研发核武器 ${h.researchNuke} 次、`
      + `核打击 ${h.nukeLaunch} 次、增兵 ${h.reinforce} 次（共 ${h.reinforceTroops} 兵）、亲手灭掉势力 ${h.defeatsInflicted} 个；`
      + `结盟达成 ${h.ally} 次（被拒 ${h.allyRefused} 次）、解除同盟 ${h.breakAlliance} 次、贸易战 ${h.tradeWar} 次、科技战 ${h.techWar} 次。`
      + `本局和平期 ${d.peaceEraCount} 段共 ${d.peaceMonths} 个月；终局玩家盟友：${d.myAllies.map(name).join('、') || '无'}；`
      + `和平贡献分 ${d.peaceContribution}。`,
    `重大事件史：${eventLine}`,
    '用中文写评析，180–280 字，一到两段，不要标题、不要列表。内容要包括：点评玩家打法（按动作计数判断风格）、'
      + '指出转折点、说明输赢原因，最后一句给下局的改进建议。语气像棋坛老友：赢了开头带一句「算你牛逼」，'
      + '输了带一句「菜就多练」，但正文要有干货、不嘲讽、多鼓励。只能用上面给出的数据，'
      + '不要编造数据里没有的战役、年份或数字。',
  ].join('\n');
}

/**
 * 本地兜底评析：AI 不可用/超时时按本局真实数据规则生成，
 * 引用真实排名、走势、事件与动作数字，不冒充 AI（标题由 UI 区分）。
 */
export function localWorldReview(state, lang = 'zh') {
  const d = worldReviewData(state);
  const en = lang === 'en';
  const name = (id) => reviewName(state, id, lang);
  const h = d.human;
  const myLands = d.me ? d.me.lands : 0;
  const winnerLands = d.winnerRow ? d.winnerRow.lands : 0;
  const aggression = h.attack + h.landing + h.airstrike + h.nukeLaunch;
  const economy = h.trade + h.invest + h.tech + h.ally + h.tradeWar + h.techWar;
  const notable = d.majorEvents.find((e) => ['worldwar', 'depression', 'nuke'].includes(e.kind))
    || d.majorEvents[d.majorEvents.length - 1] || null;
  const drop = d.peak.lands - myLands;
  let suggestion;
  if (d.peaceWin) {
    suggestion = en
      ? 'Next game, try winning the peace with a weaker power or on a harder difficulty — diplomacy clearly suits you.'
      : '下局可以换个弱势势力或升一档难度再试一次和平胜利，你这套外交打法已经成型了。';
  } else if (d.won) {
    suggestion = en
      ? 'Next game, try a harder difficulty or a weaker starting power — this formula clearly works for you.'
      : '下局可以升一档难度或换个弱势开局的势力，这套打法你已经玩明白了。';
  } else if (h.repelled >= 3 && h.repelled > h.captured) {
    suggestion = en
      ? `Suggestion: ${h.repelled} attacks were repelled against ${h.captured} captures — concentrate troops and soften targets with airstrikes or blockades before attacking.`
      : `建议：进攻被击退 ${h.repelled} 次、只攻占 ${h.captured} 块——下局集中兵力再打，先空袭或封锁削弱守军，别拿小股部队硬撞。`;
  } else if (h.lostTerritories >= h.captured + 3) {
    suggestion = en
      ? `Suggestion: you lost ${h.lostTerritories} territories while capturing ${h.captured} — garrison the border and buy truces on the quiet fronts before expanding.`
      : `建议：丢失 ${h.lostTerritories} 块、只攻占 ${h.captured} 块——下局先给边境增兵、跟次要方向签停战，守住家底再扩张。`;
  } else if (economy <= 2 && aggression > 0) {
    suggestion = en
      ? `Suggestion: only ${economy} trade/infrastructure/tech actions all game — build the economy first and the armies will follow.`
      : `建议：全场贸易/基建/科技只有 ${economy} 次，经济没滚起来——下局先通商投资，收入上去了兵自然够打。`;
  } else if (aggression <= 2) {
    suggestion = en
      ? `Suggestion: only ${aggression} offensive actions all game — territory does not grow on its own; pick a weak neighbour early and expand.`
      : `建议：全场进攻动作只有 ${aggression} 次，领地不会自己长——下局早点挑软柿子邻居下手，先把版图撑起来。`;
  } else if (h.nukeLaunch > 0) {
    suggestion = en
      ? 'Suggestion: nuclear strikes bring sanctions and a world of grudges — save them for the decisive moment, not as an opener.'
      : '建议：核打击招制裁又拉全球仇恨，留到决胜时刻再用，别一上来就掀桌子。';
  } else {
    suggestion = en
      ? `Suggestion: watch the leader ${name(d.winner)} earlier — trade, truce or strike before their lead becomes uncatchable.`
      : `建议：早点盯住领先的${name(d.winner)}，在它拉开差距前就通商、停战或出手牵制，别等结算才发现追不上。`;
  }
  if (en) {
    const open = d.peaceWin
      ? `Fair play, you smashed it — a World Peace Victory for ${name(d.player)}: rank #${d.myRank}/${d.totalFactions}, `
        + `${myLands} lands, peace contribution ${d.peaceContribution}, without a great-power war.`
      : d.playerSurrendered
      ? `You surrendered in ${d.surrendered.month}/${d.surrendered.year} with ${d.surrendered.landCount} territories left and spectated to the end: `
        + `${name(d.winner)} took the game with ${winnerLands} lands, your ${name(d.player)} finished #${d.myRank}/${d.totalFactions}.`
      : d.spectating
      ? `Spectating to the end: ${name(d.winner)} took the game with ${winnerLands} lands, `
        + `while your ${name(d.player)} finished #${d.myRank}/${d.totalFactions} on ${myLands} lands.`
      : d.won
        ? `Fair play, you smashed it — ${name(d.player)} finished #1/${d.totalFactions} with ${myLands} of ${d.totalLands} lands on ${REVIEW_LEVEL_NAMES.en[d.level]} difficulty.`
        : `Back to training, then — ${name(d.player)} finished #${d.myRank}/${d.totalFactions} with ${myLands} lands; `
          + `${name(d.winner)} won with ${winnerLands} on ${REVIEW_LEVEL_NAMES.en[d.level]} difficulty.`;
    const style = aggression === 0 && economy === 0
      ? 'You barely acted while in control, so the map mostly happened to you.'
      : aggression >= economy * 2
        ? `Your style was all-out aggression: ${h.attack} attacks and ${h.landing} landings for ${h.captured} captures, against only ${economy} economic moves.`
        : economy >= aggression * 2
          ? `Your style was economy-first: ${h.trade} trades, ${h.invest} infrastructure builds and ${h.tech} tech researches, with just ${aggression} offensive actions.`
          : `You played a balanced game: ${aggression} offensive actions (${h.captured} captures, ${h.repelled} repelled) and ${economy} economic moves (${h.trade} trades, ${h.invest} builds, ${h.tech} tech).`;
    const turn = drop >= 3
      ? `The turning point: you peaked at ${d.peak.lands} lands in ${d.peak.year} and slid to ${myLands} by the end — that decline decided the game.`
      : notable
        ? `The chronicle's big moment was ${notable.year}: ${notable.en}.`
        : `No single catastrophe decided it — ${d.alive.length} powers survived and ${d.dead.length} were destroyed.`;
    const extra = h.nukeLaunch > 0
      ? ` You also launched ${h.nukeLaunch} nuclear strike(s), which the whole world remembered.`
      : h.defeatsInflicted > 0
        ? ` You personally destroyed ${h.defeatsInflicted} power(s) along the way.`
        : '';
    return `${open} ${style} ${turn}${extra} ${suggestion}`;
  }
  const open = d.peaceWin
    ? `算你牛逼——${name(d.player)}达成世界和平胜利：第 ${d.myRank}/${d.totalFactions} 名、${myLands} 块领地、和平贡献分 ${d.peaceContribution}，不战而胜。`
    : d.playerSurrendered
    ? `你在 ${d.surrendered.year} 年 ${d.surrendered.month} 月选择投降（当时还剩 ${d.surrendered.landCount} 块领地），之后旁观到终局：${name(d.winner)}以 ${winnerLands} 块领地赢下这局，你的${name(d.player)}最终第 ${d.myRank}/${d.totalFactions} 名。投降保住了体面，但也提前交出了翻盘的机会。`
    : d.spectating
    ? `旁观到终局：${name(d.winner)}以 ${winnerLands} 块领地赢下这局，你的${name(d.player)}最终第 ${d.myRank}/${d.totalFactions} 名、剩 ${myLands} 块。`
    : d.won
      ? `算你牛逼——${name(d.player)}在「${REVIEW_LEVEL_NAMES.zh[d.level]}」难度下以 ${myLands}/${d.totalLands} 块领地拿下第一。`
      : `菜就多练——${name(d.player)}在「${REVIEW_LEVEL_NAMES.zh[d.level]}」难度下排第 ${d.myRank}/${d.totalFactions} 名、${myLands} 块领地，${name(d.winner)}以 ${winnerLands} 块获胜。`;
  const style = aggression === 0 && economy === 0
    ? '你亲自操控期间几乎没动作，地图基本是自己演完的。'
    : aggression >= economy * 2
      ? `打法是纯进攻流：进攻 ${h.attack} 次、登陆 ${h.landing} 次，攻占 ${h.captured} 块，经济动作只有 ${economy} 次。`
      : economy >= aggression * 2
        ? `打法是种田流：贸易 ${h.trade} 次、基建 ${h.invest} 次、科技 ${h.tech} 次，进攻动作只有 ${aggression} 次。`
        : `打法攻守均衡：进攻动作 ${aggression} 次（攻占 ${h.captured} 块、被击退 ${h.repelled} 次），经济动作 ${economy} 次（贸易 ${h.trade}、基建 ${h.invest}、科技 ${h.tech}）。`;
  const turn = drop >= 3
    ? `转折点很明显：${d.peak.year} 年你巅峰有 ${d.peak.lands} 块，之后一路滑到 ${myLands} 块，这段衰落决定了结局。`
    : notable
      ? `史册里的大事件是 ${notable.year} 年的「${notable.zh}」。`
      : `没有单点崩盘——全场 ${d.alive.length} 个势力存活、${d.dead.length} 个灭亡，差距是慢慢拉开的。`;
  const extra = h.nukeLaunch > 0
    ? `你还发动了 ${h.nukeLaunch} 次核打击，全世界都记着这笔账。`
    : h.defeatsInflicted > 0
      ? `你亲手灭掉了 ${h.defeatsInflicted} 个势力，这份战绩不假。`
      : '';
  return `${open}${style}${turn}${extra}${suggestion}`;
}
