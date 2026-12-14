// ============================================================================
// 快取層（server-only：這個檔案只能被 Server Component / Route Handler import，
// 絕對不要被 Client Component 引用——它 import 了 next/cache）。
// ----------------------------------------------------------------------------
// 策略：公開資料用 Next.js unstable_cache 快取 1 小時（Vercel Data Cache，
// Hobby 免費方案內含，不用加購、不用換方案、不用多接服務）。
// 頁面本身維持 force-dynamic（每次請求仍跑 middleware＋讀登入狀態），
// 但點進去時重的資料庫查詢都變成快取命中，所以 TTFB 從 2 秒級降到毫秒級。
//
// 個人狀態絕對正確的保證（分三層）：
//   1. 快取的函式只讀「公開資料」（遊戲列、價格、公開的讚數／收藏數、
//      匯率、排行），key 裡沒有任何 userId，裡面也不讀 cookies。
//      快取函式用的 client 是不帶 cookie 的公開 client
//      （lib/supabase-public.ts），就算快取被打穿，裡面也沒有個人資料。
//      例外：首頁列表的 key 包含呼叫端傳入的可見國家範圍字串（cookie
//      解析出的 "ALL" 或代碼清單，公開設定、非個人資料），不同設定
//      不會共用同一份快取；cookie 本身由頁面（Server Component）讀，
//      不由快取函式讀。
//   2. 個人狀態（我是否按讚／收藏／已購買）永遠即時查、不快取：
//      頁面拿到快取的公開結果後，再用請求的 server client 跑
//      overlayMyGameFlags() 補上（只有當頁 12 款的 3 個小查詢）。
//   3. 會改變列表組成的個人清單（我的收藏 id、已購買 id）也是即時取，
//      而且它們是快取鍵的一部分——收藏／購買一變，下次就是新的 key，
//      不會拿到舊的排除結果。
// 按讚／收藏會改變公開計數（讚數／收藏數）：mutation API 路由
// （/api/likes、/api/collections）在成功後呼叫 revalidateTag()，
// 讓相關快取立即失效，下次載入就是新數字；就算沒清到，1 小時也會到期。
// 留言不進快取（留言一發就要看得到）；特價提醒（SaleBanner）是
// Client Component 本來就即時查，也不進快取。
// ============================================================================
import { unstable_cache } from "next/cache";
import { windowSnapshot } from "./snapshot-window";
import { createPublicClient } from "./supabase-public";
import type { GameWithPrices } from "./types";
import {
  fetchGamesPagePublicCore,
  fetchGamePublicCore,
  fetchGenreCountsPublic,
  fetchHistoricalLowPagePublic,
  fetchLimitedTimeFreePublic,
  fetchNearLowPagePublic,
  fetchNewReleasesCountPublic,
  fetchNewReleasesPagePublic,
  fetchUpcomingPagePublic,
  getLatestFx,
  getLatestPriceUpdate,
  getProductTypes,
  getRanking,
  type GamesPagePublicArgs,
  type GamesPageResult,
  type GenreCountsResult,
  type HistoricalLowPageResult,
  type LimitedTimeFreeGame,
  type NearLowPageResult,
  type NewReleasesCountResult,
  type NewReleasesPageResult,
  type UpcomingPageResult,
} from "./data";
import {
  fetchBestsellersPublic,
  type BestsellersResult,
} from "./bestsellers";
import { isSupabaseConfigured } from "./supabase-env";

/** 公開資料快取時間：1 小時（價格每小時更新一次即可；見任務說明）。 */
export const CACHE_REVALIDATE_SECONDS = 3600;

import {
  fetchDealsPage,
  fetchSteamNewReleases,
  type DealsPageData,
} from "./deals-carousel";

