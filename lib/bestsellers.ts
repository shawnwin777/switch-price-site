// 熱門遊戲（/bestsellers，2026-12-06 新增）：美國 Nintendo eShop 暢銷榜
// 前 48 名。shawn 選了方案 B（暢銷榜前 30 名），2026-12-06 12:20 改
// 前 48 名（頁面四欄格，48 款＝12 排，比較舒服）。任天堂從來不公開
// 逐遊戲的下載次數，榜單只有名次、沒有數字，且 2025-04-30 韌體 20.0.0
// 後改照近 3 天銷售額排，不再是下載數——卡片跟頁面都只寫名次／款數，
// 絕對不寫下載次數（沒有這個數字）。
//
// 地區選美國（2026-12-06 實查）：
//   - 台灣官方沒有公開榜單（nintendo.com/zh-hant 轉址到
//     nintendo.com/us/zh-hant 404），沒得抓；
//   - 日本店（store-jp.nintendo.com）雖有「ソフトダウンロードランキン
//     グ」頁，但整頁是 JS 空殼、資料走 Demandware API，curl 抓不到；
//   - 美國店（nintendo.com/us/store/games/best-sellers/）curl 直接回
//     200、__NEXT_DATA__ 裡就有排好序的 merchandisedGrid（99 款，
//     含 name／nsuid／platform），取前 48 名就是榜單，穩定可抓。
// 比對（寧可漏掉、不要貼錯，跟目錄同步同一套嚴格規則）：
//   1. NSUID 精確比對：榜單 nsuid → game_region_ids.title_id 或
//      games.title_id（US 編號目前只有 911 款，命中率低，只當第一關）；
//   2. 標題嚴格比對：normalizeTitle（catalog-sources.ts）正規化後
//      完全相等才算（title_en 優先）；候選先用 ilike 核心詞縮小範圍，
//      再逐一正規化比對，不相等的一律不要。
//   2026-12-06 實測（30 名版）：前 30 名全部比對到（NSUID 4 款＋標題 26 款）。
//   同款不同平台版本（例：Hogwarts Legacy Switch／Switch 2、Minecraft
//   Dungeons II Switch／Switch 2）榜單上是兩個名次，DB 裡沒有分開的
//   Switch 2 Edition 列時會對到同一款——名次照榜單保留、平台徽章用
//   榜單的平台，不把名次合併（合併會讓名次跳號）。
// 快取：跟其他列表頁同一套（lib/cached-data.ts，1 小時）；抓榜單失敗
// 或比對到 0 款時回 unavailable、不快取空結果，頁面顯示「目前抓不到」。
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeTitle } from "./catalog-sources";
import { fetchGamesByIdsPublic } from "./data";
import type { GameWithPrices } from "./types";

/** 美國 eShop 暢銷榜頁面（任天堂美國官網商店 Best Sellers）。 */
export const US_BESTSELLERS_URL =
  "https://www.nintendo.com/us/store/games/best-sellers/";
/** 榜單取前幾名（eShop 暢銷榜 Top 48：shawn 2026-12-06 選方案 B 前 30 名，
 *  同日 12:20 改前 48 名＝四欄 12 排）。 */
export const BESTSELLERS_TAKE = 48;
/** 榜單來源標示（頁面／卡片用；誠實標示是美國榜，不是台灣榜）。 */
export const BESTSELLERS_SOURCE = "美國 Nintendo eShop 暢銷榜";

/** 榜單上一筆：名次＋官網標題＋NSUID＋榜單平台。 */
export interface BestsellerChartEntry {
  rank: number;
  name: string;
  nsuid: string;
  /** 榜單上的平台（"Switch"／"Switch 2"，同款不同平台版本分開排名用）。 */
  platform: string;
}

/** 比對到的一筆：榜單名次＋DB 遊戲（價格／讚數／收藏數同其他列表頁）。 */
export interface BestsellerItem extends BestsellerChartEntry {
  game: GameWithPrices;
}

