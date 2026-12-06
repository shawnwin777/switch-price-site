import Link from "next/link";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import {
  getUserCollectionGameIds,
  getUserPurchaseGameIds,
  overlayMyGameFlags,
  PLACEHOLDER_COVER,
  type HomeSortKey,
} from "@/lib/data";
import {
  getCachedBestsellers,
  getCachedGamesPagePublic,
  getCachedGenreCounts,
  getCachedHistoricalLowPage,
  getCachedLatestFx,
  getCachedLatestPriceUpdate,
  getCachedLimitedTimeFree,
  getCachedNearLowPage,
  getCachedNewReleasesCount,
  getCachedProductTypes,
  getCachedUpcomingPage,
} from "@/lib/cached-data";
import { formatTaipei } from "@/lib/format";
import {
  COUNTRY_MAP,
  DEFAULT_VISIBLE_CODES,
  VISIBLE_COUNTRIES_COOKIE,
  parseVisibleCountriesCookie,
  visibleScopeString,
} from "@/lib/countries";
import { isAdminEmail } from "@/lib/admin";
import { GENRE_ORDER, isGenreCategory } from "@/lib/genre";
import { ADULT_COOKIE_NAME, isShowAdultCookieValue } from "@/lib/adult-filter";
import HomeClient from "@/components/HomeClient";
import LimitedTimeFreeSection, {
  type LimitedTimeFreeCardItem,
} from "@/components/LimitedTimeFreeSection";

// Switch 比價牆（2026-11-23 從 / 搬到 /switch-price；/ 導向 /home）。
// 資料頁面用 force-dynamic：建置時不呼叫 Supabase，
// Supabase 專案不存在時也能 npm run build 通過。
// 快取在資料層（lib/cached-data.ts，公開資料快取 1 小時），
// 頁面本身仍每次請求都讀登入狀態、即時補個人狀態。
export const dynamic = "force-dynamic";

const SORT_KEYS: HomeSortKey[] = [
  "deals",
  "cheap-asc",
  "cheap-desc",
  "title",
  "discount",
  "release",
];
const PRODUCT_TYPES = ["game", "dlc", "bundle", "subscription"];

type SearchParams = { [key: string]: string | string[] | undefined };

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/** 解析並驗證 URL 搜尋參數（非法值退回預設）。 */
function parseParams(searchParams: SearchParams) {
  const q = (first(searchParams.q) ?? "").trim().slice(0, 100);
  const platform = first(searchParams.platform);
  const typeParam = first(searchParams.type);
  const demo = first(searchParams.demo);
  const players = first(searchParams.players);
  const lang = first(searchParams.lang);
  const country = first(searchParams.country);
  const sort = first(searchParams.sort);
  const page = Math.max(1, parseInt(first(searchParams.page) ?? "1", 10) || 1);
  const parsedPlatform =
    platform === "Switch" || platform === "Switch 2" ? platform : undefined;
  // 商品類型：明確帶 ?type= 時照指定（all／game／dlc／bundle／subscription）；
  // 沒帶參數時預設全部（2026-11-24 改：之前只有 Switch 2 預設全部、
  // 其餘主機預設只列遊戲本體，shawn 說預設應該是全部／全部）。
  const typeExplicit =
    typeParam === "all" ||
    (typeParam != null && PRODUCT_TYPES.includes(typeParam));
  const productType =
    typeParam === "all"
      ? "all"
      : typeParam != null && PRODUCT_TYPES.includes(typeParam)
        ? typeParam
        : "all";
  return {
    q,
    platform: parsedPlatform,
    productType,
    typeExplicit,
    demo: demo === "1" || demo === "2" || demo === "3" || demo === "4" ? Number(demo) : undefined,
    // 人數篩選 ?players=（2026-12-05）：1=1人、2=1~2人、4=1~4人、5=4人以上。
    // 語義：三段人數（單機／鄰近主機／線上）的最大值 max——1 → max=1、
    // 2 → max<=2、4 → max<=4、5 → max>=4；三段全 NULL 的遊戲不出現。
    // 編碼與 lib/data.ts 的 PlayersFilter、RPC v5 的 p_players 同步。
    players:
      players === "1" || players === "2" || players === "4" || players === "5"
        ? (Number(players) as 1 | 2 | 4 | 5)
        : undefined,
    // 語言篩選 ?lang=（2026-12-06）：trad=繁體中文、simp=簡體中文。
    // 編碼與 lib/data.ts 的 LangFilter、RPC v6 的 p_lang 同步。
    lang: lang === "trad" || lang === "simp" ? (lang as "trad" | "simp") : undefined,
    // 類型篩選 ?genre=（2026-12-06）：值必須是 lib/genre.ts 的固定分類
    // 之一（GENRE_ORDER），非法值退回不過濾。編碼與 lib/data.ts 的
    // GenreFilter、RPC v8 的 p_genre 同步。
    genre: isGenreCategory(first(searchParams.genre) ?? "")
      ? (first(searchParams.genre) as (typeof GENRE_ORDER)[number])
      : undefined,
    // 新上市篩選 ?new=1（2026-12-06）：只列最近 30 天內上市的遊戲。
    // 編碼與 lib/data.ts 的 newRelease、RPC v7 的 p_new_release 同步。
    newRelease: first(searchParams.new) === "1",
    country:
      country && COUNTRY_MAP[country] ? country : undefined,
    sort: (SORT_KEYS as string[]).includes(sort ?? "")
      ? (sort as HomeSortKey)
      : "deals",
    onlySale: first(searchParams.sale) === "1",
    onlyMine: first(searchParams.mine) === "1",
    excludePurchased:
      first(searchParams.showpurchased) === "1" ? false : undefined,
    page,
  };
}