/** Steam 特價＋Epic 免費遊戲（/deals 獨立頁面，伺服器端抓取、每小時更新一次，
 *  不每次載入頁面都打 Steam／Epic API；抓取失敗時該來源回空陣列）。
 *  2026-11-23 輪播改獨立頁面：快取 key 從 deals-carousel-v1 換成
 *  deals-page-v1（資料形狀改了，舊快取沒有分來源陣列，換 key 立刻重算）。
 *  2026-11-23 分頁改版：Steam 改走特價搜尋 API 取前 200 款，key 再換成
 *  deals-page-v2（舊快取的 Steam 只有 10 款精選）。抓取頁數 2 頁→3 頁
 *  時 key 再換成 deals-page-v3（Data Cache 存在磁碟、部署也不會清，
 *  2 頁版算出的 199 款會一直被 v2 快取吃到）。2026-11-23 再加 Steam
 *  限時免費（steamFree 欄位）與分頁改名，key 換成 deals-page-v4。
 *  2026-11-23 上限 200→350→510（Steam 抓 6 頁 600 列取前 510），key 換成
 *  deals-page-v6。2026-11-23 每頁 24 款→30 款（510 款剛好 17 頁），key 換成
 *  deals-page-v7。2026-11-23：四個清單全空時拋錯、不快取（見下方；
 *  key 不動，舊的好快取續用）。
 *  2026-11-23 21:00 高-1：Steam 搜尋從 Vercel 抓失敗、靜默退回 10 款
 *  specials 備援，還被當成正式結果快取 1 小時（STEAM 分頁只剩 10 款、
 *  steamTotalCount 0）。改法：(1) Steam 全空（搜尋＋備援都沒東西，
 *  不論 Epic 有沒有資料）就拋錯、不快取空結果——跟 Xbox／GamePass
 *  三個分頁 18:14 的「0 筆就拋錯」同一套做法，下次請求重抓；
 *  (2) 只有備援時（steamFromFallback）仍回傳、頁面顯示
 *  「Steam 資料暫時不完整」提示——備援跟 Epic 同包在這份資料裡，
 *  這裡拋錯會連 Epic 一起丟掉，標記＋提示比丟掉更實用；
 *  (3) key 換成 deals-page-v8，立刻丟掉被 10 款備援污染的 v7 快取、馬上重抓搜尋。
 *  2026-11-24 上限 510→900（Steam 抓 10 頁 1000 列取前 900），key 換成
 *  deals-page-v9。2026-11-26 免費分頁改吃免費資源自動抓的清單
 *  （data/free-games.json；DealsPageData 加 freeGames／freeGamesUpcoming），
 *  key 換成 deals-page-v10（舊快取沒有這兩個欄位）。
 *  2026-11-26 免費遊戲改由網站直接抓（Epic US＋GamerPower；
 *  lib/free-games.ts），不再讀 JSON、不用每日同步 cron，
 *  key 換成 deals-page-v11（舊快取立刻失效、馬上重抓）。
 *  2026-11-26 免費遊戲收錄範圍放寬：PC DLC＋主機遊戲／DLC 也收，
 *  卡片加備註（DLC、主機：PS5／XSX／Switch），key 換成 deals-page-v12。
 *  2026-11-26 免費遊戲截止日跟 Switch 牆一樣：顯示時間＋倒數，
 *  24 小時內琥珀色＋⚠ 警告，key 換成 deals-page-v13。
 *  2026-11-26 免費遊戲領取加分類篩選（全部／PC／DLC／家機／家機 DLC），
 *  key 換成 deals-page-v14。
 *  2026-11-26 新增 EA／Ubisoft／Fanatical 三個特價分頁（DealsPageData
 *  加 ea／ubisoft／fanatical 欄位），key 換成 deals-page-v15。
 *  2026-11-26 免費遊戲 PC／家機分流：/deals 免費區只留 PC 側
 *  （freeKinds 含 pc／dlc；純家機品項搬去 /console 免費遊戲分頁），
 *  key 換成 deals-page-v16（舊快取的 freeGames 還含純家機品項）。
 *  2026-11-26 Steam 拆成本體／DLC 兩條搜尋分開抓（各 25 頁），
 *  品項加 kind 欄位（本體／DLC）供「全部／本體／DLC」篩選用，
 *  key 換成 deals-page-v18（舊快取的 Steam 品項沒有 kind）。
 *  2026-11-26 Steam 50 頁改分批抓（每批 10 個並行，見
 *  lib/deals-carousel.ts），key 換成 deals-page-v19，強制用分批抓重算
 *  （v18 快取是 50 並行被限流的版本，前 1200 只有 122 款 DLC）。
 *  2026-11-26 EA 連結改用 franchiseSlug 路徑（見 lib/ea-deals.ts），
 *  key 換成 deals-page-v20，強制重算（v19 快取的 EA 連結是舊的
 *  單段 slug，104 款中有 34 款 404）。
 *  2026-11-26 Epic 連結改商店搜尋（見 lib/free-games.ts epicSearchUrl；
 *  urlSlug 不可靠，UUID 與部分可讀 slug 都會 404）＋標題 HTML 實體
 *  共用解碼（lib/html-entities.ts）＋Xbox 家機總數取 max，
 *  key 換成 deals-page-v21，強制重算。
 *  2026-12-06 Steam 品項加 releaseDate 上市日（搜尋列 search_released
 *  解析，供「新上市」篩選用，見 lib/deals-carousel.ts），
 *  key 換成 deals-page-v22，強制重算。
 *  2026-12-06 新上市語意修正：steamNew 欄位（Released_DESC 另外抓
 *  30 天內上市、未特價的原價遊戲，見 lib/deals-carousel.ts），
 *  key 換成 deals-page-v23，強制重算。
 *  2026-12-06 新上市抓取改接續跑（特價搜尋跑完才抓新上市，批間隔
 *  500ms＋單頁失敗重試一次）：並行跑時 Vercel 出口 IP 被 Steam 限流，
 *  線上特價清單只剩 1280 款、新上市只覆蓋 6 天，key 換成
 *  deals-page-v24，強制重算。
 *  2026-12-06 新上市改獨立快取 getCachedSteamNew（見下方，3 小時）：
 *  接續跑仍不夠，特價清單恢復 1500 款、新上市直接 0 款——兩邊加起來
 *  ~130 頁還是超過 Vercel 出口 IP 的額度；新上市不再進這支快取，
 *  key 換成 deals-page-v25，強制重算（清掉 v24 的壞快取）。
 *  2026-12-06 Epic／GOG 特價分頁上線（見 lib/epic-deals.ts、
 *  lib/gog-deals.ts：Epic 走 GraphQL 直連、GOG 走 CheapShark），
 *  DealsPageData 加 epicDeals／gog 欄位，key 換成 deals-page-v26，
 *  強制重算（舊快取沒有這兩個欄位）。
 *  2026-12-06 Ubisoft 特價修復（見 lib/ubisoft-deals.ts：商店改版
 *  拿掉原價、圖片改 lazy-load，解析器改只取特價、已下架的剔除），
 *  key 換成 deals-page-v27，強制重算（舊快取的 UBISOFT 是 0 款）。
 *  三個新來源都走同一套機制：fetchDealsPage 裡一起抓、每小時自動更新，
 *  不用另外開 cron、不用手動同步、不用推 GitHub 更新資料；
 *  單一來源失敗回空陣列、不拖垮整頁，下次快取到期自動重抓。 */
const getCachedDealsPageInner = unstable_cache(
  async (): Promise<DealsPageData> => {
    const data = await fetchDealsPage();
    // Steam 全空＝上游 Steam 來源全掛（搜尋＋備援都沒東西；Steam 常年
    // 上千款特價，0 款只會是抓失敗），拋錯、不把空 Steam 快取 1 小時；
    // Epic 有資料也不救——Epic 跟 Steam 同包在這份資料裡，空 Steam 被
    // 快取會把 STEAM 分頁鎖住 1 小時，下次請求重抓才會恢復（跟 Xbox
    // 三個分頁 18:14 空結果中毒同一類問題）。只有備援時不拋錯
    // （steamFromFallback=true）：備援至少有 10 款可看，頁面會標示
    // 「資料暫時不完整」，快取到期重抓時搜尋恢復就自動回到 1200 款。
    if (data.steam.length === 0 && data.steamFree.length === 0) {
      throw new Error("Steam 特價全部抓取失敗（回傳 0 款，不快取空結果）");
    }
    return data;
  },
  ["deals-page-v28"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["deals-page"] }
);

/** Steam 新上市補充清單（/deals STEAM 分頁的「新上市」模式用，見
 *  lib/deals-carousel.ts fetchSteamNewReleases）：30 天內上市、未特價
 *  的原價遊戲（約 4800 款，約 3300 款原價），由頁面層另外取、對特價
 *  清單去重後餵給 DealsTabs。
 *  獨立快取、3 小時（不是跟特價清單同一支 1 小時快取）：2026-12-06
 *  線上驗證，放同一支快取、每小時重抓一次的話，特價搜尋＋新上市抓取
 *  兩邊加起來 ~130 頁打 Steam，Vercel 出口 IP 被限流——並行跑時特價
 *  清單只剩 1280 款、新上市只覆蓋 6 天；接續跑時特價清單恢復 1500 款、
 *  新上市直接 0 款。獨立快取把新上市抓取的頻率降下來，不跟每小時
 *  的特價刷新搶額度；抓取本身也放慢（每批 5 個並行、批間隔 2 秒、
 *  單頁失敗重試一次）。新上市是 30 天滾動視窗，3 小時的陳舊度可以
 *  接受（只是最近 3 小時才上市的遊戲可能還沒進來）；TTL 取 3 小時
 *  而不是 6 小時，是讓限流造成覆蓋不全的那次快取能更快被重抓取代。
 *  全部失敗（回傳 0 款）時拋錯、不快取空結果，頁面層 fallback 回
 *  空陣列、新上市模式退回只篩特價清單。 */
