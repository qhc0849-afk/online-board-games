// world.js —— 世界棋局界面（2026-12-19 新增；2026-12-26 71 领地大改；
// 2026-12-26 晚实时制重构；同日晚沙盘推演风大改：对战全屏地图、暗色底图 +
// 势力高饱和发光描边、左上大号日期、左下历史事件大字、白色弧形进攻箭头、
// 右侧状态条浮层（点自己领地/贴右缘弹出、离开 7 秒缩回）、悬停 tooltip、
// 海空路线与核弹轨迹、冲突 ⚔ 标识、0.5x 倍速、结盟/贸易战/科技战外交区）。
// 规则在 shared/world.js，本文件只管渲染、时钟与交互；样式在 style.css 世界棋局段。
// 结盟/和平期/冲突等新字段防御式读取（state.alliances/era/conflicts/result），
// 逻辑侧未就绪时优雅降级；relationBetween 若 shared 导出则优先用它。
import {
  FACTIONS, FACTION_BY_ID, TERRITORIES, TERRITORY_BY_ID, ADJACENCY, EVENTS,
  NEUTRAL, NEUTRAL_COLOR, WORLD_END_YEAR, PERSONALITIES, CAPITALIST_FACTIONS,
  TRADE_COST, INVEST_COST, INVEST_MAX, INVEST_MONTHS, TRUCE_COST, TRUCE_MONTHS,
  TECH_COST, TECH_MAX, TECH_MONTHS, AIR_COST, AIR_MONTHS, AIR_MAX, AIR_RANGE,
  NAVY_COST, NAVY_MONTHS, NAVY_MAX, NUKE_COST, NUKE_MONTHS, NUKE_MAX, NUKE_TECH_REQ,
  MONTH_SECONDS_1X, isCoastal, terrDistance,
  createWorldGame, applyAction, tickWorld, settle, switchPlayer, startSpectating,
  triggerDepression, triggerUprising, forceWorldWar,
  territoriesOf, totalTroops, incomeFor, canTrade, tradeGain, truceActive,
  recentlyHostile, factionsBorder, factionInfo, allFactions, aliveFactions,
  personalityOf, cooldownLeft, buildWorldReviewPrompt, localWorldReview, peaceVictoryProgress,
} from './shared/world.js';
import * as WorldShared from './shared/world.js';
import { getLang, onLangChange, t } from './i18n.js';
import { sound } from './sound.js';
import { robotEvent } from './robot.js?v=20261226e';
import { showGameOverSplash } from './gameover-splash.js';

const L = {
  zh: {
    title: '世界棋局', sub: '实时制沙盘：选一个势力，从 2026 年 1 月开始，时间连续流逝、各国同时发展——占领六成世界（43/71），或在 2045 年结算时领地最多者胜。',
    pickFaction: '选择势力', difficulty: 'AI 难度', start: '开始推演', rules: '玩法说明', back: '‹ 首页',
    date: '{y} 年 {m} 月', reserve: '预备队', income: '年收入', lands: '领地', troops: '总兵力',
    pause: '⏸ 暂停', resume: '▶ 继续', speed: '{n}x', spectating: '旁观中', restart: '重开一局', changeFaction: '换势力重开',
    selected: '已选领地', owner: '归属', garrison: '驻军', terrIncome: '收入/年', neutral: '中立',
    reinforce: '增兵', attackHint: '点相邻的敌方/中立领地进攻', ownHint: '这是你的领地：增兵后点相邻领地进攻',
    enemyHint: '先点你与之相邻的领地，再点这里进攻', commit: '派出兵力', doAttack: '进攻！', cancel: '取消',
    log: '战报', history: '事件史', zoomIn: '＋', zoomOut: '－', zoomReset: '复位',
    captured: '{by} 攻占 {to}（原属 {against}）', repelled: '{by} 进攻 {to} 被击退',
    youCaptured: '攻占 {to}！', youRepelled: '进攻 {to} 被击退，损失惨重',
    winTitle: '天下归一', settleTitle: '2045 年结算',
    winText: '你占领了六成世界，{faction} 称霸全球！',
    settleWin: '结算时你的领地最多，{faction} 赢下这一局！', settleLose: '结算时 {winner} 领地最多，你排第 {rank}。',
    spectateEnd: '旁观结束：{winner} 赢下这一局。',
    again: '再来一局', home: '回首页', rank: '势力排行', defeatedTag: '战败',
    reviewHead: 'AI 评析', reviewLocal: '本局评析',
    reviewLoading: '棋天大圣正在翻史册评析这局…',
    reviewRetry: '重试 AI 评析', reviewRetrying: '正在重新请求 AI 评析…',
    reviewFailNote: 'AI 暂时没答上来，先看本地评析：',
    trait: '特性', personality: 'AI 性格', startLands: '初始领地',
    actions: '内政与外交', trade: '贸易', truce: '停战', tech: '科技投资', invest: '基建投资',
    techLv: '科技 Lv.{n}', infraLv: '基建 Lv.{n}', capital: '首都', hub: '贸易枢纽',
    tradeGain: '双方各 +{n}', tradeCd: '贸易冷却 {n} 月', hostile: '近两年交战过', noBorder: '不接壤',
    truceUntil: '停战至 {y} 年 {m} 月', truceOk: '与 {faction} 停战协定达成，{n} 个月互不侵犯',
    truceNo: '{faction} 拒绝停战（退一半费用）',
    tradeDone: '与 {faction} 通商，双方各得 +{n} 预备队',
    aiTrade: '{by} 与 {partner} 通商（各 +{n}）', aiTruce: '{by} 与 {partner} 达成停战',
    aiTruceNo: '{by} 向 {partner} 求和被拒',
    youTech: '科技研究中（{n} 个月后完成）', youInvest: '{to} 基建建造中（{n} 个月）',
    techDone: '{by} 科技升至 Lv.{n}', investDone: '{by} 在 {to} 基建完工（Lv.{n}）',
    noHistory: '尚无重大事件——历史正在发生。', cost: '花 {n}', months: '{n} 个月',
    needReserve: '预备队不足', maxed: '已满级', building: '建造/研究中',
    military: '军事', airForce: '空军', navy: '海军', nukes: '核弹头',
    buildAir: '组建空军中队', buildNavy: '组建舰队', researchNuke: '研发核武器',
    airstrike: '空袭', blockade: '封锁港口', landing: '登陆作战', nukeLaunch: '核打击',
    modeHintAir: '空袭模式：点航程内（3 跳）的敌方领地', modeHintBlockade: '封锁模式：点敌方沿海领地',
    modeHintLanding: '登陆模式：先选你的沿海领地，再点 2–3 跳外的沿海目标',
    modeHintNuke: '核打击模式：点敌方领地（外交后果严重）',
    coastal: '沿海', inland: '内陆（海军不可用）', radiated: '辐射区', blockaded: '被封锁',
    airDone: '{by} 空军中队成军（共 {n}）', navyDone: '{by} 舰队成军（共 {n}）',
    nukeDone: '{by} 核武器研发成功（库存 {n}）',
    buildStarted: '{what} 开始（{n} 个月后完成）',
    airstrikeDone: '{by} 空袭 {to}，守军 -{n}', airstrikeIntercepted: '{by} 空袭 {to} 被防空拦截',
    blockadeDone: '{by} 封锁 {to} 港口（{n} 个月）',
    landingDone: '{by} 登陆 {to} 成功', landingRepelled: '{by} 登陆 {to} 被击退',
    nukeDoneLog: '{by} 对 {to} 发动核打击！',
    cooldown: '冷却 {n} 月', techReq: '需科技 Lv.{n}',
    defeatTitle: '你的势力战败', defeatText: '{faction} 已失去全部领土。继续旁观这局历史，还是换一个存活势力继续操控？',
    spectate: '继续旁观', switchTo: '换势力操控', alivePowers: '存活势力',
    depressionChip: '经济大萧条：{phase}', worldWarChip: '{name}进行中（{n} 方参战）',
    phaseWarning: '预警', phaseCrash: '爆发', phaseRecovery: '恢复期',
    participants: '参战方',
    panelTitle: '状态', panelTab: '状态', closePanel: '收起 ›',
    diplomacy: '外交', myAllies: '我的同盟', noAllies: '暂无同盟',
    ally: '结盟', breakAlliance: '解除结盟', tradeWar: '贸易战', techWar: '科技战',
    relSelf: '本国', relAlly: '同盟', relTruce: '停战', relWar: '交战', relNeutral: '中立',
    eraPeace: '和平期', eraWar: '战争期',
    diploPick: '点选目标势力，再选外交动作',
    allyDone: '与 {faction} 结成同盟！', allyBroken: '已解除与 {faction} 的同盟',
    allyFail: '{faction} 拒绝结盟', diploFail: '外交动作未能执行',
    tradeWarDone: '对 {faction} 发动贸易战', techWarDone: '对 {faction} 发动科技战',
    aiAlly: '{by} 与 {partner} 结成同盟', aiAllyBreak: '{by} 解除与 {partner} 的同盟',
    aiTradeWar: '{by} 对 {partner} 发动贸易战', aiTechWar: '{by} 对 {partner} 发动科技战',
    peaceTitle: '世界和平', peaceText: '枪炮沉寂，世界迎来和平——{faction} 见证了这一刻。',
    peaceProgress: '和平 {months}/{need}月·贡献{contribution}/{needContribution}·#{rank}',
    nukeWarn: '☢ 核打击预警',
    ttRelation: '与你的关系', ttEra: '世界局势', ttAllies: '同盟',
    eventDesc: '历史的车轮滚滚向前，世界格局为之一变。',
    rulesBody: [
      '实时制：时间连续流逝，1 游戏月约 2.5 秒（一倍速），可暂停、0.5 倍、1 倍、2 倍、3 倍速（空格也可暂停/继续）。对战时地图全屏铺满，界面都是浮层：左上大号日期、左下重大事件大字播报、底部倍速与缩放。没有结束回合——收入每月到账，AI 各国同时贸易、投资、扩军、进攻。你的动作有资源消耗与冷却/建造时间：同一出发地进攻冷却 2 个月，基建建造 3 个月，科技研究 4 个月。占领 60% 领地（43/71）立即获胜；到 2045 年底按领地数排名结算。',
      '基础动作：增兵（预备队转驻军）、进攻相邻领地（出发地留 1 兵）；贸易（花 2，与接壤且近两年未交战的势力通商，双方各得至多 +10，同对冷却 36 个月、每年至多 2 次）；基建（花 8，领地永久 +1 年收入，至多 3 级）；科技（花 10，攻防各 +4%，至多 5 级）；停战（花 4，36 个月互不侵犯，被拒退一半）。',
      '空军：花 12、3 个月组建一个中队（至多 6）。空袭可打航程内（3 跳）非相邻敌领地，削驻军、毁基建；守方科技与空军越强，防空拦截概率越高，拦截可能击落中队。海军：花 14、4 个月组建一支舰队（至多 5，需沿海领地）。可封锁敌方沿海领地 6 个月（该地收入归零），或支援登陆 2–3 跳外的沿海目标（战力加成）；内陆领地海军不可用。核武器：科技 Lv.3 后花 32、研发 12 个月得一枚弹头（至多库存 3，发射冷却 12 个月）。核打击重创目标驻军与基建并留下 24 个月辐射区（无收入、防守大跌），但招致全球敌意与 12 个月制裁（收入 -15%），AI 也会针对核打击者。',
      '战败与旁观：任一势力失去全部领土立即播报「X 战败（被 Y 所灭）」。你战败时可选择继续旁观（时间继续、可调速看 AI 打完结算），或换一个存活势力继续操控。',
      '经济大萧条：随机时间节点在资本主义国家爆发——判定为美国、欧盟、日本、印度、巴西、加拿大、英国、韩国、澳大利亚、印度尼西亚、土耳其（市场经济主导）；中国、俄罗斯、非洲联盟不直接爆发，但与资本主义国家近两年有贸易往来会被连锁波及。分预警（3 个月）、爆发（12 个月：收入与贸易大跌、战斗力 -15%）、恢复（6 个月）三阶段。',
      '世界大战：至少 8 个原势力卷入互战时宣布「第三次世界大战」爆发，之后再爆发则为第四次、第五次……横幅列出参战方，战事平息后宣布结束并载入事件史。导火索：边境冲突、误击、封锁、刺杀等摩擦会生成「XX 事件」命名，引发战争、世界大战、起义或萧条时会在横幅与事件史标明导火索；会战、首都陷落、贸易枢纽易主、停战协定同样载入史册。',
      '人民起义与内战：新占领、驻军薄弱、萧条、战争疲惫或辐射区的领地可能爆发人民起义，叛军夺取 1 至数块领地独立成军；站稳 12 个月、占 3 块以上或原势力灭亡后，正式成立新势力（如「X 人民共和国」「自由 X 共和国」），进入外交、贸易与战争系统，由 AI 接管（你战败换势力时也可接管它）。原势力可出兵镇压收复。',
      'AI 性格（14 个势力）：中国反对战争、严守疆土（少主动进攻、被侵犯强力反击、重贸易外交）；日本军国主义扩张（进攻性强、扩军优先）；美国全球干预（爱打最强者与核打击者）；俄罗斯安全扩张、纵深防御；欧盟外交贸易优先；印度不结盟、区域防御；巴西和平发展；非洲联盟区域合作、优先整合非洲；加拿大和平同盟、多边外交；英国海洋同盟、全球金融；土耳其区域扩张、两边下注；韩国对朝防御、同盟威慑；印度尼西亚海洋不结盟、区域枢纽；澳大利亚同盟防御、南太门户。性格影响进攻门槛、扩军/经济投入、外交贸易与核武意愿。难度五档（拉完了/NPC/人上人/顶级/夯）缩放 AI 收入与行动节奏。',
      '地图可拖动（带惯性）、滚轮以光标为中心缩放、双指捏合缩放，小领地放大后分级显示名称；鼠标悬停任意领地可看该国介绍（势力、领地、兵力、性格、与你的关系）。跨海相邻有白令海峡、大西洋、太平洋、红海等航线；交战前线有 ⚔ 标识，海军走蓝色航线、空军走天蓝弧线、陆地进攻是白色弧形箭头。',
      '状态条面板：军事、内政、外交都在右侧浮层里。点自己国家的领地、或把鼠标划到屏幕最右端，面板会滑出；鼠标离开面板超过 7 秒自动缩回（重新进入重新计时，面板内操作不会缩回）。手机上点自己国家或右缘「状态」按钮打开，点面板外或收起按钮关闭。',
      '结盟与和平期：外交区选定目标势力后可结盟（花 3、被拒只收 1，每家至多 3 个盟友；同盟互不进攻、贸易收益更高且可跨海通商，被进攻时盟友可能派援军共同防御）或解除结盟（对方记恨、两年不可通商），也可发动贸易战（花 6、12 个月压低对方收入，和平期效果最强）或科技战（花 8，成功拖慢对方科技并加速己方，失败暴露记恨）。世界大战后或长期安静时可能进入 1–6 年和平期（左上日期旁标注）：主要势力间基本不开战、贸易更繁荣、起义克制，正是打贸易战/科技战与结盟的时机。和平胜利：和平期持续满 48 个月、期间无主要势力间战争与灭亡、你排名前 4 且和平贡献（贸易/结盟/停战/科技/基建/贸易科技战）达 36 分，即以「世界和平」获胜——左上和平进度 chip 实时显示；纯挂机贡献为 0 不能赢。战争期起义概率明显增大：多线作战、前线与新占领区最易揭竿而起。',
    ],
  },
  en: {
    title: 'World Conquest', sub: 'Real-time sandbox: pick a power from January 2026. Time flows and every nation develops at once — hold 60% of the world (43/71), or lead on territory at the end of 2045.',
    pickFaction: 'Choose your power', difficulty: 'AI difficulty', start: 'Begin', rules: 'How to play', back: '‹ Home',
    date: '{m}/{y}', reserve: 'Reserve', income: 'Income/yr', lands: 'Territories', troops: 'Total troops',
    pause: '⏸ Pause', resume: '▶ Resume', speed: '{n}x', spectating: 'Spectating', restart: 'Restart', changeFaction: 'New game',
    selected: 'Selected', owner: 'Owner', garrison: 'Garrison', terrIncome: 'Income/yr', neutral: 'Neutral',
    reinforce: 'Reinforce', attackHint: 'Tap an adjacent enemy/neutral land to attack', ownHint: 'Your land: reinforce, then tap a neighbour to attack',
    enemyHint: 'First tap your adjacent land, then tap here to attack', commit: 'Troops to send', doAttack: 'Attack!', cancel: 'Cancel',
    log: 'War report', history: 'Chronicle', zoomIn: '＋', zoomOut: '－', zoomReset: 'Reset',
    captured: '{by} captured {to} (from {against})', repelled: '{by} was repelled at {to}',
    youCaptured: 'Captured {to}!', youRepelled: 'Attack on {to} repelled with heavy losses',
    winTitle: 'World United', settleTitle: '2045 Settlement',
    winText: 'You hold 60% of the world — {faction} rules the globe!',
    settleWin: 'You lead on territory at settlement — {faction} wins!', settleLose: '{winner} leads on territory; you rank #{rank}.',
    spectateEnd: 'Spectating over: {winner} wins this game.',
    again: 'Play again', home: 'Home', rank: 'Power ranking', defeatedTag: 'Defeated',
    reviewHead: 'AI Review', reviewLocal: 'Game Review',
    reviewLoading: 'The Great Sage is reading the chronicle…',
    reviewRetry: 'Retry AI review', reviewRetrying: 'Requesting the AI review again…',
    reviewFailNote: 'The AI did not answer in time — here is the local review:',
    trait: 'Trait', personality: 'AI personality', startLands: 'Starting lands',
    actions: 'Domestic & Diplomacy', trade: 'Trade', truce: 'Truce', tech: 'Technology', invest: 'Infrastructure',
    techLv: 'Tech Lv.{n}', infraLv: 'Infra Lv.{n}', capital: 'Capital', hub: 'Trade hub',
    tradeGain: 'both +{n}', tradeCd: 'trade cooldown {n} mo', hostile: 'fought within 2 yrs', noBorder: 'no border',
    truceUntil: 'truce to {m}/{y}', truceOk: 'Truce with {faction}: {n} months of non-aggression',
    truceNo: '{faction} refused the truce (half refunded)',
    tradeDone: 'Trade with {faction}: both gain +{n} reserve',
    aiTrade: '{by} traded with {partner} (+{n} each)', aiTruce: '{by} made a truce with {partner}',
    aiTruceNo: '{by} sued {partner} for peace and was refused',
    youTech: 'Researching technology (done in {n} months)', youInvest: 'Building infrastructure in {to} ({n} months)',
    techDone: '{by} reached Tech Lv.{n}', investDone: '{by} finished infrastructure in {to} (Lv.{n})',
    noHistory: 'No great events yet — history is happening.', cost: 'cost {n}', months: '{n} mo',
    needReserve: 'Not enough reserve', maxed: 'Max level', building: 'Building / researching',
    military: 'Military', airForce: 'Air force', navy: 'Navy', nukes: 'Warheads',
    buildAir: 'Raise air squadron', buildNavy: 'Raise fleet', researchNuke: 'Research nuclear weapon',
    airstrike: 'Airstrike', blockade: 'Blockade port', landing: 'Amphibious landing', nukeLaunch: 'Nuclear strike',
    modeHintAir: 'Airstrike mode: tap an enemy land within range (3 hops)', modeHintBlockade: 'Blockade mode: tap an enemy coastal land',
    modeHintLanding: 'Landing mode: select your coastal land, then tap a coastal target 2–3 hops away',
    modeHintNuke: 'Nuclear mode: tap an enemy land (severe diplomatic fallout)',
    coastal: 'Coastal', inland: 'Inland (no navy)', radiated: 'Radiation zone', blockaded: 'Blockaded',
    airDone: '{by} air squadron ready ({n} total)', navyDone: '{by} fleet ready ({n} total)',
    nukeDone: '{by} completed a nuclear weapon ({n} in stock)',
    buildStarted: '{what} started (done in {n} months)',
    airstrikeDone: '{by} bombed {to}: garrison -{n}', airstrikeIntercepted: '{by} airstrike on {to} intercepted by air defence',
    blockadeDone: '{by} blockaded {to} port ({n} months)',
    landingDone: '{by} landed in {to}', landingRepelled: '{by} landing at {to} repelled',
    nukeDoneLog: '{by} launched a nuclear strike on {to}!',
    cooldown: 'cooldown {n} mo', techReq: 'needs Tech Lv.{n}',
    defeatTitle: 'Your Power Has Fallen', defeatText: '{faction} has lost all its territory. Keep spectating this history, or take over a surviving power?',
    spectate: 'Keep spectating', switchTo: 'Take over a power', alivePowers: 'Surviving powers',
    depressionChip: 'Great Depression: {phase}', worldWarChip: '{name} under way ({n} belligerents)',
    phaseWarning: 'warning', phaseCrash: 'crash', phaseRecovery: 'recovery',
    participants: 'Belligerents',
    panelTitle: 'Status', panelTab: 'Status', closePanel: 'Hide ›',
    diplomacy: 'Diplomacy', myAllies: 'My alliances', noAllies: 'No alliances yet',
    ally: 'Ally', breakAlliance: 'Break alliance', tradeWar: 'Trade war', techWar: 'Tech war',
    relSelf: 'You', relAlly: 'Allied', relTruce: 'Truce', relWar: 'At war', relNeutral: 'Neutral',
    eraPeace: 'Peacetime', eraWar: 'Wartime',
    diploPick: 'Pick a target power, then choose a diplomatic action',
    allyDone: 'Alliance formed with {faction}!', allyBroken: 'Alliance with {faction} broken',
    allyFail: '{faction} refused the alliance', diploFail: 'Diplomatic action failed',
    tradeWarDone: 'Trade war launched against {faction}', techWarDone: 'Tech war launched against {faction}',
    aiAlly: '{by} allied with {partner}', aiAllyBreak: '{by} broke its alliance with {partner}',
    aiTradeWar: '{by} launched a trade war on {partner}', aiTechWar: '{by} launched a tech war on {partner}',
    peaceTitle: 'World Peace', peaceText: 'The guns fall silent and peace comes to the world — {faction} witnessed this moment.',
    peaceProgress: 'Peace {months}/{need}mo · {contribution}/{needContribution} · #{rank}',
    nukeWarn: '☢ NUCLEAR LAUNCH WARNING',
    ttRelation: 'Relation to you', ttEra: 'World situation', ttAllies: 'Allies',
    eventDesc: 'History turns a page, and the world order shifts.',
    rulesBody: [
      'Real time: time flows continuously, one game month is about 2.5 seconds at 1x; pause (or press Space) or run at 0.5x/1x/2x/3x. Battles fill the whole screen: the map is full-bleed with floating UI — a large date at top left, great events announced in large type at bottom left, speed and zoom controls along the bottom. There is no end-turn button — income arrives monthly and AI nations trade, invest, arm and attack simultaneously. Your actions cost resources and take time: attacking again from the same land cools down for 2 months, infrastructure takes 3 months to build, technology 4 months to research. Hold 60% of territories (43/71) to win at once; at the end of 2045 the power with most territory wins.',
      'Basics: reinforce (reserve becomes garrison), attack adjacent lands (leave 1 troop behind); trade (pay 2, bordering powers that have not fought in 2 years both gain up to +10, same pair cools down 36 months, max 2 trades a year); infrastructure (pay 8, +1 yearly income forever, max 3 levels); technology (pay 10, +4% attack and defence, max 5 levels); truce (pay 4, 36 months of non-aggression, half refunded if refused).',
      'Air force: pay 12 and wait 3 months per squadron (max 6). Airstrikes hit non-adjacent enemy lands within 3 hops, cutting garrisons and infrastructure; stronger enemy technology and air force raise interception odds and may down a squadron. Navy: pay 14 and wait 4 months per fleet (max 5, needs a coastal land). Blockade an enemy coastal land for 6 months (its income drops to zero) or support an amphibious landing 2–3 hops away with a combat bonus; inland lands cannot use navies. Nuclear weapons: at Tech Lv.3, pay 32 and research 12 months per warhead (max 3 stocked, 12-month launch cooldown). A strike devastates the target garrison and infrastructure and leaves a 24-month radiation zone (no income, weak defence), but brings global hostility and 12 months of sanctions (-15% income), and AI powers will target the attacker.',
      'Defeat and spectating: any power losing all territory is announced at once as defeated, naming who destroyed it. If you fall, choose to keep spectating (time continues, speed controls still work, watch the AI finish) or take over a surviving power.',
      'Great Depression: at a random moment it erupts among the capitalist nations — defined here as the United States, European Union, Japan, India, Brazil, Canada, the United Kingdom, South Korea, Australia, Indonesia and Turkey (market-led economies). China, Russia and the African Union do not erupt directly, but recent trade partners of capitalist nations suffer contagion. Phases: warning (3 months), crash (12 months: income and trade plunge, combat -15%), recovery (6 months).',
      'World wars: when at least 8 original powers are fighting each other, the Third World War is declared; later eruptions become the Fourth, Fifth and so on. Banners list the belligerents, and the end is announced and chronicled. Sparks: border clashes, friendly fire, blockades and assassinations generate named incidents; when they ignite wars, world wars, uprisings or depressions, banners and the chronicle name the spark. Named battles, fallen capitals, trade hubs changing hands and truces also enter the chronicle.',
      'Uprisings and civil war: newly occupied, weakly garrisoned, depression-hit, war-weary or irradiated lands may rise up; rebels seize one to several lands and form their own army. After standing 12 months, holding 3+ lands, or outliving their origin power, they proclaim a new state (such as a People\'s Republic or Free Republic), join diplomacy, trade and war under AI control — and you may take them over after a defeat. The origin power can crush the rebellion to reclaim its land.',
      'AI personalities (14 powers): China opposes war and guards its homeland (rarely attacks, retaliates hard, favours trade and diplomacy); Japan is militarist and expansionist (aggressive, arms first); the United States intervenes globally (targets the strongest and nuclear attackers); Russia expands for security with deep defence; the EU puts diplomacy and trade first; India is non-aligned and regionally defensive; Brazil develops peacefully; the African Union cooperates regionally and integrates Africa first; Canada is a peaceful alliance with multilateral diplomacy; the United Kingdom is a maritime alliance built on global finance; Turkey expands regionally while hedging both ways; South Korea relies on peninsula defence and alliance deterrence; Indonesia is maritime and non-aligned, a regional hub; Australia guards the South Pacific gateway through alliance defence. Personality shapes attack thresholds, arms-versus-economy spending, diplomacy, trade and nuclear willingness. Five difficulties scale AI income and pace. Drag to pan (with inertia), scroll to zoom around the cursor, or pinch; small lands reveal their names as you zoom in, and hovering any land shows that power\'s profile (territory, troops, personality, relation to you). Sea lanes link Alaska–Siberia, Brazil–West Africa and the Pacific islands; active fronts carry a ⚔ marker, navies sail blue routes, air forces fly sky-blue arcs, and land attacks are white curved arrows.',
      'Status panel: military, domestic and diplomacy controls live in the right-hand floating panel. Tap one of your own lands, or move the mouse to the very right edge, and it slides out; move away for more than 7 seconds and it slides back (re-entering resets the timer, and using the panel never hides it). On phones, tap your own land or the Status tab on the right edge to open it, and tap outside or the Hide button to close.',
      'Alliances and peacetime: in the diplomacy section, ally with a target power (pay 3, only 1 if refused, max 3 allies each; allies never attack each other, earn richer trade even across seas, and may send reinforcements when an ally is attacked), break an alliance (they hold a grudge and trade is barred for two years), launch a trade war (pay 6 to cut their income for 12 months, strongest in peacetime) or a tech war (pay 8; success slows their research and speeds yours, failure exposes you). After a world war or a long quiet spell, a peacetime of 1–6 years may begin (shown beside the date): great powers mostly stop fighting, trade flourishes and uprisings subside — the moment for trade wars, tech wars and alliances. Peace victory: if peacetime lasts 48 months with no great-power wars or fallen powers, and you rank in the top 4 with 36 peace-contribution points (trade, alliances, truces, technology, infrastructure, trade/tech wars), you win by World Peace — the chip at top left tracks progress; idling earns no contribution and cannot win. Uprisings grow far likelier in wartime, above all on multi-front wars, front lines and newly occupied lands.',
    ],
  },
};
const w = (key, vars) => {
  let s = (L[getLang()] && L[getLang()][key]) || L.zh[key] || key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split('{' + k + '}').join(String(v));
  return s;
};
const fname = (id) => {
  if (id === NEUTRAL) return w('neutral');
  const info = (state && factionInfo(state, id)) || FACTION_BY_ID[id];
  return info ? (getLang() === 'en' ? info.en : info.zh) : id;
};
const tname = (id) => getLang() === 'en' ? TERRITORY_BY_ID[id].en : TERRITORY_BY_ID[id].zh;
const fcolor = (id) => {
  if (id === NEUTRAL) return NEUTRAL_COLOR;
  const info = (state && factionInfo(state, id)) || FACTION_BY_ID[id];
  return info ? info.color : NEUTRAL_COLOR;
};
const evName = (ev) => getLang() === 'en' ? ev.en : ev.zh;
const dateStr = (year, month) => w('date', { y: year, m: month });

