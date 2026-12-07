import { getAdultState } from "./adult-auth";
import { filterPornItems } from "./adult-filter";
import {
  getCachedDealsPage,
  getCachedGamePassNew,
  getCachedSteamNew,
  getCachedXboxPcDeals,
} from "./cached-data";
import {
  isNewRelease,
  type DealsCarouselItem,
  type DealsPageData,
} from "./deals-carousel";
import type { GamePassNewData } from "./gamepass";
import type { XboxPcDealsData } from "./xbox-deals";

// /deals 分頁資料（2026-12-07 SEO 第二批瘦身）：
// 之前 app/deals/page.tsx 把全部 ~3000 款一次餵給 client 元件，
// 初始 HTML 1.4MB。現在改成伺服器端分頁：頁面只拿初始分頁當頁
// 30 款、其他分頁／翻頁／篩選走 /api/deals-page 即時抓。
// 這檔是唯一的資料真相來源：page.tsx（初始頁）與 API route
// （後續抓取）都走這裡，特價邏輯與成人過濾只寫一次、不會漂移。
// 特價抓取邏輯本身不動（見 lib/deals-carousel.ts 各 fetcher）；
// 成人過濾跟 page.tsx 原來一樣：getAdultState＋filterPornItems，
// 伺服器端執行，client 只拿到過濾後的結果。

export type DealsTabKey =
  | "free"
  | "steam"
  | "xbox"
  | "gamepass"
  | "ea"
  | "ubisoft"
  | "fanatical"
  | "epic"
  | "gog";

export type KindFilter = "all" | "game" | "dlc";
export type FreeFilter = "all" | "pc" | "dlc";

export const DEALS_PAGE_SIZE = 30;

const EMPTY_DEALS: DealsPageData = {
  items: [],
  steam: [],
  steamFree: [],
  epicCurrent: [],
  epicUpcoming: [],
  freeGames: [],
  freeGamesUpcoming: [],
  ea: [],
  ubisoft: [],
  fanatical: [],
  epicDeals: [],
  gog: [],
  fetchedAt: "",
  steamCount: 0,
  steamFreeCount: 0,
  steamTotalCount: 0,
  steamFromFallback: false,
  epicCurrentCount: 0,
  epicUpcomingCount: 0,
  eaCount: 0,
  ubisoftCount: 0,
  fanaticalCount: 0,
  epicCount: 0,
  gogCount: 0,
};
const EMPTY_XBOX_PC: XboxPcDealsData = {
  items: [],
  newItems: [],
  fetchedAt: "",
  totalCount: 0,
  shownCount: 0,
};
const EMPTY_GAMEPASS: GamePassNewData = {
  items: [],
  fetchedAt: "",
  totalCount: 0,
  shownCount: 0,
};

/** page.tsx 原來的抓取＋過濾 block 原封搬來（2026-12-07）：
 *  單一來源失敗只讓該分頁空著、不拖垮整頁；成人過濾在頁面層做，
 *  快取裡的原始清單不動（各頁共用）。 */
export interface DealsPageDataFiltered {
  freeGames: DealsCarouselItem[];
  freeGamesUpcoming: DealsCarouselItem[];
  steamFree: DealsCarouselItem[];
  steam: DealsCarouselItem[];
  steamNew: DealsCarouselItem[];
  steamTotalCount: number;
  steamFromFallback: boolean;
  xbox: DealsCarouselItem[];
  xboxNew: DealsCarouselItem[];
  xboxTotalCount: number;
  gamepass: DealsCarouselItem[];
  gamepassTotalCount: number;
  ea: DealsCarouselItem[];
  ubisoft: DealsCarouselItem[];
  fanatical: DealsCarouselItem[];
  epicDeals: DealsCarouselItem[];
  gog: DealsCarouselItem[];
  fetchedAt: string;
  showAdult: boolean;
  isLoggedIn: boolean;
}

