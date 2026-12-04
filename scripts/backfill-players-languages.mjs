/**
 * Switch 遊戲比價 — 人數／語言回填腳本（JP 搜尋 API ＋ EU Solr）
 * ============================================================================
 * 把站上遊戲的人數（單機／鄰近主機／線上三段）與中文支援（繁／簡）從
 * 任天堂官方來源批次查回來，產出 UPDATE SQL 檔案（給 shawn 在 Supabase
 * SQL Editor 跑）。本腳本不寫資料庫，只讀＋產 SQL。
 *
 * 用法（在專案根目錄 ~/workspace/switch-price-site/ 執行）：
 *
 *   NEXT_PUBLIC_SUPABASE_URL=https://<你的專案>.supabase.co \
 *   NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon key> \
 *   node scripts/backfill-players-languages.mjs
 *
 *   只看不寫 SQL：node scripts/backfill-players-languages.mjs --dry-run
 *   用上次抓到的快取（不重抓來源）：--use-cache
 *   只跑前 N 頁測試：--jp-pages=5 --eu-pages=2
 *
 * 前置作業：先在 SQL Editor 執行 players-language-migration-draft-20261204.sql
 *   （加欄位）＋重建 games_with_price_stats view（見該檔註解）。
 *   欄位還沒建時本腳本會直接報錯退出，不會產壞 SQL。
 *
 * 欄位對照（已實測，瑪利歐賽車世界＋星露谷）：
 *   單機 players_local_* ＝ JP `player` ＝ EU `players_from/to_system_i`
 *   鄰近主機 players_system_* ＝ JP `lplayer` ＝ EU `players_from/to_local_i`
 *   線上 players_online_* ＝ JP `nplayer` ＝ EU `players_from/to_online_i`
 *   注意 EU 的 local／system 命名跟直覺相反：system 才是單機（1 台主機，
 *   MKW 1~4＝TV 分割畫面）、local 是鄰近主機通訊（多台主機，MKW 2~8），
 *   以數字為準、不要以名字猜；JP 的 player／lplayer／nplayer 則與中文
 *   名稱一一對應（player＝單機、lplayer＝鄰近主機、nplayer＝線上）。
 *
 * 中文判定：
 *   JP lang 陣列含 zh_TW → 繁 true、含 zh_CN → 簡 true；陣列存在但不含
 *   就是 false（JP 清單完整）。JP lang 為 null（DLC 列）→ 兩個都留 null。
 *   EU language_availability 只有 "chinese"，分不開簡／繁——有 "chinese"
 *   時兩個都留 null（不猜），只寫 languages 陣列；沒 "chinese" 時兩個都
 *   是 false（EU 清單完整，沒列就是不支援）。
 *
 * 對上規則（寧漏勿錯）：
 *   JP：nsuid 對 games.title_id 直接對（15,422 款有 title_id）。
 *   EU：先用 nsuid 對 game_region_ids 的 GB 列（站上約 613 款有 EU 編號），
 *     再用標題比對——正規化標題完全相等、且全站唯一命中才收，0 筆或
 *     ≥2 筆都跳過（跟系列產生器同一類風險）。
 *   JP 優先：同一款 JP、EU 都有資料時用 JP（語言分得開簡／繁）。
 *   只補 players_lang_source 為 NULL 的遊戲（可重複執行，重跑只會補
 *   還沒填的；已填過的不會被 SQL 蓋掉）。
 *
 * SQL 產出：
 *   每列只 SET 有資料的欄位（沒資料的欄位不寫，避免用 NULL 蓋掉已有值），
 *   一定帶 players_lang_source；檔案切 ~190KB 一個（SQL Editor 大小限制），
 *   放 ~/workspace/players-languages-backfill-20261204-partNN.sql。
 *
 * 需求：Node.js 18+（使用內建 fetch，不需安裝任何套件）。
 */

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !ANON_KEY) {
  console.error(
    "缺少環境變數：請設定 NEXT_PUBLIC_SUPABASE_URL 與 NEXT_PUBLIC_SUPABASE_ANON_KEY 再執行。\n" +
      "用法見本檔案開頭註解。"
  );
  process.exit(1);
}