const getCachedSteamNewInner = unstable_cache(
  async (): Promise<DealsCarouselItem[]> => {
    const data = await fetchSteamNewReleases();
    if (data.length === 0) {
      throw new Error("Steam 新上市補充抓取失敗（回傳 0 款，不快取空結果）");
    }
    return data;
  },
  ["steam-new-v3"],
  { revalidate: 6 * 3600, tags: ["steam-new"] }
);

import {
  fetchXboxPcDeals,
  type XboxPcDealsData,
} from "./xbox-deals";

/** Xbox PC 特價（/deals 下方區塊，伺服器端抓取、每小時更新一次，
 *  不每次載入頁面都打 Microsoft API；抓取失敗時回空陣列、該區塊顯示空狀態）。
 *  2026-11-23 分頁改版：從前 50 款擴到前 200 款，key 換成
 *  xbox-pc-deals-v2（舊快取只有 50 款）。2026-11-23 上限 200→350→510
 *  （Reco 取 6 頁 600 個 id 取前 510），key 換成 xbox-pc-deals-v4。
 *  2026-11-23 每頁 24 款→30 款，key 換成 xbox-pc-deals-v5。
 *  2026-11-23 18:14 微軟端從 Vercel 抓失敗、空結果被快取 1 小時
 *  （XBOX PC 分頁變 0 款）；改成 0 款就拋錯、不快取空結果，key 換成
 *  xbox-pc-deals-v6 立刻重算（跟 /near-low commit b4dc3c49 同一套修法）。
 *  2026-11-24 上限 510→900（Reco 取 10 頁 1000 個 id 取前 900），key 換成
 *  xbox-pc-deals-v7。2026-11-26 品項加 kind 欄位（本體／DLC 分類，
 *  見 lib/xbox-deals.ts），key 換成 xbox-pc-deals-v8。
 *  2026-12-06 品項加 releaseDate 上市日（Display Catalog
 *  MarketProperties.OriginalReleaseDate，供「新上市」篩選用），
 *  key 換成 xbox-pc-deals-v9，強制重算。
 *  2026-12-06 新上市語意修正：newItems 欄位（Reco「New」清單另外抓
 *  30 天內上市、未特價的原價遊戲，見 lib/xbox-deals.ts），
 *  key 換成 xbox-pc-deals-v10，強制重算。 */
const getCachedXboxPcDealsInner = unstable_cache(
  async (): Promise<XboxPcDealsData> => {
    const data = await fetchXboxPcDeals();
    if (data.items.length === 0) {
      throw new Error("Xbox PC 特價抓取失敗（回傳 0 款，不快取空結果）");
    }
    return data;
  },
  ["xbox-pc-deals-v10"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["xbox-pc-deals"] }
);

import {
  fetchXboxConsoleDeals,
  type XboxConsoleDealsData,
} from "./xbox-console-deals";

/** Xbox 家機特價（/console 家機頁，伺服器端抓取、每小時更新一次）。
 *  2026-11-23 新增：與 PC 版同一條管線（Reco 清單＋Display Catalog），
 *  只差平台 filter 為 Windows.Xbox；實測抽 50 款有 48 款是家機＋台幣折價。
 *  2026-11-23 12:17 shawn 改方向：家機不做 /deals 第四分頁，改獨立頁 /console，
 *  這裡的快取不動（key 仍是 xbox-console-deals-v1，資料本身沒變）。
 *  2026-11-23 上限 200→350→510（Reco 取 6 頁 600 個 id 取前 510），key 換成
 *  xbox-console-deals-v3。2026-11-23 每頁 24 款→30 款，key 換成
 *  xbox-console-deals-v4。2026-11-23 18:14 微軟端從 Vercel 抓失敗、
 *  空結果被快取 1 小時（XBOX 家機分頁變 0 款）；改成 0 款就拋錯、
 *  不快取空結果，key 換成 xbox-console-deals-v5 立刻重算
 *  （跟 /near-low commit b4dc3c49 同一套修法）。
 *  2026-11-24 上限 510→900（Reco 取 10 頁 1000 個 id 取前 900），key 換成
 *  xbox-console-deals-v6。2026-11-26 品項加 kind 欄位（本體／DLC 分類，
 *  見 lib/xbox-console-deals.ts），key 換成 xbox-console-deals-v7。
 *  2026-12-06 品項加 releaseDate 上市日（Display Catalog
 *  MarketProperties.OriginalReleaseDate，供「新上市」篩選用），
 *  key 換成 xbox-console-deals-v8，強制重算。
 *  2026-12-06 新上市語意修正：newItems 欄位（Reco「New」清單另外抓
 *  30 天內上市、未特價的原價遊戲，見 lib/xbox-deals.ts），
 *  key 換成 xbox-console-deals-v9，強制重算。 */
const getCachedXboxConsoleDealsInner = unstable_cache(
  async (): Promise<XboxConsoleDealsData> => {
    const data = await fetchXboxConsoleDeals();
    if (data.items.length === 0) {
      throw new Error("Xbox 家機特價抓取失敗（回傳 0 款，不快取空結果）");
    }
    return data;
  },
  ["xbox-console-deals-v9"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["xbox-console-deals"] }
);

import { fetchPsDeals, type PsDealsData } from "./ps-deals";

