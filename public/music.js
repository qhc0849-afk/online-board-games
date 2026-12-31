// music.js —— 音乐窗口（右下角「音乐」按钮，在 AI「聊天」左边）。
// 数据走本站 Worker 多源代理 /api/music/*（网易云多上游自动切换 + 酷我直连，
// 见 src/music-proxy.ts）：搜索 / 播放直链 / 封面 / 歌词。
// 播放时顶部灵动岛（封面+歌名+当前歌词行+律动条+控制），面板内歌词滚动高亮。
// 与 AI 聊天窗互斥（dock.js）。
// 灵动岛可横向拖动（位置存 localStorage）+ 可缩小为 mini（只剩封面+播放键）；
// 面板/按钮半透明玻璃底由 dock.js + 本文件注入 style 实现（不改 style.css）。
// 界面文案走 i18n.js 的 t(key)，语言切换时重渲染（字典由主代理维护）。

import { registerDockPanel, toggleDockPanel, openDockPanel } from './dock.js?v=20261219c';
import { t, onLangChange, getLang } from './i18n.js?v=20261231b';

// 音源 value 固定，显示名走 i18n：music.sourceAll / sourceNetease / sourceKuwo
const SOURCES = [['all', 'music.sourceAll'], ['netease', 'music.sourceNetease'], ['kuwo', 'music.sourceKuwo']];
const SOURCE_LABEL_KEY = { netease: 'music.sourceNetease', kuwo: 'music.sourceKuwo' };
// 带占位符的文案：字典里写 {name} / {n} / {time}，t(key, vars) 负责替换
function tf(key, vars) { return t(key, vars); }
// 各平台爆火搜索词池，每天轮换 6 个不重复
const HOT_POOL = ['周杰伦', '林俊杰', '邓紫棋', '薛之谦', '陈奕迅', '毛不易',
  '孤勇者', '起风了', '光年之外', '演员', '晴天', '稻香', '夜曲', '告白气球',
  '古风', '纯音乐', '钢琴曲', '轻音乐', '治愈系', '国风', '抖音热歌', '经典老歌',
  '粤语金曲', '民谣', '说唱', '电音', '爵士', '小提琴'];
function hotToday() {
  const day = Math.floor(Date.now() / 86400000);
  const picked = [];
  for (let i = 0; picked.length < 6 && i < HOT_POOL.length; i++) {
    const kw = HOT_POOL[(day * 6 + i * 5) % HOT_POOL.length];
    if (!picked.includes(kw)) picked.push(kw);
  }
  return picked;
}
const LS_SEARCH = 'obg_music_search_history';
const LS_STATE = 'obg_music_state';
const LS_VOLUME = 'obg_music_volume';
const LS_ISLAND_X = 'obg_island_x'; // 灵动岛中心点横向位置（占视口宽度的比例 0~1）
const LS_ISLAND_MINI = 'obg_island_mini'; // 灵动岛是否 mini 模式（boolean）
function lsGet(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch (e) { return fallback; }
}
function lsSet(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 忽略 */ }
}
function saveState() {
  // 连当前播放进度一起存：离开网页后回来，选中歌曲还在、点播放从上次位置继续
  const position = audio && index >= 0 && Number.isFinite(audio.currentTime)
    ? Math.floor(audio.currentTime) : (savedPosition || 0);
  lsSet(LS_STATE, { queue, index, source: els ? els.source.value : 'all', position });
}
function pushSearchHistory(kw) {
  const hist = lsGet(LS_SEARCH, []).filter((h) => h !== kw);
  hist.unshift(kw);
  lsSet(LS_SEARCH, hist.slice(0, 5));
  renderHistory();
}
function renderHistory() {
  if (!els || !els.historyRow) return;
  const hist = lsGet(LS_SEARCH, []);
  els.historyRow.innerHTML = '';
  els.historyRow.hidden = hist.length === 0;
  if (!hist.length) return;
  els.historyRow.appendChild(el('span', 'music-history-label', t('music.recentSearches')));
  for (const kw of hist) {
    const chip = el('button', 'music-chip history', kw);
    chip.addEventListener('click', () => { els.input.value = kw; search(kw); });
    els.historyRow.appendChild(chip);
  }
  const clear = el('button', 'music-chip clear', t('music.clearHistory'));
  clear.addEventListener('click', () => { lsSet(LS_SEARCH, []); renderHistory(); });
  els.historyRow.appendChild(clear);
}

