// world.js —— 世界棋局界面（2026-12-19 新增；2026-12-26 大改：71 块领地、
// 贸易/基建/停战/科技动作面板、每动作动画、进攻路线箭头、重大事件横幅与事件史、
// AI 动画可跳过、标签按面积分级、双指缩放）。规则在 shared/world.js，本文件只管
// 渲染与交互；新增样式注入本文件 <style>，不改 style.css。
import {
  FACTIONS, FACTION_BY_ID, TERRITORIES, TERRITORY_BY_ID, ADJACENCY, EVENTS,
  NEUTRAL, NEUTRAL_COLOR, WORLD_END_YEAR,
  TRADE_COST, TRADE_COOLDOWN, INVEST_COST, INVEST_MAX, TRUCE_COST, TRUCE_YEARS,
  TECH_COST, TECH_MAX,
  createWorldGame, applyAction, endTurn, settle,
  territoriesOf, totalTroops, incomeFor, canTrade, tradeGain, truceActive,
  recentlyHostile, factionsBorder,
} from './shared/world.js';
import { getLang, onLangChange, t } from './i18n.js';
import { sound } from './sound.js';
import { robotEvent } from './robot.js?v=20261226b';
import { showGameOverSplash } from './gameover-splash.js';

const L = {
  zh: {
    title: '世界棋局', sub: '选一个势力，从 2026 年开始扩张——占领六成世界，或在 2045 年结算时领地最多者胜。',
    pickFaction: '选择势力', difficulty: 'AI 难度', start: '开始推演', rules: '玩法说明', back: '‹ 首页',
    year: '{y} 年', reserve: '预备队', income: '年收入', lands: '领地', troops: '总兵力',
    endTurn: '结束回合 ▶', aiMoving: '各势力行动中…', skip: '跳过动画 ⏩', restart: '重开一局', changeFaction: '换势力',
    selected: '已选领地', owner: '归属', garrison: '驻军', terrIncome: '收入/年', neutral: '中立',
    reinforce: '增兵', attackHint: '点相邻的敌方/中立领地进攻', ownHint: '这是你的领地：增兵后点相邻领地进攻',
    enemyHint: '先点你与之相邻的领地，再点这里进攻', commit: '派出兵力', doAttack: '进攻！', cancel: '取消',
    log: '战报', history: '事件史', zoomIn: '＋', zoomOut: '－', zoomReset: '复位',
    captured: '{by} 攻占 {to}（原属 {against}）', repelled: '{by} 进攻 {to} 被击退',
    youCaptured: '攻占 {to}！', youRepelled: '进攻 {to} 被击退，损失惨重',
    winTitle: '天下归一', loseTitle: '势力覆灭', settleTitle: '2045 年结算',
    winText: '你占领了六成世界，{faction} 称霸全球！', loseText: '你的领地全部沦陷，{faction} 退出历史舞台。',
    settleWin: '结算时你的领地最多，{faction} 赢下这一局！', settleLose: '结算时 {winner} 领地最多，你排第 {rank}。',
    again: '再来一局', home: '回首页', rank: '势力排行',
    rulesBody: '每回合一年，世界共 71 块领地。你每回合获得预备队（按领地收入），点自己的领地增兵，再点相邻的敌方或中立领地进攻——派出兵力越多胜算越大，但出发地至少留 1 兵。新动作：①贸易：与接壤且近两年未交战的势力通商，花 2 预备队筹备商队，双方各得一笔预备队（随较小一方领地规模增长，至多 +10），同一对势力冷却 3 年、每年至多贸易 2 次。②基建投资：花 8 预备队让一块领地永久 +1 年收入（每地至多 3 级）。③科技投资：花 10 预备队升 1 级科技，攻防各 +4%（至多 5 级）。④停战外交：花 4 预备队向一势力求和，成功则 3 年互不侵犯（对方不明显强于你或已衰弱时接受；被拒退一半费用）。AI 势力也会贸易、投资、停战与进攻。重大战事会被命名载入史册：大战役称「会战」、首都陷落、贸易枢纽易主、势力灭亡、停战协定，点「事件史」可回看。占领 60% 领地立即获胜；领地全失判负；到 2045 年仍未分胜负，按领地数排名结算。跨海相邻：白令海峡、大西洋航线（巴西—西非）、太平洋航线、红海航线等。地图可拖动、滚轮/双指/按钮缩放，小领地放大后显示名称。',
    trait: '特性', startLands: '初始领地',
    actions: '内政与外交', trade: '贸易', truce: '停战', tech: '科技投资', invest: '基建投资',
    techLv: '科技 Lv.{n}', infraLv: '基建 Lv.{n}', capital: '首都', hub: '贸易枢纽',
    tradeGain: '双方各 +{n}', tradeCd: '冷却至 {y} 年', hostile: '近两年交战过', noBorder: '不接壤',
    truceUntil: '停战至 {y} 年', truceOk: '与 {faction} 停战协定达成，{n} 年互不侵犯',
    truceNo: '{faction} 拒绝停战（退一半费用）',
    tradeDone: '与 {faction} 通商，双方各得 +{n} 预备队',
    aiTrade: '{by} 与 {partner} 通商（各 +{n}）', aiTruce: '{by} 与 {partner} 达成停战',
    aiTruceNo: '{by} 向 {partner} 求和被拒', aiTech: '{by} 科技升至 Lv.{n}',
    aiInvest: '{by} 在 {to} 投资基建（Lv.{n}）', aiReinforce: '{by} 增兵 {n}',
    youTech: '科技升至 Lv.{n}，攻防 +4%', youInvest: '{to} 基建 Lv.{n}，年收入 +1',
    noHistory: '尚无重大事件——打一场大战役试试。', cost: '花 {n}',
    needReserve: '预备队不足', maxed: '已满级',
  },
  en: {
    title: 'World Conquest', sub: 'Pick a power and expand from 2026 — hold 60% of the world, or lead on territory when 2045 settles it.',
    pickFaction: 'Choose your power', difficulty: 'AI difficulty', start: 'Begin', rules: 'How to play', back: '‹ Home',
    year: 'Year {y}', reserve: 'Reserve', income: 'Income/yr', lands: 'Territories', troops: 'Total troops',
    endTurn: 'End Turn ▶', aiMoving: 'Powers are moving…', skip: 'Skip ⏩', restart: 'Restart', changeFaction: 'Change power',
    selected: 'Selected', owner: 'Owner', garrison: 'Garrison', terrIncome: 'Income/yr', neutral: 'Neutral',
    reinforce: 'Reinforce', attackHint: 'Tap an adjacent enemy/neutral land to attack', ownHint: 'Your land: reinforce, then tap a neighbour to attack',
    enemyHint: 'First tap your adjacent land, then tap here to attack', commit: 'Troops to send', doAttack: 'Attack!', cancel: 'Cancel',
    log: 'War report', history: 'Chronicle', zoomIn: '＋', zoomOut: '－', zoomReset: 'Reset',
    captured: '{by} captured {to} (from {against})', repelled: '{by} was repelled at {to}',
    youCaptured: 'Captured {to}!', youRepelled: 'Attack on {to} repelled with heavy losses',
    winTitle: 'World United', loseTitle: 'Power Fallen', settleTitle: '2045 Settlement',
    winText: 'You hold 60% of the world — {faction} rules the globe!', loseText: 'All your lands have fallen. {faction} exits history.',
    settleWin: 'You lead on territory at settlement — {faction} wins!', settleLose: '{winner} leads on territory; you rank #{rank}.',
    again: 'Play again', home: 'Home', rank: 'Power ranking',
    rulesBody: 'One turn is one year; the world has 71 territories. Each turn you gain reserve troops from territory income: tap your land to reinforce, then tap an adjacent enemy or neutral land to attack — more troops sent means better odds, but leave at least 1 behind. New actions: (1) Trade — open a route with a bordering power you have not fought in 2 years: pay 2 reserve, both sides gain reserve (scales with the smaller power, max +10); same pair cools down 3 years, max 2 trades a year. (2) Infrastructure — pay 8 reserve for +1 yearly income on one territory forever (max 3 levels each). (3) Technology — pay 10 reserve for +4% attack and defense (max 5 levels). (4) Truce — pay 4 reserve to propose 3 years of non-aggression (accepted unless they are clearly stronger; half refunded if refused). AI powers trade, invest, make truces and attack too. Great events enter the chronicle: named battles, fallen capitals, trade hubs changing hands, fallen powers and truces — tap Chronicle to review. Hold 60% of territories to win at once; lose all lands and you fall; in 2045 the power with most territory wins. Sea links include the Bering Strait, Atlantic, Pacific and Red Sea routes. Drag to pan; scroll, pinch or use buttons to zoom — small lands show names when zoomed in.',
    trait: 'Trait', startLands: 'Starting lands',
    actions: 'Domestic & Diplomacy', trade: 'Trade', truce: 'Truce', tech: 'Technology', invest: 'Infrastructure',
    techLv: 'Tech Lv.{n}', infraLv: 'Infra Lv.{n}', capital: 'Capital', hub: 'Trade hub',
    tradeGain: 'both +{n}', tradeCd: 'cooldown to {y}', hostile: 'fought within 2 yrs', noBorder: 'no border',
    truceUntil: 'truce to {y}', truceOk: 'Truce with {faction}: {n} years of non-aggression',
    truceNo: '{faction} refused the truce (half refunded)',
    tradeDone: 'Trade with {faction}: both gain +{n} reserve',
    aiTrade: '{by} traded with {partner} (+{n} each)', aiTruce: '{by} made a truce with {partner}',
    aiTruceNo: '{by} sued {partner} for peace and was refused', aiTech: '{by} reached Tech Lv.{n}',
    aiInvest: '{by} built infrastructure in {to} (Lv.{n})', aiReinforce: '{by} reinforced +{n}',
    youTech: 'Tech Lv.{n}: +4% attack & defense', youInvest: '{to} infrastructure Lv.{n}: +1 income/yr',
    noHistory: 'No great events yet — fight a major battle.', cost: 'cost {n}',
    needReserve: 'Not enough reserve', maxed: 'Max level',
  },
};
const w = (key, vars) => {
  let s = (L[getLang()] && L[getLang()][key]) || L.zh[key] || key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split('{' + k + '}').join(String(v));
  return s;
};
const fname = (id) => id === NEUTRAL ? w('neutral') : (getLang() === 'en' ? FACTION_BY_ID[id].en : FACTION_BY_ID[id].zh);
const tname = (id) => getLang() === 'en' ? TERRITORY_BY_ID[id].en : TERRITORY_BY_ID[id].zh;
const fcolor = (id) => id === NEUTRAL ? NEUTRAL_COLOR : FACTION_BY_ID[id].color;
const evName = (ev) => getLang() === 'en' ? ev.en : ev.zh;

