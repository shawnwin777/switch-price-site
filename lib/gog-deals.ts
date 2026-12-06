import type { DealsCarouselItem } from "./deals-carousel";
import { toTaipeiDateISO } from "./deals-carousel";
import {
  cheapSharkImage,
  fetchCheapSharkDeals,
  type CheapSharkDeal,
} from "./cheapshark";
import { fetchUsdToTwd, formatTwd, usdToTwd } from "./fx";

/** GOG 特價（/deals GOG 分頁用），v1 走 CheapShark storeID=7。
 *  2026-12-06 Phase 0 實測：
 *  GOG embed 目錄 API 雖然通（免 key、totalResults 20,473），但
 *  沒有伺服器端折扣篩選（discounted=1 被忽略、price=discounted 回 0 款），
 *  要走完整目錄（427 頁、每頁實回 22–27 款、page 5 還回 0 款）再篩，
 *  加上連打 3 次就 overcapacity（HTTP 400）、完整走訪約 43 分鐘，
 *  不可能放進頁面請求（Vercel 函式 60 秒上限）。所以特價分頁 v1
 *  走 CheapShark（分頁取回、每頁 60 款、可按折扣排序）。
 *  CheapShark 限制（跟 Epic 備援同）：沒有特價截止日、沒有上市日
 *  （但有 releaseDate unix 時間戳，可當新上市判斷的參考）、
 *  只有美元、沒有地區／台灣可買資訊（GOG 無地區鎖，全球同一目錄，
 *  原則上台灣都能買；DRM-free，無啟動限制）。
 *  欄位（每筆）：title、salePrice／normalPrice（USD）、savings
 *  （折扣 %）、metacriticScore、dealID、steamAppID、thumb、
 *  releaseDate（unix 秒，0＝未知）。
 *  過濾（CheapShark 不分遊戲／DLC／原聲帶）：
 *  (1) 100% 免費不進特價分頁（免費走現有 freeGames 流程）；
 *  (2) 標題含 Soundtrack／Artbook／Wallpaper／Comic Book 的跳過
 *      （GOG embed 的 type 3 同類；2026-12-06 實測前 60 款有 11 款
 *      是這類，不濾的話特價分頁前排會混進一堆原聲帶）。
 *  價格：USD→TWD 用 lib/fx.ts 即時匯率（跟 EA／Ubisoft／Fanatical
 *  同做法）；priceLine 台幣在前、美元在括號內（跟 EA 同格式）。
 *  抓取失敗回空陣列（不讓整個 /deals 頁面壞掉）；呼叫端用
 *  lib/cached-data.ts 的 unstable_cache 包一層（1 小時）。 */

const GOG_STORE_ID = 7;
/** 取折扣大→小前 300 款（CheapShark GOG 特價 360 款以上，取前 300；
 *  GOG 常態折扣比例很高，全列太重）。 */
const TOP_COUNT = 300;
/** 抓 5 頁 × 60 款（sortBy=Savings 折扣大→小，前 5 頁即前 300）。 */
const PAGES = 5;

/** 非遊戲品項（原聲帶／美術書／桌布／漫畫）：CheapShark 不分遊戲／
 *  DLC／原聲帶，標題含這些詞的跳過。誤殺風險低：遊戲本名含這些詞的
 *  極少（實測 11 款全是「X Original Soundtrack」「X - Artbook」這種）。 */
const NON_GAME_TITLE_RE =
  /soundtrack|original score|art ?book|artbook|wallpaper|comic book/i;

/** GOG 商店連結：CheapShark 不給 GOG 連結（只有 dealID，redirect 會
 *  403）；GOG 遊戲頁 slug 也拿不到。改連 GOG 商店搜尋（/en/games?query=，
 *  注意不帶 /en/ 會 302 掉 query 參數），遊戲通常是第一筆結果。
 *  不要用 https://www.gog.com/games?query=（302 後 query 會被洗掉）。 */
function gogSearchUrl(title: string): string {
  return `https://www.gog.com/en/games?query=${encodeURIComponent(title)}`;
}

/** CheapShark releaseDate（unix 秒）→ 台北日期 YYYY-MM-DD；
 *  0 或無效就不填（該品項不參與新上市篩選）。 */
function releaseDateISO(ts: number): string | undefined {
  if (!ts || ts <= 0 || !Number.isFinite(ts)) return undefined;
  return toTaipeiDateISO(new Date(ts * 1000).toISOString());
}

/** 抓 GOG 特價全清單（CheapShark 前 5 頁、折扣大→小取前 300）。
 *  單頁失敗不影響其他頁；全部失敗回空陣列。
 *  usdToTwdRate：USD→TWD 匯率（fetchDealsPage 傳入；沒傳就自己抓一次，
 *  見 lib/fx.ts）。 */
export async function fetchGogDeals(
  usdToTwdRate?: number
): Promise<DealsCarouselItem[]> {
  const rate = usdToTwdRate ?? (await fetchUsdToTwd());
  let deals: CheapSharkDeal[];
  try {
    deals = await fetchCheapSharkDeals(GOG_STORE_ID, PAGES);
  } catch (e) {
    console.warn("[gog-deals] CheapShark GOG 特價抓取失敗：", e);
    return [];
  }
  const seen = new Set<string>();
  const items: DealsCarouselItem[] = [];
  for (const d of deals) {
    const title = d.title.trim();
    if (!title || seen.has(d.dealID)) continue;
    seen.add(d.dealID);
    const sale = Number(d.salePrice);
    const list = Number(d.normalPrice);
    const savings = Number(d.savings);
    if (
      !Number.isFinite(sale) ||
      !Number.isFinite(list) ||
      !Number.isFinite(savings) ||
      sale < 0 ||
      list <= 0
    ) {
      continue;
    }
    // 100% 免費不進特價分頁（免費走現有 freeGames 流程，不要重複列）。
    if (savings >= 100 || sale === 0) continue;
    // 原聲帶／美術書等非遊戲跳過。
    if (NON_GAME_TITLE_RE.test(title)) continue;
    const discount = Math.round(savings);
    if (discount <= 0) continue;
    const image = cheapSharkImage(d);
    if (!image) continue;
    const saleTwd = formatTwd(usdToTwd(sale, rate));
    const listTwd = formatTwd(usdToTwd(list, rate));
    const releaseDate = releaseDateISO(d.releaseDate);
    items.push({
      source: "gog",
      key: `gog-${d.dealID}`,
      title,
      image,
      url: gogSearchUrl(title),
      badge: `-${discount}%`,
      priceLine:
        list !== sale
          ? `${saleTwd}（$${sale.toFixed(2)}，原價 ${listTwd}／$${list.toFixed(2)}）`
          : `${saleTwd}（$${sale.toFixed(2)}）`,
      // CheapShark 沒有特價截止日（跟 Steam 搜尋 API 同情況，留空）。
      subLine: null,
      kind: "game",
      ...(releaseDate ? { releaseDate } : {}),
      sortKey: discount,
    });
  }
  items.sort((a, b) => b.sortKey - a.sortKey || a.key.localeCompare(b.key));
  return items.slice(0, TOP_COUNT);
}
