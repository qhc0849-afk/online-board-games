// music.js —— 音乐窗口（右下角「音乐」按钮，在 AI「聊天」左边）。
// 数据来自站长自己的音乐站 API（https://music.imqhc.top/api，Meting 风格，
// CORS 开放）：search / url / pic。播放时顶部出现灵动岛（封面+歌名+律动条+控制）。
// 与 AI 聊天窗互斥（dock.js）。

import { registerDockPanel, toggleDockPanel, openDockPanel } from './dock.js';

const API = 'https://music.imqhc.top/api';
const SOURCES = [['netease', '网易云'], ['tencent', 'QQ音乐'], ['kuwo', '酷我']];
const HOT = ['周杰伦', '林俊杰', '邓紫棋', '古风', '纯音乐', '钢琴'];

let els = null;
let queue = [];
let index = -1;
let audio = null;
let playing = false;
let loading = false;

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

async function apiJson(params) {
  const resp = await fetch(`${API}?${new URLSearchParams(params)}`);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

async function search(keyword) {
  const kw = (keyword || '').trim();
  if (!kw) return;
  setStatus('搜索中…');
  els.list.innerHTML = '';
  try {
    const data = await apiJson({
      types: 'search', source: els.source.value, name: kw, count: '30',
    });
    queue = Array.isArray(data) ? data : [];
    index = -1;
    renderList();
    setStatus(queue.length ? `找到 ${queue.length} 首，点一首播放` : '没找到，换个关键词试试');
  } catch (err) {
    setStatus('搜索失败（音乐站忙或网络问题），稍后再试');
  }
}

function artistText(song) {
  return Array.isArray(song.artist) ? song.artist.join(' / ') : (song.artist || '');
}

function renderList() {
  els.list.innerHTML = '';
  queue.forEach((song, i) => {
    const item = el('button', 'music-item' + (i === index ? ' active' : ''));
    const name = el('span', 'music-item-name', song.name || '未知歌曲');
    const artist = el('span', 'music-item-artist', artistText(song));
    item.append(name, artist);
    item.addEventListener('click', () => playAt(i));
    els.list.appendChild(item);
  });
  const active = els.list.querySelector('.music-item.active');
  if (active) active.scrollIntoView({ block: 'nearest' });
}

async function playAt(i) {
  if (i < 0 || i >= queue.length || loading) return;
  index = i;
  const song = queue[i];
  loading = true;
  setStatus(`加载《${song.name}》…`);
  renderList();
  updateNowPlaying(song);
  try {
    const [urlData, picData] = await Promise.all([
      apiJson({ types: 'url', source: song.source, id: song.id, br: '320' }),
      apiJson({ types: 'pic', source: song.source, id: song.pic_id, size: '300' }).catch(() => null),
    ]);
    if (!urlData || !urlData.url) throw new Error('no url');
    if (picData && picData.url) {
      els.cover.src = picData.url;
      els.islandCover.src = picData.url;
      els.coverWrap.classList.add('has-cover');
      els.island.classList.add('has-cover');
    }
    audio.src = urlData.url;
    await audio.play();
    setStatus('');
  } catch (err) {
    // 直链失败时走音乐站的音频代理再试一次
    try {
      const urlData = await apiJson({ types: 'url', source: song.source, id: song.id, br: '192' });
      if (!urlData || !urlData.url) throw new Error('no url');
      audio.src = `https://music.imqhc.top/audio-proxy?url=${encodeURIComponent(urlData.url)}`;
      await audio.play();
      setStatus('');
    } catch (err2) {
      setStatus('这首放不了，换一首试试');
      playing = false;
      syncPlayUI();
    }
  } finally {
    loading = false;
  }
}

function updateNowPlaying(song) {
  els.nowName.textContent = song.name || '';
  els.nowArtist.textContent = artistText(song);
  els.islandName.textContent = song.name || '';
  els.islandArtist.textContent = artistText(song);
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
  if (!audio.src) return;
  if (audio.paused) audio.play().catch(() => setStatus('播放失败，换一首试试'));
  else audio.pause();
}

function step(delta) {
  if (!queue.length) return;
  const next = (index + delta + queue.length) % queue.length;
  playAt(next);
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

  const hot = el('div', 'music-hot');
  for (const kw of HOT) {
    const chip = el('button', 'music-chip', kw);
    chip.addEventListener('click', () => { input.value = kw; search(kw); });
    hot.appendChild(chip);
  }
  panel.appendChild(hot);

  const list = el('div', 'music-list');
  panel.appendChild(list);
  const status = el('div', 'music-status', '搜一首歌，边下棋边听');
  panel.appendChild(status);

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

  // 灵动岛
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
    fab, panel, source, input, list, status, cover, coverWrap,
    nowName, nowArtist, playBtn, progress, curTime, totalTime,
    island, islandCover, islandName, islandArtist, islandPlay,
  };
  registerDockPanel('music', panel);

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
  audio.addEventListener('pause', () => { playing = false; syncPlayUI(); });
  audio.addEventListener('ended', () => step(1));
  audio.addEventListener('timeupdate', () => {
    if (audio.duration) {
      progress.value = String(Math.round((audio.currentTime / audio.duration) * 1000));
    }
    curTime.textContent = fmtTime(audio.currentTime);
    totalTime.textContent = fmtTime(audio.duration);
  });
  progress.addEventListener('input', () => {
    if (audio.duration) audio.currentTime = (Number(progress.value) / 1000) * audio.duration;
  });
}
