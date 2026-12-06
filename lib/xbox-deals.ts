// ============================================================================
// Xbox PC 特價（/deals 下方區塊）：伺服器端抓取（不需金鑰）。
// ----------------------------------------------------------------------------
// 兩段式（2026-11-23 實測台灣區都通）：
//   1. 清單：GET https://apps.microsoft.com/api/Reco/GetComputedProductsList
//        ?gl=TW&hl=zh-Hant-TW&listName=Deal&pgNo=1&noItems=100
//        &filteredCategories=AllProducts&mediaType=games
//      → 台灣 PC 商店特價清單的 productId（productsList[].productId）。
//      實測 totalCount 約 500 款；這裡取第 1–10 頁（共 1000 個 id），
//      折扣大→小取前 900 款，頁面註明總數並連去微軟商店看完整清單
//      （一次抓 500 款太重）。
//   2. 補資料：GET https://displaycatalog.mp.microsoft.com/v7.0/products
//        ?market=TW&languages=zh-Hant&bigIds=<id,...>&MS-CV=<值>
//      → 標題、圖片、台幣價。MS-CV 值裡的 + 一定要 URL-encode（%2B），否則 400。
//      價格在 DisplaySkuAvailabilities[].Availabilities[].OrderManagementData.Price：
//      MSRP vs ListPrice 算折扣％，特價結束看 Conditions.EndDate。
//      只留 CurrencyCode=TWD 且 ListPrice < MSRP 的購買選項（取最低價那個）；
//      Game Pass 等 0 元／非台幣選項不算。
// 只列 Windows.Desktop（PC）；Play Anywhere 同時有 Windows.Xbox 的也算
// （本來就是 PC 遊戲）。圖片優先 16:9 的 TitledHeroArt／SuperHeroArt，
// 沒有才用 Screenshot／BoxArt。連結用 apps.microsoft.com/detail/<id>（免 slug）。
// 快取：呼叫端用 lib/cached-data.ts 的 unstable_cache 包一層（1 小時），
// 頁面每次載入不直接打 Microsoft API。任一段失敗回空陣列、該區塊顯示空狀態。
// 新上市補充（2026-12-06 語意修正）：Reco listName=New 清單（5 頁、
// 去重後約 405 個 id）＋Display Catalog 補資料，再用 OriginalReleaseDate
// 過濾 30 天內上市——New 清單是微軟精選池、不是依上市日排序，
// 2026-12-06 實測 405 款裡只有 6 款 30 天內上市，覆蓋很薄，
// 如實記錄；沒特價的原價顯示（badge「新上市」）。
// ============================================================================

import type { DealsCarouselItem } from "./deals-carousel";
import { isNewRelease, toTaipeiDateISO } from "./deals-carousel";

export interface XboxPcDealsData {
  items: DealsCarouselItem[];
  /** 新上市補充清單（2026-12-06 語意修正）：Reco「New」清單裡 30 天內
   *  上市、但目前沒有特價的遊戲（原價顯示，badge「新上市」），已對
   *  特價清單去重；只有「新上市」模式才併入顯示，切回「全部」時不出現。 */
  newItems: DealsCarouselItem[];
  /** 抓取時間（ISO），除錯／快取觀察用。 */
  fetchedAt: string;
  /** 台灣 PC 商店特價總數（清單 API 的 totalCount）。 */
  totalCount: number;
  /** 本次列出的款數。 */
  shownCount: number;
}

const LIST_BASE =
  "https://apps.microsoft.com/api/Reco/GetComputedProductsList" +
  "?gl=TW&hl=zh-Hant-TW&listName=Deal" +
  "&filteredCategories=AllProducts&mediaType=games";
/** 清單取前 1000 個 id（10 頁 × 100），折扣大→小取前 900 款
 *  （2026-11-23 從 200 改成 350、再改成 510；2026-11-24 從 510 改成 900）；
 *  補資料每批 50 個 id、最多 3 批並行
 *  （20 款約 1 MB，50 款一批約 2.5 MB；最多 20 批跑約數秒，在 60 秒內）。
 *  Reco 台灣區總數約 500，900 可能取不滿——取到的就全列。 */