/** PS 家機特價（/console 家機頁，伺服器端抓取、每小時更新一次）。
 *  2026-11-23 新增：官方 GraphQL categoryGridRetrieve（persisted hash
 *  來自公開文件 mrt1m/playstation-store-api），抓 SALES＋OFFERS
 *  兩個特價分類、只列目前真的有折扣的；實測當下聯集去重後 44 款
 *  （沒大檔期所以少，不是 bug），價格已抽 2 款對照未登入商店頁驗證過。
 *  2026-11-23 擴量：改抓優惠頁「所有優惠」分類
 *  （3f772501…，總數 2,862；瀏覽器實測抓到的分類 ID），sales30 倒序
 *  分段抓、只列折扣 ≥50%、折扣大→小、前 200 款；key 換成 ps-deals-v2
 *  （舊快取是 SALES＋OFFERS 的 44 款舊形狀）。2026-11-23 上限 200→350→510
 *  （最多掃 50 頁、抓滿 510 款 ≥50% 就停），key 換成 ps-deals-v4。
 *  2026-11-23 每頁 24 款→30 款，key 換成 ps-deals-v5。
 *  2026-11-23 晚：標題改繁中（X-PSN-Store-Locale-Override）＋誠實 UA，
 *  key 換成 ps-deals-v6（舊快取是簡體標題）。
 *  2026-11-23：0 款就拋錯、不快取空結果（跟 Xbox 三個分頁 18:14
 *  空結果中毒同一類問題；「所有優惠」分類 2,862 款、≥50% 實測 510 款，
 *  真的 0 款只會是 GraphQL 抓失敗。key 不動，舊的好快取續用）。
 *  2026-11-24 上限 510→900（最多掃 90 頁、抓滿 900 款 ≥50% 就停），key 換成
 *  ps-deals-v7。
 *  2026-11-24 上限 900→1621（最多掃 130 頁、抓滿 1621 款 ≥50% 就停；
 *  當天全分類 2,864 款實測 ≥50% 去重後 1,621 款、整輪約 25 秒），key 換成
 *  ps-deals-v8。
 *  2026-11-24 首輪 v8 掃描只收到 1,378 款（Sony 端部分分頁失敗、非資料
 *  變動；同一時間獨立全掃仍為 1,621 款），key 換成 ps-deals-v9 強制重掃。
 *  2026-11-24 v9 重掃一樣只收到 1,378 款（缺的都在 offset 2160 之後
 *  的頁面，疑似 Sony 限流 Vercel 出口 IP）；lib/ps-deals.ts 加空頁重掃
 *  （隔 2 秒、5 秒各一次）＋本頁 maxDuration 拉到 60，key 換成
 *  ps-deals-v10。2026-11-26 品項加 kind 欄位（本體／DLC 分類，
 *  見 lib/ps-deals.ts），key 換成 ps-deals-v11。 */
const getCachedPsDealsInner = unstable_cache(
  async (): Promise<PsDealsData> => {
    const data = await fetchPsDeals();
    if (data.items.length === 0) {
      throw new Error("PS 特價抓取失敗（回傳 0 款，不快取空結果）");
    }
    return data;
  },
  ["ps-deals-v11"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["ps-deals"] }
);

import {
  fetchGamePassNew,
  type GamePassNewData,
  type GamePassPlatform,
} from "./gamepass";

/** Game Pass 最近新增（/deals PC 分頁、/console 家機分頁，伺服器端抓取、
 *  每小時更新一次）。2026-11-23 新增：xbox.com sigls v3 recentlyadded
 *  分類＋Display Catalog 補資料；家機 31 款、PC 33 款（實測）。
 *  快取 key 分平台（gamepass-new-console-v1／gamepass-new-pc-v1）。
 *  2026-11-23：0 款就拋錯、不快取空結果（18:14 微軟端抓失敗、XGP
 *  家機被空結果鎖 1 小時，跟 /near-low commit b4dc3c49 同一套修法）。
 *  家機 key 換成 gamepass-new-console-v2 立刻重算；PC 當時快取是好的
 *  （33 款），key 不動、舊快取續用到期，之後重抓一樣受拋錯保護。
 *  2026-11-26 品項加 kind 欄位（本體／DLC 分類，見 lib/gamepass.ts），
 *  家機 key 換成 gamepass-new-console-v3、PC key 換成 gamepass-new-pc-v2。
 *  2026-12-06 品項加 releaseDate 上市日（Display Catalog
 *  MarketProperties.OriginalReleaseDate，供「新上市」篩選用），
 *  家機 key 換成 gamepass-new-console-v4、PC key 換成 gamepass-new-pc-v3，
 *  強制重算。 */
export const getCachedGamePassNew = (
  platform: GamePassPlatform
): Promise<GamePassNewData> =>
  platform === "console"
    ? windowSnapshot("gamepass-new-console", getCachedGamePassNewConsoleInner)
    : windowSnapshot("gamepass-new-pc", getCachedGamePassNewPcInner);

const getCachedGamePassNewConsoleInner = unstable_cache(
  async (): Promise<GamePassNewData> => {
    const data = await fetchGamePassNew("console");
    if (data.items.length === 0) {
      throw new Error("Game Pass 家機新進抓取失敗（回傳 0 款，不快取空結果）");
    }
    return data;
  },
  ["gamepass-new-console-v4"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["gamepass-new"] }
);

const getCachedGamePassNewPcInner = unstable_cache(
  async (): Promise<GamePassNewData> => {
    const data = await fetchGamePassNew("pc");
    if (data.items.length === 0) {
      throw new Error("Game Pass PC 新進抓取失敗（回傳 0 款，不快取空結果）");
    }
    return data;
  },
  ["gamepass-new-pc-v3"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["gamepass-new"] }
);

import { fetchPsPlusNew, type PsPlusNewData } from "./ps-plus";

import { fetchFreeGames, type FreeGamesData } from "./free-games";
import { fetchYoutubeShorts, type ShortsVideo } from "./youtube-shorts";
import { isConsoleFreeItem } from "./deals-carousel";
import type { DealsCarouselItem } from "./deals-carousel";

/** 家機免費遊戲（/console 免費遊戲分頁，伺服器端抓取、每小時更新一次）。
 *  2026-11-26 新增：他說免費遊戲的家機跟家機 DLC 不要跟 PC 免費遊戲
 *  混在 /deals，要在 /console 另外開一個免費遊戲區分類。來源就是
 *  lib/free-games.ts 抓到的 GamerPower 品項裡 freeKinds 含 console／
 *  console-dlc 者（純家機＋跨平台品項；跨平台品項在 /deals 跟 /console
 *  兩邊都顯示，見 lib/deals-carousel.ts 的分流說明）。
 *  跟 /deals 免費區同一份 fetchFreeGames、同樣每小時快取（各自的
 *  unstable_cache key），不用另外開 cron、不用手動同步。
 *  0 款不拋錯（家機免費遊戲本來就少、檔期外可能真的 0 款），只回空陣列、
 *  分頁顯示空狀態；抓取失敗也回空陣列、不拖垮整頁。 */
export interface ConsoleFreeGamesData {
  items: DealsCarouselItem[];
  fetchedAt: string;
}

const getCachedConsoleFreeGamesInner = unstable_cache(
  async (): Promise<ConsoleFreeGamesData> => {
    const data = await fetchFreeGames();
    return {
      items: data.current.filter(isConsoleFreeItem),
      fetchedAt: data.fetchedAt,
    };
  },
  ["console-free-games-v2"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["console-free-games"] }
);