let hooks = { showView: () => {}, toast: () => {} };
let state = null;
let selected = null;
let attackTarget = null;
let mode = null; // null | air | blockade | landing | nuke
let paused = false;
let speed = 1;
let clockTimer = null;
let lastTickAt = 0;
let showHistory = false;
let logLines = []; // {render: () => string, major, date}
let view = { cx: 500, cy: 270, k: 1 }; // 地图中心（地图坐标）+ 缩放倍率
let diploTarget = null; // 外交区选中的目标势力
let panelOpen = false;
let panelHover = false;
let panelHideTimer = null;
let panelLog = []; // {t, what} 状态条开/缩计时日志（实测用）
let eventQueue = []; // 左下大字事件队列
let lastAidLogTick = -999; // allianceAid 战报限频（不进大字队列）
let eventBusy = false;
let prevOwners = {}; // 领土易主发光扩散检测
let tooltipTerr = null;
let pickFaction = 'china';
let pickLevel = 2;
let MAP = null;
let defeatModalOpen = false;
let gameOverShown = false;
let reviewSeq = 0; // 终局评析请求序号：新局/再来一局递增，旧请求结果作废
let animChain = Promise.resolve();
let animBacklog = 0;
let bannerQueue = [];
let bannerBusy = false;
let lastSoundAt = 0;
async function ensureMap() {
  if (!MAP) MAP = await import('./world-map-data.js?v=20261226e');
  return MAP;
}
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const labelOf = (id) => (MAP && MAP.WORLD_LABELS[id]) || [TERRITORY_BY_ID[id].cx, TERRITORY_BY_ID[id].cy];
const areaOf = (id) => (MAP && MAP.WORLD_AREAS && MAP.WORLD_AREAS[id]) || 100;
function playSound(name, major) {
  const now = performance.now();
  if (now - lastSoundAt < (major ? 300 : 450)) return; // 音效不叠打
  lastSoundAt = now;
  sound.play(name);
}

function injectStyle() {
  if (document.getElementById('world-extra-style')) return;
  const st = document.createElement('style');
  st.id = 'world-extra-style';
  st.textContent = `
  .world-review{margin-top:14px;text-align:left;border-top:1px solid rgba(232,189,106,.35);
    padding-top:10px}
  .world-review-head{font-size:13px;font-weight:900;color:#e8bd6a;letter-spacing:.18em;
    margin-bottom:6px}
  .world-review-text{margin:0;font-size:14px;line-height:1.7;color:#f5e3b8;
    max-height:190px;overflow-y:auto;overflow-wrap:anywhere;padding-right:4px}
  .world-review-note{margin:0 0 4px;font-size:12.5px;color:#cbb27a}
  .world-review-loading{color:#cbb27a}
  .world-review-loading::after{content:'';animation:worldDots 1.2s steps(4) infinite}
  @keyframes worldDots{0%{content:''}25%{content:'.'}50%{content:'..'}75%{content:'...'}}
  .world-review-retry{margin-top:8px}
  @media (prefers-reduced-motion:reduce){.world-review-loading::after{animation:none;content:'…'}}
  @media (max-width:560px){
    .world-over-card{padding:18px 16px;max-width:94vw}
    .world-over-card .world-rank{max-height:34dvh;overflow-y:auto}
    .world-review-text{max-height:26dvh;font-size:13.5px}
  }
  `;
  document.head.appendChild(st);
}

// ---------- 新逻辑字段防御式读取（结盟/和平期/冲突，整合阶段对齐） ----------
const pairKeyOf = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
function alliancesOf(id) {
  const all = state && state.alliances;
  if (!all || typeof all !== 'object') return [];
  const list = all[id];
  return Array.isArray(list) ? list.filter((x) => x && x !== id) : [];
}
function isAllied(a, b) {
  return alliancesOf(a).includes(b) || alliancesOf(b).includes(a);
}
/** 关系：self/ally/truce/war/neutral。shared 导出 relationBetween 时优先，
 *  否则本地按 alliances/truces/conflicts/hostility 推导。 */
function relationOf(a, b) {
  if (!a || !b) return 'neutral';
  if (a === b) return 'self';
  if (typeof WorldShared.relationBetween === 'function') {
    try {
      const r = WorldShared.relationBetween(state, a, b);
      if (['self', 'ally', 'truce', 'war', 'neutral'].includes(r)) return r;
    } catch (e) { /* 落回本地推导 */ }
  }
  if (isAllied(a, b)) return 'ally';
  if (truceActive(state, a, b)) return 'truce';
  const conflicts = Array.isArray(state.conflicts) ? state.conflicts : [];
  if (conflicts.some((c) => c && ((c.a === a && c.b === b) || (c.a === b && c.b === a)))) return 'war';
  if (recentlyHostile(state, a, b)) return 'war';
  return 'neutral';
}
const relLabel = (rel) => w('rel' + rel[0].toUpperCase() + rel.slice(1));
/** 世界时期：state.era={kind:'peace'|'war',sinceTick,untilTick}，缺失时按
 *  世界大战/近期交战推导战争期，否则和平期。 */