let hooks = { showView: () => {}, toast: () => {} };
let state = null;
let selected = null;
let attackTarget = null;
let busy = false;
let skipFx = false;
let showHistory = false;
let logLines = []; // {text, major}
let view = { x: 0, y: 0, k: 1 };
let pickFaction = 'china';
let pickLevel = 2;
let MAP = null;
async function ensureMap() {
  if (!MAP) MAP = await import('./world-map-data.js?v=20261226b');
  return MAP;
}
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const labelOf = (id) => (MAP && MAP.WORLD_LABELS[id]) || [TERRITORY_BY_ID[id].cx, TERRITORY_BY_ID[id].cy];
const areaOf = (id) => (MAP && MAP.WORLD_AREAS && MAP.WORLD_AREAS[id]) || 100;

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
    border:1px solid #e8bd6a;border-radius:10px;padding:8px 26px;font-size:clamp(17px,3.4vw,26px);
    font-weight:900;letter-spacing:.18em;text-indent:.18em;white-space:nowrap;opacity:0;pointer-events:none;
    box-shadow:0 6px 30px rgba(0,0,0,.7);transition:opacity .25s ease,transform .25s ease}
  .world-banner.show{opacity:1;transform:translateX(-50%) scale(1)}
  .world-skip{position:absolute;right:10px;top:52px;z-index:6}
  .world-actions{margin-top:12px;border-top:1px solid rgba(212,162,78,.3);padding-top:10px}
  .world-act-row{display:flex;align-items:center;gap:6px;padding:3px 0;font-size:13px;flex-wrap:wrap}
  .world-act-row .world-rank-name{flex:1;min-width:64px}
  .world-act-note{opacity:.75;font-size:12px}
  .world-log li.major{color:#ffd76a;font-weight:800}
  .world-history{margin:0;padding-left:20px;font-size:13px;line-height:1.65;max-height:300px;overflow:auto}
  .world-history li{color:#ffd76a}
  .world-fx-text{fill:#ffe9a8;font-weight:900;text-anchor:middle;paint-order:stroke;
    stroke:rgba(0,0,0,.85);stroke-width:3.5px;pointer-events:none}
  @keyframes worldPop{0%{transform:scale(1)}40%{transform:scale(1.7)}100%{transform:scale(1)}}
  .world-pop{transform-origin:center;transform-box:fill-box;animation:worldPop .5s ease}
  `;
  document.head.appendChild(st);
}

export function initWorld(h) {
  hooks = h;
  injectStyle();
  renderSetup();
  onLangChange(() => { if (state) renderGame(); else renderSetup(); });
  // 调试/验证钩子（本地截图与自动化检查用，不影响玩法）
  window.__world = {
    state: () => state,
    act: (a) => playerAction(a),
    setState: (s) => { state = s; renderGame(); },
    start: async (faction, level, seed) => {
      await ensureMap();
      state = createWorldGame({ player: faction || 'china', level: level || 2, seed: seed || 42 });
      selected = territoriesOf(state, state.player)[0] || null;
      logLines = []; busy = false; view = { x: 0, y: 0, k: 1 };
      renderGame();
      return state;
    },
  };
}

export function openWorld() {
  hooks.showView('world');
  ensureMap().catch(() => {});
  if (!state) renderSetup();
  else if (!MAP) ensureMap().then(() => renderGame()).catch(() => {});
}

function factionCards() {
  return FACTIONS.map((f) => {
    const lands = TERRITORIES.filter((x) => x.owner === f.id);
    const troops = lands.reduce((s, x) => s + x.troops, 0);
    return `<button class="world-faction ${pickFaction === f.id ? 'active' : ''}" data-faction="${f.id}" style="--fc:${f.color}">
      <span class="world-faction-name">${esc(getLang() === 'en' ? f.en : f.zh)}</span>
      <span class="world-faction-meta">${w('startLands')} ${lands.length} · ${w('troops')} ${troops}</span>
      <span class="world-faction-trait">${esc(getLang() === 'en' ? f.traitEn : f.traitZh)}</span>
    </button>`;
  }).join('');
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
    <div id="world-rules" class="world-rules" hidden><p>${w('rulesBody')}</p></div>`;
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
    state = createWorldGame({ player: pickFaction, level: pickLevel, seed: (Date.now() % 2147483647) });
    selected = territoriesOf(state, state.player)[0] || null;
    attackTarget = null; logLines = []; busy = false; showHistory = false;
    view = { x: 0, y: 0, k: 1 };
    robotEvent('happy');
    renderGame();
  });
}