const LIST_PAGES = 10;
/** 本分頁列出的上限款數（折扣大→小）。 */
const TOP_COUNT = 900;
const LIST_PAGE_SIZE = 100;
const CATALOG_BATCH_SIZE = 50;
const CATALOG_CONCURRENCY = 3;
const CATALOG_URL = "https://displaycatalog.mp.microsoft.com/v7.0/products";
/** Display Catalog 要求的 MS-CV（固定值；+ 必須 URL-encode，見上方說明）。 */
const MS_CV = "DGU1mcuYo0WMMp+F.1";

const USER_AGENT = "shawn-game-studio-xbox-deals/1.0";

/** 單一來源失敗不拋錯到上層；偶爾瞬斷時重試一次（間隔 500ms）。 */
async function fetchJson(url: string): Promise<unknown> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      return res.json();
    } catch (e) {
      lastError = e;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw lastError;
}

function formatTwd(amount: number): string {
  return `NT$ ${Math.round(amount).toLocaleString("zh-Hant-TW")}`;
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

function toHttps(uri: string | null | undefined): string | null {
  if (!uri) return null;
  if (uri.startsWith("//")) return `https:${uri}`;
  if (uri.startsWith("https://")) return uri;
  return null;
}

interface CatalogImage {
  ImagePurpose?: string;
  Uri?: string;
  Width?: number;
}

interface CatalogAvailability {
  Conditions?: { EndDate?: string };
  OrderManagementData?: {
    Price?: {
      MSRP?: number;
      ListPrice?: number;
      CurrencyCode?: string;
    };
  };
}

interface CatalogProduct {
  ProductId?: string;
  /** Display Catalog 產品類型：Game（本體）／AddOn（DLC）等。
   *  2026-11-26 實測：Reco 特價清單 495 款全是 Game（無 DLC），
   *  但仍照欄位標 kind，萬一之後出現 AddOn 就自動進 DLC。 */
  ProductType?: string;
  /** 上市日：MarketProperties[0].OriginalReleaseDate（UTC ISO 時間，
   *  2026-12-06 實測有值，如 "2026-05-20T17:00:00.0000000Z"），
   *  轉台北日期後給「新上市」篩選用；沒有就不填。 */
  MarketProperties?: { OriginalReleaseDate?: string }[];
  LocalizedProperties?: {
    ProductTitle?: string;
    Images?: CatalogImage[];
  }[];
  DisplaySkuAvailabilities?: {
    Availabilities?: CatalogAvailability[];
  }[];
}

function pickImage(images: CatalogImage[] | undefined): string | null {
  if (!Array.isArray(images)) return null;
  const byPurpose = (purpose: string) =>
    images.find((i) => i.ImagePurpose === purpose);
  // 16:9 優先（卡片是 16:9），再退到截圖、最後盒裝圖（方形）。
  const hero =
    byPurpose("TitledHeroArt") ?? byPurpose("SuperHeroArt");
  if (hero) {
    const uri = toHttps(hero.Uri);
    if (uri) return uri;
  }
  const shot = images.find(
    (i) => i.ImagePurpose === "Screenshot" && (i.Width ?? 0) >= 1920
  );
  if (shot) {
    const uri = toHttps(shot.Uri);
    if (uri) return uri;
  }
  const box = byPurpose("BoxArt");
  if (box) {
    const uri = toHttps(box.Uri);
    if (uri) return uri;
  }
  return null;
}

function parseProducts(data: unknown): DealsCarouselItem[] {
  const root = data as { Products?: CatalogProduct[] } | null;
  const products = Array.isArray(root?.Products) ? root!.Products! : [];
  const items: DealsCarouselItem[] = [];
  for (const p of products) {
    const id = p.ProductId;
    const props = p.LocalizedProperties?.[0];
    const title = props?.ProductTitle;
    if (!id || !title) continue;
    // 只列 PC（Windows.Desktop）；Play Anywhere 同時有 Xbox 的也算。
    const firstAvail =
      p.DisplaySkuAvailabilities?.[0]?.Availabilities?.[0];
    const platforms =
      (
        firstAvail as unknown as {
          Conditions?: {
            ClientConditions?: {
              AllowedPlatforms?: { PlatformName?: string }[];
            };
          };
        }
      )?.Conditions?.ClientConditions?.AllowedPlatforms?.map(
        (x) => x.PlatformName
      ) ?? [];
    if (!platforms.includes("Windows.Desktop")) continue;
    // 全部購買選項裡找台幣、有折扣、最低價的那個。
    let best: {
      msrp: number;
      list: number;
      end: string | null;
    } | null = null;
    for (const sku of p.DisplaySkuAvailabilities ?? []) {
      for (const av of sku.Availabilities ?? []) {
        const price = av.OrderManagementData?.Price;
        const msrp = price?.MSRP;
        const list = price?.ListPrice;
        if (
          price?.CurrencyCode !== "TWD" ||
          typeof msrp !== "number" ||
          typeof list !== "number" ||
          msrp <= 0 ||
          list <= 0 ||
          list >= msrp
        )
          continue;
        if (!best || list < best.list) {
          best = { msrp, list, end: av.Conditions?.EndDate ?? null };
        }
      }
    }
    if (!best) continue;
    const image = pickImage(props?.Images);
    if (!image) continue;
    const discount = Math.round((1 - best.list / best.msrp) * 100);
    if (discount <= 0) continue;
    const end = formatTaipeiDate(best.end);
    // 本體／DLC 分類（Display Catalog ProductType：AddOn＝DLC，
    // 其餘一律算本體；Reco 特價清單實測全是 Game）。
    const kind: "game" | "dlc" =
      p.ProductType === "AddOn" ? "dlc" : "game";
    // 上市日：OriginalReleaseDate 轉台北日期；沒有就不填。
    const releaseDate = toTaipeiDateISO(
      p.MarketProperties?.[0]?.OriginalReleaseDate
    );
    items.push({
      source: "xbox",
      key: `xbox-${id}`,
      title,
      image,
      url: `https://apps.microsoft.com/detail/${id}?hl=zh-Hant&gl=TW`,
      badge: `-${discount}%`,
      priceLine: `${formatTwd(best.list)}（原價 ${formatTwd(best.msrp)}）`,
      subLine: end ? `特價至 ${end}` : null,
      kind,
      sortKey: discount,
      ...(releaseDate ? { releaseDate } : {}),
    });
  }
  // 折扣大→小。
  items.sort((a, b) => b.sortKey - a.sortKey);
  return items;
}

/** 新上市補充（2026-12-06 語意修正）：Reco「New」清單＋Display Catalog。
 *  注意：Reco 的 New 清單是微軟精選的新品池、不是依上市日排序
 *  （2026-12-06 實測第 1 頁就有 Minecraft 2022、糖果傳奇 2017 這種
 *  老遊戲），所以一定要再用 MarketProperties.OriginalReleaseDate
 *  過濾 30 天內上市；5 頁共 405 個 id 裡只有 6 款 30 天內上市，
 *  覆蓋很薄——這是來源本身的限制，如實記錄、不硬湊。
 *  沒特價的原價顯示（badge「新上市」）；有特價的也收（之後對特價
 *  清單去重、特價版優先）。 */
const NEW_LIST_BASE =
  "https://apps.microsoft.com/api/Reco/GetComputedProductsList" +
  "?gl=TW&hl=zh-Hant-TW&listName=New" +
  "&filteredCategories=AllProducts&mediaType=games";
/** New 清單取前 5 頁（共 500 個 id，實測去重後約 405 款）。 */
const NEW_LIST_PAGES = 5;

function parseNewProducts(
  data: unknown,
  platform: "pc" | "console"
): DealsCarouselItem[] {
  const root = data as { Products?: CatalogProduct[] } | null;
  const products = Array.isArray(root?.Products) ? root!.Products! : [];
  const items: DealsCarouselItem[] = [];
  for (const p of products) {
    const id = p.ProductId;
    const props = p.LocalizedProperties?.[0];
    const title = props?.ProductTitle;
    if (!id || !title) continue;
    const wanted = platform === "pc" ? "Windows.Desktop" : "Windows.Xbox";
    const firstAvail =
      p.DisplaySkuAvailabilities?.[0]?.Availabilities?.[0];
    const platforms =
      (
        firstAvail as unknown as {
          Conditions?: {
            ClientConditions?: {
              AllowedPlatforms?: { PlatformName?: string }[];
            };
          };
        }
      )?.Conditions?.ClientConditions?.AllowedPlatforms?.map(
        (x) => x.PlatformName
      ) ?? [];
    if (!platforms.includes(wanted)) continue;
    // 全部台幣購買選項裡找最低價那個（不要求有折扣；沒特價就是原價）。
    let best: { msrp: number; list: number } | null = null;
    for (const sku of p.DisplaySkuAvailabilities ?? []) {
      for (const av of sku.Availabilities ?? []) {
        const price = av.OrderManagementData?.Price;
        const msrp = price?.MSRP;
        const list = price?.ListPrice;
        if (
          price?.CurrencyCode !== "TWD" ||
          typeof msrp !== "number" ||
          typeof list !== "number" ||
          msrp <= 0 ||
          list <= 0
        )
          continue;
        if (!best || list < best.list) best = { msrp, list };
      }
    }
    if (!best) continue;
    const image = pickImage(props?.Images);
    if (!image) continue;
    const releaseDate = toTaipeiDateISO(
      p.MarketProperties?.[0]?.OriginalReleaseDate
    );
    // 只留 30 天內上市的（未來上市不算、沒日期不算）。
    if (!isNewRelease(releaseDate)) continue;
    const kind: "game" | "dlc" =
      p.ProductType === "AddOn" ? "dlc" : "game";
    const onSale = best.list < best.msrp;
    const discount = onSale
      ? Math.round((1 - best.list / best.msrp) * 100)
      : 0;
    items.push({
      source: "xbox",
      // key 跟特價清單同一套（PC：xbox-<id>、家機：xbox-console-<id>），
      // 去重時才能對上特價版。
      key: platform === "pc" ? `xbox-${id}` : `xbox-console-${id}`,
      title,
      image,
      url: `https://apps.microsoft.com/detail/${id}?hl=zh-Hant&gl=TW`,
      badge: onSale ? `-${discount}%` : "新上市",
      priceLine: onSale
        ? `${formatTwd(best.list)}（原價 ${formatTwd(best.msrp)}）`
        : formatTwd(best.list),
      subLine: null,
      kind,
      // 新上市模式依上市日新→舊排，sortKey 備用（同日再按折扣排）。
      sortKey: discount,
      ...(releaseDate ? { releaseDate } : {}),
      ...(!onSale ? { isNewReleaseOnly: true as const } : {}),
    });
  }
  return items;
}

/** 抓 Reco「New」清單裡 30 天內上市的遊戲（PC）。單一環節失敗回空。 */
export async function fetchXboxNewReleases(
  platform: "pc" | "console"
): Promise<DealsCarouselItem[]> {
  let ids: string[] = [];
  try {
    const pages = await Promise.allSettled(
      Array.from({ length: NEW_LIST_PAGES }, (_, i) =>
        fetchJson(
          `${NEW_LIST_BASE}&pgNo=${i + 1}&noItems=${LIST_PAGE_SIZE}`
        )
      )
    );
    for (const p of pages) {
      if (p.status !== "fulfilled") continue;
      const list = p.value as {
        productsList?: { productId?: string }[];
      };
      for (const prod of list.productsList ?? []) {
        if (typeof prod.productId === "string" && prod.productId) {
          ids.push(prod.productId);
        }
      }
    }
    ids = [...new Set(ids)];
  } catch (e) {
    console.warn("[xbox-deals] 新上市清單抓取失敗：", e);
    return [];
  }
  if (ids.length === 0) return [];
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += CATALOG_BATCH_SIZE) {
    batches.push(ids.slice(i, i + CATALOG_BATCH_SIZE));
  }
  const items: DealsCarouselItem[] = [];
  try {
    for (let i = 0; i < batches.length; i += CATALOG_CONCURRENCY) {
      const chunk = batches.slice(i, i + CATALOG_CONCURRENCY);
      const settled = await Promise.allSettled(
        chunk.map(async (batch) => {
          const url =
            `${CATALOG_URL}?market=TW&languages=zh-Hant` +
            `&bigIds=${encodeURIComponent(batch.join(","))}` +
            `&MS-CV=${encodeURIComponent(MS_CV)}`;
          return parseNewProducts(await fetchJson(url), platform);
        })
      );
      for (const s of settled) {
        if (s.status === "fulfilled") items.push(...s.value);
        else console.warn("[xbox-deals] 新上市 Display Catalog 其中一批失敗：", s.reason);
      }
    }
  } catch (e) {
    console.warn("[xbox-deals] 新上市 Display Catalog 補資料失敗：", e);
    return [];
  }
  // 去重（同一款多個版本時留第一個），上市日新→舊。
  const seen = new Set<string>();
  return items
    .filter((it) => {
      if (seen.has(it.key)) return false;
      seen.add(it.key);
      return true;
    })
    .sort(
      (a, b) =>
        (b.releaseDate ?? "").localeCompare(a.releaseDate ?? "") ||
        b.sortKey - a.sortKey
    );
}