/** 全部免費遊戲（PC＋家機，/api/search 免費來源用；/deals 與 /console
 *  免費區用同一份 fetchFreeGames、各自的快取 key）。
 *  2026-12-02 新增：LINE 機器人查價也要回免費領取資訊，Epic 官方＋
 *  GamerPower 聚合（Steam／IndieGala／itch.io／GOG），每小時更新。
 *  0 款不拋錯（檔期外可能真的 0 款），只回空陣列；抓取失敗也回空陣列、
 *  不拖垮搜尋（跟 getCachedConsoleFreeGames 同一套做法）。
 *  2026-12-04 台灣領取規則（見 lib/free-games.ts）：TW 店面沒有的
 *  Epic 品項不再收錄，key 從 v1 換成 v2，舊快取直接作廢。 */
const getCachedFreeGamesInner = unstable_cache(
  async (): Promise<FreeGamesData> => {
    const data = await fetchFreeGames();
    if (data.current.length === 0 && data.upcoming.length === 0) {
      throw new Error("免費遊戲抓取失敗（回傳 0 款，不快取空結果）");
    }
    return data;
  },
  ["free-games-v2"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["free-games"] }
);

/** YouTube Shorts 輪播（/gacha 標題正下方，2026-12-04 shawn 決定）：
 *  頻道公開 RSS，不用金鑰、不用額度，每小時更新一次。
 *  2026-12-04 上午輪播突然消失：RSS 抓取失敗一次，空陣列被快取
 *  了一小時（空結果中毒，跟 2026-11-23 的 TW,HK／PS Plus 同一類
 *  問題）。改成跟 PS Plus 同一套做法：0 支就拋錯、不快取空結果，
 *  下次請求立刻重抓；/gacha 那邊接住錯誤、照樣顯示整頁（見
 *  app/gacha/page.tsx）。key 從 v1 換成 v2，舊的空快取直接作廢。
 *  2026-12-06：ShortsVideo 加 isWeekly（週報黃框＋標籤），key 換成 v3，
 *  舊快取沒帶 isWeekly、直接作廢。 */
export const getCachedShorts = unstable_cache(
  async (): Promise<ShortsVideo[]> => {
    const videos = await fetchYoutubeShorts();
    if (videos.length === 0) {
      throw new Error("YouTube Shorts 抓取失敗（回傳 0 支，不快取空結果）");
    }
    return videos;
  },
  ["youtube-shorts-v3"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["youtube-shorts"] }
);

/** PS Plus 本月新進（/console 家機頁 PS PLUS 分頁，伺服器端抓取、
 *  每小時更新一次）。2026-11-23 新增：PS Blog sitemap 自動發現當月
 *  目錄文＋每月遊戲文，解析 <strong>遊戲名 | PS5, PS4</strong> 清單，
 *  再用官方搜尋對應到台灣商店商品拿圖片／連結。
 *  2026-11-23：0 款就拋錯、不快取空結果（跟 Xbox 三個分頁 18:14
 *  空結果中毒同一類問題；文章存在就一定有遊戲，0 款只會是抓失敗。
 *  key 不動，舊的好快取續用）。
 *  2026-11-23 晚：誠實 UA（不偽裝瀏覽器、拿掉 Referer／Origin），
 *  key 換成 ps-plus-new-v2，強制用新 UA 重抓一次。
 *  2026-11-26 品項加 kind 欄位（本體／DLC 分類，見 lib/ps-plus.ts），
 *  key 換成 ps-plus-new-v3。 */
const getCachedPsPlusNewInner = unstable_cache(
  async (): Promise<PsPlusNewData> => {
    const data = await fetchPsPlusNew();
    if (data.items.length === 0) {
      throw new Error("PS Plus 新進抓取失敗（回傳 0 款，不快取空結果）");
    }
    return data;
  },
  ["ps-plus-new-v3"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["ps-plus-new"] }
);

export const getCachedDealsPage = () => windowSnapshot("deals-page", getCachedDealsPageInner);
export const getCachedSteamNew = () => windowSnapshot("steam-new", getCachedSteamNewInner);
export const getCachedXboxPcDeals = () => windowSnapshot("xbox-pc-deals", getCachedXboxPcDealsInner);
export const getCachedXboxConsoleDeals = () => windowSnapshot("xbox-console-deals", getCachedXboxConsoleDealsInner);
export const getCachedPsDeals = () => windowSnapshot("ps-deals", getCachedPsDealsInner);
export const getCachedConsoleFreeGames = () => windowSnapshot("console-free-games", getCachedConsoleFreeGamesInner);
export const getCachedFreeGames = () => windowSnapshot("free-games", getCachedFreeGamesInner);
export const getCachedPsPlusNew = () => windowSnapshot("ps-plus-new", getCachedPsPlusNewInner);

/** 首頁公開列表（分頁＋篩選＋排序）。key = 全部篩選條件＋個人 id 清單，
 *  所以不同篩選／不同使用者的排除清單不會共用同一份快取。
 *  內層 unstable_cache：查詢失敗時直接拋錯——Next 14.2.35 的
 *  unstable_cache 只在 cb 成功回傳後才寫 Data Cache，拋出的錯誤
 *  不會被快取，下次請求會重新查詢，不會把 migration 空窗等短暫
 *  錯誤的空結果鎖住 1 小時（2026-11-23 TW,HK 快取中毒事件）。
 *  外層接住錯誤，回傳帶 error 的空結果，頁面據此顯示
 *  「資料載入失敗」橫幅（不當成資料庫沒遊戲）。 */
const getCachedGamesPagePublicInner = unstable_cache(
  async (args: GamesPagePublicArgs): Promise<GamesPageResult> => {
    const result = await fetchGamesPagePublicCore(createPublicClient(), args);
    if (result.error) throw new Error(result.error);
    return result;
  },
  // v11：2026-12-06 牆面「語言」篩選（?lang=trad|simp，見 lib/data.ts
  // LangFilter；RPC games_page_deals_order v6 的 p_lang）＋卡片人數／
  // 類型小標籤（GAME_COLUMNS 多了 players_*／languages 欄位）。
  // v12：2026-12-06 牆面「新上市」篩選（?new=1，見 lib/data.ts
  // newRelease；RPC games_page_deals_order v7 的 p_new_release）。
  // 舊 key 的快取沒有這些欄位／條件，換 key 讓它立刻重算（部署不會清
  // Data Cache）。同 key 也帶 2026-12-06 牆面「上市日期」排序 0 款修正
  // （當頁遊戲零價格列時不再回 total 0，見 lib/data.ts；v10 快取鎖住了
  // 0 款的空結果）。
  ["games-page-v12"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["games-page"] }
);

