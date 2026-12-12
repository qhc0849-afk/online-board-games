// music-proxy.ts —— 音乐多源代理：GET /api/music/{search,url,pic,lyric}
// 背景：浏览器直连各音乐 API 普遍有 CORS/混合内容/源站宕机问题
// （站长自己的 music.imqhc.top 曾 521、GD 音乐台 521、酷我直连无 CORS 头）。
// 改由 Worker 服务端聚合多个上游、自动切换，前端只认本站接口：
//   网易云：163.hyc.moe（Meting）→ api.i-meto.com → music.imqhc.top → GD 音乐台
//   酷我：  search.kuwo.cn + antiserver.kuwo.cn + m.kuwo.cn 歌词（直连）
// 返回统一形状：search {songs:[{id,name,artist,album,source,picId}]}
//               url/pic {url}，lyric {lyric}（LRC 文本）。

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

interface Song {
  id: string;
  name: string;
  artist: string;
  album: string;
  source: string;
  picId: string;
}

function json(data: unknown, status = 200, cache = 'no-store'): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': cache },
  });
}

async function fetchTimeout(url: string, ms = 8000, init: RequestInit = {}): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, {
      ...init,
      signal: ctrl.signal,
      headers: { 'User-Agent': UA, ...(init.headers || {}) },
    });
  } finally {
    clearTimeout(timer);
  }
}

function cleanText(s: unknown): string {
  return String(s ?? '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\\u0026/g, '&')
    .trim();
}

function idFromUrl(u: string, key = 'id'): string {
  try {
    return new URL(u.replace(/^http:/, 'https:')).searchParams.get(key) || '';
  } catch {
    return '';
  }
}

// ---------- 网易云上游 ----------

async function neteaseSearchHyc(q: string): Promise<Song[]> {
  const r = await fetchTimeout(
    `https://163.hyc.moe/?server=netease&type=search&id=0&keyword=${encodeURIComponent(q)}`,
  );
  if (!r.ok) throw new Error('hyc ' + r.status);
  const data = (await r.json()) as Array<Record<string, string>>;
  if (!Array.isArray(data) || !data.length) throw new Error('hyc empty');
  return data.slice(0, 30).map((s) => ({
    id: idFromUrl(s.url || ''),
    name: cleanText(s.name),
    artist: cleanText(s.artist),
    album: cleanText(s.album),
    source: 'netease',
    picId: idFromUrl(s.pic || ''),
  })).filter((s) => s.id && s.name);
}

async function neteaseSearchImeto(q: string): Promise<Song[]> {
  const r = await fetchTimeout(
    `https://api.i-meto.com/meting/api?server=netease&type=search&id=${encodeURIComponent(q)}`,
  );
  if (!r.ok) throw new Error('imeto ' + r.status);
  const data = (await r.json()) as Array<Record<string, string>>;
  if (!Array.isArray(data) || !data.length) throw new Error('imeto empty');
  return data.slice(0, 30).map((s) => ({
    id: idFromUrl(s.url || ''),
    name: cleanText(s.title),
    artist: cleanText(s.author),
    album: '',
    source: 'netease',
    picId: idFromUrl(s.pic || ''),
  })).filter((s) => s.id && s.name);
}

async function metingTypesSearch(base: string, source: string, q: string): Promise<Song[]> {
  const r = await fetchTimeout(
    `${base}?types=search&source=${source}&name=${encodeURIComponent(q)}&count=30`,
  );
  if (!r.ok) throw new Error(base + ' ' + r.status);
  const data = (await r.json()) as Array<Record<string, unknown>>;
  if (!Array.isArray(data) || !data.length) throw new Error(base + ' empty');
  return data.slice(0, 30).map((s) => ({
    id: String(s.id ?? ''),
    name: cleanText(s.name),
    artist: Array.isArray(s.artist) ? s.artist.join(' / ') : cleanText(s.artist),
    album: cleanText(s.album),
    source,
    picId: String(s.pic_id ?? ''),
  })).filter((s) => s.id && s.name);
}

async function firstOk<T>(fns: Array<() => Promise<T>>): Promise<T> {
  let lastErr: unknown = null;
  for (const fn of fns) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('all upstreams failed');
}

// 竞速：多个上游同时发，谁先成功用谁（慢源不再拖住快源）
async function raceOk<T>(fns: Array<() => Promise<T>>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let pending = fns.length;
    let lastErr: unknown = null;
    for (const fn of fns) {
      fn().then(resolve, (e) => {
        lastErr = e;
        if (--pending === 0) reject(lastErr instanceof Error ? lastErr : new Error('all failed'));
      });
    }
  });
}

function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('deadline')), ms)),
  ]);
}

async function neteaseSearch(q: string): Promise<Song[]> {
  try {
    return await raceOk([() => neteaseSearchHyc(q), () => neteaseSearchImeto(q)]);
  } catch {
    return firstOk([
      () => metingTypesSearch('https://music.imqhc.top/api', 'netease', q),
      () => metingTypesSearch('https://music-api.gdstudio.xyz/api.php', 'netease', q),
    ]);
  }
}

