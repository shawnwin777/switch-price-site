// 用 IGDB＋YouTube 補詳情頁影片（games.youtube_id）。
//
// 背景：詳情頁 carousel 會顯示 youtube_id 的影片（縮圖＋YouTube 連結，
// 不內嵌）。目前全站只有 16 款遊戲有 youtube_id（手動加的）；很多遊戲
// 其實都有官方預告片，shawn 要求補上去。
//
// 兩個來源（--source=igdb|youtube|both，預設 both）：
//   1. IGDB（主來源）：查 games，欄位 videos.video_id／videos.name。
//      配對與填封面／截圖相同，寧可漏掉、不要貼錯：title_en 優先、
//      title_zh 其次查 IGDB；候選名字（本名或 alternative_names）
//      正規化後必須「完全等於」遊戲的 title_en 或 title_zh 才算命中。
//      每款只取一支影片：名稱含 trailer（不分大小寫）優先，沒有才取 videos[0]。
//   2. YouTube Data API v3（補缺口）：只有 IGDB 沒命中、或命中但沒影片、
//      或 IGDB 多個同名無法判定時才去查。search.list，q = 遊戲名 + " trailer"、
//      type=video、maxResults=5；影片標題正規化後必須「包含」遊戲名
//      （title_en 或 title_zh 任一）才算命中，只取第一支符合的。
//
// 憑證：
//   IGDB_CLIENT_ID / IGDB_CLIENT_SECRET（Twitch 應用程式；取得方式見
//   scripts/fill-screenshots-igdb.mjs 開頭。--source=igdb 或 both 時必填）
//   YOUTUBE_API_KEYS（逗號分隔，1–3 把；舊的單一 YOUTUBE_API_KEY 也繼續認，
//   當作只有一把。--source=youtube 時必填；both 時沒填也沒關係，只會跳過 YouTube 那段）
//   讀取遊戲清單用 NEXT_PUBLIC_SUPABASE_ANON_KEY（或 SUPABASE_SERVICE_ROLE_KEY）。
//
// YouTube 額度（老實寫清楚）：
//   search.list 一次 100 單位；每把 key 每天上限 10,000 單位，約 100 次搜尋／天；
//   三把 key 輪替一天約 300 次搜尋。每把 key 設軟上限 90 次（留 10% 給當天其他用途），
//   一把回 403（quotaExceeded 或 key 有問題）就換下一把，三把都爆了才停手警告。
//   所以 YouTube 這路是補缺口用的，不是全量跑：全站 32,893 款缺影片的遊戲，
//   光 YouTube 要跑 100 多天；主力還是 IGDB（免費、沒日額度概念，只有 4 req/s 限速）。
//   腳本會印出本次 YouTube 已用次數估算（不含今天其他用途的用量）。
//   注意：短遊戲名用「包含」比對可能誤判（例如遊戲名只有兩三個字），
//   命中結果請抽查；有疑慮的可以從 SQL 檔刪掉那句再跑。
//
// 寫入：本腳本不寫庫（--apply 保留參數相容、會被忽略）。輸出 UPDATE SQL 檔給
//   shawn 在 SQL Editor 跑（IS NULL 守衛，不覆蓋已有的手動值）：
//     UPDATE games SET youtube_id = '<video_id>' WHERE slug = '<slug>' AND youtube_id IS NULL;
//   SQL 檔按來源分兩群、每檔約 190KB，檔名帶執行時間（分批跑不互蓋）：
//     ~/workspace/videos-igdb-backfill-20261204-HHMMSS-partNN.sql
//     ~/workspace/videos-youtube-backfill-20261204-HHMMSS-partNN.sql
//   摘要寫到 data/igdb-video-fills.json（counts、fills、no_match、ambiguous；
//   每筆註明 source；格式比照 data/igdb-screenshot-fills.json 的寫法）。
//   累計進度寫到 data/igdb-video-progress.json（第幾批、累計已試幾款、
//   累計命中幾款、最後跑到的 slug；每次跑完累加，不覆蓋，刪掉就從頭算）。
//   沒影片的名單累積在 data/igdb-no-videos.json（{slug: [已試過的來源]}，
//   下次跳過已試過的來源；某款只有在當次啟用的來源都試過且失敗才會被記錄）。
//
// 用法（PowerShell，環境變數按工作階段設定）：
//   node scripts/fill-videos-igdb.mjs --limit 50
//   node scripts/fill-videos-igdb.mjs --limit 200 --offset 50 --source igdb
//   node scripts/fill-videos-igdb.mjs --limit 50 --source youtube
//   node scripts/fill-videos-igdb.mjs --limit 50 --apply   # 忽略，不寫庫，只產 SQL
// 每次跑完把結果寫到 data/igdb-video-fills.json（覆蓋，只留最新一次）。
// 乾跑也會印出覆蓋率（命中／有影片／各來源幾款），先看乾跑再決定要不要跑 SQL。
//
// 測試：本機沒有 IGDB／YouTube 憑證時跑不了實測；配對邏輯與 SQL 產生用
//   mock 測過（見 /tmp/test-fill-videos.mjs，測試檔不在 repo 裡）：
//   strict matching、trailer 優先、YouTube 包含比對、key 輪替、SQL 拆檔、
//   IS NULL 守衛皆正確。實測覆蓋率要等真的跑才知道。

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const IGDB_SLEEP_MS = 300; // 4 req/s 上限，留餘裕
const YOUTUBE_SLEEP_MS = 300;
const MAX_RETRIES = 3;
const YOUTUBE_MAX_RESULTS = 5;
const YOUTUBE_SOFT_CAP_PER_KEY = 90; // 每把 key 每天 100 次，留 10% 給當天其他用途
const SQL_FILE_BYTES = 190 * 1024; // 每檔約 190KB
// SQL 檔名帶上執行時間（YYYYMMDD-HHMMSS），分批跑也不會互相覆蓋
// （舊版只用固定日期，同一天跑兩批會蓋掉上一批的 SQL 檔）。
const SQL_DATE = (() => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
})();

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const SQL_DIR = join(homedir(), 'workspace');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function arg(name, def = null) {
  const i = process.argv.indexOf(name);
  if (i === -1 || i + 1 >= process.argv.length) return def;
  return process.argv[i + 1];
}
const hasFlag = (name) => process.argv.includes(name);