function eraOf() {
  const era = state && state.era;
  if (era && (era.kind === 'peace' || era.kind === 'war')) return era;
  if (state && state.worldWar) return { kind: 'war', sinceTick: state.worldWar.sinceTick };
  const wars = (state && state.wars) || {};
  const recent = Object.values(wars).some((t) => typeof t === 'number' && state.tick - t <= 6);
  return { kind: recent ? 'war' : 'peace' };
}
const bigDateStr = () => `${state.year}.${String(state.month + 1).padStart(2, '0')}`;
const tickDateStr = (tick) => `${2026 + Math.floor(tick / 12)}.${String((tick % 12) + 1).padStart(2, '0')}`;

export function initWorld(h) {
  hooks = h;
  injectStyle();
  document.addEventListener('keydown', (e) => {
    if (!state || !document.body.classList.contains('world-fs')) return;
    const viewEl = document.getElementById('view-world');
    if (!viewEl || !viewEl.classList.contains('active')) return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.code === 'Space') {
      e.preventDefault();
      paused = !paused; lastTickAt = performance.now(); updateClockBar();
    } else if (e.key === 'Escape') {
      closePanel('esc'); hideTooltip();
    }
  });
  window.addEventListener('resize', () => { if (state) requestApplyView(); });
  renderSetup();
  onLangChange(() => { if (state) renderGame(); else renderSetup(); });
  // 调试/验证钩子（本地截图与协调者线上复测用，显式调用才有副作用）：
  // start(faction,level,seed) 开局；tick(n) 推进 n 个月；setSpeed(0|1|2|3)
  // 0=暂停；act(action) 玩家动作；forceDepression()/forceUprising(terrId)/
  // forceWorldWar() 按真实规则触发大事件；grant({air,navy,nukes,reserves,tech})
  // 给玩家发装备；defeatPlayer() 构造玩家战败（领地转给最强 AI 后走真实
  // 战败登记与选择弹窗）；spectate()/switchTo(id) 旁观/换势力；state() 读状态。
  window.__world = {
    state: () => state,
    act: (a) => playerAction(a),
    setState: (s) => { state = s; renderGame(); },
    start: async (faction, level, seed) => {
      await ensureMap();
      startGame(faction || 'china', level || 2, seed || 42);
      return state;
    },
    tick: (n) => { for (let i = 0; i < (n || 1); i++) advanceOneMonth(); return state; },
    setSpeed: (n) => { if (n === 0) paused = true; else { paused = false; speed = n; } lastTickAt = performance.now(); updateClockBar(); },
    // 沙盘大改调试钩子：状态条开/缩与计时日志、大字事件、冲突标识、特效帧、视图
    panel: () => ({ open: panelOpen, hover: panelHover, log: panelLog.slice() }),
    openPanel: () => openPanel('debug'),
    closePanel: () => closePanel('debug'),
    bigEvent: (title, desc, range) => queueBigEvent({ title, desc, range }),
    setConflicts: (list) => { state.conflicts = list; updateConflicts(); },
    setAlliances: (obj) => { state.alliances = obj; updateDynamic(); },
    setEra: (era) => { state.era = era; updateDynamic(); },
    fx: (ev) => queueAnimation(ev),
    view: () => ({ ...view }),
    setView: (v) => { Object.assign(view, v); settleZoom(); },
    tooltip: (terrId, x, y) => showTooltip(terrId, x || innerWidth / 2, y || innerHeight / 2),
    paused: () => paused,
    speed: () => speed,
    forceDepression: () => {
      const r = triggerDepression(state);
      if (r.ok) { state = r.state; processReports([{ kind: 'depression', ...r.event, by: r.event.actor }]); updateDynamic(); }
      return r.ok;
    },
    forceUprising: (terrId) => {
      const r = triggerUprising(state, terrId);
      if (r.ok) { state = r.state; processReports([{ kind: 'uprising', ...r.event, by: r.event.actor }]); updateDynamic(); maybeDefeatChoice(); }
      return r.ok;
    },
    forceWorldWar: () => {
      const r = forceWorldWar(state);
      if (r.ok) { state = r.state; processReports([{ kind: 'worldwar', ...r.event, by: r.event.actor }]); updateDynamic(); }
      return r.ok;
    },
    grant: (g = {}) => {
      const me = state.player;
      if (g.air != null) state.air[me] = g.air;
      if (g.navy != null) state.navy[me] = g.navy;
      if (g.nukes != null) state.nukes[me] = g.nukes;
      if (g.reserves != null) state.reserves[me] = g.reserves;
      if (g.tech != null) state.tech[me] = g.tech;
      state.cooldowns = {};
      updateDynamic();
      return state;
    },
    defeatPlayer: () => {
      const me = state.player;
      const strongest = aliveFactions(state).filter((f) => f.id !== me)
        .sort((a, b) => territoriesOf(state, b.id).length - territoriesOf(state, a.id).length)[0];
      if (!strongest) return false;
      const myIds = territoriesOf(state, me).slice();
      state.owners = { ...state.owners };
      for (const id of myIds) state.owners[id] = strongest.id;
      state.playerDefeated = true;
      if (!state.defeated[me]) {
        state.defeated[me] = { tick: state.tick, year: state.year, month: state.month + 1, by: strongest.id };
        const ev = { kind: 'defeat', zh: `${fname(me)}战败（被${fname(strongest.id)}所灭）`,
          en: `${factionInfo(state, me).en} Defeated (by ${factionInfo(state, strongest.id).en})` };
        state.eventHistory.push({ year: state.year, month: state.month + 1, tick: state.tick, ...ev });
        pushLog(() => evName(ev), true);
        queueBanner(evName(ev));
      }
      updateDynamic();
      maybeDefeatChoice();
      return true;
    },
    spectate: () => { closeDefeatModal(); state = startSpectating(state); updateDynamic(); },
    switchTo: (id) => {
      const r = switchPlayer(state, id);
      if (r.ok) { state = r.state; closeDefeatModal(); selected = territoriesOf(state, id)[0] || null; renderGame(); }
      return r.ok;
    },
  };
}

export function openWorld() {
  hooks.showView('world');
  if (state) document.body.classList.add('world-fs');
  ensureMap().catch(() => {});
  if (!state) renderSetup();
  else if (!MAP) ensureMap().then(() => renderGame()).catch(() => {});
  lastTickAt = performance.now();
}

function startGame(faction, level, seed) {
  state = createWorldGame({ player: faction, level, seed });
  selected = territoriesOf(state, state.player)[0] || null;
  attackTarget = null; mode = null; logLines = []; showHistory = false;
  paused = false; speed = 1; defeatModalOpen = false; gameOverShown = false;
  reviewSeq += 1; // 上一局评析请求作废
  bannerQueue = []; lastAidLogTick = -999; view = { cx: 500, cy: 270, k: 1 };
  diploTarget = null; eventQueue = []; prevOwners = { ...state.owners };
  // 竖屏手机：初始视角放大并聚焦玩家首都，避免全图缩成一条
  if (innerHeight > innerWidth * 1.15) {
    const cap = TERRITORIES.find((x) => x.owner === faction && x.capital)
      || TERRITORIES.find((x) => x.owner === faction);
    if (cap) { const [lx, ly] = labelOf(cap.id); view = { cx: lx, cy: ly, k: 1.55 }; }
  }
  renderGame();
  startClock();
}

function factionCards() {
  return FACTIONS.map((f) => {
    const lands = TERRITORIES.filter((x) => x.owner === f.id);
    const troops = lands.reduce((s, x) => s + x.troops, 0);
    const pers = PERSONALITIES[f.id];
    return `<button class="world-faction ${pickFaction === f.id ? 'active' : ''}" data-faction="${f.id}" style="--fc:${f.color}">
      <span class="world-faction-name">${esc(getLang() === 'en' ? f.en : f.zh)}</span>
      <span class="world-faction-meta">${w('startLands')} ${lands.length} · ${w('troops')} ${troops}</span>
      <span class="world-faction-trait">${esc(getLang() === 'en' ? f.traitEn : f.traitZh)}</span>
      <span class="world-faction-personality">${w('personality')}：${esc(getLang() === 'en' ? pers.labelEn : pers.labelZh)}</span>
      <span class="world-faction-trait">${esc(getLang() === 'en' ? pers.descEn : pers.descZh)}</span>
    </button>`;
  }).join('');
}
function rulesHtml() {
  return w('rulesBody').map((p) => `<p>${esc(p)}</p>`).join('');
}

function renderSetup() {
  document.body.classList.remove('world-fs');
  closePanel('setup', true);
  const root = $('#world-root');
  if (!root) return;
  root.innerHTML = `
    <div class="world-head">
      <button class="btn small" id="world-back">${w('back')}</button>
      <h2>${w('title')}</h2>
      <button class="btn small ghost" id="world-rules-btn">${w('rules')}</button>
    </div>
    <p class="world-sub">${w('sub')}</p>
    <h3 class="world-h3">${w('pickFaction')}</h3>
    <div class="world-factions">${factionCards()}</div>
    <h3 class="world-h3">${w('difficulty')}</h3>
    <div class="world-levels">${[1, 2, 3, 4, 5].map((lv) =>
      `<button class="btn ${pickLevel === lv ? 'primary' : ''}" data-level="${lv}">${t('level.' + lv)}</button>`).join('')}</div>
    <div class="world-start-row"><button class="btn primary world-start" id="world-start">${w('start')}</button></div>
    <div id="world-rules" class="world-rules" hidden>${rulesHtml()}</div>`;
  $('#world-back').addEventListener('click', () => hooks.showView('home'));
  $('#world-rules-btn').addEventListener('click', () => {
    const el = $('#world-rules'); el.hidden = !el.hidden; sound.play('select');
  });
  root.querySelectorAll('[data-faction]').forEach((b) => b.addEventListener('click', () => {
    pickFaction = b.dataset.faction; sound.play('select'); renderSetup();
  }));
  root.querySelectorAll('[data-level]').forEach((b) => b.addEventListener('click', () => {
    pickLevel = Number(b.dataset.level); sound.play('select'); renderSetup();
  }));
  $('#world-start').addEventListener('click', async () => {
    sound.playClip('pk');
    await ensureMap();
    robotEvent('happy');
    startGame(pickFaction, pickLevel, Date.now() % 2147483647);
  });
}

function markerOf(id) {
  const terr = TERRITORY_BY_ID[id];
  let m = terr.capital ? '⚑' : '';
  if (state.radiation[id] != null && state.tick <= state.radiation[id]) m += '☢';
  if (state.blockades[id] && state.tick <= state.blockades[id].untilTick) m += '⚓';
  return m;
}
function modeTargets() {
  const targets = new Set();
  if (!state || state.spectating) return targets;
  const me = state.player;
  const mine = territoriesOf(state, me);
  for (const terr of TERRITORIES) {
    const owner = state.owners[terr.id];
    if (owner === me) continue;
    if (mode === 'air' && mine.some((id) => terrDistance(id, terr.id, AIR_RANGE) <= AIR_RANGE)) targets.add(terr.id);
    if (mode === 'blockade' && owner !== NEUTRAL && isCoastal(terr.id)) targets.add(terr.id);
    if (mode === 'nuke' && owner !== NEUTRAL) targets.add(terr.id);
    if (mode === 'landing' && selected && state.owners[selected] === me && isCoastal(selected)
      && isCoastal(terr.id)) {
      const d = terrDistance(selected, terr.id, 3);
      if (d >= 2 && d <= 3) targets.add(terr.id);
    }
  }
  return targets;
}
function mapSvg() {
  const targets = modeTargets();
  const polys = TERRITORIES.map((terr) => {
    const owner = state.owners[terr.id];
    const label = labelOf(terr.id);
    const area = areaOf(terr.id);
    const tier = area < 18 ? 'tiny' : area < 42 ? 'small' : '';
    const d = MAP && MAP.WORLD_PATHS[terr.id];
    const shape = d
      ? `<path class="terr-glow" d="${d}" /><path class="terr-shape" data-shape="${terr.id}" d="${d}" />`
      : `<polygon class="terr-glow" points="${terr.poly}" /><polygon class="terr-shape" data-shape="${terr.id}" points="${terr.poly}" />`;
    const hit = area < 80
      ? `<circle class="world-hit" cx="${label[0]}" cy="${label[1]}" r="16" />` : '';
    const canHit = !mode && selected && owner !== state.player
      && state.owners[selected] === state.player && ADJACENCY[selected].includes(terr.id);
    return `<g class="world-terr ${tier} ${owner === NEUTRAL ? 'neutral' : ''} ${selected === terr.id ? 'sel' : ''} ${attackTarget === terr.id ? 'target' : ''} ${canHit || targets.has(terr.id) ? 'hittable' : ''}" data-terr="${terr.id}" style="--oc:${fcolor(owner)}">
      ${shape}${hit}
      <circle class="world-city-dot" cx="${label[0]}" cy="${label[1] - 14}" r="1.7" />
      <text class="world-fx-text" data-marker="${terr.id}" font-size="11" x="${label[0] + 14}" y="${label[1] - 10}">${markerOf(terr.id)}</text>
      <text class="world-terr-name" x="${label[0]}" y="${label[1] - 3}">${esc(tname(terr.id))}</text>
      <text class="world-terr-troops" data-troops="${terr.id}" x="${label[0]}" y="${label[1] + 13}">${state.troops[terr.id]}</text>
    </g>`;
  }).join('');
  // 平移/缩放走外层 div 的 CSS transform（合成层），SVG 本体只在缩放
  // 稳定后重栅格化，拖拽不逐帧重绘 71 块领地路径。
  return `<div id="world-pan"><svg id="world-map" viewBox="0 0 1000 540"
    preserveAspectRatio="xMidYMid meet" role="img" aria-label="${w('title')}">
      ${polys}
      <g id="world-conflicts" pointer-events="none"></g>
      <g id="world-fx" pointer-events="none"></g>
  </svg></div>`;
}

function rankingHtml() {
  const rows = allFactions(state).map((f) => ({
    f, n: territoriesOf(state, f.id).length, troops: totalTroops(state, f.id),
  })).sort((a, b) => b.n - a.n || b.troops - a.troops);
  return rows.map((r) => `<div class="world-rank-row ${r.f.id === state.player && !state.spectating ? 'me' : ''}">
    <span class="world-dot" style="background:${r.f.color}"></span>
    <span class="world-rank-name">${esc(fname(r.f.id))}${r.f.id === state.player && !state.spectating ? ' ★' : ''}${r.n === 0 ? ` · ${w('defeatedTag')}` : ''}</span>
    <span>${r.n} ${w('lands')} · ${r.troops}</span></div>`).join('');
}

function actionsHtml() {
  const me = state.player;
  const reserve = Math.floor(state.reserves[me]);
  const techLv = state.tech[me] || 0;
  const dis = state.spectating || state.phase !== 'playing';
  const pendingTech = state.pending.filter((p) => p.faction === me && p.kind === 'tech').length;
  const allies = alliancesOf(me).filter((id) => territoriesOf(state, id).length > 0);
  const alive = aliveFactions(state).filter((f) => f.id !== me);
  if (!diploTarget || !alive.some((f) => f.id === diploTarget)) {
    diploTarget = (alive[0] && alive[0].id) || null;
  }
  const rows = alive.map((f) => {
    const rel = relationOf(me, f.id);
    return `<button class="world-diplo-row ${diploTarget === f.id ? 'active' : ''}" data-diplo="${f.id}">
      <span class="world-dot" style="background:${f.color};color:${f.color}"></span>
      <span class="world-rank-name">${esc(fname(f.id))}</span>
      <span class="world-act-note">${territoriesOf(state, f.id).length} ${w('lands')}</span>
      <span class="world-rel-tag ${rel}">${relLabel(rel)}</span>
    </button>`;
  }).join('');
  let targetBox = '';
  if (diploTarget) {
    const f = diploTarget;
    const rel = relationOf(me, f);
    const border = factionsBorder(state, me, f);
    const tradeOk = canTrade(state, me, f);
    const cd = state.tradeCd[pairKeyOf(me, f)];
    let note = '';
    if (rel === 'ally') note = relLabel('ally');
    else if (truceActive(state, me, f)) {
      const until = state.truces[pairKeyOf(me, f)];
      note = w('truceUntil', { y: 2026 + Math.floor(until / 12), m: (until % 12) + 1 });
    } else if (!border) note = w('noBorder');
    else if (recentlyHostile(state, me, f)) note = w('hostile');
    else if (cd != null && state.tick < cd) note = w('tradeCd', { n: cd - state.tick });
    else note = w('tradeGain', { n: tradeGain(state, me, f) });
    const truceOk = rel !== 'ally' && !truceActive(state, me, f) && reserve >= TRUCE_COST && !dis;
    targetBox = `<p class="world-act-note">${esc(fname(f))} · ${esc(note)}</p>
    <div class="world-diplo-btns">
      <button class="btn" data-trade="${f}" ${tradeOk && !dis ? '' : 'disabled'}>${w('trade')}（${w('cost', { n: TRADE_COST })}）</button>
      <button class="btn" data-truce="${f}" ${truceOk ? '' : 'disabled'}>${w('truce')}（${w('cost', { n: TRUCE_COST })}）</button>
      ${rel === 'ally'
        ? `<button class="btn" data-break-alliance="${f}" ${dis ? 'disabled' : ''}>${w('breakAlliance')}</button>`
        : `<button class="btn" data-ally="${f}" ${dis ? 'disabled' : ''}>${w('ally')}</button>`}
      <button class="btn" data-trade-war="${f}" ${dis || rel === 'ally' ? 'disabled' : ''}>${w('tradeWar')}</button>
      <button class="btn" data-tech-war="${f}" ${dis || rel === 'ally' ? 'disabled' : ''}>${w('techWar')}</button>
    </div>`;
  }
  return `<div class="world-actions">
    <h3 class="world-h3">${w('actions')}</h3>
    <div class="world-act-row">
      <span class="world-rank-name">${w('techLv', { n: techLv })}${pendingTech ? ` · ${w('building')}` : ''}</span>
      <button class="btn small" id="world-tech" ${reserve >= TECH_COST && techLv + pendingTech < TECH_MAX && !dis ? '' : 'disabled'}>
        ${w('tech')}（${techLv >= TECH_MAX ? w('maxed') : `${w('cost', { n: TECH_COST })} · ${w('months', { n: TECH_MONTHS })}`}）</button>
    </div>
    <h3 class="world-h3">${w('diplomacy')}</h3>
    <p class="world-allies-line">${w('myAllies')}${getLang() === 'en' ? ': ' : '：'}${allies.length
      ? `<b>${allies.map((id) => esc(fname(id))).join('、')}</b>` : w('noAllies')}</p>
    <p class="world-act-note">${w('diploPick')}</p>
    <div class="world-diplo-targets">${rows}</div>
    ${targetBox}
    <p class="world-act-note">${w('invest')} ${w('cost', { n: INVEST_COST })} · ${w('months', { n: INVEST_MONTHS })}</p>
  </div>`;
}