// 取重定向后的真实地址（音频/封面 CDN 直链）
async function redirectLocation(url: string): Promise<string> {
  const r = await fetchTimeout(url, 8000, { redirect: 'manual' });
  const loc = r.headers.get('location');
  if (loc) return loc.replace(/^http:/, 'https:');
  if (r.ok && (r.headers.get('content-type') || '').includes('json')) {
    const data = (await r.json()) as { url?: string };
    if (data.url) return data.url.replace(/^http:/, 'https:');
  }
  throw new Error('no redirect ' + r.status);
}

async function neteaseUrl(id: string): Promise<string> {
  return firstOk([
    () => redirectLocation(`https://163.hyc.moe/?server=netease&type=url&id=${id}&br=320`),
    async () => {
      const r = await fetchTimeout(
        `https://music.imqhc.top/api?types=url&source=netease&id=${id}&br=320`,
      );
      if (!r.ok) throw new Error('imqhc ' + r.status);
      const d = (await r.json()) as { url?: string };
      if (!d.url) throw new Error('imqhc no url');
      return d.url.replace(/^http:/, 'https:');
    },
    async () => {
      const r = await fetchTimeout(
        `https://music-api.gdstudio.xyz/api.php?types=url&source=netease&id=${id}&br=320`,
      );
      if (!r.ok) throw new Error('gd ' + r.status);
      const d = (await r.json()) as { url?: string };
      if (!d.url) throw new Error('gd no url');
      return d.url.replace(/^http:/, 'https:');
    },
    () => redirectLocation(`https://api.i-meto.com/meting/api?server=netease&type=url&id=${id}`),
  ]);
}

async function neteasePic(picId: string): Promise<string> {
  if (!picId) throw new Error('no picId');
  return firstOk([
    () => redirectLocation(`https://163.hyc.moe/?server=netease&type=pic&id=${picId}&picsize=300`),
    () => redirectLocation(`https://api.i-meto.com/meting/api?server=netease&type=pic&id=${picId}`),
    async () => {
      const r = await fetchTimeout(
        `https://music.imqhc.top/api?types=pic&source=netease&id=${picId}&size=300`,
      );
      if (!r.ok) throw new Error('imqhc ' + r.status);
      const d = (await r.json()) as { url?: string };
      if (!d.url) throw new Error('imqhc no pic');
      return d.url.replace(/^http:/, 'https:');
    },
  ]);
}

async function neteaseLyric(id: string): Promise<string> {
  return firstOk([
    async () => {
      const r = await fetchTimeout(
        `https://163.hyc.moe/?server=netease&type=lrc&id=${id}&format=lrc`,
      );
      if (!r.ok) throw new Error('hyc ' + r.status);
      const t = await r.text();
      if (!t.includes('[')) throw new Error('hyc no lrc');
      return t;
    },
    async () => {
      const r = await fetchTimeout(
        `https://api.i-meto.com/meting/api?server=netease&type=lrc&id=${id}`,
      );
      if (!r.ok) throw new Error('imeto ' + r.status);
      const t = await r.text();
      if (!t.includes('[')) throw new Error('imeto no lrc');
      return t;
    },
    async () => {
      const r = await fetchTimeout(
        `https://music.imqhc.top/api?types=lyric&source=netease&id=${id}`,
      );
      if (!r.ok) throw new Error('imqhc ' + r.status);
      const d = (await r.json()) as { lyric?: string };
      if (!d.lyric) throw new Error('imqhc no lyric');
      return d.lyric;
    },
  ]);
}

// ---------- 酷我直连 ----------

async function kuwoSearch(q: string): Promise<Song[]> {
  const url =
    'https://search.kuwo.cn/r.s?all=' + encodeURIComponent(q) +
    '&ft=music&itemset=web_2013&client=kt&pn=0&rn=30&rformat=json&encoding=utf8';
  const r = await fetchTimeout(url);
  if (!r.ok) throw new Error('kuwo search ' + r.status);
  const text = await r.text();
  // 返回是单引号伪 JSON，逐条正则提取字段
  const items = text.split("'MUSICRID':").slice(1);
  const songs: Song[] = [];
  for (const chunk of items) {
    const rid = (chunk.match(/^'MUSIC_(\d+)'/) || [])[1];
    if (!rid) continue;
    const field = (name: string) =>
      cleanText((chunk.match(new RegExp(`'${name}':'([^']*)'`)) || [])[1] || '');
    const picShort = field('web_albumpic_short');
    songs.push({
      id: rid,
      name: field('SONGNAME') || field('NAME'),
      artist: field('ARTIST'),
      album: field('ALBUM'),
      source: 'kuwo',
      picId: picShort,
    });
    if (songs.length >= 30) break;
  }
  if (!songs.length) throw new Error('kuwo empty');
  return songs.filter((s) => s.name);
}