export type HomePageParams = ReturnType<typeof parseParams>;

/** 把篩選條件轉回 URL 參數（預設值不寫進 URL，保持網址乾淨）。 */
function toSearchParams(params: HomePageParams): URLSearchParams {
  const sp = new URLSearchParams();
  if (params.q) sp.set("q", params.q);
  if (params.platform) sp.set("platform", params.platform);
  // 只有明確指定的 type 才寫進 URL（隱含預設不寫，伺服器端重算時
  // 依主機給預設；寫死會蓋掉它，例如越界導回時把 Switch 2 的隱含
  // 全部寫成 ?type=game 就錯了）。
  if (params.typeExplicit && params.productType)
    sp.set("type", params.productType);
  if (params.demo != null) sp.set("demo", String(params.demo));
  if (params.players != null) sp.set("players", String(params.players));
  if (params.lang) sp.set("lang", params.lang);
  if (params.genre) sp.set("genre", params.genre);
  if (params.newRelease) sp.set("new", "1");
  if (params.country) sp.set("country", params.country);
  if (params.sort !== "deals") sp.set("sort", params.sort);
  if (params.onlySale) sp.set("sale", "1");
  if (params.onlyMine) sp.set("mine", "1");
  if (params.excludePurchased === false) sp.set("showpurchased", "1");
  if (params.page > 1) sp.set("page", String(params.page));
  return sp;
}

