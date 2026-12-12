import { fetchEaDeals } from "./ea-deals";
import { fetchEpicDeals } from "./epic-deals";
import { fetchFanaticalDeals } from "./fanatical-deals";
import { fetchFreeGames } from "./free-games";
import { fetchGogDeals } from "./gog-deals";
import { decodeEntities } from "./html-entities";
import { fetchUbisoftDeals } from "./ubisoft-deals";
import { fetchUsdToTwd } from "./fx";
import { genreKeysFromTagIds, parseReviewTooltip, type PlayerModes } from "./steam-core.mjs";

// ============================================================================
// Steam 特價＋Epic 免費遊戲（/deals 獨立頁面）：伺服器端抓取（不需金鑰）。
// ----------------------------------------------------------------------------
// 資料來源（2026-11-20 已驗證無需金鑰，2026-11-23 早上再驗證仍通）：
//   Steam 特價：特價搜尋 API
//     GET https://store.steampowered.com/search/results/?query&start=0&count=100
//       &dynamic_data=&sort_by=_ASC&specials=1&infinite=1&cc=TW&l=tchinese
//     回 results_html（HTML 片段），每列有 app id、名稱、折扣％、台幣原價／特價。
//     2026-11-23 實測台灣區特價中 15,020 款；sort_by 傳 Discount_DESC
//     與 _ASC 回傳順序相同（不支援折扣排序）。2026-11-26 改拆成本體／DLC
//     兩條搜尋分開抓：本體 category1=998（12,509 款）、DLC category1=21
//     （8,020 款），各抓前 25 頁（2500 列），合併去重後按折扣大→小
//     排序，本體取前 1200、DLC 取前 300（合計 1500）。注意：這是「取回
//     5000 列裡的本體前 1200＋DLC 前 300」，不是全台灣特價款裡的全域
//     前 1500。只做台灣（cc=TW），不加跨區切換——跨區帳號可能被鎖。
//     搜尋結果沒有特價截止日，subLine 為空。
//     新上市補充（2026-12-06 語意修正）：同一支搜尋 API、
//     sort_by=Released_DESC、不帶 specials=1，另外抓上市日倒序的清單
//     （本體 category1=998＋DLC 21 分開抓、0 折扣的原價列也收；
//     2026-12-06 實測本體約 100 列／天，30 天約 3000 列），對特價清單
//     去重後進 steamNew——新上市模式才併入顯示，切回「全部」不出現。
//     舊的 featuredcategories specials 只回 10 款精選，搜尋失敗時才當備援。
//     連結：https://store.steampowered.com/app/<id>/
//   Steam 限時免費領取（免費遊戲分頁的 Steam 部分）：同一支特價搜尋 API
//     裡折扣 100% 的品項（付費遊戲降到 0 元、可永久保留；特價寫「免費」）。
//     跟「免費遊玩」（F2P）分得開：F2P 沒有原價也不在 specials=1 的結果裡，
//     100% 列必須有原價才算。抓法：前十頁解析後拆出 100% 列，另外再用
//     sort_by=Price_ASC 抓一頁（特價按最終價低→高排，0 元一定在最前面，
//     一頁就能抓齊、不怕 100% 品項排在 1000 列之外）；兩邊合併去重。
//     2026-11-23 實測：當週台灣區 100% 品項 0 款（Price_ASC 第一頁最便宜
//     是 NT$ 11，沒有 0 元列），所以免費分頁目前只有 Epic 的 1 款預告——
//     這是資料現況、不是 bug；有 100% 遊戲出現時會自動列進來。
//   Epic 免費遊戲：GET https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=zh-Hant&country=TW&allowCountries=TW
//     data.Catalog.searchStore.elements：title、price.totalPrice（originalPrice，台幣分）、
//     keyImages（DieselStoreFrontWide／Thumbnail）、urlSlug、promotions。
//     連結：https://store.epicgames.com/zh-Hant/p/<urlSlug>
//     只做台灣（country=TW），不加跨區切換。
//   注意：Epic「免費」的判斷是 promotionalOffers 裡
//   discountSetting.discountPercentage === 0（2026-11-23 實測：回應沒有
//   discountPrice 欄位；Mark of the Deep 本週只在 US 回應出現，TW 回應沒有，
//   所以 TW 本週可能沒有進行中免費遊戲——此時只顯示下週預告，不硬湊）。
//   Epic 特價（2026-12-06 新增，見 lib/epic-deals.ts）：
//   走 Epic GraphQL 直連（searchStore，country=TW、onSale=true、
//   category=games；Vercel 伺服器打得通，本機 VM 被 Cloudflare 擋）。
//   台幣計價（price.totalPrice 台幣分）、只留 BASE_GAME、100% 免費排除、
//   折扣由價格算（discountSetting 是「付幾成」，不是折扣 %）、
//   截止日找跟價格相符的進行中 offer；單次最多 40 筆、分頁抓滿 183 款。
//   GOG 特價（2026-12-06 新增，見 lib/gog-deals.ts）：
//   走 CheapShark storeID=7（GOG embed 目錄 API 沒有折扣篩選、要走
//   427 頁且連打就 overcapacity，不適合放頁面請求）；美元計價→台幣換算、
//   原聲帶／美術書標題排除、100% 免費排除；取折扣大→小前 300 款。
//   兩邊都是 live fetch、不寫資料庫；比價暫緩（不併比價牆、不做跨平台
//   同款比價，見 2026-12-06 epic-import-plan）。
// 快取：呼叫端用 lib/cached-data.ts 的 unstable_cache 包一層（1 小時），
// 頁面每次載入不直接打 Steam／Epic API。抓取失敗時該來源回空陣列，
// 頁面只顯示另一來源；兩邊都失敗時顯示空狀態（頁面不壞）。
// ============================================================================

export type DealsCarouselSource =
  | "steam"
  | "epic"
  | "xbox"
  | "ps"
  | "gamerpower"
  | "gog"
  | "ea"
  | "ubisoft"
  | "fanatical";

/** 免費遊戲分類（/deals 免費遊戲領取的篩選鈕用）：
 *  pc＝PC 完整遊戲、dlc＝PC DLC、console＝家機完整遊戲、
 *  console-dlc＝家機 DLC。跨平台物品可同時屬於多類
 *  （例如巫師 3 DLC 同時是 dlc 與 console-dlc）。 */
export type FreeKind = "pc" | "dlc" | "console" | "console-dlc";

/** 免費遊戲 PC／家機分流（2026-11-26 他說的：家機免費遊戲搬去 /console，
 *  不要跟 PC 免費遊戲混在 /deals）：
 *  純 PC（freeKinds 只有 pc／dlc）只在 /deals 免費區；
 *  純家機（freeKinds 只有 console／console-dlc）只在 /console 免費遊戲分頁；
 *  跨平台（freeKinds 同時有 PC 類與主機類）兩邊都顯示。 */
export function isPcFreeItem(it: DealsCarouselItem): boolean {
  return (
    it.freeKinds?.includes("pc") === true ||
    it.freeKinds?.includes("dlc") === true
  );
}