/** 抓台灣 PC 商店特價（前 900 款，折扣大→小）。單一環節失敗回空。 */
export async function fetchXboxPcDeals(): Promise<XboxPcDealsData> {
  const nowMs = Date.now();
  const empty: XboxPcDealsData = {
    items: [],
    newItems: [],
    fetchedAt: new Date(nowMs).toISOString(),
    totalCount: 0,
    shownCount: 0,
  };
  let ids: string[] = [];
  let totalCount = 0;
  try {
    const pages = await Promise.allSettled(
      Array.from({ length: LIST_PAGES }, (_, i) =>
        fetchJson(
          `${LIST_BASE}&pgNo=${i + 1}&noItems=${LIST_PAGE_SIZE}`
        )
      )
    );
    for (const p of pages) {
      if (p.status !== "fulfilled") continue;
      const list = p.value as {
        productsList?: { productId?: string }[];
        totalCount?: number;
      };
      totalCount = totalCount || list.totalCount || 0;
      for (const prod of list.productsList ?? []) {
        if (typeof prod.productId === "string" && prod.productId) {
          ids.push(prod.productId);
        }
      }
    }
    ids = [...new Set(ids)].slice(0, LIST_PAGES * LIST_PAGE_SIZE);
  } catch (e) {
    console.warn("[xbox-deals] 特價清單抓取失敗：", e);
    return empty;
  }
  if (ids.length === 0) return { ...empty, totalCount };
  // 補資料：每批 50 個 id，最多 3 批並行。
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += CATALOG_BATCH_SIZE) {
    batches.push(ids.slice(i, i + CATALOG_BATCH_SIZE));
  }
  let items: DealsCarouselItem[] = [];
  try {
    const results: DealsCarouselItem[][] = [];
    for (let i = 0; i < batches.length; i += CATALOG_CONCURRENCY) {
      const chunk = batches.slice(i, i + CATALOG_CONCURRENCY);
      const settled = await Promise.allSettled(
        chunk.map(async (batch) => {
          const url =
            `${CATALOG_URL}?market=TW&languages=zh-Hant` +
            `&bigIds=${encodeURIComponent(batch.join(","))}` +
            `&MS-CV=${encodeURIComponent(MS_CV)}`;
          return parseProducts(await fetchJson(url));
        })
      );
      for (const s of settled) {
        if (s.status === "fulfilled") results.push(s.value);
        else console.warn("[xbox-deals] Display Catalog 其中一批失敗：", s.reason);
      }
    }
    const seen = new Set<string>();
    items = results
      .flat()
      .filter((it) => {
        if (seen.has(it.key)) return false;
        seen.add(it.key);
        return true;
      })
      .sort((a, b) => b.sortKey - a.sortKey)
      .slice(0, TOP_COUNT);
  } catch (e) {
    console.warn("[xbox-deals] Display Catalog 補資料失敗：", e);
    return { ...empty, totalCount };
  }
  // 新上市補充（Reco「New」清單另外抓，失敗不拖垮特價清單）：
  // 對特價清單去重，特價版優先。
  let newItems: DealsCarouselItem[] = [];
  try {
    const seen = new Set(items.map((it) => it.key));
    newItems = (await fetchXboxNewReleases("pc")).filter((it) => {
      if (seen.has(it.key)) return false;
      seen.add(it.key);
      return true;
    });
  } catch (e) {
    console.warn("[xbox-deals] 新上市補充抓取失敗：", e);
  }
  return {
    items,
    newItems,
    fetchedAt: new Date(nowMs).toISOString(),
    totalCount,
    shownCount: items.length,
  };
}