let els = null;
let queue = [];
let index = -1;
let audio = null;
let playing = false;
let loading = false;
let lyricLines = [];
let lyricIdx = -1;
let failSkips = 0;
let savedPosition = 0; // 上次离开时的播放进度（秒），恢复后点播放从这里继续
let lastPosSaveAt = 0;
let statusState = null; // { key, vars } 当前状态文案，语言切换时按新语言重渲染
let lyricEmptyKey = 'music.lyricsPlaceholder'; // 歌词区空态文案 key（占位 / 暂无歌词）
let islandMini = false;
let suppressIslandClickUntil = 0; // 拖动结束后短暂吞掉 click，防误触按钮/开面板
const urlCache = new Map(); // source:id -> Promise<url>（预取下一首，切歌秒开）

// ---- 半透明玻璃底 + 灵动岛拖动/mini 样式（注入 style 覆盖 style.css，幂等）----
const MUSIC_GLASS_STYLE_ID = 'obg-music-glass-style';
function injectMusicGlassStyle() {
  if (document.getElementById(MUSIC_GLASS_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = MUSIC_GLASS_STYLE_ID;
  style.textContent = `
    body .music-panel .music-head { border-bottom-color: rgba(212, 162, 78, 0.3); }
    body .music-panel .music-title { color: #f0c268; }
    body .music-panel .music-input, body .music-panel .music-source {
      background: rgba(20, 14, 6, 0.5); color: #fff6e0;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
    }
    body .music-panel .music-input::placeholder { color: #d8c9a3; }
    body .music-panel .music-source option { background: #2a2013; color: #fff6e0; }
    body .music-panel .music-chip {
      background: rgba(28, 21, 10, 0.45); color: #ffe9b8;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
    }
    body .music-panel .music-item { color: #fff6e0; text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9); }
    body .music-panel .music-item:hover { background: rgba(28, 21, 10, 0.45); }
    body .music-panel .music-item.active { background: rgba(74, 52, 19, 0.55); }
    body .music-panel .music-item-artist, body .music-panel .music-status,
    body .music-panel .music-now-artist, body .music-panel .music-time,
    body .music-panel .music-history-label, body .music-panel .music-lyric-empty {
      color: #e8d5ae;
    }
    body .music-panel .music-lyrics {
      background: rgba(0, 0, 0, 0.28); border-color: rgba(216, 178, 106, 0.3);
    }
    body .music-panel .music-lyric-line { color: #e8d5ae; }
    body .music-panel .music-lyric-line.active { color: #f0c268; }
    body .music-panel .music-now { border-top-color: rgba(212, 162, 78, 0.3); }
    body .music-panel .music-ctl {
      background: rgba(36, 26, 5, 0.5); color: #ffe9b8;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
    }
    body .music-panel .music-ctl.main {
      background: linear-gradient(180deg, rgba(240, 194, 104, 0.72), rgba(212, 162, 78, 0.66));
      color: #241a05; text-shadow: none;
    }
    /* 灵动岛：位置改由 JS 写 left（px），去掉 style.css 的 translateX(-50%) 居中
       与 islandIn 动画里的同款 transform，避免拖动/恢复位置时跳位 */
    body .music-island {
      transform: none; cursor: grab; user-select: none; -webkit-user-select: none;
      touch-action: pan-y; -webkit-touch-callout: none;
      /* mini 切换丝滑（2026-12-19）：left/内边距/间距与子元素收放同速过渡，
         岛宽随内容渐变，不再跳变；拖动时关掉过渡跟手 */
      transition: left 0.45s cubic-bezier(0.3, 0.9, 0.3, 1), padding 0.45s ease, gap 0.45s ease;
    }
    body .music-island.dragging { cursor: grabbing; transition: none; }
    body .music-island.measuring, body .music-island.measuring * { transition: none !important; }
    body .music-island .island-cover { transition: width 0.45s ease, height 0.45s ease; }
    body .music-island .island-text {
      max-width: 200px; overflow: hidden;
      transition: max-width 0.45s cubic-bezier(0.3, 0.9, 0.3, 1), opacity 0.3s ease, transform 0.45s ease;
    }
    body .music-island .island-eq {
      max-width: 32px; overflow: hidden;
      transition: max-width 0.45s cubic-bezier(0.3, 0.9, 0.3, 1), opacity 0.3s ease;
    }
    body .music-island .island-next {
      max-width: 32px; overflow: hidden;
      transition: max-width 0.45s cubic-bezier(0.3, 0.9, 0.3, 1), opacity 0.3s ease,
        padding 0.45s ease, border-width 0.45s ease;
    }
    body .music-island .island-cover { -webkit-user-drag: none; }
    body .music-island.island-in { animation: islandInGlass 0.55s cubic-bezier(0.2, 0.9, 0.3, 1.25); }
    @keyframes islandInGlass {
      from { opacity: 0; transform: translateY(-26px) scale(0.7); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    body .music-island .island-ctl { background: rgba(36, 26, 5, 0.5); }
    body .music-island .island-mini-btn {
      width: 24px; height: 24px; font-size: 14px; line-height: 1;
      opacity: 0.85; padding: 0;
    }
    /* mini：只剩封面 + 播放键 + 小小的展开键；文字/律动/下一首渐收而非 display:none 跳变 */
    body .music-island.mini { gap: 7px; padding: 6px 9px 6px 6px; }
    body .music-island.mini .island-text {
      max-width: 0; opacity: 0; transform: translateX(-6px); pointer-events: none;
    }
    body .music-island.mini .island-eq,
    body .music-island.mini .island-next {
      max-width: 0; opacity: 0; pointer-events: none;
      padding-left: 0; padding-right: 0; border-width: 0;
    }
    body .music-island.mini .island-cover { width: 30px; height: 30px; }
  `;
  document.head.appendChild(style);
}

// ---- 灵动岛位置：存中心点比例，恢复/resize/mini 切换时钳制在可视范围 ----
function clampIslandLeft(left, width) {
  const max = Math.max(8, window.innerWidth - width - 8);
  return Math.min(Math.max(8, left), max);
}
function applyIslandPos() {
  if (!els || els.island.hidden) return;
  const width = els.island.offsetWidth;
  if (!width) return;
  const saved = Number(lsGet(LS_ISLAND_X, NaN));
  const center = Number.isFinite(saved)
    ? Math.min(1, Math.max(0, saved)) * window.innerWidth
    : window.innerWidth / 2;
  els.island.style.left = clampIslandLeft(center - width / 2, width) + 'px';
}
function saveIslandPos() {
  if (!els || els.island.hidden) return;
  const rect = els.island.getBoundingClientRect();
  if (!rect.width) return;
  const ratio = (rect.left + rect.width / 2) / window.innerWidth;
  lsSet(LS_ISLAND_X, Math.min(1, Math.max(0, ratio)));
}
function setIslandMini(mini) {
  islandMini = !!mini;
  lsSet(LS_ISLAND_MINI, islandMini);
  if (!els) return;
  // 以当前中心为锚切换宽度，岛不跳位；隐藏时等显示再 applyIslandPos
  const rect = els.island.hidden ? null : els.island.getBoundingClientRect();
  const center = rect && rect.width ? rect.left + rect.width / 2 : null;
  if (center !== null) {
    // 先关过渡量出切换后的最终宽度，再开过渡同步动画 left+内容收放，
    // 岛以中心为锚丝滑缩小/放大，不跳位、不先缩后挪。
    const island = els.island;
    island.classList.add('measuring');
    island.classList.toggle('mini', islandMini);
    const finalWidth = island.offsetWidth;
    island.classList.toggle('mini', !islandMini);
    void island.offsetWidth;
    island.classList.remove('measuring');
    void island.offsetWidth;
    island.classList.toggle('mini', islandMini);
    syncIslandMiniBtn();
    island.style.left = clampIslandLeft(center - finalWidth / 2, finalWidth) + 'px';
    clearTimeout(setIslandMini._t);
    setIslandMini._t = setTimeout(saveIslandPos, 480);
  } else {
    els.island.classList.toggle('mini', islandMini);
    syncIslandMiniBtn();
    applyIslandPos();
  }
}
function syncIslandMiniBtn() {
  if (!els || !els.islandMiniBtn) return;
  els.islandMiniBtn.textContent = islandMini ? '+' : '−';
  const label = t(islandMini ? 'music.islandExpand' : 'music.islandMini');
  els.islandMiniBtn.title = label;
  els.islandMiniBtn.setAttribute('aria-label', label);
}
function islandClickSuppressed() {
  return Date.now() < suppressIslandClickUntil;
}
// 横向拖动：移动超过 6px 才算拖（区分点击）；拖动中不触发按钮/开面板的 click
function wireIslandDrag() {
  const island = els.island;
  island.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return; // 只认主键/触摸/笔
    const startX = e.clientX;
    const startLeft = island.getBoundingClientRect().left;
    let dragging = false;
    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      if (!dragging && Math.abs(dx) <= 6) return;
      dragging = true;
      island.classList.add('dragging');
      island.style.left = clampIslandLeft(startLeft + dx, island.offsetWidth) + 'px';
      ev.preventDefault();
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      island.classList.remove('dragging');
      if (dragging) {
        saveIslandPos();
        suppressIslandClickUntil = Date.now() + 350;
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
  window.addEventListener('resize', applyIslandPos);
}

function fetchSongUrl(song) {
  const key = song.source + ':' + song.id;
  if (!urlCache.has(key)) {
    const p = apiJson(
      `/api/music/url?source=${song.source}&id=${encodeURIComponent(song.id)}` +
      `&name=${encodeURIComponent(song.name || '')}&artist=${encodeURIComponent(song.artist || '')}`,
    ).then((d) => {
      if (!d.url) throw new Error('no url');
      return d.url;
    });
    p.catch(() => urlCache.delete(key));
    urlCache.set(key, p);
  }
  return urlCache.get(key);
}

function prefetchNext() {
  if (queue.length < 2) return;
  const next = queue[(index + 1) % queue.length];
  if (next) fetchSongUrl(next).catch(() => {});
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

// status 一律传 i18n key（+占位符 vars），空 key 清空；语言切换时可重渲染
function setStatus(key, vars) {
  statusState = key ? { key, vars } : null;
  if (els) els.status.textContent = key ? tf(key, vars) : '';
}

async function apiJson(path) {
  const resp = await fetch(path);
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data || data.error) {
    throw new Error((data && data.error) || `HTTP ${resp.status}`);
  }
  return data;
}

async function search(keyword) {
  const kw = (keyword || '').trim();
  if (!kw) return;
  setStatus('music.searching');
  pushSearchHistory(kw);
  els.list.innerHTML = '';
  try {
    const data = await apiJson(
      `/api/music/search?source=${els.source.value}&q=${encodeURIComponent(kw)}`,
    );
    queue = Array.isArray(data.songs) ? data.songs : [];
    index = -1;
    renderList();
    saveState();
    if (queue.length) setStatus('music.found', { n: queue.length });
    else setStatus('music.notFound');
  } catch (err) {
    setStatus('music.searchFailed');
  }
}

function renderList() {
  els.list.innerHTML = '';
  queue.forEach((song, i) => {
    const item = el('button', 'music-item' + (i === index ? ' active' : ''));
    const name = el('span', 'music-item-name', song.name || t('music.unknownSong'));
    const artist = el('span', 'music-item-artist',
      `${song.artist || ''}${song.source ? ' · ' + (SOURCE_LABEL_KEY[song.source] ? t(SOURCE_LABEL_KEY[song.source]) : song.source) : ''}`);
    item.append(name, artist);
    item.addEventListener('click', () => { failSkips = 0; playAt(i); });
    els.list.appendChild(item);
  });
  const active = els.list.querySelector('.music-item.active');
  if (active) active.scrollIntoView({ block: 'nearest' });
}

function parseLrc(text) {
  const lines = [];
  for (const raw of String(text || '').split('\n')) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!stamps.length) continue;
    const txt = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of stamps) {
      lines.push({ t: Number(m[1]) * 60 + Number(m[2]), text: txt });
    }
  }
  lines.sort((a, b) => a.t - b.t);
  return lines.filter((l) => l.text);
}

