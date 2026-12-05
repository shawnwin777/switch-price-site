/**
* Steam／Xbox 遊戲人數／中文回填腳本（Steam appdetails ＋ Xbox Display Catalog）
* ============================================================================
* 把站上「還沒填過」（players_lang_source 為 NULL）的遊戲，用 Steam／Xbox
* 來源補中文支援與多人資訊，產出 UPDATE SQL 檔案（給 shawn 在 Supabase
* SQL Editor 跑）。本腳本不寫資料庫，只讀＋產 SQL。
*
*
* games 表裡沒有 Steam／Xbox 平台的列：platform 只有 Switch／Switch 2／
* null（null 全是 Switch NSUID 佔位列）。Steam／Xbox／PS 平常是即時查
* （/api/search 走各平台 API），不是庫裡的列。所以這一支補的是「站上
* 已有、同時也在 Steam／Xbox 上架」的多平台遊戲列（例如 Balatro、
* Hades 這類），用跨平台來源補它缺的人數／中文欄位。Steam 獨佔、
* Xbox 獨佔遊戲在庫裡沒有列，本支補不到——那要先有匯入 Steam／Xbox
* 遊戲的建表決定，不在本支範圍。
*
* 來源與欄位（都照 2026-12-04 players-languages backfill 的嚴格規則）：
* Steam appdetails（filters=basic,categories，l=english）：
* - supported_languages 是完整清單（"Simplified Chinese"／
* "Traditional Chinese" 可分簡繁；清單完整，沒列就是不支援，
* 可寫 false；整欄缺失才留 null）。
* - 沒有人數數字！只有 categories（Single-player／Multi-player／
* Co-op／Online Co-op／MMO…）。所以 players_local／system／
* online 一律不寫；is_multiplayer 依 categories 推：
* 含多人 category → true；只有 Single-player → false；
* categories 缺失或無法判斷 → null。絕不編數字。
* - languages 存 appdetails 原值（英文名陣列，如 ["English",
* "Simplified Chinese",...]；跟 JP 存原值、EU 存原值同一慣例）。
* Xbox Display Catalog（Reco 台灣特價清單＋products，實測 totalCount 500）：
* - 沒有 SupportedLanguages 欄位（整個 product JSON 沒有）。
* 用語言退路偵測：一次要 languages=zh-Hant,zh-Hans,en-US，
* 看回來的 LocalizedProperties[0].Language——zh-tw／zh-hant
* ＝有繁中、zh-cn／zh-hans＝有簡中、neutral／en-US＝沒偵測到。
* 注意這是「商店頁面有該語言本地化」，不是遊戲內支援清單，
* 所以只敢寫 true（偵測到才寫）；沒偵測到時 trad／simp 留
* null（不寫 false、不猜），languages 也不寫（我們只知道一種
* 語言，寫了會誤導成完整清單）。
* - 沒有人數數字。Properties.Attributes 有 LocalMultiplayer／
* XblOnlineMultiPlayer／XblCrossPlatformMultiPlayer／
* SharedSplitScreen 等，但實測不完整（Fallout 76 完全沒人數
* 屬性，卻是多人遊戲），所以只敢寫 true（屬性在才寫），
* 其餘留 null，絕不寫 false。
*
* 對上規則（寧漏勿錯，跟 JP／EU 同一套）：
* Steam：Morrenus applist 鏡像（ISteamApps/GetAppList 已在 2026-04
* 退役，v1／v2／v0001／v0002 全回 404；Steam 官方文件改指
* IStoreService/GetAppList，需 API key）→ title→appid 對照，
* 正規化標題完全相等、Steam 側唯一 appid、站上側唯一列才收；
* 兩個標題變體對到不同 appid → 衝突，跳過。
* Xbox：Display Catalog 標題正規化完全相等、站上側唯一列才收；
* 同一標題兩個產品 → 跳過。
* 只補 players_lang_source 為 NULL 的遊戲；Steam 優先，Xbox 補
* Steam 沒覆蓋到的。
*
* 驗證模式（--validate-sample=N）：先拿 JP／EU 已填過的遊戲當 ground
* truth，對上 Steam 後比對 trad／simp／is_multiplayer 一致率；
* 一致率不夠高就不該把跨平台資料寫進 Switch 列。驗證模式不產 SQL。
*
* 結論（2026-12-05 驗證，300 款已填遊戲抽樣）：
*   Steam：繁中一致率 89.4%（220/246）、簡中 85.0%（209/246）、
*     多人 93.9%（277/295）——不一致全是真實的跨平台差異（同一款
*     遊戲 Steam 版有中文、Switch 版沒有，反之亦然；多人同理），
*     不是比對錯誤。寫進 Switch 列會標錯約 1–1.5 成，違反寧漏勿錯，
*     所以 Steam 不寫 SQL。Xbox 更差：繁中精確率 57%（8/14），
*     商店頁面本地化 ≠ 遊戲內支援中文，也不寫 SQL。
*   根本原因：games 表沒有 Steam／Xbox 列（見上方前提）。正確做法是
*   另開 Steam／Xbox 遊戲的表（或等匯入 Steam／Xbox 遊戲列之後），
*   再用本支腳本對那些列跑回填；本支已保留完整管線（Morrenus 對照、
*   appdetails、Reco＋Display Catalog、嚴格比對、SQL 切檔）。
*
* 用法（在專案根目錄 ~/workspace/switch-price-site/ 執行）：
* NEXT_PUBLIC_SUPABASE_URL=https://<你的專案>.supabase.co \
* NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon key> \
* node scripts/backfill-players-languages-steam-xbox.mjs
*
* 只看不寫 SQL：--dry-run
* 用上次抓到的快取（不重抓來源）：--use-cache
* 只驗證（拿已填過的遊戲比對 Steam 資料）：--validate-sample=300
* 只跑 Steam／Xbox：--steam-only／--xbox-only
* 限制 appdetails 呼叫數：--steam-limit=50
* 限制 Reco 頁數：--xbox-pages=2
*
* 需求：Node.js 18+（使用內建 fetch，不需安裝任何套件）。
*/

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!SUPABASE_URL ||!ANON_KEY) {
console.error(
"缺少環境變數：請設定 NEXT_PUBLIC_SUPABASE_URL 與 NEXT_PUBLIC_SUPABASE_ANON_KEY 再執行。\n" +
"用法見本檔案開頭註解。"
);
process.exit(1);
}