function mapSvg(owners, troops, highlight) {
  const polys = TERRITORIES.map((terr) => {
    const owner = owners[terr.id];
    const isSel = selected === terr.id;
    const isTarget = attackTarget === terr.id;
    const isHi = highlight === terr.id;
    const canHit = selected && owner !== state.player && ADJACENCY[selected].includes(terr.id);
    const label = labelOf(terr.id);
    const small = areaOf(terr.id) < 40;
    const shape = MAP && MAP.WORLD_PATHS[terr.id]
      ? `<path d="${MAP.WORLD_PATHS[terr.id]}" fill="${fcolor(owner)}" />`
      : `<polygon points="${terr.poly}" fill="${fcolor(owner)}" />`;
    const hit = areaOf(terr.id) < 80
      ? `<circle class="world-hit" cx="${label[0]}" cy="${label[1]}" r="16" />` : '';
    const flag = terr.capital ? `<text class="world-fx-text" font-size="11" x="${label[0] + 14}" y="${label[1] - 10}">⚑</text>` : '';
    return `<g class="world-terr ${small ? 'small' : ''} ${isSel ? 'sel' : ''} ${isTarget ? 'target' : ''} ${isHi ? 'flash' : ''} ${canHit ? 'hittable' : ''}" data-terr="${terr.id}">
      ${shape}${hit}${flag}
      <text class="world-terr-name" x="${label[0]}" y="${label[1] - 3}">${esc(tname(terr.id))}</text>
      <text class="world-terr-troops" data-troops="${terr.id}" x="${label[0]}" y="${label[1] + 13}">${troops[terr.id]}</text>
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
  const rows = FACTIONS.map((f) => ({
    f, n: territoriesOf(state, f.id).length, troops: totalTroops(state, f.id),
  })).sort((a, b) => b.n - a.n || b.troops - a.troops);
  return rows.map((r) => `<div class="world-rank-row ${r.f.id === state.player ? 'me' : ''}">
    <span class="world-dot" style="background:${r.f.color}"></span>
    <span class="world-rank-name">${esc(fname(r.f.id))}${r.f.id === state.player ? ' ★' : ''}</span>
    <span>${r.n} ${w('lands')} · ${r.troops}</span></div>`).join('');
}

function actionsHtml() {
  const me = state.player;
  const reserve = state.reserves[me];
  const techLv = state.tech[me] || 0;
  const rows = FACTIONS.filter((f) => f.id !== me && territoriesOf(state, f.id).length).map((f) => {
    const border = factionsBorder(state, me, f.id);
    const tradeOk = canTrade(state, me, f.id);
    const cd = state.tradeCd[me < f.id ? `${me}|${f.id}` : `${f.id}|${me}`];
    let note = '';
    if (truceActive(state, me, f.id)) note = w('truceUntil', { y: state.truces[me < f.id ? `${me}|${f.id}` : `${f.id}|${me}`] });
    else if (!border) note = w('noBorder');
    else if (recentlyHostile(state, me, f.id)) note = w('hostile');
    else if (cd != null && state.year < cd) note = w('tradeCd', { y: cd });
    else note = w('tradeGain', { n: tradeGain(state, me, f.id) });
    const truceOk = !truceActive(state, me, f.id) && reserve >= TRUCE_COST && !busy;
    return `<div class="world-act-row">
      <span class="world-dot" style="background:${f.color}"></span>
      <span class="world-rank-name">${esc(fname(f.id))}</span>
      <span class="world-act-note">${esc(note)}</span>
      <button class="btn small" data-trade="${f.id}" ${tradeOk && !busy ? '' : 'disabled'}>${w('trade')}</button>
      <button class="btn small" data-truce="${f.id}" ${truceOk ? '' : 'disabled'}>${w('truce')}</button>
    </div>`;
  }).join('');
  return `<div class="world-actions">
    <h3 class="world-h3">${w('actions')}</h3>
    <div class="world-act-row">
      <span class="world-rank-name">${w('techLv', { n: techLv })}</span>
      <button class="btn small" id="world-tech" ${reserve >= TECH_COST && techLv < TECH_MAX && !busy ? '' : 'disabled'}>
        ${w('tech')}（${techLv >= TECH_MAX ? w('maxed') : w('cost', { n: TECH_COST })}）</button>
    </div>
    ${rows}
    <p class="world-act-note">${w('trade')} ${w('cost', { n: TRADE_COST })} · ${w('truce')} ${w('cost', { n: TRUCE_COST })} · ${w('invest')} ${w('cost', { n: INVEST_COST })}</p>
  </div>`;
}

function renderGame(highlight) {
  const root = $('#world-root');
  if (!root || !state) return;
  const me = FACTION_BY_ID[state.player];
  const myLands = territoriesOf(state, state.player).length;
  const sel = selected ? TERRITORY_BY_ID[selected] : null;
  const selOwner = selected ? state.owners[selected] : null;
  const reserve = state.reserves[state.player];
  const maxCommit = selected && attackTarget ? Math.max(1, state.troops[selected] - 1) : 1;
  const selInfra = selected ? (state.infra[selected] || 0) : 0;
  root.innerHTML = `
    <div class="world-head">
      <button class="btn small" id="world-back">${w('back')}</button>
      <h2>${w('title')}</h2>
      <button class="btn small ghost" id="world-rules-btn">${w('rules')}</button>
      <button class="btn small ghost" id="world-history-btn">${w('history')}</button>
      <button class="btn small ghost" id="world-change">${w('changeFaction')}</button>
    </div>
    <div id="world-rules" class="world-rules" hidden><p>${w('rulesBody')}</p></div>
    <div class="world-layout">
      <div class="world-map-wrap ${view.k >= 1.45 ? 'zoomed' : ''}">
        <div class="world-bigfaction" style="color:${me.color}">${esc(fname(state.player))}</div>
        <div class="world-yearbar">
          <span class="world-year">${w('year', { y: state.year })}</span>
          <span class="world-year-track"><span class="world-year-fill" style="width:${Math.min(100, (state.year - 2026) / (WORLD_END_YEAR - 2026) * 100)}%"></span></span>
          <span>${WORLD_END_YEAR}</span>
        </div>
        ${mapSvg(state.owners, state.troops, highlight)}
        <div class="world-banner" id="world-banner"></div>
        ${busy ? `<button class="btn small world-skip" id="world-skip">${w('skip')}</button>` : ''}
        <div class="world-zoom">
          <button class="btn small" id="world-zoom-in">${w('zoomIn')}</button>
          <button class="btn small" id="world-zoom-out">${w('zoomOut')}</button>
          <button class="btn small" id="world-zoom-reset">${w('zoomReset')}</button>
        </div>
      </div>
      <aside class="world-side">
        <div class="world-stats">
          <div><b>${w('year', { y: state.year })}</b></div>
          <div>${w('reserve')}: <b id="world-reserve">${reserve}</b></div>
          <div>${w('income')}: ${incomeFor(state, state.player)}</div>
          <div>${w('lands')}: ${myLands}/${TERRITORIES.length}</div>
          <div>${w('troops')}: ${totalTroops(state, state.player)}</div>
          <div>${w('techLv', { n: state.tech[state.player] || 0 })}</div>
        </div>
        <div class="world-selbox">
          ${sel ? `<div class="world-sel-name">${esc(tname(sel.id))}${sel.capital ? ` ⚑ ${w('capital')}` : ''}${sel.hub ? ` · ${w('hub')}` : ''}</div>
            <div>${w('owner')}: <span style="color:${fcolor(selOwner)}">${esc(fname(selOwner))}</span> · ${w('garrison')}: ${state.troops[sel.id]} · ${w('terrIncome')}: ${sel.income + selInfra}${selInfra ? `（${w('infraLv', { n: selInfra })}）` : ''}</div>
            <p class="world-hint">${selOwner === state.player ? w('ownHint') : w('enemyHint')}</p>
            ${selOwner === state.player ? `<div class="world-reinforce">
              <span>${w('reinforce')}:</span>
              <button class="btn small" data-reinforce="1" ${reserve < 1 || busy ? 'disabled' : ''}>+1</button>
              <button class="btn small" data-reinforce="5" ${reserve < 1 || busy ? 'disabled' : ''}>+5</button>
              <button class="btn small" data-reinforce="all" ${reserve < 1 || busy ? 'disabled' : ''}>+${reserve}</button>
              <button class="btn small" id="world-invest" ${reserve >= INVEST_COST && selInfra < INVEST_MAX && !busy ? '' : 'disabled'}>${w('invest')}（${selInfra >= INVEST_MAX ? w('maxed') : w('cost', { n: INVEST_COST })}）</button>
            </div>` : ''}`
          : `<p class="world-hint">${w('attackHint')}</p>`}
          ${attackTarget ? `<div class="world-attackbox">
            <div>${esc(tname(selected))} → <b>${esc(tname(attackTarget))}</b>（${esc(fname(state.owners[attackTarget]))} · ${state.troops[attackTarget]}）</div>
            <label>${w('commit')}: <b id="world-commit-val">${maxCommit}</b>
              <input type="range" id="world-commit" min="1" max="${maxCommit}" value="${maxCommit}">
            </label>
            <div class="world-attack-btns">
              <button class="btn primary" id="world-do-attack" ${busy ? 'disabled' : ''}>${w('doAttack')}</button>
              <button class="btn" id="world-cancel-attack">${w('cancel')}</button>
            </div>
          </div>` : ''}
        </div>
        ${actionsHtml()}
        <button class="btn primary world-endturn" id="world-endturn" ${busy || state.phase !== 'playing' ? 'disabled' : ''}>${busy ? w('aiMoving') : w('endTurn')}</button>
        <h3 class="world-h3">${showHistory ? w('history') : w('log')}</h3>
        ${showHistory
          ? `<ol class="world-history">${state.eventHistory.length
              ? state.eventHistory.slice().reverse().map((e) => `<li>${e.year} · ${esc(evName(e))}</li>`).join('')
              : `<li>${w('noHistory')}</li>`}</ol>`
          : `<ol class="world-log">${logLines.slice(-30).reverse().map((x) => `<li class="${x.major ? 'major' : ''}">${esc(x.text)}</li>`).join('')}</ol>`}
        <h3 class="world-h3">${w('rank')}</h3>
        <div class="world-rank">${rankingHtml()}</div>
      </aside>
    </div>`;
  wireGame();
}

function pushLog(text, major) { logLines.push({ text: `${state.year} · ${text}`, major: !!major }); }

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
// 沿弧线移动的粒子群；返回 Promise，dur 毫秒
function travelDots(fx, fromId, toId, { color, count, dur, r, reverse }) {
  const a = labelOf(fromId); const b = labelOf(toId);
  const { d, cx, cy } = arcPath(a, b);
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
      if (t < 1 && !skipFx) requestAnimationFrame(step);
      else { path.remove(); dots.forEach((d2) => d2.remove()); resolve(); }
    };
    requestAnimationFrame(step);
  });
}
function burst(fx, terrId, color, count) {
  const [x, y] = labelOf(terrId);
  const parts = [];
  for (let i = 0; i < (count || 14); i++) {
    const ang = (i / (count || 14)) * Math.PI * 2;
    const c = fxEl('circle', { cx: x, cy: y, r: 3, fill: color });
    fx.appendChild(c);
    parts.push({ c, dx: Math.cos(ang) * (26 + (i % 3) * 10), dy: Math.sin(ang) * (26 + (i % 3) * 10) });
  }
  const ring = fxEl('circle', { cx: x, cy: y, r: 6, fill: 'none', stroke: color, 'stroke-width': 3 });
  fx.appendChild(ring);
  const t0 = performance.now();
  return new Promise((resolve) => {
    const step = (now) => {
      const t = Math.min(1, (now - t0) / 480);
      parts.forEach((p) => {
        p.c.setAttribute('cx', x + p.dx * t); p.c.setAttribute('cy', y + p.dy * t);
        p.c.setAttribute('opacity', 1 - t);
      });
      ring.setAttribute('r', 6 + t * 34); ring.setAttribute('opacity', 1 - t);
      if (t < 1 && !skipFx) requestAnimationFrame(step);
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
      if (t < 1 && !skipFx) requestAnimationFrame(step);
      else { el.remove(); resolve(); }
    };
    requestAnimationFrame(step);
  });
}
let bannerTimer = null;
function showBanner(text) {
  const el = $('#world-banner');
  if (!el) return;
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => el.classList.remove('show'), 1700);
}
function popTroops(terrId) {
  const el = document.querySelector(`[data-troops="${terrId}"]`);
  if (el) { el.classList.remove('world-pop'); void el.getBBox; el.classList.add('world-pop'); }
}

// 播放一个动作事件的动画（玩家与 AI 共用）；skipFx 时立即返回
async function animateEvent(ev) {
  if (skipFx || !ev) return;
  const fx = $('#world-fx');
  if (!fx) return;
  const color = fcolor(ev.actor);
  if (ev.type === 'reinforce') {
    const targets = ev.targets && ev.targets.length ? ev.targets : [{ to: ev.to, amount: ev.amount }];
    await Promise.all(targets.slice(0, 6).map(async (tg) => {
      popTroops(tg.to);
      await floatText(fx, tg.to, `+${tg.amount}`, '#aef2b0', 16);
    }));
  } else if (ev.type === 'attack') {
    const count = Math.max(3, Math.min(12, Math.round(ev.amount / 3)));
    // 进攻箭头：弧线 + 粒子（数量反映兵力）+ 箭头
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
  } else if (ev.type === 'trade' && ev.from && ev.to) {
    await Promise.all([
      travelDots(fx, ev.from, ev.to, { color: '#ffd76a', count: 6, dur: 560, r: 4.6 }),
      travelDots(fx, ev.from, ev.to, { color: '#fff3c4', count: 6, dur: 560, r: 3.8, reverse: true }),
    ]);
    await Promise.all([
      floatText(fx, ev.from, `+${ev.gain}`, '#ffd76a', 16),
      floatText(fx, ev.to, `+${ev.gain}`, '#ffd76a', 16),
    ]);
  } else if (ev.type === 'invest' && ev.to) {
    const [x, y] = labelOf(ev.to);
    const bars = [0, 1, 2].map((i) => {
      const rect = fxEl('rect', { x: x - 14 + i * 10, y: y + 16, width: 7, height: 0, fill: '#ffd76a', stroke: 'rgba(0,0,0,.6)' });
      fx.appendChild(rect); return rect;
    });
    const t0 = performance.now();
    await new Promise((resolve) => {
      const step = (now) => {
        const t = Math.min(1, (now - t0) / 520);
        bars.forEach((rect, i) => {
          const h = Math.max(0, t * (12 + i * 8));
          rect.setAttribute('height', h); rect.setAttribute('y', y + 16 - h);
        });
        if (t < 1 && !skipFx) requestAnimationFrame(step); else resolve();
      };
      requestAnimationFrame(step);
    });
    await floatText(fx, ev.to, `▲ Lv.${ev.level}`, '#ffd76a', 16);
    bars.forEach((r) => r.remove());
  } else if (ev.type === 'tech' && ev.to) {
    await Promise.all([burst(fx, ev.to, '#7fd4ff', 12),
      floatText(fx, ev.to, `✦ Lv.${ev.level}`, '#7fd4ff', 19)]);
  } else if (ev.type === 'truce' && ev.from && ev.to) {
    const col = ev.accepted ? '#8ef2b0' : '#ff8a7a';
    await travelDots(fx, ev.from, ev.to, { color: col, count: 5, dur: 480, r: 3.4 });
    await floatText(fx, ev.to, ev.accepted ? '☮' : '✕', col, 24);
  }
}

async function playerAction(action) {
  if (busy || !state || state.phase !== 'playing') return null;
  const r = applyAction(state, { ...action, actor: state.player });
  if (!r.ok) { sound.play('error'); return r; }
  state = settle(r.state);
  const ev = r.event;
  if (ev.type === 'attack') {
    if (ev.captured) {
      sound.play('capture'); robotEvent('happy'); selected = ev.to;
      pushLog(w('youCaptured', { to: tname(ev.to) }));
    } else {
      sound.play('error'); robotEvent('thinking');
      pushLog(w('youRepelled', { to: tname(ev.to) }));
    }
  } else if (ev.type === 'trade') {
    sound.play('chat'); pushLog(w('tradeDone', { faction: fname(ev.partner), n: ev.gain }));
  } else if (ev.type === 'truce') {
    sound.play(ev.accepted ? 'chat' : 'error');
    pushLog(ev.accepted
      ? w('truceOk', { faction: fname(ev.partner), n: TRUCE_YEARS })
      : w('truceNo', { faction: fname(ev.partner) }));
  } else if (ev.type === 'tech') {
    sound.play('select'); pushLog(w('youTech', { n: ev.level }));
  } else if (ev.type === 'invest') {
    sound.play('place'); pushLog(w('youInvest', { to: tname(ev.to), n: ev.level }));
  } else if (ev.type === 'reinforce') {
    sound.play('place');
  }
  for (const ne of ev.eventNames || []) pushLog(evName(ne), true);
  renderGame(ev.to);
  busy = true; skipFx = false;
  await animateEvent(ev);
  busy = false;
  renderGame(ev.to);
  for (const ne of ev.eventNames || []) showBanner(evName(ne));
  maybeGameOver();
  return r;
}

function wireGame() {
  $('#world-back').addEventListener('click', () => hooks.showView('home'));
  $('#world-change').addEventListener('click', () => { state = null; renderSetup(); });
  $('#world-rules-btn').addEventListener('click', () => {
    const el = $('#world-rules'); el.hidden = !el.hidden; sound.play('select');
  });
  $('#world-history-btn').addEventListener('click', () => {
    showHistory = !showHistory; sound.play('select'); renderGame();
  });
  const skipBtn = $('#world-skip');
  if (skipBtn) skipBtn.addEventListener('click', () => { skipFx = true; });
  root_queryAll('[data-reinforce]').forEach((b) => b.addEventListener('click', () => {
    const n = b.dataset.reinforce === 'all' ? state.reserves[state.player] : Number(b.dataset.reinforce);
    void playerAction({ type: 'reinforce', to: selected, amount: n });
  }));
  const investBtn = $('#world-invest');
  if (investBtn) investBtn.addEventListener('click', () => {
    void playerAction({ type: 'invest', to: selected });
  });
  const techBtn = $('#world-tech');
  if (techBtn) techBtn.addEventListener('click', () => { void playerAction({ type: 'tech' }); });
  root_queryAll('[data-trade]').forEach((b) => b.addEventListener('click', () => {
    void playerAction({ type: 'trade', partner: b.dataset.trade });
  }));
  root_queryAll('[data-truce]').forEach((b) => b.addEventListener('click', () => {
    void playerAction({ type: 'truce', partner: b.dataset.truce });
  }));
  const commit = $('#world-commit');
  if (commit) commit.addEventListener('input', () => { $('#world-commit-val').textContent = commit.value; });
  const cancel = $('#world-cancel-attack');
  if (cancel) cancel.addEventListener('click', () => { attackTarget = null; renderGame(); });
  const doAtk = $('#world-do-attack');
  if (doAtk) doAtk.addEventListener('click', () => {
    const send = commit ? Number(commit.value) : 1;
    const from = selected; const to = attackTarget;
    attackTarget = null;
    void playerAction({ type: 'attack', from, to, amount: send });
  });
  const endBtn = $('#world-endturn');
  if (endBtn) endBtn.addEventListener('click', () => { void runAiTurn(); });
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
      if (wasDrag || busy || state.phase !== 'playing') return;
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
function root_queryAll(sel) { return [...document.querySelectorAll('#world-root ' + sel)]; }
function zoom(factor) {
  view.k = Math.min(3.4, Math.max(0.8, view.k * factor));
  const svg = $('#world-map');
  if (svg) {
    svg.setAttribute('viewBox', `${view.x} ${view.y} ${1000 / view.k} ${540 / view.k}`);
    const wrap = svg.closest('.world-map-wrap');
    if (wrap) wrap.classList.toggle('zoomed', view.k >= 1.45);
  }
}

function onTerritoryClick(id) {
  const owner = state.owners[id];
  if (owner === state.player) {
    selected = id; attackTarget = null; sound.play('select'); renderGame();
    return;
  }
  if (selected && state.owners[selected] === state.player && ADJACENCY[selected].includes(id)) {
    if (state.troops[selected] < 2) { sound.play('error'); hooks.toast(w('enemyHint')); return; }
    if (owner !== NEUTRAL && truceActive(state, state.player, owner)) {
      sound.play('error'); hooks.toast(w('truceUntil', { y: state.truces[state.player < owner ? `${state.player}|${owner}` : `${owner}|${state.player}`] }));
      return;
    }
    attackTarget = id; sound.play('select'); renderGame();
    return;
  }
  sound.play('select');
  const prev = selected;
  selected = id; attackTarget = null; renderGame();
  selected = prev && state.owners[prev] === state.player ? prev : id;
}

function reportLog(rep) {
  const by = fname(rep.by || rep.actor);
  switch (rep.kind) {
    case 'attack': return w(rep.captured ? 'captured' : 'repelled', { by, to: tname(rep.to), against: fname(rep.against) });
    case 'trade': return w('aiTrade', { by, partner: fname(rep.partner), n: rep.gain });
    case 'truce': return w(rep.accepted ? 'aiTruce' : 'aiTruceNo', { by, partner: fname(rep.partner) });
    case 'tech': return w('aiTech', { by, n: rep.level });
    case 'invest': return w('aiInvest', { by, to: tname(rep.to), n: rep.level });
    case 'reinforce': return w('aiReinforce', { by, n: rep.amount });
    default: return '';
  }
}

async function runAiTurn() {
  if (busy || state.phase !== 'playing') return;
  busy = true; skipFx = false; attackTarget = null;
  sound.play('turn'); robotEvent('thinking');
  renderGame();
  const { state: next, reports } = endTurn(state);
  for (const rep of reports) {
    if (rep.kind === 'event') {
      state = { ...state, owners: rep.owners, troops: rep.troops, year: rep.year };
      const ev = EVENTS.find((x) => x.id === rep.eventId);
      if (ev) {
        const desc = (getLang() === 'en' ? ev.descEn : ev.descZh).split('{faction}').join(fname(rep.faction));
        pushLog(`${getLang() === 'en' ? ev.en : ev.zh}：${desc}`);
        if (!skipFx) hooks.toast(`${getLang() === 'en' ? ev.en : ev.zh} · ${desc}`, 3400);
      }
      sound.play('chat');
      renderGame();
      if (!skipFx) await sleep(420);
      continue;
    }
    state = { ...state, owners: rep.owners, troops: rep.troops };
    const line = reportLog(rep);
    if (line) pushLog(line);
    for (const ne of rep.eventNames || []) pushLog(evName(ne), true);
    if (rep.kind === 'attack') {
      sound.play(rep.captured ? 'capture' : 'place');
      if (rep.against === state.player && rep.captured) robotEvent('thinking');
    }
    renderGame(rep.to);
    if (!skipFx) {
      await animateEvent(rep);
      for (const ne of rep.eventNames || []) showBanner(evName(ne));
      if ((rep.eventNames || []).length) await sleep(650);
    }
  }
  state = next;
  busy = false; skipFx = false;
  if (selected && state.owners[selected] !== state.player) {
    selected = territoriesOf(state, state.player)[0] || null;
  }
  renderGame();
  maybeGameOver();
}

async function maybeGameOver() {
  if (!state || state.phase !== 'finished') return;
  const won = state.winner === state.player;
  if (won) { sound.playClip('win'); robotEvent('win'); }
  else { sound.playClip('lose'); robotEvent('lose'); }
  await showGameOverSplash({
    win: won,
    caption: getLang() === 'en' ? (won ? 'You Win' : 'You Lose') : (won ? '你 赢 了' : '你 输 了'),
  });
  const ranked = FACTIONS.map((f) => ({ f, n: territoriesOf(state, f.id).length }))
    .sort((a, b) => b.n - a.n);
  const myRank = ranked.findIndex((r) => r.f.id === state.player) + 1;
  let title; let text;
  if (state.reason === 'domination' && won) { title = w('winTitle'); text = w('winText', { faction: fname(state.player) }); }
  else if (state.reason === 'eliminated') { title = w('loseTitle'); text = w('loseText', { faction: fname(state.player) }); }
  else if (won) { title = w('settleTitle'); text = w('settleWin', { faction: fname(state.player) }); }
  else { title = w('settleTitle'); text = w('settleLose', { winner: fname(state.winner), rank: myRank }); }
  const root = $('#world-root');
  const overlay = document.createElement('div');
  overlay.className = 'world-over';
  overlay.innerHTML = `<div class="world-over-card">
    <h2>${esc(title)}</h2><p>${esc(text)}</p>
    <div class="world-rank">${rankingHtml()}</div>
    <div class="world-over-btns">
      <button class="btn primary" id="world-again">${w('again')}</button>
      <button class="btn" id="world-over-home">${w('home')}</button>
    </div></div>`;
  root.appendChild(overlay);
  $('#world-again').addEventListener('click', () => { state = null; renderSetup(); });
  $('#world-over-home').addEventListener('click', () => hooks.showView('home'));
}