const DRY_RUN = process.argv.includes("--dry-run");
const USE_CACHE = process.argv.includes("--use-cache");
const argVal = (name) => {
  const a = process.argv.find((x) => x.startsWith(`${name}=`));
  return a ? Number(a.slice(name.length + 1)) : null;
};
const JP_PAGES = argVal("--jp-pages") ?? Infinity;
const EU_PAGES = argVal("--eu-pages") ?? Infinity;

const JP_PAGE_SIZE = 100;
const EU_PAGE_SIZE = 1000;
const GAME_PAGE_SIZE = 1000;
const SQL_FILE_BYTES = 190_000; // SQL Editor 大小限制，留安全邊際
const UA = "shawn-game-studio/1.0 (players-languages backfill)";
const CACHE_PATH = new URL(
  "../data/players-languages-backfill-20261204.json",
  import.meta.url
);
const SQL_PREFIX = "/home/hatch/workspace/players-languages-backfill-20261204-part";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function restHeaders() {
  return { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` };
}
function restUrl(path) {
  return `${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${path}`;
}
async function fetchJson(url, init) {
  const res = await fetch(url, init);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}：${text.slice(0, 300)}`);
  }
  return res.json();
}
async function fetchTextRetry(url, attempts = 3) {
  let lastError = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      lastError = err;
      await sleep(1000 * 2 ** i);
    }
  }
  throw lastError ?? new Error("fetch 失敗");
}

/** 標題正規化（沿用 lib/catalog-sources.ts normalizeTitle 同一套規則）：
 *  去 ™®©℠ → NFKD → 小寫 → 只留字母數字。 */
