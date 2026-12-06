/** CheapShark deals API 共用 client（Epic／GOG 特價 v1 用）。
 *  來源：https://www.cheapshark.com/api/1.0/deals
 *  免 key，但一定要帶描述性 User-Agent，否則 400
 *  （Missing or generic User-Agent header）。
 *  商店：Epic Games Store＝storeID 25，GOG＝storeID 7
 *  （商店清單見 /api/1.0/stores，共 35 家）。
 *  欄位（每筆）：title、salePrice／normalPrice（USD 字串）、
 *  savings（折扣 % 字串）、metacriticScore、dealID、storeID、
 *  gameID、steamAppID（有 Steam 版才有）、thumb（通常是 Steam
 *  capsule 231x87 或商店 CDN 圖）、releaseDate（unix 秒，0＝未知）。
 *  限制（2026-12-06 實測）：沒有特價截止日、沒有上市日、只有美元、
 *  沒有地區／台灣可買資訊；不分遊戲／DLC／原聲帶（標題篩選見
 *  各平台 fetcher）。分頁：pageSize=60、pageNumber 從 0 起；
 *  sortBy=Savings＝折扣 % 大→小。
 *  抓取失敗回空陣列（不讓整個 /deals 頁面壞掉）；呼叫端用
 *  lib/cached-data.ts 的 unstable_cache 包一層（1 小時）。 */

const CHEAPSHARK_DEALS_URL = "https://www.cheapshark.com/api/1.0/deals";
const USER_AGENT = "ShawnGameStudio/1.0 (shawn-game-studio.vercel.app)";
const FETCH_TIMEOUT_MS = 15000;

export interface CheapSharkDeal {
  title: string;
  dealID: string;
  storeID: string;
  gameID: string;
  salePrice: string;
  normalPrice: string;
  savings: string;
  metacriticScore: string;
  steamAppID: string | null;
  releaseDate: number;
  thumb: string | null;
}

function parseDeal(raw: unknown): CheapSharkDeal | null {
  const d = raw as Record<string, unknown> | null;
  if (!d || typeof d.title !== "string" || !d.title.trim()) return null;
  if (typeof d.dealID !== "string" || !d.dealID) return null;
  return {
    title: d.title.trim(),
    dealID: d.dealID,
    storeID: String(d.storeID ?? ""),
    gameID: String(d.gameID ?? ""),
    salePrice: String(d.salePrice ?? ""),
    normalPrice: String(d.normalPrice ?? ""),
    savings: String(d.savings ?? ""),
    metacriticScore: String(d.metacriticScore ?? ""),
    steamAppID:
      d.steamAppID != null && d.steamAppID !== ""
        ? String(d.steamAppID)
        : null,
    releaseDate:
      typeof d.releaseDate === "number" && Number.isFinite(d.releaseDate)
        ? d.releaseDate
        : 0,
    thumb: typeof d.thumb === "string" && d.thumb ? d.thumb : null,
  };
}

/** 抓一頁 CheapShark 特價（失敗拋錯，呼叫端處理）。 */
async function fetchCheapSharkPage(
  storeID: number,
  pageNumber: number,
  pageSize = 60
): Promise<CheapSharkDeal[]> {
  const res = await fetch(
    `${CHEAPSHARK_DEALS_URL}?storeID=${storeID}&onSale=1&sortBy=Savings&pageSize=${pageSize}&pageNumber=${pageNumber}`,
    {
      headers: { Accept: "application/json", "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    }
  );
  if (!res.ok)
    throw new Error(
      `HTTP ${res.status} CheapShark storeID=${storeID} page=${pageNumber}`
    );
  const data: unknown = await res.json();
  if (!Array.isArray(data)) return [];
  const out: CheapSharkDeal[] = [];
  for (const raw of data) {
    const d = parseDeal(raw);
    if (d) out.push(d);
  }
  return out;
}

/** 抓前 maxPages 頁（sortBy=Savings 折扣大→小），合併去重（dealID）。
 *  某頁回 0 款就停表（後面不會再有）；單頁失敗不影響其他頁；
 *  全部失敗回空陣列。 */
export async function fetchCheapSharkDeals(
  storeID: number,
  maxPages: number,
  pageSize = 60
): Promise<CheapSharkDeal[]> {
  const pages = await Promise.allSettled(
    Array.from({ length: maxPages }, (_, i) =>
      fetchCheapSharkPage(storeID, i, pageSize)
    )
  );
  const seen = new Set<string>();
  const out: CheapSharkDeal[] = [];
  for (const p of pages) {
    if (p.status !== "fulfilled") continue;
    if (p.value.length === 0) break;
    for (const d of p.value) {
      if (seen.has(d.dealID)) continue;
      seen.add(d.dealID);
      out.push(d);
    }
  }
  return out;
}

/** 卡片圖：有 Steam 版就用 Steam 460x215 header 圖（跟站上 Steam
 *  卡片同一張圖、同一解析度；CheapShark 的 thumb 只是 231x87 小膠囊，
 *  放大會糊）；沒有 Steam 版才用 CheapShark 的 thumb（Epic／GOG CDN
 *  圖或 GreenManGaming 圖）。thumb 也沒有就回 null（呼叫端跳過該款，
 *  不要用 placeholder 充數）。 */
export function cheapSharkImage(deal: CheapSharkDeal): string | null {
  if (deal.steamAppID) {
    return `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${deal.steamAppID}/header.jpg`;
  }
  return deal.thumb;
}
