// world.js —— 世界棋局界面（2026-12-19 新增；2026-12-26 71 领地大改；
// 2026-12-26 晚实时制重构：去掉结束回合，时间连续流逝（1 游戏月约 2.5 秒
// 一倍速，可暂停/2x/3x），AI 同时发展；空军/海军/核武器面板与动画、
// 战败横幅与旁观/换势力选择、大萧条/世界大战/起义/导火索横幅与事件史）。
// 规则在 shared/world.js，本文件只管渲染、时钟与交互；样式注入本文件 style。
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
  personalityOf, cooldownLeft, buildWorldReviewPrompt, localWorldReview,
} from './shared/world.js';
import { getLang, onLangChange, t } from './i18n.js';
import { sound } from './sound.js';
import { robotEvent } from './robot.js?v=20261226d';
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
    rulesBody: [
      '实时制：时间连续流逝，1 游戏月约 2.5 秒（一倍速），可暂停、2 倍、3 倍速。没有结束回合——收入每月到账，AI 各国同时贸易、投资、扩军、进攻。你的动作有资源消耗与冷却/建造时间：同一出发地进攻冷却 2 个月，基建建造 3 个月，科技研究 4 个月。占领 60% 领地（43/71）立即获胜；到 2045 年底按领地数排名结算。',
      '基础动作：增兵（预备队转驻军）、进攻相邻领地（出发地留 1 兵）；贸易（花 2，与接壤且近两年未交战的势力通商，双方各得至多 +10，同对冷却 36 个月、每年至多 2 次）；基建（花 8，领地永久 +1 年收入，至多 3 级）；科技（花 10，攻防各 +4%，至多 5 级）；停战（花 4，36 个月互不侵犯，被拒退一半）。',
      '空军：花 12、3 个月组建一个中队（至多 6）。空袭可打航程内（3 跳）非相邻敌领地，削驻军、毁基建；守方科技与空军越强，防空拦截概率越高，拦截可能击落中队。海军：花 14、4 个月组建一支舰队（至多 5，需沿海领地）。可封锁敌方沿海领地 6 个月（该地收入归零），或支援登陆 2–3 跳外的沿海目标（战力加成）；内陆领地海军不可用。核武器：科技 Lv.3 后花 32、研发 12 个月得一枚弹头（至多库存 3，发射冷却 12 个月）。核打击重创目标驻军与基建并留下 24 个月辐射区（无收入、防守大跌），但招致全球敌意与 12 个月制裁（收入 -15%），AI 也会针对核打击者。',
      '战败与旁观：任一势力失去全部领土立即播报「X 战败（被 Y 所灭）」。你战败时可选择继续旁观（时间继续、可调速看 AI 打完结算），或换一个存活势力继续操控。',
      '经济大萧条：随机时间节点在资本主义国家爆发——判定为美国、欧盟、日本、印度、巴西、加拿大、英国、韩国、澳大利亚、印度尼西亚、土耳其（市场经济主导）；中国、俄罗斯、非洲联盟不直接爆发，但与资本主义国家近两年有贸易往来会被连锁波及。分预警（3 个月）、爆发（12 个月：收入与贸易大跌、战斗力 -15%）、恢复（6 个月）三阶段。',
      '世界大战：至少 8 个原势力卷入互战时宣布「第三次世界大战」爆发，之后再爆发则为第四次、第五次……横幅列出参战方，战事平息后宣布结束并载入事件史。导火索：边境冲突、误击、封锁、刺杀等摩擦会生成「XX 事件」命名，引发战争、世界大战、起义或萧条时会在横幅与事件史标明导火索；会战、首都陷落、贸易枢纽易主、停战协定同样载入史册。',
      '人民起义与内战：新占领、驻军薄弱、萧条、战争疲惫或辐射区的领地可能爆发人民起义，叛军夺取 1 至数块领地独立成军；站稳 12 个月、占 3 块以上或原势力灭亡后，正式成立新势力（如「X 人民共和国」「自由 X 共和国」），进入外交、贸易与战争系统，由 AI 接管（你战败换势力时也可接管它）。原势力可出兵镇压收复。',
      'AI 性格（14 个势力）：中国反对战争、严守疆土（少主动进攻、被侵犯强力反击、重贸易外交）；日本军国主义扩张（进攻性强、扩军优先）；美国全球干预（爱打最强者与核打击者）；俄罗斯安全扩张、纵深防御；欧盟外交贸易优先；印度不结盟、区域防御；巴西和平发展；非洲联盟区域合作、优先整合非洲；加拿大和平同盟、多边外交；英国海洋同盟、全球金融；土耳其区域扩张、两边下注；韩国对朝防御、同盟威慑；印度尼西亚海洋不结盟、区域枢纽；澳大利亚同盟防御、南太门户。性格影响进攻门槛、扩军/经济投入、外交贸易与核武意愿。难度五档（拉完了/NPC/人上人/顶级/夯）缩放 AI 收入与行动节奏。',
      '地图可拖动、滚轮/双指/按钮缩放，小领地放大后显示名称。跨海相邻有白令海峡、大西洋、太平洋、红海等航线。随时暂停可看战报与事件史。',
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
    rulesBody: [
      'Real time: time flows continuously, one game month is about 2.5 seconds at 1x; pause or run at 2x/3x. There is no end-turn button — income arrives monthly and AI nations trade, invest, arm and attack simultaneously. Your actions cost resources and take time: attacking again from the same land cools down for 2 months, infrastructure takes 3 months to build, technology 4 months to research. Hold 60% of territories (43/71) to win at once; at the end of 2045 the power with most territory wins.',
      'Basics: reinforce (reserve becomes garrison), attack adjacent lands (leave 1 troop behind); trade (pay 2, bordering powers that have not fought in 2 years both gain up to +10, same pair cools down 36 months, max 2 trades a year); infrastructure (pay 8, +1 yearly income forever, max 3 levels); technology (pay 10, +4% attack and defence, max 5 levels); truce (pay 4, 36 months of non-aggression, half refunded if refused).',
      'Air force: pay 12 and wait 3 months per squadron (max 6). Airstrikes hit non-adjacent enemy lands within 3 hops, cutting garrisons and infrastructure; stronger enemy technology and air force raise interception odds and may down a squadron. Navy: pay 14 and wait 4 months per fleet (max 5, needs a coastal land). Blockade an enemy coastal land for 6 months (its income drops to zero) or support an amphibious landing 2–3 hops away with a combat bonus; inland lands cannot use navies. Nuclear weapons: at Tech Lv.3, pay 32 and research 12 months per warhead (max 3 stocked, 12-month launch cooldown). A strike devastates the target garrison and infrastructure and leaves a 24-month radiation zone (no income, weak defence), but brings global hostility and 12 months of sanctions (-15% income), and AI powers will target the attacker.',
      'Defeat and spectating: any power losing all territory is announced at once as defeated, naming who destroyed it. If you fall, choose to keep spectating (time continues, speed controls still work, watch the AI finish) or take over a surviving power.',
      'Great Depression: at a random moment it erupts among the capitalist nations — defined here as the United States, European Union, Japan, India, Brazil, Canada, the United Kingdom, South Korea, Australia, Indonesia and Turkey (market-led economies). China, Russia and the African Union do not erupt directly, but recent trade partners of capitalist nations suffer contagion. Phases: warning (3 months), crash (12 months: income and trade plunge, combat -15%), recovery (6 months).',
      'World wars: when at least 8 original powers are fighting each other, the Third World War is declared; later eruptions become the Fourth, Fifth and so on. Banners list the belligerents, and the end is announced and chronicled. Sparks: border clashes, friendly fire, blockades and assassinations generate named incidents; when they ignite wars, world wars, uprisings or depressions, banners and the chronicle name the spark. Named battles, fallen capitals, trade hubs changing hands and truces also enter the chronicle.',
      'Uprisings and civil war: newly occupied, weakly garrisoned, depression-hit, war-weary or irradiated lands may rise up; rebels seize one to several lands and form their own army. After standing 12 months, holding 3+ lands, or outliving their origin power, they proclaim a new state (such as a People\'s Republic or Free Republic), join diplomacy, trade and war under AI control — and you may take them over after a defeat. The origin power can crush the rebellion to reclaim its land.',
      'AI personalities (14 powers): China opposes war and guards its homeland (rarely attacks, retaliates hard, favours trade and diplomacy); Japan is militarist and expansionist (aggressive, arms first); the United States intervenes globally (targets the strongest and nuclear attackers); Russia expands for security with deep defence; the EU puts diplomacy and trade first; India is non-aligned and regionally defensive; Brazil develops peacefully; the African Union cooperates regionally and integrates Africa first; Canada is a peaceful alliance with multilateral diplomacy; the United Kingdom is a maritime alliance built on global finance; Turkey expands regionally while hedging both ways; South Korea relies on peninsula defence and alliance deterrence; Indonesia is maritime and non-aligned, a regional hub; Australia guards the South Pacific gateway through alliance defence. Personality shapes attack thresholds, arms-versus-economy spending, diplomacy, trade and nuclear willingness. Five difficulties scale AI income and pace. Drag to pan, scroll or pinch to zoom; pause any time to read the war report and chronicle.',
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
let view = { x: 0, y: 0, k: 1 };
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
  if (!MAP) MAP = await import('./world-map-data.js?v=20261226d');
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
  .world-terr-name{font-size:10.5px}
  .world-terr-troops{font-size:13px}
  .world-terr.small .world-terr-name{display:none}
  .world-map-wrap.zoomed .world-terr.small .world-terr-name{display:block}
  .world-banner{position:absolute;top:52px;left:50%;transform:translateX(-50%) scale(.9);z-index:6;
    background:linear-gradient(180deg,rgba(90,20,14,.94),rgba(50,10,8,.94));color:#ffe9a8;
    border:1px solid #e8bd6a;border-radius:10px;padding:8px 26px;font-size:clamp(15px,3vw,24px);
    font-weight:900;letter-spacing:.08em;white-space:normal;text-align:center;max-width:94%;line-height:1.35;
    opacity:0;pointer-events:none;box-shadow:0 6px 30px rgba(0,0,0,.7);
    transition:opacity .25s ease,transform .25s ease}
  .world-banner.show{opacity:1;transform:translateX(-50%) scale(1)}
  .world-clock{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:8px 0}
  .world-clock .world-date{font-size:18px;font-weight:900;color:#e8bd6a;min-width:110px}
  .world-clock button.active{background:linear-gradient(180deg,#b9822e,#8a5f1e);color:#fff3d0}
  .world-chip{display:inline-block;padding:2px 10px;border-radius:999px;font-size:12.5px;
    border:1px solid rgba(232,189,106,.6);color:#ffe9a8;background:rgba(90,20,14,.55)}
  .world-chip.spectate{border-color:#7fd4ff;color:#bfe9ff;background:rgba(20,50,80,.55)}
  .world-actions{margin-top:12px;border-top:1px solid rgba(212,162,78,.3);padding-top:10px}
  .world-act-row{display:flex;align-items:center;gap:6px;padding:3px 0;font-size:13px;flex-wrap:wrap}
  .world-act-row .world-rank-name{flex:1;min-width:64px}
  .world-act-note{opacity:.75;font-size:12px}
  .world-mode-row{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}
  .world-mode-row button.active{background:linear-gradient(180deg,#a33,#711);color:#ffe9a8}
  .world-log li.major{color:#ffd76a;font-weight:800}
  .world-history{margin:0;padding-left:20px;font-size:13px;line-height:1.65;max-height:300px;overflow:auto}
  .world-history li{color:#ffd76a}
  .world-fx-text{fill:#ffe9a8;font-weight:900;text-anchor:middle;paint-order:stroke;
    stroke:rgba(0,0,0,.85);stroke-width:3.5px;pointer-events:none}
  @keyframes worldPop{0%{transform:scale(1)}40%{transform:scale(1.7)}100%{transform:scale(1)}}
  .world-pop{transform-origin:center;transform-box:fill-box;animation:worldPop .5s ease}
  .world-defeat-card{max-width:520px}
  .world-defeat-list{display:flex;flex-direction:column;gap:6px;margin:12px 0;text-align:left}
  .world-rules p{margin:0 0 8px;line-height:1.65}
  .world-faction-personality{font-size:12.5px;color:#e8bd6a;font-weight:700}
  .world-over-card{max-height:94dvh;overflow-y:auto;box-sizing:border-box}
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

export function initWorld(h) {
  hooks = h;
  injectStyle();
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
  bannerQueue = []; view = { x: 0, y: 0, k: 1 };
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
    const small = areaOf(terr.id) < 40;
    const shape = MAP && MAP.WORLD_PATHS[terr.id]
      ? `<path data-shape="${terr.id}" d="${MAP.WORLD_PATHS[terr.id]}" fill="${fcolor(owner)}" />`
      : `<polygon data-shape="${terr.id}" points="${terr.poly}" fill="${fcolor(owner)}" />`;
    const hit = areaOf(terr.id) < 80
      ? `<circle class="world-hit" cx="${label[0]}" cy="${label[1]}" r="16" />` : '';
    const canHit = !mode && selected && owner !== state.player
      && state.owners[selected] === state.player && ADJACENCY[selected].includes(terr.id);
    return `<g class="world-terr ${small ? 'small' : ''} ${selected === terr.id ? 'sel' : ''} ${attackTarget === terr.id ? 'target' : ''} ${canHit || targets.has(terr.id) ? 'hittable' : ''}" data-terr="${terr.id}">
      ${shape}${hit}
      <text class="world-fx-text" data-marker="${terr.id}" font-size="11" x="${label[0] + 14}" y="${label[1] - 10}">${markerOf(terr.id)}</text>
      <text class="world-terr-name" x="${label[0]}" y="${label[1] - 3}">${esc(tname(terr.id))}</text>
      <text class="world-terr-troops" data-troops="${terr.id}" x="${label[0]}" y="${label[1] + 13}">${state.troops[terr.id]}</text>
    </g>`;
  }).join('');
  const vb = `${view.x} ${view.y} ${1000 / view.k} ${540 / view.k}`;
  return `<svg id="world-map" viewBox="${vb}" role="img" aria-label="${w('title')}">
    <rect class="world-ocean" x="-600" y="-400" width="2200" height="1400" />
    ${polys}
    <g id="world-fx" pointer-events="none"></g>
  </svg>`;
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
  const rows = aliveFactions(state).filter((f) => f.id !== me).map((f) => {
    const border = factionsBorder(state, me, f.id);
    const tradeOk = canTrade(state, me, f.id);
    const cd = state.tradeCd[me < f.id ? `${me}|${f.id}` : `${f.id}|${me}`];
    let note = '';
    if (truceActive(state, me, f.id)) {
      const until = state.truces[me < f.id ? `${me}|${f.id}` : `${f.id}|${me}`];
      note = w('truceUntil', { y: 2026 + Math.floor(until / 12), m: (until % 12) + 1 });
    } else if (!border) note = w('noBorder');
    else if (recentlyHostile(state, me, f.id)) note = w('hostile');
    else if (cd != null && state.tick < cd) note = w('tradeCd', { n: cd - state.tick });
    else note = w('tradeGain', { n: tradeGain(state, me, f.id) });
    const truceOk = !truceActive(state, me, f.id) && reserve >= TRUCE_COST && !dis;
    return `<div class="world-act-row">
      <span class="world-dot" style="background:${f.color}"></span>
      <span class="world-rank-name">${esc(fname(f.id))}</span>
      <span class="world-act-note">${esc(note)}</span>
      <button class="btn small" data-trade="${f.id}" ${tradeOk && !dis ? '' : 'disabled'}>${w('trade')}</button>
      <button class="btn small" data-truce="${f.id}" ${truceOk ? '' : 'disabled'}>${w('truce')}</button>
    </div>`;
  }).join('');
  const pendingTech = state.pending.filter((p) => p.faction === me && p.kind === 'tech').length;
  return `<div class="world-actions">
    <h3 class="world-h3">${w('actions')}</h3>
    <div class="world-act-row">
      <span class="world-rank-name">${w('techLv', { n: techLv })}${pendingTech ? ` · ${w('building')}` : ''}</span>
      <button class="btn small" id="world-tech" ${reserve >= TECH_COST && techLv + pendingTech < TECH_MAX && !dis ? '' : 'disabled'}>
        ${w('tech')}（${techLv >= TECH_MAX ? w('maxed') : `${w('cost', { n: TECH_COST })} · ${w('months', { n: TECH_MONTHS })}`}）</button>
    </div>
    ${rows}
    <p class="world-act-note">${w('trade')} ${w('cost', { n: TRADE_COST })} · ${w('truce')} ${w('cost', { n: TRUCE_COST })} · ${w('invest')} ${w('cost', { n: INVEST_COST })} · ${w('months', { n: INVEST_MONTHS })}</p>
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
  const chips = [];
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
  return `<div class="world-clock" id="world-clock">
    <span class="world-date" id="world-date">${dateStr(state.year, state.month + 1)}</span>
    <button class="btn small" id="world-pause">${paused ? w('resume') : w('pause')}</button>
    ${[1, 2, 3].map((n) => `<button class="btn small ${!paused && speed === n ? 'active' : ''}" data-speed="${n}">${w('speed', { n })}</button>`).join('')}
    ${chips.join('')}
  </div>`;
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
  const me = factionInfo(state, state.player);
  const myLands = territoriesOf(state, state.player).length;
  root.innerHTML = `
    <div class="world-head">
      <button class="btn small" id="world-back">${w('back')}</button>
      <h2>${w('title')}</h2>
      <button class="btn small ghost" id="world-rules-btn">${w('rules')}</button>
      <button class="btn small ghost" id="world-history-btn">${w('history')}</button>
      <button class="btn small ghost" id="world-change">${w('changeFaction')}</button>
    </div>
    <div id="world-rules" class="world-rules" hidden>${rulesHtml()}</div>
    ${clockBarHtml()}
    <div class="world-layout">
      <div class="world-map-wrap ${view.k >= 1.45 ? 'zoomed' : ''}">
        <div class="world-bigfaction" id="world-bigfaction" style="color:${me.color}">${esc(fname(state.player))}</div>
        <div class="world-yearbar">
          <span class="world-year" id="world-year">${dateStr(state.year, state.month + 1)}</span>
          <span class="world-year-track"><span class="world-year-fill" id="world-year-fill" style="width:${Math.min(100, state.tick / 240 * 100)}%"></span></span>
          <span>${WORLD_END_YEAR}</span>
        </div>
        ${mapSvg()}
        <div class="world-banner" id="world-banner"></div>
        <div class="world-zoom">
          <button class="btn small" id="world-zoom-in">${w('zoomIn')}</button>
          <button class="btn small" id="world-zoom-out">${w('zoomOut')}</button>
          <button class="btn small" id="world-zoom-reset">${w('zoomReset')}</button>
        </div>
      </div>
      <aside class="world-side">
        <div class="world-stats" id="world-stats">${statsHtml(myLands)}</div>
        ${selboxHtml()}
        <div id="world-panels">${militaryHtml()}${actionsHtml()}</div>
        <h3 class="world-h3" id="world-log-title">${showHistory ? w('history') : w('log')}</h3>
        <div id="world-log">${logHtml()}</div>
        <h3 class="world-h3">${w('rank')}</h3>
        <div class="world-rank" id="world-rank">${rankingHtml()}</div>
      </aside>
    </div>`;
  wireGame();
}
function statsHtml(myLands) {
  const lands = myLands != null ? myLands : territoriesOf(state, state.player).length;
  return `
    <div><b>${dateStr(state.year, state.month + 1)}</b></div>
    <div>${w('reserve')}: <b id="world-reserve">${Math.floor(state.reserves[state.player])}</b></div>
    <div>${w('income')}: ${incomeFor(state, state.player)}</div>
    <div>${w('lands')}: ${lands}/${TERRITORIES.length}</div>
    <div>${w('troops')}: ${totalTroops(state, state.player)}</div>
    <div>${w('techLv', { n: state.tech[state.player] || 0 })}</div>`;
}

function updateClockBar() {
  const el = $('#world-clock');
  if (el && state) { el.outerHTML = clockBarHtml(); wireClock(); }
}
function updateDynamic() {
  if (!state || !$('#world-map')) return;
  const targets = modeTargets();
  document.querySelectorAll('#world-map .world-terr').forEach((g) => {
    const id = g.dataset.terr;
    const owner = state.owners[id];
    const shape = g.querySelector('[data-shape]');
    if (shape) shape.setAttribute('fill', fcolor(owner));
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
  const dateEl = $('#world-date'); if (dateEl) dateEl.textContent = dateStr(state.year, state.month + 1);
  const yearEl = $('#world-year'); if (yearEl) yearEl.textContent = dateStr(state.year, state.month + 1);
  const fill = $('#world-year-fill');
  if (fill) fill.style.width = `${Math.min(100, state.tick / 240 * 100)}%`;
  const big = $('#world-bigfaction');
  if (big) { big.textContent = fname(state.player); big.style.color = fcolor(state.player); }
  const stats = $('#world-stats'); if (stats) stats.innerHTML = statsHtml();
  const commit = $('#world-commit');
  if (!commit || document.activeElement !== commit) {
    const selbox = $('#world-selbox');
    if (selbox) { selbox.outerHTML = selboxHtml(); wireSelbox(); }
  }
  const panels = $('#world-panels');
  if (panels) { panels.innerHTML = militaryHtml() + actionsHtml(); wirePanels(); }
  const log = $('#world-log'); if (log) log.innerHTML = logHtml();
  const rank = $('#world-rank'); if (rank) rank.innerHTML = rankingHtml();
  updateClockBar();
}

function pushLog(render, major) {
  logLines.push({ render, major: !!major, date: dateStr(state.year, state.month + 1) });
  if (logLines.length > 200) logLines = logLines.slice(-200);
}
function queueBanner(text) {
  bannerQueue.push(text);
  if (!bannerBusy) void drainBanners();
}
async function drainBanners() {
  bannerBusy = true;
  while (bannerQueue.length) {
    const el = $('#world-banner');
    if (!el) break;
    el.textContent = bannerQueue.shift();
    el.classList.add('show');
    await sleep(1900);
    el.classList.remove('show');
    await sleep(220);
  }
  bannerBusy = false;
}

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
  const cy = my + (dx / len) * len * (lift || 0.18) - len * 0.08;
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
function travelGlyph(fx, fromId, toId, glyph, { dur, size, color, lift }) {
  const a = labelOf(fromId); const b = labelOf(toId);
  const { d, cx, cy } = arcPath(a, b, lift);
  const path = fxEl('path', { d, fill: 'none', stroke: color || '#ffe9a8', 'stroke-width': 2, 'stroke-dasharray': '5 5', opacity: 0.85 });
  fx.appendChild(path);
  const el = fxEl('text', { 'font-size': size || 24, class: 'world-fx-text', fill: color || '#ffe9a8' });
  el.textContent = glyph;
  fx.appendChild(el);
  const t0 = performance.now();
  return new Promise((resolve) => {
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur);
      const [x, y] = quadPoint(a, [cx, cy], b, t);
      el.setAttribute('x', x); el.setAttribute('y', y);
      if (t < 1) requestAnimationFrame(step);
      else { el.remove(); path.remove(); resolve(); }
    };
    requestAnimationFrame(step);
  });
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
  const color = fcolor(ev.actor);
  if (ev.type === 'reinforce') {
    const targets = ev.targets && ev.targets.length ? ev.targets : [{ to: ev.to, amount: ev.amount }];
    await Promise.all(targets.slice(0, 4).map(async (tg) => {
      popTroops(tg.to);
      await floatText(fx, tg.to, `+${tg.amount}`, '#aef2b0', 16);
    }));
  } else if (ev.type === 'attack' || ev.type === 'landing') {
    if (ev.type === 'landing') {
      await travelGlyph(fx, ev.from, ev.to, '⛴', { dur: 700, size: 26, color: '#bfe9ff', lift: 0.05 });
    }
    const count = Math.max(3, Math.min(12, Math.round(ev.amount / 3)));
    const a = labelOf(ev.from); const b = labelOf(ev.to);
    const { d } = arcPath(a, b);
    const arrow = fxEl('path', {
      d, fill: 'none', stroke: '#ff5a4e', 'stroke-width': Math.min(9, 3.5 + ev.amount / 5),
      'stroke-linecap': 'round', opacity: 0.95,
    });
    const headAng = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const head = fxEl('polygon', {
      points: '0,0 -16,-7 -16,7', fill: '#ff5a4e',
      transform: `translate(${b[0]} ${b[1]}) rotate(${headAng * 180 / Math.PI})`,
    });
    fx.appendChild(head);
    fx.appendChild(arrow);
    const len = arrow.getTotalLength ? arrow.getTotalLength() : 200;
    arrow.style.strokeDasharray = String(len);
    arrow.style.strokeDashoffset = String(len);
    arrow.getBoundingClientRect();
    arrow.style.transition = 'stroke-dashoffset .45s ease';
    arrow.style.strokeDashoffset = '0';
    await travelDots(fx, ev.from, ev.to, { color: '#ffb3ab', count, dur: 480, r: 3.6 });
    if (ev.captured) {
      await Promise.all([burst(fx, ev.to, color, 16), floatText(fx, ev.to, '⚑', color, 26)]);
    } else {
      await Promise.all([
        burst(fx, ev.to, '#9aa3ad', 8),
        travelDots(fx, ev.from, ev.to, { color: '#c8ccd2', count: 4, dur: 380, r: 3, reverse: true }),
      ]);
    }
    arrow.remove(); head.remove();
  } else if (ev.type === 'airstrike') {
    await travelGlyph(fx, ev.from, ev.to, '✈', { dur: 650, size: 36, color: '#ffe9a8', lift: 0.3 });
    await Promise.all([
      burst(fx, ev.to, ev.intercepted ? '#9aa3ad' : '#ff9a3c', ev.intercepted ? 8 : 18, 560),
      floatText(fx, ev.to, ev.intercepted ? '✕' : `-${ev.defenderLoss}`, '#ffb3ab', 19),
    ]);
  } else if (ev.type === 'blockade') {
    await travelGlyph(fx, ev.from, ev.to, '⚓', { dur: 700, size: 26, color: '#bfe9ff', lift: 0.05 });
    await floatText(fx, ev.to, '⚓', '#bfe9ff', 24);
  } else if (ev.type === 'nukeLaunch') {
    await travelGlyph(fx, ev.from, ev.to, '☢', { dur: 900, size: 24, color: '#ff5a4e', lift: 0.55 });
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
  'depressionWarn', 'uprising', 'formalize', 'nuke', 'capital', 'battle', 'incident']);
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
    default: return null;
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
    for (const ne of rep.eventNames || []) {
      pushLog(() => evName(ne), true);
      if (MAJOR_BANNER_KINDS.has(ne.kind)) queueBanner(evName(ne));
      if (ne.kind === 'defeat') {
        playSound('lose', true);
        if (ne.defeated === state.player && !state.spectating) robotEvent('lose');
      }
      if (ne.kind === 'worldwar' || ne.kind === 'nuke' || ne.kind === 'depression') {
        playSound('error', true);
      }
    }
    if (kind === 'attack' || kind === 'landing') {
      playSound(rep.captured ? 'capture' : 'place');
      if (rep.against === state.player && rep.captured && !state.spectating) robotEvent('thinking');
      queueAnimation(rep);
    } else if (['airstrike', 'blockade', 'nukeLaunch', 'trade', 'truce', 'uprising', 'depression'].includes(kind)) {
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
  if (!r.ok) { playSound('error', true); return r; }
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
  } else if (ev.type === 'reinforce') {
    playSound('place');
  }
  for (const ne of ev.eventNames || []) {
    pushLog(() => evName(ne), true);
    if (MAJOR_BANNER_KINDS.has(ne.kind)) queueBanner(evName(ne));
  }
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
  if (state.spectating) {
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
function zoom(factor) {
  view.k = Math.min(3.4, Math.max(0.8, view.k * factor));
  const svg = $('#world-map');
  if (svg) {
    svg.setAttribute('viewBox', `${view.x} ${view.y} ${1000 / view.k} ${540 / view.k}`);
    const wrap = svg.closest('.world-map-wrap');
    if (wrap) wrap.classList.toggle('zoomed', view.k >= 1.45);
  }
}
function wireGame() {
  $('#world-back').addEventListener('click', () => hooks.showView('home'));
  $('#world-change').addEventListener('click', () => { state = null; renderSetup(); });
  $('#world-rules-btn').addEventListener('click', () => {
    const el = $('#world-rules'); el.hidden = !el.hidden; sound.play('select');
  });
  $('#world-history-btn').addEventListener('click', () => {
    showHistory = !showHistory; sound.play('select');
    const title = $('#world-log-title');
    if (title) title.textContent = showHistory ? w('history') : w('log');
    const log = $('#world-log'); if (log) log.innerHTML = logHtml();
  });
  wireClock();
  wireSelbox();
  wirePanels();
  const svg = $('#world-map');
  if (svg) {
    const pointers = new Map();
    let drag = null; let pinch = null;
    const applyView = () => {
      svg.setAttribute('viewBox', `${view.x} ${view.y} ${1000 / view.k} ${540 / view.k}`);
      const wrap = svg.closest('.world-map-wrap');
      if (wrap) wrap.classList.toggle('zoomed', view.k >= 1.45);
    };
    svg.addEventListener('pointerdown', (e) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
      } else if (pointers.size === 2) {
        const [p1, p2] = [...pointers.values()];
        pinch = { d: Math.hypot(p1.x - p2.x, p1.y - p2.y), k: view.k };
        if (drag) drag.moved = true;
      }
    });
    svg.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        const [p1, p2] = [...pointers.values()];
        const d = Math.hypot(p1.x - p2.x, p1.y - p2.y);
        if (pinch.d > 0) {
          view.k = Math.min(3.4, Math.max(0.8, pinch.k * d / pinch.d));
          applyView();
        }
        return;
      }
      if (!drag) return;
      const dx = e.clientX - drag.x; const dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 6) drag.moved = true;
      if (drag.moved) {
        const scale = (1000 / view.k) / svg.clientWidth;
        view.x = drag.vx - dx * scale; view.y = drag.vy - dy * scale;
        applyView();
      }
    });
    const endPointer = (e) => {
      const wasDrag = drag && drag.moved;
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (pointers.size === 0) drag = null;
      if (wasDrag || !state || state.phase !== 'playing' || defeatModalOpen) return;
      const g = e.target.closest && e.target.closest('[data-terr]');
      if (!g) return;
      onTerritoryClick(g.dataset.terr);
    };
    svg.addEventListener('pointerup', endPointer);
    svg.addEventListener('pointercancel', endPointer);
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      zoom(e.deltaY < 0 ? 1.18 : 0.85);
    }, { passive: false });
  }
  const zi = $('#world-zoom-in'); if (zi) zi.addEventListener('click', () => zoom(1.3));
  const zo = $('#world-zoom-out'); if (zo) zo.addEventListener('click', () => zoom(0.75));
  const zr = $('#world-zoom-reset');
  if (zr) zr.addEventListener('click', () => { view = { x: 0, y: 0, k: 1 }; renderGame(); });
}

function onTerritoryClick(id) {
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
    return;
  }
  if (!state.spectating && selected && state.owners[selected] === state.player
    && ADJACENCY[selected].includes(id)) {
    if (state.troops[selected] < 2) { sound.play('error'); hooks.toast(w('enemyHint')); return; }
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
}