function renderLyrics() {
  els.lyricBox.innerHTML = '';
  lyricIdx = -1;
  if (!lyricLines.length) {
    lyricEmptyKey = 'music.noLyrics';
    els.lyricBox.appendChild(el('div', 'music-lyric-empty', t(lyricEmptyKey)));
    return;
  }
  lyricLines.forEach((l) => {
    els.lyricBox.appendChild(el('div', 'music-lyric-line', l.text));
  });
}

function syncLyric() {
  if (!lyricLines.length || !audio) return;
  const t = audio.currentTime;
  let idx = -1;
  for (let i = 0; i < lyricLines.length; i++) {
    if (lyricLines[i].t <= t) idx = i;
    else break;
  }
  if (idx === lyricIdx) return;
  lyricIdx = idx;
  const nodes = els.lyricBox.children;
  for (let i = 0; i < nodes.length; i++) {
    nodes[i].classList.toggle('active', i === idx);
  }
  if (idx >= 0 && nodes[idx]) {
    nodes[idx].scrollIntoView({ block: 'center', behavior: 'smooth' });
    els.islandArtist.textContent = lyricLines[idx].text;
  }
}

async function playAt(i, startAt = 0) {
  if (i < 0 || i >= queue.length || loading) return;
  index = i;
  const song = queue[i];
  loading = true;
  saveState();
  setStatus('music.loadingSong', { name: song.name || '' });
  renderList();
  updateNowPlaying(song);
  lyricLines = [];
  renderLyrics();
  if (song.picId) {
    apiJson(`/api/music/pic?source=${song.source}&id=${encodeURIComponent(song.picId)}`)
      .then((d) => {
        if (index !== i || !d.url) return;
        els.cover.src = d.url;
        els.islandCover.src = d.url;
        els.coverWrap.classList.add('has-cover');
        els.island.classList.add('has-cover');
      })
      .catch(() => {});
  }
  apiJson(`/api/music/lyric?source=${song.source}&id=${encodeURIComponent(song.id)}`)
    .then((d) => {
      if (index !== i) return;
      lyricLines = parseLrc(d.lyric);
      renderLyrics();
    })
    .catch(() => {});
  try {
    audio.src = await fetchSongUrl(song);
    if (startAt > 1) {
      // 等元数据就绪再跳到上次进度（直链还没加载完时直接设 currentTime 不生效）
      await new Promise((resolve) => {
        const done = () => { audio.removeEventListener('loadedmetadata', done); resolve(); };
        audio.addEventListener('loadedmetadata', done);
        setTimeout(done, 2500);
        audio.load();
      });
      try { if (audio.duration && startAt < audio.duration - 2) audio.currentTime = startAt; } catch (e) {}
    }
    await audio.play();
    savedPosition = 0;
    failSkips = 0;
    setStatus('');
    prefetchNext(); // 后台预取下一首直链，切歌不用等
  } catch (err) {
    playing = false;
    syncPlayUI();
    if (failSkips < 3 && queue.length > 1) {
      failSkips += 1;
      setStatus('music.songFailedSkip', { name: song.name || '' });
      loading = false;
      playAt((i + 1) % queue.length);
      return;
    }
    setStatus('music.songFailed');
  } finally {
    loading = false;
  }
}