const DRY_RUN = process.argv.includes("--dry-run");
const USE_CACHE = process.argv.includes("--use-cache");
const STEAM_ONLY = process.argv.includes("--steam-only");
const XBOX_ONLY = process.argv.includes("--xbox-only");
const argVal = (name) => {
const a = process.argv.find((x) => x.startsWith(`${name}=`));
return a? Number(a.slice(name.length + 1)): null;
};
const VALIDATE_SAMPLE = argVal("--validate-sample")?? 0;
const STEAM_LIMIT = argVal("--steam-limit")?? Infinity;
const XBOX_PAGES = argVal("--xbox-pages")?? 10;

const GAME_PAGE_SIZE = 1000;
const SQL_FILE_BYTES = 190_000; // SQL Editor 大小限制，留安全邊際
const UA = "shawn-game-studio/1.0 (players-languages steam-xbox backfill)";
const STEAM_DELAY_MS = 400; // appdetails 限流友善間隔
const CACHE_PATH = new URL(
"../data/players-languages-steam-xbox-20261205.json",
import.meta.url
);
const SQL_PREFIX =
"/home/hatch/workspace/players-languages-steam-xbox-20261205-part";
const SUMMARY_PATH =
"/home/hatch/workspace/players-languages-steam-xbox-20261205-summary.json";
// Morrenus applist 鏡像：ISteamApps/GetAppList 已退役（2026-04 起全 404），
// 這是公開的靜態 JSON（~41 萬筆，含下架遊戲，無限流）。
const MORRENUS_URL = "https://applist.morrenus.xyz/";
const RECO_BASE =
"https://apps.microsoft.com/api/Reco/GetComputedProductsList" +
"?gl=TW&hl=zh-Hant-TW&listName=Deal" +
"&filteredCategories=AllProducts&mediaType=games";
const CATALOG_URL = "https://displaycatalog.mp.microsoft.com/v7.0/products";
const MS_CV = "DGU1mcuYo0WMMp+F.1";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function restHeaders() {
return { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}`};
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
async function fetchTextRetry(url, attempts = 3, headers = {}) {
let lastError = null;
for (let i = 0; i < attempts; i++) {
try {
const res = await fetch(url, {
headers: { "User-Agent": UA,...headers},
signal: AbortSignal.timeout(30_000),
});
if (!res.ok) throw new Error(`HTTP ${res.status}`);
return await res.text();
} catch (err) {
lastError = err;
await sleep(1000 * 2 ** i);
}
}
throw lastError?? new Error("fetch 失敗");
}

/** 標題正規化（沿用 lib/catalog-sources.ts normalizeTitle 同一套規則）：
* 去 ™®©℠ → NFKD → 小寫 → 只留字母數字。 */
function normalizeTitle(s) {
if (!s) return "";
return String(s)
.replace(/[™®©℠]/g, "")
.normalize("NFKD")
.toLowerCase()
.replace(/[^\p{L}\p{N}]+/gu, "");
}

/** 確定性洗牌（驗證抽樣可重現）。 */
function seededShuffle(arr, seed) {
const out = [...arr];
let s = seed >>> 0;
const rnd = () => {
s = (s * 1664525 + 1013904223) >>> 0;
return s / 2 ** 32;
};
for (let i = out.length - 1; i > 0; i--) {
const j = Math.floor(rnd() * (i + 1));
[out[i], out[j]] = [out[j], out[i]];
}
return out;
}

/** Steam appdetails：filters=basic,categories（實測 2026-12-05：回
* supported_languages＋categories＋name，約 12KB／款，比全量小得多）。
* 429／5xx 退避重試；連續被限流就停下（回傳 null，讓上層收尾）。 */
async function fetchAppDetails(appid, state) {
const url =
`https://store.steampowered.com/api/appdetails?appids=${appid}` +
`&l=english&filters=basic,categories`;
for (let attempt = 0; attempt < 3; attempt++) {
try {
const res = await fetch(url, {
headers: { "User-Agent": UA},
signal: AbortSignal.timeout(30_000),
});
if (res.status === 429 || res.status === 403) {
state.rateLimited++;
console.log(` appdetails ${appid}：HTTP ${res.status}，等 60 秒再試…`);
await sleep(60_000);
continue;
}
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const data = await res.json();
const entry = data?.[String(appid)];
if (!entry || entry.success!== true ||!entry.data) return { ok: false, reason: "no-data"};
return { ok: true, data: entry.data};
} catch (err) {
if (attempt === 2) return { ok: false, reason: String(err).slice(0, 120)};
await sleep(2000 * (attempt + 1));
}
}
return { ok: false, reason: "rate-limited"};
}