export function isConsoleFreeItem(it: DealsCarouselItem): boolean {
  return (
    it.freeKinds?.includes("console") === true ||
    it.freeKinds?.includes("console-dlc") === true
  );
}

export interface DealsCarouselItem {
  source: DealsCarouselSource;
  /** 來源內的穩定 key（Steam app id／Epic urlSlug），給 React key 用。 */
  key: string;
  title: string;
  /** 616x353 膠囊圖（Steam）或寬圖（Epic），直接用 <img> 顯示。 */
  image: string;
  /** 點了連去 Steam／Epic 商店（新分頁）。 */
  url: string;
  /** 徽章：Steam 為「-85%」；Epic 為「免費」／「即將免費」。 */
  badge: string;
  /** 價格行：Steam「NT$ 193（原價 NT$ 1,290）」；Epic「原價 NT$ 289」。 */
  priceLine: string;
  /** 副行：Steam「特價至 2026/12/21」；Epic「免費領取至 2026/11/26」／「11/26 起免費」。 */
  subLine: string | null;
  /** 截止日警告：領取／特價期限在 24 小時內時為 true，卡片用 sale-urgent（琥珀色＋⚠）顯示，跟 Switch 牆一樣。 */
  endingSoon?: boolean;
  /** 免費遊戲分類（只給免費遊戲領取的物品用；見上方 FreeKind）。 */
  freeKinds?: FreeKind[];
  /** 本體／DLC 分類（給各平台特價分頁的「全部／本體／DLC」篩選用；
   *  Steam 由抓取時的 category1 決定（998＝本體、21＝DLC）；
   *  其他平台由各自來源的類型欄位決定；沒填表示來源分不出來。 */
  kind?: "game" | "dlc";
  /** 上市日（ISO YYYY-MM-DD，台北日期），給「新上市」篩選用：
   *  Steam 由特價搜尋列的 search_released 解析；Xbox（含 Game Pass）
   *  由 Display Catalog 的 MarketProperties.OriginalReleaseDate 轉換。
   *  沒有的來源（PS、EA、Ubisoft、Fanatical、PS Plus、免費遊戲）不填，
   *  前端只在有這欄的品項上判斷新上市。 */
  releaseDate?: string;
  /** 只給「新上市」模式的補充品項用：true＝30 天內上市、但目前沒有特價
   *  （原價顯示，badge「新上市」）；這類品項只進 steamNew／newItems
   *  陣列，不進特價清單，切回「全部」時不顯示（見下方新上市語意）。 */
  isNewReleaseOnly?: boolean;
  /** 排序鍵：Steam 折扣大→小；Epic 進行中（依截止日近→遠）在前、下週預告在後。 */
  sortKey: number;
  // ---- Steam 結構化欄位（2026-12-12 /steam 獨立頁；其他平台不填）----
  /** Steam appid（數字，exact 對應 metadata／ITAD 史低用）。 */
  appid?: number | null;
  discountPct?: number | null;
  originalPriceTwd?: number | null;
  finalPriceTwd?: number | null;
  /** 限時免費：原價 >0、現價 0 的付費遊戲（排除永久免費／F2P）。 */
  isLimitedFree?: boolean;
  /** 特價／限時免費截止日 ISO（GetItems discount_end_date 或備援 expiration；未知不填）。 */
  saleEndsAt?: string | null;
  /** 站上類型 key（lib/steam-core.mjs STEAM_GENRES，熱門順序）。 */
  genreKeys?: string[];
  playerModes?: PlayerModes | null;
  categoryIds?: number[];
  hasTraditionalChinese?: boolean;
  hasSimplifiedChinese?: boolean;
  /** 語言 metadata 是否已知（未知不能算「不支持中文」）。 */
  languageKnown?: boolean;
  reviewLabel?: string | null;
  reviewPositivePct?: number | null;
  reviewTotal?: number | null;
  /** ITAD 台灣區史低（台幣）與狀態；未驗證／對不到不填。 */
  historyLowTwd?: number | null;
  historyLowStatus?: "new-low" | "tie-low" | null;
  metadataUpdatedAt?: string | null;
}

export interface DealsPageData {
  /** 全部項目（Steam 在前、Epic 進行中、Epic 下週預告在後），舊輪播時代的扁平順序，保留供相容。 */
  items: DealsCarouselItem[];
  /** Steam 特價完整清單（不截斷；不含 100% 限時免費，那些在 steamFree）。 */
  steam: DealsCarouselItem[];
  /** Steam 限時免費領取（折扣 100% 的付費遊戲，可永久保留）。 */
  steamFree: DealsCarouselItem[];
  /** Epic 本週免費遊戲。 */
  epicCurrent: DealsCarouselItem[];
  /** Epic 下週預告。 */
  epicUpcoming: DealsCarouselItem[];
  /** 免費資源自動抓的 PC 完整遊戲（進行中；Epic＋GOG＋GamerPower，
   *  見 data/free-games.json、lib/free-games.ts）。2026-11-26 起，
   *  /deals 免費分頁改以這份清單為主（取代原本只顯示 Epic 的專區，
   *  Epic 本來就在這份清單裡）。 */
  freeGames: DealsCarouselItem[];
  /** 免費資源自動抓的即將免費遊戲（下週預告）。 */
  freeGamesUpcoming: DealsCarouselItem[];
  /** EA 特價（美國商店、美元計價；見 lib/ea-deals.ts）。
   *  只含特價品項（折扣 <100%）；免費品項已合併進 freeGames。 */
  ea: DealsCarouselItem[];
  /** Ubisoft 特價（美國商店、美元計價；見 lib/ubisoft-deals.ts，
   *  目前只列特價頁前 36 款）。只含特價品項；免費品項已合併進 freeGames。 */
  ubisoft: DealsCarouselItem[];
  /** Fanatical 特價（官方授權序號商、美國商店、美元計價；
   *  見 lib/fanatical-deals.ts）。只含特價品項；免費品項已合併進 freeGames。 */
  fanatical: DealsCarouselItem[];
  /** Epic 特價（台灣商店、台幣計價；見 lib/epic-deals.ts，
   *  GraphQL 直連）。只含特價品項（本體、折扣 <100%）；
   *  免費品項已合併進 freeGames（不要跟 epicCurrent／epicUpcoming
   *  免費陣列混淆）。 */
  epicDeals: DealsCarouselItem[];
  /** GOG 特價（CheapShark storeID=7、美元計價→台幣換算；
   *  見 lib/gog-deals.ts）。只含特價品項（本體、折扣 <100%、
   *  原聲帶／美術書已排除）；免費品項已合併進 freeGames。 */
  gog: DealsCarouselItem[];
  /** 抓取時間（ISO），除錯／快取觀察用。 */
  fetchedAt: string;
  steamCount: number;
  steamFreeCount: number;
  /** Steam 台灣區特價中的總款數（搜尋 API 的 total_count）。 */
  steamTotalCount: number;
  /** true = Steam 搜尋無結果、目前顯示的是 featuredcategories
   *  specials 備援（只有 10 款精選），不是完整特價清單；
   *  呼叫端應顯示「資料暫時不完整」提示（見 app/deals/page.tsx）。
   *  備援仍會被快取 1 小時（Epic 同包在這份資料裡，拋錯會連 Epic
   *  一起丟掉；下次快取到期重抓時會再試搜尋，恢復後自動回到 1200 款）。
   *  搜尋＋備援都失敗（Steam 全空）時 getter 端拋錯、不快取
   *  （見 lib/cached-data.ts，跟 Xbox「0 筆就拋錯」同一套做法）。 */
  steamFromFallback: boolean;
  epicCurrentCount: number;
  epicUpcomingCount: number;
  eaCount: number;
  ubisoftCount: number;
  fanaticalCount: number;
  epicCount: number;
  gogCount: number;
}

