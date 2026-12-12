import { NextResponse, type NextRequest } from "next/server";
import { loadSteamPage } from "@/lib/steam-page-data";
import { parseSteamQuery } from "@/lib/steam-core.mjs";

// /steam 資料 API（2026-12-12）：伺服器端搜尋／篩選／排序／分頁，
// 成人過濾在 loadDealsPageData 內完成，client 只拿到過濾後結果。
// 參數（皆選填）：q 搜尋字、sort（discount|rating|price-asc|savings|
// popular|release-desc）、kind（all|game|dlc）、genre（類型 key）、
// player（all|single|multi|coop）、lang（all|chinese|trad|none）、
// discount（all|50|75|90）、price（all|free|100|300|600）、
// good=1 好評 85%+、history=low 歷史新低／平史低、new=1 新上市、page。
// 回傳 items 為結構化欄位（appid、原價／現價／折扣、類型、玩家模式、
// 繁／簡中文、評論、是否限時免費、截止日），方便黑丸／虎皮直接查。
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const query = parseSteamQuery(request.nextUrl.searchParams);
  const data = await loadSteamPage(query);
  return NextResponse.json(data);
}
