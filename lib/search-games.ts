// ============================================================================
// 共用查價邏輯：同時查 Switch／Steam／Xbox／PS／免費五個來源，回統一格式。
// ----------------------------------------------------------------------------
// 原本只活在 app/api/search/route.ts（給 LINE 機器人用的統一查價 API）；
// 2026-12-04 抽出來共用：/api/ai-ask 問 AI 時也要先查價，再把真實價格
// 餵給 Gemini 回答。搬移時程式一字未改，只把請求解析（clampLimit／
// parsePlatform）與 GET 回應格式留在 route.ts。
//
// 各來源限制（2026-12-02 實測，見 route.ts 檔頭註解）：
// Switch 任何遊戲都查得到（台灣價優先）；Steam 特價／原價都回；
// Xbox 只找得到目前在台灣特價中的遊戲；PS 只找得到折扣 ≥50% 的遊戲；
// 免費遊戲來自 Epic 官方＋GamerPower 聚合。
// ============================================================================
import {
  getCachedFreeGames,
  getCachedPsDeals,
  getCachedXboxConsoleDeals,
  getCachedXboxPcDeals,
} from "@/lib/cached-data";
import { decodeEntities } from "@/lib/html-entities";
import { createPublicClient } from "@/lib/supabase-public";
import type { DealsCarouselItem } from "@/lib/deals-carousel";

export type SearchPlatform = "switch" | "steam" | "xbox" | "ps" | "free";

export interface SearchResultItem {
platform: SearchPlatform;
/** 顯示用平台名：Switch／Steam／Xbox 家機／Xbox 電腦／XBOX雙平台／PS／Epic 免費／Steam 免費… */
platform_label: string;
title: string;
title_en: string | null;
/** 台幣現價（特價就是特價、沒特價就是原價）；查不到價格時 null */
price_twd: number | null;
/** 台幣原價（沒特價時等於現價；查不到時 null） */
original_twd: number | null;
/** 折扣％（沒特價時 0；查不到時 null） */
discount_pct: number | null;
on_sale: boolean;
/** 特價截止日（ISO；Steam／PS 來源沒有，Switch 沒特價時也沒有） */
sale_end: string | null;
/** 封面圖：Steam／Xbox／PS／免費來源有（特價清單自帶）；Switch
 *  來源沒有（由扭蛋再用 DB 封面補，見 /api/gacha enrichSwitchItems）。 */
cover_url?: string | null;
/** 價格是哪一國的（Switch 沒台灣價時回全球最低價的國家） */
country: string | null;
is_historical_low: boolean;
url: string;
/** 免費領取（免費遊戲來源才有）：price_twd=0、discount_pct=100 */
is_free?: boolean;
/** 本體／DLC（查價排序用：本體優先、DLC／bundle 在後；沒填視為本體。
 *  Switch 由 product_type 決定、Steam 由 category1 決定、
 *  Xbox／PS 由特價清單的 kind 決定、免費由 freeKindOf 決定。 */
kind?: "game" | "dlc";
/** 免費狀態：now＝領取中、upcoming＝下週預告（免費來源才有） */
free_status?: "now" | "upcoming";
/** 領取資訊原文（原價美金＋截止日＋備註，例如「原價 $19.99 · 免費領取至 2026/12/04 23:59（剩 2 天）」） */
claim_info?: string | null;
}

type SourceStatus = "ok" | "error" | "skipped";

const SITE_URL =
process.env.NEXT_PUBLIC_SITE_URL?? "https://shawn-game-studio.vercel.app";

const STEAM_SEARCH_URL =
"https://store.steampowered.com/search/results/?query" +
"&dynamic_data=&infinite=1&cc=TW&l=tchinese";
const STEAM_USER_AGENT = "shawn-game-studio-deals-page/1.0";

/** 搜尋各來源逾時（2026-12-04，shawn 批准拉到 50 秒）：
 *  每小時 Xbox／PS／免費清單過期後，第一個訪客要等清單現抓，
 *  舊的 35 秒常在清單還沒回來就先斷，來源被標 error、
 *  頁面顯示「查詢失敗」。統一拉到 50 秒。
 *  上限是 Vercel Hobby function 60 秒（/api/search maxDuration=60），
 *  50 秒留 10 秒緩衝，絕對不要再往上加。 */