function updateNowPlaying(song) {
  els.nowName.textContent = song.name || '';
  els.nowArtist.textContent = song.artist || '';
  els.islandName.textContent = song.name || '';
  els.islandArtist.textContent = song.artist || '';
  els.cover.removeAttribute('src');
  els.islandCover.removeAttribute('src');
  els.coverWrap.classList.remove('has-cover');
  els.island.classList.remove('has-cover');
  els.island.hidden = false;
  applyIslandPos();
  els.island.classList.remove('island-in');
  void els.island.offsetWidth;
  els.island.classList.add('island-in');
}

function syncPlayUI() {
  els.playBtn.textContent = playing ? '⏸' : '▶';
  els.islandPlay.textContent = playing ? '⏸' : '▶';
  els.coverWrap.classList.toggle('spinning', playing);
  els.island.classList.toggle('playing', playing);
  if (index >= 0 && els.island.hidden) { els.island.hidden = false; applyIslandPos(); }
}

function togglePlay() {
  if (!audio.src) {
    // 刚打开页面恢复了上次选中的歌（还没加载直链）：点播放直接播这一首
    if (index >= 0 && queue[index]) { failSkips = 0; playAt(index, savedPosition); }
    return;
  }
  if (audio.paused) audio.play().catch(() => setStatus('music.playFailed'));
  else audio.pause();
}

