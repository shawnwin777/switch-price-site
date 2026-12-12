import { createHash } from "node:crypto";
import { unstable_cache } from "next/cache";
import { getAdultState } from "./adult-auth";
import { filterPornItems } from "./adult-filter";
import { getCachedDealsPage, getCachedSteamNew } from "./cached-data";
import { taipeiTodayISO, type DealsCarouselItem } from "./deals-carousel";
import { fetchSteamHistoryLows } from "./itad";
import {
  enrichSteamItems,
  loadSteamMetadata,
  steamCoverage,
  type SteamCoverage,
} from "./steam-metadata";
import {
  GENRE_LABEL,
  languageLabel,
  playerModeLabel,
  querySteamItems,
  type SteamCounts,
  type SteamQuery,
} from "./steam-core.mjs";

// /steam 獨立頁資料真相（2026-12-12）：頁面初始渲染與 /api/steam-deals
// 共用這裡，篩選／排序／counts 只寫在 lib/steam-core.mjs 一處。
// 清單口徑：Steam 特價前 1500（本體 1200＋DLC 300）＋限時免費；
// 新上市模式再併入 30 天內上市補充清單（含原價品項）。
// 成人過濾在 loadDealsPageData 已做完，counts 在過濾後清單上算。

export interface SteamDealItem extends Omit<DealsCarouselItem, "appid" | "kind" | "discountPct" | "originalPriceTwd" | "finalPriceTwd" | "isLimitedFree" | "saleEndsAt" | "genreKeys" | "hasTraditionalChinese" | "hasSimplifiedChinese" | "languageKnown" | "reviewLabel" | "reviewPositivePct" | "reviewTotal" | "historyLowTwd" | "historyLowStatus"> {
  appid: number | null;
  kind: "game" | "dlc";
  discountPct: number | null;
  originalPriceTwd: number | null;
  finalPriceTwd: number | null;
  isLimitedFree: boolean;
  saleEndsAt: string | null;
  genreKeys: string[];
  genreLabels: string[];
  playerModeLabel: string | null;
  languageLabel: string | null;
  hasTraditionalChinese: boolean;
  hasSimplifiedChinese: boolean;
  languageKnown: boolean;
  reviewLabel: string | null;
  reviewPositivePct: number | null;
  reviewTotal: number | null;
  historyLowTwd: number | null;
  historyLowStatus: "new-low" | "tie-low" | null;
}

export interface SteamPageResult {
  items: SteamDealItem[];
  total: number;
  page: number;
  totalPages: number;
  pageSize: number;
  counts: SteamCounts;
  query: SteamQuery;
  /** 台灣區 Steam 特價中總款數（搜尋 API total_count）。 */
  steamTotalCount: number;
  /** 本站收錄口徑：特價前 1500＋限時免費款數。 */
  listedCount: number;
  limitedFreeCount: number;
  steamFromFallback: boolean;
  coverage: SteamCoverage;
  historyLowAvailable: boolean;
  fetchedAt: string;
  showAdult: boolean;
  isLoggedIn: boolean;
}

function toSteamDealItem(it: DealsCarouselItem): SteamDealItem {
  const genreKeys = it.genreKeys ?? [];
  return {
    ...it,
    appid: it.appid ?? null,
    kind: it.kind === "dlc" ? "dlc" : "game",
    discountPct: it.discountPct ?? null,
    originalPriceTwd: it.originalPriceTwd ?? null,
    finalPriceTwd: it.finalPriceTwd ?? null,
    isLimitedFree: it.isLimitedFree === true,
    saleEndsAt: it.saleEndsAt ?? null,
    genreKeys,
    genreLabels: genreKeys.map((k) => GENRE_LABEL[k] ?? k),
    playerModes: it.playerModes ?? null,
    playerModeLabel: playerModeLabel(it.playerModes),
    languageLabel: languageLabel(it),
    hasTraditionalChinese: it.hasTraditionalChinese === true,
    hasSimplifiedChinese: it.hasSimplifiedChinese === true,
    languageKnown: it.languageKnown === true,
    reviewLabel: it.reviewLabel ?? null,
    reviewPositivePct: it.reviewPositivePct ?? null,
    reviewTotal: it.reviewTotal ?? null,
    historyLowTwd: it.historyLowTwd ?? null,
    historyLowStatus: it.historyLowStatus ?? null,
  };
}

