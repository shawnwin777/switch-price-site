import { NextResponse, type NextRequest } from "next/server";
import {
  getDealsTabCounts,
  getDealsTabPage,
  loadDealsPageData,
  type DealsTabKey,
  type FreeFilter,
  type KindFilter,
} from "@/lib/deals-page-data";

// /deals 分頁資料 API（2026-12-07 SEO 第二批瘦身）：
// 頁面初始只帶當頁 30 款，分頁切換／翻頁／篩選走這裡即時抓，
// 初始 HTML 從 1.4MB 降到 30 款。資料走同一份 1 小時快取，
// 成人過濾跟頁面層同一套（loadDealsPageData 內 getAdultState＋
// filterPornItems，伺服器端執行；client 只拿到過濾後的結果）。
// 參數：tab（必填，8 個分頁之一；Steam 已拉出獨立頁，查 /api/steam-deals）、page（預設 1）、kind
// （all|game|dlc，預設 all）、new（1＝新上市篩選）、free
// （all|pc|dlc，免費分頁分類，預設 all）。
// robots.txt 已擋 /api/，不會被爬蟲收錄。
export const dynamic = "force-dynamic";

const TABS: DealsTabKey[] = [
  "free",
  "xbox",
  "gamepass",
  "ea",
  "ubisoft",
  "fanatical",
  "epic",
  "gog",
];

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const tab = params.get("tab") as DealsTabKey | null;
  if (!tab || !TABS.includes(tab)) {
    return NextResponse.json({ error: "tab 參數無效" }, { status: 400 });
  }
  const page = Math.max(1, parseInt(params.get("page") ?? "1", 10) || 1);
  const kindRaw = params.get("kind");
  const kind: KindFilter =
    kindRaw === "game" || kindRaw === "dlc" ? kindRaw : "all";
  const freeRaw = params.get("free");
  const freeFilter: FreeFilter =
    freeRaw === "pc" || freeRaw === "dlc" ? freeRaw : "all";
  const newOnly = params.get("new") === "1";

  const data = await loadDealsPageData();
  const tabPage = getDealsTabPage(data, tab, {
    page,
    kind,
    newOnly,
    freeFilter,
  });
  return NextResponse.json({
    ...tabPage,
    counts: getDealsTabCounts(data),
    steamTotalCount: data.steamTotalCount,
    steamFromFallback: data.steamFromFallback,
    xboxTotalCount: data.xboxTotalCount,
    gamepassTotalCount: data.gamepassTotalCount,
  });
}