function militaryHtml() {
  const me = state.player;
  const reserve = Math.floor(state.reserves[me]);
  const dis = state.spectating || state.phase !== 'playing';
  const pend = (kind) => state.pending.filter((p) => p.faction === me && p.kind === kind);
  const pendNote = (kind) => pend(kind).length
    ? ` · ${w('building')} ${Math.min(...pend(kind).map((p) => p.readyTick - state.tick))} ${w('months', { n: '' }).trim()}` : '';
  const airCd = cooldownLeft(state, `${me}|air`);
  const navyCd = cooldownLeft(state, `${me}|navy`);
  const nukeCd = cooldownLeft(state, `${me}|nuke`);
  const hasCoast = territoriesOf(state, me).some((id) => isCoastal(id));
  const modeBtn = (m, label, enabled, note) =>
    `<button class="btn small ${mode === m ? 'active' : ''}" data-mode="${m}" ${enabled && !dis ? '' : 'disabled'}>${label}${note ? `（${note}）` : ''}</button>`;
  return `<div class="world-actions" id="world-military">
    <h3 class="world-h3">${w('military')}</h3>
    <div class="world-act-row"><span class="world-rank-name">✈ ${w('airForce')} × ${state.air[me] || 0}${pendNote('air')}</span>
      <button class="btn small" id="world-build-air" ${reserve >= AIR_COST && (state.air[me] || 0) + pend('air').length < AIR_MAX && !dis ? '' : 'disabled'}>${w('buildAir')}（${w('cost', { n: AIR_COST })} · ${w('months', { n: AIR_MONTHS })}）</button></div>
    <div class="world-act-row"><span class="world-rank-name">⚓ ${w('navy')} × ${state.navy[me] || 0}${pendNote('navy')}</span>
      <button class="btn small" id="world-build-navy" ${reserve >= NAVY_COST && hasCoast && (state.navy[me] || 0) + pend('navy').length < NAVY_MAX && !dis ? '' : 'disabled'}>${w('buildNavy')}（${w('cost', { n: NAVY_COST })} · ${w('months', { n: NAVY_MONTHS })}）</button></div>
    <div class="world-act-row"><span class="world-rank-name">☢ ${w('nukes')} × ${state.nukes[me] || 0}${pendNote('nuke')}</span>
      <button class="btn small" id="world-research-nuke" ${reserve >= NUKE_COST && (state.tech[me] || 0) >= NUKE_TECH_REQ && (state.nukes[me] || 0) + pend('nuke').length < NUKE_MAX && !pend('nuke').length && !dis ? '' : 'disabled'}>${w('researchNuke')}（${(state.tech[me] || 0) < NUKE_TECH_REQ ? w('techReq', { n: NUKE_TECH_REQ }) : `${w('cost', { n: NUKE_COST })} · ${w('months', { n: NUKE_MONTHS })}`}）</button></div>
    <div class="world-mode-row">
      ${modeBtn('air', `✈ ${w('airstrike')}`, (state.air[me] || 0) > 0 && !airCd, airCd ? w('cooldown', { n: airCd }) : '')}
      ${modeBtn('blockade', `⚓ ${w('blockade')}`, (state.navy[me] || 0) > 0 && !navyCd, navyCd ? w('cooldown', { n: navyCd }) : '')}
      ${modeBtn('landing', `⛴ ${w('landing')}`, (state.navy[me] || 0) > 0 && !navyCd, navyCd ? w('cooldown', { n: navyCd }) : '')}
      ${modeBtn('nuke', `☢ ${w('nukeLaunch')}`, (state.nukes[me] || 0) > 0 && !nukeCd, nukeCd ? w('cooldown', { n: nukeCd }) : '')}
    </div>
    ${mode ? `<p class="world-act-note">${w('modeHint' + mode[0].toUpperCase() + mode.slice(1))}</p>` : ''}
  </div>`;
}

function clockBarHtml() {
  return `<div class="world-controls" id="world-clock">
    <button class="world-glass-btn" id="world-pause">${paused ? w('resume') : w('pause')}</button>
    ${[0.5, 1, 2, 3].map((n) => `<button class="world-glass-btn world-speed-btn ${!paused && speed === n ? 'active' : ''}" data-speed="${n}">${w('speed', { n })}</button>`).join('')}
    <span class="sep"></span>
    <button class="world-glass-btn" id="world-zoom-out" aria-label="zoom out">${w('zoomOut')}</button>
    <button class="world-glass-btn" id="world-zoom-reset">${w('zoomReset')}</button>
    <button class="world-glass-btn" id="world-zoom-in" aria-label="zoom in">${w('zoomIn')}</button>
  </div>`;
}
function eraChipHtml() {
  const era = eraOf();
  return `<span class="world-era-chip ${era.kind === 'war' ? 'war' : ''}" id="world-era">${era.kind === 'war' ? w('eraWar') : w('eraPeace')}</span>`;
}
function statusChipsHtml() {
  const chips = [];
  if (eraOf().kind === 'peace' && !state.spectating) {
    try {
      const p = peaceVictoryProgress(state);
      chips.push(`<span class="world-chip" id="world-peace-progress">${w('peaceProgress', {
        months: Math.min(p.months, p.needMonths), need: p.needMonths,
        contribution: p.contribution, needContribution: p.needContribution, rank: p.rank,
      })}</span>`);
    } catch (e) { /* 旧 state 降级不显示 */ }
  }
  if (state.spectating) chips.push(`<span class="world-chip spectate">${w('spectating')}</span>`);
  if (state.depression) {
    const phase = state.depression.phase === 'warning' ? w('phaseWarning')
      : state.depression.phase === 'crash' ? w('phaseCrash') : w('phaseRecovery');
    chips.push(`<span class="world-chip">${w('depressionChip', { phase })}</span>`);
  }
  if (state.worldWar) {
    const name = getLang() === 'en'
      ? `${['', '', '', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh'][state.worldWar.n] || state.worldWar.n} World War`
      : `第${['', '', '', '三', '四', '五', '六', '七'][state.worldWar.n] || state.worldWar.n}次世界大战`;
    chips.push(`<span class="world-chip">${w('worldWarChip', { name, n: state.worldWar.participants.length })}</span>`);
  }
  return chips.join('');
}
function hudStatsHtml() {
  const me = state.player;
  return `<span>${w('reserve')} <b>${Math.floor(state.reserves[me])}</b></span>
    <span>${w('income')} <b>${incomeFor(state, me)}</b></span>
    <span>${w('lands')} <b>${territoriesOf(state, me).length}/${TERRITORIES.length}</b></span>
    <span>${w('troops')} <b>${totalTroops(state, me)}</b></span>`;
}
function miniLogHtml() {
  return logLines.slice(-3).reverse()
    .map((x) => `<div class="${x.major ? 'major' : ''}">${esc(x.date)} · ${esc(x.render())}</div>`).join('');
}

function selboxHtml() {
  const sel = selected ? TERRITORY_BY_ID[selected] : null;
  const selOwner = selected ? state.owners[selected] : null;
  const reserve = Math.floor(state.reserves[state.player]);
  const maxCommit = selected && attackTarget ? Math.max(1, state.troops[selected] - 1) : 1;
  const selInfra = selected ? (state.infra[selected] || 0) : 0;
  const dis = state.spectating || state.phase !== 'playing';
  const status = [];
  if (sel) {
    status.push(isCoastal(sel.id) ? w('coastal') : w('inland'));
    if (state.radiation[sel.id] != null && state.tick <= state.radiation[sel.id]) status.push(w('radiated'));
    if (state.blockades[sel.id] && state.tick <= state.blockades[sel.id].untilTick) status.push(w('blockaded'));
  }
  return `<div class="world-selbox" id="world-selbox">
    ${sel ? `<div class="world-sel-name">${esc(tname(sel.id))}${sel.capital ? ` ⚑ ${w('capital')}` : ''}${sel.hub ? ` · ${w('hub')}` : ''}</div>
      <div>${w('owner')}: <span style="color:${fcolor(selOwner)}">${esc(fname(selOwner))}</span> · ${w('garrison')}: ${state.troops[sel.id]} · ${w('terrIncome')}: ${sel.income + selInfra}${selInfra ? `（${w('infraLv', { n: selInfra })}）` : ''} · ${status.join(' · ')}</div>
      <p class="world-hint">${selOwner === state.player ? w('ownHint') : w('enemyHint')}</p>
      ${selOwner === state.player && !dis ? `<div class="world-reinforce">
        <span>${w('reinforce')}:</span>
        <button class="btn small" data-reinforce="1" ${reserve < 1 ? 'disabled' : ''}>+1</button>
        <button class="btn small" data-reinforce="5" ${reserve < 1 ? 'disabled' : ''}>+5</button>
        <button class="btn small" data-reinforce="all" ${reserve < 1 ? 'disabled' : ''}>+${reserve}</button>
        <button class="btn small" id="world-invest" ${reserve >= INVEST_COST && selInfra < INVEST_MAX ? '' : 'disabled'}>${w('invest')}（${selInfra >= INVEST_MAX ? w('maxed') : `${w('cost', { n: INVEST_COST })} · ${w('months', { n: INVEST_MONTHS })}`}）</button>
      </div>` : ''}`
    : `<p class="world-hint">${w('attackHint')}</p>`}
    ${attackTarget ? `<div class="world-attackbox">
      <div>${esc(tname(selected))} → <b>${esc(tname(attackTarget))}</b>（${esc(fname(state.owners[attackTarget]))} · ${state.troops[attackTarget]}）</div>
      <label>${w('commit')}: <b id="world-commit-val">${maxCommit}</b>
        <input type="range" id="world-commit" min="1" max="${maxCommit}" value="${maxCommit}">
      </label>
      <div class="world-attack-btns">
        <button class="btn primary" id="world-do-attack">${w('doAttack')}</button>
        <button class="btn" id="world-cancel-attack">${w('cancel')}</button>
      </div>
    </div>` : ''}
  </div>`;
}

function logHtml() {
  if (showHistory) {
    return `<ol class="world-history">${state.eventHistory.length
      ? state.eventHistory.slice().reverse().map((e) =>
        `<li>${dateStr(e.year, e.month || 1)} · ${esc(evName(e))}</li>`).join('')
      : `<li>${w('noHistory')}</li>`}</ol>`;
  }
  return `<ol class="world-log">${logLines.slice(-40).reverse()
    .map((x) => `<li class="${x.major ? 'major' : ''}">${esc(x.date)} · ${esc(x.render())}</li>`).join('')}</ol>`;
}

function renderGame() {
  const root = $('#world-root');
  if (!root || !state) return;
  document.body.classList.add('world-fs');
  const me = factionInfo(state, state.player);
  root.innerHTML = `
  <div class="world-stage" id="world-stage">
    <div class="world-map-wrap" id="world-map-wrap">
      ${mapSvg()}
      <div class="world-bigfaction" id="world-bigfaction" style="color:${me.color}">${esc(fname(state.player))}</div>
      <div class="world-flash" id="world-flash"></div>
    </div>
    <div class="world-hud-tl">
      <div class="world-hud-kicker">${w('title')}</div>
      <div class="world-bigdate" id="world-bigdate">${bigDateStr()}</div>
      <div class="world-hud-sub">
        <span id="world-hud-faction" style="color:${me.color}">${esc(fname(state.player))}</span>
        <span>· ${esc(t('level.' + state.level))}</span>
        ${eraChipHtml()}
        <span id="world-status-chips">${statusChipsHtml()}</span>
      </div>
      <span class="world-year-track"><span class="world-year-fill" id="world-year-fill" style="width:${Math.min(100, state.tick / 240 * 100)}%"></span></span>
      <div class="world-hud-stats" id="world-hud-stats">${hudStatsHtml()}</div>
    </div>
    <div class="world-hud-tr">
      <button class="world-glass-btn" id="world-rules-btn">${w('rules')}</button>
      <button class="world-glass-btn" id="world-change">${w('changeFaction')}</button>
      <button class="world-glass-btn" id="world-back">${w('back')}</button>
    </div>
    <div class="world-event" id="world-event" aria-live="polite">
      <div class="world-event-range" id="world-event-range"></div>
      <div class="world-event-title" id="world-event-title"></div>
      <div class="world-event-desc" id="world-event-desc"></div>
    </div>
    <div class="world-minilog" id="world-minilog">${miniLogHtml()}</div>
    ${clockBarHtml()}
    <div class="world-edge" id="world-edge"></div>
    <button class="world-panel-tab" id="world-panel-tab">${w('panelTab')}</button>
    <aside class="world-panel ${panelOpen ? 'open' : ''}" id="world-panel">
      <div class="world-panel-head">
        <h2>${w('panelTitle')} · ${esc(fname(state.player))}</h2>
        <button class="world-glass-btn" id="world-panel-close">${w('closePanel')}</button>
      </div>
      <div class="world-stats" id="world-stats">${statsHtml()}</div>
      <div id="world-selbox-wrap">${selboxHtml()}</div>
      <div id="world-panels">${militaryHtml()}${actionsHtml()}</div>
      <h3 class="world-h3" id="world-log-title">${showHistory ? w('history') : w('log')}
        <button class="btn small" id="world-history-btn">${showHistory ? w('log') : w('history')}</button></h3>
      <div id="world-log">${logHtml()}</div>
      <h3 class="world-h3">${w('rank')}</h3>
      <div class="world-rank" id="world-rank">${rankingHtml()}</div>
    </aside>
    <div class="world-tooltip" id="world-tooltip"></div>
    <div id="world-rules-slot"></div>
  </div>`;
  wireGame();
  applyView();
  updateConflicts();
}
function statsHtml() {
  const me = state.player;
  return `
    <div><b>${dateStr(state.year, state.month + 1)}</b> · ${eraOf().kind === 'war' ? w('eraWar') : w('eraPeace')}</div>
    <div>${w('reserve')}: <b>${Math.floor(state.reserves[me])}</b></div>
    <div>${w('income')}: <b>${incomeFor(state, me)}</b></div>
    <div>${w('lands')}: <b>${territoriesOf(state, me).length}/${TERRITORIES.length}</b></div>
    <div>${w('troops')}: <b>${totalTroops(state, me)}</b></div>
    <div>${w('techLv', { n: state.tech[me] || 0 })}</div>`;
}