/** supported_languages 是 HTML 字串（"English<strong>*</strong>, …"），
* 去標籤後以逗號拆開。 */
function parseSteamLanguages(raw) {
if (typeof raw!== "string") return null;
// 註腳在 <br> 之後（"<br><strong>*</strong>languages with full audio
// support"），先切掉；再去標籤、去 "*" 註記（"English*" → "English"）。
const beforeFootnote = raw.split(/<br/i)[0];
const langs = beforeFootnote
.replace(/<[^>]*>/g, "")
.split(",")
.map((s) => s.trim().replace(/\*+$/, ""))
.filter(Boolean);
return langs.length > 0? langs: null;
}

const STEAM_MULTIPLAYER_CATS = new Set([
"Multi-player",
"Co-op",
"Online Co-op",
"Online PvP",
"LAN PvP",
"LAN Co-op",
"MMO",
"Cross-Platform Multiplayer",
]);

/** Steam 條目 → DB 欄位（只有有資料的欄位才列出；完全沒資料回 null）。
* players_* 一律不寫（appdetails 沒有人數數字）。 */
function columnsFromSteam(d) {
const cols = {};
const langs = parseSteamLanguages(d.supported_languages);
if (langs) {
cols.languages = langs;
// supported_languages 是完整清單：沒列就是不支援，可寫 false。
cols.has_chinese_trad = langs.includes("Traditional Chinese");
cols.has_chinese_simp = langs.includes("Simplified Chinese");
}
const cats = Array.isArray(d.categories)
? d.categories.map((c) => c?.description).filter((x) => typeof x === "string")
: [];
if (cats.length > 0) {
if (cats.some((c) => STEAM_MULTIPLAYER_CATS.has(c))) {
cols.is_multiplayer = true;
} else if (cats.includes("Single-player")) {
cols.is_multiplayer = false;
}
// 既無多人 category、又無 Single-player → 無法判斷，留 null。
}
if (Object.keys(cols).length === 0) return null;
cols.players_lang_source = "steam-appdetails";
return cols;
}