function step(delta) {
  if (!queue.length) return;
  failSkips = 0;
  playAt((index + delta + queue.length) % queue.length);
}

// 静态文案统一在这里刷：初始化与语言切换共用（歌名/歌手/歌词/热搜词是数据，不翻译）
function applyMusicTexts() {
  if (!els) return;
  void getLang(); // 当前语言由 i18n 内部决定 t() 结果，这里无需分支
  els.fab.textContent = t('music.fab');
  els.fab.title = t('music.fabTitle');
  els.fab.setAttribute('aria-label', t('music.fabTitle'));
  els.titleEl.textContent = t('music.title');
  els.collapseBtn.textContent = t('music.collapse');
  for (const opt of els.source.options) {
    const pair = SOURCES.find(([v]) => v === opt.value);
    if (pair) opt.textContent = t(pair[1]);
  }
  els.input.placeholder = t('music.searchPlaceholder');
  els.searchBtn.textContent = t('music.search');
  els.volume.title = t('music.volume');
  els.volume.setAttribute('aria-label', t('music.volume'));
  els.prevBtn.title = t('music.prev');
  els.prevBtn.setAttribute('aria-label', t('music.prev'));
  els.playBtn.title = t('music.playPause');
  els.playBtn.setAttribute('aria-label', t('music.playPause'));
  els.nextBtn.title = t('music.next');
  els.nextBtn.setAttribute('aria-label', t('music.next'));
  els.islandPlay.title = t('music.playPause');
  els.islandPlay.setAttribute('aria-label', t('music.playPause'));
  els.islandNext.title = t('music.next');
  els.islandNext.setAttribute('aria-label', t('music.next'));
  syncIslandMiniBtn();
  if (index < 0 || !queue[index]) els.nowName.textContent = t('music.noSongSelected');
  if (!lyricLines.length) {
    const empty = els.lyricBox.querySelector('.music-lyric-empty');
    if (empty) empty.textContent = t(lyricEmptyKey);
  }
  if (statusState) els.status.textContent = tf(statusState.key, statusState.vars);
}

