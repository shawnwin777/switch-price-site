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

// ---- Steam 台灣區歷史低價（2026-12-12 /steam 獨立頁）----
// exact appid 對應：POST /lookup/id/shop/61/v1（61=Steam）body ["app/<appid>"]
// → ITAD game UUID；再 POST /games/prices/v3?country=TW&shops=61 取台灣區
// Steam deal 與 historyLow。只有同時滿足下列條件才認史低，寧可漏、不要貼錯：
//  1) exact appid lookup 成功（不用標題 fuzzy match）；
//  2) deal shop 是 Steam（id 61）、currency 是 TWD；
//  3) ITAD 現價跟站上 Steam 台幣現價吻合（誤差 <= max(NT$1, 1%)），
//     避免版本／bundle 誤配；
//  4) historyLow 金額幣別也是 TWD。
// 任一不符／無 key／429／逾時都回空，頁面不顯示史低標籤、不硬湊。

export interface SteamHistoryLowInput {
  appid: number;
  finalPriceTwd: number;
}
export interface SteamHistoryLow {
  historyLowTwd: number;
  status: "new-low" | "tie-low" | null;
}

const STEAM_SHOP_ID = 61;

interface ItadPriceGame {
  id: string;
  deals?: ItadDeal[];
  historyLow?: unknown;
}

function amountOf(v: unknown): { amount: number; currency: string } | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.amount === "number" && typeof o.currency === "string") {
    return { amount: o.amount, currency: o.currency };
  }
  return null;
}

/** historyLow 形狀容錯：v3 可能在 game 層級 historyLow.all.{amount,currency}
 *  或直接 historyLow.{amount,currency}，兩種都認，幣別必須 TWD。 */
function parseHistoryLowTwd(raw: unknown): number | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const candidates = [o.all, o, (o as { price?: unknown }).price];
  for (const c of candidates) {
    const a = amountOf(c);
    if (a && a.currency === "TWD" && a.amount >= 0) return a.amount;
  }
  return null;
}

export async function fetchSteamHistoryLows(
  items: SteamHistoryLowInput[]
): Promise<Map<number, SteamHistoryLow>> {
  const out = new Map<number, SteamHistoryLow>();
  const key = process.env.ITAD_API_KEY?.trim();
  if (!key) return out;
  const paid = items.filter(
    (it) => it.appid > 0 && typeof it.finalPriceTwd === "number" && it.finalPriceTwd >= 0
  );
  if (paid.length === 0) return out;
  try {
    // 1) exact appid → ITAD UUID（分批 200）。
    const uuidByAppid = new Map<number, string>();
    for (let i = 0; i < paid.length; i += 200) {
      const batch = paid.slice(i, i + 200);
      const res = await fetch(
        `${ITAD_BASE}/lookup/id/shop/${STEAM_SHOP_ID}/v1?key=${encodeURIComponent(key)}`,
        {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify(batch.map((it) => `app/${it.appid}`)),
          signal: AbortSignal.timeout(PRICES_TIMEOUT_MS),
        }
      );
      if (!res.ok) throw new Error(`ITAD lookup HTTP ${res.status}`);
      const data = (await res.json()) as Record<string, string | null>;
      for (const it of batch) {
        const uuid = data?.[`app/${it.appid}`];
        if (typeof uuid === "string" && uuid) uuidByAppid.set(it.appid, uuid);
      }
    }
    if (uuidByAppid.size === 0) return out;
    // 2) 台灣區 Steam 價格＋史低（分批 200）。
    const gameByUuid = new Map<string, ItadPriceGame>();
    const uuids = [...new Set(uuidByAppid.values())];
    for (let i = 0; i < uuids.length; i += 200) {
      const batch = uuids.slice(i, i + 200);
      const res = await fetch(
        `${ITAD_BASE}/games/prices/v3?country=TW&shops=${STEAM_SHOP_ID}&key=${encodeURIComponent(key)}`,
        {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify(batch),
          signal: AbortSignal.timeout(PRICES_TIMEOUT_MS),
        }
      );
      if (!res.ok) throw new Error(`ITAD prices TW HTTP ${res.status}`);
      const data = (await res.json()) as ItadPriceGame[];
      if (Array.isArray(data)) {
        for (const g of data) if (g?.id) gameByUuid.set(g.id, g);
      }
    }
    // 3) 逐款驗證幣別＋現價吻合，才標史低狀態。
    for (const it of paid) {
      const uuid = uuidByAppid.get(it.appid);
      const game = uuid ? gameByUuid.get(uuid) : undefined;
      if (!game) continue;
      const deal = (game.deals ?? []).find(
        (d) => d.shop?.id === STEAM_SHOP_ID
      );
      const price = deal?.price;
      if (!price || price.currency !== "TWD" || typeof price.amount !== "number")
        continue;
      const tol = Math.max(1, it.finalPriceTwd * 0.01);
      if (Math.abs(price.amount - it.finalPriceTwd) > tol) continue;
      const low = parseHistoryLowTwd(game.historyLow);
      if (low == null) continue;
      const status =
        it.finalPriceTwd < low - 1
          ? "new-low"
          : Math.abs(it.finalPriceTwd - low) <= 1
            ? "tie-low"
            : null;
      out.set(it.appid, { historyLowTwd: low, status });
    }
    return out;
  } catch (e) {
    console.warn("[itad] Steam 史低查詢失敗（不顯示史低標籤）：", e);
    return out;
  }
}