const STEAM_URL =
  "https://store.steampowered.com/api/featuredcategories/?cc=TW&l=tchinese";
/** Steam 特價搜尋 API（回 results_html；一次最多 100 列）。
 *  sort_by 由呼叫端帶（預設 _ASC；限時免費另用 Price_ASC 抓一頁）。
 *  specials=1 由 fetchSteamSearchPage 的 specials 參數決定（預設 true）；
 *  新上市補充抓取要 specials=false——不然 0 折扣的原價遊戲永遠不會出現
 *  （2026-12-06 實測：specials=1 時新上市抓取 2965 款全是有折扣的）。 */
const STEAM_SEARCH_URL =
  "https://store.steampowered.com/search/results/?query" +
  "&dynamic_data=&infinite=1&cc=TW&l=tchinese";
/** 每平台分頁取的前 1200 款（2026-11-23 從 200 改成 350、再改成 510；
 *  2026-11-24 從 510 改成 900；2026-11-26 Steam 改成 1200——特價列隊很大，
 *  只取 900 的話 50% 折扣的款式排不進來）。
 *  注意 Steam 是「本體 25 頁＋DLC 25 頁、取回 5000 列裡本體前 1200＋
 *  DLC 前 300」，不是全台灣特價款裡的全域前 1200。 */
export const DEALS_TOP_COUNT = 1200;
/** Steam 分頁取的 DLC 前 300 款（2026-11-26：Steam 本體取 1200、DLC
 *  取 300，合計 1500；本體＋DLC 混著取前 1200 的話比例會歪掉）。 */
export const DEALS_TOP_DLC_COUNT = 300;
const EPIC_URL =
  "https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=zh-Hant&country=TW&allowCountries=TW";

const USER_AGENT = "shawn-game-studio-deals-page/1.0";

function formatTwdCents(cents: number | null | undefined): string | null {
  if (cents == null || !Number.isFinite(cents)) return null;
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

/** 新上市天數（2026-12-06，/deals 與 /console 的「新上市」篩選）：
 *  上市日 releaseDate 在最近 30 天內（含今天，台北日期）；未來上市
 *  （預購）不算；沒有 releaseDate 的品項一律不算新上市。
 *  語意（2026-12-06 shawn 原則）：新上市跟特價沒關係，只看上市日——
 *  沒特價的新遊戲也要進新上市清單（原價顯示、badge「新上市」），
 *  不能只在特價清單裡面篩。Steam 由 Released_DESC 搜尋另外抓
 *  （fetchSteamNewReleases）、Xbox 由 Reco「New」清單另外抓
 *  （lib/xbox-deals.ts／xbox-console-deals.ts 的 fetchXboxNewReleases），
 *  兩邊都對特價清單去重、只留特價清單沒有的；PS／EA／Ubisoft／
 *  Fanatical／PS Plus／免費遊戲沒有上市日資料來源，做不到、不硬湊。 */
export const NEW_RELEASE_DAYS = 30;

/** 新上市截止日（台北日期 YYYY-MM-DD）：今天往前 NEW_RELEASE_DAYS 天。
 *  上市日 >= 這個日期（且 <= 今天）才算新上市；新上市抓取的停表條件用。 */
export function newReleaseCutoffISO(nowMs = Date.now()): string {
  const today = taipeiTodayISO(nowMs);
  const todayMs = Date.UTC(
    Number(today.slice(0, 4)),
    Number(today.slice(5, 7)) - 1,
    Number(today.slice(8, 10))
  );
  return new Date(todayMs - NEW_RELEASE_DAYS * 86400000)
    .toISOString()
    .slice(0, 10);
}

/** 台北今天的 YYYY-MM-DD（Intl en-CA 格式即 YYYY-MM-DD）。 */
export function taipeiTodayISO(nowMs = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(nowMs));
}

/** ISO 日期時間（或日期）→ 台北日期 YYYY-MM-DD；解析失敗回 undefined。
 *  給 Xbox Display Catalog 的 OriginalReleaseDate（UTC ISO 時間）用。 */
export function toTaipeiDateISO(
  iso: string | null | undefined
): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  return taipeiTodayISO(d.getTime());
}

/** ISO YYYY-MM-DD → 當天 00:00 的 UTC ms（日期差運算用）。 */
function taipeiDayMs(isoDate: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(ms) ? ms : null;
}

/** 是否新上市：releaseDate 在最近 NEW_RELEASE_DAYS 天內（含今天）。 */
export function isNewRelease(
  releaseDate: string | undefined,
  nowMs = Date.now()
): boolean {
  if (!releaseDate) return false;
  const rel = taipeiDayMs(releaseDate);
  const today = taipeiDayMs(taipeiTodayISO(nowMs));
  if (rel === null || today === null) return false;
  const diffDays = Math.round((today - rel) / 86400000);
  return diffDays >= 0 && diffDays <= NEW_RELEASE_DAYS;
}

/** Steam 搜尋列的上市日文字（tchinese 語系「2025 年 3 月 4 日」，
 *  退路英文 "Dec 5, 2025"）→ ISO YYYY-MM-DD；解析不到回 undefined。 */
export function parseSteamReleaseDate(
  text: string | null | undefined
): string | undefined {
  if (!text) return undefined;
  const t = text.trim();
  const zh = /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/.exec(t);
  if (zh) {
    return `${zh[1]}-${zh[2].padStart(2, "0")}-${zh[3].padStart(2, "0")}`;
  }
  const en =
    /(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2}),\s*(\d{4})/i.exec(
      t
    );
  if (en) {
    const months: Record<string, string> = {
      jan: "01",
      feb: "02",
      mar: "03",
      apr: "04",
      may: "05",
      jun: "06",
      jul: "07",
      aug: "08",
      sep: "09",
      oct: "10",
      nov: "11",
      dec: "12",
    };
    const mm = months[en[1].toLowerCase()];
    if (mm) return `${en[3]}-${mm}-${en[2].padStart(2, "0")}`;
  }
  return undefined;
}

/** 單一來源失敗不拋錯到上層（由呼叫端降級處理）；Steam 偶爾會瞬斷，
 *  失敗時重試一次（間隔 500ms），再失敗才放棄該來源。 */
async function fetchJson(url: string): Promise<unknown> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(15000),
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

interface SteamSpecialItem {
  id?: number;
  name?: string;
  discount_percent?: number;
  original_price?: number;
  final_price?: number;
  large_capsule_image?: string;
  discount_expiration?: number;
}

