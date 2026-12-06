/** IsThereAnyDeal（ITAD）折扣 % 補充，給 Ubisoft 特價分頁用。
 *  背景：Ubisoft 商店改版後官方來源拿不到原價（見 lib/ubisoft-deals.ts），
 *  折扣 % 改由 ITAD 的 Ubisoft Store 價格算。
 *  流程：標題搜尋（GET /games/search/v1）嚴格比對 → 批次取價
 *  （POST /games/prices/v3?country=US&deals=true）→ 取 shop 名含
 *  Ubisoft 的那筆 deal 的 cut（折扣 %）＋現價，再跟 Ubisoft 特價
 *  交叉驗證（現價誤差超過 max($0.05, 2%) 就不認）。
 *  嚴格比對（寧可漏、不要貼錯）：標題正規化後要完全相等才認；
 *  對不到、價格對不上、ITAD 失敗（429／逾時／無 key）都回空，
 *  呼叫端維持「特價」badge、不顯示折扣 %，頁面不受影響。
 *  只算折扣 %：幣別不影響 %，一律用 US 區價格算；台幣顯示
 *  維持原本美元轉台幣（lib/fx.ts），這裡不動。
 *  呼叫次數：每小時快取更新一次，約 31 次搜尋＋1 次取價，
 *  遠低於免費額度 1000 req／5 min；429 直接放棄本輪、下小時再試。
 *  Key 只在伺服器端讀 process.env.ITAD_API_KEY（Vercel env，
 *  production），絕不進前端、絕不寫進程式碼。 */

const ITAD_BASE = "https://api.isthereanydeal.com";
const SEARCH_TIMEOUT_MS = 10_000;
const PRICES_TIMEOUT_MS = 15_000;
/** 同時在途的搜尋數（31 款分批打，總耗時約 2 秒內）。 */
const SEARCH_CONCURRENCY = 6;

export interface UbisoftDiscountInput {
  /** 品項 key（ubisoft-...），回傳 Map 用它對應回品項。 */
  key: string;
  /** 卡片標題（含版本副標，如 "Tom Clancy's The Division 2 - Battle for Brooklyn"）。 */
  title: string;
  /** Ubisoft 特價（美元），交叉驗證用。 */
  saleUsd: number;
}

/** 標題正規化：小寫、去 ’、非英數轉空白、壓空白。
 *  "Tom Clancy's The Division 2 - Battle for Brooklyn"
 *  → "tom clancy s the division 2 battle for brooklyn"。 */
export function normalizeItadTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

interface ItadSearchHit {
  id: string;
  title: string;
  type?: string;
}

interface ItadDeal {
  shop?: { id?: number; name?: string };
  price?: { amount?: number; currency?: string };
  regular?: { amount?: number };
  cut?: number;
}

async function itadSearch(
  key: string,
  title: string
): Promise<ItadSearchHit[]> {
  const url =
    `${ITAD_BASE}/games/search/v1?title=${encodeURIComponent(title)}` +
    `&results=5&key=${encodeURIComponent(key)}`;
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`ITAD search HTTP ${res.status}`);
  const data = (await res.json()) as ItadSearchHit[];
  return Array.isArray(data) ? data : [];
}

async function itadPrices(
  key: string,
  ids: string[]
): Promise<Map<string, ItadDeal[]>> {
  const url = `${ITAD_BASE}/games/prices/v3?country=US&deals=true&key=${encodeURIComponent(key)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(ids),
    signal: AbortSignal.timeout(PRICES_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`ITAD prices HTTP ${res.status}`);
  const data = (await res.json()) as {
    id: string;
    deals?: ItadDeal[];
  }[];
  const out = new Map<string, ItadDeal[]>();
  if (Array.isArray(data)) {
    for (const g of data) {
      if (g?.id && Array.isArray(g.deals)) out.set(g.id, g.deals);
    }
  }
  return out;
}

/** 查一批 Ubisoft 品項的折扣 %，回傳 item key → cut（0–100 的整數）。
 *  沒有 key 或任何一步失敗都回空 Map（呼叫端維持無折扣顯示）。 */
export async function fetchUbisoftDiscounts(
  items: UbisoftDiscountInput[]
): Promise<Map<string, number>> {
  const empty = new Map<string, number>();
  const key = process.env.ITAD_API_KEY?.trim();
  if (!key) return empty;
  const paid = items.filter((it) => it.key && it.title && it.saleUsd > 0);
  if (paid.length === 0) return empty;
  try {
    // 1) 逐款搜尋＋嚴格比對（分批並行）。
    const idByKey = new Map<string, string>();
    for (let i = 0; i < paid.length; i += SEARCH_CONCURRENCY) {
      const batch = paid.slice(i, i + SEARCH_CONCURRENCY);
      const found = await Promise.all(
        batch.map(async (it) => {
          try {
            const hits = await itadSearch(key, it.title);
            const want = normalizeItadTitle(it.title);
            const hit = hits.find(
              (h) => h?.id && normalizeItadTitle(h.title ?? "") === want
            );
            return { key: it.key, id: hit?.id ?? null };
          } catch {
            return { key: it.key, id: null };
          }
        })
      );
      for (const f of found) if (f.id) idByKey.set(f.key, f.id);
    }
    if (idByKey.size === 0) return empty;
    // 2) 一次取價，挑 Ubisoft 商店那筆 deal。
    const prices = await itadPrices(key, [...idByKey.values()]);
    const out = new Map<string, number>();
    for (const it of paid) {
      const id = idByKey.get(it.key);
      if (!id) continue;
      const deals = prices.get(id) ?? [];
      const ubi = deals.find((d) =>
        (d.shop?.name ?? "").toLowerCase().includes("ubisoft")
      );
      if (!ubi) continue;
      const cut = ubi.cut;
      const price = ubi.price?.amount;
      if (typeof cut !== "number" || cut <= 0 || cut >= 100) continue;
      if (typeof price !== "number") continue;
      // 3) 現價交叉驗證：ITAD 現價要跟 Ubisoft 特價吻合，
      //    否則可能是同名不同版本，寧可不顯示。
      const tol = Math.max(0.05, it.saleUsd * 0.02);
      if (Math.abs(price - it.saleUsd) > tol) continue;
      out.set(it.key, Math.round(cut));
    }
    return out;
  } catch (e) {
    console.warn("[itad] Ubisoft 折扣補充失敗（維持無折扣顯示）：", e);
    return empty;
  }
}
