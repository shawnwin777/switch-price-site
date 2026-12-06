// 用官網分類回填 games.genre（2026-12-06）。
//
// 背景：類型資料之前只有 231／32,939 款（0.7%），唯一來源是 AU Algolia
// 精選子集。使用者說「官網都有分類 可以去抓」——實查確認是真的：
//   - NA Algolia（store_all_products_en_us）：gameGenres[].code，
//     約 38,208 筆、樣本 98.9% 有類型；
//   - EU Solr：game_categories_txt，20,452／20,531 筆（99.6%）有類型；
//   - JP search.json：genre（日文逗號串），樣本約 38–61% 有類型。
// 台灣官方目錄沒有遊戲類型欄位（只有 category: ["下載版"] 銷售形式）。
//
// 比對（寧可漏掉、不要貼錯，跟目錄同步同一套嚴格規則）：
//   1. NSUID 精確比對：NA nsuid → game_region_ids 的 US 列、EU nsuid → GB 列、
//      JP nsuid → games.title_id；
//   2. 標題嚴格比對：normalizeTitle（跟 lib/catalog-sources.ts 同規則）
//      正規化後完全相等才算，title_en／title_zh／title_ja 都查；
//      恰好命中 1 款真列（非佔位列：slug tw-/hk-<nsuid> 且 title_id 為 null
//      的列不參與比對）才算，撞名（≥2 款）一律跳過。
//   3. 同一款多來源的類型取聯集（去重、照 GENRE_ORDER 排序）。
//
// 歸一化：對照表在下方 GENRE_TOKEN_MAP（與 lib/genre.ts 同步，改一處
// 兩邊一起改）。對照表沒有的 token 記進報告、不寫庫；丟掉的值：
// OTHER／その他（「其他」當分類沒有篩選意義）、MULTIPLAYER（遊玩模式
// 不是類型）。
//
// 輸出：只寫 SQL 檔、不直接寫庫（沒有 service key；shawn 在 SQL Editor
// 執行，跟人數回填同一套流程）。SQL 檔在 --outDir（預設
// ~/workspace/genre-backfill-<yyyymmdd-HHMMSS>/），每檔 1000 筆 UPDATE，
// 冪等（重跑設定同樣的值）；另寫一份 report.json（覆蓋率、各來源貢獻、
// 各分類款數、未對上的 token、撞名數）。
// 抓取結果會先存進 --dataDir（預設 ~/workspace/genre-backfill-data/）
// 的 na.json／eu.json／jp.json，重跑時直接沿用、不重抓（加 --refresh 重抓）。
//
// 用法：
//   node scripts/backfill-genres.mjs [--refresh] [--outDir <dir>] [--dataDir <dir>]
// 憑證：NEXT_PUBLIC_SUPABASE_URL、NEXT_PUBLIC_SUPABASE_ANON_KEY（唯讀）。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// 歸一化對照表：與 lib/genre.ts 的 GENRE_TOKEN_MAP 同步（改一處兩邊一起改）。
// key 已正規化：小寫、底線／空白併成一個半形空白。值：分類／一組分類／null＝丟掉。
// ---------------------------------------------------------------------------
const GENRE_ORDER = [
  '動作', '冒險', '角色扮演', '射擊', '格鬥', '平台跳躍', '競速', '運動',
  '益智', '策略', '模擬', '派對', '桌上遊戲', '音樂', '視覺小說', '街機',
  '生活', '教育', '健身', '實用', '交流',
];
const GENRE_TOKEN_MAP = {
  action: '動作', adventure: '冒險', 'role playing': '角色扮演', rpg: '角色扮演',
  shooting: '射擊', shooter: '射擊', 'first person shooter': '射擊', 'first person': '射擊', fps: '射擊',
  fighting: '格鬥', fight: '格鬥',
  platformer: '平台跳躍', platformers: '平台跳躍', platform: '平台跳躍',
  racing: '競速', race: '競速',
  sports: '運動', sport: '運動', golf: '運動', tennis: '運動', football: '運動',
  soccer: '運動', baseball: '運動', basketball: '運動', boxing: '運動', hockey: '運動',
  extreme: '運動', 'american football': '運動',
  puzzle: '益智', strategy: '策略',
  simulation: '模擬', 'animal life': '模擬', shop: '模擬', cooking: '模擬',
  party: '派對',
  tabletop: '桌上遊戲', 'board game': '桌上遊戲', board: '桌上遊戲', 'board/table': '桌上遊戲', table: '桌上遊戲',
  music: '音樂', 'text adventure': '視覺小說',
  arcade: '街機', pinball: '街機',
  lifestyle: '生活', education: '教育', study: '教育',
  training: '健身', 'health and fitness': '健身',
  tool: '實用', utility: '實用', 'practical system tool': '實用', 'system tool': '實用',
  communication: '交流',
  other: null, multiplayer: null,
  'アクション': '動作', 'アドベンチャー': '冒險', 'ロールプレイング': '角色扮演',
  'シューティング': '射擊', '格闘': '格鬥', 'レース': '競速', 'スポーツ': '運動',
  'パズル': '益智', 'ストラテジー': '策略', 'シミュレーション': '模擬',
  'パーティー': '派對', 'テーブル': '桌上遊戲', '音楽': '音樂', 'アーケード': '街機',
  '実用': '實用', '学習': '教育', 'トレーニング': '健身', 'コミュニケーション': '交流',
  'その他': null,
  '動作': '動作', '冒險': '冒險', '模擬': '模擬', '益智': '益智', '派對': '派對',
  '運動': '運動', '競速': '競速', '格鬥': '格鬥', '平台': '平台跳躍',
  '動作冒險': ['動作', '冒險'], '動作roguelike': '動作',
  '動作格鬥': ['動作', '格鬥'], '格鬥動作': ['動作', '格鬥'],
  '格鬥運動': ['格鬥', '運動'], '合作冒險': '冒險',
  '策略rpg': ['策略', '角色扮演'], '策略模擬': ['策略', '模擬'],
  '運動派對': ['運動', '派對'], '卡牌roguelike': ['策略', '桌上遊戲'],
  '類銀河戰士惡魔城': ['動作', '冒險'],
};
const GENRE_SET = new Set(GENRE_ORDER);