function normalizeTitle(s) {
  if (!s) return "";
  return String(s)
    .replace(/[™®©℠]/g, "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/** JP 人數範圍："1~4"／"1" → [min, max]；null／解析失敗 → [null, null]。 */
function parseJpRange(v) {
  const raw = Array.isArray(v) ? v[0] : v;
  if (typeof raw !== "string") return [null, null];
  const m = raw.trim().match(/^(\d+)(?:\s*~\s*(\d+))?$/);
  if (!m) return [null, null];
  const min = Number(m[1]);
  return [min, m[2] != null ? Number(m[2]) : min];
}

/** EU 人數範圍：from／to 兩個整數 → [min, max]；任一缺失 → [null, null]。 */
function parseEuRange(from, to) {
  if (typeof from !== "number" || typeof to !== "number") return [null, null];
  return [from, to];
}

function isMultiplayer(p) {
  if (!p) return null;
  const maxes = [p.localMax, p.systemMax, p.onlineMax].filter((x) => x != null);
  if (maxes.length === 0) return null;
  return maxes.some((x) => x > 1);
}

/** JP 搜尋 API 全量：search.json，limit=100，空查詢一次取 Switch 1＋2。 */
async function fetchJpAll() {
  const entries = [];
  let page = 1;
  let total = null;
  while (page <= JP_PAGES) {
    const text = await fetchTextRetry(
      `https://search.nintendo.jp/nintendo_soft/search.json?q=&limit=${JP_PAGE_SIZE}&page=${page}`
    );
    const data = JSON.parse(text);
    const items = data?.result?.items ?? [];
    if (total == null) total = data?.result?.total ?? 0;
    for (const it of items) {
      const nsuid = typeof it?.nsuid === "string" ? it.nsuid : "";
      const title = typeof it?.title === "string" ? it.title.trim() : "";
      if (!nsuid || !nsuid.startsWith("7001") || !title) continue;
      if (typeof it?.id === "string" && it.id.includes("_")) continue;
      const [localMin, localMax] = parseJpRange(it?.player);
      const [systemMin, systemMax] = parseJpRange(it?.lplayer);
      const [onlineMin, onlineMax] = parseJpRange(it?.nplayer);
      const langs = Array.isArray(it?.lang)
        ? it.lang.filter((x) => typeof x === "string" && x)
        : null;
      entries.push({
        nsuid,
        title,
        players: { localMin, localMax, systemMin, systemMax, onlineMin, onlineMax },
        languages: langs && langs.length > 0 ? langs : null,
        source: "jp-search",
      });
    }
    console.log(`JP 第 ${page} 頁：累計 ${entries.length} 筆（total ${total}）`);
    if (items.length < JP_PAGE_SIZE) break;
    page++;
    await sleep(300);
  }
  return entries;
}

/** EU Solr 全量：/en/ select，rows=1000。 */
async function fetchEuAll() {
  const entries = [];
  let start = 0;
  let page = 0;
  let total = null;
  while (page < EU_PAGES) {
    const url =
      `https://search.nintendo-europe.com/en/select?q=*&fq=type%3AGAME` +
      `&fq=nsuid_txt%3A*&rows=${EU_PAGE_SIZE}&start=${start}` +
      `&wt=json&fl=title,nsuid_txt,players_from_local_i,players_to_local_i,players_from_system_i,players_to_system_i,players_from_online_i,players_to_online_i,language_availability`;
    const text = await fetchTextRetry(url);
    const data = JSON.parse(text);
    const docs = data?.response?.docs ?? [];
    if (total == null) total = data?.response?.numFound ?? 0;
    for (const d of docs) {
      const title = typeof d?.title === "string" ? d.title.trim() : "";
      const nsuids = Array.isArray(d?.nsuid_txt)
        ? d.nsuid_txt.filter((n) => typeof n === "string" && n.startsWith("7001"))
        : [];
      if (!title || nsuids.length === 0) continue;
      const nsuid = nsuids[0];
      // EU local／system 命名跟直覺相反：system 才是單機、local 是鄰近主機
      // （MKW 實測：system 1~4＝TV 分割畫面、local 2~8＝鄰近主機通訊）。
      const [localMin, localMax] = parseEuRange(
        d?.players_from_system_i,
        d?.players_to_system_i
      );
      const [systemMin, systemMax] = parseEuRange(
        d?.players_from_local_i,
        d?.players_to_local_i
      );
      const [onlineMin, onlineMax] = parseEuRange(
        d?.players_from_online_i,
        d?.players_to_online_i
      );
      const langRaw =
        Array.isArray(d?.language_availability) && d.language_availability[0]
          ? String(d.language_availability[0])
          : "";
      const languages = langRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      entries.push({
        nsuid,
        title,
        players: { localMin, localMax, systemMin, systemMax, onlineMin, onlineMax },
        languages: languages.length > 0 ? languages : null,
        source: "eu-solr",
      });
    }
    console.log(`EU 第 ${page + 1} 頁：累計 ${entries.length} 筆（numFound ${total}）`);
    start += docs.length;
    if (docs.length < EU_PAGE_SIZE) break;
    page++;
    await sleep(300);
  }
  return entries;
}

/** 分頁讀全部遊戲（id、slug、title_id、title_zh、title_en、players_lang_source）。 */
async function fetchAllGames() {
  const out = [];
  for (let from = 0; ; from += GAME_PAGE_SIZE) {
    const url =
      `${restUrl("games")}?select=${encodeURIComponent("id,slug,title_id,title_zh,title_en,players_lang_source")}` +
      `&order=id&limit=${GAME_PAGE_SIZE}&offset=${from}`;
    const rows = await fetchJson(url, { headers: restHeaders() });
    out.push(...rows);
    if (rows.length < GAME_PAGE_SIZE) break;
  }
  return out;
}

/** 讀 GB 對照編號（game_id、title_id）。 */
async function fetchGbRegionIds() {
  const out = [];
  for (let from = 0; ; from += GAME_PAGE_SIZE) {
    const url =
      `${restUrl("game_region_ids")}?select=${encodeURIComponent("game_id,title_id")}` +
      `&country=eq.GB&order=game_id&limit=${GAME_PAGE_SIZE}&offset=${from}`;
    const rows = await fetchJson(url, { headers: restHeaders() });
    out.push(...rows);
    if (rows.length < GAME_PAGE_SIZE) break;
  }
  return out;
}

/** 條目 → DB 欄位（只有有資料的欄位才列出；完全沒資料回 null）。 */
function columnsFromEntry(e) {
  const p = e.players;
  const langs = e.languages;
  const hasPlayers =
    p &&
    [p.localMin, p.localMax, p.systemMin, p.systemMax, p.onlineMin, p.onlineMax].some(
      (x) => x != null
    );
  const hasLangs = langs && langs.length > 0;
  if (!hasPlayers && !hasLangs) return null;
  const cols = {};
  if (p.localMin != null) cols.players_local_min = p.localMin;
  if (p.localMax != null) cols.players_local_max = p.localMax;
  if (p.systemMin != null) cols.players_system_min = p.systemMin;
  if (p.systemMax != null) cols.players_system_max = p.systemMax;
  if (p.onlineMin != null) cols.players_online_min = p.onlineMin;
  if (p.onlineMax != null) cols.players_online_max = p.onlineMax;
  if (e.source === "jp-search") {
    if (langs) {
      cols.has_chinese_trad = langs.includes("zh_TW");
      cols.has_chinese_simp = langs.includes("zh_CN");
    }
  } else if (e.source === "eu-solr") {
    if (langs && !langs.includes("chinese")) {
      // EU 清單完整：沒 "chinese" 就是不支援中文；有也分不開簡／繁，不猜。
      cols.has_chinese_trad = false;
      cols.has_chinese_simp = false;
    }
  }
  if (langs) cols.languages = langs;
  const mp = isMultiplayer(p);
  if (mp != null) cols.is_multiplayer = mp;
  cols.players_lang_source = e.source;
  return cols;
}

function sqlEscapeStr(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}
function sqlLiteral(v) {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return String(v);
  if (Array.isArray(v)) {
    // text[]：ARRAY['ja','en',...]，元素內的單引號加倍。
    return `ARRAY[${v.map((x) => sqlEscapeStr(x)).join(",")}]`;
  }
  return sqlEscapeStr(v);
}

async function main() {
  console.log("=== 人數／語言回填 ===");
  console.log(`dry-run=${DRY_RUN} use-cache=${USE_CACHE} jp-pages=${JP_PAGES === Infinity ? "全部" : JP_PAGES} eu-pages=${EU_PAGES === Infinity ? "全部" : EU_PAGES}`);

  // 1. 來源全量（或快取）
  let jpEntries;
  let euEntries;
  if (USE_CACHE) {
    const { readFile } = await import("node:fs/promises");
    const cached = JSON.parse(await readFile(CACHE_PATH, "utf-8"));
    jpEntries = cached.jpEntries;
    euEntries = cached.euEntries;
    console.log(`快取：JP ${jpEntries.length} 筆、EU ${euEntries.length} 筆`);
  } else {
    console.log("抓 JP 搜尋 API 全量…");
    jpEntries = await fetchJpAll();
    console.log("抓 EU Solr 全量…");
    euEntries = await fetchEuAll();
    const { writeFile, mkdir } = await import("node:fs/promises");
    await mkdir(new URL("../data/", CACHE_PATH), { recursive: true });
    await writeFile(CACHE_PATH, JSON.stringify({ jpEntries, euEntries }), "utf-8");
    console.log(`快取已存：${CACHE_PATH.pathname}`);
  }

  // 2. 讀站上遊戲＋GB 對照編號
  console.log("讀站上遊戲…");
  const games = await fetchAllGames();
  console.log(`遊戲 ${games.length} 款（已有 players_lang_source：${games.filter((g) => g.players_lang_source != null).length} 款）`);
  console.log("讀 GB 對照編號…");
  const gbIds = await fetchGbRegionIds();
  console.log(`GB 對照編號 ${gbIds.length} 筆`);

  const byTitleId = new Map();
  const byNormTitle = new Map();
  const byId = new Map();
  for (const g of games) {
    byId.set(g.id, g);
    if (g.title_id) byTitleId.set(String(g.title_id), g);
    for (const t of [g.title_zh, g.title_en]) {
      const n = normalizeTitle(t);
      if (!n) continue;
      const list = byNormTitle.get(n) ?? [];
      if (!list.includes(g)) list.push(g);
      byNormTitle.set(n, list);
    }
  }
  const gbByNsuid = new Map();
  for (const r of gbIds) {
    if (!gbByNsuid.has(String(r.title_id))) gbByNsuid.set(String(r.title_id), r.game_id);
  }

  // 3. 對上（JP 優先、EU 補漏；只補 players_lang_source 為 NULL 的遊戲）
  const rows = new Map(); // gameId → { game, cols }
  const stats = {
    jpTotal: jpEntries.length,
    jpMatched: 0,
    jpNoData: 0,
    jpAlreadyFilled: 0,
    jpNoGame: 0,
    euTotal: euEntries.length,
    euMatchedByGb: 0,
    euMatchedByTitle: 0,
    euNoData: 0,
    euAlreadyFilled: 0,
    euNoGame: 0,
    euSkippedJpCovered: 0,
  };
  const applyEntry = (game, e) => {
    if (game.players_lang_source != null) return "filled";
    const cols = columnsFromEntry(e);
    if (!cols) return "nodata";
    rows.set(game.id, { game, cols });
    return "ok";
  };
  for (const e of jpEntries) {
    const g = byTitleId.get(e.nsuid);
    if (!g) {
      stats.jpNoGame++;
      continue;
    }
    const r = applyEntry(g, e);
    if (r === "ok") stats.jpMatched++;
    else if (r === "filled") stats.jpAlreadyFilled++;
    else stats.jpNoData++;
  }
  for (const e of euEntries) {
    let g = null;
    let via = null;
    const gbGameId = gbByNsuid.get(e.nsuid);
    if (gbGameId && byId.has(gbGameId)) {
      g = byId.get(gbGameId);
      via = "gb";
    } else {
      const hits = byNormTitle.get(normalizeTitle(e.title)) ?? [];
      if (hits.length === 1) {
        g = hits[0];
        via = "title";
      }
    }
    if (!g) {
      stats.euNoGame++;
      continue;
    }
    if (rows.has(g.id)) {
      stats.euSkippedJpCovered++;
      continue;
    }
    const r = applyEntry(g, e);
    if (r === "ok") {
      if (via === "gb") stats.euMatchedByGb++;
      else stats.euMatchedByTitle++;
    } else if (r === "filled") stats.euAlreadyFilled++;
    else stats.euNoData++;
  }

  console.log("=== 對上統計 ===");
  console.log(`JP：共 ${stats.jpTotal} 筆 → 對上 ${stats.jpMatched} 款、無資料 ${stats.jpNoData}、已填過 ${stats.jpAlreadyFilled}、站上無此遊戲 ${stats.jpNoGame}`);
  console.log(`EU：共 ${stats.euTotal} 筆 → GB 編號對上 ${stats.euMatchedByGb} 款、標題對上 ${stats.euMatchedByTitle} 款、JP 已覆蓋跳過 ${stats.euSkippedJpCovered}、無資料 ${stats.euNoData}、已填過 ${stats.euAlreadyFilled}、站上無此遊戲／標題不唯一 ${stats.euNoGame}`);
  console.log(`本次產出 UPDATE 列數：${rows.size} 款`);

  // 4. 產 SQL 檔案（~190KB 一個）
  if (DRY_RUN) {
    console.log("dry-run：不寫 SQL 檔案。");
    const sample = [...rows.values()].slice(0, 3);
    for (const { game, cols } of sample) {
      console.log(`  範例 ${game.slug}：`, JSON.stringify(cols));
    }
    return;
  }
  const { writeFile } = await import("node:fs/promises");
  let part = 1;
  let bytes = 0;
  let lines = [];
  const header = (n) =>
    `-- 人數／語言回填 part ${String(n).padStart(2, "0")}（2026-12-04）\n` +
    `-- 來源：JP 搜尋 API（jp-search，優先）＋ EU Solr（eu-solr，補漏）；\n` +
    `-- 只補 players_lang_source 為 NULL 的遊戲；每列只 SET 有資料的欄位。\n` +
    `-- 套用方式：Supabase Dashboard → SQL Editor 貼上整個檔案執行。\n\n`;
  const flush = async () => {
    if (lines.length === 0) return;
    const content = header(part) + lines.join("\n") + "\n";
    const path = `${SQL_PREFIX}${String(part).padStart(2, "0")}.sql`;
    await writeFile(path, content, "utf-8");
    console.log(`寫入 ${path}（${lines.length} 列，${content.length} bytes）`);
    part++;
    lines = [];
    bytes = 0;
  };
  for (const { game, cols } of rows.values()) {
    const sets = Object.entries(cols)
      .map(([k, v]) => `  ${k} = ${sqlLiteral(v)}`)
      .join(",\n");
    const stmt = `UPDATE public.games SET\n${sets}\nWHERE id = ${sqlEscapeStr(game.id)};`;
    const stmtBytes = Buffer.byteLength(stmt, "utf-8") + 1;
    if (bytes + stmtBytes > SQL_FILE_BYTES && lines.length > 0) await flush();
    lines.push(stmt);
    bytes += stmtBytes;
  }
  await flush();
  console.log(`完成：共 ${part - 1} 個 SQL 檔案，${rows.size} 列。`);
}

main().catch((err) => {
  console.error("失敗：", err);
  process.exit(1);
});