async function loadHistoryLows(items: DealsCarouselItem[]) {
  const inputs = items
    .filter(
      (it) =>
        typeof it.appid === "number" &&
        typeof it.finalPriceTwd === "number"
    )
    .map((it) => ({
      appid: it.appid as number,
      finalPriceTwd: it.finalPriceTwd as number,
    }));
  if (inputs.length === 0) return new Map();
  const hash = createHash("sha256")
    .update(inputs.map((i) => `${i.appid}:${i.finalPriceTwd}`).join(","))
    .digest("hex")
    .slice(0, 16);
  const cached = unstable_cache(
    async () => {
      const map = await fetchSteamHistoryLows(inputs);
      return Object.fromEntries(map.entries());
    },
    ["steam-history-low-v1", hash],
    { revalidate: 6 * 3600, tags: ["steam-history-low"] }
  );
  try {
    const record = await cached();
    return new Map(
      Object.entries(record).map(([k, v]) => [Number(k), v])
    );
  } catch {
    return new Map();
  }
}

export async function loadSteamPage(
  query: SteamQuery
): Promise<SteamPageResult> {
  // 精簡載入：只拿 Steam 相關快取，不拖 Xbox／Game Pass 等其他平台；
  // 新上市補充清單（約 4800 款）只在新上市模式才載入，避免冷快取逾時。
  const [deals, steamNewRaw, adult] = await Promise.all([
    getCachedDealsPage().catch(() => null),
    query.newOnly
      ? getCachedSteamNew().catch(() => [] as DealsCarouselItem[])
      : Promise.resolve([] as DealsCarouselItem[]),
    getAdultState(),
  ]);
  const hideAdult = !adult.showAdult;
  const steam = filterPornItems(deals?.steam ?? [], hideAdult);
  const steamFree = filterPornItems(deals?.steamFree ?? [], hideAdult);
  const base = [...steam, ...steamFree];
  const supplement = filterPornItems(steamNewRaw, hideAdult).filter(
    (it) => !base.some((b) => b.key === it.key)
  );
  const data = {
    steam,
    steamFree,
    steamNew: supplement,
    steamTotalCount: deals?.steamTotalCount ?? 0,
    steamFromFallback: deals?.steamFromFallback ?? false,
    fetchedAt: deals?.fetchedAt ?? "",
    showAdult: adult.showAdult,
    isLoggedIn: adult.isLoggedIn,
  };
  const universeRaw = [...base, ...supplement];
  const appids = universeRaw
    .map((it) => it.appid)
    .filter((n): n is number => typeof n === "number");
  const [metadata, history] = await Promise.all([
    loadSteamMetadata(appids),
    loadHistoryLows(base),
  ]);
  const enriched = enrichSteamItems(universeRaw, metadata).map((it) => {
    const low = it.appid ? history.get(it.appid) : undefined;
    return low
      ? { ...it, historyLowTwd: low.historyLowTwd, historyLowStatus: low.status }
      : it;
  });
  const result = querySteamItems(enriched, query, {
    pageSize: 30,
    todayIso: taipeiTodayISO(),
  });
  return {
    items: result.items.map(toSteamDealItem),
    total: result.total,
    page: result.page,
    totalPages: result.totalPages,
    pageSize: result.pageSize,
    counts: result.counts,
    query: { ...query, page: result.page },
    steamTotalCount: data.steamTotalCount,
    listedCount: data.steam.length,
    limitedFreeCount: data.steamFree.length,
    steamFromFallback: data.steamFromFallback,
    coverage: steamCoverage(enriched),
    historyLowAvailable: history.size > 0,
    fetchedAt: data.fetchedAt,
    showAdult: data.showAdult,
    isLoggedIn: data.isLoggedIn,
  };
}
