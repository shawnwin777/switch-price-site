import type { DealsCarouselItem } from "./deals-carousel";
import { toTaipeiDateISO } from "./deals-carousel";

/** Epic 特價（/deals EPIC 分頁用），走 Epic GraphQL 直連（country=TW）。
 *  2026-12-06 Phase 0 實測（臨時 route /api/epic-graphql-test）：
 *  Vercel 伺服器打得通 GraphQL（本機 VM 被 Cloudflare 擋 403，但
 *  Vercel 出口 IP 沒被擋；HTTP 200、paging.total 183）。
 *  查詢：searchStore（country=TW、onSale=true、category=games、
 *  sortBy=discountPercentage＋sortDir=DESC——但實測排序無效，
 *  回傳是上市日倒序（-10% 新發售在前、-90% 舊遊戲在最後一頁），
 *  所以折扣排序自己排（見下方）；單次最多回 40 筆（count=100
 *  也只回 40），要分頁抓（start=0／40／80／120／160，183 款共 5 頁）。
 *  欄位（每款）：title、urlSlug、offerType、releaseDate、
 *  price(country:"TW").totalPrice（originalPrice／discountPrice，
 *  台幣「分」，currencyCode=TWD）、promotions（截止日）、
 *  keyImages（OfferImageWide／Thumbnail）。
 *  注意事項（Phase 0 實測踩到的坑）：
 *  (1) price 欄位一定要帶 country 參數（price(country:"TW")），
 *      沒帶會報 400「Field "price" argument "country" ... required」。
 *  (2) discountSetting.discountPercentage 是「付幾成」、不是折扣 %
 *      （-10% 的遊戲它是 90；免費遊戲它是 0，跟 freeGamesPromotions
 *      的免費判斷一致）；折扣 % 一律由價格算
 *      （1 - discountPrice／originalPrice），不要用這個欄位。
 *  (3) offerType 只留 BASE_GAME（EDITION＝豪華版／特別版、ADD_ON、
 *      BUNDLE、OTHERS 都不要；本體優先）。
 *  (4) 100% 免費（discountPrice 0）不進特價分頁（免費走現有
 *      freeGames 流程，不要重複列）。
 *  (5) 截止日：找目前進行中、且 discountPercentage 跟價格算出的
 *      「付幾成」相符（±1）的 offer 取 endDate；找不到就留空
 *      （Falconeer 有兩個重疊 offer：-10% 到 12/16、-85% 到明年 2 月，
 *      只認跟價格相符的那個，不然會抓錯截止日）。
 *  (6) releaseDate 全部都有（含未來預購，如 Tropico 7 2027-01-28；
 *      未來上市日 isNewRelease 會判 false，不算新上市）。
 *  抓取失敗回空陣列（不讓整個 /deals 頁面壞掉）；呼叫端用
 *  lib/cached-data.ts 的 unstable_cache 包一層（1 小時）。 */

const EPIC_GRAPHQL_URL = "https://store.epicgames.com/graphql";
const USER_AGENT = "shawn-game-studio-deals-page/1.0";
const FETCH_TIMEOUT_MS = 20000;
/** GraphQL 單次最多回 40 筆（count 寫 100 也只回 40，見上方）。 */
const PAGE_SIZE = 40;
/** 取折扣大→小前 300 款（目前總數 183，BASE_GAME 過濾後約 155，
 *  全部都在 300 內；上限只是防未來暴增）。 */
const TOP_COUNT = 300;

const QUERY = `
  query searchStore($country: String!, $count: Int, $start: Int, $sortBy: String, $sortDir: String, $onSale: Boolean, $category: String) {
    Catalog {
      searchStore(country: $country, count: $count, start: $start, sortBy: $sortBy, sortDir: $sortDir, onSale: $onSale, category: $category) {
        paging { total count }
        elements {
          title
          urlSlug
          offerType
          releaseDate
          price(country: $country) {
            totalPrice {
              originalPrice
              discountPrice
              currencyCode
            }
          }
          promotions {
            promotionalOffers {
              promotionalOffers {
                startDate
                endDate
                discountSetting { discountPercentage }
              }
            }
          }
          keyImages { type url }
        }
      }
    }
  }
`;