async function kuwoUrl(id: string): Promise<string> {
  for (const br of ['320kmp3', '128kmp3']) {
    try {
      const r = await fetchTimeout(
        `https://antiserver.kuwo.cn/anti.s?format=mp3&rid=MUSIC_${id}&type=convert_url3&br=${br}`,
      );
      if (!r.ok) continue;
      const d = (await r.json()) as { url?: string };
      if (d.url) return d.url.replace(/^http:/, 'https:');
    } catch { /* 下一档 */ }
  }
  throw new Error('kuwo no url');
}

function kuwoPic(picId: string): string {
  // web_albumpic_short 形如 120/s4s62/73/3496301654.jpg
  const rest = picId.replace(/^\d+\//, '');
  if (!rest) throw new Error('kuwo no pic');
  return `https://img1.kuwo.cn/star/albumcover/300/${rest}`;
}

async function kuwoLyric(id: string): Promise<string> {
  const r = await fetchTimeout(`https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${id}`);
  if (!r.ok) throw new Error('kuwo lyric ' + r.status);
  const d = (await r.json()) as {
    data?: { lrclist?: Array<{ lineLyric: string; time: string }> };
  };
  const list = d.data?.lrclist || [];
  if (!list.length) throw new Error('kuwo no lyric');
  return list.map((l) => {
    const t = Number(l.time) || 0;
    const mm = String(Math.floor(t / 60)).padStart(2, '0');
    const ss = (t % 60).toFixed(2).padStart(5, '0');
    return `[${mm}:${ss}]${l.lineLyric}`;
  }).join('\n');
}

// ---------- 路由 ----------

export async function handleMusic(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;
  const cacheKey = new Request(url.toString());
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  }
  const resp = await handleMusicInner(request, url);
  if (cache && resp.ok && (url.pathname.endsWith('/search') || url.pathname.endsWith('/url'))) {
    const ttl = url.pathname.endsWith('/search') ? 600 : 300;
    const toCache = new Response(resp.clone().body, resp);
    toCache.headers.set('Cache-Control', `public, max-age=${ttl}`);
    await cache.put(cacheKey, toCache);
  }
  return resp;
}

async function handleMusicInner(request: Request, url: URL): Promise<Response> {
  const action = url.pathname.replace('/api/music/', '');
  const source = url.searchParams.get('source') || 'netease';
  const id = (url.searchParams.get('id') || '').replace(/[^\w./-]/g, '');
  try {
    if (action === 'search') {
      const q = (url.searchParams.get('q') || '').trim().slice(0, 60);
      if (!q) return json({ error: 'q required' }, 400);
      if (source === 'kuwo') return json({ songs: await kuwoSearch(q) });
      if (source === 'all') {
        // 酷我慢（实测约 3.8 秒）：最多等 1.4 秒，超时先给网易云结果
        const [n, k] = await Promise.allSettled([
          neteaseSearch(q),
          withDeadline(kuwoSearch(q), 1400),
        ]);
        const songs: Song[] = [];
        const a = n.status === 'fulfilled' ? n.value : [];
        const b = k.status === 'fulfilled' ? k.value : [];
        // 交错合并，两源都露脸
        for (let i = 0; i < Math.max(a.length, b.length); i++) {
          if (a[i]) songs.push(a[i]);
          if (b[i]) songs.push(b[i]);
        }
        if (!songs.length) throw new Error('all sources empty');
        return json({ songs: songs.slice(0, 40) });
      }
      return json({ songs: await neteaseSearch(q) });
    }
    if (!id) return json({ error: 'id required' }, 400);
    if (action === 'url') {
      try {
        const u = source === 'kuwo' ? await kuwoUrl(id) : await neteaseUrl(id);
        return json({ url: u });
      } catch (e) {
        // 付费/版权歌本源拿不到直链时，跨源找同名同歌手版本
        // （网易云付费歌酷我常有完整版，反之亦然），比直接报错强。
        const name = (url.searchParams.get('name') || '').trim();
        const artist = (url.searchParams.get('artist') || '').trim();
        if (!name) throw e;
        const other = source === 'kuwo' ? await neteaseSearch(name) : await kuwoSearch(name);
        const norm = (t: string) => t.toLowerCase().replace(/[\s·・\-—()（）]/g, '');
        const match = other.find((s2) =>
          norm(s2.name) === norm(name) &&
          (!artist || norm(s2.artist).includes(norm(artist.split('/')[0]))));
        const pick = match || other.find((s2) => norm(s2.name) === norm(name));
        if (!pick) throw e;
        const u = pick.source === 'kuwo' ? await kuwoUrl(pick.id) : await neteaseUrl(pick.id);
        return json({ url: u, via: pick.source });
      }
    }
    if (action === 'pic') {
      const u = source === 'kuwo' ? kuwoPic(id) : await neteasePic(id);
      return json({ url: u }, 200, 'public, max-age=86400');
    }
    if (action === 'lyric') {
      const lyric = source === 'kuwo' ? await kuwoLyric(id) : await neteaseLyric(id);
      return json({ lyric }, 200, 'public, max-age=86400');
    }
    return json({ error: 'not found' }, 404);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : 'music upstream failed' }, 502);
  }
}