function parseSteam(data: unknown): DealsCarouselItem[] {
  const root = data as { specials?: { items?: SteamSpecialItem[] } } | null;
  const rawItems = Array.isArray(root?.specials?.items)
    ? root!.specials!.items!
    : [];
  const items = rawItems
    .filter(
      (it) =>
        typeof it?.id === "number" &&
        typeof it?.name === "string" &&
        it.name.length > 0 &&
        typeof it?.large_capsule_image === "string" &&
        it.large_capsule_image.length > 0 &&
        (it.discount_percent ?? 0) > 0
    )
    .sort((a, b) => (b.discount_percent ?? 0) - (a.discount_percent ?? 0))
    .map((it): DealsCarouselItem => {
      const finalPrice = formatTwdCents(it.final_price);
      const originalPrice = formatTwdCents(it.original_price);
      // 100% 折扣＝限時免費領取（付費遊戲降到 0 元，須有原價才算）。
      const isFree =
        (it.discount_percent ?? 0) === 100 &&
        (it.final_price ?? -1) === 0 &&
        (it.original_price ?? 0) > 0;
      const priceLine = isFree
        ? `免費（原價 ${originalPrice}）`
        : finalPrice && originalPrice && originalPrice !== finalPrice
          ? `${finalPrice}（原價 ${originalPrice}）`
          : (finalPrice ?? originalPrice ?? "特價中");
      const expiration =
        typeof it.discount_expiration === "number" && it.discount_expiration > 0
          ? formatTaipeiDate(
              new Date(it.discount_expiration * 1000).toISOString()
            )
          : null;
      return {
        source: "steam",
        key: `steam-${it.id}`,
        title: it.name as string,
        image: it.large_capsule_image as string,
        url: `https://store.steampowered.com/app/${it.id}/`,
        badge: isFree ? "限時免費" : `-${it.discount_percent}%`,
        priceLine,
        subLine: expiration ? `特價至 ${expiration}` : null,
        sortKey: it.discount_percent ?? 0,
        appid: it.id,
        discountPct: it.discount_percent ?? 0,
        originalPriceTwd:
          typeof it.original_price === "number" ? Math.round(it.original_price / 100) : null,
        finalPriceTwd:
          typeof it.final_price === "number" ? Math.round(it.final_price / 100) : null,
        isLimitedFree: isFree,
        saleEndsAt:
          typeof it.discount_expiration === "number" && it.discount_expiration > 0
            ? new Date(it.discount_expiration * 1000).toISOString()
            : null,
      };
    });
  return items;
}

/** 搜尋結果標題裡的 HTML 實體（&amp;、&#039;、&rsquo;、&ouml; 等）解回原字
 *  （共用 lib/html-entities.ts）。 */

function parseTwdAmount(text: string | null | undefined): number | null {
  if (!text) return null;
  const n = Number(text.replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function formatTwdAmount(amount: number): string {
  return `NT$ ${Math.round(amount).toLocaleString("zh-Hant-TW")}`;
}

/** 解析特價搜尋一頁的 results_html，取 app id、名稱、折扣％、台幣價。
 *  列結構（實測）：<a href=".../app/<id>/..." class="search_result_row ...">
 *  內含 <span class="title">、discount_block（data-discount、data-price-final）
 *  與 discount_original_price／discount_final_price。缺欄位的列跳過。
 *  acceptNoDiscount（2026-12-06，新上市補充抓取用）：true 時 0 折扣的列
 *  也收（原價顯示、badge「新上市」、標 isNewReleaseOnly）；false 時
 *  （特價搜尋）0 折扣的列照舊跳過。0 折扣列的價格取 discount_final_price
 *  文字（「NT$ 428.00」），沒有價格的列（免費遊玩、未定價）跳過。 */
function parseSteamSearchPage(
  html: string,
  acceptNoDiscount = false
): DealsCarouselItem[] {
  const items: DealsCarouselItem[] = [];
  if (!html) return items;
  const rowRe =
    /<a href="https:\/\/store\.steampowered\.com\/app\/(\d+)\/[^"]*"([^>]*)class="search_result_row[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
  for (const m of html.matchAll(rowRe)) {
    const appId = Number(m[1]);
    const attrs = m[2] ?? "";
    const body = m[3] ?? "";
    if (!Number.isFinite(appId) || appId <= 0) continue;
    const titleM = /<span class="title">([\s\S]*?)<\/span>/.exec(body);
    const title = titleM ? decodeEntities(titleM[1].trim()) : "";
    if (!title) continue;
    const discM =
      /discount_pct"[^>]*>([^<]*)</.exec(body) ??
      /data-discount="(\d+)"/.exec(body);
    const discText = discM ? discM[1] : "";
    let discount = Math.abs(parseInt(discText.replace(/[^0-9]/g, ""), 10));
    const origM = /discount_original_price">([^<]*)</.exec(body);
    const finalM = /discount_final_price">([^<]*)</.exec(body);
    const original = parseTwdAmount(origM?.[1]);
    // 100% 折扣的特價寫「免費」（final 0 元），parseTwdAmount 會回 null，
    // 要另外認出它——沒有原價就不是付費遊戲降價（免費遊玩沒有原價），
    // 所以 100% 列必須有原價才算限時免費領取。
    const finalText = (finalM?.[1] ?? "").trim();
    const final = /免費/.test(finalText)
      ? 0
      : parseTwdAmount(finalM?.[1]);
    if (original && final != null && final < original) {
      discount = Math.round((1 - final / original) * 100);
    }
    if (!Number.isFinite(discount)) continue;
    // 0 折扣的列：特價搜尋跳過；新上市補充抓取（acceptNoDiscount）才收，
    // 要有價格才算（免費遊玩／未定價沒有價格，跳過）。
    if (discount <= 0) {
      if (!acceptNoDiscount) continue;
      if (final == null || final <= 0) continue;
    }
    const isFree = discount === 100;
    if (isFree) {
      // 限時免費領取：付費遊戲降到 0 元（有原價、特價 0 元）才算；
      // 免費遊玩（F2P）不會出現在 specials=1 的結果裡，萬一混進來
      // 也會因沒有原價在這裡被擋掉。
      if (!original || final !== 0) continue;
    } else if (final == null || final <= 0) {
      continue;
    }
    // 沒特價的新上市：原價顯示、badge「新上市」，不要顯示折扣。
    const isNewOnly = acceptNoDiscount && discount === 0;
    const priceLine = isFree
      ? `免費（原價 ${formatTwdAmount(original as number)}）`
      : isNewOnly
        ? formatTwdAmount(final as number)
        : original
          ? `${formatTwdAmount(final as number)}（原價 ${formatTwdAmount(original)}）`
          : formatTwdAmount(final as number);
    // 上市日：搜尋列的 search_released（tchinese 語系「2025 年 3 月 4 日」）；
    // 解析不到就不填，該品項不參與新上市篩選（見 parseSteamReleaseDate）。
    const relM = /search_released[^>]*>([\s\S]*?)</.exec(body);
    const releaseDate = parseSteamReleaseDate(relM?.[1]);
    // 類型 tag 與評論摘要直接在搜尋列上（data-ds-tagids／review tooltip），
    // 初始 coverage 不用等 appdetails；評論 tooltip 是語言子集，
    // 之後由 GetItems 全語言摘要覆蓋（見 lib/steam-metadata.ts）。
    const tagM = /data-ds-tagids="\[([\d,]*)\]"/.exec(attrs);
    const tagIds = tagM
      ? tagM[1].split(",").map(Number).filter((n) => Number.isFinite(n) && n > 0)
      : [];
    const genreKeys = genreKeysFromTagIds(tagIds);
    const reviewM = /search_review_summary[^>]*data-tooltip-html="([^"]*)"/.exec(body);
    const review = parseReviewTooltip(reviewM?.[1]);
    items.push({
      source: "steam",
      key: `steam-${appId}`,
      title,
      // 搜尋列只有 231x87 小圖；卡片用標準 460x215 header 圖。
      image: `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`,
      url: `https://store.steampowered.com/app/${appId}/`,
      badge: isFree ? "限時免費" : isNewOnly ? "新上市" : `-${discount}%`,
      priceLine,
      // 搜尋結果沒有特價截止日。
      subLine: null,
      sortKey: discount,
      appid: appId,
      discountPct: discount,
      originalPriceTwd: original,
      finalPriceTwd: final,
      isLimitedFree: isFree,
      saleEndsAt: null,
      ...(genreKeys.length ? { genreKeys } : {}),
      ...(review
        ? {
            reviewLabel: review.label,
            reviewPositivePct: review.percentPositive,
            reviewTotal: review.total,
          }
        : {}),
      ...(releaseDate ? { releaseDate } : {}),
      ...(isNewOnly ? { isNewReleaseOnly: true as const } : {}),
    });
  }
  return items;
}