function updateClockBar() {
  const el = $('#world-clock');
  if (el && state) { el.outerHTML = clockBarHtml(); wireClock(); }
}
function updateConflicts() {
  const layer = $('#world-conflicts');
  if (!layer || !state) return;
  const list = Array.isArray(state.conflicts) ? state.conflicts : [];
  const seen = new Map();
  const marks = [];
  for (const c of list) {
    if (!c || !TERRITORY_BY_ID[c.territoryId]) continue;
    const n = seen.get(c.territoryId) || 0;
    if (n >= 2) continue; // 同地最多两枚，避免叠成一团
    seen.set(c.territoryId, n + 1);
    marks.push({ ...c, slot: n });
    if (marks.length >= 14) break; // 全图上限，防混乱
  }
  layer.innerHTML = marks.map((c, i) => {
    const [x, y] = labelOf(c.territoryId);
    const dx = (c.slot - 0.5) * 22 + ((i % 3) - 1) * 4;
    return `<text class="world-conflict" data-conflict="${esc(c.a)}|${esc(c.b)}" x="${x + dx}" y="${y - 26}" style="animation-delay:${(i % 5) * 0.37}s">⚔</text>`;
  }).join('');
}
function updateDynamic() {
  if (!state || !$('#world-map')) return;
  const targets = modeTargets();
  document.querySelectorAll('#world-map .world-terr').forEach((g) => {
    const id = g.dataset.terr;
    const owner = state.owners[id];
    if (prevOwners[id] != null && prevOwners[id] !== owner) {
      g.classList.remove('just-captured');
      void g.getBBox;
      g.classList.add('just-captured');
      setTimeout(() => g.classList.remove('just-captured'), 1300);
    }
    prevOwners[id] = owner;
    g.style.setProperty('--oc', fcolor(owner));
    g.classList.toggle('neutral', owner === NEUTRAL);
    const troopsEl = g.querySelector('[data-troops]');
    if (troopsEl) troopsEl.textContent = state.troops[id];
    const marker = g.querySelector('[data-marker]');
    if (marker) marker.textContent = markerOf(id);
    g.classList.toggle('sel', selected === id);
    g.classList.toggle('target', attackTarget === id);
    const canHit = !mode && selected && owner !== state.player
      && state.owners[selected] === state.player && ADJACENCY[selected].includes(id);
    g.classList.toggle('hittable', !!(canHit || targets.has(id)));
  });
  const big = $('#world-bigdate'); if (big) big.textContent = bigDateStr();
  const era = $('#world-era');
  if (era) {
    const kind = eraOf().kind;
    era.textContent = kind === 'war' ? w('eraWar') : w('eraPeace');
    era.classList.toggle('war', kind === 'war');
  }
  const chips = $('#world-status-chips'); if (chips) chips.innerHTML = statusChipsHtml();
  const hudFaction = $('#world-hud-faction');
  if (hudFaction) { hudFaction.textContent = fname(state.player); hudFaction.style.color = fcolor(state.player); }
  const fill = $('#world-year-fill');
  if (fill) fill.style.width = `${Math.min(100, state.tick / 240 * 100)}%`;
  const bigF = $('#world-bigfaction');
  if (bigF) { bigF.textContent = fname(state.player); bigF.style.color = fcolor(state.player); }
  const hudStats = $('#world-hud-stats'); if (hudStats) hudStats.innerHTML = hudStatsHtml();
  const mini = $('#world-minilog'); if (mini) mini.innerHTML = miniLogHtml();
  const stats = $('#world-stats'); if (stats) stats.innerHTML = statsHtml();
  const commit = $('#world-commit');
  if (!commit || document.activeElement !== commit) {
    const selbox = $('#world-selbox');
    if (selbox) { selbox.outerHTML = selboxHtml(); wireSelbox(); }
  }
  const panel = $('#world-panel');
  const scrollTop = panel ? panel.scrollTop : 0;
  const panels = $('#world-panels');
  if (panels) { panels.innerHTML = militaryHtml() + actionsHtml(); wirePanels(); }
  if (panel) panel.scrollTop = scrollTop;
  const log = $('#world-log'); if (log) log.innerHTML = logHtml();
  const rank = $('#world-rank'); if (rank) rank.innerHTML = rankingHtml();
  updateConflicts();
  updateClockBar();
}

function pushLog(render, major) {
  logLines.push({ render, major: !!major, date: dateStr(state.year, state.month + 1) });
  if (logLines.length > 200) logLines = logLines.slice(-200);
  const mini = $('#world-minilog');
  if (mini) mini.innerHTML = miniLogHtml();
}
/** 左下历史事件大字：日期区间小字 + 大字事件名 + 小字说明，队列逐个
 *  渐入—停留—渐出，绝不叠放；队列过长时丢最旧的非关键事件。 */
function queueBigEvent({ title, desc, range, holdMs }) {
  if (!title) return;
  eventQueue.push({ title, desc: desc || w('eventDesc'), range: range || bigDateStr(), holdMs: holdMs || 3400 });
  if (eventQueue.length > 4) eventQueue.splice(0, eventQueue.length - 4);
  if (!eventBusy) void drainBigEvents();
}
async function drainBigEvents() {
  eventBusy = true;
  while (eventQueue.length) {
    const el = $('#world-event');
    if (!el) break;
    const ev = eventQueue.shift();
    $('#world-event-range').textContent = ev.range;
    $('#world-event-title').textContent = ev.title;
    $('#world-event-desc').textContent = ev.desc;
    el.classList.add('show');
    await sleep(ev.holdMs);
    el.classList.remove('show');
    await sleep(600);
  }
  eventBusy = false;
}
function queueBanner(text) { queueBigEvent({ title: text }); }

// ---------- 动画层 ----------
const SVGNS = 'http://www.w3.org/2000/svg';
function fxEl(tag, attrs) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
  return el;
}
function arcPath(a, b, lift) {
  const mx = (a[0] + b[0]) / 2; const my = (a[1] + b[1]) / 2;
  const dx = b[0] - a[0]; const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  const cx = mx - (dy / len) * len * (lift || 0.18);
  const cy = Math.max(24, my + (dx / len) * len * (lift || 0.18) - len * 0.08);
  return { d: `M${a[0]} ${a[1]} Q${cx} ${cy} ${b[0]} ${b[1]}`, cx, cy };
}
function quadPoint(a, c, b, t) {
  const u = 1 - t;
  return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0],
          u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]];
}
function travelDots(fx, fromId, toId, { color, count, dur, r, reverse, lift }) {
  const a = labelOf(fromId); const b = labelOf(toId);
  const { d, cx, cy } = arcPath(a, b, lift);
  const path = fxEl('path', { d, fill: 'none', stroke: color, 'stroke-width': 2.2, 'stroke-dasharray': '6 5', opacity: 0.9 });
  fx.appendChild(path);
  const dots = [];
  for (let i = 0; i < count; i++) {
    const dot = fxEl('circle', { r: r || 3.4, fill: color, stroke: 'rgba(0,0,0,.6)', 'stroke-width': 0.8 });
    fx.appendChild(dot); dots.push(dot);
  }
  const t0 = performance.now();
  return new Promise((resolve) => {
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur);
      dots.forEach((dot, i) => {
        let tt = Math.max(0, Math.min(1, t * 1.25 - i * 0.06));
        if (reverse) tt = 1 - tt;
        const [x, y] = quadPoint(a, [cx, cy], b, tt);
        dot.setAttribute('cx', x); dot.setAttribute('cy', y);
        dot.setAttribute('opacity', tt <= 0 || tt >= 1 ? 0.25 : 1);
      });
      if (t < 1) requestAnimationFrame(step);
      else { path.remove(); dots.forEach((d2) => d2.remove()); resolve(); }
    };
    requestAnimationFrame(step);
  });
}
const SHIP_PATH = 'M-14 4 L14 4 L9 10 L-9 10 Z M-6 4 L-6 -3 L4 -3 L4 4 M0 -3 L0 -9 L7 -9';
const PLANE_PATH = 'M14 0 L3 -3 L-2 -11 L-6 -11 L-4 -3 L-11 -3 L-14 -7 L-15 0 L-14 7 L-11 3 L-4 3 L-6 11 L-2 11 L3 3 Z';
const MISSILE_PATH = 'M16 0 L6 -4 L-10 -4 L-14 -9 L-12 0 L-14 9 L-10 4 L6 4 Z';
function glyphGroup(kind, color, scale) {
  const g = fxEl('g', {});
  const body = fxEl('path', {
    d: kind === 'ship' ? SHIP_PATH : kind === 'plane' ? PLANE_PATH : MISSILE_PATH,
    fill: color, stroke: 'rgba(0,0,0,.65)', 'stroke-width': 1.1, 'stroke-linejoin': 'round',
  });
  g.appendChild(body);
  if (kind === 'missile') {
    const flame = fxEl('path', {
      d: 'M-13 0 L-26 -4 L-21 0 L-26 4 Z', fill: '#ffb03c',
      stroke: 'rgba(160,60,0,.7)', 'stroke-width': 0.8, class: 'world-flame',
    });
    g.appendChild(flame);
  }
  g.dataset.scale = scale || 1;
  return g;
}
function quadTangent(a, c, b, t) {
  const dx = 2 * (1 - t) * (c[0] - a[0]) + 2 * t * (b[0] - c[0]);
  const dy = 2 * (1 - t) * (c[1] - a[1]) + 2 * t * (b[1] - c[1]);
  return Math.atan2(dy, dx) * 180 / Math.PI;
}
/** 沿弧线移动的形体（舰船/飞机/导弹/符号）：航线虚线 + 形体转向 + 尾迹。 */
function travelGlyph(fx, fromId, toId, glyph, { dur, size, color, lift, kind, routeColor, routeWidth, trail }) {
  const a = labelOf(fromId); const b = labelOf(toId);
  const { d, cx, cy } = arcPath(a, b, lift);
  const path = fxEl('path', {
    d, fill: 'none', stroke: routeColor || color || '#ffe9a8',
    'stroke-width': routeWidth || 2, 'stroke-dasharray': '7 6', opacity: 0.85,
    'stroke-linecap': 'round',
  });
  fx.appendChild(path);
  let el;
  if (kind) {
    el = glyphGroup(kind, color || '#dfe9f5', (size || 26) / 26);
  } else {
    el = fxEl('text', { 'font-size': size || 24, class: 'world-fx-text', fill: color || '#ffe9a8' });
    el.textContent = glyph;
  }
  fx.appendChild(el);
  const trailPts = [];
  const trailEl = trail ? fxEl('polyline', {
    fill: 'none', stroke: 'rgba(255,200,160,.75)', 'stroke-width': 2.4,
    'stroke-linecap': 'round', points: '',
  }) : null;
  if (trailEl) fx.insertBefore(trailEl, el);
  const t0 = performance.now();
  return new Promise((resolve) => {
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur);
      const ease = t < 0.12 ? t * t / 0.12 : t; // 出发加速
      const [x, y] = quadPoint(a, [cx, cy], b, Math.min(1, ease));
      if (kind) {
        const ang = quadTangent(a, [cx, cy], b, Math.min(1, ease));
        const sc = Number(el.dataset.scale || 1);
        el.setAttribute('transform', `translate(${x} ${y}) rotate(${ang}) scale(${sc})`);
        const flame = el.querySelector('.world-flame');
        if (flame) flame.setAttribute('opacity', 0.65 + Math.random() * 0.35);
      } else {
        el.setAttribute('x', x); el.setAttribute('y', y);
      }
      if (trailEl) {
        trailPts.push(`${x},${y}`);
        if (trailPts.length > 42) trailPts.shift();
        trailEl.setAttribute('points', trailPts.join(' '));
        trailEl.setAttribute('opacity', String(0.25 + 0.6 * t));
      }
      if (t < 1) requestAnimationFrame(step);
      else {
        el.remove(); path.remove();
        if (trailEl) {
          trailEl.style.transition = 'opacity .5s ease';
          trailEl.setAttribute('opacity', '0');
          setTimeout(() => trailEl.remove(), 520);
        }
        resolve();
      }
    };
    requestAnimationFrame(step);
  });
}
/** 白色弧形进攻箭头：光晕层 + 白芯（粗细随兵力）+ 箭头头部，描边生长。 */
function whiteArrow(fx, fromId, toId, amount, color) {
  const a = labelOf(fromId); const b = labelOf(toId);
  const { d, cx, cy } = arcPath(a, b, 0.16);
  const wdt = Math.min(7.5, 2.6 + (amount || 10) / 6);
  const glow = fxEl('path', {
    d, fill: 'none', stroke: color || '#ffffff', 'stroke-width': wdt * 2.6,
    'stroke-linecap': 'round', opacity: 0.28,
  });
  const core = fxEl('path', {
    d, fill: 'none', stroke: color || '#ffffff', 'stroke-width': wdt,
    'stroke-linecap': 'round', opacity: 0.97,
  });
  const headAng = quadTangent(a, [cx, cy], b, 1);
  const hs = 13 + wdt * 1.6;
  const head = fxEl('polygon', {
    points: `0,0 ${-hs},${-hs * 0.42} ${-hs * 0.72},0 ${-hs},${hs * 0.42}`,
    fill: color || '#ffffff', opacity: 0,
    transform: `translate(${b[0]} ${b[1]}) rotate(${headAng})`,
  });
  fx.appendChild(glow); fx.appendChild(core); fx.appendChild(head);
  for (const pth of [glow, core]) {
    const len = pth.getTotalLength ? pth.getTotalLength() : 200;
    pth.style.strokeDasharray = String(len);
    pth.style.strokeDashoffset = String(len);
    pth.getBoundingClientRect();
    pth.style.transition = 'stroke-dashoffset .5s cubic-bezier(.3,.7,.3,1)';
    pth.style.strokeDashoffset = '0';
  }
  setTimeout(() => { head.setAttribute('opacity', '1'); }, 380);
  return { remove: () => { glow.remove(); core.remove(); head.remove(); } };
}

function burst(fx, terrId, color, count, durMs) {
  const [x, y] = labelOf(terrId);
  const parts = [];
  const n = count || 14;
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2;
    const c = fxEl('circle', { cx: x, cy: y, r: 3, fill: color });
    fx.appendChild(c);
    parts.push({ c, dx: Math.cos(ang) * (26 + (i % 3) * 10), dy: Math.sin(ang) * (26 + (i % 3) * 10) });
  }
  const ring = fxEl('circle', { cx: x, cy: y, r: 6, fill: 'none', stroke: color, 'stroke-width': 3 });
  fx.appendChild(ring);
  const t0 = performance.now();
  const dur = durMs || 480;
  return new Promise((resolve) => {
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur);
      parts.forEach((p) => {
        p.c.setAttribute('cx', x + p.dx * t); p.c.setAttribute('cy', y + p.dy * t);
        p.c.setAttribute('opacity', 1 - t);
      });
      ring.setAttribute('r', 6 + t * 34); ring.setAttribute('opacity', 1 - t);
      if (t < 1) requestAnimationFrame(step);
      else { parts.forEach((p) => p.c.remove()); ring.remove(); resolve(); }
    };
    requestAnimationFrame(step);
  });
}
function floatText(fx, terrId, text, color, size) {
  const [x, y] = labelOf(terrId);
  const el = fxEl('text', { x, y: y - 18, 'font-size': size || 17, class: 'world-fx-text', fill: color || '#ffe9a8' });
  el.textContent = text;
  fx.appendChild(el);
  const t0 = performance.now();
  return new Promise((resolve) => {
    const step = (now) => {
      const t = Math.min(1, (now - t0) / 750);
      el.setAttribute('y', y - 18 - t * 26);
      el.setAttribute('opacity', t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3);
      if (t < 1) requestAnimationFrame(step);
      else { el.remove(); resolve(); }
    };
    requestAnimationFrame(step);
  });
}
function mushroomCloud(fx, terrId) {
  const [x, y] = labelOf(terrId);
  const parts = [];
  const cloud = [[0, -52, 26], [-22, -40, 19], [22, -40, 19], [0, -28, 15], [0, -10, 9], [0, 3, 12]];
  for (const [dx, dy, r] of cloud) {
    const c = fxEl('circle', { cx: x + dx, cy: y + dy, r: 2, fill: 'rgba(255,150,60,.92)',
      stroke: 'rgba(90,20,10,.8)', 'stroke-width': 1.5 });
    fx.appendChild(c);
    parts.push({ c, dx, dy, r });
  }
  const flash = fxEl('circle', { cx: x, cy: y, r: 8, fill: 'rgba(255,240,180,.95)' });
  fx.appendChild(flash);
  const t0 = performance.now();
  return new Promise((resolve) => {
    const step = (now) => {
      const t = Math.min(1, (now - t0) / 1400);
      const grow = Math.min(1, t * 2.2);
      parts.forEach((p) => {
        p.c.setAttribute('r', 2 + p.r * grow);
        p.c.setAttribute('cy', y + p.dy * grow - Math.max(0, t - 0.45) * 26);
        p.c.setAttribute('opacity', t < 0.75 ? 1 : 1 - (t - 0.75) / 0.25);
      });
      flash.setAttribute('r', 8 + t * 64);
      flash.setAttribute('opacity', Math.max(0, 0.95 - t * 1.6));
      if (t < 1) requestAnimationFrame(step);
      else { parts.forEach((p) => p.c.remove()); flash.remove(); resolve(); }
    };
    requestAnimationFrame(step);
  });
}
function popTroops(terrId) {
  const el = document.querySelector(`[data-troops="${terrId}"]`);
  if (el) { el.classList.remove('world-pop'); void el.getBBox; el.classList.add('world-pop'); }
}