/** Xbox：語言退路偵測結果 → DB 欄位。只寫偵測到的 true；
* 沒偵測到全部留 null（不寫 false）；languages 不寫（只知一種語言，
* 不是完整清單）。Attributes 不完整，只敢寫 is_multiplayer=true。 */
function columnsFromXbox(p) {
const cols = {};
const lang = String(p.language?? "").toLowerCase();
if (lang.startsWith("zh-hant") || lang.startsWith("zh-tw") || lang.startsWith("zh-hk") || lang.startsWith("zh-mo")) {
cols.has_chinese_trad = true;
} else if (lang.startsWith("zh-hans") || lang.startsWith("zh-cn") || lang.startsWith("zh-sg")) {
cols.has_chinese_simp = true;
}
const attrs = p.attributes?? [];
if (
attrs.includes("LocalMultiplayer") ||
attrs.includes("XblLocalMultiPlayer") ||
attrs.includes("XblOnlineMultiPlayer") ||
attrs.includes("XblCrossPlatformMultiPlayer") ||
attrs.includes("XblLocalCoop") ||
attrs.includes("XblOnlineCoop") ||
attrs.includes("XblCrossPlatformCoop") ||
attrs.includes("SharedSplitScreen")
) {
cols.is_multiplayer = true;
}
if (Object.keys(cols).length === 0) return null;
cols.players_lang_source = "xbox-display-catalog";
return cols;
}

/** 分頁讀全部遊戲。 */
async function fetchAllGames() {
const out = [];
for (let from = 0;; from += GAME_PAGE_SIZE) {
const url =
`${restUrl("games")}?select=${encodeURIComponent("id,slug,title_zh,title_en,title_ja,platform,product_type,players_lang_source,has_chinese_trad,has_chinese_simp,is_multiplayer")}` +
`&order=id&limit=${GAME_PAGE_SIZE}&offset=${from}`;
const rows = await fetchJson(url, { headers: restHeaders()});
out.push(...rows);
if (rows.length < GAME_PAGE_SIZE) break;
}
return out;
}

/** Morrenus applist → 正規化標題對照（只留唯一 appid 的標題；多 appid
* 的標題記為 ambiguous，不用）。 */
async function fetchSteamMap(cache) {
if (cache?.steamUniqueMap) {
console.log(`快取：Steam 唯一標題 ${Object.keys(cache.steamUniqueMap).length} 筆`);
return {
unique: new Map(Object.entries(cache.steamUniqueMap).map(([k, v]) => [k, v])),
ambiguousCount: cache.steamAmbiguousCount?? 0,
total: cache.steamTotal?? 0,
};
}
console.log("抓 Morrenus Steam applist…");
const text = await fetchTextRetry(MORRENUS_URL);
const applist = JSON.parse(text);
const byNorm = new Map();
for (const a of applist) {
const n = normalizeTitle(a?.name);
if (!n || typeof a?.appid!== "number") continue;
if (!byNorm.has(n)) byNorm.set(n, []);
byNorm.get(n).push(a.appid);
}
const unique = new Map();
let ambiguousCount = 0;
for (const [n, ids] of byNorm) {
if (ids.length === 1) unique.set(n, ids[0]);
else ambiguousCount++;
}
console.log(`Steam applist：${applist.length} 筆 → 唯一標題 ${unique.size} 筆、歧義 ${ambiguousCount} 筆`);
return { unique, ambiguousCount, total: applist.length};
}