export interface BestsellersResult {
  items: BestsellerItem[];
  /** 榜單筆數（固定 48，抓到的榜單長度）。 */
  chartTotal: number;
  /** 實際比對到的款數（卡片／頁面顯示這個，不寫下載次數）。 */
  matchedTotal: number;
  /** 榜單抓取時間（ISO，頁面顯示「榜單更新時間」用，台北時間）。 */
  fetchedAt: string;
  source: string;
  /** 抓榜單失敗或比對到 0 款（顯示「目前抓不到」用，不快取）。 */
  unavailable: boolean;
}

const FETCH_TIMEOUT_MS = 20000;
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

/** 榜單平台代碼 → 顯示用平台名（grid item 的 platform.code／label）。 */
function chartPlatform(item: {
  platform?: { code?: string; label?: string } | string | null;
  platformCode?: string | null;
}): string {
  const code =
    typeof item.platform === "object"
      ? item.platform?.code
      : (item.platformCode ?? null);
  if (code === "NINTENDO_SWITCH_2") return "Switch 2";
  if (code === "NINTENDO_SWITCH") return "Switch";
  const label =
    typeof item.platform === "object"
      ? item.platform?.label
      : typeof item.platform === "string"
        ? item.platform
        : null;
  if (label && /switch\s*2/i.test(label)) return "Switch 2";
  return "Switch";
}

/** 抓美國暢銷榜頁面、取 __NEXT_DATA__ 裡排好序的 merchandisedGrid 前 48 名。
 *  結構變了（grid 不見／筆數太少／缺 name／nsuid）就拋錯，呼叫端回
 *  unavailable、不快取壞結果。 */
export async function fetchUsBestsellersChart(): Promise<
  BestsellerChartEntry[]
> {
  const res = await fetch(US_BESTSELLERS_URL, {
    headers: { "User-Agent": BROWSER_UA },
    // ISR 頁面（2026-12-13）：no-store 會讓靜態產生直接失敗；
    // 改 fetch 層 1 小時 revalidate，跟頁面 ISR 同步。
    next: { revalidate: 3600 },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`美國暢銷榜 HTTP ${res.status}`);
  }
  const html = await res.text();
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error("美國暢銷榜頁面沒有 __NEXT_DATA__");
  const data = JSON.parse(m[1]) as unknown;
  const grid = (data as { props?: { pageProps?: { page?: { content?: { merchandisedGrid?: unknown } } } } })
    ?.props?.pageProps?.page?.content?.merchandisedGrid;
  if (!Array.isArray(grid) || grid.length < 10) {
    throw new Error(
      `美國暢銷榜 merchandisedGrid 異常（${Array.isArray(grid) ? grid.length : "不是陣列"}）`
    );
  }
  const seen = new Set<string>();
  const chart: BestsellerChartEntry[] = [];
  for (const item of grid as Array<Record<string, unknown>>) {
    const name = typeof item.name === "string" ? item.name.trim() : "";
    const nsuid = typeof item.nsuid === "string" ? item.nsuid.trim() : "";
    if (!name || !/^\d+$/.test(nsuid) || seen.has(nsuid)) continue;
    seen.add(nsuid);
    chart.push({
      rank: chart.length + 1,
      name,
      nsuid,
      platform: chartPlatform(
        item as unknown as Parameters<typeof chartPlatform>[0]
      ),
    });
    if (chart.length >= BESTSELLERS_TAKE) break;
  }
  if (chart.length < 10) {
    throw new Error(`美國暢銷榜有效筆數太少（${chart.length}）`);
  }
  return chart;
}

/** 標題比對的候選縮小範圍用核心詞：NFKD 後取 ASCII 單字（≥3 字元），
 *  去掉 the／a／an／and／of／for／with／from／ii／iii／iv／version／
 *  edition 這種通用詞。只做漏斗用，真正的比對是 normalizeTitle 完全
 *  相等（見 matchByTitle）。 */
const FUNNEL_STOPWORDS = new Set([
  "the",
  "a",
  "an",
  "and",
  "of",
  "for",
  "with",
  "from",
  "ii",
  "iii",
  "iv",
  "version",
  "edition",
]);

function funnelWords(name: string): string[] {
  return String(name)
    .normalize("NFKD")
    .replace(/[™®©℠]/g, "")
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w.length >= 3)
    .filter((w) => /^[A-Za-z0-9]+$/.test(w))
    .filter((w) => !FUNNEL_STOPWORDS.has(w.toLowerCase()));
}