async function animateEvent(ev) {
  const fx = $('#world-fx');
  if (!fx || !ev) return;
  // 结盟/解盟/贸易战/科技战逻辑事件只有 actor/target，无 from/to：
  // 以双方首都（无则首块领地）为动画起止点。
  if (['ally', 'alliance', 'breakAlliance', 'allianceBreak', 'tradeWar', 'techWar'].includes(ev.type)
    && (!ev.from || !ev.to) && state) {
    const home = (fid) => {
      const lands = territoriesOf(state, fid);
      return lands.find((id) => TERRITORY_BY_ID[id].capital) || lands[0] || null;
    };
    ev = { ...ev, from: ev.from || home(ev.actor), to: ev.to || home(ev.target || ev.partner) };
  }
  const color = fcolor(ev.actor);
  if (ev.type === 'reinforce') {
    const targets = ev.targets && ev.targets.length ? ev.targets : [{ to: ev.to, amount: ev.amount }];
    await Promise.all(targets.slice(0, 4).map(async (tg) => {
      popTroops(tg.to);
      await floatText(fx, tg.to, `+${tg.amount}`, '#aef2b0', 16);
    }));
  } else if (ev.type === 'attack' || ev.type === 'landing') {
    if (ev.type === 'landing') {
      // 海军登陆：蓝色虚线航线 + 舰船形体航行，再以蓝白箭头登陆
      await travelGlyph(fx, ev.from, ev.to, '', {
        dur: 820, size: 30, color: '#cfe6ff', lift: 0.05, kind: 'ship',
        routeColor: '#4da3ff', routeWidth: 2.6,
      });
    }
    const arrow = whiteArrow(fx, ev.from, ev.to, ev.amount,
      ev.type === 'landing' ? '#bfe0ff' : '#ffffff');
    const count = Math.max(3, Math.min(12, Math.round((ev.amount || 9) / 3)));
    await travelDots(fx, ev.from, ev.to, {
      color: ev.type === 'landing' ? '#9fd0ff' : '#ffffff', count, dur: 520, r: 3.4, lift: 0.16,
    });
    if (ev.captured) {
      await Promise.all([burst(fx, ev.to, color, 16), floatText(fx, ev.to, '⚑', color, 26)]);
    } else {
      await Promise.all([
        burst(fx, ev.to, '#9aa3ad', 8),
        travelDots(fx, ev.from, ev.to, { color: '#c8ccd2', count: 4, dur: 380, r: 3, reverse: true, lift: 0.16 }),
      ]);
    }
    arrow.remove();
  } else if (ev.type === 'airstrike') {
    // 空军：天蓝/白色高弧线 + 飞机形体 + 尾迹
    await travelGlyph(fx, ev.from, ev.to, '', {
      dur: 720, size: 34, color: '#eaf6ff', lift: 0.34, kind: 'plane',
      routeColor: '#8fd8ff', routeWidth: 2.2, trail: true,
    });
    await Promise.all([
      burst(fx, ev.to, ev.intercepted ? '#9aa3ad' : '#ff9a3c', ev.intercepted ? 8 : 18, 560),
      floatText(fx, ev.to, ev.intercepted ? '✕' : `-${ev.defenderLoss}`, '#ffb3ab', 19),
    ]);
  } else if (ev.type === 'blockade') {
    await travelGlyph(fx, ev.from, ev.to, '', {
      dur: 820, size: 30, color: '#cfe6ff', lift: 0.05, kind: 'ship',
      routeColor: '#4da3ff', routeWidth: 2.6,
    });
    await Promise.all([burst(fx, ev.to, '#4da3ff', 10, 520),
      floatText(fx, ev.to, '⚓', '#bfe9ff', 24)]);
  } else if (ev.type === 'nukeLaunch') {
    // 核弹：发射预警 → 导弹形体沿抛物线 + 尾焰尾迹 → 蘑菇云/冲击波/闪光
    const stage = $('#world-stage');
    let warn = null;
    if (stage) {
      warn = document.createElement('div');
      warn.className = 'world-nuke-warn';
      warn.textContent = w('nukeWarn');
      stage.appendChild(warn);
    }
    const [tx, ty] = labelOf(ev.to);
    const reticle = fxEl('circle', {
      cx: tx, cy: ty, r: 20, fill: 'none', stroke: '#ff5a4e',
      'stroke-width': 2.4, 'stroke-dasharray': '6 5', opacity: 0.95,
    });
    fx.appendChild(reticle);
    await sleep(520);
    await travelGlyph(fx, ev.from, ev.to, '', {
      dur: 1150, size: 30, color: '#f2f5f9', lift: 0.62, kind: 'missile',
      routeColor: 'rgba(255,170,140,.5)', routeWidth: 1.6, trail: true,
    });
    reticle.remove();
    if (warn) warn.remove();
    const flash = $('#world-flash');
    if (flash) { flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go'); }
    await mushroomCloud(fx, ev.to);
  } else if (ev.type === 'trade' && ev.from && ev.to) {
    await Promise.all([
      travelDots(fx, ev.from, ev.to, { color: '#ffd76a', count: 6, dur: 560, r: 4.6 }),
      travelDots(fx, ev.from, ev.to, { color: '#fff3c4', count: 6, dur: 560, r: 3.8, reverse: true }),
    ]);
    await Promise.all([
      floatText(fx, ev.from, `+${ev.gain}`, '#ffd76a', 16),
      floatText(fx, ev.to, `+${ev.gain}`, '#ffd76a', 16),
    ]);
  } else if ((ev.type === 'ally' || ev.type === 'alliance') && ev.from && ev.to) {
    if (ev.accepted === false) { await floatText(fx, ev.to, '✕', '#ff8a7a', 24); return; }
    await Promise.all([
      travelDots(fx, ev.from, ev.to, { color: '#8ef2b0', count: 6, dur: 560, r: 3.8 }),
      travelDots(fx, ev.from, ev.to, { color: '#d8ffe2', count: 6, dur: 560, r: 3.2, reverse: true }),
    ]);
    await floatText(fx, ev.to, '🤝', '#8ef2b0', 24);
  } else if ((ev.type === 'breakAlliance' || ev.type === 'allianceBreak') && ev.from && ev.to) {
    await travelDots(fx, ev.from, ev.to, { color: '#ff8a7a', count: 5, dur: 480, r: 3.4, reverse: true });
    await floatText(fx, ev.to, '✕', '#ff8a7a', 24);
  } else if (ev.type === 'tradeWar' && ev.from && ev.to) {
    await travelDots(fx, ev.from, ev.to, { color: '#ffb03c', count: 7, dur: 520, r: 4 });
    await floatText(fx, ev.to, '▼', '#ffb03c', 22);
  } else if (ev.type === 'techWar' && ev.from && ev.to) {
    await travelDots(fx, ev.from, ev.to, { color: '#c792ff', count: 7, dur: 520, r: 3.6 });
    await Promise.all([burst(fx, ev.to, '#c792ff', 10, 480),
      floatText(fx, ev.to, '✦', '#c792ff', 22)]);
  } else if (ev.type === 'invest' || ev.type === 'investDone') {
    if (ev.to) await floatText(fx, ev.to, `▲ Lv.${ev.level}`, '#ffd76a', 16);
  } else if ((ev.type === 'tech' || ev.type === 'techDone') && ev.to) {
    await Promise.all([burst(fx, ev.to, '#7fd4ff', 12),
      floatText(fx, ev.to, `✦ Lv.${ev.level}`, '#7fd4ff', 19)]);
  } else if (ev.type === 'truce' && ev.from && ev.to) {
    const col = ev.accepted ? '#8ef2b0' : '#ff8a7a';
    await travelDots(fx, ev.from, ev.to, { color: col, count: 5, dur: 480, r: 3.4 });
    await floatText(fx, ev.to, ev.accepted ? '☮' : '✕', col, 24);
  } else if (ev.type === 'uprising' && ev.to) {
    await Promise.all([burst(fx, ev.to, color, 20, 650),
      floatText(fx, ev.to, '⚑', color, 30)]);
  } else if (ev.type === 'depression' && ev.to) {
    await Promise.all([burst(fx, ev.to, '#9aa3ad', 14, 650),
      floatText(fx, ev.to, '▼▼', '#ff8a7a', 24)]);
  } else if ((ev.type === 'airDone' || ev.type === 'navyDone' || ev.type === 'nukeDone') && ev.to) {
    const glyph = ev.type === 'airDone' ? '✈' : ev.type === 'navyDone' ? '⚓' : '☢';
    await floatText(fx, ev.to, glyph, '#ffe9a8', 24);
  }
}

function queueAnimation(ev) {
  if (animBacklog > 6) return; // 实时制不积压动画
  animBacklog += 1;
  animChain = animChain.then(async () => {
    try { await animateEvent(ev); } catch (e) { /* 动画失败不影响逻辑 */ }
    animBacklog -= 1;
  });
}

const MAJOR_BANNER_KINDS = new Set(['defeat', 'worldwar', 'worldwarEnd', 'depression',
  'depressionWarn', 'uprising', 'formalize', 'nuke', 'capital', 'battle', 'incident',
  'alliance', 'allianceBreak', 'peaceEraStart', 'peaceEraEnd', 'tradeWar', 'techWar']);
/** 重大事件左下大字的说明小字（按 kind 生成，带势力名时更具体）。 */
function bigEventFor(ne) {
  const zh = getLang() !== 'en';
  const who = ne.actor || ne.by || ne.a;
  const partner = ne.partner || ne.target || ne.b;
  let desc = w('eventDesc');
  if (ne.kind === 'alliance' && who && partner) desc = zh
    ? `${fname(who)}与${fname(partner)}结成同盟，互不侵犯、共同对外。`
    : `${fname(who)} and ${fname(partner)} form an alliance of mutual defence.`;
  else if (ne.kind === 'allianceBreak' && who && partner) desc = zh
    ? `${fname(who)}与${fname(partner)}的同盟宣告破裂。`
    : `The alliance between ${fname(who)} and ${fname(partner)} collapses.`;
  else if (ne.kind === 'tradeWar' && who && partner) desc = zh
    ? `${fname(who)}对${fname(partner)}发动贸易战，关税与封锁压低其收入。`
    : `${fname(who)} launches a trade war on ${fname(partner)}, tariffs and embargoes cutting its income.`;
  else if (ne.kind === 'techWar' && who && partner) desc = zh
    ? `${fname(who)}与${fname(partner)}展开科技战，研发竞赛与技术封锁同步上演。`
    : `${fname(who)} and ${fname(partner)} clash in a tech war of research races and blockades.`;
  else if (ne.kind === 'peaceEraStart') desc = zh
    ? '枪炮沉寂，各国转向发展与贸易，世界进入和平期。'
    : 'The guns fall silent; nations turn to development and trade.';
  else if (ne.kind === 'peaceEraEnd') desc = zh
    ? '和平宣告结束，战争的阴云重新笼罩世界。'
    : 'Peace ends, and the clouds of war gather once more.';
  else if (ne.kind === 'worldwar') desc = zh
    ? '战火席卷全球，几乎所有大国都被卷入这场浩劫。'
    : 'War engulfs the globe as nearly every great power is drawn in.';
  else if (ne.kind === 'worldwarEnd') desc = zh
    ? '硝烟散去，世界在废墟上重建秩序。'
    : 'The smoke clears; a new order is rebuilt from the ruins.';
  else if (ne.kind === 'depression') desc = zh
    ? '市场崩盘、工厂倒闭，经济寒冬席卷资本主义世界。'
    : 'Markets crash and factories close across the capitalist world.';
  else if (ne.kind === 'nuke') desc = zh
    ? '蘑菇云升起，人类第一次在实战中动用核武器。'
    : 'A mushroom cloud rises — nuclear weapons used in anger.';
  else if (ne.kind === 'uprising') desc = zh
    ? '人民揭竿而起，旧秩序在烈火中动摇。'
    : 'The people rise, and the old order shakes in the flames.';
  else if (ne.kind === 'defeat') desc = zh
    ? '一个势力退出历史舞台，它的土地被重新瓜分。'
    : 'A power exits the stage of history; its lands are divided anew.';
  else if (ne.kind === 'capital') desc = zh
    ? '首都陷落，举国震动，战局为之一变。'
    : 'The capital falls, and the course of the war turns.';
  else if (ne.kind === 'battle') desc = zh
    ? '两军主力在此决战，胜负将决定整条战线的命运。'
    : 'The main armies clash here; the whole front hangs in the balance.';
  const era = eraOf();
  const range = era.sinceTick != null && (ne.kind === 'peaceEraStart' || ne.kind === 'peaceEraEnd')
    ? `${tickDateStr(era.sinceTick)} — ${bigDateStr()}` : bigDateStr();
  queueBigEvent({ title: evName(ne), desc, range });
}
function reportLogRender(rep) {
  const by = () => fname(rep.by || rep.actor);
  switch (rep.kind || rep.type) {
    case 'attack': return () => w(rep.captured ? 'captured' : 'repelled',
      { by: by(), to: tname(rep.to), against: fname(rep.against) });
    case 'landing': return () => w(rep.captured ? 'landingDone' : 'landingRepelled',
      { by: by(), to: tname(rep.to) });
    case 'airstrike': return () => w(rep.intercepted ? 'airstrikeIntercepted' : 'airstrikeDone',
      { by: by(), to: tname(rep.to), n: rep.defenderLoss });
    case 'blockade': return () => w('blockadeDone', { by: by(), to: tname(rep.to), n: rep.amount });
    case 'nukeLaunch': return () => w('nukeDoneLog', { by: by(), to: tname(rep.to) });
    case 'trade': return () => w('aiTrade', { by: by(), partner: fname(rep.partner), n: rep.gain });
    case 'truce': return () => w(rep.accepted ? 'aiTruce' : 'aiTruceNo', { by: by(), partner: fname(rep.partner) });
    case 'techDone': return () => w('techDone', { by: by(), n: rep.level });
    case 'investDone': return () => w('investDone', { by: by(), to: tname(rep.to), n: rep.level });
    case 'airDone': return () => w('airDone', { by: by(), n: rep.level });
    case 'navyDone': return () => w('navyDone', { by: by(), n: rep.level });
    case 'nukeDone': return () => w('nukeDone', { by: by(), n: rep.level });
    case 'ally': case 'alliance': return () => w('aiAlly', { by: by(), partner: fname(rep.partner || rep.target) });
    case 'breakAlliance': case 'allianceBreak': return () => w('aiAllyBreak', { by: by(), partner: fname(rep.partner || rep.target) });
    case 'tradeWar': return () => w('aiTradeWar', { by: by(), partner: fname(rep.partner || rep.target) });
    case 'techWar': return () => w('aiTechWar', { by: by(), partner: fname(rep.partner || rep.target) });
    default: return null;
  }
}
/** 命名事件入战报/大字：allianceAid 局均约 44 次，只进战报且限频
 *  （涉及玩家必报，其余至多每 12 个月一条），绝不进左下大字队列。 */
function handleNamedEvents(list) {
  for (const ne of list || []) {
    if (ne.kind === 'allianceAid') {
      const mine = [ne.a, ne.b, ne.against].includes(state.player) && !state.spectating;
      if (mine || state.tick - lastAidLogTick >= 12) {
        lastAidLogTick = state.tick;
        pushLog(() => evName(ne), mine);
      }
      continue;
    }
    pushLog(() => evName(ne), true);
    if (MAJOR_BANNER_KINDS.has(ne.kind)) bigEventFor(ne);
    if (ne.kind === 'defeat') {
      playSound('lose', true);
      if (ne.defeated === state.player && !state.spectating) robotEvent('lose');
    }
    if (ne.kind === 'worldwar' || ne.kind === 'nuke' || ne.kind === 'depression') {
      playSound('error', true);
    }
  }
}
function processReports(reports) {
  for (const rep of reports) {
    const kind = rep.kind || rep.type;
    if (kind === 'event') {
      const ev = EVENTS.find((x) => x.id === rep.eventId);
      if (ev) {
        pushLog(() => `${getLang() === 'en' ? ev.en : ev.zh} · ${
          (getLang() === 'en' ? ev.descEn : ev.descZh).split('{faction}').join(fname(rep.faction))}`);
        if (rep.faction === state.player) hooks.toast(
          `${getLang() === 'en' ? ev.en : ev.zh}`, 2600);
      }
      continue;
    }
    const render = reportLogRender(rep);
    const isPlayer = (rep.by || rep.actor) === state.player && !state.spectating;
    if (render && (kind !== 'reinforce')) {
      if (!['techDone', 'investDone', 'airDone', 'navyDone', 'nukeDone'].includes(kind) || isPlayer) {
        pushLog(render, kind === 'nukeLaunch');
      }
    }
    handleNamedEvents(rep.eventNames);
    if (kind === 'attack' || kind === 'landing') {
      playSound(rep.captured ? 'capture' : 'place');
      if (rep.against === state.player && rep.captured && !state.spectating) robotEvent('thinking');
      queueAnimation(rep);
    } else if (['airstrike', 'blockade', 'nukeLaunch', 'trade', 'truce', 'uprising', 'depression',
      'ally', 'alliance', 'breakAlliance', 'allianceBreak', 'tradeWar', 'techWar'].includes(kind)) {
      if (kind === 'nukeLaunch') playSound('capture', true);
      queueAnimation(rep);
    } else if (isPlayer && ['techDone', 'investDone', 'airDone', 'navyDone', 'nukeDone'].includes(kind)) {
      playSound('select');
      queueAnimation(rep);
    }
  }
}

// ---------- 时钟 ----------
function startClock() {
  if (clockTimer) clearInterval(clockTimer);
  lastTickAt = performance.now();
  clockTimer = setInterval(() => {
    if (!state || state.phase !== 'playing' || paused || defeatModalOpen) {
      lastTickAt = performance.now();
      return;
    }
    const viewEl = document.getElementById('view-world');
    if (document.hidden || (viewEl && !viewEl.classList.contains('active'))) {
      lastTickAt = performance.now();
      return;
    }
    const monthMs = MONTH_SECONDS_1X * 1000 / speed;
    if (performance.now() - lastTickAt >= monthMs) {
      lastTickAt = performance.now();
      advanceOneMonth();
    }
  }, 150);
}
function advanceOneMonth() {
  if (!state || state.phase !== 'playing') return;
  const out = tickWorld(state);
  state = settle(out.state);
  processReports(out.reports);
  if (selected && state.owners[selected] !== state.player && !state.spectating
    && territoriesOf(state, state.player).length) {
    // 选中地被攻占时保持选中以便看战况，不强制切换
  }
  updateDynamic();
  maybeDefeatChoice();
  maybeGameOver();
}

async function playerAction(action) {
  if (!state || state.phase !== 'playing' || state.spectating || defeatModalOpen) return null;
  const r = applyAction(state, { ...action, actor: state.player });
  if (!r.ok) {
    playSound('error', true);
    if (['ally', 'breakAlliance', 'tradeWar', 'techWar'].includes(action.type)) {
      hooks.toast(w('diploFail'));
    }
    return r;
  }
  state = settle(r.state);
  const ev = r.event;
  if (ev.type === 'attack' || ev.type === 'landing') {
    if (ev.captured) {
      playSound('capture', true); robotEvent('happy'); selected = ev.to;
      pushLog(() => w('youCaptured', { to: tname(ev.to) }));
    } else {
      playSound('error', true); robotEvent('thinking');
      pushLog(() => w('youRepelled', { to: tname(ev.to) }));
    }
  } else if (ev.type === 'trade') {
    playSound('chat'); pushLog(() => w('tradeDone', { faction: fname(ev.partner), n: ev.gain }));
  } else if (ev.type === 'truce') {
    playSound(ev.accepted ? 'chat' : 'error', true);
    pushLog(() => ev.accepted
      ? w('truceOk', { faction: fname(ev.partner), n: TRUCE_MONTHS })
      : w('truceNo', { faction: fname(ev.partner) }));
  } else if (ev.type === 'tech') {
    playSound('select'); pushLog(() => w('youTech', { n: ev.months }));
  } else if (ev.type === 'invest') {
    playSound('place'); pushLog(() => w('youInvest', { to: tname(ev.to), n: ev.months }));
  } else if (ev.type === 'buildAir' || ev.type === 'buildNavy' || ev.type === 'researchNuke') {
    playSound('place');
    const whatKey = ev.type === 'buildAir' ? 'buildAir' : ev.type === 'buildNavy' ? 'buildNavy' : 'researchNuke';
    pushLog(() => w('buildStarted', { what: w(whatKey), n: ev.months }));
  } else if (ev.type === 'airstrike') {
    playSound('capture', true);
    pushLog(() => w(ev.intercepted ? 'airstrikeIntercepted' : 'airstrikeDone',
      { by: fname(ev.actor), to: tname(ev.to), n: ev.defenderLoss }));
  } else if (ev.type === 'blockade') {
    playSound('place', true);
    pushLog(() => w('blockadeDone', { by: fname(ev.actor), to: tname(ev.to), n: ev.amount }));
  } else if (ev.type === 'nukeLaunch') {
    playSound('capture', true); robotEvent('thinking');
    pushLog(() => w('nukeDoneLog', { by: fname(ev.actor), to: tname(ev.to) }), true);
  } else if (ev.type === 'ally' || ev.type === 'alliance') {
    playSound('chat', true);
    if (!(ev.eventNames && ev.eventNames.length)) {
      pushLog(() => w(ev.accepted === false ? 'allyFail' : 'allyDone',
        { faction: fname(ev.partner || ev.target || action.target) }), true);
    }
  } else if (ev.type === 'breakAlliance' || ev.type === 'allianceBreak') {
    playSound('error', true);
    pushLog(() => w('allyBroken', { faction: fname(ev.partner || ev.target || action.target) }), true);
  } else if (ev.type === 'tradeWar') {
    playSound('error', true);
    pushLog(() => w('tradeWarDone', { faction: fname(ev.partner || ev.target || action.target) }), true);
  } else if (ev.type === 'techWar') {
    playSound('error', true);
    pushLog(() => w('techWarDone', { faction: fname(ev.partner || ev.target || action.target) }), true);
  } else if (ev.type === 'reinforce') {
    playSound('place');
  }
  handleNamedEvents(ev.eventNames);
  mode = null;
  updateDynamic();
  queueAnimation(ev);
  maybeDefeatChoice();
  maybeGameOver();
  return r;
}

// ---------- 战败选择 / 终局 ----------
function closeDefeatModal() {
  defeatModalOpen = false;
  const el = $('#world-defeat');
  if (el) el.remove();
  lastTickAt = performance.now();
}
function maybeDefeatChoice() {
  if (!state || state.phase !== 'playing' || state.spectating || defeatModalOpen) return;
  if (territoriesOf(state, state.player).length > 0) return;
  defeatModalOpen = true;
  const alive = aliveFactions(state);
  const root = $('#world-root');
  const overlay = document.createElement('div');
  overlay.className = 'world-over';
  overlay.id = 'world-defeat';
  overlay.innerHTML = `<div class="world-over-card world-defeat-card">
    <h2>${w('defeatTitle')}</h2>
    <p>${esc(w('defeatText', { faction: fname(state.player) }))}</p>
    <div class="world-over-btns">
      <button class="btn primary" id="world-spectate">${w('spectate')}</button>
    </div>
    <h3 class="world-h3">${w('switchTo')} · ${w('alivePowers')}</h3>
    <div class="world-defeat-list">
      ${alive.map((f) => `<button class="btn" data-switch="${f.id}">
        <span class="world-dot" style="background:${f.color}"></span> ${esc(fname(f.id))}
        · ${territoriesOf(state, f.id).length} ${w('lands')} · ${totalTroops(state, f.id)}</button>`).join('')}
    </div>
  </div>`;
  root.appendChild(overlay);
  $('#world-spectate').addEventListener('click', () => {
    state = startSpectating(state);
    closeDefeatModal();
    updateDynamic();
  });
  overlay.querySelectorAll('[data-switch]').forEach((b) => b.addEventListener('click', () => {
    const r = switchPlayer(state, b.dataset.switch);
    if (r.ok) {
      state = r.state;
      selected = territoriesOf(state, state.player)[0] || null;
      attackTarget = null; mode = null;
      closeDefeatModal();
      renderGame();
    }
  }));
}

/**
 * 调自家 AI 代理要终局评析（与 app.js 终局复盘同款请求方式：
 * POST /api/ai/chat，mode + lang + 单条 user 消息，12 秒超时；
 * mode 用 world 专属人设）。只发本局游戏数据，不带昵称。
 * 成功返回文本，失败/超时/未配置返回 null（调用方走本地兜底）。
 */
async function fetchWorldReview(prompt, lang) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'world', lang, messages: [{ role: 'user', content: prompt }] }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data.reply === 'string' && data.reply.trim() ? data.reply.trim() : null;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function maybeGameOver() {
  if (!state || state.phase !== 'finished' || gameOverShown) return;
  gameOverShown = true;
  closeDefeatModal();
  const won = state.winner === state.player && !state.spectating;
  if (won) { sound.playClip('win'); robotEvent('win'); }
  else if (!state.spectating) { sound.playClip('lose'); robotEvent('lose'); }
  // AI 评析与终局动画并行请求（同一局只请求一次，重试除外）；
  // 提示词与本地兜底都按终局快照现算，语言跟随当前界面。
  const seq = ++reviewSeq;
  const reviewLang = getLang();
  const reviewPrompt = buildWorldReviewPrompt(state, reviewLang);
  const localReview = localWorldReview(state, reviewLang);
  const reviewPromise = fetchWorldReview(reviewPrompt, reviewLang);
  await showGameOverSplash({
    win: won,
    caption: getLang() === 'en' ? (won ? 'You Win' : 'Game Over') : (won ? '你 赢 了' : '终 局'),
  });
  const ranked = allFactions(state)
    .map((f) => ({ f, n: territoriesOf(state, f.id).length }))
    .sort((a, b) => b.n - a.n);
  const myRank = ranked.findIndex((r) => r.f.id === state.player) + 1;
  let title; let text;
  if ((state.result && state.result.kind === 'peace') || state.reason === 'peace') {
    title = w('peaceTitle');
    text = w('peaceText', { faction: fname(state.player) });
  } else if (state.spectating) {
    title = w('settleTitle'); text = w('spectateEnd', { winner: fname(state.winner) });
  } else if (state.reason === 'domination' && won) {
    title = w('winTitle'); text = w('winText', { faction: fname(state.player) });
  } else if (won) {
    title = w('settleTitle'); text = w('settleWin', { faction: fname(state.player) });
  } else {
    title = w('settleTitle'); text = w('settleLose', { winner: fname(state.winner), rank: myRank });
  }
  const root = $('#world-root');
  if (!root) return;
  const overlay = document.createElement('div');
  overlay.className = 'world-over';
  overlay.innerHTML = `<div class="world-over-card">
    <h2>${esc(title)}</h2><p>${esc(text)}</p>
    <div class="world-rank">${rankingHtml()}</div>
    <div class="world-review" id="world-review">
      <div class="world-review-head">${w('reviewHead')}</div>
      <p class="world-review-note" id="world-review-note" hidden></p>
      <p class="world-review-text world-review-loading" id="world-review-text">${esc(w('reviewLoading'))}</p>
      <button class="btn small world-review-retry" id="world-review-retry" hidden>${w('reviewRetry')}</button>
    </div>
    <div class="world-over-btns">
      <button class="btn primary" id="world-again">${w('again')}</button>
      <button class="btn" id="world-over-home">${w('home')}</button>
    </div></div>`;
  root.appendChild(overlay);
  // 评析区独立填充，不阻塞「再来一局/回首页」；AI 失败走本地兜底 + 重试。
  const reviewHead = overlay.querySelector('.world-review-head');
  const reviewNote = overlay.querySelector('#world-review-note');
  const reviewText = overlay.querySelector('#world-review-text');
  const retryBtn = overlay.querySelector('#world-review-retry');
  const showAiReview = (reply) => {
    reviewHead.textContent = w('reviewHead');
    reviewNote.hidden = true;
    reviewText.textContent = reply.slice(0, 900);
    reviewText.classList.remove('world-review-loading');
    retryBtn.hidden = true;
  };
  const showLocalReview = () => {
    reviewHead.textContent = w('reviewLocal'); // 本地兜底不冒充 AI
    reviewNote.textContent = w('reviewFailNote');
    reviewNote.hidden = false;
    reviewText.textContent = localReview;
    reviewText.classList.remove('world-review-loading');
    retryBtn.hidden = false;
    retryBtn.disabled = false;
    retryBtn.textContent = w('reviewRetry');
  };
  reviewPromise.then((reply) => {
    if (seq !== reviewSeq || !overlay.isConnected) return;
    if (reply) showAiReview(reply); else showLocalReview();
  });
  retryBtn.addEventListener('click', async () => {
    if (seq !== reviewSeq || retryBtn.disabled) return;
    retryBtn.disabled = true;
    retryBtn.textContent = w('reviewRetrying');
    const reply = await fetchWorldReview(reviewPrompt, reviewLang);
    if (seq !== reviewSeq || !overlay.isConnected) return;
    if (reply) showAiReview(reply); else showLocalReview();
  });
  $('#world-again').addEventListener('click', () => {
    reviewSeq += 1; // 离开结算：未回的评析请求作废
    state = null; renderSetup();
  });
  $('#world-over-home').addEventListener('click', () => hooks.showView('home'));
}

