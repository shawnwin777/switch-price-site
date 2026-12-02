// ============================================================================
// 統一查價 API：GET /api/search?q=遊戲名&platform=&limit=
// ----------------------------------------------------------------------------
// 給 LINE 機器人（或任何外部程式）用：一支 endpoint 同時查四個平台，
// 回統一 JSON，不用分別打四個來源。
//?q= 遊戲名（必填，中／英文皆可，Switch 同時比對中文與英文標題；
// platform=free 時可不帶 q，直接回免費遊戲清單）
//?platform= switch | steam | xbox | ps | free（選填，只查該平台）
//?limit= 每平台最多回幾款（選填，預設 5，夾在 1～20）
//
// 各平台來源（2026-12-02 實測）：
// Switch：Supabase games／prices 表（公開唯讀 anon key，見
// lib/supabase-public.ts）。資料庫裡只有 Switch／Switch 2，
// 任何遊戲都查得到（不只特價品）；台灣價優先，沒有台灣價時
// 回全球最低價並標 country。
// Steam：store.steampowered.com 特價搜尋 API（term= 關鍵字，
// 不加 specials=1，所以特價／原價遊戲都回；解析沿用
// lib/deals-carousel.ts 的列結構，但不過濾無折扣列）。
// 搜尋結果沒有特價截止日，sale_end 一律 null。
// Xbox：微軟沒有公開的「依名稱搜尋」API（Reco listName=Search
// 不吃 query 參數、DisplayCatalog 一定要先有 productId、
// apps.microsoft.com/api/search/v2 要 Market/Locale 但不吃
// query/header 傳參，2026-12-02 逐一實測皆不通）。
// 所以 Xbox 改比對每小時快取的台灣特價清單
// （lib/cached-data.ts getCachedXboxPcDeals／
// getCachedXboxConsoleDeals，Reco＋DisplayCatalog，約 900 款）。
// 限制：只找得到「目前在台灣特價中」的 Xbox 遊戲，沒特價的查不到。
// 家機＋PC 同名同價時合併為一筆、標 XBOX雙平台。
// PS：同理，Sony GraphQL 沒有可用的名稱搜尋操作（searchRetrieve
// 不是合法操作名），改比對每小時快取的台灣特價清單
// （getCachedPsDeals，優惠分類 sales30，只收折扣 ≥50%、約 1621 款）。
// 限制：只找得到折扣 ≥50% 的 PS 遊戲；PS 清單沒有截止日，
// sale_end 一律 null。
// 免費遊戲：lib/free-games.ts（Epic 官方＋GamerPower 聚合，
// Steam／IndieGala／itch.io／GOG），每小時快取
// （lib/cached-data.ts getCachedFreeGames）。進行中＋下週預告
// 都比對；本體排前面、DLC 排後面（清單裡 DLC 居多，但完整遊戲
// 也有 20 款以上）。回傳 is_free=true、price_twd=0、
// discount_pct=100，領取截止日見 sale_end（subLine 轉 ISO），
// 原價是美金（worth），不換算台幣、放 claim_info 原文。
//
// 單一來源失敗不拖垮整支 API（Promise.allSettled＋個別逾時，
// 失敗的來源在 sources 標 error、其餘照常回傳）。
// 公開端點、不用金鑰（資料本來就公開）；q 與 limit 有長度夾制，
// 上游快取每小時更新，搜尋本身不寫庫。
// ============================================================================
import { NextResponse, type NextRequest} from "next/server";
import {
getCachedFreeGames,
getCachedPsDeals,
getCachedXboxConsoleDeals,
getCachedXboxPcDeals,
} from "@/lib/cached-data";
import { decodeEntities} from "@/lib/html-entities";
import { createPublicClient} from "@/lib/supabase-public";
import type { DealsCarouselItem} from "@/lib/deals-carousel";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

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
/** 價格是哪一國的（Switch 沒台灣價時回全球最低價的國家） */
country: string | null;
is_historical_low: boolean;
url: string;
/** 免費領取（免費遊戲來源才有）：price_twd=0、discount_pct=100 */
is_free?: boolean;
/** 免費遊戲的本體／DLC（免費來源才有；清單裡 DLC 居多） */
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

const SWITCH_TIMEOUT_MS = 15_000;
const STEAM_TIMEOUT_MS = 20_000;
const DEALS_TIMEOUT_MS = 35_000;

function clampLimit(raw: string | null): number {
if (raw == null || raw.trim() === "") return 5;
const n = Number(raw);
if (!Number.isFinite(n)) return 5;
return Math.max(1, Math.min(20, Math.floor(n)));
}

function parsePlatform(raw: string | null): SearchPlatform | null {
if (raw == null) return null;
const v = raw.trim().toLowerCase();
if (v === "switch" || v === "steam" || v === "xbox" || v === "ps" || v === "free") return v;
return null;
}