export async function loadDealsPageData(): Promise<DealsPageDataFiltered> {
  const [deals, xbox, gamepassPc, steamNewRaw, { showAdult, isLoggedIn }] =
    await Promise.all([
      getCachedDealsPage().catch(() => EMPTY_DEALS),
      getCachedXboxPcDeals().catch(() => EMPTY_XBOX_PC),
      getCachedGamePassNew("pc").catch(() => EMPTY_GAMEPASS),
      getCachedSteamNew().catch(() => [] as DealsCarouselItem[]),
      getAdultState(),
    ]);
  const hideAdult = !showAdult;
  const freeGames = filterPornItems(deals.freeGames, hideAdult);
  const freeGamesUpcoming = filterPornItems(deals.freeGamesUpcoming, hideAdult);
  const steamFree = filterPornItems(deals.steamFree, hideAdult);
  const steam = filterPornItems(deals.steam, hideAdult);
  const steamNew = filterPornItems(steamNewRaw, hideAdult).filter((it) => {
    if (
      steam.some((s) => s.key === it.key) ||
      steamFree.some((s) => s.key === it.key)
    )
      return false;
    return true;
  });
  const xboxNew = filterPornItems(xbox.newItems, hideAdult);
  const ea = filterPornItems(deals.ea, hideAdult);
  const ubisoft = filterPornItems(deals.ubisoft, hideAdult);
  const fanatical = filterPornItems(deals.fanatical, hideAdult);
  const epicDeals = filterPornItems(deals.epicDeals, hideAdult);
  const gog = filterPornItems(deals.gog, hideAdult);
  const xboxItems = filterPornItems(xbox.items, hideAdult);
  const gamepassItems = filterPornItems(gamepassPc.items, hideAdult);
  return {
    freeGames,
    freeGamesUpcoming,
    steamFree,
    steam,
    steamNew,
    steamTotalCount: deals.steamTotalCount,
    steamFromFallback: deals.steamFromFallback,
    xbox: xboxItems,
    xboxNew,
    xboxTotalCount: xbox.totalCount,
    gamepass: gamepassItems,
    gamepassTotalCount: gamepassPc.totalCount,
    ea,
    ubisoft,
    fanatical,
    epicDeals,
    gog,
    fetchedAt: deals.fetchedAt,
    showAdult,
    isLoggedIn,
  };
}

/** 各分頁的總款數（分頁按鈕上的數字，篩選不影響；跟舊 client 版
 *  counts 同一套口徑）。 */
export function getDealsTabCounts(
  data: DealsPageDataFiltered
): Record<DealsTabKey, number> {
  return {
    free:
      data.freeGames.length +
      data.freeGamesUpcoming.length +
      data.steamFree.length,
    steam: data.steam.length,
    xbox: data.xbox.length,
    gamepass: data.gamepass.length,
    ea: data.ea.length,
    ubisoft: data.ubisoft.length,
    fanatical: data.fanatical.length,
    epic: data.epicDeals.length,
    gog: data.gog.length,
  };
}

/** 有上市日資料的分頁（才顯示「新上市」篩選；跟舊 client 版
 *  hasNewData 同一套判斷）。 */
export function getDealsNewDataTabs(
  data: DealsPageDataFiltered
): DealsTabKey[] {
  const out: DealsTabKey[] = [];
  if (
    data.steam.some((it) => it.releaseDate) ||
    data.steamNew.some((it) => it.releaseDate)
  )
    out.push("steam");
  if (
    data.xbox.some((it) => it.releaseDate) ||
    data.xboxNew.some((it) => it.releaseDate)
  )
    out.push("xbox");
  if (data.gamepass.some((it) => it.releaseDate)) out.push("gamepass");
  if (data.epicDeals.some((it) => it.releaseDate)) out.push("epic");
  if (data.gog.some((it) => it.releaseDate)) out.push("gog");
  return out;
}

// ---- 以下篩選／排序邏輯從舊 client 版 DealsTabs 原封搬來（純函數，
// 資料不變、行為不變；client 版不再自己算，改吃這裡的結果） ----

const mergeNew = (base: DealsCarouselItem[], extra: DealsCarouselItem[]) => {
  const seen = new Set(base.map((it) => it.key));
  return [...base, ...extra.filter((it) => !seen.has(it.key))];
};

const sortByReleaseDesc = (items: DealsCarouselItem[]) =>
  [...items].sort(
    (a, b) =>
      (b.releaseDate ?? "").localeCompare(a.releaseDate ?? "") ||
      b.sortKey - a.sortKey
  );

const kindCounts = (
  items: DealsCarouselItem[]
): Record<KindFilter, number> => ({
  all: items.length,
  game: items.filter((it) => it.kind !== "dlc").length,
  dlc: items.filter((it) => it.kind === "dlc").length,
});

const kindFiltered = (items: DealsCarouselItem[], f: KindFilter) =>
  f === "all"
    ? items
    : f === "dlc"
      ? items.filter((it) => it.kind === "dlc")
      : items.filter((it) => it.kind !== "dlc");

const newCount = (items: DealsCarouselItem[]) =>
  items.filter((it) => isNewRelease(it.releaseDate)).length;

const applyNew = (items: DealsCarouselItem[]) =>
  sortByReleaseDesc(items.filter((it) => isNewRelease(it.releaseDate)));