// ---------- 交互接线 ----------
function wireClock() {
  const pauseBtn = $('#world-pause');
  if (pauseBtn) pauseBtn.addEventListener('click', () => {
    paused = !paused; lastTickAt = performance.now(); sound.play('select'); updateClockBar();
  });
  document.querySelectorAll('#world-clock [data-speed]').forEach((b) => b.addEventListener('click', () => {
    speed = Number(b.dataset.speed); paused = false;
    lastTickAt = performance.now(); sound.play('select'); updateClockBar();
  }));
  const zi = $('#world-zoom-in'); if (zi) zi.addEventListener('click', () => zoom(1.3));
  const zo = $('#world-zoom-out'); if (zo) zo.addEventListener('click', () => zoom(0.75));
  const zr = $('#world-zoom-reset');
  if (zr) zr.addEventListener('click', () => { view = { cx: 500, cy: 270, k: 1 }; settleZoom(); });
}
function wireSelbox() {
  rootQueryAll('[data-reinforce]').forEach((b) => b.addEventListener('click', () => {
    const n = b.dataset.reinforce === 'all' ? Math.floor(state.reserves[state.player]) : Number(b.dataset.reinforce);
    void playerAction({ type: 'reinforce', to: selected, amount: n });
  }));
  const investBtn = $('#world-invest');
  if (investBtn) investBtn.addEventListener('click', () => {
    void playerAction({ type: 'invest', to: selected });
  });
  const commit = $('#world-commit');
  if (commit) commit.addEventListener('input', () => { $('#world-commit-val').textContent = commit.value; });
  const cancel = $('#world-cancel-attack');
  if (cancel) cancel.addEventListener('click', () => { attackTarget = null; updateDynamic(); });
  const doAtk = $('#world-do-attack');
  if (doAtk) doAtk.addEventListener('click', () => {
    const send = commit ? Number(commit.value) : 1;
    const from = selected; const to = attackTarget;
    attackTarget = null;
    if (mode === 'landing') void playerAction({ type: 'landing', from, to, amount: send });
    else void playerAction({ type: 'attack', from, to, amount: send });
  });
}
function wirePanels() {
  const techBtn = $('#world-tech');
  if (techBtn) techBtn.addEventListener('click', () => { void playerAction({ type: 'tech' }); });
  rootQueryAll('[data-trade]').forEach((b) => b.addEventListener('click', () => {
    void playerAction({ type: 'trade', partner: b.dataset.trade });
  }));
  rootQueryAll('[data-truce]').forEach((b) => b.addEventListener('click', () => {
    void playerAction({ type: 'truce', partner: b.dataset.truce });
  }));
  rootQueryAll('[data-diplo]').forEach((b) => b.addEventListener('click', () => {
    diploTarget = b.dataset.diplo; sound.play('select'); updateDynamic();
  }));
  rootQueryAll('[data-ally]').forEach((b) => b.addEventListener('click', () => {
    void playerAction({ type: 'ally', target: b.dataset.ally, partner: b.dataset.ally });
  }));
  rootQueryAll('[data-break-alliance]').forEach((b) => b.addEventListener('click', () => {
    void playerAction({ type: 'breakAlliance', target: b.dataset.breakAlliance, partner: b.dataset.breakAlliance });
  }));
  rootQueryAll('[data-trade-war]').forEach((b) => b.addEventListener('click', () => {
    void playerAction({ type: 'tradeWar', target: b.dataset.tradeWar, partner: b.dataset.tradeWar });
  }));
  rootQueryAll('[data-tech-war]').forEach((b) => b.addEventListener('click', () => {
    void playerAction({ type: 'techWar', target: b.dataset.techWar, partner: b.dataset.techWar });
  }));
  const ba = $('#world-build-air');
  if (ba) ba.addEventListener('click', () => { void playerAction({ type: 'buildAir' }); });
  const bn = $('#world-build-navy');
  if (bn) bn.addEventListener('click', () => { void playerAction({ type: 'buildNavy' }); });
  const rn = $('#world-research-nuke');
  if (rn) rn.addEventListener('click', () => { void playerAction({ type: 'researchNuke' }); });
  rootQueryAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
    mode = mode === b.dataset.mode ? null : b.dataset.mode;
    attackTarget = null;
    sound.play('select');
    updateDynamic();
  }));
}
function rootQueryAll(sel) { return [...document.querySelectorAll('#world-root ' + sel)]; }
// ---------- 状态条浮层：弹出 / 离开 7 秒缩回 ----------
const PANEL_HIDE_MS = 7000;
function panelNote(what) {
  panelLog.push({ t: Math.round(performance.now()), what });
  if (panelLog.length > 60) panelLog = panelLog.slice(-60);
}
function schedulePanelHide() {
  clearTimeout(panelHideTimer);
  if (!panelOpen || panelHover) return;
  panelNote('hide-scheduled');
  panelHideTimer = setTimeout(() => {
    if (!panelHover) closePanel('timeout-7s');
  }, PANEL_HIDE_MS);
}
function openPanel(source) {
  const panel = $('#world-panel');
  if (!panel) return;
  if (!panelOpen) { panelOpen = true; panel.classList.add('open'); panelNote('open:' + source); }
  schedulePanelHide();
}
function closePanel(source, silent) {
  clearTimeout(panelHideTimer);
  const panel = $('#world-panel');
  if (panelOpen && !silent) panelNote('close:' + source);
  panelOpen = false;
  if (panel) panel.classList.remove('open');
}