const SWITCH_TIMEOUT_MS = 50_000;
const STEAM_TIMEOUT_MS = 50_000;
const DEALS_TIMEOUT_MS = 50_000;

async function withTimeout<T>(
promise: Promise<T>,
ms: number
): Promise<T> {
let timer: NodeJS.Timeout | undefined;
try {
return await Promise.race([
promise,
new Promise<T>((_, reject) => {
timer = setTimeout(() => reject(new Error(`逾時 ${ms}ms`)), ms);
}),
]);
} finally {
if (timer) clearTimeout(timer);
}
}

/** 比對用正規化：小寫、去空白與標點（中英文標題都適用）。 */
function normalizeTitle(s: string): string {
return s
.toLowerCase()
.replace(/[\s\-_·•・！!？?。.,，、：:；;「」『』（）()［］\[\]《》〈〉"“”'‘’]/g, "");
}

/** 容錯比對（2026-12-04）：「卡比之星」這類順序顛倒／多字的打法，
 *  子字串查不到——「星之卡比」明明在庫裡，卻回找不到。標題含查詢
 *  的每一個字就算（不限順序）；只當子字串比對完全沒結果時的退路，
 *  不影響正常查到的排序。單字查詢不退路（跟子字串一樣）。 */
function fuzzyCharsMatch(title: string, q: string): boolean {
  const t = normalizeTitle(title);
  const chars = [...normalizeTitle(q)].filter(
    (ch) =>
      /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(ch) ||
      /[a-z0-9]/.test(ch)
  );
  if (chars.length < 2) return false;
  return chars.every((ch) => t.includes(ch));
}

/** Switch 容錯退路用的字元清單（跟 fuzzyCharsMatch 同一套字，
 *  去重；PostgREST 的 ilike 只能吃安全字元，標點一律去掉）。 */
function fuzzyChars(q: string): string[] {
  return [
    ...new Set(
      [...normalizeTitle(q)].filter(
        (ch) =>
          /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(ch) ||
          /[a-z0-9]/.test(ch)
      )
    ),
  ];
}

function parseTwdAmount(text: string | null | undefined): number | null {
if (!text) return null;
// "NT$ 1,790.00" → 1790；"免費" → 0 另外處理，這裡只認數字。
const n = Number(text.replace(/[^\d.]/g, ""));
return Number.isFinite(n) && n > 0? Math.round(n): null;
}

// ---------------------------------------------------------------------------
// Switch：Supabase games＋prices（任何遊戲都查得到）
// ---------------------------------------------------------------------------
async function searchSwitch(
q: string,
limit: number
): Promise<SearchResultItem[]> {
const db = createPublicClient();
let { data: games, error} = await db
.from("games")
.select("id, slug, title_zh, title_en, title_ja, product_type, platform, historical_low_twd")
.or(`title_zh.ilike.%${q}%,title_en.ilike.%${q}%,title_ja.ilike.%${q}%`)
.eq("is_unnamed", false)
.limit(limit);
if (error) throw new Error(`games 查詢失敗：${error.message}`);
if (!games || games.length === 0) {
  // 容錯退路（2026-12-04）：「卡比之星」查不到「星之卡比」——
  // 子字串比對不到顛倒的詞序。改查「標題含查詢的每一個字」
  //（title_zh 或 title_en 任一欄位內全部命中），不限順序。
  const chars = fuzzyChars(q);
  if (chars.length < 2) return [];
  const andZh = chars.map((c) => `title_zh.ilike.%${c}%`).join(",");
  const andEn = chars.map((c) => `title_en.ilike.%${c}%`).join(",");
  const andJa = chars.map((c) => `title_ja.ilike.%${c}%`).join(",");
  const { data: fuzzyGames, error: fuzzyError } = await db
    .from("games")
    .select("id, slug, title_zh, title_en, title_ja, product_type, platform, historical_low_twd")
    .or(`and(${andZh}),and(${andEn}),and(${andJa})`)
    .eq("is_unnamed", false)
    .limit(limit);
  if (fuzzyError) throw new Error(`games 容錯查詢失敗：${fuzzyError.message}`);
  if (!fuzzyGames || fuzzyGames.length === 0) return [];
  games = fuzzyGames;
}
const ids = games.map((g) => g.id as string);
const { data: prices, error: priceError} = await db
.from("prices")
.select(
"game_id, country, effective_raw, regular_raw, discount_pct, sale_end, price_twd, is_historical_low"
)
.in("game_id", ids);
if (priceError) throw new Error(`prices 查詢失敗：${priceError.message}`);
const byGame = new Map<string, typeof prices>();
for (const p of prices?? []) {
const list = byGame.get(p.game_id as string)?? [];
list.push(p);
byGame.set(p.game_id as string, list);
}
// 價格 0 的列視為無有效價格（庫裡有少數 DLC 的台灣價誤寫成 0，
// 例如 JOJO 空條徐倫夾克；不要讓機器人回 NT$0）。
const validRows = (rows: typeof prices) =>
rows.filter((r) => r.price_twd != null && (r.price_twd as number) > 0);
return games.map((g): SearchResultItem => {
const rows = validRows(byGame.get(g.id as string)?? []);
// 台灣價優先；沒有台灣價時取全球最低台幣價。
const tw = rows.find((r) => r.country === "TW");
const best =
tw??
rows
.filter((r) => r.price_twd!= null)
.sort((a, b) => (a.price_twd as number) - (b.price_twd as number))[0]??
null;
const price =
best?.price_twd!= null
? Math.round(best.price_twd as number)
: null;
const original =
best?.regular_raw!= null
? Math.round(best.regular_raw as number)
: price;
const discount =
best?.discount_pct!= null? (best.discount_pct as number): 0;
return {
platform: "switch",
platform_label:
g.platform === "Switch 2"? "Switch 2": "Switch",
title: (g.title_zh as string)?? "",
title_en: (g.title_en as string)?? null,
// 本體優先排序用：product_type=dlc／bundle 算 DLC，其餘（含 NULL）算本體。
kind:
  (g.product_type as string) === "dlc" ||
  (g.product_type as string) === "bundle"
    ? "dlc"
    : "game",
price_twd: price,
original_twd: original,
discount_pct: discount,
on_sale: discount > 0,
sale_end: (best?.sale_end as string | null)?? null,
country: (best?.country as string | null)?? null,
is_historical_low: best?.is_historical_low === true,
url: `${SITE_URL}/games/${g.slug as string}`,
};
});
}

// ---------------------------------------------------------------------------
// Steam：搜尋 API（term= 關鍵字，特價／原價都回）
// ---------------------------------------------------------------------------
interface SteamRow {
appId: number;
title: string;
discount: number | null;
original: number | null;
final: number | null;
isFree: boolean;
}

/** 解析特價搜尋一頁的 results_html（列結構見 lib/deals-carousel.ts
* parseSteamSearchPage；這裡不過濾無折扣列——原價遊戲也要回）。 */
function parseSteamSearchRows(html: string): SteamRow[] {
const rows: SteamRow[] = [];
if (!html) return rows;
const rowRe =
/<a href="https:\/\/store\.steampowered\.com\/app\/(\d+)\/[^"]*"[^>]*class="search_result_row[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
for (const m of html.matchAll(rowRe)) {
const appId = Number(m[1]);
const body = m[2]?? "";
if (!Number.isFinite(appId) || appId <= 0) continue;
const titleM = /<span class="title">([\s\S]*?)<\/span>/.exec(body);
const title = titleM? decodeEntities(titleM[1].trim()): "";
if (!title) continue;
const discM =
/discount_pct"[^>]*>([^<]*)</.exec(body)??
/data-discount="(\d+)"/.exec(body);
const discText = discM? discM[1]: "";
const parsedDisc = parseInt(discText.replace(/[^0-9]/g, ""), 10);
const discount = Number.isFinite(parsedDisc)? parsedDisc: null;
const origM = /discount_original_price">([^<]*)</.exec(body);
const finalM = /discount_final_price">([^<]*)</.exec(body);
const original = parseTwdAmount(origM?.[1]);
const finalText = (finalM?.[1]?? "").trim();
const final = /免費/.test(finalText)
? 0
: parseTwdAmount(finalM?.[1]);
// 沒價格的列（未上市／試玩／免費遊玩沒標價）跳過。
if (final == null && original == null) continue;
const isFree = discount === 100 && final === 0 && original!= null;
let d = discount;
if (original!= null && final!= null && final < original) {
d = Math.round((1 - final / original) * 100);
}
rows.push({
appId,
title,
discount: d?? 0,
original,
final,
isFree,
});
}
return rows;
}

async function searchSteam(
q: string,
limit: number
): Promise<SearchResultItem[]> {
const hasCjk = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(q);
// 本體（category1=998）與 DLC（category1=21）分開查，才能正確分出
// 本體／DLC（查價排序要本體優先；單一搜尋的列結構沒有類型欄位）。
// 做法跟 lib/deals-carousel.ts 抓 Steam 特價同一套，兩條平行查。
const fetchKind = async (category1: 998 | 21): Promise<SteamRow[]> => {
const url =
`${STEAM_SEARCH_URL}&sort_by=_ASC&start=0&count=25` +
`&term=${encodeURIComponent(q)}&category1=${category1}`;
const res = await fetch(url, {
headers: { Accept: "application/json", "User-Agent": STEAM_USER_AGENT},
signal: AbortSignal.timeout(STEAM_TIMEOUT_MS),
});
if (!res.ok) throw new Error(`Steam 搜尋 HTTP ${res.status}`);
const data = (await res.json()) as { results_html?: string};
return parseSteamSearchRows(data.results_html?? "");
};
const [gameRows, dlcRows] = await Promise.all([
fetchKind(998),
fetchKind(21),
]);
const toItems = (rows: SteamRow[], kind: "game" | "dlc"): SearchResultItem[] => {
// Steam 查不到時會回不相關的湊數結果（例如亂打一串字也回兩款遊戲），
// 中文關鍵字時用標題包含過濾掉湊數列；英文關鍵字時標題是中文、
// 比對不到，改信 Steam 的相關度排序、直接取前 N 款。
let filtered = hasCjk
? rows.filter((r) => normalizeTitle(r.title).includes(normalizeTitle(q)))
: rows;
// 容錯退路（2026-12-04）：中文關鍵字子字串比對不到時（例如顛倒
// 的詞序），改用逐字包含再試一次。
if (hasCjk && filtered.length === 0) {
filtered = rows.filter((r) => fuzzyCharsMatch(r.title, q));
}
return filtered.slice(0, limit).map((r): SearchResultItem => {
const price = r.final;
const original = r.original?? price;
const discount = r.discount?? 0;
return {
platform: "steam",
platform_label: "Steam",
title: r.title,
title_en: null,
price_twd: price,
original_twd: original,
discount_pct: discount,
on_sale: discount > 0,
sale_end: null,
country: "TW",
is_historical_low: false,
cover_url: `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${r.appId}/header.jpg`,
url: `https://store.steampowered.com/app/${r.appId}/`,
kind,
};
});
};
return [...toItems(gameRows, "game"), ...toItems(dlcRows, "dlc")];
}

// ---------------------------------------------------------------------------
// Xbox／PS：比對每小時快取的台灣特價清單（只找得到特價中的遊戲）
// ---------------------------------------------------------------------------
function parseDealsPriceLine(priceLine: string): {
price: number | null;
original: number | null;
} {
// "NT$ 193（原價 NT$ 1,290）"；免費品項 priceLine 是「免費（原價 …）」
// 或「原價 NT$ 289」，這裡只認數字。
const m = /NT\$\s?([\d,]+)（原價 NT\$\s?([\d,]+)）/.exec(priceLine);
if (m) {
return {
price: Number(m[1].replace(/,/g, "")),
original: Number(m[2].replace(/,/g, "")),
};
}
const single = /NT\$\s?([\d,]+)/.exec(priceLine);
if (single) {
const v = Number(single[1].replace(/,/g, ""));
return { price: v, original: v};
}
return { price: null, original: null};
}

function parseBadgeDiscount(badge: string): number | null {
const m = /-(\d+)%/.exec(badge);
return m? Number(m[1]): null;
}

/** subLine "特價至 2026/12/21" → 台北日期的 ISO（當日 23:59 台北時間
* 轉 UTC；只有日期精度，LINE 顯示用）。 */
function parseSaleEnd(subLine: string | null): string | null {
if (!subLine) return null;
const m = /特價至 (\d{4})\/(\d{2})\/(\d{2})/.exec(subLine);
if (!m) return null;
const endTaipei = new Date(
Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 15, 59, 59)
);
return endTaipei.toISOString();
}

function matchDealsItems(
items: DealsCarouselItem[],
q: string,
limit: number,
platform: SearchPlatform,
platformLabel: (it: DealsCarouselItem) => string,
urlOf: (it: DealsCarouselItem) => string
): SearchResultItem[] {
const needle = normalizeTitle(q);
let matched = items.filter((it) =>
normalizeTitle(it.title).includes(needle)
);
// 容錯退路（2026-12-04）：子字串完全沒命中時，改用逐字包含
//（不限順序，例如「卡比之星」對「星之卡比」）。
if (matched.length === 0) {
  matched = items.filter((it) => fuzzyCharsMatch(it.title, q));
}
// 折扣大→小（特價清單本來就照折扣排，這裡再排一次保序）。
matched.sort((a, b) => {
const da = parseBadgeDiscount(a.badge)?? 0;
const db = parseBadgeDiscount(b.badge)?? 0;
return db - da;
});
return matched.slice(0, limit).map((it): SearchResultItem => {
const { price, original} = parseDealsPriceLine(it.priceLine);
const discount = parseBadgeDiscount(it.badge);
const d =
discount??
(price!= null && original!= null && original > price
? Math.round((1 - price / original) * 100)
: 0);
return {
platform,
platform_label: platformLabel(it),
title: it.title,
title_en: null,
// 特價清單的 kind 有填就沿用（dlc），沒填視為本體（查價排序用）。
kind: it.kind === "dlc" ? "dlc" : "game",
price_twd: price,
original_twd: original,
discount_pct: d,
on_sale: d > 0,
sale_end: parseSaleEnd(it.subLine),
country: "TW",
is_historical_low: false,
cover_url: it.image ?? null,
url: urlOf(it),
};
});
}

async function searchXbox(
q: string,
limit: number
): Promise<SearchResultItem[]> {
const [pc, consoleRes] = await Promise.all([
getCachedXboxPcDeals(),
getCachedXboxConsoleDeals(),
]);
const pcItems = matchDealsItems(
pc.items,
q,
limit,
"xbox",
() => "Xbox 電腦",
(it) => it.url
);
const consoleItems = matchDealsItems(
consoleRes.items,
q,
limit,
"xbox",
() => "Xbox 家機",
(it) => it.url
);
// 家機＋PC 同名同價 → 合併為 XBOX雙平台一筆。
const merged: SearchResultItem[] = [...consoleItems];
for (const pcItem of pcItems) {
const dup = merged.find(
(c) =>
normalizeTitle(c.title) === normalizeTitle(pcItem.title) &&
c.price_twd === pcItem.price_twd
);
if (dup) {
dup.platform_label = "XBOX雙平台";
continue;
}
merged.push(pcItem);
}
return merged
.sort((a, b) => (b.discount_pct?? 0) - (a.discount_pct?? 0))
.slice(0, limit);
}

async function searchPs(
q: string,
limit: number
): Promise<SearchResultItem[]> {
const data = await getCachedPsDeals();
return matchDealsItems(
data.items,
q,
limit,
"ps",
(it) => {
// subLine 是平台（PS4 · PS5），放進標籤方便辨認。
const sub = it.subLine? ` ${it.subLine}`: "";
return `PS${sub}`;
},
(it) => it.url
);
}

// ---------------------------------------------------------------------------
// 免費遊戲：每小時快取的免費領取清單（Epic＋GamerPower）
// ---------------------------------------------------------------------------
/** 本體／DLC：freeKinds 含 dlc／console-dlc 就是 DLC，其餘是完整遊戲。 */
function freeKindOf(it: DealsCarouselItem): "game" | "dlc" {
return (it.freeKinds ?? []).some(
(k) => k === "dlc" || k === "console-dlc"
)
? "dlc"
: "game";
}

/** 顯示標籤：Epic 免費／Steam 免費／GOG 免費／itch.io 免費／PC 免費／
 *  主機免費；下週預告用「即將免費」；DLC 後面加「・DLC」。 */
function freeLabel(it: DealsCarouselItem, upcoming: boolean): string {
const suffix = upcoming ? "即將免費" : "免費";
let base: string;
if (it.source === "epic") {
base = "Epic";
} else {
const m = /\((Epic Games|Steam|GOG|itch\.io|IndieGala|Stove)\)/i.exec(it.title);
if (m) {
const s = m[1].toLowerCase();
base =
s === "epic games" ? "Epic" : s === "itch.io" ? "itch.io" : m[1];
} else {
const cm = /主機：([^·]+)/.exec(it.subLine ?? "");
base = cm ? cm[1].trim() : "PC";
}
}
return `${base} ${suffix}${freeKindOf(it) === "dlc" ? "・DLC" : ""}`;
}

/** subLine「免費領取至 2026/12/04 00:00（剩 2 天）」→ ISO（台北時間轉 UTC）。
 *  注意：formatTaipei 的日期與時間之間是 U+2009 細空格，不是一般空白，
 *  所以日期與時間之間用 \s 比對（\s 含 U+2009）。 */
function parseClaimEnd(subLine: string | null): string | null {
if (!subLine) return null;
const m = /免費領取至 (\d{4})\/(\d{1,2})\/(\d{1,2})\s(\d{1,2}):(\d{2})/.exec(subLine);
if (!m) return null;
return new Date(
Date.UTC(
Number(m[1]),
Number(m[2]) - 1,
Number(m[3]),
Number(m[4]) - 8,
Number(m[5])
)
).toISOString();
}

function mapFreeItem(
it: DealsCarouselItem,
upcoming: boolean
): SearchResultItem {
const worth =
it.priceLine.startsWith("原價") ? it.priceLine : null;
const claimParts = [worth, it.subLine].filter(
(x): x is string => typeof x === "string" && x.length > 0
);
return {
platform: "free",
platform_label: freeLabel(it, upcoming),
title: it.title,
title_en: null,
price_twd: 0,
original_twd: null,
discount_pct: 100,
on_sale: false,
is_free: true,
kind: freeKindOf(it),
free_status: upcoming ? "upcoming" : "now",
sale_end: upcoming ? null : parseClaimEnd(it.subLine),
country: null,
is_historical_low: false,
cover_url: it.image ?? null,
claim_info: claimParts.length > 0 ? claimParts.join(" · ") : null,
url: it.url,
};
}

async function searchFree(
q: string,
limit: number
): Promise<SearchResultItem[]> {
const data = await getCachedFreeGames().catch(() => ({
    current: [],
    upcoming: [],
    fetchedAt: "",
  }));
const needle = normalizeTitle(q);
// q 為空時 match 全過（normalizeTitle("").includes 永遠 true），
// 所以 platform=free 不帶 q 就是整份免費清單。
const subMatch = (it: DealsCarouselItem) =>
normalizeTitle(it.title).includes(needle);
// 本體排前面、DLC 排後面；同類按截止日近→遠（sortKey＝截止日毫秒）。
const byDeadline = (a: DealsCarouselItem, b: DealsCarouselItem) =>
a.sortKey - b.sortKey;
// 容錯退路（2026-12-04）：子字串完全沒命中時，改用逐字包含
//（不限順序），四個清單一起重算。
const buildLists = (match: (it: DealsCarouselItem) => boolean) => ({
  currentGames: data.current
    .filter((it) => match(it) && freeKindOf(it) === "game")
    .sort(byDeadline),
  currentDlcs: data.current
    .filter((it) => match(it) && freeKindOf(it) === "dlc")
    .sort(byDeadline),
  upcomingGames: data.upcoming
    .filter((it) => match(it) && freeKindOf(it) === "game")
    .sort(byDeadline),
  upcomingDlcs: data.upcoming
    .filter((it) => match(it) && freeKindOf(it) === "dlc")
    .sort(byDeadline),
});
let lists = buildLists(subMatch);
if (
  lists.currentGames.length +
    lists.currentDlcs.length +
    lists.upcomingGames.length +
    lists.upcomingDlcs.length ===
  0
) {
  lists = buildLists((it) => fuzzyCharsMatch(it.title, q));
}
const { currentGames, currentDlcs, upcomingGames, upcomingDlcs } = lists;
return [
...currentGames.map((it) => mapFreeItem(it, false)),
...currentDlcs.map((it) => mapFreeItem(it, false)),
...upcomingGames.map((it) => mapFreeItem(it, true)),
...upcomingDlcs.map((it) => mapFreeItem(it, true)),
].slice(0, limit);
}

// ---------------------------------------------------------------------------
// 五平台一次查完（給 /api/search 與 /api/ai-ask 共用）：
// onlyPlatform=null 查全部；指定平台時其餘在 sources 標 skipped。
// 單一來源失敗不拖垮整體（allSettled＋個別逾時，失敗的標 error）。
// 結果照本體優先（DLC／bundle 在後）、同類型內價格低→高排序。
// ---------------------------------------------------------------------------
export async function searchGames(
  q: string,
  limit: number,
  onlyPlatform: SearchPlatform | null = null
): Promise<{
  results: SearchResultItem[];
  sources: Record<SearchPlatform, SourceStatus>;
}> {
  const wanted = (p: SearchPlatform) =>
    onlyPlatform == null || onlyPlatform === p;

  const sources: Record<SearchPlatform, SourceStatus> = {
    switch: wanted("switch") ? "error" : "skipped",
    steam: wanted("steam") ? "error" : "skipped",
    xbox: wanted("xbox") ? "error" : "skipped",
    ps: wanted("ps") ? "error" : "skipped",
    free: wanted("free") ? "error" : "skipped",
  };

  const jobs: Promise<SearchResultItem[]>[] = [];
  const jobPlatforms: SearchPlatform[] = [];
  if (wanted("switch")) {
    jobPlatforms.push("switch");
    jobs.push(withTimeout(searchSwitch(q, limit), SWITCH_TIMEOUT_MS));
  }
  if (wanted("steam")) {
    jobPlatforms.push("steam");
    jobs.push(withTimeout(searchSteam(q, limit), STEAM_TIMEOUT_MS));
  }
  if (wanted("xbox")) {
    jobPlatforms.push("xbox");
    jobs.push(withTimeout(searchXbox(q, limit), DEALS_TIMEOUT_MS));
  }
  if (wanted("ps")) {
    jobPlatforms.push("ps");
    jobs.push(withTimeout(searchPs(q, limit), DEALS_TIMEOUT_MS));
  }
  if (wanted("free")) {
    jobPlatforms.push("free");
    jobs.push(withTimeout(searchFree(q, limit), DEALS_TIMEOUT_MS));
  }

  const settled = await Promise.allSettled(jobs);
  const results: SearchResultItem[] = [];
  settled.forEach((r, i) => {
    const p = jobPlatforms[i];
    if (r.status === "fulfilled") {
      sources[p] = "ok";
      results.push(...r.value);
    } else {
      sources[p] = "error";
      console.warn(`[search] ${p} 來源失敗（q=${q}）：`, r.reason);
    }
  });

  // 本體優先、再來 DLC／bundle（2026-12-04，shawn 決定：DLC 常把
  // 本體擠掉，例如 JOJO Steam 本體排第 10 名、只顯示 5 筆時被切掉）。
  // 同一類型內價格低→高；同價時折扣大→小。kind 沒填視為本體。
  const isBase = (it: SearchResultItem) => it.kind !== "dlc";
  results.sort(
    (a, b) =>
      Number(isBase(b)) - Number(isBase(a)) ||
      (a.price_twd ?? Infinity) - (b.price_twd ?? Infinity) ||
      (b.discount_pct ?? 0) - (a.discount_pct ?? 0)
  );

  return { results, sources };
}