export async function getCachedGamesPagePublic(
  args: GamesPagePublicArgs
): Promise<GamesPageResult> {
  try {
    return await getCachedGamesPagePublicInner(args);
  } catch (e) {
    const page = Math.max(1, args.page ?? 1);
    return {
      games: [],
      total: 0,
      page,
      totalPages: 0,
      error: e instanceof Error ? e.message : "首頁查詢失敗",
    };
  }
}

/** 遊戲詳情公開資料（遊戲＋價格＋公開讚數／收藏數）。key 換 game-v2
 *  （2026-11-24）：Game 多了 screenshots 欄位，舊 key 的快取沒有它，
 *  換 key 讓畫廊立刻有截圖，不用等 1 小時舊快取過期。
 *  2026-12-04：fetchGamePublicCore 查詢失敗現在會拋錯（見 lib/data.ts），
 *  拋錯不會被 unstable_cache 寫入，所以逾時不會把 null 鎖 1 小時害
 *  詳情頁 404；頁面層接住拋錯顯示「資料載入失敗」（見
 *  app/games/[slug]/page.tsx），跟 2026-12-01 排行榜同一套做法。 */
export const getCachedGamePublic = unstable_cache(
  async (slug: string): Promise<GameWithPrices | null> =>
    fetchGamePublicCore(createPublicClient(), slug),
  ["game-v2"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["game"] }
);

import { getComments } from "./data";
import { fetchRelatedGames } from "./related-games";
import { createSupabaseAdminClient } from "./supabase-admin";
import type { CommentItem, RelatedGameGroups } from "./types";

/** 詳情頁「相關內容」快取（2026-12-12 CPU 優化）：與使用者無關，
 *  key 含 gameId＋hideAdult，成人過濾狀態不同絕不共用同一份——
 *  未授權者永遠只會拿到 hideAdult=true 的版本。1 小時到期，
 *  價格新鮮度與遊戲頁一致。 */
export const getCachedRelatedGames = unstable_cache(
  async (
    gameId: string,
    hideAdult: boolean
  ): Promise<RelatedGameGroups> =>
    fetchRelatedGames(createPublicClient(), gameId, hideAdult),
  ["related-games-v1"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["game"] }
);

/** 留言封鎖名單快取（2026-12-12）：原本每個詳情頁請求都用
 *  service-role 查一次 comment_blocks。名單變動極少，快取 5 分鐘；
 *  封鎖生效最多延遲 5 分鐘。查詢失敗回空陣列（與原本行為一致），
 *  但失敗結果不快取（拋錯讓 unstable_cache 不寫入，下次重查）。 */
export const getCachedBlockedUserIds = unstable_cache(
  async (): Promise<string[]> => {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from("comment_blocks")
      .select("user_id");
    if (error) throw error;
    return ((data as { user_id: string }[] | null) ?? []).map(
      (r) => r.user_id
    );
  },
  ["comment-blocks-v1"],
  { revalidate: 300 }
);

/** 未登入者的留言快取（2026-12-12）：爬蟲／匿名佔詳情頁絕大多數，
 *  留言原本每請求查 2 次 DB。只快取 userId=null 的公開版本
 *  （liked_by_me 恆 false、無個人資料），key 含封鎖名單指紋，
 *  名單一變 key 就變、不會拿到舊過濾結果。TTL 120 秒，匿名者
 *  看到新留言最多晚 2 分鐘；已登入者仍即時查（發留言立刻看得到）。 */
export const getCachedCommentsPublic = unstable_cache(
  async (
    gameId: string,
    blockedKey: string
  ): Promise<CommentItem[]> =>
    getComments(
      createPublicClient(),
      gameId,
      null,
      new Set(blockedKey ? blockedKey.split(",") : [])
    ),
  ["comments-public-v1"],
  { revalidate: 120 }
);

/** 收藏排行 TOP 10（完全公開）。key 換 ranking-v2（2026-11-23）：
 *  on_sale／sale_end 是 getRanking 裡算好才快取的，舊 key 的快取
 *  會把已結束的特價繼續當特價中再錯 1 小時；換 key 立刻重算。
 *  2026-12-01：key 換 v3——舊快取被一次查詢逾時毒成 []，DB 明明
 *  有 2 筆收藏，頁面卻顯示「目前尚無排行資料」；getRanking 查詢
 *  失敗現在會拋錯（見 lib/data.ts），拋錯不會被快取。 */
export const getCachedRanking = unstable_cache(
  async (onlyOnSale: boolean, limit: number, hideAdult = true) =>
    getRanking(createPublicClient(), onlyOnSale, limit, hideAdult),
  ["ranking-v3"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["ranking"] }
);

/** 匯率快照／價格最後更新時間／商品類型（公開、幾乎不變）。 */
export const getCachedLatestFx = unstable_cache(
  async () => getLatestFx(createPublicClient()),
  ["latest-fx"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["meta"] }
);

import {
  NSO_FX_DATE,
  NSO_FX_PER_USD,
  NSO_FX_SOURCE,
} from "./nso-prices";

export interface NsoFxData {
  /** 每 1 美元兌各幣別（與 NSO_FX_PER_USD 同形）。 */
  perUsd: Record<string, number>;
  /** 匯率日期（台北日期 YYYY-MM-DD）。 */
  date: string;
  /** 來源說明（頁面顯示用）。 */
  source: string;
  /** true = 即時抓到的；false = 抓不到、退回靜態快照。 */
  live: boolean;
}

/** NSO 換算用的即時匯率（/nso 頁，2026-11-23 起不用靜態快照）。
 *  來源 https://open.er-api.com/v6/latest/USD（站上其他地方本來就用
 *  這個來源；er-api 每天 00:02 UTC 左右更新一次）。每小時快取一次；
 *  抓不到（斷線、回應異常、缺幣別）就退回 lib/nso-prices.ts 的靜態
 *  快照表（2026-11-23），頁面照常顯示、只在匯率行註明是快照。 */
const NSO_FX_URL = "https://open.er-api.com/v6/latest/USD";
const NSO_FX_LIVE_SOURCE = "open.er-api.com（USD 基準，即時）";