/** Xbox：Reco 台灣特價清單（PC＋家機同一份清單）＋ Display Catalog。 */
async function fetchXboxAll() {
const ids = [];
for (let pg = 1; pg <= XBOX_PAGES; pg++) {
const text = await fetchTextRetry(`${RECO_BASE}&pgNo=${pg}&noItems=100`);
const list = JSON.parse(text);
for (const p of list?.productsList?? []) {
if (typeof p?.productId === "string" && p.productId) ids.push(p.productId);
}
console.log(`Xbox Reco 第 ${pg} 頁：累計 ${ids.length} 個 id（totalCount ${list?.totalCount?? "?"})`);
if (!list?.hasMorePages && (list?.productsList?? []).length < 100) break;
}
const uniqIds = [...new Set(ids.map((x) => x.toUpperCase()))];
console.log(`Xbox Reco 去重後 ${uniqIds.length} 個產品 id`);
const products = [];
for (let i = 0; i < uniqIds.length; i += 50) {
const batch = uniqIds.slice(i, i + 50);
const url =
`${CATALOG_URL}?market=TW&languages=zh-Hant,zh-Hans,en-US` +
`&bigIds=${encodeURIComponent(batch.join(","))}` +
`&MS-CV=${encodeURIComponent(MS_CV)}`;
try {
const text = await fetchTextRetry(url, 2, { Accept: "application/json"});
const data = JSON.parse(text);
for (const p of data?.Products?? []) {
const lp = p?.LocalizedProperties?.[0];
const title = typeof lp?.ProductTitle === "string"? lp.ProductTitle.trim(): "";
if (!p?.ProductId ||!title) continue;
const attrs = Array.isArray(p?.Properties?.Attributes)
? p.Properties.Attributes.map((a) => a?.Name).filter((x) => typeof x === "string")
: [];
products.push({
productId: p.ProductId,
title,
language: lp?.Language?? null,
attributes: attrs,
productType: p?.ProductType?? null,
});
}
} catch (err) {
console.log(` Xbox Display Catalog 第 ${i / 50 + 1} 批失敗：${String(err).slice(0, 100)}`);
}
console.log(` Xbox Catalog 累計 ${products.length} 款`);
await sleep(300);
}
return products;
}

/** 站上列 → Steam appid（正規化標題完全相等、Steam 側唯一、站上側唯一；
* 不同標題變體對到不同 appid → 衝突，跳過）。 */
function buildMatcher(games, steamUnique) {
const dbByNorm = new Map();
for (const g of games) {
for (const t of [g.title_zh, g.title_en, g.title_ja]) {
const n = normalizeTitle(t);
if (!n) continue;
if (!dbByNorm.has(n)) dbByNorm.set(n, []);
if (!dbByNorm.get(n).includes(g)) dbByNorm.get(n).push(g);
}
}
const match = (g) => {
const appids = new Set();
let anyAmb = false;
for (const t of [g.title_zh, g.title_en, g.title_ja]) {
const n = normalizeTitle(t);
if (!n) continue;
const appid = steamUnique.get(n);
const d = dbByNorm.get(n);
if (appid && d && d.length === 1) appids.add(appid);
else if (steamUnique.has(n) &&!(d && d.length === 1)) anyAmb = true;
}
if (appids.size === 1) return { appid: [...appids][0]};
if (appids.size > 1) return { conflict: true};
return anyAmb? { amb: true}: { nomatch: true};
};
return { dbByNorm, match};
}

function sqlEscapeStr(s) {
return `'${String(s).replace(/'/g, "''")}'`;
}
function sqlLiteral(v) {
if (v === null || v === undefined) return "NULL";
if (typeof v === "boolean") return v? "true": "false";
if (typeof v === "number") return String(v);
if (Array.isArray(v)) {
return `ARRAY[${v.map((x) => sqlEscapeStr(x)).join(",")}]`;
}
return sqlEscapeStr(v);
}