/** 單筆榜單標題 → DB 遊戲 id（嚴格比對：正規化後完全相等才算）。
 *  候選先用 ilike 核心詞（3 詞 AND → 2 詞 → 1 詞）縮小範圍，核心詞
 *  同時對 title_en／title_zh／title_ja 下 or（例：寶可夢火紅版的
 *  "(English)" 只在 title_zh，不在 title_en，只查 title_en 會漏），
 *  再逐一正規化比對；多筆完全相等時優先榜單平台（Switch 2 榜單優先
 *  Switch 2 列）。找不到或查詢出錯回 null（跳過，不要硬湊、不要因為
 *  單筆出錯拖垮整張榜單）。 */
async function matchByTitle(
  db: SupabaseClient,
  name: string,
  platform: string,
  hideAdult: boolean
): Promise<string | null> {
  const want = normalizeTitle(name);
  if (!want) return null;
  const words = funnelWords(name);
  if (words.length === 0) return null;
  const preferPlatform = platform === "Switch 2" ? "Switch 2" : "Switch";
  for (let n = Math.min(3, words.length); n >= 1; n--) {
    const slice = words.slice(0, n);
    // 同一組核心詞最多查三次：到 Supabase 的連線偶爾會閃斷（空回應／
    // IncompleteRead），或在目錄同步大量寫入的當下回傳不完整結果；
    // 查不到先等 1 秒重查，還是查不到才降核心詞數量；重查也失敗就當
    // 這筆沒比對到（跳過，不拖垮整張榜單；下一個小時重抓時還會再補）。
    let data: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        let q = db
          .from("games")
          .select("id,title_zh,title_en,title_ja,platform")
          .eq("is_unnamed", false)
          .limit(200);
        if (hideAdult) q = q.eq("is_porn", false);
        // 核心詞是純 ASCII 字母數字（funnelWords 已過濾），直接拼進
        // or 條件是安全的；三個標題欄位任一命中就算候選。
        for (const w of slice) {
          q = q.or(
            `title_en.ilike.*${w}*,title_zh.ilike.*${w}*,title_ja.ilike.*${w}*`
          );
        }
        const { data: rows, error } = await q;
        if (!error && Array.isArray(rows)) {
          data = rows;
          break;
        }
      } catch {
        // 連線閃斷：重查一次。
      }
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    if (!Array.isArray(data)) continue;
    const exact = (data as Array<{
      id: string;
      title_zh: string | null;
      title_en: string | null;
      title_ja: string | null;
      platform: string | null;
    }>).filter((g) =>
      [g.title_en, g.title_zh, g.title_ja].some(
        (t) => normalizeTitle(t) === want
      )
    );
    if (exact.length === 0) continue;
    const preferred = exact.find((g) => g.platform === preferPlatform);
    return (preferred ?? exact[0]).id;
  }
  return null;
}

/** 熱門遊戲列表（/bestsellers 即時版；頁面改走快取版，邏輯相同）。
 *  流程：抓美國暢銷榜前 48 名 → NSUID 精確比對 → 標題嚴格比對 →
 *  成人過濾（hideAdult 時色情遊戲在 DB 層／查詢後排除）→ 依榜單名次
 *  讀遊戲＋價格。比對不上的跳過，matchedTotal 誠實顯示比對到的款數。 */