async function fetchNsoFxLive(): Promise<NsoFxData> {
  const res = await fetch(NSO_FX_URL, {
    headers: {
      Accept: "application/json",
      "User-Agent": "shawn-game-studio-nso-fx/1.0",
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${NSO_FX_URL}`);
  const data = (await res.json()) as {
    result?: string;
    rates?: Record<string, number>;
    time_last_update_utc?: string;
  };
  if (data.result !== "success" || !data.rates) {
    throw new Error("er-api 回應異常");
  }
  const perUsd: Record<string, number> = {};
  for (const c of Object.keys(NSO_FX_PER_USD)) {
    const v = data.rates[c];
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
      throw new Error(`er-api 缺 ${c} 匯率`);
    }
    perUsd[c] = v;
  }
  const updated = data.time_last_update_utc
    ? new Date(data.time_last_update_utc)
    : new Date();
  const date = Number.isNaN(updated.getTime())
    ? NSO_FX_DATE
    : new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Taipei",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(updated);
  return { perUsd, date, source: NSO_FX_LIVE_SOURCE, live: true };
}

export const getCachedNsoFx = unstable_cache(
  async (): Promise<NsoFxData> => {
    try {
      return await fetchNsoFxLive();
    } catch (e) {
      console.warn("[nso-fx] 即時匯率抓取失敗，退回靜態快照：", e);
      return {
        perUsd: NSO_FX_PER_USD,
        date: NSO_FX_DATE,
        source: NSO_FX_SOURCE,
        live: false,
      };
    }
  },
  ["nso-fx-v1"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["nso-fx"] }
);

export const getCachedLatestPriceUpdate = unstable_cache(
  async () => getLatestPriceUpdate(createPublicClient()),
  ["latest-price-update"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["meta"] }
);

export const getCachedProductTypes = unstable_cache(
  async () => getProductTypes(createPublicClient()),
  // 2026-11-23：key 換 v2——舊 key 快取的是錯誤的 ["bundle"]（見
  // lib/data.ts getProductTypes 的修正說明），不換 key 還要再錯 1 小時。
  ["product-types-v2"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["meta"] }
);

/** 接近歷史低價列表頁（DB 層單一查詢，見 lib/data.ts）。
 *  失敗時拋錯、不回傳 error 形狀：拋錯不會被 unstable_cache 寫入，
 *  下次請求會重查；回傳 error 形狀會被快取 1 小時，頁面在這 1 小時
 *  內一直顯示「資料準備中」（2026-11-23 的教訓：首頁 0 款 bug 與
 *  /near-low 34 秒壞掉都是同一類問題）。頁面端用 try/catch 接住，
 *  照樣顯示「資料準備中」，畫面不變。
 *  2026-11-23：主路徑改 view 欄位單一查詢，key 換 v3（舊 v2 快取
 *  是全掃描候選的形狀，結構不同，換 key 立刻重算）。
 *  2026-12-01：總數 > 0、範圍內頁碼卻 0 款的殘缺結果也要拋錯、不快取
 *  （見下方 guard）。當天第 1 頁就是這樣卡住的：總數 6140、分頁
 *  都在，卡片全空，重新整理也沒用——取遊戲清單那步查詢逾時
 *  （fetchWithTimeout 8 秒）被 fetchGamesByIdsPublic 吃掉回 []，
 *  error 卻是 null，殘缺結果被快取 1 小時；第 2 頁是另一筆快取，
 *  所以正常。key 換 v4 丟掉已中毒的第 1 頁快取，立刻重算。
 *  2026-12-04：成人 regex 大幅擴充（同 historical-low），舊快取頁
 *  含色情遊戲的問題一樣存在——key 換 v5，讓過濾改動立即生效。 */
export const getCachedNearLowPage = unstable_cache(
  async (
    page: number,
    country?: string,
    hideAdult = true
  ): Promise<NearLowPageResult> => {
    const result = await fetchNearLowPagePublic(
      createPublicClient(),
      page,
      country,
      hideAdult
    );
    if (result.error) throw new Error(result.error);
    // 範圍內頁碼（page <= totalPages）總數 > 0 卻 0 款，是殘缺結果：
    // 取遊戲清單那步出錯被吃掉（或 416 越界處理回空頁），error 卻是
    // null。絕對不能快取，否則頁面卡住 1 小時。拋錯讓下次請求重查。
    // 越界頁碼（page > totalPages）本來就是空頁，頁面層會導回最後
    // 一頁，不在此限。
    if (
      result.total > 0 &&
      result.page <= result.totalPages &&
      result.games.length === 0
    ) {
      throw new Error(
        `接近歷史低價第 ${result.page} 頁查到 0 款（總數 ${result.total}），不快取殘缺結果`
      );
    }
    return result;
  },
  ["near-low-page-v5"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["near-low"] }
);

/** 準備上市列表頁（單一索引查詢，快取整頁結果）。
 *  2026-11-19：每頁 12 款 → 100 款（跟接近歷史低價一樣），key 換 v2，
 *  否則舊 12 款快取會用新頁碼切出錯的範圍（near-low 頁 2 曾因此重號）。
 *  2026-11-23：查詢失敗（unavailable）時拋錯，不快取「資料補充中」
 *  的空結果（跟 /near-low 同一個教訓）；頁面端 try/catch 接住後照樣
 *  顯示「資料補充中」，畫面不變。 */
export const getCachedUpcomingPage = unstable_cache(
  async (page: number, hideAdult = true): Promise<UpcomingPageResult> => {
    const result = await fetchUpcomingPagePublic(
      createPublicClient(),
      page,
      hideAdult
    );
    if (result.unavailable) {
      throw new Error("準備上市查詢失敗（資料補充中）");
    }
    return result;
  },
  ["upcoming-page-v2"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["upcoming"] }
);

/** 新上市總數（/switch-price 牆頂快捷卡「新上市遊戲」數字用，2026-12-06）。
 *  失敗（unavailable）時拋錯、不快取空結果，頁面端接住後顯示
 *  「資料準備中」（跟準備上市同一套做法）。key 單獨開，不跟牆面
 *  列表共用；每天數字會變（30 天視窗每天往前滑一天），1 小時快取
 *  內的數字是當天快照，誤差最多 1 小時可接受。
 *  2026-12-06 12:24：成人過濾 migration 跑完（Dark Fantasy Girls
 *  is_porn=true），舊快取 1 小時內總數還會是 316，key 換 v2 強制重算
 *  （重算後 315）。 */
export const getCachedNewReleasesCount = unstable_cache(
  async (hideAdult = true): Promise<NewReleasesCountResult> => {
    const result = await fetchNewReleasesCountPublic(
      createPublicClient(),
      hideAdult
    );
    if (result.unavailable) {
      throw new Error("新上市總數查詢失敗（資料補充中）");
    }
    return result;
  },
  ["new-releases-count-v2"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["new-releases-count"] }
);

/** 各類型款數（牆面「類型」chips 的數字用，2026-12-06）。
 *  失敗（unavailable，多半是 RPC genre_counts 還沒套用 v8）時拋錯、
 *  不快取空結果，頁面端接住後不顯示「類型」篩選列（跟新上市總數
 *  同一套做法）。key 單獨開，不跟牆面列表共用；visibleCountries
 *  是參數的一部分，不同可見國家不會共用同一份快取。 */
export const getCachedGenreCounts = unstable_cache(
  async (
    hideAdult = true,
    visibleCountries?: string[] | "ALL"
  ): Promise<GenreCountsResult> => {
    const result = await fetchGenreCountsPublic(
      createPublicClient(),
      hideAdult,
      visibleCountries
    );
    if (result.unavailable) {
      throw new Error("類型款數查詢失敗（RPC genre_counts 尚未套用）");
    }
    return result;
  },
  ["genre-counts-v1"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["genre-counts"] }
);

/** 新上市列表頁（/new-releases，單一索引查詢，快取整頁結果）。
 *  2026-12-06：牆頂快捷卡改連專屬頁面（之前連 /switch-price?new=1
 *  牆面篩選；牆面篩選本身留著不動）。查詢條件跟總數 getter 一致
 *  （未具名排除、30 天視窗），總數才對得上卡片。
 *  失敗（unavailable）時拋錯、不快取空結果，頁面端 try/catch 接住後
 *  照樣顯示「資料補充中」（跟準備上市同一套做法）。key 另外開
 *  new-releases-page-v2，不跟總數共用。2026-12-06 12:24：成人過濾
 *  migration 跑完（Dark Fantasy Girls is_porn=true），舊快取 1 小時內
 *  頁面還會顯示它，key 換 v2 強制重算（重算後它消失、總數 315）。 */
export const getCachedNewReleasesPage = unstable_cache(
  async (page: number, hideAdult = true): Promise<NewReleasesPageResult> => {
    const result = await fetchNewReleasesPagePublic(
      createPublicClient(),
      page,
      hideAdult
    );
    if (result.unavailable) {
      throw new Error("新上市查詢失敗（資料補充中）");
    }
    return result;
  },
  ["new-releases-page-v2"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["new-releases"] }
);

/** 熱門遊戲（/bestsellers，2026-12-06）：美國 Nintendo eShop 暢銷榜
 *  前 48 名＋DB 比對結果，整包快取（榜單每天變、1 小時重抓一次；
 *  抓榜單是外部 fetch，fetch 端已下 cache: "no-store"，重抓才新鮮）。
 *  失敗（unavailable）或比對到 0 款時拋錯、不快取空結果，頁面端
 *  try/catch 接住後顯示「目前抓不到榜單」（跟準備上市／新上市同一套
 *  做法）；比對到部分款是正常結果（誠實顯示比對到的款數），直接快取。
 *  key 單獨開 bestsellers-v2（2026-12-06 12:20 由 30 名改 48 名，舊
 *  快取只有 30 款，key 換 v2 強制重算）；fetchedAt 一起快取，頁面顯示
 *  榜單更新時間。 */
export const getCachedBestsellers = unstable_cache(
  async (hideAdult = true): Promise<BestsellersResult> => {
    // CI build 沒帶 Supabase env 時不要打 placeholder 連線慢慢逾時
    // （2026-12-14 DLC 目錄 workflow build 因此 /bestsellers 靜態生成
    // 逾時 60 秒×3 重試整包失敗）；直接拋錯，頁面顯示「目前抓不到」，
    // build 快速通過。正式站 Vercel 有 env，不受影響。
    if (!isSupabaseConfigured()) {
      throw new Error("熱門遊戲查詢失敗（Supabase 未設定）");
    }
    const result = await fetchBestsellersPublic(
      createPublicClient(),
      hideAdult
    );
    if (result.unavailable || result.matchedTotal === 0) {
      throw new Error("熱門遊戲查詢失敗（暢銷榜抓不到或比對到 0 款）");
    }
    return result;
  },
  ["bestsellers-v2"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["bestsellers"] }
);

/** 歷史低價列表頁（/historical-low）：目前最低價 = 歷史低價的遊戲，
 *  100 款一頁、折扣大優先。主路徑是 view 欄位 is_at_historical_low
 *  的單一查詢（migration 20261123_add_is_at_historical_low.sql）；
 *  欄位未建時自動改走 prices 旗標備援（見 lib/data.ts）。
 *  2026-11-23：失敗時拋錯，不快取 error 形狀的結果（跟 /near-low
 *  同一個教訓）；頁面端 try/catch 接住後照樣顯示「資料準備中」，
 *  畫面不變。key 換 v2。
 *  快取 key 另外開 historical-low-page-v2，不跟 near-low 共用。
 *  2026-12-01：跟 /near-low 同一套結構（416 越界回空頁＋
 *  fetchGamesByIdsPublic 吃掉逾時回 []），總數 > 0、範圍內頁碼卻
 *  0 款的殘缺結果一樣要拋錯、不快取，否則同樣會卡住 1 小時。
 *  key 換 v3，防禦性跟 near-low 同步。
 *  2026-12-04：成人 regex 大幅擴充（系列名＋16+ 通用詞＋掃描合併）
 *  且歷史低價排除 demo／一直免費遊戲，舊快取頁（舊 regex、含色情
 *  與 demo）會在同一 key 下繼續被 serve 直到過期——key 換 v4，
 *  讓過濾改動立即生效。之後 regex 再改也要同步 bump key。 */
export const getCachedHistoricalLowPage = unstable_cache(
  async (
    page: number,
    country?: string,
    hideAdult = true
  ): Promise<HistoricalLowPageResult> => {
    const result = await fetchHistoricalLowPagePublic(
      createPublicClient(),
      page,
      country,
      hideAdult
    );
    if (result.error) throw new Error(result.error);
    // 範圍內頁碼總數 > 0 卻 0 款是殘缺結果（見 near-low 的說明），
    // 不快取；越界頁碼本來就是空頁，頁面層會導回最後一頁。
    if (
      result.total > 0 &&
      result.page <= result.totalPages &&
      result.games.length === 0
    ) {
      throw new Error(
        `歷史低價第 ${result.page} 頁查到 0 款（總數 ${result.total}），不快取殘缺結果`
      );
    }
    return result;
  },
  ["historical-low-page-v4"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["historical-low"] }
);

/** 限時免費（/switch-price 牆頂區塊，2026-12-04 shawn 決定）。
 *  公開資料，key 含可見國家範圍＋成人設定（跟牆面同一套）。
 *  空陣列是正常結果（目前 DB 裡 0 款），直接快取；查詢失敗時
 *  fetch 端已回 []（區塊隱藏），不拋錯、不毒快取。 */
export const getCachedLimitedTimeFree = unstable_cache(
  async (
    country: string | undefined,
    visibleCountries: string[] | "ALL" | undefined,
    hideAdult = true
  ): Promise<LimitedTimeFreeGame[]> =>
    fetchLimitedTimeFreePublic(createPublicClient(), {
      country,
      visibleCountries,
      hideAdult,
    }),
  ["limited-time-free-v1"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: ["limited-time-free"] }
);