/** 抓一頁 Steam 特價搜尋（results_html 解析；失敗時拋錯，呼叫端處理）。
 *  category1 選填：998＝遊戲本體、21＝DLC；不傳則混合（本體＋DLC＋其他）。
 *  acceptNoDiscount 透傳給 parseSteamSearchPage（新上市補充抓取用）。
 *  specials：true＝只抓特價（預設，特價搜尋＋限時免費都用它）；
 *  false＝不帶 specials=1（新上市補充抓取：要收到 0 折扣的原價遊戲）。 */
async function fetchSteamSearchPage(
  start: number,
  count: number,
  sortBy = "_ASC",
  category1?: number,
  acceptNoDiscount = false,
  specials = true
): Promise<{ items: DealsCarouselItem[]; totalCount: number }> {
  const res = await fetch(
    `${STEAM_SEARCH_URL}${specials ? "&specials=1" : ""}&sort_by=${sortBy}&start=${start}&count=${count}` +
      (category1 != null ? `&category1=${category1}` : ""),
    {
      headers: { Accept: "application/json", "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(20000),
    }
  );
  if (!res.ok)
    throw new Error(`HTTP ${res.status} Steam 搜尋 start=${start}`);
  const data = (await res.json()) as {
    results_html?: string;
    total_count?: number;
  };
  return {
    items: parseSteamSearchPage(data.results_html ?? "", acceptNoDiscount),
    totalCount: data.total_count ?? 0,
  };
}

/** 抓 Steam 新上市補充清單（2026-12-06 語意修正）：Released_DESC（上市日
 *  倒序）搜尋，本體（category1=998）＋DLC（category1=21）分開抓，
 *  0 折扣的原價列也收（acceptNoDiscount＋specials=false；有特價的列也收，
 *  之後對特價清單去重、特價版優先）。頁面依上市日倒序，所以最後一頁
 *  最舊的上市日一旦超出 30 天、後面只會更舊，立刻停表；每類最多
 *  40 頁（4000 列）封頂。2026-12-06 實測密度：本體約 100 列／天，
 *  30 天約 3000 列；本體約 3600＋DLC 約 1200，共約 4800 款（其中
 *  約 3300 款是未特價的原價遊戲）。
 *  限流紀律（2026-12-06 線上驗證，Vercel 出口 IP 打 Steam 會被限流）：
 *  每批只 5 個並行、批間隔 2 秒、單頁失敗重試一次（間隔 1.5 秒）；
 *  全部失敗（回傳 0 款）時拋錯、不要快取空結果——Steam 每天都有新遊戲，
 *  0 款只會是抓失敗。由 lib/cached-data.ts 的 getCachedSteamNew
 *  獨立快取（3 小時），不跟每小時的特價刷新搶額度。 */
const NEW_RELEASE_MAX_PAGES = 40;

export async function fetchSteamNewReleases(): Promise<DealsCarouselItem[]> {
  const cutoff = newReleaseCutoffISO();
  const items: DealsCarouselItem[] = [];
  // 抓一頁（失敗重試一次，間隔 1.5 秒）：Vercel 出口 IP 偶爾被 Steam
  // 限流，單頁失敗不該直接放棄整批——重試一次仍失敗才放棄該頁。
  const fetchPage = async (
    start: number,
    category1: number
  ): Promise<{ items: DealsCarouselItem[]; totalCount: number }> => {
    try {
      return await fetchSteamSearchPage(
        start,
        100,
        "Released_DESC",
        category1,
        true,
        false
      );
    } catch (e) {
      await new Promise((r) => setTimeout(r, 1500));
      return await fetchSteamSearchPage(
        start,
        100,
        "Released_DESC",
        category1,
        true,
        false
      );
    }
  };
  for (const { category1, kind } of [
    { category1: 998, kind: "game" as const },
    { category1: 21, kind: "dlc" as const },
  ]) {
    let start = 0;
    for (
      let batch = 0;
      batch < NEW_RELEASE_MAX_PAGES / 5;
      batch++
    ) {
      const starts = Array.from({ length: 5 }, (_, i) => start + i * 100);
      const settled = await Promise.allSettled(
        starts.map((s) => fetchPage(s, category1))
      );
      // 停表看「最後一頁」（最舊的那頁）的最舊上市日：頁面依上市日倒序，
      // 最後一頁最舊的上市日一旦超出 30 天、後面只會更舊。不能用整批
      // 最小值——個別列的上市日偶爾會亂跳（specials=1 實測曾出現
      // 2025-07-22 的列），用整批最小值會誤停、漏掉後面的新遊戲。
      let lastPageMinDate: string | null = null;
      let anyOk = false;
      for (const s of settled) {
        if (s.status !== "fulfilled") continue;
        anyOk = true;
        let pageMin: string | null = null;
        for (const it of s.value.items) {
          if (
            it.releaseDate &&
            (!pageMin || it.releaseDate < pageMin)
          ) {
            pageMin = it.releaseDate;
          }
          // 只留 30 天內上市者：最後一批的尾頁可能超出截止日；沒上市日
          // 的列在新上市模式也顯示不出來，一併不留。
          if (isNewRelease(it.releaseDate)) {
            items.push({ ...it, kind });
          }
        }
        lastPageMinDate = pageMin ?? lastPageMinDate;
      }
      start += 500;
      // 停表：最後一頁最舊的上市日已在 30 天截止日之前（未來上市日不會
      // 出現在已上市搜尋裡，所以只認「比截止日舊」）；整批失敗也停
      // （避免空轉）。
      if (lastPageMinDate && lastPageMinDate < cutoff) break;
      if (!anyOk) break;
      // 批間隔 2 秒：跟特價搜尋同一套限流紀律（見 fetchSteamSearchTop
      // 註解，Vercel 出口 IP 並行打 Steam 會被限流），新上市抓取的
      // 頁數多、又跟特價刷新分開跑，間隔放寬一點。
      if (batch < NEW_RELEASE_MAX_PAGES / 5 - 1) {
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  }
  // 全部失敗回傳 0 款時拋錯、不快取空結果（跟 getCachedDealsPage 的
  // 空 Steam 守衛同一套邏輯）；下次請求重抓才會恢復。
  if (items.length === 0) {
    throw new Error("Steam 新上市補充抓取全部失敗（回傳 0 款，不快取空結果）");
  }
  return items;
}

/** Steam snapshot 原始抓取（/steam 6 小時窗用，只抓 Steam，不拖其他平台）：
 *  特價前 1500＋限時免費＋台灣區總數；搜尋全空時退 featuredcategories 備援。 */
export async function fetchSteamSnapshotRaw(): Promise<{
  steam: DealsCarouselItem[];
  steamFree: DealsCarouselItem[];
  steamTotalCount: number;
  steamFromFallback: boolean;
  fetchedAt: string;
}> {
  const top = await fetchSteamSearchTop();
  let steam = top.items;
  let steamFree = top.freeItems;
  let steamFromFallback = false;
  if (steam.length === 0 && steamFree.length === 0) {
    const fallback = parseSteam(await fetchJson(STEAM_URL));
    steamFree = fallback.filter((it) => it.sortKey === 100);
    steam = fallback.filter((it) => it.sortKey < 100);
    steamFromFallback = fallback.length > 0;
  }
  if (steam.length === 0 && steamFree.length === 0) {
    throw new Error("Steam snapshot 抓取全部失敗（回傳 0 款）");
  }
  return {
    steam,
    steamFree,
    steamTotalCount: top.totalCount,
    steamFromFallback,
    fetchedAt: new Date().toISOString(),
  };
}

/** 只抓 Steam 限時免費（本體＋DLC 各 Price_ASC 一頁，0 元在最前面）：
 *  /steam 用獨立 20 分鐘快取（限時免費較急，不等特價清單 1 小時）。 */
export async function fetchSteamLimitedFree(): Promise<DealsCarouselItem[]> {
  const [game, dlc] = await Promise.all([
    fetchSteamSearchPage(0, 100, "Price_ASC", 998),
    fetchSteamSearchPage(0, 100, "Price_ASC", 21),
  ]);
  const seen = new Set<string>();
  return [
    ...game.items.map((it) => ({ ...it, kind: "game" as const })),
    ...dlc.items.map((it) => ({ ...it, kind: "dlc" as const })),
  ].filter((it) => {
    if (it.sortKey !== 100 || seen.has(it.key)) return false;
    seen.add(it.key);
    return true;
  });
}

/** 抓 Steam 特價搜尋：本體（category1=998）前 25 頁＋DLC（category1=21）
 *  前 25 頁，各 2500 列，合併去重後按折扣大→小排序，本體取前 1200、
 *  DLC 取前 300（合計 1500）
 *  （不含 100% 限時免費，那些另外進免費分頁，不佔特價名額）。
 *  （兩頁 200 列實測會有 1 款重複，所以多抓頁數補滿；5000 列去重後
 *  仍有 1200 款以上才取得到 1200——不夠時就列實際抓到的款數。）
 *  限時免費另外用 sort_by=Price_ASC 抓一頁（特價按最終價低→高排，
 *  0 元的 100% 折扣一定在最前面，一頁就能抓齊、不怕它排在 5000 列之外）。
 *  同時回傳台灣區特價總款數（total_count，本體＋DLC 兩邊相加）。
 *  任一頁失敗回空陣列。 */
async function fetchSteamSearchTop(): Promise<{
  items: DealsCarouselItem[];
  freeItems: DealsCarouselItem[];
  totalCount: number;
}> {
  const starts = Array.from({ length: 25 }, (_, i) => i * 100);
  // 50 頁分批抓（每批 10 個並行、批間隔 200ms）：2026-11-26 實測，
  // 50 個並行打 Steam 會被 Vercel 出口 IP 限流、DLC 頁大量失敗
  // （線上前 1200 只剩 122 款 DLC，本機全抓是 331 款）；分批後
  // 每批 10 個並行，跟舊版 13 頁並行差不多，不會觸發限流。
  const runBatched = async (
    jobs: (() => Promise<{ items: DealsCarouselItem[]; totalCount: number }>)[]
  ): Promise<
    PromiseSettledResult<{ items: DealsCarouselItem[]; totalCount: number }>[]
  > => {
    const out: PromiseSettledResult<{
      items: DealsCarouselItem[];
      totalCount: number;
    }>[] = [];
    for (let i = 0; i < jobs.length; i += 10) {
      const chunk = jobs.slice(i, i + 10);
      out.push(...(await Promise.allSettled(chunk.map((fn) => fn()))));
      if (i + 10 < jobs.length) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    return out;
  };
  const [gamePages, dlcPages, freeGameByPrice, freeDlcByPrice] = await Promise.all([
    runBatched(
      starts.map((start) => () => fetchSteamSearchPage(start, 100, "_ASC", 998))
    ),
    runBatched(
      starts.map((start) => () => fetchSteamSearchPage(start, 100, "_ASC", 21))
    ),
    // 限時免費分本體／DLC 各抓一頁，kind 才標得對（/steam 免費篩選要用）。
    fetchSteamSearchPage(0, 100, "Price_ASC", 998).catch(() => ({
      items: [] as DealsCarouselItem[],
      totalCount: 0,
    })),
    fetchSteamSearchPage(0, 100, "Price_ASC", 21).catch(() => ({
      items: [] as DealsCarouselItem[],
      totalCount: 0,
    })),
  ]);
  const freeByPrice = {
    items: [
      ...freeGameByPrice.items.map((it) => ({ ...it, kind: "game" as const })),
      ...freeDlcByPrice.items.map((it) => ({ ...it, kind: "dlc" as const })),
    ],
  };
  const fulfilled = (
    pages: PromiseSettledResult<{ items: DealsCarouselItem[]; totalCount: number }>[]
  ) =>
    pages
      .filter(
        (p): p is PromiseFulfilledResult<{ items: DealsCarouselItem[]; totalCount: number }> =>
          p.status === "fulfilled"
      )
      .map((p) => p.value);
  const gameOk = fulfilled(gamePages);
  const dlcOk = fulfilled(dlcPages);
  const ok = [...gameOk, ...dlcOk];
  if (ok.length === 0) return { items: [], freeItems: [], totalCount: 0 };
  const seen = new Set<string>();
  const merged = [
    ...gameOk.flatMap((p) => p.items.map((it) => ({ ...it, kind: "game" as const }))),
    ...dlcOk.flatMap((p) => p.items.map((it) => ({ ...it, kind: "dlc" as const }))),
  ]
    .filter((it) => {
      if (seen.has(it.key)) return false;
      seen.add(it.key);
      return true;
    })
    .sort((a, b) => b.sortKey - a.sortKey || a.key.localeCompare(b.key));
  // 100% 限時免費領取進免費分頁（兩邊來源合併去重）；其餘本體按折扣取前
  // 1200、DLC 按折扣取前 300（本體優先、DLC 額外）。
  const freeSeen = new Set<string>();
  const freeItems = [...merged, ...freeByPrice.items]
    .filter((it) => it.sortKey === 100)
    .filter((it) => {
      if (freeSeen.has(it.key)) return false;
      freeSeen.add(it.key);
      return true;
    });
  const items = [
    ...merged
      .filter((it) => it.kind === "game" && it.sortKey < 100)
      .slice(0, DEALS_TOP_COUNT),
    ...merged
      .filter((it) => it.kind === "dlc" && it.sortKey < 100)
      .slice(0, DEALS_TOP_DLC_COUNT),
  ].sort((a, b) => b.sortKey - a.sortKey || a.key.localeCompare(b.key));
  // 總款數＝本體＋DLC 兩邊的 total_count 相加（每頁同類別回傳相同總數，
  // 取相異值加總；若某邊全失敗就只算成功那邊）。
  const totalCount = [...new Set(ok.map((p) => p.totalCount))].reduce(
    (a, b) => a + b,
    0
  );
  return { items, freeItems, totalCount };
}

interface EpicOffer {
  startDate?: string;
  endDate?: string;
  discountSetting?: { discountPercentage?: number };
}

interface EpicElement {
  title?: string;
  urlSlug?: string;
  price?: { totalPrice?: { originalPrice?: number } };
  keyImages?: { type?: string; url?: string }[];
  promotions?: {
    promotionalOffers?: { promotionalOffers?: EpicOffer[] }[];
    upcomingPromotionalOffers?: { promotionalOffers?: EpicOffer[] }[];
  } | null;
}

function epicImage(el: EpicElement): string | null {
  const images = Array.isArray(el.keyImages) ? el.keyImages : [];
  const wide = images.find((k) => k.type === "DieselStoreFrontWide")?.url;
  if (wide) return wide;
  return images.find((k) => k.type === "Thumbnail")?.url ?? null;
}

function parseEpic(data: unknown, nowMs: number): {
  current: DealsCarouselItem[];
  upcoming: DealsCarouselItem[];
} {
  const root = data as {
    data?: { Catalog?: { searchStore?: { elements?: EpicElement[] } } };
  } | null;
  const elements = root?.data?.Catalog?.searchStore?.elements;
  if (!Array.isArray(elements)) return { current: [], upcoming: [] };

  const current: DealsCarouselItem[] = [];
  const upcoming: DealsCarouselItem[] = [];
  for (const el of elements) {
    if (
      typeof el?.title !== "string" ||
      !el.title ||
      typeof el?.urlSlug !== "string" ||
      !el.urlSlug
    )
      continue;
    const image = epicImage(el);
    if (!image) continue;
    const offers =
      el.promotions?.promotionalOffers?.flatMap(
        (g) => g.promotionalOffers ?? []
      ) ?? [];
    const upcomingOffers =
      el.promotions?.upcomingPromotionalOffers?.flatMap(
        (g) => g.promotionalOffers ?? []
      ) ?? [];
    // 免費＝discountPercentage 0（Epic 免費遊戲的實際標記方式）。
    const freeNow = offers.find(
      (o) =>
        o.discountSetting?.discountPercentage === 0 &&
        o.startDate &&
        o.endDate &&
        Date.parse(o.startDate) <= nowMs &&
        nowMs <= Date.parse(o.endDate)
    );
    const freeNext = upcomingOffers.find(
      (o) =>
        o.discountSetting?.discountPercentage === 0 &&
        o.startDate &&
        Date.parse(o.startDate) > nowMs
    );
    const originalPrice = formatTwdCents(
      el.price?.totalPrice?.originalPrice
    );
    if (freeNow) {
      const end = formatTaipeiDate(freeNow.endDate);
      current.push({
        source: "epic",
        key: `epic-${el.urlSlug}`,
        title: el.title,
        image,
        url: `https://store.epicgames.com/zh-Hant/p/${el.urlSlug}`,
        badge: "免費",
        priceLine: originalPrice ? `原價 ${originalPrice}` : "免費領取",
        subLine: end ? `免費領取至 ${end}` : null,
        sortKey: Date.parse(freeNow.endDate ?? "") || 0,
      });
    } else if (freeNext) {
      const start = formatTaipeiDate(freeNext.startDate);
      upcoming.push({
        source: "epic",
        key: `epic-${el.urlSlug}`,
        title: el.title,
        image,
        url: `https://store.epicgames.com/zh-Hant/p/${el.urlSlug}`,
        badge: "即將免費",
        priceLine: originalPrice ? `原價 ${originalPrice}` : "即將免費",
        subLine: start ? `${start} 起免費` : null,
        sortKey: Date.parse(freeNext.startDate ?? "") || 0,
      });
    }
  }
  // 進行中依截止日近→遠；下週預告依開始日近→遠。
  current.sort((a, b) => a.sortKey - b.sortKey);
  upcoming.sort((a, b) => a.sortKey - b.sortKey);
  return { current, upcoming };
}

/** 抓 Steam 特價＋Epic 免費遊戲（/deals 獨立頁面用，分來源回傳）。
 *  單一來源失敗不影響另一來源；兩邊都失敗回空陣列。
 *  Steam 先走特價搜尋（前 1200 款、折扣大→小；100% 限時免費另外拆出）；
 *  搜尋無結果才退回 featuredcategories specials（10 款精選，當備援），
 *  此時 steamFromFallback=true——備援不是完整清單，頁面要顯示
 *  「Steam 資料暫時不完整」提示，不能當成正式結果默默呈現。 */
export async function fetchDealsPage(): Promise<DealsPageData> {
  const nowMs = Date.now();
  // USD→TWD 匯率先抓一次（EA／Ubisoft／Fanatical 特價換算台幣用；
  // er-api 即時、失敗退靜態快照，見 lib/fx.ts），三家共用同一匯率、
  // 不用各抓一次。整頁每小時快取，匯率每小時也只抓一次。
  const usdToTwdRate = await fetchUsdToTwd();
  const [steamSearch, epicRes, freeRes, eaRes, ubiRes, fanRes, epicDealsRes, gogRes] =
    await Promise.allSettled([
      fetchSteamSearchTop(),
      fetchJson(EPIC_URL),
      fetchFreeGames(),
      fetchEaDeals(usdToTwdRate),
      fetchUbisoftDeals(usdToTwdRate),
      fetchFanaticalDeals(usdToTwdRate),
      fetchEpicDeals(),
      fetchGogDeals(usdToTwdRate),
    ]);
  let steamItems: DealsCarouselItem[] = [];
  let steamFree: DealsCarouselItem[] = [];
  let steamTotalCount = 0;
  let steamFromFallback = false;
  if (steamSearch.status === "fulfilled") {
    steamItems = steamSearch.value.items;
    steamFree = steamSearch.value.freeItems;
    steamTotalCount = steamSearch.value.totalCount;
  } else {
    console.warn("[deals-carousel] Steam 搜尋失敗：", steamSearch.reason);
  }
  // 新上市補充清單（steamNew）不在這裡抓：它走獨立快取
  // getCachedSteamNew（lib/cached-data.ts，3 小時），由頁面層另外取、
  // 對特價清單去重後餵給 DealsTabs。原因（2026-12-06 線上驗證）：
  // 跟特價搜尋放同一支快取、每小時重抓一次的話，兩邊加起來 ~130 頁
  // 打 Steam，Vercel 出口 IP 被限流——並行跑時特價清單只剩 1280 款、
  // 新上市只覆蓋 6 天；接續跑時特價清單恢復 1500 款、新上市直接 0 款。
  // 獨立 3 小時快取把新上市抓取的頻率降到每 3 小時一次，不跟每小時
  // 的特價刷新搶額度；抓取本身也放慢（每批 5 個並行、批間隔 1 秒、
  // 單頁失敗重試一次，見 fetchSteamNewReleases）。
  if (steamItems.length === 0 && steamFree.length === 0) {
    try {
      const fallback = parseSteam(await fetchJson(STEAM_URL));
      steamFree = fallback.filter((it) => it.sortKey === 100);
      steamItems = fallback.filter((it) => it.sortKey < 100);
      if (fallback.length > 0) {
        steamFromFallback = true;
        console.warn("[deals-carousel] Steam 搜尋無結果，已退回 specials 備援（10 款精選，非完整清單）");
      }
    } catch (e) {
      console.warn("[deals-carousel] Steam 備援 specials 也失敗：", e);
    }
  }
  let epicCurrent: DealsCarouselItem[] = [];
  let epicUpcoming: DealsCarouselItem[] = [];
  if (epicRes.status === "fulfilled") {
    try {
      const parsed = parseEpic(epicRes.value, nowMs);
      epicCurrent = parsed.current;
      epicUpcoming = parsed.upcoming;
    } catch (e) {
      console.warn("[deals-carousel] Epic 資料解析失敗：", e);
    }
  } else {
    console.warn("[deals-carousel] Epic API 失敗：", epicRes.reason);
  }
  // Steam 特價在前（折扣大→小），Epic 免費在後（進行中→下週預告）。
  const items = [...steamItems, ...epicCurrent, ...epicUpcoming];
  // 免費遊戲直接抓（Epic US＋GamerPower；見 lib/free-games.ts），
  // 失敗時回空陣列、不影響 Steam／Epic。
  const freeGames =
    freeRes.status === "fulfilled"
      ? freeRes.value
      : { current: [] as DealsCarouselItem[], upcoming: [] as DealsCarouselItem[] };
  if (freeRes.status === "rejected") {
    console.warn("[deals-carousel] 免費遊戲抓取失敗：", freeRes.reason);
  }
  // EA／Ubisoft／Fanatical 特價：各自失敗回空陣列、不拖垮其他來源；
  // 下次快取到期自動重抓（每小時，見 lib/cached-data.ts）。
  // 免費／特價分流（2026-11-26）：三個來源的免費品項（fetcher 已標
  // freeKinds ["pc"]、badge「免費」）不進各平台特價分頁，改合併進
  // 免費遊戲區，跟 Epic／GamerPower 同一個清單；特價品項（折扣 <100%）
  // 才留各平台自己的分頁。免費區按現有規則重排：截止日近→遠在前、
  // 無截止日排最後（sortKey＝截止日毫秒或 MAX_SAFE_INTEGER）。
  const eaAll = eaRes.status === "fulfilled" ? eaRes.value : [];
  const ubisoftAll = ubiRes.status === "fulfilled" ? ubiRes.value : [];
  const fanaticalAll = fanRes.status === "fulfilled" ? fanRes.value : [];
  if (eaRes.status === "rejected") {
    console.warn("[deals-carousel] EA 特價抓取失敗：", eaRes.reason);
  }
  if (ubiRes.status === "rejected") {
    console.warn("[deals-carousel] Ubisoft 特價抓取失敗：", ubiRes.reason);
  }
  if (fanRes.status === "rejected") {
    console.warn("[deals-carousel] Fanatical 特價抓取失敗：", fanRes.reason);
  }
  // Epic／GOG 特價（2026-12-06 新增，見 lib/epic-deals.ts／
  // lib/gog-deals.ts）：各自失敗回空陣列、不拖垮其他來源；
  // 下次快取到期自動重抓（每小時，見 lib/cached-data.ts）。
  // 免費／特價分流：兩個 fetcher 已排除 100% 免費（免費走 freeGames），
  // 這裡不再拆分，直接進各平台自己的特價分頁。
  const epicDeals = epicDealsRes.status === "fulfilled" ? epicDealsRes.value : [];
  const gog = gogRes.status === "fulfilled" ? gogRes.value : [];
  if (epicDealsRes.status === "rejected") {
    console.warn("[deals-carousel] Epic 特價抓取失敗：", epicDealsRes.reason);
  }
  if (gogRes.status === "rejected") {
    console.warn("[deals-carousel] GOG 特價抓取失敗：", gogRes.reason);
  }
  const isFreeItem = (it: DealsCarouselItem) =>
    (it.freeKinds?.length ?? 0) > 0;
  const eaFree = eaAll.filter(isFreeItem);
  const ubisoftFree = ubisoftAll.filter(isFreeItem);
  const fanaticalFree = fanaticalAll.filter(isFreeItem);
  const ea = eaAll.filter((it) => !isFreeItem(it));
  const ubisoft = ubisoftAll.filter((it) => !isFreeItem(it));
  const fanatical = fanaticalAll.filter((it) => !isFreeItem(it));
  const freeGamesMerged = [
    ...freeGames.current,
    ...eaFree,
    ...ubisoftFree,
    ...fanaticalFree,
  ].sort((a, b) => a.sortKey - b.sortKey);
  // PC／家機分流（2026-11-26）：/deals 免費區只留 PC 側（freeKinds 含
  // pc 或 dlc；跨平台品項同時有 PC 類所以仍留在 /deals）；純家機品項
  // （freeKinds 只有 console／console-dlc）搬去 /console 免費遊戲分頁，
  // 由 lib/cached-data.ts 的 getCachedConsoleFreeGames 另外抓（同一份
  // fetchFreeGames、同樣每小時快取）。
  return {
    items,
    steam: steamItems,
    steamFree,
    epicCurrent,
    epicUpcoming,
    freeGames: freeGamesMerged.filter(isPcFreeItem),
    freeGamesUpcoming: freeGames.upcoming,
    ea,
    ubisoft,
    fanatical,
    epicDeals,
    gog,
    fetchedAt: new Date(nowMs).toISOString(),
    steamCount: steamItems.length,
    steamFreeCount: steamFree.length,
    steamTotalCount,
    steamFromFallback,
    epicCurrentCount: epicCurrent.length,
    epicUpcomingCount: epicUpcoming.length,
    eaCount: ea.length,
    ubisoftCount: ubisoft.length,
    fanaticalCount: fanatical.length,
    epicCount: epicDeals.length,
    gogCount: gog.length,
  };
}