// ---------- 悬停介绍 tooltip ----------
function tooltipHtml(terrId) {
  const terr = TERRITORY_BY_ID[terrId];
  const owner = state.owners[terrId];
  const infra = state.infra[terrId] || 0;
  const lines = [`<div class="tt-title">${esc(tname(terrId))}${terr.capital ? ` ⚑ ${w('capital')}` : ''}${terr.hub ? ` · ${w('hub')}` : ''}</div>`];
  if (owner === NEUTRAL) {
    lines.push(`<div><span class="tt-owner">${w('neutral')}</span> · ${w('garrison')} ${state.troops[terrId]} · ${w('terrIncome')} ${terr.income + infra}</div>`);
  } else {
    const info = factionInfo(state, owner) || FACTION_BY_ID[owner];
    const pers = personalityOf(state, owner);
    const rel = relationOf(state.player, owner);
    const allies = alliancesOf(owner).filter((id) => territoriesOf(state, id).length > 0);
    lines.push(`<div><span class="tt-owner" style="color:${fcolor(owner)}">${esc(fname(owner))}</span>`
      + ` · ${territoriesOf(state, owner).length} ${w('lands')} · ${w('troops')} ${totalTroops(state, owner)}`
      + ` · ${w('income')} ${incomeFor(state, owner)}</div>`);
    lines.push(`<div class="tt-dim">${w('garrison')} ${state.troops[terrId]} · ${w('terrIncome')} ${terr.income + infra}`
      + ` · ${isCoastal(terrId) ? w('coastal') : w('inland')}</div>`);
    if (info && (info.traitZh || info.traitEn)) {
      lines.push(`<div class="tt-dim">${w('trait')}：${esc(getLang() === 'en' ? info.traitEn : info.traitZh)}</div>`);
    }
    if (pers && (pers.labelZh || pers.labelEn)) {
      lines.push(`<div class="tt-dim">${w('personality')}：${esc(getLang() === 'en' ? pers.labelEn : pers.labelZh)}</div>`);
    }
    if (allies.length) lines.push(`<div class="tt-dim">${w('ttAllies')}：${allies.map((id) => esc(fname(id))).join('、')}</div>`);
    if (!state.spectating) {
      lines.push(`<div>${w('ttRelation')}：<span class="world-rel-tag ${rel}">${relLabel(rel)}</span>`
        + ` · ${w('ttEra')}：${eraOf().kind === 'war' ? w('eraWar') : w('eraPeace')}</div>`);
    }
  }
  return lines.join('');
}
function showTooltip(terrId, clientX, clientY) {
  const tip = $('#world-tooltip');
  const stage = $('#world-stage');
  if (!tip || !stage || !state || !TERRITORY_BY_ID[terrId]) return;
  if (tooltipTerr !== terrId) { tip.innerHTML = tooltipHtml(terrId); tooltipTerr = terrId; }
  tip.classList.add('show');
  const pad = 16;
  const wpx = tip.offsetWidth; const hpx = tip.offsetHeight;
  let x = clientX + pad; let y = clientY + pad;
  if (x + wpx > innerWidth - 8) x = clientX - wpx - pad;
  if (y + hpx > innerHeight - 8) y = clientY - hpx - pad;
  tip.style.left = `${Math.max(8, x)}px`;
  tip.style.top = `${Math.max(8, y)}px`;
}
function hideTooltip() {
  tooltipTerr = null;
  const tip = $('#world-tooltip');
  if (tip) tip.classList.remove('show');
}

// ---------- 地图平移/缩放（transform 合成层 + rAF 节流 + 惯性） ----------
let viewRaf = 0;
function stageSize() {
  const wrap = $('#world-map-wrap');
  return wrap ? [wrap.clientWidth, wrap.clientHeight] : [innerWidth, innerHeight];
}
function mapScale() {
  const [W, H] = stageSize();
  const fit = Math.min(W / 1000, H / 540) || 1;
  return fit * view.k;
}
function applyView() {
  const svg = $('#world-map');
  const pan = $('#world-pan');
  if (!svg || !pan) return;
  view.k = Math.min(4.6, Math.max(0.62, view.k));
  view.cx = Math.min(1250, Math.max(-250, view.cx));
  view.cy = Math.min(720, Math.max(-180, view.cy));
  const sc = mapScale();
  const fit = sc / view.k;
  // 平移走 transform（合成层，拖拽不逐帧重绘）；缩放手势中先用 transform
  // 缩放跟手，停稳 180ms 后把元素尺寸落到目标倍率（矢量重栅格化，
  // 放大轮廓锐利不糊）。_sizeK 是当前元素尺寸对应的倍率。
  if (!applyView._sizeK) applyView._sizeK = view.k;
  const sizeK = applyView._sizeK;
  const [W, H] = stageSize();
  pan.style.width = `${W * sizeK}px`;
  pan.style.height = `${H * sizeK}px`;
  pan.style.left = `${(W - W * sizeK) / 2}px`;
  pan.style.top = `${(H - H * sizeK) / 2}px`;
  const tx = -(view.cx - 500) * fit * view.k;
  const ty = -(view.cy - 270) * fit * view.k;
  pan.style.transform = `translate(${tx}px, ${ty}px) scale(${view.k / sizeK})`;
  // 描边恒定屏幕粗细（放大锐利不糊）、标签随缩放分级；
  // 变量变更会触发全图样式重算，缩放过程中节流、停稳后补上。
  const nowMs = performance.now();
  if (Math.abs(view.k - (applyView._varK || 0)) > 0.02 && nowMs - (applyView._varAt || 0) > 140) {
    applyView._varK = view.k; applyView._varAt = nowMs;
    const sw = Math.min(2.4, Math.max(0.22, 1.35 / sc));
    svg.style.setProperty('--sw', `${sw}px`);
    svg.style.setProperty('--ls', String(Math.min(1.18, Math.max(0.52, 1 / Math.sqrt(view.k)))));
  } else if (Math.abs(view.k - (applyView._varK || 0)) > 0.02) {
    clearTimeout(applyView._varTimer);
    applyView._varTimer = setTimeout(applyView, 160);
  }
  const wrap = $('#world-map-wrap');
  if (wrap) {
    wrap.classList.toggle('zoom1', view.k >= 1.35);
    wrap.classList.toggle('zoom2', view.k >= 2.3);
  }
}
function requestApplyView() {
  if (viewRaf) return;
  viewRaf = requestAnimationFrame(() => { viewRaf = 0; applyView(); });
}
function screenToMap(clientX, clientY) {
  const rect = $('#world-map-wrap').getBoundingClientRect();
  const sc = mapScale();
  return [
    view.cx + (clientX - rect.left - rect.width / 2) / sc,
    view.cy + (clientY - rect.top - rect.height / 2) / sc,
  ];
}
let zoomSettleTimer = null;
function settleZoom() {
  clearTimeout(zoomSettleTimer);
  applyView._sizeK = view.k;
  applyView();
}
function zoomAt(clientX, clientY, factor) {
  const [mx, my] = screenToMap(clientX, clientY);
  view.k = Math.min(4.6, Math.max(0.62, view.k * factor));
  const rect = $('#world-map-wrap').getBoundingClientRect();
  const sc = mapScale();
  view.cx = mx - (clientX - rect.left - rect.width / 2) / sc;
  view.cy = my - (clientY - rect.top - rect.height / 2) / sc;
  requestApplyView();
  clearTimeout(zoomSettleTimer);
  zoomSettleTimer = setTimeout(settleZoom, 180);
}
function zoom(factor) {
  zoomAt(innerWidth / 2, innerHeight / 2, factor);
  settleZoom();
}

function wireGame() {
  $('#world-back').addEventListener('click', () => {
    document.body.classList.remove('world-fs');
    closePanel('back', true);
    hooks.showView('home');
  });
  $('#world-change').addEventListener('click', () => { state = null; renderSetup(); });
  $('#world-rules-btn').addEventListener('click', () => {
    const slot = $('#world-rules-slot');
    if (!slot) return;
    if (slot.firstChild) { slot.innerHTML = ''; return; }
    slot.innerHTML = `<div class="world-rules-modal" id="world-rules">
      <div class="world-rules-card"><h2>${w('rules')}</h2>${rulesHtml()}
      <button class="world-glass-btn" id="world-rules-close">${w('cancel')}</button></div></div>`;
    $('#world-rules-close').addEventListener('click', () => { slot.innerHTML = ''; });
    $('#world-rules').addEventListener('click', (e) => {
      if (e.target.id === 'world-rules') slot.innerHTML = '';
    });
    sound.play('select');
  });
  const histBtn = $('#world-history-btn');
  if (histBtn) histBtn.addEventListener('click', () => {
    showHistory = !showHistory; sound.play('select');
    const title = $('#world-log-title');
    if (title) title.firstChild.textContent = showHistory ? w('history') : w('log');
    histBtn.textContent = showHistory ? w('log') : w('history');
    const log = $('#world-log'); if (log) log.innerHTML = logHtml();
  });
  wireClock();
  wireSelbox();
  wirePanels();

  // 状态条：右缘触发 / 页签 / 关闭 / 悬停计时
  const panel = $('#world-panel');
  const edge = $('#world-edge');
  const tab = $('#world-panel-tab');
  if (edge) edge.addEventListener('pointerenter', (e) => {
    if (e.pointerType === 'mouse') openPanel('edge');
  });
  if (tab) tab.addEventListener('pointerenter', (e) => {
    if (e.pointerType === 'mouse') openPanel('edge-tab');
  });
  if (tab) tab.addEventListener('click', () => {
    if (panelOpen) closePanel('tab'); else openPanel('tab');
  });
  const closeBtn = $('#world-panel-close');
  if (closeBtn) closeBtn.addEventListener('click', () => closePanel('button'));
  if (panel) {
    panel.addEventListener('pointerenter', () => {
      panelHover = true; clearTimeout(panelHideTimer); panelNote('hover-in');
    });
    panel.addEventListener('pointerleave', () => {
      panelHover = false; panelNote('hover-out'); schedulePanelHide();
    });
    // 面板内任何操作都重置 7 秒计时（操作中不缩回）
    for (const evt of ['pointerdown', 'input', 'change', 'focusin', 'wheel']) {
      panel.addEventListener(evt, () => { if (!panelHover) schedulePanelHide(); }, { passive: true });
    }
  }

  const svg = $('#world-map');
  if (svg) {
    const pointers = new Map();
    let drag = null; let pinch = null; let inertiaRaf = 0;
    const stopInertia = () => { if (inertiaRaf) cancelAnimationFrame(inertiaRaf); inertiaRaf = 0; };
    svg.addEventListener('pointerdown', (e) => {
      stopInertia();
      // setPointerCapture 后 pointerup 的 target 会变成 svg 本身，
      // 先记下按下时的领地，松手未拖拽时按它处理点选。
      const g0 = e.target.closest && e.target.closest('[data-terr]');
      svg.dataset.downTerr = g0 ? g0.dataset.terr : '';
      svg.setPointerCapture && e.pointerId != null && svg.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        drag = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy, moved: false,
          vx: 0, vy: 0, lastT: performance.now(), lastX: e.clientX, lastY: e.clientY };
      } else if (pointers.size === 2) {
        const [p1, p2] = [...pointers.values()];
        pinch = { d: Math.hypot(p1.x - p2.x, p1.y - p2.y),
          mx: (p1.x + p2.x) / 2, my: (p1.y + p2.y) / 2 };
        if (drag) drag.moved = true;
        hideTooltip();
      }
    });
    svg.addEventListener('pointermove', (e) => {
      // 悬停介绍（鼠标、未拖拽时；rAF 节流）
      if (e.pointerType === 'mouse' && pointers.size === 0) {
        const g = e.target.closest && e.target.closest('[data-terr]');
        if (g) showTooltip(g.dataset.terr, e.clientX, e.clientY);
        else hideTooltip();
        return;
      }
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        const [p1, p2] = [...pointers.values()];
        const d = Math.hypot(p1.x - p2.x, p1.y - p2.y);
        const mx = (p1.x + p2.x) / 2; const my = (p1.y + p2.y) / 2;
        if (pinch.d > 0) zoomAt(mx, my, d / pinch.d);
        const sc = mapScale();
        view.cx -= (mx - pinch.mx) / sc; view.cy -= (my - pinch.my) / sc;
        pinch = { d, mx, my };
        requestApplyView();
        return;
      }
      if (!drag) return;
      const dx = e.clientX - drag.x; const dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 6) { drag.moved = true; hideTooltip(); }
      if (drag.moved) {
        const sc = mapScale();
        view.cx = drag.cx - dx / sc; view.cy = drag.cy - dy / sc;
        const now = performance.now();
        const dt = Math.max(1, now - drag.lastT);
        drag.vx = (e.clientX - drag.lastX) / dt; // px/ms
        drag.vy = (e.clientY - drag.lastY) / dt;
        drag.lastT = now; drag.lastX = e.clientX; drag.lastY = e.clientY;
        requestApplyView();
      }
    });
    svg.addEventListener('pointerleave', hideTooltip);
    const endPointer = (e) => {
      const wasDrag = drag && drag.moved;
      const vel = drag ? { vx: drag.vx, vy: drag.vy } : null;
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (pointers.size === 0) drag = null;
      if (wasDrag) {
        // 拖拽惯性：松手后按速度滑行衰减
        if (vel && Math.hypot(vel.vx, vel.vy) > 0.12) {
          let { vx, vy } = vel; let last = performance.now();
          const glide = (now) => {
            const dt = Math.min(50, now - last); last = now;
            const sc = mapScale();
            view.cx -= vx * dt / sc; view.cy -= vy * dt / sc;
            const decay = Math.pow(0.92, dt / 16.7);
            vx *= decay; vy *= decay;
            applyView();
            inertiaRaf = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(glide) : 0;
          };
          inertiaRaf = requestAnimationFrame(glide);
        }
        return;
      }
      if (!state || state.phase !== 'playing' || defeatModalOpen) return;
      const terrId = svg.dataset.downTerr;
      if (!terrId) {
        if (panelOpen && e.pointerType !== 'mouse') closePanel('outside-tap');
        hideTooltip();
        return;
      }
      onTerritoryClick(terrId, e);
    };
    svg.addEventListener('pointerup', endPointer);
    svg.addEventListener('pointercancel', endPointer);
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.16 : 0.86);
    }, { passive: false });
  }
}

function onTerritoryClick(id, evt) {
  const owner = state.owners[id];
  if (mode && !state.spectating) {
    if (mode === 'air') { void playerAction({ type: 'airstrike', to: id }); return; }
    if (mode === 'blockade') { void playerAction({ type: 'blockade', to: id }); return; }
    if (mode === 'nuke') { void playerAction({ type: 'nukeLaunch', to: id }); return; }
    if (mode === 'landing') {
      if (owner === state.player) { selected = id; sound.play('select'); updateDynamic(); return; }
      if (selected && state.owners[selected] === state.player && isCoastal(selected)
        && isCoastal(id)) {
        const d = terrDistance(selected, id, 3);
        if (d >= 2 && d <= 3) {
          if (state.troops[selected] < 2) { sound.play('error'); return; }
          attackTarget = id; sound.play('select'); updateDynamic(); return;
        }
      }
      sound.play('error');
      hooks.toast(w('modeHintLanding'));
      return;
    }
  }
  if (owner === state.player) {
    selected = id; attackTarget = null; sound.play('select'); updateDynamic();
    openPanel('own-territory');
    if (evt && evt.pointerType !== 'mouse') showTooltip(id, evt.clientX, evt.clientY);
    return;
  }
  if (!state.spectating && selected && state.owners[selected] === state.player
    && ADJACENCY[selected].includes(id)) {
    if (state.troops[selected] < 2) { sound.play('error'); hooks.toast(w('enemyHint')); return; }
    if (owner !== NEUTRAL && relationOf(state.player, owner) === 'ally') {
      sound.play('error');
      hooks.toast(`${fname(owner)} · ${relLabel('ally')}`);
      return;
    }
    if (owner !== NEUTRAL && truceActive(state, state.player, owner)) {
      sound.play('error');
      const until = state.truces[state.player < owner ? `${state.player}|${owner}` : `${owner}|${state.player}`];
      hooks.toast(w('truceUntil', { y: 2026 + Math.floor(until / 12), m: (until % 12) + 1 }));
      return;
    }
    attackTarget = id; sound.play('select'); updateDynamic();
    return;
  }
  sound.play('select');
  const prev = selected;
  selected = id; attackTarget = null; updateDynamic();
  selected = prev && state.owners[prev] === state.player ? prev : id;
  if (evt && evt.pointerType !== 'mouse') {
    showTooltip(id, evt.clientX, evt.clientY);
    setTimeout(hideTooltip, 3200);
  }
}