export async function fetchBestsellersPublic(
  db: SupabaseClient,
  hideAdult = true
): Promise<BestsellersResult> {
  const empty: BestsellersResult = {
    items: [],
    chartTotal: 0,
    matchedTotal: 0,
    fetchedAt: "",
    source: BESTSELLERS_SOURCE,
    unavailable: true,
  };
  let chart: BestsellerChartEntry[];
  try {
    chart = await fetchUsBestsellersChart();
  } catch (err) {
    console.warn(
      "[bestsellers] 美國暢銷榜抓取失敗：",
      err instanceof Error ? err.message : String(err)
    );
    return empty;
  }
  if (chart.length === 0) return empty;

  // 第一關：NSUID 精確比對（game_region_ids.title_id 或 games.title_id）。
  const nsuids = [...new Set(chart.map((c) => c.nsuid))];
  const nsuidToGameId = new Map<string, string>();
  try {
    const { data: regionRows } = await db
      .from("game_region_ids")
      .select("game_id,title_id")
      .in("title_id", nsuids);
    for (const r of (regionRows ?? []) as Array<{
      game_id: string;
      title_id: string;
    }>) {
      if (!nsuidToGameId.has(r.title_id)) {
        nsuidToGameId.set(r.title_id, r.game_id);
      }
    }
    const { data: titleRows } = await db
      .from("games")
      .select("id,title_id")
      .in("title_id", nsuids);
    for (const r of (titleRows ?? []) as Array<{
      id: string;
      title_id: string | null;
    }>) {
      if (r.title_id && !nsuidToGameId.has(r.title_id)) {
        nsuidToGameId.set(r.title_id, r.id);
      }
    }
  } catch (err) {
    console.warn(
      "[bestsellers] NSUID 比對查詢失敗：",
      err instanceof Error ? err.message : String(err)
    );
  }

  // 第二關：標題嚴格比對（沒被 NSUID 比對到的才跑；單筆出錯就當
  // 沒比對到，不拖垮整張榜單）。並行度壓在 6：四十多筆同時打 PostgREST
  // 會讓連線閃斷（實測整批並行時偶有單筆查不到、重查也失敗；分批後
  // 穩定；下一個小時快取重抓時還會再補）。
  const titleMatched = new Map<number, string>();
  const unmatched = chart
    .map((entry, i) => ({ entry, i }))
    .filter(({ entry }) => !nsuidToGameId.has(entry.nsuid));
  const TITLE_MATCH_CONCURRENCY = 6;
  for (
    let s = 0;
    s < unmatched.length;
    s += TITLE_MATCH_CONCURRENCY
  ) {
    await Promise.all(
      unmatched.slice(s, s + TITLE_MATCH_CONCURRENCY).map(async ({ entry, i }) => {
        try {
          const id = await matchByTitle(
            db,
            entry.name,
            entry.platform,
            hideAdult
          );
          if (id) titleMatched.set(i, id);
        } catch {
          // 單筆比對出錯就跳過。
        }
      })
    );
  }

  // 依榜單名次組裝 game id（比對不上的 slot 為 null，跳過）。
  const orderedIds: Array<string | null> = chart.map(
    (c, i) => nsuidToGameId.get(c.nsuid) ?? titleMatched.get(i) ?? null
  );
  const matchedIdx = chart
    .map((_, i) => i)
    .filter((i) => orderedIds[i] !== null);
  if (matchedIdx.length === 0) return empty;

  // 成人過濾：NSUID 比對到的也可能含色情遊戲（is_porn 不在 GAME_COLUMNS，
  // 另外查一次再排除；標題比對那關查詢時已下 is_porn=false）。
  let allowed = new Set(matchedIdx.map((i) => orderedIds[i] as string));
  if (hideAdult) {
    const { data: pornRows } = await db
      .from("games")
      .select("id,is_porn")
      .in("id", [...allowed]);
    const pornIds = new Set(
      ((pornRows ?? []) as Array<{ id: string; is_porn: boolean }>)
        .filter((r) => r.is_porn)
        .map((r) => r.id)
    );
    allowed = new Set([...allowed].filter((id) => !pornIds.has(id)));
  }
  const finalIdx = matchedIdx.filter((i) =>
    allowed.has(orderedIds[i] as string)
  );
  if (finalIdx.length === 0) return empty;

  // 依榜單名次讀遊戲＋價格（重複 id 會回傳兩次，對應兩個名次）。
  const finalIds = finalIdx.map((i) => orderedIds[i] as string);
  const games = await fetchGamesByIdsPublic(db, finalIds);
  const byId = new Map<string, GameWithPrices>();
  for (const g of games) {
    if (!byId.has(g.id)) byId.set(g.id, g);
  }
  const items: BestsellerItem[] = [];
  for (const i of finalIdx) {
    const game = byId.get(orderedIds[i] as string);
    if (!game) continue;
    items.push({ ...chart[i], game });
  }
  if (items.length === 0) return empty;
  return {
    items,
    chartTotal: chart.length,
    matchedTotal: items.length,
    fetchedAt: new Date().toISOString(),
    source: BESTSELLERS_SOURCE,
    unavailable: false,
  };
}