/** 來源逾時保護：逾時視為該來源失敗，不拖垮整支 API。 */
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
const { data: games, error} = await db
.from("games")
.select("id, slug, title_zh, title_en, platform, historical_low_twd")
.or(`title_zh.ilike.%${q}%,title_en.ilike.%${q}%`)
.eq("is_unnamed", false)
.limit(limit);
if (error) throw new Error(`games 查詢失敗：${error.message}`);
if (!games || games.length === 0) return [];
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
const url =
`${STEAM_SEARCH_URL}&sort_by=_ASC&start=0&count=25` +
`&term=${encodeURIComponent(q)}`;
const res = await fetch(url, {
headers: { Accept: "application/json", "User-Agent": STEAM_USER_AGENT},
signal: AbortSignal.timeout(STEAM_TIMEOUT_MS),
});
if (!res.ok) throw new Error(`Steam 搜尋 HTTP ${res.status}`);
const data = (await res.json()) as { results_html?: string};
const rows = parseSteamSearchRows(data.results_html?? "");
// Steam 查不到時會回不相關的湊數結果（例如亂打一串字也回兩款遊戲），
// 中文關鍵字時用標題包含過濾掉湊數列；英文關鍵字時標題是中文、
// 比對不到，改信 Steam 的相關度排序、直接取前 N 款。
const hasCjk = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(q);
const filtered = hasCjk
? rows.filter((r) => normalizeTitle(r.title).includes(normalizeTitle(q)))
: rows;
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
url: `https://store.steampowered.com/app/${r.appId}/`,
};
});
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
const matched = items.filter((it) =>
normalizeTitle(it.title).includes(needle)
);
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
price_twd: price,
original_twd: original,
discount_pct: d,
on_sale: d > 0,
sale_end: parseSaleEnd(it.subLine),
country: "TW",
is_historical_low: false,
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
claim_info: claimParts.length > 0 ? claimParts.join(" · ") : null,
url: it.url,
};
}

async function searchFree(
q: string,
limit: number
): Promise<SearchResultItem[]> {
const data = await getCachedFreeGames();
const needle = normalizeTitle(q);
// q 為空時 match 全過（normalizeTitle("").includes 永遠 true），
// 所以 platform=free 不帶 q 就是整份免費清單。
const match = (it: DealsCarouselItem) =>
normalizeTitle(it.title).includes(needle);
// 本體排前面、DLC 排後面；同類按截止日近→遠（sortKey＝截止日毫秒）。
const byDeadline = (a: DealsCarouselItem, b: DealsCarouselItem) =>
a.sortKey - b.sortKey;
const currentGames = data.current
.filter((it) => match(it) && freeKindOf(it) === "game")
.sort(byDeadline);
const currentDlcs = data.current
.filter((it) => match(it) && freeKindOf(it) === "dlc")
.sort(byDeadline);
const upcomingGames = data.upcoming
.filter((it) => match(it) && freeKindOf(it) === "game")
.sort(byDeadline);
const upcomingDlcs = data.upcoming
.filter((it) => match(it) && freeKindOf(it) === "dlc")
.sort(byDeadline);
return [
...currentGames.map((it) => mapFreeItem(it, false)),
...currentDlcs.map((it) => mapFreeItem(it, false)),
...upcomingGames.map((it) => mapFreeItem(it, true)),
...upcomingDlcs.map((it) => mapFreeItem(it, true)),
].slice(0, limit);
}

// ---------------------------------------------------------------------------
// Route
// ---------------------------------------------------------------------------
export async function GET(request: NextRequest) {
const params = request.nextUrl.searchParams;
const q = (params.get("q")?? "").trim();
const onlyPlatform = parsePlatform(params.get("platform"));
if (params.get("platform")!= null && onlyPlatform == null) {
return NextResponse.json(
{
ok: false,
error: "platform 參數不正確（請用 switch / steam / xbox / ps / free）",
},
{ status: 400}
);
}
// q 必填，例外：platform=free 時不帶 q＝直接回免費遊戲清單
// （LINE 機器人用整份清單推薦，不用再拿遊戲名抽樣查）。
if (!q && onlyPlatform !== "free") {
return NextResponse.json(
{
ok: false,
error: "缺少 q 參數（例如 /api/search?q=薩爾達；platform=free 時可不帶 q）",
usage: "/api/search?q=遊戲名&platform=switch|steam|xbox|ps|free&limit=20",
},
{ status: 400}
);
}
if (q.length > 100) {
return NextResponse.json(
{ ok: false, error: "q 太長（最多 100 字）"},
{ status: 400}
);
}
const limit = clampLimit(params.get("limit"));

const wanted = (p: SearchPlatform) =>
onlyPlatform == null || onlyPlatform === p;

const sources: Record<SearchPlatform, SourceStatus> = {
switch: wanted("switch")? "error": "skipped",
steam: wanted("steam")? "error": "skipped",
xbox: wanted("xbox")? "error": "skipped",
ps: wanted("ps")? "error": "skipped",
free: wanted("free")? "error": "skipped",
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
console.warn(`[api/search] ${p} 來源失敗（q=${q}）：`, r.reason);
}
});

// 折扣大→小（特價優先），同折扣按價格低→高。
results.sort(
(a, b) =>
(b.discount_pct?? 0) - (a.discount_pct?? 0) ||
(a.price_twd?? Infinity) - (b.price_twd?? Infinity)
);

return NextResponse.json(
{
ok: true,
q,
platform: onlyPlatform?? "all",
count: results.length,
results,
sources,
note:
"免費遊戲（Epic＋GamerPower，領取中優先、本體優先、DLC 在後）排在最前面；Xbox 只找得到目前在台灣特價中的遊戲；PS 只找得到折扣 ≥50% 的遊戲；Steam／PS 沒有特價截止日。Switch 任何遊戲都查得到，台灣價優先。",
fetched_at: new Date().toISOString(),
},
{
headers: {
// 搜尋結果 60 秒 edge 快取（上游來源本來就每小時才更新）。
"Cache-Control": "public, s-maxage=60, stale-while-revalidate=60",
},
}
);
}