/** 解析 YouTube keys：YOUTUBE_API_KEYS（逗號分隔，最多 3 把）優先，否則單一 YOUTUBE_API_KEY。 */
function parseYoutubeKeys(env) {
  const multi = (env.YOUTUBE_API_KEYS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (multi.length > 0) return multi.slice(0, 3);
  const single = (env.YOUTUBE_API_KEY ?? '').trim();
  return single ? [single] : [];
}

/** 正規化標題：小寫、去標點空白、去版本後綴、去 ™ ®（與填封面／截圖腳本相同）。 */
function normalizeTitle(s) {
  if (!s) return '';
  return s
    .toLowerCase()
    .replace(/[™®©]/g, '')
    .replace(/nintendo switch( 2)? edition/g, '')
    .replace(/deluxe edition/g, '')
    .replace(/definitive edition/g, '')
    .replace(/- nintendo switch( 2)?/g, '')
    .replace(/[\s\-_:：・\.',!?"'()\[\]<>~～/\\|@#\$%\^&\*\+=]+/g, '')
    .trim();
}

/** SQL 單引號跳脫（單引號變兩個單引號）。 */
function sqlEscape(s) {
  return String(s).replace(/'/g, "''");
}

/** 解 YouTube 標題常見的 HTML 實體（snippet.title 會帶 &amp; 之類的）。 */
function decodeHtmlEntities(s) {
  if (!s) return '';
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&');
}

/** 從 IGDB 回傳清單裡找正規化後完全等於遊戲標題的候選。 */
function findExactHit(results, wantSet) {
  const exact = (results ?? []).filter((r) => {
    const names = [r.name, ...((r.alternative_names ?? []).map((a) => a.name))];
    return names.some((n) => n && wantSet.has(normalizeTitle(n)));
  });
  if (exact.length === 1) return { hit: exact[0] };
  if (exact.length > 1) return { ambiguous: exact };
  return {};
}

/** 從 IGDB 遊戲的 videos 選一支：名稱含 trailer 優先，否則第一支；沒影片回 null。 */
function pickVideo(g) {
  const videos = (g.videos ?? []).filter((v) => v && v.video_id);
  if (videos.length === 0) return null;
  const trailer = videos.find((v) => /trailer/i.test(v.name ?? ''));
  const picked = trailer ?? videos[0];
  return { video_id: picked.video_id, name: picked.name ?? '' };
}

/** 從 YouTube search 結果取第一支標題含遊戲名的影片；都沒有回 null。 */
function matchYoutubeResults(items, game) {
  const wants = [game.title_en, game.title_zh].map(normalizeTitle).filter(Boolean);
  for (const item of items ?? []) {
    const videoId = item?.id?.videoId;
    const rawTitle = item?.snippet?.title ?? '';
    if (!videoId || !rawTitle) continue;
    const title = normalizeTitle(decodeHtmlEntities(rawTitle));
    const matched = wants.find((w) => w && title.includes(w));
    if (matched) return { video_id: videoId, title: rawTitle, matched };
  }
  return null;
}

/** YouTube key 輪替：每把 key 每天 100 次，軟上限 90 次；403 就換下一把。 */
class YoutubeKeyRing {
  constructor(keys, softCapPerKey = YOUTUBE_SOFT_CAP_PER_KEY) {
    this.keys = keys;
    this.usage = keys.map(() => 0);
    this.exhausted = keys.map(() => false);
    this.index = 0;
    this.softCap = softCapPerKey;
  }

  /** 目前可用的 key 下標（從 index 往後找未爆掉且未達軟上限的）；沒有回 -1。 */
  get active() {
    for (let i = 0; i < this.keys.length; i++) {
      const idx = (this.index + i) % this.keys.length;
      if (!this.exhausted[idx] && this.usage[idx] < this.softCap) return idx;
    }
    return -1;
  }

  currentKey() {
    const i = this.active;
    return i === -1 ? null : this.keys[i];
  }

  currentIndex() {
    return this.active;
  }

  /** 一次成功的 search 計一次用量（只在 200 回來後呼叫）。 */
  markUsed() {
    const i = this.active;
    if (i !== -1) this.usage[i] += 1;
  }

  /** 目前這把回 403：標爆掉，換下一把。 */
  markQuotaError() {
    const i = this.active;
    if (i !== -1) {
      this.exhausted[i] = true;
      this.index = (i + 1) % this.keys.length;
    }
  }

  get totalUsed() {
    return this.usage.reduce((a, b) => a + b, 0);
  }

  get stopped() {
    return this.active === -1;
  }

  /** 印用量時用（不印完整 key，只印編號）。 */
  usageByKey() {
    const out = {};
    this.keys.forEach((_, i) => {
      out[`key #${i + 1}`] = this.usage[i] + (this.exhausted[i] ? '（已爆）' : '');
    });
    return out;
  }
}

function restHeaders(key) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  };
}

async function getIgdbToken(clientId, clientSecret) {
  const url =
    'https://id.twitch.tv/oauth2/token' +
    `?client_id=${encodeURIComponent(clientId)}` +
    `&client_secret=${encodeURIComponent(clientSecret)}` +
    '&grant_type=client_credentials';
  const res = await fetch(url, { method: 'POST' });
  if (!res.ok) {
    throw new Error(`換 IGDB token 失敗（HTTP ${res.status}）：${(await res.text()).slice(0, 300)}`);
  }
  const data = await res.json();
  return data.access_token;
}

async function igdbSearch(token, query, clientId, attempt = 0) {
  const body =
    `search "${query.replace(/"/g, '')}"; ` +
    'fields name,alternative_names.name,videos.video_id,videos.name; limit 5;';
  const res = await fetch('https://api.igdb.com/v4/games', {
    method: 'POST',
    headers: {
      'Client-ID': clientId,
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
    body,
  });
  if (res.status === 429 && attempt < MAX_RETRIES) {
    const wait = 5000 * (attempt + 1);
    console.log(`[igdb] 429，${wait}ms 後重試（第 ${attempt + 1} 次）`);
    await sleep(wait);
    return igdbSearch(token, query, clientId, attempt + 1);
  }
  if (!res.ok) {
    throw new Error(`IGDB 查詢失敗（HTTP ${res.status}）：${(await res.text()).slice(0, 300)}`);
  }
  return res.json();
}

/** 單把 key 查一次 YouTube；403 回 {quotaError} 讓上層輪替，429 退避重試。 */
async function youtubeSearchRaw(apiKey, query, attempt = 0) {
  const url =
    'https://www.googleapis.com/youtube/v3/search' +
    `?part=snippet&type=video&maxResults=${YOUTUBE_MAX_RESULTS}` +
    `&q=${encodeURIComponent(query)}&key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url);
  if (res.status === 403) {
    let reason = 'unknown';
    try {
      const data = await res.json();
      reason = data?.error?.errors?.[0]?.reason ?? data?.error?.message ?? 'unknown';
    } catch {
      /* 忽略解析失敗 */
    }
    return { quotaError: true, reason };
  }
  if (res.status === 429 && attempt < MAX_RETRIES) {
    const wait = 5000 * (attempt + 1);
    console.log(`[youtube] 429，${wait}ms 後重試（第 ${attempt + 1} 次）`);
    await sleep(wait);
    return youtubeSearchRaw(apiKey, query, attempt + 1);
  }
  if (!res.ok) {
    throw new Error(`YouTube 查詢失敗（HTTP ${res.status}）：${(await res.text()).slice(0, 300)}`);
  }
  const data = await res.json();
  return { items: data.items ?? [] };
}

/** 用 key 輪替查 YouTube；全部 key 都沒額度時回 {stopped:true}。成功才計一次用量。 */
async function youtubeSearchWithRotation(ring, query) {
  for (;;) {
    const key = ring.currentKey();
    if (!key) return { stopped: true };
    const result = await youtubeSearchRaw(key, query);
    if (result.quotaError) {
      console.log(`[youtube] key #${ring.currentIndex() + 1} 回 403（${result.reason}），換下一把`);
      ring.markQuotaError();
      continue;
    }
    ring.markUsed();
    await sleep(YOUTUBE_SLEEP_MS);
    return { items: result.items };
  }
}

/** 讀一批還沒影片的具名遊戲（按 slug 排序，決定性分頁），跳過已知沒影片的。
 * 候選名單按 slug 排序、沒影片的永遠留在名單裡，所以直接用 limit/offset
 * 切會越切越少新遊戲：改成分頁 500 筆往後掃，跳過 skipMap 裡的 slug，
 * 湊滿 limit 款新遊戲為止。offset 是原始名單的位置（不是過濾後的位置）。 */
async function readCandidates(limit, offset, skipMap, enabledSources, supabaseUrl, supabaseKey) {
  const collected = [];
  let rawOffset = offset;
  let skipped = 0;
  for (;;) {
    const url =
      `${supabaseUrl}/rest/v1/games` +
      `?select=id,slug,title_zh,title_en` +
      `&is_unnamed=eq.false` +
      `&youtube_id=is.null` +
      `&order=slug.asc&limit=500&offset=${rawOffset}`;
    const res = await fetch(url, { headers: restHeaders(supabaseKey) });
    if (!res.ok) {
      throw new Error(`讀 games 失敗（HTTP ${res.status}）：${(await res.text()).slice(0, 300)}`);
    }
    const page = await res.json();
    if (page.length === 0) break;
    rawOffset += page.length;
    for (const g of page) {
      if (isSkipped(skipMap, g.slug, enabledSources)) {
        skipped += 1;
        continue;
      }
      collected.push(g);
      if (collected.length >= limit) break;
    }
    if (collected.length >= limit || page.length < 500) break;
  }
  return { games: collected, skipped };
}

/** 沒影片名單：{slug: [已試過的來源]}。某款只有在當次啟用的來源都試過且失敗才記錄。 */
async function loadSkipMap(skipPath) {
  try {
    const raw = await readFile(skipPath, 'utf8');
    const obj = JSON.parse(raw);
    const map = new Map();
    if (Array.isArray(obj)) {
      // 舊格式（純陣列）：當作兩個來源都試過。
      for (const slug of obj) {
        if (typeof slug === 'string') map.set(slug, new Set(['igdb', 'youtube']));
      }
    } else if (obj && typeof obj === 'object') {
      for (const [slug, sources] of Object.entries(obj)) {
        if (typeof slug === 'string' && Array.isArray(sources)) {
          map.set(slug, new Set(sources.filter((s) => typeof s === 'string')));
        }
      }
    }
    return map;
  } catch {
    return new Map();
  }
}

async function saveSkipMap(map, skipPath) {
  const obj = {};
  for (const slug of [...map.keys()].sort()) obj[slug] = [...map.get(slug)].sort();
  await mkdir(dirname(skipPath), { recursive: true });
  await writeFile(skipPath, JSON.stringify(obj, null, 2));
}

/** 某款是否已試過本輪啟用的全部來源（是的話整筆跳過）。 */
function isSkipped(map, slug, enabledSources) {
  const tried = map.get(slug);
  if (!tried) return false;
  return enabledSources.every((s) => tried.has(s));
}

/** 產一筆 UPDATE（IS NULL 守衛，不覆蓋已有的手動值）。 */
function buildUpdateSql(slug, videoId) {
  return `UPDATE games SET youtube_id = '${sqlEscape(videoId)}' WHERE slug = '${sqlEscape(slug)}' AND youtube_id IS NULL;`;
}

/** 把 UPDATE 敘述拆成每檔約 maxBytes 的檔案內容（含檔頭註解）。回傳 [{filename, content}]。 */
function splitSqlStatements(statements, { source, date, maxBytes, prefix }) {
  const files = [];
  let part = 1;
  let current = [];
  let currentBytes = 0;
  const HEADER_RESERVE = 1024; // 檔頭註解預留位元組，確保每檔不超過 maxBytes
  const header = (n, count) =>
    `-- ${source === 'igdb' ? 'IGDB' : 'YouTube'} 補影片（games.youtube_id），第 ${n} 檔，共 ${count} 筆\n` +
    `-- 產生時間：${new Date().toISOString()}；來源：${source}\n` +
    `-- 用法：Supabase Dashboard → SQL Editor 貼上整個檔案執行。\n` +
    `-- 每句都有 AND youtube_id IS NULL 守衛，不會覆蓋已有的手動值。\n\n`;
  const flush = () => {
    if (current.length === 0) return;
    const filename = `${prefix}-${date}-part${String(part).padStart(2, '0')}.sql`;
    files.push({ filename, content: header(part, current.length) + current.join('\n') + '\n' });
    part += 1;
    current = [];
    currentBytes = 0;
  };
  for (const stmt of statements) {
    const b = Buffer.byteLength(stmt, 'utf8') + 1;
    if (current.length > 0 && currentBytes + b + HEADER_RESERVE > maxBytes) flush();
    current.push(stmt);
    currentBytes += b;
  }
  flush();
  return files;
}

/**
 * 主流程（可被測試直接呼叫；main() 只負責讀 argv／env 再轉交）。
 * opts: {limit, offset, sourceMode, supabaseUrl, supabaseKey,
 *   igdbClientId, igdbClientSecret, youtubeKeys, sqlDir, dataDir}
 */
export async function runFlow(opts) {
  const {
    limit, offset, sourceMode,
    supabaseUrl, supabaseKey,
    igdbClientId, igdbClientSecret, youtubeKeys,
    sqlDir, dataDir,
  } = opts;
  const skipPath = join(dataDir, 'igdb-no-videos.json');
  const summaryPath = join(dataDir, 'igdb-video-fills.json');
  const progressPath = join(dataDir, 'igdb-video-progress.json');

  if (!supabaseUrl) throw new Error('未設定 NEXT_PUBLIC_SUPABASE_URL（或 SUPABASE_URL）。');
  if (!supabaseKey) throw new Error('讀取需要 NEXT_PUBLIC_SUPABASE_ANON_KEY 或 SUPABASE_SERVICE_ROLE_KEY。');

  const useIgdb = sourceMode === 'igdb' || sourceMode === 'both';
  const useYoutube = sourceMode === 'youtube' || sourceMode === 'both';
  if (useIgdb && (!igdbClientId || !igdbClientSecret)) {
    throw new Error(
      '未設定 IGDB_CLIENT_ID / IGDB_CLIENT_SECRET。\n' +
        '取得方式：Twitch 帳號（開兩步驟驗證）→ dev.twitch.tv 註冊應用程式\n' +
        '（Client Type 選 Confidential，Redirect URL 填 localhost）→ 記下 Client ID 與 Secret。',
    );
  }
  if (sourceMode === 'youtube' && youtubeKeys.length === 0) {
    throw new Error('--source=youtube 但未設定 YOUTUBE_API_KEYS（或 YOUTUBE_API_KEY）。');
  }

  let youtubeAvailable = useYoutube && youtubeKeys.length > 0;
  if (useYoutube && youtubeKeys.length === 0) {
    console.log('[youtube] 未設定 YOUTUBE_API_KEYS（或 YOUTUBE_API_KEY），跳過 YouTube 那段，只跑 IGDB。');
    youtubeAvailable = false;
  }
  const enabledSources = [
    ...(useIgdb ? ['igdb'] : []),
    ...(youtubeAvailable ? ['youtube'] : []),
  ];

  console.log(`[info] 乾跑模式（不寫入，只產 SQL）：limit=${limit} offset=${offset} source=${sourceMode}`);
  if (youtubeAvailable) {
    console.log(`[info] YouTube key ${youtubeKeys.length} 把，每把軟上限 ${YOUTUBE_SOFT_CAP_PER_KEY} 次搜尋／天（約 ${YOUTUBE_SOFT_CAP_PER_KEY * youtubeKeys.length} 次總量）。`);
  }

  let token = null;
  if (useIgdb) {
    token = await getIgdbToken(igdbClientId, igdbClientSecret);
    console.log('[info] IGDB token 取得成功。');
  }
  const ring = new YoutubeKeyRing(youtubeKeys);

  const skipMap = await loadSkipMap(skipPath);
  console.log(`[info] 已知沒影片 ${skipMap.size} 款（按來源記錄，本次會跳過已試過的）。`);

  // 累計進度（刪掉就從頭算）：第幾批、累計已試、累計命中、最後跑到的 slug。
  let progress = { batches: 0, tried: 0, matched: 0, lastSlug: null, updatedAt: null };
  try {
    const parsed = JSON.parse(await readFile(progressPath, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      progress = {
        batches: Number(parsed.batches) || 0,
        tried: Number(parsed.tried) || 0,
        matched: Number(parsed.matched) || 0,
        lastSlug: typeof parsed.lastSlug === 'string' ? parsed.lastSlug : null,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
      };
    }
  } catch {
    /* 沒有進度檔就從第 1 批開始算 */
  }
  if (progress.batches > 0) {
    console.log(`[info] 累計進度：第 ${progress.batches} 批，已試 ${progress.tried} 款，命中 ${progress.matched} 款，上次跑到 ${progress.lastSlug ?? '—'}。`);
  }
  const { games: candidates, skipped } = await readCandidates(
    limit, offset, skipMap, enabledSources, supabaseUrl, supabaseKey,
  );
  console.log(`[info] 讀到 ${candidates.length} 款還沒影片的具名遊戲（跳過已知沒影片 ${skipped} 款）。`);

  const counts = {
    total: candidates.length,
    skipped,
    igdbMatched: 0,
    igdbNoVideos: 0,
    youtubeTried: 0,
    youtubeMatched: 0,
    withVideos: 0,
    written: 0,
    sqlStatements: 0,
    noMatch: 0,
    ambiguous: 0,
    noVideos: 0,
    bySource: { igdb: 0, youtube: 0 },
    youtubeSearches: 0,
    youtubeSearchesByKey: {},
    youtubeStopped: null,
  };
  const fills = [];
  const noMatch = [];
  const ambiguous = [];
  let youtubeStopped = false;
  let youtubeBroken = false;
  let skipChanged = false;

  for (const g of candidates) {
    const want = new Set([normalizeTitle(g.title_en), normalizeTitle(g.title_zh)].filter(Boolean));
    const sourcesTried = new Set();
    let fill = null;
    let igdbStatus = 'not_tried'; // no_match | no_videos | ambiguous | matched
    let igdbAmbiguousNames = null;
    let youtubeStatus = 'not_tried'; // hit | no_match | stopped | broken | disabled

    // ---- IGDB ----
    if (useIgdb) {
      sourcesTried.add('igdb');
      const queries = [];
      for (const t of [g.title_en, g.title_zh]) {
        if (t && !queries.includes(t)) queries.push(t);
      }
      for (const q of queries) {
        if (fill || igdbAmbiguousNames) break;
        const results = await igdbSearch(token, q, igdbClientId);
        await sleep(IGDB_SLEEP_MS);
        const { hit, ambiguous: amb } = findExactHit(results, want);
        if (hit) {
          counts.igdbMatched += 1;
          const picked = pickVideo(hit);
          if (picked) {
            igdbStatus = 'matched';
            fill = {
              source: 'igdb',
              video_id: picked.video_id,
              video_title: picked.name,
              igdb_id: hit.id,
              igdb_name: hit.name,
            };
          } else {
            igdbStatus = 'no_videos';
            counts.igdbNoVideos += 1; // IGDB 有遊戲但沒影片（不管 YouTube 有沒有救回來）
          }
        } else if (amb) {
          igdbStatus = 'ambiguous';
          igdbAmbiguousNames = amb.map((e) => e.name);
        } else {
          igdbStatus = 'no_match';
        }
      }
    }

    // ---- YouTube（IGDB 沒命中、命中但沒影片、或多個同名時才補） ----
    if (!fill && youtubeAvailable && !youtubeStopped && !youtubeBroken) {
      sourcesTried.add('youtube');
      counts.youtubeTried += 1;
      const ytQueries = [];
      for (const t of [g.title_en, g.title_zh]) {
        if (t && !ytQueries.includes(`${t} trailer`)) ytQueries.push(`${t} trailer`);
      }
      for (const q of ytQueries) {
        if (fill || youtubeStopped || youtubeBroken) break;
        let result;
        try {
          result = await youtubeSearchWithRotation(ring, q);
        } catch (err) {
          console.log(`[youtube] 查詢出錯，YouTube 本輪停用：${err.message}`);
          youtubeBroken = true;
          youtubeStatus = 'broken';
          break;
        }
        if (result.stopped) {
          youtubeStopped = true;
          youtubeStatus = 'stopped';
          counts.youtubeStopped = '三把 key 都沒額度了（或都達到軟上限 90 次）';
          console.log('[youtube] 三把 key 都沒額度了（或都達到軟上限 90 次），YouTube 本輪停手。');
          break;
        }
        counts.youtubeSearches += 1;
        const matched = matchYoutubeResults(result.items, g);
        if (matched) {
          counts.youtubeMatched += 1;
          youtubeStatus = 'hit';
          fill = {
            source: 'youtube',
            video_id: matched.video_id,
            video_title: matched.title,
            youtube_query: q,
            matched_name: matched.matched,
            ...(igdbAmbiguousNames ? { note: 'IGDB 多個同名，改用 YouTube' } : {}),
          };
          break;
        }
        youtubeStatus = 'no_match';
      }
    } else if (!fill && useYoutube && !youtubeAvailable) {
      youtubeStatus = 'disabled';
    } else if (!fill && youtubeStopped) {
      youtubeStatus = 'stopped';
    } else if (!fill && youtubeBroken) {
      youtubeStatus = 'broken';
    }

    if (fill) {
      counts.withVideos += 1;
      counts.bySource[fill.source] += 1;
      fills.push({ slug: g.slug, title: g.title_zh, title_en: g.title_en, ...fill });
      continue;
    }

    // ---- 都沒拿到影片 ----
    counts.noMatch += 1;
    if (igdbStatus === 'no_videos') counts.noVideos += 1;
    if (igdbAmbiguousNames) {
      counts.ambiguous += 1;
      ambiguous.push({ slug: g.slug, title: g.title_zh, candidates: igdbAmbiguousNames });
    }
    const reasonParts = [];
    if (igdbStatus === 'no_match') reasonParts.push('IGDB 查無此遊戲');
    else if (igdbStatus === 'no_videos') reasonParts.push('IGDB 有遊戲但沒影片');
    else if (igdbStatus === 'ambiguous') reasonParts.push('IGDB 多個同名');
    else if (igdbStatus === 'not_tried') reasonParts.push('IGDB 未查');
    if (youtubeStatus === 'no_match') reasonParts.push('YouTube 也沒命中');
    else if (youtubeStatus === 'stopped') reasonParts.push('YouTube 額度用完');
    else if (youtubeStatus === 'broken') reasonParts.push('YouTube 查詢出錯');
    else if (youtubeStatus === 'disabled') reasonParts.push('YouTube 未啟用（沒 key）');
    else if (youtubeStatus === 'not_tried') reasonParts.push('YouTube 未查');
    noMatch.push({
      slug: g.slug,
      title: g.title_zh,
      title_en: g.title_en,
      reason: reasonParts.join('；'),
      sources_tried: [...sourcesTried],
    });
    // 只有當次啟用的來源都試過才記進跳過名單（額度用完而沒試到的不記）。
    if (enabledSources.every((s) => sourcesTried.has(s))) {
      const set = skipMap.get(g.slug) ?? new Set();
      for (const s of sourcesTried) set.add(s);
      skipMap.set(g.slug, set);
      skipChanged = true;
    }
  }

  counts.youtubeSearchesByKey = ring.usageByKey();
  if (youtubeBroken) counts.youtubeStopped = counts.youtubeStopped ?? 'YouTube 查詢出錯，已停用';
  if (youtubeStopped && !counts.youtubeStopped) counts.youtubeStopped = '三把 key 都沒額度了（或都達到軟上限 90 次）';

  // ---- 寫 SQL 檔（按來源分兩群，每檔約 190KB） ----
  await mkdir(sqlDir, { recursive: true });
  const sqlFiles = [];
  const groups = [
    ['igdb', fills.filter((f) => f.source === 'igdb'), 'videos-igdb-backfill'],
    ['youtube', fills.filter((f) => f.source === 'youtube'), 'videos-youtube-backfill'],
  ];
  for (const [source, group, prefix] of groups) {
    const stmts = group.map((f) => buildUpdateSql(f.slug, f.video_id));
    const parts = splitSqlStatements(stmts, { source, date: SQL_DATE, maxBytes: SQL_FILE_BYTES, prefix });
    for (const part of parts) {
      await writeFile(join(sqlDir, part.filename), part.content, 'utf8');
      sqlFiles.push(part.filename);
    }
  }
  counts.sqlStatements = fills.length;

  // ---- 寫摘要 JSON ----
  await mkdir(dataDir, { recursive: true });
  await writeFile(
    join(dataDir, 'igdb-video-fills.json'),
    JSON.stringify(
      {
        generated_at: new Date().toISOString(),
        limit,
        offset,
        source: sourceMode,
        dry_run: true,
        note: '--apply 已忽略：本腳本不寫庫，只產 SQL 檔給 SQL Editor 跑',
        counts,
        fills,
        no_match: noMatch,
        ambiguous,
        sql_files: sqlFiles,
      },
      null,
      2,
    ),
  );
  console.log(`[info] 結果已寫到 data/igdb-video-fills.json；SQL ${sqlFiles.length} 檔在 ${sqlDir}。`);

  if (skipChanged) {
    await saveSkipMap(skipMap, skipPath);
    console.log(`[info] 沒影片名單已更新，共 ${skipMap.size} 款（data/igdb-no-videos.json）。`);
  }

  // ---- 累計進度（每次跑完累加，刪掉就從頭算） ----
  progress.batches += 1;
  progress.tried += candidates.length;
  progress.matched += counts.withVideos;
  const lastCandidate = candidates[candidates.length - 1];
  if (lastCandidate?.slug) progress.lastSlug = lastCandidate.slug;
  progress.updatedAt = new Date().toISOString();
  await writeFile(progressPath, JSON.stringify(progress, null, 2));
  const hitRate = progress.tried > 0 ? ((progress.matched / progress.tried) * 100).toFixed(1) : '0';
  console.log(
    `[進度] 第 ${progress.batches} 批：累計已試 ${progress.tried} 款，命中 ${progress.matched} 款（命中率 ${hitRate}%），最後跑到 ${progress.lastSlug ?? '—'}。進度檔：data/igdb-video-progress.json`,
  );

  return { counts, fills, noMatch, ambiguous, sqlFiles };
}

async function main() {
  const limit = Math.max(1, parseInt(arg('--limit', '50'), 10) || 50);
  const offset = Math.max(0, parseInt(arg('--offset', '0'), 10) || 0);
  const sourceMode = (arg('--source', 'both') ?? 'both').toLowerCase();
  const apply = hasFlag('--apply');
  if (!['igdb', 'youtube', 'both'].includes(sourceMode)) {
    throw new Error('--source 只能是 igdb / youtube / both。');
  }
  if (apply) console.log('[info] --apply 已忽略：本腳本不寫庫，只產 SQL 檔給 SQL Editor 跑。');

  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL ?? '').replace(/\/$/, '');
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
  const igdbClientId = process.env.IGDB_CLIENT_ID ?? '';
  const igdbClientSecret = process.env.IGDB_CLIENT_SECRET ?? '';
  const youtubeKeys = parseYoutubeKeys(process.env);
  const rawKeyCount = (process.env.YOUTUBE_API_KEYS ?? '').split(',').map((s) => s.trim()).filter(Boolean).length;
  if (rawKeyCount > 3) console.log(`[info] YOUTUBE_API_KEYS 給了 ${rawKeyCount} 把，只取前 3 把。`);

  const result = await runFlow({
    limit,
    offset,
    sourceMode,
    supabaseUrl,
    supabaseKey,
    igdbClientId,
    igdbClientSecret,
    youtubeKeys,
    sqlDir: SQL_DIR,
    dataDir: DATA_DIR,
  });

  const c = result.counts;
  console.log('[done]', JSON.stringify(c, null, 2));
  console.log(
    `[done] 命中影片 ${c.withVideos} / ${c.total}（覆蓋率 ${c.total > 0 ? ((c.withVideos / c.total) * 100).toFixed(1) : '0'}%）` +
      `，其中 IGDB ${c.bySource.igdb}、YouTube ${c.bySource.youtube}；` +
      `無命中 ${c.noMatch}；多個同名 ${c.ambiguous}；IGDB 有遊戲但沒影片 ${c.noVideos}；` +
      `YouTube 搜尋 ${c.youtubeSearches} 次；SQL 檔 ${result.sqlFiles.length} 個；跳過已知沒影片 ${c.skipped}。`,
  );
}

const isMain = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return pathToFileURL(resolve(entry)).href === import.meta.url;
  } catch {
    return false;
  }
})();
if (isMain) {
  main().catch((err) => {
    console.error('[fatal]', err.message);
    process.exit(1);
  });
}

export {
  normalizeTitle,
  findExactHit,
  pickVideo,
  decodeHtmlEntities,
  matchYoutubeResults,
  YoutubeKeyRing,
  buildUpdateSql,
  splitSqlStatements,
  sqlEscape,
  parseYoutubeKeys,
};