interface EpicOffer {
  startDate?: string;
  endDate?: string;
  discountSetting?: { discountPercentage?: number };
}

interface EpicElement {
  title?: string;
  urlSlug?: string;
  offerType?: string;
  releaseDate?: string;
  price?: {
    totalPrice?: {
      originalPrice?: number;
      discountPrice?: number;
      currencyCode?: string;
    };
  };
  promotions?: {
    promotionalOffers?: { promotionalOffers?: EpicOffer[] }[];
  } | null;
  keyImages?: { type?: string; url?: string }[];
}

function epicImage(el: EpicElement): string | null {
  const images = Array.isArray(el.keyImages) ? el.keyImages : [];
  const isHttp = (u: unknown): u is string =>
    typeof u === "string" && u.startsWith("http");
  // GraphQL 的圖片類型跟 freeGamesPromotions 不同（OfferImageWide，
  // 不是 DieselStoreFrontWide）；heroCarouselVideo 是非 http 協定要跳過。
  const wide = images.find((k) => k.type === "OfferImageWide" && isHttp(k.url))
    ?.url;
  if (wide) return wide;
  return (
    images.find((k) => k.type === "Thumbnail" && isHttp(k.url))?.url ?? null
  );
}

/** Epic 商店連結：不用 /p/<urlSlug>——urlSlug 不可靠
 *  （UUID 會 404，正確 slug 帶 6 碼後綴、算不出來，見
 *  lib/free-games.ts epicSearchUrl）。改連 Epic 商店搜尋，
 *  遊戲一定是第一筆結果，永遠不會 404。 */
function epicSearchUrl(title: string): string {
  return `https://store.epicgames.com/en-US/browse?q=${encodeURIComponent(title)}&sortBy=relevance&sortDir=DESC&count=40`;
}

function formatTwdCents(cents: number): string {
  return `NT$ ${Math.round(cents / 100).toLocaleString("zh-Hant-TW")}`;
}

function formatTaipeiDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("zh-Hant-TW", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "Asia/Taipei",
    year: "numeric",
  }).format(d);
}

/** 抓一頁 Epic 特價（GraphQL searchStore，start＝分頁起點）。
 *  失敗拋錯（呼叫端決定重試或放棄該頁）。 */