/** 單一分頁的一頁資料（給 page.tsx 初始頁＋/api/deals-page 共用）。
 *  page 以 1 起算；newOnly 只在有上市日資料的分頁生效（沒資料的分頁
 *  呼叫端不該傳 newOnly=true，傳了也只會篩出空清單——呼叫端把關）。 */
export interface DealsTabPage {
  items: DealsCarouselItem[];
  /** 篩選後的總款數（分頁數由此算）。 */
  total: number;
  kindCounts: Record<KindFilter, number>;
  newCount: number;
  hasNewData: boolean;
  /** 免費分頁專用：分類款數。 */
  freeCounts?: Record<FreeFilter, number>;
  /** 免費分頁專用：即將免費（全列，不分頁）＋Steam 限時免費（全列）。 */
  upcoming?: DealsCarouselItem[];
  steamFree?: DealsCarouselItem[];
}

export function getDealsTabPage(
  data: DealsPageDataFiltered,
  tab: DealsTabKey,
  opts: {
    page: number;
    kind?: KindFilter;
    newOnly?: boolean;
    freeFilter?: FreeFilter;
  }
): DealsTabPage {
  const page = Math.max(1, opts.page || 1);
  const kind = opts.kind ?? "all";
  const newOnly = opts.newOnly ?? false;
  const slice = (all: DealsCarouselItem[]) =>
    all.slice((page - 1) * DEALS_PAGE_SIZE, page * DEALS_PAGE_SIZE);

  if (tab === "free") {
    const freeFilter = opts.freeFilter ?? "all";
    const freeCounts: Record<FreeFilter, number> = {
      all: data.freeGames.length,
      pc: data.freeGames.filter((it) => it.freeKinds?.includes("pc")).length,
      dlc: data.freeGames.filter((it) => it.freeKinds?.includes("dlc")).length,
    };
    const filtered =
      freeFilter === "all"
        ? data.freeGames
        : data.freeGames.filter((it) => it.freeKinds?.includes(freeFilter));
    return {
      items: slice(filtered),
      total: filtered.length,
      kindCounts: kindCounts(data.freeGames),
      newCount: 0,
      hasNewData: false,
      freeCounts,
      upcoming: data.freeGamesUpcoming,
      steamFree: data.steamFree,
    };
  }

  if (tab === "steam") {
    const steamAll = mergeNew(data.steam, data.steamNew);
    const hasNewData = steamAll.some((it) => it.releaseDate);
    const visible = newOnly
      ? applyNew(kindFiltered(steamAll, kind))
      : kindFiltered(data.steam, kind);
    return {
      items: slice(visible),
      total: visible.length,
      kindCounts: kindCounts(data.steam),
      newCount: newCount(kindFiltered(steamAll, kind)),
      hasNewData,
    };
  }

  if (tab === "xbox") {
    const xboxAll = mergeNew(data.xbox, data.xboxNew);
    const hasNewData = xboxAll.some((it) => it.releaseDate);
    const visible = newOnly
      ? applyNew(kindFiltered(xboxAll, kind))
      : kindFiltered(data.xbox, kind);
    return {
      items: slice(visible),
      total: visible.length,
      kindCounts: kindCounts(data.xbox),
      newCount: newCount(kindFiltered(xboxAll, kind)),
      hasNewData,
    };
  }

  if (tab === "gamepass") {
    const hasNewData = data.gamepass.some((it) => it.releaseDate);
    const visible = newOnly
      ? applyNew(kindFiltered(data.gamepass, kind))
      : kindFiltered(data.gamepass, kind);
    return {
      items: slice(visible),
      total: visible.length,
      kindCounts: kindCounts(data.gamepass),
      newCount: newCount(kindFiltered(data.gamepass, kind)),
      hasNewData,
    };
  }

  if (tab === "epic" || tab === "gog") {
    const base = tab === "epic" ? data.epicDeals : data.gog;
    const hasNewData = base.some((it) => it.releaseDate);
    const visible = newOnly
      ? applyNew(kindFiltered(base, kind))
      : kindFiltered(base, kind);
    return {
      items: slice(visible),
      total: visible.length,
      kindCounts: kindCounts(base),
      newCount: newCount(kindFiltered(base, kind)),
      hasNewData,
    };
  }

  // ea / ubisoft / fanatical：沒有上市日資料，不支援新上市篩選。
  const base =
    tab === "ea" ? data.ea : tab === "ubisoft" ? data.ubisoft : data.fanatical;
  const visible = kindFiltered(base, kind);
  return {
    items: slice(visible),
    total: visible.length,
    kindCounts: kindCounts(base),
    newCount: 0,
    hasNewData: false,
  };
}