export default async function HomePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = parseParams(searchParams);
  // 可見國家設定：瀏覽器改設定時會同步寫進 cookie，伺服器端在查詢前讀它；
  // 沒有 cookie（或非法值）時用預設全部 35 國。?country=XX 單一國家篩選優先
  // 於 cookie（見 lib/data.ts）。serverVisibleScope 傳給 HomeClient，
  // 讓瀏覽器端比對 localStorage 的設定與伺服器端用的是否一致。
  const cookieStore = cookies();
  const cookieVisible = parseVisibleCountriesCookie(
    cookieStore.get(VISIBLE_COUNTRIES_COOKIE)?.value
  );
  // 成人 opt-in（2026-12-04，登入才能看）：必須同時已登入＋已勾選
  // 才顯示色情遊戲，預設隱藏。hideAdult 進快取 key，不同設定不會
  // 共用同一份快取。這頁已有 user，直接用 !!user，不另查
  // （見 lib/adult-auth.ts 的分層說明）。
  const db = createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  const userId = user?.id ?? null;
  const showAdult =
    !!user &&
    isShowAdultCookieValue(cookieStore.get(ADULT_COOKIE_NAME)?.value);
  const hideAdult = !showAdult;
  const serverVisibleScope = visibleScopeString(
    cookieVisible ?? DEFAULT_VISIBLE_CODES
  );

  // 個人 id 清單即時取（小查詢，不快取；同時是快取鍵的一部分，
  // 所以收藏／購買一變，下次就是新的 key，不會拿到舊的排除結果）。
  let mineIds: string[] | null = null;
  let excludePurchasedIds: string[] = [];
  if (params.onlyMine) {
    mineIds = userId
      ? await getUserCollectionGameIds(db, userId)
      : [];
  }
  // 排除已購買：登入時預設排除；showpurchased=1 時不排除。
  if (userId && !params.onlyMine && params.excludePurchased !== false) {
    excludePurchasedIds = await getUserPurchaseGameIds(db, userId);
  }

  const [
    pageRes,
    fx,
    lastUpdate,
    productTypes,
    nearLow,
    upcoming,
    historicalLow,
    newReleases,
    bestsellers,
    limitedTimeFree,
    genreCounts,
  ] = await Promise.all([
    getCachedGamesPagePublic({
      ...params,
      visibleCountries: cookieVisible ?? undefined,
      hideAdult,
      mineIds,
      excludePurchasedIds,
    }),
    getCachedLatestFx(),
    getCachedLatestPriceUpdate(),
    getCachedProductTypes(),
    // 五格入口卡片的數字（2026-11-24 從舊首頁 f390ff07 還原；2026-12-06
    // 加第五格「新上市遊戲」）：用各列表頁現有的快取 getter 取第 1 頁，
    // 只用 total；失敗時拋錯，接住後顯示「資料準備中」／「資料補充中」，
    // 不能拖垮整面牆。
    getCachedNearLowPage(1, undefined, hideAdult).catch(() => ({
      games: [],
      ratios: {},
      total: 0,
      page: 1,
      totalPages: 0,
      error: "查詢失敗",
    })),
    getCachedUpcomingPage(1, hideAdult).catch(() => ({
      games: [],
      total: 0,
      page: 1,
      totalPages: 0,
      hasAnyReleaseDate: false,
      unavailable: true,
    })),
    getCachedHistoricalLowPage(1, undefined, hideAdult).catch(() => ({
      games: [],
      total: 0,
      page: 1,
      totalPages: 0,
      error: "查詢失敗",
    })),
    // 新上市快捷卡數字（2026-12-06）：最近 30 天內上市的總數；失敗時
    // 顯示「資料準備中」，不能拖垮整面牆。
    getCachedNewReleasesCount(hideAdult).catch(() => ({
      total: 0,
      unavailable: true,
    })),
    // 熱門遊戲快捷卡數字（2026-12-06）：美國暢銷榜前 48 名比對到的
    // 款數；失敗時顯示「資料準備中」，不能拖垮整面牆。
    getCachedBestsellers(hideAdult).catch(() => ({
      items: [],
      chartTotal: 0,
      matchedTotal: 0,
      fetchedAt: "",
      source: "",
      unavailable: true,
    })),
    // 限時免費（2026-12-04）：原價 > 0、現價 0、有未來截止日；
    // 失敗或 0 款時回 []，區塊直接不顯示，不拖垮牆面。
    getCachedLimitedTimeFree(
      params.country,
      cookieVisible ?? undefined,
      hideAdult
    ).catch(() => []),
    // 各類型款數（2026-12-06，牆面「類型」chips 的數字用）：失敗
    // （多半是 RPC genre_counts 還沒套用 v8）時回 null，牆面不顯示
    // 「類型」篩選列，不能拖垮整面牆。
    getCachedGenreCounts(hideAdult, cookieVisible ?? undefined).catch(
      () => null
    ),
  ]);
  // 個人狀態即時補上（快取裡沒有個人資料）。
  const page = {
    ...pageRes,
    games: await overlayMyGameFlags(db, pageRes.games, userId),
  };
  // 頁數超出範圍時導回最後一頁（保留其他篩選條件）。
  if (page.total > 0 && params.page > page.totalPages) {
    const sp = toSearchParams({ ...params, page: page.totalPages });
    redirect(`/switch-price?${sp.toString()}`);
  }
  const hasFilter =
    Boolean(params.q) ||
    Boolean(params.platform) ||
    Boolean(params.productType && params.productType !== "all") ||
    params.demo != null ||
    params.players != null ||
    params.lang != null ||
    params.genre != null ||
    params.newRelease ||
    Boolean(params.country) ||
    params.onlySale ||
    params.onlyMine;

  // 限時免費卡片資料（精簡欄位傳給 Client Component；0 款時元件不渲染）。
  const limitedTimeFreeItems: LimitedTimeFreeCardItem[] =
    limitedTimeFree.map(({ game, freePrice }) => ({
      slug: game.slug,
      title: game.title_zh,
      coverUrl: game.cover_url ?? PLACEHOLDER_COVER,
      regularRaw: freePrice.regular_raw ?? 0,
      currency: freePrice.currency,
      countryName: freePrice.country_name ?? freePrice.country,
      saleEnd: freePrice.sale_end as string,
    }));

  return (
    <>
      <h1 className="page-title">
        <b>Switch</b> 遊戲<span>比價</span>
      </h1>
      <p className="muted">
        跨區比價 35 國 eShop，找出最便宜的買法。點封面進詳細頁看完整價格表與玩家留言。
      </p>
      <div className="status-bar">
        💱 匯率以 <b>當天 08:00 台北時間</b> 為準
        {fx.asOf ? (
          <>
            （本次快照：{formatTaipei(fx.asOf)}
            {fx.dateKey ? `，日期 ${fx.dateKey}` : ""}）
          </>
        ) : (
          "（尚無匯率資料）"
        )}
        {" ｜ "}💰 遊戲價格最後更新：
        <b>{lastUpdate ? formatTaipei(lastUpdate) : "尚無資料"}</b>
        {pageRes.error ? (
          <>
            {" ｜ "}⚠️ 資料載入失敗，請稍後再試。
          </>
        ) : (
          page.total === 0 &&
          !hasFilter && (
            <>
              {" ｜ "}
              目前尚無遊戲資料（Supabase 尚未匯入種子資料或專案未建立）。
            </>
          )
        )}
      </div>
      <LimitedTimeFreeSection items={limitedTimeFreeItems} />
      <div className="feature-cards">
        <Link href="/new-releases" className="feature-card">
          <div className="feature-card-title">🔥 新上市遊戲</div>
          <div className="feature-card-sub">
            {newReleases.unavailable
              ? "資料準備中"
              : newReleases.total > 0
                ? `${newReleases.total} 款最近 30 天上市`
                : "目前沒有新上市的遊戲"}
          </div>
        </Link>
        <Link href="/bestsellers" className="feature-card">
          <div className="feature-card-title">🏆 熱門遊戲</div>
          <div className="feature-card-sub">
            {bestsellers.unavailable
              ? "資料準備中"
              : bestsellers.matchedTotal > 0
                ? `美國暢銷榜 · 共 ${bestsellers.matchedTotal} 款上榜`
                : "目前抓不到暢銷榜"}
          </div>
        </Link>
        <Link href="/upcoming" className="feature-card">
          <div className="feature-card-title">📅 準備上市</div>
          <div className="feature-card-sub">
            {upcoming.unavailable || !upcoming.hasAnyReleaseDate
              ? "上市日期資料補充中"
              : upcoming.total > 0
                ? `${upcoming.total} 款即將上市`
                : "目前沒有即將上市的遊戲"}
          </div>
        </Link>
        <Link href="/near-low" className="feature-card">
          <div className="feature-card-title">📉 接近歷史低價</div>
          <div className="feature-card-sub">
            {nearLow.error
              ? "資料準備中"
              : nearLow.total > 0
                ? `${nearLow.total} 款只比歷史低貴一點點`
                : "目前沒有接近歷史低價的遊戲"}
          </div>
        </Link>
        <Link href="/nso" className="feature-card">
          <div className="feature-card-title">🎮 NSO 會員跨區比價</div>
          <div className="feature-card-sub">
            一般、擴充、家庭會員與遊戲兌換券，35 國比價
          </div>
        </Link>
        <Link href="/historical-low" className="feature-card">
          <div className="feature-card-title">💰 歷史低價</div>
          <div className="feature-card-sub">
            {historicalLow.error
              ? "資料準備中"
              : historicalLow.total > 0
                ? `${historicalLow.total} 款正在歷史低價`
                : "目前沒有正在歷史低價的遊戲"}
          </div>
        </Link>
      </div>
      <div id="switch-wall">
      <HomeClient
        games={page.games}
        total={page.total}
        page={page.page}
        totalPages={page.totalPages}
        loadError={pageRes.error ?? null}
        filters={params}
        genreCounts={genreCounts?.counts ?? null}
        productTypes={productTypes}
        loggedInUserId={user?.id ?? null}
        isAdmin={isAdminEmail(user?.email)}
        serverVisibleScope={serverVisibleScope}
        showAdult={showAdult}
      />
      </div>
    </>
  );
}
