// world.js —— 世界棋局界面（2026-12-19 新增，单人 vs AI）。
// 视觉借鉴地图沙盘推演：深色底图、势力分色发光描边、主势力大字压图、
// 年份时间轴、兵力数字。规则在 shared/world.js，本文件只管渲染与交互。
import {
  FACTIONS, FACTION_BY_ID, TERRITORIES, TERRITORY_BY_ID, ADJACENCY, EVENTS,
  NEUTRAL, NEUTRAL_COLOR, WORLD_END_YEAR,
  createWorldGame, reinforce, attack, endTurn, settle,
  territoriesOf, totalTroops, incomeFor,
} from './shared/world.js';
import { getLang, onLangChange, t } from './i18n.js';
import { sound } from './sound.js';
import { robotEvent } from './robot.js?v=20261219g';
import { showGameOverSplash } from './gameover-splash.js';

const L = {
  zh: {
    title: '世界棋局', sub: '选一个势力，从 2026 年开始扩张——占领六成世界，或在 2045 年结算时领地最多者胜。',
    pickFaction: '选择势力', difficulty: 'AI 难度', start: '开始推演', rules: '玩法说明', back: '‹ 首页',
    year: '{y} 年', reserve: '预备队', income: '年收入', lands: '领地', troops: '总兵力',
    endTurn: '结束回合 ▶', aiMoving: '各势力行动中…', restart: '重开一局', changeFaction: '换势力',
    selected: '已选领地', owner: '归属', garrison: '驻军', terrIncome: '收入/年', neutral: '中立',
    reinforce: '增兵', attackHint: '点相邻的敌方/中立领地进攻', ownHint: '这是你的领地：增兵后点相邻领地进攻',
    enemyHint: '先点你与之相邻的领地，再点这里进攻', commit: '派出兵力', doAttack: '进攻！', cancel: '取消',
    log: '战报', zoomIn: '＋', zoomOut: '－', zoomReset: '复位',
    captured: '{by} 攻占 {to}（原属 {against}）', repelled: '{by} 进攻 {to} 被击退',
    youCaptured: '攻占 {to}！', youRepelled: '进攻 {to} 被击退，损失惨重',
    winTitle: '天下归一', loseTitle: '势力覆灭', settleTitle: '2045 年结算',
    winText: '你占领了六成世界，{faction} 称霸全球！', loseText: '你的领地全部沦陷，{faction} 退出历史舞台。',
    settleWin: '结算时你的领地最多，{faction} 赢下这一局！', settleLose: '结算时 {winner} 领地最多，你排第 {rank}。',
    again: '再来一局', home: '回首页', rank: '势力排行',
    rulesBody: '每回合一年。你每回合获得预备队（按领地收入），点自己的领地增兵，再点相邻的敌方或中立领地进攻——派出兵力越多胜算越大，但出发地至少留 1 兵。结束回合后其余势力 AI 依次扩张进攻，随机事件（丰收、科技突破、经济危机、叛乱等）会影响兵力。占领 60% 领地立即获胜；领地全失判负；到 2045 年仍未分胜负，按领地数排名结算。跨海相邻：白令海峡（阿拉斯加—西伯利亚）、大西洋航线（巴西—西非）、太平洋航线（太平洋诸岛—美国西部/日本）。地图可拖动、滚轮或按钮缩放。',
    trait: '特性', startLands: '初始领地',
  },
  en: {
    title: 'World Conquest', sub: 'Pick a power and expand from 2026 — hold 60% of the world, or lead on territory when 2045 settles it.',
    pickFaction: 'Choose your power', difficulty: 'AI difficulty', start: 'Begin', rules: 'How to play', back: '‹ Home',
    year: 'Year {y}', reserve: 'Reserve', income: 'Income/yr', lands: 'Territories', troops: 'Total troops',
    endTurn: 'End Turn ▶', aiMoving: 'Powers are moving…', restart: 'Restart', changeFaction: 'Change power',
    selected: 'Selected', owner: 'Owner', garrison: 'Garrison', terrIncome: 'Income/yr', neutral: 'Neutral',
    reinforce: 'Reinforce', attackHint: 'Tap an adjacent enemy/neutral land to attack', ownHint: 'Your land: reinforce, then tap a neighbour to attack',
    enemyHint: 'First tap your adjacent land, then tap here to attack', commit: 'Troops to send', doAttack: 'Attack!', cancel: 'Cancel',
    log: 'War report', zoomIn: '＋', zoomOut: '－', zoomReset: 'Reset',
    captured: '{by} captured {to} (from {against})', repelled: '{by} was repelled at {to}',
    youCaptured: 'Captured {to}!', youRepelled: 'Attack on {to} repelled with heavy losses',
    winTitle: 'World United', loseTitle: 'Power Fallen', settleTitle: '2045 Settlement',
    winText: 'You hold 60% of the world — {faction} rules the globe!', loseText: 'All your lands have fallen. {faction} exits history.',
    settleWin: 'You lead on territory at settlement — {faction} wins!', settleLose: '{winner} leads on territory; you rank #{rank}.',
    again: 'Play again', home: 'Home', rank: 'Power ranking',
    rulesBody: 'One turn is one year. Each turn you gain reserve troops from territory income: tap your land to reinforce, then tap an adjacent enemy or neutral land to attack — more troops sent means better odds, but leave at least 1 behind. After you end the turn, AI powers expand and attack, and random events (harvests, breakthroughs, crises, rebellions) shift troop counts. Hold 60% of territories to win at once; lose all lands and you fall; in 2045 the power with most territory wins. Sea links: Bering Strait (Alaska–Siberia), Atlantic route (Brazil–West Africa), Pacific route (Pacific Islands–US West/Japan). Drag to pan, scroll or use buttons to zoom.',
    trait: 'Trait', startLands: 'Starting lands',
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

let hooks = { showView: () => {}, toast: () => {} };
let state = null;
let selected = null;      // 已选己方领地
let attackTarget = null;  // 待确认进攻目标
let busy = false;         // AI 行动动画中
let logLines = [];
let view = { x: 0, y: 0, k: 1 }; // 地图缩放平移（viewBox 操作）
let pickFaction = 'china';
let pickLevel = 2;
let MAP = null; // 精确轮廓数据懒加载（world-map-data.js，Natural Earth 公开数据）
async function ensureMap() {
  if (!MAP) MAP = await import('./world-map-data.js?v=20261219g');
  return MAP;
}

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function initWorld(h) {
  hooks = h;
  renderSetup();
  onLangChange(() => { if (state) renderGame(); else renderSetup(); });
}

export function openWorld() {
  hooks.showView('world');
  ensureMap().catch(() => {}); // 后台预载轮廓数据，点开始不等待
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
    attackTarget = null; logLines = []; busy = false;
    view = { x: 0, y: 0, k: 1 };
    robotEvent('happy');
    renderGame();
  });
}