async function main() {
console.log("=== Steam／Xbox 人數／中文回填 ===");
console.log(`dry-run=${DRY_RUN} use-cache=${USE_CACHE} validate-sample=${VALIDATE_SAMPLE} steam-only=${STEAM_ONLY} xbox-only=${XBOX_ONLY} steam-limit=${STEAM_LIMIT === Infinity? "不限": STEAM_LIMIT} xbox-pages=${XBOX_PAGES}`);

const { readFile, writeFile, mkdir} = await import("node:fs/promises");
let cache = null;
if (USE_CACHE) {
try {
cache = JSON.parse(await readFile(CACHE_PATH, "utf-8"));
console.log(`讀到快取：${CACHE_PATH.pathname}`);
} catch {
console.log("沒有快取，從頭抓。");
}
}
cache = cache?? { appdetails: {}, xboxProducts: null};

// 1. 讀站上遊戲
console.log("讀站上遊戲…");
const games = await fetchAllGames();
const unfilled = games.filter((g) => g.players_lang_source == null);
const filled = games.filter((g) => g.players_lang_source!= null);
console.log(`遊戲 ${games.length} 款（已填 ${filled.length}、未填 ${unfilled.length}）`);

const rows = new Map(); // gameId → { game, cols, via}
const stats = {
steam: { matched: 0, conflict: 0, amb: 0, nomatch: 0, appdetailsOk: 0, appdetailsNoData: 0, appdetailsFail: 0, rateLimited: 0, rowsOut: 0, withTrad: 0, withSimp: 0, withMp: 0},
xbox: { recoIds: 0, products: 0, matched: 0, amb: 0, nomatch: 0, rowsOut: 0, withTrad: 0, withSimp: 0, withMp: 0},
validation: null,
};

// 2. Steam
let steamUnique = null;
let steamMatch = null;
if (!XBOX_ONLY) {
const sm = await fetchSteamMap(cache);
steamUnique = sm.unique;
stats.steam.applistTotal = sm.total;
stats.steam.applistAmbiguous = sm.ambiguousCount;
const { match} = buildMatcher(games, steamUnique);
steamMatch = match;

if (VALIDATE_SAMPLE > 0) {
// 驗證：已填過的遊戲當 ground truth，比對 Steam 衍生值
const pool = [];
for (const g of filled) {
const m = match(g);
if (m.appid) pool.push([g, m.appid]);
}
console.log(`驗證池：已填遊戲中對上 Steam ${pool.length} 款，抽 ${VALIDATE_SAMPLE} 款`);
const sample = seededShuffle(pool, 20261205).slice(0, VALIDATE_SAMPLE);
const v = { n: 0, tradAgree: 0, tradDisagree: 0, tradSkipped: 0, simpAgree: 0, simpDisagree: 0, simpSkipped: 0, mpAgree: 0, mpDisagree: 0, mpSkipped: 0, noData: 0, examples: []};
const state = { rateLimited: 0};
for (const [g, appid] of sample) {
let entry = cache.appdetails[String(appid)];
if (!entry) {
const r = await fetchAppDetails(appid, state);
if (r.ok) {
entry = { name: r.data.name?? null, type: r.data.type?? null, languages: parseSteamLanguages(r.data.supported_languages), categories: (r.data.categories?? []).map((c) => c?.description).filter(Boolean)};
cache.appdetails[String(appid)] = entry;
} else {
v.noData++;
await sleep(STEAM_DELAY_MS);
continue;
}
await sleep(STEAM_DELAY_MS);
}
const cols = columnsFromSteam({
supported_languages: entry.languages? entry.languages.join(", "): null,
categories: entry.categories.map((c) => ({ description: c})),
});
v.n++;
const cmp = (label, a, b) => {
if (a == null || b == null) { v[label + "Skipped"]++; return;}
if (a === b) v[label + "Agree"]++;
else {
v[label + "Disagree"]++;
if (v.examples.length < 10) v.examples.push({ slug: g.slug, appid, field: label, db: b, steam: a, steamLangs: entry.languages, steamCats: entry.categories});
}
};
cmp("trad", cols?.has_chinese_trad?? null, g.has_chinese_trad);
cmp("simp", cols?.has_chinese_simp?? null, g.has_chinese_simp);
cmp("mp", cols?.is_multiplayer?? null, g.is_multiplayer);
}
stats.steam.rateLimited = state.rateLimited;
stats.validation = v;
console.log("=== Steam 驗證結果（已填遊戲＝ground truth）===");
console.log(`樣本 ${v.n} 款（appdetails 無資料 ${v.noData} 款）`);
console.log(`繁中：一致 ${v.tradAgree}、不一致 ${v.tradDisagree}、無法比 ${v.tradSkipped}`);
console.log(`簡中：一致 ${v.simpAgree}、不一致 ${v.simpDisagree}、無法比 ${v.simpSkipped}`);
console.log(`多人：一致 ${v.mpAgree}、不一致 ${v.mpDisagree}、無法比 ${v.mpSkipped}`);
for (const e of v.examples) console.log(" 不一致：", JSON.stringify(e));
await mkdir(new URL("../data/", CACHE_PATH), { recursive: true});
await writeFile(CACHE_PATH, JSON.stringify({ steamUniqueMap: Object.fromEntries(steamUnique), steamAmbiguousCount: sm.ambiguousCount, steamTotal: sm.total, appdetails: cache.appdetails, xboxProducts: cache.xboxProducts}), "utf-8");
console.log(`快取已存：${CACHE_PATH.pathname}`);
return; // 驗證模式不產 SQL
}

// 正式：未填遊戲 → appid
const targets = [];
for (const g of unfilled) {
const m = match(g);
if (m.appid) { stats.steam.matched++; targets.push([g, m.appid]);}
else if (m.conflict) stats.steam.conflict++;
else if (m.amb) stats.steam.amb++;
else stats.steam.nomatch++;
}
console.log(`Steam：未填遊戲對上 ${stats.steam.matched} 款（衝突 ${stats.steam.conflict}、歧義 ${stats.steam.amb}、無對應 ${stats.steam.nomatch}）`);
const state = { rateLimited: 0};
let calls = 0;
for (const [g, appid] of targets) {
if (calls >= STEAM_LIMIT) break;
let entry = cache.appdetails[String(appid)];
if (!entry) {
const r = await fetchAppDetails(appid, state);
calls++;
if (r.ok) {
stats.steam.appdetailsOk++;
entry = { name: r.data.name?? null, type: r.data.type?? null, languages: parseSteamLanguages(r.data.supported_languages), categories: (r.data.categories?? []).map((c) => c?.description).filter(Boolean)};
cache.appdetails[String(appid)] = entry;
} else {
stats.steam.appdetailsFail++;
if (r.reason === "no-data") stats.steam.appdetailsNoData++;
await sleep(STEAM_DELAY_MS);
continue;
}
await sleep(STEAM_DELAY_MS);
if (calls % 50 === 0) console.log(` appdetails 進度 ${calls}/${Math.min(targets.length, STEAM_LIMIT)}（成功 ${stats.steam.appdetailsOk}、失敗 ${stats.steam.appdetailsFail}、限流 ${state.rateLimited}）`);
} else {
stats.steam.appdetailsOk++;
}
const cols = columnsFromSteam({
supported_languages: entry.languages? entry.languages.join(", "): null,
categories: entry.categories.map((c) => ({ description: c})),
});
if (!cols) continue;
rows.set(g.id, { game: g, cols, via: "steam"});
stats.steam.rowsOut++;
if (cols.has_chinese_trad) stats.steam.withTrad++;
if (cols.has_chinese_simp) stats.steam.withSimp++;
if (cols.is_multiplayer === true) stats.steam.withMp++;
}
stats.steam.rateLimited = state.rateLimited;
console.log(`Steam 本次產出 ${stats.steam.rowsOut} 列（繁中 true ${stats.steam.withTrad}、簡中 true ${stats.steam.withSimp}、多人 true ${stats.steam.withMp}）`);
// 存快取（Steam 唯一標題對照＋appdetails）
await mkdir(new URL("../data/", CACHE_PATH), { recursive: true});
await writeFile(CACHE_PATH, JSON.stringify({ steamUniqueMap: Object.fromEntries(steamUnique), steamAmbiguousCount: sm.ambiguousCount, steamTotal: sm.total, appdetails: cache.appdetails, xboxProducts: cache.xboxProducts}), "utf-8");
console.log(`快取已存：${CACHE_PATH.pathname}`);
}

// 3. Xbox
if (!STEAM_ONLY) {
let products = cache.xboxProducts;
if (!products) {
console.log("抓 Xbox Reco＋Display Catalog…");
products = await fetchXboxAll();
cache.xboxProducts = products;
await mkdir(new URL("../data/", CACHE_PATH), { recursive: true});
const prev = cache;
await writeFile(CACHE_PATH, JSON.stringify({ steamUniqueMap: steamUnique? Object.fromEntries(steamUnique): prev.steamUniqueMap, steamAmbiguousCount: prev.steamAmbiguousCount, steamTotal: prev.steamTotal, appdetails: cache.appdetails?? {}, xboxProducts: products}), "utf-8");
console.log(`快取已存：${CACHE_PATH.pathname}`);
} else {
console.log(`快取：Xbox 產品 ${products.length} 款`);
}
stats.xbox.products = products.length;
// 標題對上（Steam 已覆蓋的跳過）
const dbByNorm = new Map();
for (const g of games) {
for (const t of [g.title_zh, g.title_en, g.title_ja]) {
const n = normalizeTitle(t);
if (!n) continue;
if (!dbByNorm.has(n)) dbByNorm.set(n, []);
if (!dbByNorm.get(n).includes(g)) dbByNorm.get(n).push(g);
}
}
const xboxByNorm = new Map();
for (const p of products) {
const n = normalizeTitle(p.title);
if (!n) continue;
if (!xboxByNorm.has(n)) xboxByNorm.set(n, []);
xboxByNorm.get(n).push(p);
}
for (const p of products) {
const n = normalizeTitle(p.title);
const hits = dbByNorm.get(n)?? [];
const xhits = xboxByNorm.get(n)?? [];
if (hits.length!== 1 || xhits.length!== 1) {
if (hits.length === 1 && xhits.length > 1) stats.xbox.amb++;
else if (hits.length!== 1) stats.xbox.nomatch++;
continue;
}
const g = hits[0];
if (g.players_lang_source!= null || rows.has(g.id)) continue;
const cols = columnsFromXbox(p);
if (!cols) continue;
rows.set(g.id, { game: g, cols, via: "xbox"});
stats.xbox.matched++;
stats.xbox.rowsOut++;
if (cols.has_chinese_trad) stats.xbox.withTrad++;
if (cols.has_chinese_simp) stats.xbox.withSimp++;
if (cols.is_multiplayer === true) stats.xbox.withMp++;
}
console.log(`Xbox：產品 ${products.length} 款 → 對上未填遊戲 ${stats.xbox.matched} 款（產出 ${stats.xbox.rowsOut} 列；繁中 true ${stats.xbox.withTrad}、簡中 true ${stats.xbox.withSimp}、多人 true ${stats.xbox.withMp}）`);
}

console.log(`本次產出 UPDATE 列數：${rows.size} 款（Steam ${stats.steam.rowsOut}、Xbox ${stats.xbox.rowsOut}）`);

// 4. 摘要 JSON
const summary = {
date: "2026-12-05",
sources: { steam: "steam-appdetails (filters=basic,categories)", xbox: "xbox-display-catalog (Reco TW + Display Catalog)"},
gamesTotal: games.length,
unfilledBefore: unfilled.length,
rowsOut: rows.size,
stats,
sampleRows: [...rows.values()].slice(0, 5).map(({ game, cols, via}) => ({ slug: game.slug, via, cols})),
};
await writeFile(SUMMARY_PATH, JSON.stringify(summary, null, 2), "utf-8");
console.log(`摘要已寫：${SUMMARY_PATH}`);

// 5. 產 SQL 檔案（~190KB 一個）
if (DRY_RUN) {
console.log("dry-run：不寫 SQL 檔案。");
for (const { game, cols, via} of [...rows.values()].slice(0, 3)) {
console.log(` 範例 ${game.slug}（${via}）：`, JSON.stringify(cols));
}
return;
}
let part = 1;
let bytes = 0;
let lines = [];
const header = (n) =>
`-- Steam／Xbox 人數／中文回填 part ${String(n).padStart(2, "0")}（2026-12-05）\n` +
`-- 來源：Steam appdetails（steam-appdetails）＋ Xbox Display Catalog（xbox-display-catalog）；\n` +
`-- 只補 players_lang_source 為 NULL 的遊戲；每列只 SET 有資料的欄位。\n` +
`-- 注意：Steam／Xbox 沒有人數數字，players_* 欄位一律不寫；只有 is_multiplayer。\n` +
`-- 套用方式：Supabase Dashboard → SQL Editor 貼上整個檔案執行。\n\n`;
const flush = async () => {
if (lines.length === 0) return;
const content = header(part) + lines.join("\n") + "\n";
const path = `${SQL_PREFIX}${String(part).padStart(2, "0")}.sql`;
await writeFile(path, content, "utf-8");
console.log(`寫入 ${path}（${lines.length} 列，${content.length} bytes）`);
summary.sqlFiles = summary.sqlFiles?? [];
summary.sqlFiles.push(path);
part++;
lines = [];
bytes = 0;
};
for (const { game, cols} of rows.values()) {
const sets = Object.entries(cols)
.map(([k, v]) => ` ${k} = ${sqlLiteral(v)}`)
.join(",\n");
const stmt = `UPDATE public.games SET\n${sets}\nWHERE id = ${sqlEscapeStr(game.id)};`;
const stmtBytes = Buffer.byteLength(stmt, "utf-8") + 1;
if (bytes + stmtBytes > SQL_FILE_BYTES && lines.length > 0) await flush();
lines.push(stmt);
bytes += stmtBytes;
}
await flush();
await writeFile(SUMMARY_PATH, JSON.stringify(summary, null, 2), "utf-8");
console.log(`完成：共 ${part - 1} 個 SQL 檔案，${rows.size} 列。`);
}

main().catch((err) => {
console.error("失敗：", err);
process.exit(1);
});
