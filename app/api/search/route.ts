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
import { NextResponse, type NextRequest } from "next/server";
import {
  searchGames,
  type SearchPlatform,
} from "@/lib/search-games";
// 型別 re-export：SearchPanel 等舊 import 路徑（@/app/api/search/route）不斷。
export type { SearchPlatform, SearchResultItem } from "@/lib/search-games";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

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
const { results, sources } = await searchGames(q, limit, onlyPlatform);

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
