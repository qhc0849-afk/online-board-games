// music.js —— 音乐窗口（右下角「音乐」按钮，在 AI「聊天」左边）。
// 数据走本站 Worker 多源代理 /api/music/*（网易云多上游自动切换 + 酷我直连，
// 见 src/music-proxy.ts）：搜索 / 播放直链 / 封面 / 歌词。
// 播放时顶部灵动岛（封面+歌名+当前歌词行+律动条+控制），面板内歌词滚动高亮。
// 与 AI 聊天窗互斥（dock.js）。

import { registerDockPanel, toggleDockPanel, openDockPanel } from './dock.js';

const SOURCES = [['all', '聚合'], ['netease', '网易云'], ['kuwo', '酷我']];
const SOURCE_LABEL = { netease: '网易云', kuwo: '酷我' };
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
  els.historyRow.appendChild(el('span', 'music-history-label', '最近搜索'));
  for (const kw of hist) {
    const chip = el('button', 'music-chip history', kw);
    chip.addEventListener('click', () => { els.input.value = kw; search(kw); });
    els.historyRow.appendChild(chip);
  }
  const clear = el('button', 'music-chip clear', '清空');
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
const urlCache = new Map(); // source:id -> Promise<url>（预取下一首，切歌秒开）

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

function setStatus(text) {
  if (els) els.status.textContent = text || '';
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
  setStatus('搜索中…');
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
    setStatus(queue.length ? `找到 ${queue.length} 首，点一首播放` : '没找到，换个关键词试试');
  } catch (err) {
    setStatus('搜索失败（音源忙或网络问题），稍后再试');
  }
}

function renderList() {
  els.list.innerHTML = '';
  queue.forEach((song, i) => {
    const item = el('button', 'music-item' + (i === index ? ' active' : ''));
    const name = el('span', 'music-item-name', song.name || '未知歌曲');
    const artist = el('span', 'music-item-artist',
      `${song.artist || ''}${song.source ? ' · ' + (SOURCE_LABEL[song.source] || song.source) : ''}`);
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
    els.lyricBox.appendChild(el('div', 'music-lyric-empty', '暂无歌词'));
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
  setStatus(`加载《${song.name}》…`);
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
      setStatus(`《${song.name}》放不了，自动换下一首…`);
      loading = false;
      playAt((i + 1) % queue.length);
      return;
    }
    setStatus('这首放不了，换一首或换个音源试试');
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
  els.island.classList.remove('island-in');
  void els.island.offsetWidth;
  els.island.classList.add('island-in');
}

function syncPlayUI() {
  els.playBtn.textContent = playing ? '⏸' : '▶';
  els.islandPlay.textContent = playing ? '⏸' : '▶';
  els.coverWrap.classList.toggle('spinning', playing);
  els.island.classList.toggle('playing', playing);
  if (index >= 0) els.island.hidden = false;
}

function togglePlay() {
  if (!audio.src) {
    // 刚打开页面恢复了上次选中的歌（还没加载直链）：点播放直接播这一首
    if (index >= 0 && queue[index]) { failSkips = 0; playAt(index, savedPosition); }
    return;
  }
  if (audio.paused) audio.play().catch(() => setStatus('播放失败，换一首试试'));
  else audio.pause();
}

function step(delta) {
  if (!queue.length) return;
  failSkips = 0;
  playAt((index + delta + queue.length) % queue.length);
}

export function initMusic() {
  if (els) return;
  audio = new Audio();
  audio.preload = 'auto';

  const fab = el('button', 'music-fab', '♫ 音乐');
  fab.title = '边下棋边听歌';

  const panel = el('div', 'music-panel dock-panel');
  panel.hidden = true;
  const head = el('div', 'music-head');
  head.appendChild(el('span', 'music-title', '♫ 音乐'));
  const collapse = el('button', 'btn small ghost', '收起');
  head.appendChild(collapse);
  panel.appendChild(head);

  const searchRow = el('div', 'music-search-row');
  const source = el('select', 'music-source');
  for (const [value, label] of SOURCES) {
    const opt = el('option', '', label);
    opt.value = value;
    source.appendChild(opt);
  }
  const input = el('input', 'music-input');
  input.placeholder = '搜歌曲 / 歌手…';
  const searchBtn = el('button', 'btn small primary', '搜索');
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
  const status = el('div', 'music-status', '搜一首歌，边下棋边听');
  panel.appendChild(status);

  const lyricBox = el('div', 'music-lyrics');
  lyricBox.appendChild(el('div', 'music-lyric-empty', '歌词会显示在这里'));
  panel.appendChild(lyricBox);

  const now = el('div', 'music-now');
  const coverWrap = el('div', 'music-cover-wrap');
  const cover = el('img', 'music-cover');
  cover.alt = '';
  coverWrap.appendChild(cover);
  const nowText = el('div', 'music-now-text');
  const nowName = el('div', 'music-now-name', '还没选歌');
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
  volume.title = '调节音量';
  volume.setAttribute('aria-label', '调节音量');
  const volumeLabel = el('span', 'music-time music-volume-label', '100%');
  volumeRow.append(volumeIcon, volume, volumeLabel);
  panel.appendChild(volumeRow);

  const island = el('div', 'music-island');
  island.hidden = true;
  const islandCover = el('img', 'island-cover');
  islandCover.alt = '';
  const islandText = el('div', 'island-text');
  const islandName = el('div', 'island-name', '');
  const islandArtist = el('div', 'island-artist', '');
  islandText.append(islandName, islandArtist);
  const eq = el('div', 'island-eq');
  eq.innerHTML = '<span></span><span></span><span></span><span></span>';
  const islandPlay = el('button', 'island-ctl', '▶');
  const islandNext = el('button', 'island-ctl', '⏭');
  island.append(islandCover, islandText, eq, islandPlay, islandNext);

  document.body.append(fab, panel, island);
  els = {
    fab, panel, source, input, list, status, lyricBox, cover, coverWrap, historyRow,
    nowName, nowArtist, playBtn, progress, curTime, totalTime, volume, volumeLabel, volumeIcon,
    island, islandCover, islandName, islandArtist, islandPlay,
  };
  registerDockPanel('music', panel);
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
      status.textContent = savedPosition > 1
        ? `已恢复上次的《${queue[index].name}》（${fmtTime(savedPosition)}），点播放继续听`
        : `已恢复上次的《${queue[index].name}》，点播放继续听`;
    } else {
      status.textContent = `已恢复上次搜索结果（${queue.length} 首）`;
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
  islandPlay.addEventListener('click', (e) => { e.stopPropagation(); togglePlay(); });
  islandNext.addEventListener('click', (e) => { e.stopPropagation(); step(1); });
  island.addEventListener('click', () => openDockPanel('music'));

  audio.addEventListener('play', () => { playing = true; syncPlayUI(); });
  audio.addEventListener('pause', () => { playing = false; syncPlayUI(); saveState(); });
  audio.addEventListener('ended', () => step(1));
  audio.addEventListener('error', () => {
    if (!loading && audio.src) setStatus('播放中断，点下一首试试');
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