function normalizeTokenKey(token) {
  return String(token).toLowerCase().replace(/[_\s]+/g, ' ').trim();
}
function normalizeGenreTokens(tokens) {
  const found = new Set();
  const unmapped = [];
  for (const t of tokens) {
    if (t == null) continue;
    const raw = String(t).trim();
    if (!raw) continue;
    const mapped = GENRE_TOKEN_MAP[normalizeTokenKey(raw)];
    if (mapped === undefined) { unmapped.push(raw); continue; }
    if (mapped === null) continue;
    for (const c of Array.isArray(mapped) ? mapped : [mapped]) {
      if (GENRE_SET.has(c)) found.add(c);
    }
  }
  return { cats: GENRE_ORDER.filter((c) => found.has(c)), unmapped };
}
function normalizeGenreValue(raw) {
  if (!raw) return { value: null, unmapped: [] };
  const { cats, unmapped } = normalizeGenreTokens(String(raw).split(/[,，]/));
  return { value: cats.length > 0 ? cats.join(',') : null, unmapped };
}

// ---------------------------------------------------------------------------
// 標題正規化：跟 lib/catalog-sources.ts normalizeTitle 同規則。
// ---------------------------------------------------------------------------
function normalizeTitle(s) {
  if (!s) return '';
  return String(s)
    .replace(/[™®©℠]/g, '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}
function sqlEscape(s) {
  return String(s).replace(/'/g, "''");
}

// ---------------------------------------------------------------------------
// 來源抓取
// ---------------------------------------------------------------------------
async function algoliaQuery(params) {
  await sleep(200);
  const res = await fetch('https://U3B6GR4UA3-dsn.algolia.net/1/indexes/store_all_products_en_us/query', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Algolia-Application-Id': 'U3B6GR4UA3',
      'X-Algolia-API-Key': 'a29c6927638bfd8cee23993e51e721c9',
    },
    body: JSON.stringify({ params }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Algolia HTTP ${res.status}`);
  const data = await res.json();
  return { hits: data?.hits ?? [], nbHits: data?.nbHits ?? 0 };
}

async function fetchNaEntries() {
  // 人氣帶切片（跟 lib/catalog-sources.ts 的 NA 單位同一套：popularityRank
  // 每 1000 一帶；正規同步只跑前 18 帶＋逐款查詢，這裡回填要全量，跑到空帶為止）。
  const entries = [];
  const unmapped = {};
  let band = 0;
  for (;;) {
    const lo = band * 1000;
    const hi = (band + 1) * 1000;
    const { hits, nbHits } = await algoliaQuery(
      `query=&hitsPerPage=1000&numericFilters=popularityRank%3E${lo}%2CpopularityRank%3C%3D${hi}`
    );
    if (hits.length === 0) break;
    if (nbHits > 1000) console.warn(`[na] band ${lo + 1}-${hi} 有 ${nbHits} 筆、超過單頁上限（已截斷）`);
    for (const h of hits) {
      const nsuid = typeof h?.nsuid === 'string' ? h.nsuid : '';
      const title = typeof h?.title === 'string' ? h.title.trim() : '';
      if (!nsuid || !title) continue;
      const codes = Array.isArray(h?.gameGenres)
        ? h.gameGenres.map((g) => (typeof g?.code === 'string' ? g.code : '')).filter(Boolean)
        : [];
      const { value, unmapped: um } = normalizeGenreValue(codes.join(','));
      for (const u of um) unmapped[u] = (unmapped[u] || 0) + 1;
      entries.push({ nsuid, title, genre: value, source: 'na' });
    }
    console.log(`[na] band ${lo + 1}-${hi}: ${hits.length} hits`);
    band++;
    if (band > 60) break;
  }
  return { entries, unmapped };
}

async function fetchEuEntries() {
  const entries = [];
  const unmapped = {};
  let start = 0;
  let total = Infinity;
  while (start < total) {
    const url =
      `https://search.nintendo-europe.com/en/select?q=*&fq=type%3AGAME` +
      `&fq=nsuid_txt%3A*&rows=1000&start=${start}&wt=json&fl=title,nsuid_txt,game_categories_txt`;
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`EU Solr HTTP ${res.status}`);
    const data = await res.json();
    total = data?.response?.numFound ?? 0;
    const docs = data?.response?.docs ?? [];
    if (docs.length === 0) break;
    for (const d of docs) {
      const title = typeof d?.title === 'string' ? d.title.trim() : '';
      const nsuid = Array.isArray(d?.nsuid_txt) ? d.nsuid_txt.find((n) => String(n).startsWith('7001')) : '';
      if (!nsuid || !title) continue;
      const cats = Array.isArray(d?.game_categories_txt) ? d.game_categories_txt : [];
      const { value, unmapped: um } = normalizeGenreValue(cats.join(','));
      for (const u of um) unmapped[u] = (unmapped[u] || 0) + 1;
      entries.push({ nsuid, title, genre: value, source: 'eu' });
    }
    console.log(`[eu] start=${start}: ${docs.length} docs (total ${total})`);
    start += docs.length;
    await sleep(200);
  }
  return { entries, unmapped };
}

async function fetchJpEntries() {
  const entries = [];
  const unmapped = {};
  // 並行 4 worker、每請求間隔 200ms（跟站上 fetchPagesInPool 同級節流）。
  let nextPage = 1;
  let totalPages = Infinity;
  const workers = Array.from({ length: 4 }, async () => {
    for (;;) {
      const page = nextPage++;
      if (page > totalPages) return;
      const res = await fetch(
        `https://search.nintendo.jp/nintendo_soft/search.json?q=&limit=100&page=${page}`,
        { signal: AbortSignal.timeout(20000) }
      );
      if (!res.ok) throw new Error(`JP search.json HTTP ${res.status} (page=${page})`);
      const data = await res.json();
      const total = data?.result?.total ?? 0;
      totalPages = Math.max(1, Math.ceil(total / 100));
      const items = data?.result?.items ?? [];
      if (items.length === 0) return;
      for (const it of items) {
        const nsuid = typeof it?.nsuid === 'string' ? it.nsuid : '';
        const title = typeof it?.title === 'string' ? it.title.trim() : '';
        if (!nsuid || !nsuid.startsWith('7001') || !title) continue;
        if (typeof it?.id === 'string' && it.id.includes('_')) continue;
        const genreRaw = Array.isArray(it?.genre)
          ? it.genre.join(',')
          : typeof it?.genre === 'string' ? it.genre : '';
        const { value, unmapped: um } = normalizeGenreValue(genreRaw);
        for (const u of um) unmapped[u] = (unmapped[u] || 0) + 1;
        entries.push({ nsuid, title, genre: value, source: 'jp' });
      }
      if (page % 50 === 0) console.log(`[jp] page ${page}/${totalPages}`);
      await sleep(200);
    }
  });
  await Promise.all(workers);
  return { entries, unmapped };
}

// ---------------------------------------------------------------------------
// DB 讀取（唯讀，anon key）
// ---------------------------------------------------------------------------
async function fetchAllRows(base, path, select, orderBy) {
  const rows = [];
  let from = 0;
  const pageSize = 1000;
  for (;;) {
    const url = `${base}/rest/v1/${path}?select=${select}${orderBy ? `&order=${orderBy}` : ''}&limit=${pageSize}&offset=${from}`;
    const res = await fetch(url, {
      headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${process.env.SUPABASE_ANON_KEY}` },
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`PostgREST ${path} HTTP ${res.status}`);
    const data = await res.json();
    rows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return rows;
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------
async function main() {
  const args = process.argv.slice(2);
  const argValue = (name) => {
    const i = args.indexOf(name);
    return i >= 0 && i + 1 < args.length && !args[i + 1].startsWith('--')
      ? args[i + 1]
      : undefined;
  };
  const refresh = args.includes('--refresh');
  const outDirArg = argValue('--outDir');
  const dataDirArg = argValue('--dataDir');
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
  const outDir = outDirArg || join(homedir(), 'workspace', `genre-backfill-${stamp.slice(0, 8)}-${stamp.slice(8)}`);
  const dataDir = dataDirArg || join(homedir(), 'workspace', 'genre-backfill-data');
  await mkdir(outDir, { recursive: true });
  await mkdir(dataDir, { recursive: true });

  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY;
  if (!base || !key) throw new Error('缺少 NEXT_PUBLIC_SUPABASE_URL / SUPABASE_ANON_KEY');

  // -- 1. 抓取三個來源（有快取就沿用）--
  const allUnmapped = {};
  const bumpUnmapped = (m) => { for (const [k, v] of Object.entries(m)) allUnmapped[k] = (allUnmapped[k] || 0) + v; };
  let na, eu, jp;
  const loadCached = async (name) => {
    try { return JSON.parse(await readFile(join(dataDir, `${name}.json`), 'utf8')); }
    catch { return null; }
  };
  if (!refresh && (na = await loadCached('na'))) console.log('[na] 沿用快取', na.entries.length, '筆');
  else { const r = await fetchNaEntries(); na = r; bumpUnmapped(r.unmapped); await writeFile(join(dataDir, 'na.json'), JSON.stringify(na.entries)); }
  if (!refresh && (eu = await loadCached('eu'))) console.log('[eu] 沿用快取', eu.entries.length, '筆');
  else { const r = await fetchEuEntries(); eu = r; bumpUnmapped(r.unmapped); await writeFile(join(dataDir, 'eu.json'), JSON.stringify(eu.entries)); }
  if (!refresh && (jp = await loadCached('jp'))) console.log('[jp] 沿用快取', jp.entries.length, '筆');
  else { const r = await fetchJpEntries(); jp = r; bumpUnmapped(r.unmapped); await writeFile(join(dataDir, 'jp.json'), JSON.stringify(jp.entries)); }
  const naEntries = Array.isArray(na) ? na : na.entries;
  const euEntries = Array.isArray(eu) ? eu : eu.entries;
  const jpEntries = Array.isArray(jp) ? jp : jp.entries;
  console.log(`來源筆數：NA ${naEntries.length}、EU ${euEntries.length}、JP ${jpEntries.length}`);

  // -- 2. 讀 DB：遊戲＋對照編號 --
  const games = await fetchAllRows(base, 'games', 'id,slug,title_id,title_zh,title_en,title_ja,genre,is_unnamed', 'slug');
  const regionIds = await fetchAllRows(base, 'game_region_ids', 'game_id,country,title_id', 'game_id');
  console.log(`DB：games ${games.length} 筆、game_region_ids ${regionIds.length} 筆`);
  const namedGames = games.filter((g) => !g.is_unnamed);

  const byTitleId = new Map();
  const byNormTitle = new Map();
  const gameById = new Map();
  const isPlaceholder = (g) => g.title_id == null && /^(tw|hk)-[0-9]/.test(g.slug);
  for (const g of games) {
    gameById.set(g.id, g);
    if (g.title_id) byTitleId.set(String(g.title_id), g);
    for (const t of [g.title_zh, g.title_en, g.title_ja]) {
      const n = normalizeTitle(t);
      if (!n) continue;
      const list = byNormTitle.get(n) ?? [];
      if (!list.includes(g)) list.push(g);
      byNormTitle.set(n, list);
    }
  }
  const regionIndex = new Map();
  for (const r of regionIds) regionIndex.set(`${String(r.country).toUpperCase()}|${String(r.title_id)}`, r.game_id);

  // -- 3. 比對：NSUID → 標題唯一命中；聯集類型 --
  const genreByGame = new Map(); // gameId -> Set<category>
  const matchedGamesBySource = { na: new Set(), eu: new Set(), jp: new Set() };
  const matchedByMethod = { nsuid: 0, title: 0 };
  let collisions = 0;
  let noGenreEntries = 0;
  const resolve = (entry, regionCountry) => {
    const byRegion = regionIndex.get(`${regionCountry}|${entry.nsuid}`);
    if (byRegion) {
      const g = gameById.get(byRegion);
      if (g) { matchedByMethod.nsuid++; return g; }
    }
    if (regionCountry === 'JP') {
      const g = byTitleId.get(entry.nsuid);
      if (g) { matchedByMethod.nsuid++; return g; }
    }
    const list = (byNormTitle.get(normalizeTitle(entry.title)) ?? []).filter((g) => !isPlaceholder(g));
    if (list.length === 1) { matchedByMethod.title++; return list[0]; }
    if (list.length > 1) collisions++;
    return null;
  };
  for (const [entries, country, src] of [[naEntries, 'US', 'na'], [euEntries, 'GB', 'eu'], [jpEntries, 'JP', 'jp']]) {
    for (const e of entries) {
      if (!e.genre) { noGenreEntries++; continue; }
      const g = resolve(e, country);
      if (!g) continue;
      matchedGamesBySource[src].add(g.id);
      const set = genreByGame.get(g.id) ?? new Set();
      for (const c of e.genre.split(',')) set.add(c);
      genreByGame.set(g.id, set);
    }
  }
  const matchedBySource = {
    na: matchedGamesBySource.na.size,
    eu: matchedGamesBySource.eu.size,
    jp: matchedGamesBySource.jp.size,
  };
  console.log(`比對：NSUID ${matchedByMethod.nsuid}、標題 ${matchedByMethod.title}、撞名跳過 ${collisions}、無類型條目 ${noGenreEntries}`);
  console.log(`各來源命中遊戲數（去重）：NA ${matchedBySource.na}、EU ${matchedBySource.eu}、JP ${matchedBySource.jp}`);

  // -- 3b. NA 逐款標題查詢（第二階段）：人氣帶只覆蓋前約 17,500 名，
  // 長尾遊戲沒有 popularityRank，翻頁也拿不到（此 key 分頁上限 1000
  // 筆、browse 不給用）。照站上 fetchNaTitleBatch 的做法：query=<標題>、
  // hitsPerPage=10，只收正規化標題完全相等的第一筆命中。只查「有拉丁
  // 字母標題、目前完全沒有 genre、三個來源都沒對到」的具名遊戲；純
  // 日文標題跳過（US 店沒有，日文標題已由 JP 來源覆蓋）。同名不同版
  // 本（如 Switch 2 Edition）正規化後標題不同，不會誤收。
  const titleTargets = [];
  for (const g of namedGames) {
    if (g.genre || genreByGame.has(g.id)) continue;
    const title = [g.title_en, g.title_zh].find((t) => typeof t === 'string' && /[a-zA-Z]/.test(t));
    if (title) titleTargets.push({ gameId: g.id, title });
  }
  console.log(`[na-title] 待查 ${titleTargets.length} 款`);
  let titleLookups = 0;
  {
    let next = 0;
    const workers = Array.from({ length: 4 }, async () => {
      for (;;) {
        const t = titleTargets[next++];
        if (!t) return;
        try {
          const { hits } = await algoliaQuery(`query=${encodeURIComponent(t.title)}&hitsPerPage=10`);
          const want = normalizeTitle(t.title);
          const hit = (hits ?? []).find(
            (h) =>
              typeof h?.nsuid === 'string' && h.nsuid &&
              normalizeTitle(typeof h?.title === 'string' ? h.title : '') === want
          );
          if (hit) {
            const codes = Array.isArray(hit.gameGenres)
              ? hit.gameGenres.map((g) => (typeof g?.code === 'string' ? g.code : '')).filter(Boolean)
              : [];
            const { value, unmapped: um } = normalizeGenreValue(codes.join(','));
            for (const u of um) allUnmapped[u] = (allUnmapped[u] || 0) + 1;
            if (value) {
              titleLookups++;
              const set = genreByGame.get(t.gameId) ?? new Set();
              for (const c of value.split(',')) set.add(c);
              genreByGame.set(t.gameId, set);
            }
          }
        } catch (e) {
          console.warn(`[na-title] ${t.title} 查詢失敗：${e.message}`);
        }
      }
    });
    await Promise.all(workers);
  }
  console.log(`[na-title] 命中 ${titleLookups} 款`);

  // -- 4. 差異：只寫跟現有 genre 不同的列 --
  const fills = []; // {id, slug, genre, prev}
  const perCategory = {};
  for (const [gameId, set] of genreByGame) {
    const g = gameById.get(gameId);
    if (g?.is_unnamed) continue; // 覆蓋率／分類款數只算具名遊戲
    const cats = GENRE_ORDER.filter((c) => set.has(c));
    const value = cats.join(',');
    for (const c of cats) perCategory[c] = (perCategory[c] || 0) + 1;
    if (g.genre !== value) fills.push({ id: gameId, slug: g.slug, genre: value, prev: g.genre });
  }
  // 不在本次命中裡、但已有原始 genre 的具名遊戲：就地歸一化（v8 之前
  // 的 231 款舊值就是這批；歸一化後是 null 的不動，留人工看）。
  for (const g of namedGames) {
    if (!g.genre || genreByGame.has(g.id)) continue;
    const { value, unmapped } = normalizeGenreValue(g.genre);
    for (const u of unmapped) allUnmapped[u] = (allUnmapped[u] || 0) + 1;
    if (value && value !== g.genre) {
      fills.push({ id: g.id, slug: g.slug, genre: value, prev: g.genre });
      for (const c of value.split(',')) perCategory[c] = (perCategory[c] || 0) + 1;
    }
  }
  // 覆蓋率：本次命中的具名遊戲＋原本就有歸一化類型的具名遊戲（不在本次命中裡）。
  let namedCovered = 0;
  for (const gameId of genreByGame.keys()) {
    if (!gameById.get(gameId)?.is_unnamed) namedCovered++;
  }
  const alreadyOk = namedGames.filter(
    (g) => g.genre && !genreByGame.has(g.id) && normalizeGenreValue(g.genre).value
  ).length;
  const withGenreAfter = namedCovered + alreadyOk;

  // -- 5. 輸出 SQL（每檔 1000 筆）＋報告 --
  const BATCH = 1000;
  const sqlFiles = [];
  for (let i = 0; i < fills.length; i += BATCH) {
    const part = fills.slice(i, i + BATCH);
    const n = String(Math.floor(i / BATCH) + 1).padStart(2, '0');
    const filename = `genre-backfill-${stamp}-part${n}.sql`;
    const lines = [
      `-- 遊戲類型回填（2026-12-06，官網分類：NA Algolia／EU Solr／JP search.json）`,
      `-- 本檔 ${part.length} 筆；全部檔案順序不拘、可重跑（設定同樣的值，冪等）。`,
      `-- 執行前請先跑 supabase/migrations/20261206_games_page_deals_order_v8_genre.sql（RPC v8＋類型篩選）。`,
      '',
    ];
    for (const f of part) {
      lines.push(`UPDATE games SET genre = '${sqlEscape(f.genre)}' WHERE id = '${f.id}'; -- ${f.slug}（原：${f.prev ?? 'NULL'}）`);
    }
    await writeFile(join(outDir, filename), lines.join('\n') + '\n', 'utf8');
    sqlFiles.push(filename);
  }
  const report = {
    generatedAt: new Date().toISOString(),
    sources: { na: naEntries.length, eu: euEntries.length, jp: jpEntries.length },
    matchedBySource,
    matchedByMethod,
    naTitleLookups: titleLookups,
    collisions,
    noGenreEntries,
    namedGamesTotal: namedGames.length,
    namedGamesWithGenreAfter: withGenreAfter,
    coveragePct: +(100 * withGenreAfter / Math.max(1, namedGames.length)).toFixed(1),
    fillsTotal: fills.length,
    fillsNullToValue: fills.filter((f) => f.prev == null).length,
    fillsRenormalized: fills.filter((f) => f.prev != null).length,
    perCategory,
    unmappedTokens: allUnmapped,
    sqlFiles,
    outDir,
  };
  await writeFile(join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