const SMALL_HIT = new Set(['iceland', 'uk', 'korea', 'japan', 'madagascar', 'new_zealand', 'pacific', 'central_america']);
function mapSvg(owners, troops, highlight) {
  const polys = TERRITORIES.map((terr) => {
    const owner = owners[terr.id];
    const isSel = selected === terr.id;
    const isTarget = attackTarget === terr.id;
    const isHi = highlight === terr.id;
    const canHit = selected && owner !== state.player && ADJACENCY[selected].includes(terr.id);
    const label = (MAP && MAP.WORLD_LABELS[terr.id]) || [terr.cx, terr.cy];
    const shape = MAP && MAP.WORLD_PATHS[terr.id]
      ? `<path d="${MAP.WORLD_PATHS[terr.id]}" fill="${fcolor(owner)}" />`
      : `<polygon points="${terr.poly}" fill="${fcolor(owner)}" />`;
    const hit = SMALL_HIT.has(terr.id)
      ? `<circle class="world-hit" cx="${label[0]}" cy="${label[1]}" r="17" />` : '';
    return `<g class="world-terr ${isSel ? 'sel' : ''} ${isTarget ? 'target' : ''} ${isHi ? 'flash' : ''} ${canHit ? 'hittable' : ''}" data-terr="${terr.id}">
      ${shape}${hit}
      <text class="world-terr-name" x="${label[0]}" y="${label[1] - 4}">${esc(tname(terr.id))}</text>
      <text class="world-terr-troops" x="${label[0]}" y="${label[1] + 14}">${troops[terr.id]}</text>
    </g>`;
  }).join('');
  const vb = `${view.x} ${view.y} ${1000 / view.k} ${540 / view.k}`;
  return `<svg id="world-map" viewBox="${vb}" role="img" aria-label="${w('title')}">
    <rect class="world-ocean" x="-400" y="-300" width="1800" height="1200" />
    ${polys}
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

function renderGame(highlight) {
  const root = $('#world-root');
  if (!root || !state) return;
  const me = FACTION_BY_ID[state.player];
  const myLands = territoriesOf(state, state.player).length;
  const sel = selected ? TERRITORY_BY_ID[selected] : null;
  const selOwner = selected ? state.owners[selected] : null;
  const maxCommit = selected && attackTarget ? Math.max(1, state.troops[selected] - 1) : 1;
  root.innerHTML = `
    <div class="world-head">
      <button class="btn small" id="world-back">${w('back')}</button>
      <h2>${w('title')}</h2>
      <button class="btn small ghost" id="world-rules-btn">${w('rules')}</button>
      <button class="btn small ghost" id="world-change">${w('changeFaction')}</button>
    </div>
    <div id="world-rules" class="world-rules" hidden><p>${w('rulesBody')}</p></div>
    <div class="world-layout">
      <div class="world-map-wrap">
        <div class="world-bigfaction" style="color:${me.color}">${esc(fname(state.player))}</div>
        <div class="world-yearbar">
          <span class="world-year">${w('year', { y: state.year })}</span>
          <span class="world-year-track"><span class="world-year-fill" style="width:${Math.min(100, (state.year - 2026) / (WORLD_END_YEAR - 2026) * 100)}%"></span></span>
          <span>${WORLD_END_YEAR}</span>
        </div>
        ${mapSvg(state.owners, state.troops, highlight)}
        <div class="world-zoom">
          <button class="btn small" id="world-zoom-in">${w('zoomIn')}</button>
          <button class="btn small" id="world-zoom-out">${w('zoomOut')}</button>
          <button class="btn small" id="world-zoom-reset">${w('zoomReset')}</button>
        </div>
      </div>
      <aside class="world-side">
        <div class="world-stats">
          <div><b>${w('year', { y: state.year })}</b></div>
          <div>${w('reserve')}: <b id="world-reserve">${state.reserve}</b></div>
          <div>${w('income')}: ${incomeFor(state, state.player)}</div>
          <div>${w('lands')}: ${myLands}/${TERRITORIES.length}</div>
          <div>${w('troops')}: ${totalTroops(state, state.player)}</div>
        </div>
        <div class="world-selbox">
          ${sel ? `<div class="world-sel-name">${esc(tname(sel.id))}</div>
            <div>${w('owner')}: <span style="color:${fcolor(selOwner)}">${esc(fname(selOwner))}</span> · ${w('garrison')}: ${state.troops[sel.id]} · ${w('terrIncome')}: ${sel.income}</div>
            <p class="world-hint">${selOwner === state.player ? w('ownHint') : w('enemyHint')}</p>
            ${selOwner === state.player ? `<div class="world-reinforce">
              <span>${w('reinforce')}:</span>
              <button class="btn small" data-reinforce="1" ${state.reserve < 1 || busy ? 'disabled' : ''}>+1</button>
              <button class="btn small" data-reinforce="5" ${state.reserve < 1 || busy ? 'disabled' : ''}>+5</button>
              <button class="btn small" data-reinforce="all" ${state.reserve < 1 || busy ? 'disabled' : ''}>+${state.reserve}</button>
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
        <button class="btn primary world-endturn" id="world-endturn" ${busy || state.phase !== 'playing' ? 'disabled' : ''}>${busy ? w('aiMoving') : w('endTurn')}</button>
        <h3 class="world-h3">${w('rank')}</h3>
        <div class="world-rank">${rankingHtml()}</div>
        <h3 class="world-h3">${w('log')}</h3>
        <ol class="world-log">${logLines.slice(-30).reverse().map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
      </aside>
    </div>`;
  wireGame();
}

function pushLog(text) { logLines.push(`${state.year} · ${text}`); }

function wireGame() {
  $('#world-back').addEventListener('click', () => hooks.showView('home'));
  $('#world-change').addEventListener('click', () => { state = null; renderSetup(); });
  $('#world-rules-btn').addEventListener('click', () => {
    const el = $('#world-rules'); el.hidden = !el.hidden; sound.play('select');
  });
  root_queryAll('[data-reinforce]').forEach((b) => b.addEventListener('click', () => {
    const n = b.dataset.reinforce === 'all' ? state.reserve : Number(b.dataset.reinforce);
    const r = reinforce(state, selected, n);
    if (r.ok) { state = r.state; sound.play('place'); renderGame(); }
  }));
  const commit = $('#world-commit');
  if (commit) commit.addEventListener('input', () => { $('#world-commit-val').textContent = commit.value; });
  const cancel = $('#world-cancel-attack');
  if (cancel) cancel.addEventListener('click', () => { attackTarget = null; renderGame(); });
  const doAtk = $('#world-do-attack');
  if (doAtk) doAtk.addEventListener('click', () => {
    const send = commit ? Number(commit.value) : 1;
    const from = selected; const to = attackTarget;
    const r = attack(state, from, to, send);
    attackTarget = null;
    if (!r.ok) { sound.play('error'); renderGame(); return; }
    state = settle(r.state);
    if (r.captured) {
      sound.play('capture'); robotEvent('happy');
      pushLog(w('youCaptured', { to: tname(to) }));
      selected = to;
    } else {
      sound.play('error'); robotEvent('thinking');
      pushLog(w('youRepelled', { to: tname(to) }));
    }
    renderGame(to);
    maybeGameOver();
  });
  const endBtn = $('#world-endturn');
  if (endBtn) endBtn.addEventListener('click', () => { void runAiTurn(); });
  // 地图点选 + 拖动平移（拖动阈值区分点击）
  const svg = $('#world-map');
  if (svg) {
    let drag = null;
    svg.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false }; });
    svg.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x; const dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 6) drag.moved = true;
      if (drag.moved) {
        const scale = (1000 / view.k) / svg.clientWidth;
        view.x = drag.vx - dx * scale; view.y = drag.vy - dy * scale;
        svg.setAttribute('viewBox', `${view.x} ${view.y} ${1000 / view.k} ${540 / view.k}`);
      }
    });
    svg.addEventListener('pointerup', (e) => {
      const wasDrag = drag && drag.moved;
      drag = null;
      if (wasDrag || busy || state.phase !== 'playing') return;
      const g = e.target.closest && e.target.closest('[data-terr]');
      if (!g) return;
      onTerritoryClick(g.dataset.terr);
    });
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
  view.k = Math.min(3.2, Math.max(0.8, view.k * factor));
  const svg = $('#world-map');
  if (svg) svg.setAttribute('viewBox', `${view.x} ${view.y} ${1000 / view.k} ${540 / view.k}`);
}

function onTerritoryClick(id) {
  const owner = state.owners[id];
  if (owner === state.player) {
    selected = id; attackTarget = null; sound.play('select'); renderGame();
    return;
  }
  if (selected && state.owners[selected] === state.player && ADJACENCY[selected].includes(id)) {
    if (state.troops[selected] < 2) { sound.play('error'); hooks.toast(w('enemyHint')); return; }
    attackTarget = id; sound.play('select'); renderGame();
    return;
  }
  // 点敌方领地只看信息（选中展示），不改变进攻出发地
  sound.play('select');
  const prev = selected;
  selected = id; attackTarget = null; renderGame();
  selected = prev && state.owners[prev] === state.player ? prev : id;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runAiTurn() {
  if (busy || state.phase !== 'playing') return;
  busy = true; attackTarget = null;
  sound.play('turn'); robotEvent('thinking');
  renderGame();
  const { state: next, reports } = endTurn(state);
  // 逐步播放战报：用每步快照染色，高亮被打领地
  for (const rep of reports) {
    await sleep(520);
    if (rep.kind === 'attack') {
      state = { ...state, owners: rep.owners, troops: rep.troops };
      pushLog(w(rep.captured ? 'captured' : 'repelled', {
        by: fname(rep.by), to: tname(rep.to), against: fname(rep.against),
      }));
      sound.play(rep.captured ? 'capture' : 'place');
      if (rep.against === state.player && rep.captured) robotEvent('thinking');
      renderGame(rep.to);
    } else if (rep.kind === 'event') {
      state = { ...state, owners: rep.owners, troops: rep.troops, year: rep.year };
      const ev = EVENTS.find((x) => x.id === rep.eventId);
      if (ev) {
        const desc = (getLang() === 'en' ? ev.descEn : ev.descZh).split('{faction}').join(fname(rep.faction));
        pushLog(`${getLang() === 'en' ? ev.en : ev.zh}：${desc}`);
        hooks.toast(`${getLang() === 'en' ? ev.en : ev.zh} · ${desc}`, 3400);
      }
      sound.play('chat');
      renderGame();
    }
  }
  state = next;
  busy = false;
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