export function initMusic() {
  if (els) return;
  injectMusicGlassStyle();
  audio = new Audio();
  audio.preload = 'auto';

  const fab = el('button', 'music-fab', t('music.fab'));
  fab.title = t('music.fabTitle');

  const panel = el('div', 'music-panel dock-panel');
  panel.hidden = true;
  const head = el('div', 'music-head');
  const titleEl = el('span', 'music-title', t('music.title'));
  head.appendChild(titleEl);
  const collapse = el('button', 'btn small ghost', t('music.collapse'));
  head.appendChild(collapse);
  panel.appendChild(head);

  const searchRow = el('div', 'music-search-row');
  const source = el('select', 'music-source');
  for (const [value, labelKey] of SOURCES) {
    const opt = el('option', '', t(labelKey));
    opt.value = value;
    source.appendChild(opt);
  }
  const input = el('input', 'music-input');
  input.placeholder = t('music.searchPlaceholder');
  const searchBtn = el('button', 'btn small primary', t('music.search'));
  searchRow.append(source, input, searchBtn);
  panel.appendChild(searchRow);

  const historyRow = el('div', 'music-history');
  historyRow.hidden = true;
  panel.appendChild(historyRow);

  const hot = el('div', 'music-hot');
  for (const kw of hotToday()) {
    const chip = el('button', 'music-chip', kw);
    chip.addEventListener('click', () => { input.value = kw; search(kw); });
    hot.appendChild(chip);
  }
  panel.appendChild(hot);

  const list = el('div', 'music-list');
  panel.appendChild(list);
  const status = el('div', 'music-status', t('music.statusIdle'));
  statusState = { key: 'music.statusIdle' };
  panel.appendChild(status);

  const lyricBox = el('div', 'music-lyrics');
  lyricBox.appendChild(el('div', 'music-lyric-empty', t(lyricEmptyKey)));
  panel.appendChild(lyricBox);

  const now = el('div', 'music-now');
  const coverWrap = el('div', 'music-cover-wrap');
  const cover = el('img', 'music-cover');
  cover.alt = '';
  coverWrap.appendChild(cover);
  const nowText = el('div', 'music-now-text');
  const nowName = el('div', 'music-now-name', t('music.noSongSelected'));
  const nowArtist = el('div', 'music-now-artist', '');
  nowText.append(nowName, nowArtist);
  const controls = el('div', 'music-controls');
  const prevBtn = el('button', 'music-ctl', '⏮');
  const playBtn = el('button', 'music-ctl main', '▶');
  const nextBtn = el('button', 'music-ctl', '⏭');
  controls.append(prevBtn, playBtn, nextBtn);
  now.append(coverWrap, nowText, controls);
  panel.appendChild(now);

  const progressRow = el('div', 'music-progress-row');
  const curTime = el('span', 'music-time', '0:00');
  const progress = el('input', 'music-progress');
  progress.type = 'range';
  progress.min = '0';
  progress.max = '1000';
  progress.value = '0';
  const totalTime = el('span', 'music-time', '0:00');
  progressRow.append(curTime, progress, totalTime);
  panel.appendChild(progressRow);

  const volumeRow = el('div', 'music-volume-row');
  const volumeIcon = el('span', 'music-volume-icon', '🔊');
  const volume = el('input', 'music-volume');
  volume.type = 'range';
  volume.min = '0';
  volume.max = '100';
  volume.value = '100';
  volume.title = t('music.volume');
  volume.setAttribute('aria-label', t('music.volume'));
  const volumeLabel = el('span', 'music-time music-volume-label', '100%');
  volumeRow.append(volumeIcon, volume, volumeLabel);
  panel.appendChild(volumeRow);

  const island = el('div', 'music-island');
  island.hidden = true;
  const islandCover = el('img', 'island-cover');
  islandCover.alt = '';
  islandCover.draggable = false;
  const islandText = el('div', 'island-text');
  const islandName = el('div', 'island-name', '');
  const islandArtist = el('div', 'island-artist', '');
  islandText.append(islandName, islandArtist);
  const eq = el('div', 'island-eq');
  eq.innerHTML = '<span></span><span></span><span></span><span></span>';
  const islandPlay = el('button', 'island-ctl', '▶');
  const islandNext = el('button', 'island-ctl island-next', '⏭');
  const islandMiniBtn = el('button', 'island-ctl island-mini-btn', '−');
  island.append(islandCover, islandText, eq, islandPlay, islandNext, islandMiniBtn);

  document.body.append(fab, panel, island);
  els = {
    fab, panel, source, input, list, status, lyricBox, cover, coverWrap, historyRow,
    titleEl, collapseBtn: collapse, searchBtn, prevBtn, nextBtn,
    nowName, nowArtist, playBtn, progress, curTime, totalTime, volume, volumeLabel, volumeIcon,
    island, islandCover, islandName, islandArtist, islandPlay, islandNext, islandMiniBtn,
  };
  registerDockPanel('music', panel);
  // 灵动岛 mini 状态恢复（位置在岛显示时由 applyIslandPos 恢复+钳制）
  islandMini = lsGet(LS_ISLAND_MINI, false) === true;
  island.classList.toggle('mini', islandMini);
  wireIslandDrag();
  applyMusicTexts();
  onLangChange(() => {
    applyMusicTexts();
    renderHistory();
    renderList();
    applyIslandPos();
  });
  renderHistory();
  // 音量：记住上次设置
  const savedVol = Number(lsGet(LS_VOLUME, 100));
  const volPct = Number.isFinite(savedVol) ? Math.min(100, Math.max(0, savedVol)) : 100;
  volume.value = String(volPct);
  audio.volume = volPct / 100;
  volumeLabel.textContent = volPct + '%';
  volumeIcon.textContent = volPct === 0 ? '🔇' : volPct < 50 ? '🔉' : '🔊';
  volume.addEventListener('input', () => {
    const v = Number(volume.value);
    audio.volume = v / 100;
    volumeLabel.textContent = v + '%';
    volumeIcon.textContent = v === 0 ? '🔇' : v < 50 ? '🔉' : '🔊';
    lsSet(LS_VOLUME, v);
  });
  const saved = lsGet(LS_STATE, null);
  if (saved && Array.isArray(saved.queue) && saved.queue.length) {
    queue = saved.queue;
    index = typeof saved.index === 'number' ? saved.index : -1;
    savedPosition = Number(saved.position) > 0 ? Number(saved.position) : 0;
    if (saved.source) source.value = saved.source;
    renderList();
    if (index >= 0 && queue[index]) {
      // 保留上次选中的歌为暂停待播：面板与灵动岛都显示它，点播放直接播
      // （不自动播放，浏览器也不允许；直链点播放时再取，避免过期）
      nowName.textContent = queue[index].name || '';
      nowArtist.textContent = queue[index].artist || '';
      els.islandName.textContent = queue[index].name || '';
      els.islandArtist.textContent = queue[index].artist || '';
      els.island.hidden = false;
      applyIslandPos();
      if (savedPosition > 1) {
        setStatus('music.restoredSongAt', { name: queue[index].name || '', time: fmtTime(savedPosition) });
      } else {
        setStatus('music.restoredSong', { name: queue[index].name || '' });
      }
    } else {
      setStatus('music.restoredResults', { n: queue.length });
    }
  }

  fab.addEventListener('click', () => toggleDockPanel('music'));
  collapse.addEventListener('click', () => toggleDockPanel('music'));
  searchBtn.addEventListener('click', () => search(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') search(input.value);
  });
  playBtn.addEventListener('click', togglePlay);
  prevBtn.addEventListener('click', () => step(-1));
  nextBtn.addEventListener('click', () => step(1));
  islandPlay.addEventListener('click', (e) => {
    e.stopPropagation();
    if (islandClickSuppressed()) return; // 刚拖完，防误触
    togglePlay();
  });
  islandNext.addEventListener('click', (e) => {
    e.stopPropagation();
    if (islandClickSuppressed()) return;
    step(1);
  });
  islandMiniBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (islandClickSuppressed()) return;
    setIslandMini(!islandMini);
  });
  island.addEventListener('click', () => {
    if (islandClickSuppressed()) return;
    openDockPanel('music');
  });

  audio.addEventListener('play', () => { playing = true; syncPlayUI(); });
  audio.addEventListener('pause', () => { playing = false; syncPlayUI(); saveState(); });
  audio.addEventListener('ended', () => step(1));
  audio.addEventListener('error', () => {
    if (!loading && audio.src) setStatus('music.playInterrupted');
  });
  audio.addEventListener('timeupdate', () => {
    if (audio.duration) {
      progress.value = String(Math.round((audio.currentTime / audio.duration) * 1000));
    }
    curTime.textContent = fmtTime(audio.currentTime);
    totalTime.textContent = fmtTime(audio.duration);
    syncLyric();
    if (Date.now() - lastPosSaveAt > 5000) { lastPosSaveAt = Date.now(); saveState(); }
  });
  window.addEventListener('beforeunload', () => saveState());
  progress.addEventListener('input', () => {
    if (audio.duration) audio.currentTime = (Number(progress.value) / 1000) * audio.duration;
  });
}