async function fetchEpicPage(
  start: number
): Promise<{ elements: EpicElement[]; total: number }> {
  const res = await fetch(EPIC_GRAPHQL_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    },
    body: JSON.stringify({
      query: QUERY,
      variables: {
        country: "TW",
        count: PAGE_SIZE,
        start,
        sortBy: "discountPercentage",
        sortDir: "DESC",
        onSale: true,
        category: "games",
      },
    }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} Epic GraphQL start=${start}`);
  const data = (await res.json()) as {
    data?: { Catalog?: { searchStore?: { paging?: { total?: number }; elements?: EpicElement[] } } };
    errors?: unknown;
  };
  if (data.errors) {
    throw new Error(
      `Epic GraphQL 回傳 errors（start=${start}）：${JSON.stringify(data.errors).slice(0, 200)}`
    );
  }
  const searchStore = data?.data?.Catalog?.searchStore;
  return {
    elements: Array.isArray(searchStore?.elements)
      ? searchStore!.elements!
      : [],
    total:
      typeof searchStore?.paging?.total === "number"
        ? searchStore.paging.total
        : 0,
  };
}

/** 抓 Epic 特價全清單（分頁抓滿、依 urlSlug 去重、折扣大→小取前 300）。
 *  單頁失敗不影響其他頁；全部失敗回空陣列。 */
export async function fetchEpicDeals(): Promise<DealsCarouselItem[]> {
  const nowMs = Date.now();
  let first;
  try {
    first = await fetchEpicPage(0);
  } catch (e) {
    console.warn("[epic-deals] Epic GraphQL 第一頁抓取失敗：", e);
    return [];
  }
  const total = first.total;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rest =
    pages > 1
      ? await Promise.allSettled(
          Array.from({ length: pages - 1 }, (_, i) =>
            fetchEpicPage((i + 1) * PAGE_SIZE)
          )
        )
      : [];
  const allElements = [...first.elements];
  for (const p of rest) {
    if (p.status === "fulfilled") allElements.push(...p.value.elements);
    else console.warn("[epic-deals] Epic GraphQL 分頁抓取失敗：", p.reason);
  }
  const seen = new Set<string>();
  const items: DealsCarouselItem[] = [];
  for (const el of allElements) {
    const title = typeof el?.title === "string" ? el.title.trim() : "";
    const urlSlug = typeof el?.urlSlug === "string" ? el.urlSlug : "";
    if (!title || !urlSlug || seen.has(urlSlug)) continue;
    seen.add(urlSlug);
    // 本體優先：只留 BASE_GAME（EDITION／ADD_ON／BUNDLE／OTHERS 不要）。
    if (el.offerType !== "BASE_GAME") continue;
    const original = el.price?.totalPrice?.originalPrice;
    const discount = el.price?.totalPrice?.discountPrice;
    if (
      typeof original !== "number" ||
      typeof discount !== "number" ||
      !Number.isFinite(original) ||
      !Number.isFinite(discount) ||
      original <= 0 ||
      discount < 0 ||
      discount >= original
    ) {
      continue;
    }
    // 100% 免費不進特價分頁（免費走現有 freeGames 流程）。
    if (discount === 0) continue;
    const discountPct = Math.round((1 - discount / original) * 100);
    if (discountPct <= 0) continue;
    const image = epicImage(el);
    if (!image) continue;
    // 截止日：目前進行中、且「付幾成」跟價格相符（±1）的 offer。
    // discountSetting.discountPercentage 是「付幾成」（90＝付 90%），
    // 不是折扣 %；用價格算出的付幾成去對，不要直接拿它當折扣。
    const payPct = (discount / original) * 100;
    const offers =
      el.promotions?.promotionalOffers?.flatMap(
        (g) => g.promotionalOffers ?? []
      ) ?? [];
    let saleEnd: string | null = null;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (const o of offers) {
      const pay = o.discountSetting?.discountPercentage;
      if (typeof pay !== "number") continue;
      const startMs = o.startDate ? Date.parse(o.startDate) : NaN;
      const endMs = o.endDate ? Date.parse(o.endDate) : NaN;
      if (
        Number.isNaN(startMs) ||
        Number.isNaN(endMs) ||
        startMs > nowMs ||
        nowMs > endMs
      ) {
        continue;
      }
      const diff = Math.abs(pay - payPct);
      if (diff <= 1 && diff < bestDiff) {
        bestDiff = diff;
        saleEnd = formatTaipeiDate(o.endDate);
      }
    }
    const releaseDate = toTaipeiDateISO(el.releaseDate);
    items.push({
      source: "epic",
      key: `epic-${urlSlug}`,
      title,
      image,
      url: epicSearchUrl(title),
      badge: `-${discountPct}%`,
      priceLine:
        discount !== original
          ? `${formatTwdCents(discount)}（原價 ${formatTwdCents(original)}）`
          : formatTwdCents(discount),
      subLine: saleEnd ? `特價至 ${saleEnd}` : null,
      kind: "game",
      ...(releaseDate ? { releaseDate } : {}),
      sortKey: discountPct,
    });
  }
  items.sort((a, b) => b.sortKey - a.sortKey || a.key.localeCompare(b.key));
  return items.slice(0, TOP_COUNT);
}
