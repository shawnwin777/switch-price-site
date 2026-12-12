// 直接用 Supabase client 讀公開資料（讀取走 client，寫入走 /api/* 合約）。
// 所有函式第一個參數都是 Supabase client（server 用 createSupabaseServerClient()，
// 瀏覽器用 createSupabaseBrowserClient()），查詢失敗時回傳空值、不拋錯，
// 所以 Supabase 專案不存在時頁面仍可建置與顯示「尚無資料」。
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PostgrestFilterBuilder } from "@supabase/postgrest-js";
import { taipeiDateKey } from "./format";
import { GENRE_ORDER, isGenreCategory, type GenreCategory } from "./genre";
import { DEMO_PG_PATTERN, isDemoTitle, isPornGame, isPornTitle } from "./adult-filter";
import type {
  CollectedOnSale,
  CommentItem,
  FxRate,
  Game,
  GameWithPrices,
  Price,
  RankingEntry,
} from "./types";

export const PLACEHOLDER_COVER = "/covers/placeholder.svg";

/** 種子檔封面是 "./blobs/<base64>"，base64 解開是 "covers/xxx.jpg" → 轉成 "/covers/xxx.jpg"。 */
function decodeBase64(input: string): string {
  try {
    if (typeof Buffer !== "undefined") {
      return Buffer.from(input, "base64").toString("utf-8");
    }
    return atob(input);
  } catch {
    return "";
  }
}

export function resolveCoverUrl(coverUrl: string | null | undefined): string {
  if (!coverUrl) return PLACEHOLDER_COVER;
  if (coverUrl.startsWith("./blobs/")) {
    const decoded = decodeBase64(coverUrl.slice("./blobs/".length));
    if (decoded) return `/${decoded.replace(/^\//, "")}`;
    return PLACEHOLDER_COVER;
  }
  return coverUrl;
}

function toGameWithPrices(
  game: Game,
  prices: Price[],
  likesCount: number,
  collectionsCount: number,
  likedByMe = false,
  collectedByMe = false,
  purchasedByMe = false
): GameWithPrices {
  return {
    ...game,
    cover_url: resolveCoverUrl(game.cover_url),
    prices: prices
      .filter((p) => p.game_id === game.id)
      // 未確認價格排最後面：先分已確認／未確認，組內再依台幣價由低到高。
      // 欄位不存在時 verified 為 undefined，視為已確認（見 isVerifiedPrice）。
      .sort(
        (a, b) =>
          Number(isVerifiedPrice(b)) - Number(isVerifiedPrice(a)) ||
          (a.price_twd ?? Infinity) - (b.price_twd ?? Infinity)
      ),
    likes_count: likesCount,
    collections_count: collectionsCount,
    liked_by_me: likedByMe,
    collected_by_me: collectedByMe,
    purchased_by_me: purchasedByMe,
  };
}

/** 單一價格是否已確認（2026-11-24 新規則：未確認的先排最後、不算特價）。
 *  verified 欄位還不存在（migration 未跑）時，價格查詢用 select("*")，
 *  不會回傳該欄位，undefined 視為已確認，舊行為不變；只有明確 false
 *  才是未確認。寫入端：新匯入的外國價格帶 verified = false，探針驗證
 *  通過後才改 true（見 price-verified-migration-20261124.sql）。 */
export function isVerifiedPrice(p: Pick<Price, "verified">): boolean {
  return p.verified !== false;
}

export function cheapestPrice(
  prices: Price[],
  visibleCountries?: Set<string>
): Price | null {
  // 最低價只算已確認價格：未確認價格再便宜也不當最低價。
  const list = prices.filter(
    (p) =>
      isVerifiedPrice(p) &&
      p.price_twd != null &&
      (!visibleCountries || visibleCountries.has(p.country))
  );
  if (list.length === 0) return null;
  return list.reduce((a, b) => ((b.price_twd ?? Infinity) < (a.price_twd ?? Infinity) ? b : a));
}

/** 單一價格是否仍在特價：有折扣，且特價結束時間未過。
 *  未確認價格永遠不算特價（即使 discount_pct > 0）。
 *  sale_end 為 NULL＝長期特價（無結束時間），維持特價中；
 *  sale_end 無效字串時也維持現況，不誤判為已結束。
 *  時間比較用同一瞬間（Date.now()），台北時間與 UTC 只是顯示時區，
 *  過期判斷不受時區影響。 */
export function isPriceOnSale(p: Price): boolean {
  if (!isVerifiedPrice(p)) return false;
  if ((p.discount_pct ?? 0) <= 0) return false;
  if (!p.sale_end) return true;
  const end = new Date(p.sale_end).getTime();
  if (Number.isNaN(end)) return true;
  return end > Date.now();
}

export function isOnSale(prices: Price[]): boolean {
  return prices.some(isPriceOnSale);
}

/** 遊戲卡片／詳情頁顯示的特價結束時間。
 *  優先取「仍在特價」的結束時間（最早的）；若全部特價都已過期，
 *  取最早的那個已過期時間，讓卡片仍能顯示「特價至：已結束」，
 *  而不是整個特價至消失。混合情況（某國已結束、另一國還在特價）
 *  顯示還在特價那國的結束時間，不再誤寫已結束。 */
export function saleEndOf(prices: Price[]): string | null {
  // 特價結束時間只取已確認價格：未確認價格的 sale_end 不顯示。
  const ends = prices
    .filter((p) => isVerifiedPrice(p) && (p.discount_pct ?? 0) > 0 && p.sale_end)
    .map((p) => p.sale_end as string)
    .sort();
  if (ends.length === 0) return null;
  const activeEnd = ends.find((e) => {
    const t = new Date(e).getTime();
    return !Number.isNaN(t) && t > Date.now();
  });
  return activeEnd ?? ends[0];
}

// ============================================================================
// 首頁伺服器端分頁（2026-11-16 修復：PostgREST 預設只回 1,000 筆，
// 舊版一次 select("*") 只能拿到前 1,000 款遊戲與 1,000 筆價格，
// 中文標題的遊戲排在 1,000 名外就搜不到也看不到）。
// 新版：搜尋／篩選／排序／總數都在資料庫做，每頁只抓 12 款，
// 價格、讚數、收藏數也只抓當頁 12 款的。
// 最低價／折扣／特價優先排序與「只看特價」需要 games_with_price_stats 檢視
// （supabase/migrations/20261117_homepage_price_stats.sql）；
// 特價優先另外需要 min_sale_end 欄位
// （supabase/migrations/20261118_add_min_sale_end.sql，未套用時退回折扣排序）；
// 檢視尚未建立時自動退回 games 表（排序改為名稱排序），首頁不會壞掉。
// ============================================================================

/** 首頁每頁筆數。 */
export const PAGE_SIZE = 12;

/** 首頁遊戲牆每頁筆數（六欄 × 三排＝18 款）。 */
export const HOME_PAGE_SIZE = 18;

/** 接近歷史低價每頁筆數（四欄 × 25 排＝100 款）。 */
export const NEAR_LOW_PAGE_SIZE = 100;
export const UPCOMING_PAGE_SIZE = 100;

/** 新上市列表頁（/new-releases）每頁筆數（跟準備上市一樣，100 款）。 */
export const NEW_RELEASES_PAGE_SIZE = 100;

/** games / games_with_price_stats 查詢時明確選取的遊戲欄位（不含統計欄位）。
 *  人數／語言欄位（2026-12-06）：牆面卡片要顯示人數小標籤、詳情頁語言行
 *  也要，連同 genre 一起選；games 表 2026-12-04 已有這些欄位，view 是
 *  20261205 重建時由 g.* 展開帶入，兩邊都有（2026-12-06 線上驗過）。 */
const GAME_COLUMNS =
  "id,slug,title_zh,title_en,title_ja,genre,publisher,platform,product_type,has_demo,cover_url,youtube_id,title_id,historical_low_twd,is_manual,name_source,created_by,created_at,players_local_min,players_local_max,players_system_min,players_system_max,players_online_min,players_online_max,has_chinese_trad,has_chinese_simp,languages";

export type HomeSortKey =
  | "deals"
  | "cheap-asc"
  | "cheap-desc"
  | "title"
  | "discount"
  | "release";

/** 牆面人數篩選編碼（?players=）：1=1人、2=1~2人、4=1~4人、5=4人以上。
 *  數字本身就是邊界：1／2／4 是「最多幾人」，5 是「4人以上」的哨兵值
 *  （4 已被 1~4 人佔用）。語義見 GamesPageFilters.players。 */
export type PlayersFilter = 1 | 2 | 4 | 5;

/** 牆面語言篩選編碼（?lang=，2026-12-06）：trad=繁體中文、simp=簡體中文。
 *  繁／簡分開選，不再只有一個「有中文」（見 GamesPageFilters.lang）。
 *  編碼與 app/switch-price/page.tsx 的 parseParams、RPC
 *  games_page_deals_order v6 的 p_lang 同步。 */
export type LangFilter = "trad" | "simp";

/** 牆面類型篩選（?genre=，2026-12-06）：值是 lib/genre.ts 的固定分類
 *  之一（例：動作、角色扮演），可分享、分頁保留。編碼與
 *  app/switch-price/page.tsx 的 parseParams、RPC
 *  games_page_deals_order v8 的 p_genre 同步。 */
export type GenreFilter = GenreCategory;

export interface GamesPageFilters {
  q?: string;
  platform?: string;
  productType?: string;
  /** ?type= 是否由使用者明確指定（見 app/switch-price/page.tsx 的 parseParams）。
   *  未指定時商品類型預設依主機而定（Switch 2 預設全部、其餘預設遊戲本體）；
   *  前端寫回 URL 時只有明確指定才帶 type，避免隱含預設被寫成明確參數
   *  （例如點主機 Switch 2 時把隱含的 game 寫成 ?type=game 蓋掉新預設）。 */
  typeExplicit?: boolean;
  demo?: number;
  /** 人數篩選 ?players=（2026-12-05，牆面「人數」chips）：
   *  1=1人、2=1~2人、4=1~4人、5=4人以上。語義：三段人數
   *  （單機／鄰近主機／線上）的最大值 max：
   *  1 → max=1；2 → max<=2；4 → max<=4；5 → max>=4；
   *  三段全 NULL（沒有人數資料）的遊戲篩選時不出現。
   *  編碼與 app/switch-price/page.tsx 的 parseParams、
   *  RPC games_page_deals_order v5 的 p_players 同步。 */
  players?: PlayersFilter;
  /** 語言篩選 ?lang=（2026-12-06，牆面「語言」chips）：
   *  trad=只列支援繁體中文（has_chinese_trad=true）、simp=只列支援
   *  簡體中文（has_chinese_simp=true）。兩個是分開的選項，不再只有
   *  一個「有中文」；沒資料（兩欄都是 NULL／false）的遊戲不出現。
   *  編碼與 app/switch-price/page.tsx 的 parseParams、RPC
   *  games_page_deals_order v6 的 p_lang 同步。 */
  lang?: LangFilter;
  /** 類型篩選 ?genre=（2026-12-06，牆面「類型」chips）：
   *  只列 genre 含該分類的遊戲（genre 是歸一化後的繁中逗號串，
   *  見 lib/genre.ts；例：?genre=動作）。沒類型資料的遊戲不出現。
   *  編碼與 app/switch-price/page.tsx 的 parseParams、RPC
   *  games_page_deals_order v8 的 p_genre 同步。 */
  genre?: GenreFilter;
  /** 新上市篩選 ?new=1（2026-12-06，牆面「新上市」chips＋首頁快捷卡）：
   *  只列 release_date 在最近 30 天內（含今天，台北日期）的遊戲；
   *  未來上市不算。語意與 lib/deals-carousel.ts 的 isNewRelease 完全
   *  一致（diffDays 0..30）；跟 /deals、/console 的「新上市」篩選同
   *  一個定義——牆面是 DB 遊戲，不管有沒有特價都算（shawn 原則：
   *  新上市跟特價沒關係）。編碼與 app/switch-price/page.tsx 的
   *  parseParams、RPC games_page_deals_order v7 的 p_new_release 同步。 */
  newRelease?: boolean;
  /** 國家篩選：只顯示在該國有價格的遊戲（國家代碼，如 JP）。 */
  country?: string;
  /** 伺服器端可見國家（從 cookie 讀到）："ALL" = 全部國家，不做國家過濾；
   *  代碼清單 = 只撈那些國家有價的遊戲；undefined = 預設全部 35 國（不做國家過濾）。
   *  ?country=XX 單一國家篩選優先於此欄位。 */
  visibleCountries?: string[] | "ALL";
  sort?: HomeSortKey;
  onlySale?: boolean;
  onlyMine?: boolean;
  /** 排除已購買：登入時預設排除（undefined = 預設排除）；false = 顯示已購買。 */
  excludePurchased?: boolean;
  /** 隱藏色情遊戲（預設 true＝隱藏；使用者勾選「顯示成人內容（需登入）」
   *  時為 false）。標題關鍵字比對，見 lib/adult-filter.ts。 */
  hideAdult?: boolean;
  page?: number;
  userId?: string | null;
}

export interface GamesPageResult {
  games: GameWithPrices[];
  total: number;
  page: number;
  totalPages: number;
  /** 查詢失敗時帶錯誤訊息（此時 games 為空、total 為 0）；
   *  呼叫端據此區分「查詢失敗」與「資料庫真的沒遊戲」。
   *  2026-11-23：migration 空窗（DROP VIEW＋CREATE VIEW）寫進
   *  快取的空結果讓首頁誤顯示「尚未匯入種子資料」，自此失敗
   *  與空結果分開處理（見 lib/cached-data.ts）。 */
  error?: string | null;
}

/** 搜尋字串清理：PostgREST or() 用逗號與括號分隔條件，ilike 的 % _ \ 是萬用字元。
 *  逗號／括號改為空白，\ % _ 加上跳脫，長度上限 100 字。 */
function sanitizeSearchTerm(raw: string): string {
  return raw
    .replace(/[,()]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/%/g, "\\%")
    .replace(/_/g, "\\_")
    .trim()
    .slice(0, 100);
}

interface RawGamesPage {
  data: Game[] | null;
  count: number | null;
  error: { message: string; code?: string } | null;
}

/** games / games_with_price_stats 查詢的 builder 型別（未產生 Database 型別，泛型為 any）。 */
type GamesQueryBuilder = PostgrestFilterBuilder<any, any, any, any>;

/** 常見縮寫對照（2026-12-04）：查 "GTA" 也要找到 Grand Theft Auto
 *  三部曲（標題是 "Grand Theft Auto：三部曲 – 最終版"，不含 GTA）。
 *  只加展開詞、不改標題資料；RPC（games_page_deals_order v4）也要
 *  同步加同一組對照，否則預設「特價優先」排序那條路搜不到。 */
const SEARCH_ALIASES: { match: (term: string) => boolean; expansion: string }[] = [
  { match: (t) => t.toLowerCase().includes("gta"), expansion: "grand theft auto" },
];

/** 搜尋比對詞：原本的詞＋縮寫展開。每個詞都先過 sanitizeSearchTerm，
 *  所以 or() 的逗號／括號不會被拆開；展開詞是寫死的安全字串。 */
function expandSearchTerms(term: string): string[] {
  const terms = [term];
  for (const { match, expansion } of SEARCH_ALIASES) {
    if (match(term)) terms.push(expansion);
  }
  return terms;
}

/**
 * 依搜尋／篩選條件建立遊戲查詢（不含排序與分頁範圍）。
 * headCount=true 時只取 count（不回資料列），給「總數」查詢用。
 * 注意：這個函式必須是同步的——PostgrestFilterBuilder 本身是 thenable，
 * 從 async 函式回傳它會被 await 再解一層，型別會變成 response。
 * onlyMine 的 id 清單由呼叫端先取好傳進來；
 * 清單為空陣列時回傳 null（結果為空），null 則不套用該篩選。
 */
function buildFilteredGamesQuery(
  db: SupabaseClient,
  opts: GamesPageFilters,
  source: "games_with_price_stats" | "games",
  useStats: boolean,
  headCount: boolean,
  mineIds: string[] | null,
  // 未具名遊戲（games.is_unnamed，見 migration 20261118_unnamed_games.sql）
  // 不出現在首頁遊戲牆／搜尋結果。filterUnnamed=false 只用在 migration
  // 尚未套用的短暫退回期間（此時根本還沒有未具名遊戲，因為匯入腳本也
  // 需要此欄位才能寫入），見 fetchGamesPagePublicCore 的退回邏輯。
  filterUnnamed = true,
  // 國家篩選（view 的 price_country_list，見 migration
  // 20261119_add_price_country_list.sql）。filterCountry=false 只用在
  // migration 尚未套用的短暫退回期間（此時篩選不生效、顯示全部遊戲），
  // 見 fetchGamesPagePublicCore 的退回邏輯。
  filterCountry = true,
  // 人數篩選（view 的 players_*_max，games 表 2026-12-04 已有欄位，
  // view 是 20261205 重建時由 g.* 展開帶入）。filterPlayers=false 只用
  // 在 view 尚未重建的短暫退回期間（此時篩選不生效、顯示全部遊戲），
  // 見 fetchGamesPagePublicCore 的退回邏輯。
  filterPlayers = true
): GamesQueryBuilder | null {
  const query: GamesQueryBuilder = headCount
    ? db.from(source).select("id", { count: "exact", head: true })
    : db.from(source).select(GAME_COLUMNS, { count: "exact" });

  // 未具名遊戲不上首頁／搜尋（單一過濾點：快取版與即時版都走這裡）。
  if (filterUnnamed) query.eq("is_unnamed", false);
  // 預設隱藏色情遊戲（2026-12-04 shawn 的決定；勾選「顯示成人內容
  // （需登入）」才顯示）。用 games.is_porn 生成欄位過濾（見
  // lib/adult-filter.ts 與 migration
  // 20261204_add_is_porn_generated_column.sql）：pattern 本身太長
  // 不能塞進 PostgREST URL（2517 字元 → ~18.5KB URL，超過上限、
  // 查詢直接失敗），放進資料庫後只下一個 eq。總數查詢也走這裡，
  // 所以總數不計被隱藏的色情遊戲。
  // hideAdult 沒傳（undefined）也視為隱藏——安全預設，呼叫端要
  // 顯示必須明確傳 false。
  if (opts.hideAdult !== false) {
    query.eq("is_porn", false);
  }
  // 國家篩選：只顯示在該國家有價格的遊戲。注意：特價統計（has_sale、
  // min_sale_end）仍是全部國家的，不隨國家篩選改變。
  // 沒選國家時：依 cookie 的可見國家設定撈遊戲——"ALL" 不做國家過濾、
  // 代碼清單只撈那些國家有價的遊戲、沒有 cookie（或非法值）時用預設
  // 全部 35 國（2026-11-26 改：之前預設只留台港，shawn 說預設全部
  // 國家可見比較舒服）。?country=XX 單一國家篩選優先於 cookie 設定。
  // 只看我的收藏（onlyMine）不套用預設篩選：那是使用者自己的清單，
  // 不該因為沒台港價就整款消失。
  if (filterCountry) {
    if (opts.country) {
      query.contains("price_country_list", [opts.country]);
    } else if (!opts.onlyMine) {
      const vis = opts.visibleCountries;
      if (vis === "ALL") {
        // 全部國家可見：不做國家過濾。
      } else if (vis && vis.length > 0) {
        // 代碼皆由伺服器端 parseVisibleCountriesCookie 驗證過（只含
        // 35 國清單內的代碼），可直接拼進 or() 條件。
        query.or(vis.map((c) => `price_country_list.cs.{${c}}`).join(","));
      } else {
        // 沒有 cookie（或非法值）：預設全部國家可見，不做國家過濾。
      }
    }
  }
  const term = sanitizeSearchTerm(opts.q ?? "");
  if (term) {
    // title_ja 也比對（2026-12-04 title_ja 進搜尋；/api/search 那條路
    // 已加，牆面這條路補上，兩邊一致），再加縮寫展開（見 SEARCH_ALIASES）。
    const ors = expandSearchTerms(term)
      .flatMap((t) => [
        `title_zh.ilike.%${t}%`,
        `title_en.ilike.%${t}%`,
        `title_ja.ilike.%${t}%`,
      ])
      .join(",");
    query.or(ors);
  }
  if (opts.platform) query.eq("platform", opts.platform);
  if (opts.productType && opts.productType !== "all") {
    // 舊資料 product_type 為 NULL 時視為 "game"（與舊版前端行為一致）。
    if (opts.productType === "game") {
      query.or("product_type.eq.game,product_type.is.null");
    } else {
      query.eq("product_type", opts.productType);
    }
  }
  if (opts.demo != null) query.eq("has_demo", opts.demo);
  // 人數篩選（2026-12-05）：三段人數的最大值 max。
  // PostgREST 沒有 GREATEST 寫法，用「每段 NULL 或 <= 上限」＋
  // 「至少一段非 NULL」等價表達（1人：上限 1；1~2人：上限 2；
  // 1~4人：上限 4；4人以上：任一段 >= 4）。三段全 NULL = 沒有
  // 人數資料，不出現。多個 .or() 在 PostgREST 是 AND 關係，
  // 與既有的國家／搜尋 or() 用法一致。
  if (filterPlayers && opts.players != null) {
    if (opts.players === 5) {
      query.or(
        "players_local_max.gte.4,players_system_max.gte.4,players_online_max.gte.4"
      );
    } else {
      const limit = opts.players;
      query.or(`players_local_max.is.null,players_local_max.lte.${limit}`);
      query.or(`players_system_max.is.null,players_system_max.lte.${limit}`);
      query.or(
        `players_online_max.is.null,players_online_max.lte.${limit}`
      );
      query.or(
        "players_local_max.not.is.null,players_system_max.not.is.null,players_online_max.not.is.null"
      );
    }
  }
  if (opts.onlySale && useStats) query.eq("has_sale", true);
  // 語言篩選（2026-12-06）：繁體中文／簡體中文分開選（?lang=trad|simp）。
  // has_chinese_* 是 games 表 2026-12-04 的欄位，view 是 20261205
  // 重建時由 g.* 展開帶入，兩邊都有（2026-12-06 線上驗過），不用退回邏輯。
  if (opts.lang === "trad") query.eq("has_chinese_trad", true);
  else if (opts.lang === "simp") query.eq("has_chinese_simp", true);
  if (opts.genre) {
    // 類型篩選（2026-12-06，見 GamesPageFilters.genre）：genre 是
    // 歸一化後的繁中逗號串（見 lib/genre.ts，照 GENRE_ORDER 排序），
    // 沒有任何一個分類是另一個分類的子字串，所以 ilike 以逗號串比對
    // 就等於「含該分類」；分類名由伺服器端對照 GENRE_ORDER 驗證過，
    // 不能含 % 或 _。沒類型資料的遊戲不出現。
    query.ilike("genre", `%${opts.genre}%`);
  }
  // 新上市篩選（2026-12-06 ?new=1）：release_date 在最近 30 天內
  // （含今天，台北日期）；未來上市不算。視窗與 lib/deals-carousel.ts
  // 的 isNewRelease 完全一致（見檔尾 newReleaseWindow）；view 是
  // g.* 展開，release_date 兩邊都有，不用退回邏輯。
  if (opts.newRelease) {
    const win = newReleaseWindow();
    query.gte("release_date", win.from).lte("release_date", win.to);
  }
  if (opts.onlyMine) {
    if (!mineIds || mineIds.length === 0) return null;
    query.in("id", mineIds);
  }
  return query;
}

async function fetchGamesPageRows(
  db: SupabaseClient,
  opts: GamesPageFilters,
  source: "games_with_price_stats" | "games",
  useStats: boolean,
  lists: GamesPageListIds,
  filterUnnamed = true,
  filterCountry = true,
  filterPlayers = true
): Promise<RawGamesPage> {
  const page = Math.max(1, opts.page ?? 1);
  const from = (page - 1) * HOME_PAGE_SIZE;
  const to = from + HOME_PAGE_SIZE - 1;

  const base = buildFilteredGamesQuery(
    db,
    opts,
    source,
    useStats,
    false,
    lists.mineIds,
    filterUnnamed,
    filterCountry,
    filterPlayers
  );
  if (!base) return { data: [], count: 0, error: null };

  // 已購買排除：只在一般遊戲牆／搜尋時套用（只看我的收藏／只看已購買
  // 是使用者自己的清單，不排除）。
  const exclusionActive = lists.excludePurchasedIds.length > 0;
  if (exclusionActive) {
    base.not("id", "in", `(${lists.excludePurchasedIds.join(",")})`);
  }

  const sort = opts.sort ?? "deals";
  if (sort === "title") {
    base.order("title_zh", { ascending: true });
  } else if (sort === "release") {
    // 上市日期：新 → 舊；沒有上市日期的排在最後面（nullsFirst: false）。
    // release_date 欄位還沒建（migration 未跑）時這裡會報錯，
    // 由 fetchGamesPagePublicCore 捕捉後自動退回名稱排序。
    base
      .order("release_date", { ascending: false, nullsFirst: false })
      .order("title_zh", { ascending: true });
  } else if (!useStats) {
    base.order("title_zh", { ascending: true });
  } else if (sort === "cheap-asc") {
    base
      .order("cheapest_twd", { ascending: true, nullsFirst: false })
      .order("title_zh", { ascending: true });
  } else if (sort === "cheap-desc") {
    base
      .order("cheapest_twd", { ascending: false, nullsFirst: false })
      .order("title_zh", { ascending: true });
  } else if (sort === "deals") {
    // 特價優先：特價中的排前面，依特價結束時間近 → 遠；
    // 長期特價（無結束日）接在有結束日的特價後面；
    // 沒特價的排最後面，裡面再依最低價。
    // min_sale_end 欄位還沒建（migration 未跑）時這裡會報錯，
    // 由 fetchGamesPagePublicCore 捕捉後自動退回折扣排序。
    base
      .order("has_sale", { ascending: false, nullsFirst: false })
      .order("min_sale_end", { ascending: true, nullsFirst: false })
      .order("cheapest_twd", { ascending: true, nullsFirst: false })
      .order("title_zh", { ascending: true });
  } else {
    // discount：折扣大 → 小。
    base
      .order("max_discount_pct", { ascending: false, nullsFirst: false })
      .order("title_zh", { ascending: true });
  }
  // 決定性排序：前面的鍵相同時用 id 收尾，避免分頁邊界跳動。
  base.order("id", { ascending: true });

  const { data, count, error } = await base.range(from, to);
  if (error || !data) {
    // 越界頁碼（PostgREST 416）：先跑一次 head count 取正確總數，
    // 回空頁＋正確 totalPages，不要把錯誤當成 error 回傳，
    // 頁面層的「越界導回最後一頁」才能生效。head count 不帶已購買
    // 排除——跟下面排除時的總數重算一致（總數顯示維持全站總數）。
    if (error && isRangeNotSatisfiableError(error)) {
      const totalQuery = buildFilteredGamesQuery(
        db,
        opts,
        source,
        useStats,
        true,
        lists.mineIds,
        filterUnnamed,
        filterCountry,
        filterPlayers
      );
      if (totalQuery) {
        const { count: totalCount, error: totalError } = await totalQuery;
        if (!totalError && totalCount != null) {
          return { data: [], count: totalCount, error: null };
        }
      }
    }
    return {
      data: (data as Game[] | null) ?? null,
      count: count ?? null,
      error: error as RawGamesPage["error"],
    };
  }
  // 排除已購買時，上面回來的 count 是排除後的數字；總數顯示要維持全站
  // 總數（不過濾已購買），所以另外跑一次不帶排除的 head count。
  let total = count ?? null;
  if (exclusionActive) {
    const totalQuery = buildFilteredGamesQuery(
      db,
      opts,
      source,
      useStats,
      true,
      lists.mineIds,
      filterUnnamed,
      filterCountry,
      filterPlayers
    );
    if (totalQuery) {
      const { count: totalCount, error: totalError } = await totalQuery;
      if (!totalError && totalCount != null) total = totalCount;
    }
  }
  return {
    data: (data as Game[] | null) ?? null,
    count: total,
    error: null,
  };
}

/** 首頁分頁查詢用、事先取好的個人 id 清單（由呼叫端即時取，絕不快取；
 *  同時是快取鍵的一部分，所以收藏／購買一變，下次就是新的 key，
 *  不會拿到舊的排除結果）。 */
export interface GamesPageListIds {
  mineIds: string[] | null;
  excludePurchasedIds: string[];
}

/** 首頁公開查詢的參數（可序列化，可進 unstable_cache 的 key；不含 userId，
 *  userId 只用在呼叫端的即時覆蓋，不進快取）。 */
export interface GamesPagePublicArgs {
  q?: string;
  platform?: string;
  productType?: string;
  demo?: number;
  /** 人數篩選 ?players=（2026-12-05）：1=1人、2=1~2人、4=1~4人、
   *  5=4人以上。語義見 GamesPageFilters.players；可序列化、是
   *  unstable_cache key 的一部分，不同篩選不會共用同一份快取。 */
  players?: PlayersFilter;
  /** 語言篩選 ?lang=（2026-12-06）：trad=繁體中文、simp=簡體中文。
   *  語義見 GamesPageFilters.lang；可序列化、是 unstable_cache key
   *  的一部分，不同篩選不會共用同一份快取。 */
  lang?: LangFilter;
  /** 類型篩選 ?genre=（2026-12-06）：值是 lib/genre.ts 的固定分類。
   *  語義見 GamesPageFilters.genre；可序列化、是 unstable_cache key
   *  的一部分，不同篩選不會共用同一份快取。 */
  genre?: GenreFilter;
  /** 新上市篩選 ?new=1（2026-12-06）：只列最近 30 天內上市的遊戲。
   *  語義見 GamesPageFilters.newRelease；可序列化、是 unstable_cache
   *  key 的一部分，不同篩選不會共用同一份快取。 */
  newRelease?: boolean;
  /** 國家篩選：只顯示在該國有價格的遊戲（國家代碼，如 JP）。 */
  country?: string;
  /** 伺服器端可見國家（從 cookie 讀到，見 GamesPageFilters）；
   *  可序列化、是 unstable_cache key 的一部分，不同設定不會共用同一份快取。 */
  visibleCountries?: string[] | "ALL";
  sort?: HomeSortKey;
  onlySale?: boolean;
  onlyMine?: boolean;
  /** 排除已購買：undefined = 預設排除（登入時）；false = 顯示已購買。 */
  excludePurchased?: boolean;
  /** 隱藏色情遊戲（預設 true＝隱藏）。可序列化、是 unstable_cache key
   *  的一部分，不同設定不會共用同一份快取。 */
  hideAdult?: boolean;
  page?: number;
  mineIds: string[] | null;
  excludePurchasedIds: string[];
}

/** 檢視本身不存在的錯誤（PGRST205 或 relation does not exist）。
 *  注意：欄位不存在時 Postgres 也會報 "... does not exist"（如
 *  column ... min_sale_end does not exist），那是欄位缺失，各有專屬
 *  的退回邏輯（isSaleEndColumnError／isReleaseColumnError／
 *  isUnnamedColumnError），絕對不能在這裡被誤判成檢視不存在——
 *  否則會錯誤退回 games 表、排序變成名稱排序（2026-11-17 實測教訓：
 *  migration 未跑時「特價優先」應退回折扣排序，卻變成名稱排序）。 */
function isViewMissingError(error: RawGamesPage["error"]): boolean {
  if (!error) return false;
  const msg = error.message ?? "";
  const code = error.code ?? "";
  if (code === "PGRST205") return true;
  return /relation .*games_with_price_stats.* does not exist/i.test(msg);
}

/** min_sale_end 欄位還不存在的錯誤（migration 未跑）。 */
function isSaleEndColumnError(error: RawGamesPage["error"]): boolean {
  if (!error) return false;
  return /min_sale_end/i.test(error.message ?? "");
}

/** release_date 欄位還不存在的錯誤（migration 未跑）。 */
function isReleaseColumnError(error: RawGamesPage["error"]): boolean {
  if (!error) return false;
  return /release_date/i.test(error.message ?? "");
}

/** price_country_list 欄位還不存在的錯誤（migration 未跑）。 */
function isPriceCountryListColumnError(
  error: RawGamesPage["error"]
): boolean {
  if (!error) return false;
  return /price_country_list/i.test(error.message ?? "");
}

/** is_unnamed 欄位還不存在的錯誤（migration 20261118_unnamed_games.sql 未跑）。
 *  檢視／games 表任一缺此欄位時，查詢會報 "column ... is_unnamed does not exist"
 * （PostgREST 42703／PGRST204）。此時根本還沒有未具名遊戲（匯入腳本也需要
 *  此欄位才能寫入），所以退回「不過濾」是安全的，見 fetchGamesPagePublicCore。 */
function isUnnamedColumnError(error: RawGamesPage["error"]): boolean {
  if (!error) return false;
  return /is_unnamed/i.test(error.message ?? "");
}

/** players_*_max 欄位還不存在的錯誤（view 尚未重建：games 表的欄位是
 *  2026-12-04 加的，view 的 g.* 是 20261205 重建時才展開帶入，
 *  舊 view 沒有這三欄）。PostgREST 42703／PGRST204。
 *  退回「不過濾」是安全的——只是人數篩選暫時失效、顯示全部遊戲，
 *  見 fetchGamesPagePublicCore；修法是重跑一次
 *  supabase/migrations/20261205_recreate_price_stats_view_add_is_porn.sql。 */
function isPlayersColumnError(error: RawGamesPage["error"]): boolean {
  if (!error) return false;
  return /players_(local|system|online)_max/i.test(error.message ?? "");
}

/** PostgREST 416「Requested range not satisfiable」（PGRST103）：
 *  .range() 的頁碼超出總筆數。不是查詢失敗——呼叫端應改跑一次
 *  head count 取正確總數、回空頁＋正確 totalPages，讓頁面層的
 *  「越界導回最後一頁」生效，而不是把錯誤當成 error 回傳。 */
function isRangeNotSatisfiableError(
  error: { message?: string | null; code?: string | null } | null
): boolean {
  if (!error) return false;
  if (error.code === "PGRST103") return true;
  return /requested range not satisfiable/i.test(error.message ?? "");
}

/** 當頁 12 款的價格、讚數、收藏數（公開資料，可快取；不含個人狀態）。 */
export async function fetchExtrasForIds(
  db: SupabaseClient,
  ids: string[]
): Promise<{
  prices: Price[];
  likeCount: Map<string, number>;
  collectionCount: Map<string, number>;
  /** 價格查詢本身是否出錯（Supabase 瞬斷等）。呼叫端的「價格讀取失敗」
   *  守衛靠它區分兩種空結果：查詢出錯＝真的讀取失敗（回 error、不寫快取）；
   *  查詢成功但 0 列＝命中的遊戲本來就沒有價格列（例如搜尋 q=GTA 只命中
   *  Ragtag Adventurers，全站唯一標題含 GTA 且零價格列），那不是快取中毒，
   *  回空結果就好、不要拋錯。之前這裡只看 prices.length，兩種情況都當成
   *  讀取失敗，搜尋永遠顯示「價格讀取失敗」。 */
  pricesError: boolean;
}> {
  const [pricesRes, likesRes, collRes] = await Promise.all([
    db.from("prices").select("*").in("game_id", ids),
    db.from("game_likes").select("game_id").in("game_id", ids),
    db.from("collections").select("game_id").in("game_id", ids),
  ]);
  const prices = (pricesRes.data as Price[] | null) ?? [];
  const pricesError = Boolean(pricesRes.error);
  const likeCount = new Map<string, number>();
  ((likesRes.data as { game_id: string }[] | null) ?? []).forEach((r) =>
    likeCount.set(r.game_id, (likeCount.get(r.game_id) ?? 0) + 1)
  );
  const collectionCount = new Map<string, number>();
  ((collRes.data as { game_id: string }[] | null) ?? []).forEach((r) =>
    collectionCount.set(r.game_id, (collectionCount.get(r.game_id) ?? 0) + 1)
  );
  return { prices, likeCount, collectionCount, pricesError };
}

/** 可見國家「特價優先」排序的 RPC 回傳（有序 id＋總數）。 */
interface DealsOrderResult {
  ids: string[];
  total: number;
}

/** 呼叫 games_page_deals_order RPC 拿「特價優先」排序的有序 id＋總數。
 *  任何失敗（函式還沒建、權限、查詢錯誤、回傳形狀不對）都回 null，
 *  呼叫端退回既有的 view 全域排序，首頁絕不能因 RPC 壞掉。
 *  只有只看我的收藏且收藏為空時是「確定沒結果」，回空陣列而非 null。 */
async function fetchDealsOrderIds(
  db: SupabaseClient,
  args: GamesPagePublicArgs,
  lists: GamesPageListIds,
  page: number
): Promise<DealsOrderResult | null> {
  // 只看我的收藏且收藏為空：結果必為空，不用打 RPC（與既有邏輯一致）。
  if (args.onlyMine && (!lists.mineIds || lists.mineIds.length === 0)) {
    return { ids: [], total: 0 };
  }
  // 可見國家：?country=XX 單一國家優先；"ALL"／未設定 = 全部國家（NULL）；
  // 只看我的收藏不篩遊戲名單（p_require_visible_price=false），但排序統計
  // 仍用可見國家（跟卡片顯示一致）。
  const effectiveCountries: string[] | null = args.country
    ? [args.country]
    : args.visibleCountries === "ALL" || args.visibleCountries === undefined
      ? null
      : args.visibleCountries;
  const requireVisiblePrice = Boolean(args.country) || !args.onlyMine;
  const term = sanitizeSearchTerm(args.q ?? "");
  // 新上市篩選（2026-12-06，RPC v7 加的 p_new_release，見 migration
  // 20261206_games_page_deals_order_v7_new_release.sql）：只在篩選開啟
  // 時才傳——DB 還在 v6（或更舊）時多一個參數會讓整個 RPC 呼叫報錯；
  // 平常（沒開新上市）不傳，牆面預設查詢完全不受影響。傳了但 DB 還
  // 沒套用 v7 時此呼叫報錯→回 null→退回 view 排序，view 那條路也在
  // buildFilteredGamesQuery 過濾新上市，套用前後篩選都不會漏、首頁
  // 不會 500（跟 v5 人數／v6 語言參數同一套退回邏輯）。
  const rpcParams: Record<string, unknown> = {
    p_countries: effectiveCountries,
    p_require_visible_price: requireVisiblePrice,
    p_q: term || null,
    p_platform: args.platform ?? null,
    p_product_type: args.productType ?? null,
    p_demo: args.demo ?? null,
    // 2026-12-05：人數篩選（RPC v5 加的參數，見 migration
    // 20261205_games_page_deals_order_v5_players.sql）。DB 還在 v4 時
    // PostgREST 找不到 13 參數的函式、此呼叫報錯→回 null→退回 view
    // 排序，view 那條路也在 buildFilteredGamesQuery 過濾人數，
    // 套用前後篩選都不會漏、首頁不會 500。
    p_players: args.players ?? null,
    // 2026-12-06：語言篩選（RPC v6 加的參數，見 migration
    // 20261206_games_page_deals_order_v6_lang.sql；1=繁體中文、
    // 2=簡體中文）。DB 還在 v5 時 PostgREST 找不到 14 參數的函式、
    // 此呼叫報錯→回 null→退回 view 排序，view 那條路也在
    // buildFilteredGamesQuery 過濾語言，套用前後篩選都不會漏。
    p_lang: args.lang === "trad" ? 1 : args.lang === "simp" ? 2 : null,
    p_only_sale: args.onlySale ?? false,
    p_mine_ids: lists.mineIds,
    p_exclude_ids:
      lists.excludePurchasedIds.length > 0 ? lists.excludePurchasedIds : null,
    p_page: page,
    p_page_size: HOME_PAGE_SIZE,
    // 2026-12-04：色情遊戲預設隱藏（migration 20261204_*.sql 加的參數；
    // 還沒套用時 RPC 會報 PGRST202→回 null→退回 view 排序，view 那條
    // 路也在 buildFilteredGamesQuery 過濾，套用前後都不會漏）。
    // 沒傳（undefined）也視為隱藏——安全預設。
    p_hide_adult: args.hideAdult !== false,
  };
  // 2026-12-06：類型篩選（RPC v8 加的參數，見 migration
  // 20261206_games_page_deals_order_v8_genre.sql）。只在篩選開啟時
  // 才傳——DB 還在 v7（或更舊）時多一個參數會讓整個 RPC 呼叫報錯；
  // 平常（沒開類型）不傳，牆面預設查詢完全不受影響。傳了但 DB 還
  // 沒套用 v8 時此呼叫報錯→回 null→退回 view 排序，view 那條路也在
  // buildFilteredGamesQuery 過濾類型，套用前後篩選都不會漏、首頁
  // 不會 500（跟 v5 人數／v6 語言／v7 新上市參數同一套退回邏輯）。
  if (args.genre) rpcParams.p_genre = args.genre;
  if (args.newRelease) rpcParams.p_new_release = true;
  const { data, error } = await db.rpc("games_page_deals_order", rpcParams);
  if (error) {
    console.warn(
      "[data] 可見國家排序 RPC 失敗（退回全域 view 排序）：",
      error.message
    );
    return null;
  }
  if (!Array.isArray(data) || data.length === 0) return null;
  const row = data[0] as { ids?: unknown; total_count?: unknown } | null;
  if (!row || !Array.isArray(row.ids) || typeof row.total_count !== "number") {
    return null;
  }
  return { ids: row.ids as string[], total: row.total_count };
}

/** 可見國家「特價優先」排序的整頁流程：RPC 拿有序 id＋總數，再抓該頁
 *  遊戲列（view）與價格／讚數／收藏數，顯示邏輯與既有流程一致。
 *  回 null 時呼叫端退回既有的 view 排序。 */
async function fetchDealsPageViaRpc(
  db: SupabaseClient,
  args: GamesPagePublicArgs,
  lists: GamesPageListIds,
  page: number
): Promise<GamesPageResult | null> {
  const order = await fetchDealsOrderIds(db, args, lists, page);
  if (!order) return null;
  const total = order.total;
  const totalPages = total > 0 ? Math.ceil(total / HOME_PAGE_SIZE) : 0;
  if (order.ids.length === 0) return { games: [], total, page, totalPages };
  // 遊戲列照 RPC 的順序排（PostgREST .in() 不保證順序，程式裡重排）。
  const { data, error } = await db
    .from("games_with_price_stats")
    .select(GAME_COLUMNS)
    .in("id", order.ids);
  if (error || !data) return null;
  const byId = new Map((data as Game[]).map((g) => [g.id, g]));
  // 防漏網：RPC 正常會先擋掉色情遊戲，但萬一 RPC 的過濾有問題，
  // 這裡再擋一次（寧可該頁少一款，也絕不讓色情標題出現在牆上；
  // 沒傳 hideAdult 也視為隱藏，見 buildFilteredGamesQuery）。
  const games = order.ids
    .map((id) => byId.get(id))
    .filter((g): g is Game => Boolean(g))
    .filter((g) => args.hideAdult === false || !isPornGame(g));
  if (games.length === 0) return null;
  const extras = await fetchExtrasForIds(
    db,
    games.map((g) => g.id)
  );
  if (!args.onlyMine && extras.prices.length === 0) {
    // 價格查詢本身出錯 → 保持舊行為：回 error，快取層不寫快取、下次重查
    // （2026-11-25 台港第一頁快取中毒的教訓）。
    if (extras.pricesError) {
      return {
        games: [],
        total,
        page,
        totalPages,
        error: "價格讀取失敗，請重整再試",
      };
    }
    // 價格查詢成功、只是這頁的遊戲本來就沒有價格列（例如搜尋 q=GTA
    // 只命中 Ragtag Adventurers）：不是快取中毒、也不代表沒結果——
    // 照常往下回傳遊戲與真實總數，卡片顯示「可見國家尚無價格」
    // （跟 fetchGamesPagePublicCore 同一個修正，2026-12-06 牆面
    // 「上市日期」排序誤顯示 0 款）。
  }
  return {
    games: games.map((g) =>
      toGameWithPrices(
        g,
        extras.prices,
        extras.likeCount.get(g.id) ?? 0,
        extras.collectionCount.get(g.id) ?? 0
      )
    ),
    total,
    page,
    totalPages,
  };
}

/** 首頁公開資料核心（可進 unstable_cache）：分頁列＋價格／讚數／收藏數。
 *  個人狀態（我是否按讚／收藏／購買）不在這裡，由 overlayMyGameFlags
 *  在呼叫端即時補上，所以快取絕不會把 A 的狀態發給 B。
 *  退回邏輯（與舊版一致）：檢視未建時改用 games 表；「上市日期」排序
 *  在 release_date 欄位未建時自動退回名稱排序（migration 跑完後，
 *  快取到期 1 小時內自動恢復上市日期排序）。 */
export async function fetchGamesPagePublicCore(
  db: SupabaseClient,
  args: GamesPagePublicArgs
): Promise<GamesPageResult> {
  const page = Math.max(1, args.page ?? 1);
  const empty: GamesPageResult = { games: [], total: 0, page, totalPages: 0 };

  const lists: GamesPageListIds = {
    mineIds: args.mineIds,
    excludePurchasedIds: args.excludePurchasedIds,
  };

  // 特價優先排序（deals）：先走可見國家 RPC（2026-11-26，migration
  // 20261126_visible_sale_sort.sql），排序只用可見國家的特價結束時間；
  // RPC 任何失敗一律退回既有的 view 全域排序，首頁不會壞掉。
  if ((args.sort ?? "deals") === "deals") {
    const rpcPage = await fetchDealsPageViaRpc(db, args, lists, page);
    if (rpcPage) return rpcPage;
  }

  // 嘗試順序：(檢視, 原排序) → 欄位缺失退回名稱排序 → 檢視缺失改用 games 表
  //   → is_unnamed 欄位缺失退回不過濾（migration 未跑時的短暫狀態）
  //   → min_sale_end 欄位缺失時「特價優先」退回折扣排序
  //   → price_country_list 欄位缺失時國家篩選暫時關閉（顯示全部遊戲）
  //   → players_*_max 欄位缺失時人數篩選暫時關閉（顯示全部遊戲）。
  let source: "games_with_price_stats" | "games" = "games_with_price_stats";
  let useStats = true;
  let sort = args.sort ?? "deals";
  let filterUnnamed = true;
  let filterCountry = true;
  let filterPlayers = true;
  let res: RawGamesPage | null = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    res = await fetchGamesPageRows(
      db,
      { ...args, sort },
      source,
      useStats,
      lists,
      filterUnnamed,
      filterCountry,
      filterPlayers
    );
    if (!res.error) break;
    if (isViewMissingError(res.error) && source === "games_with_price_stats") {
      console.warn(
        "[data] games_with_price_stats 檢視不存在，改用 games 表（最低價／折扣排序暫時退為名稱排序；請套用 supabase/migrations/20261117_homepage_price_stats.sql）。"
      );
      useStats = false;
      source = "games";
      continue;
    }
    if (isSaleEndColumnError(res.error) && sort === "deals") {
      console.warn(
        "[data] min_sale_end 欄位不存在，「特價優先」排序暫時退為折扣排序；請套用 supabase/migrations/20261118_add_min_sale_end.sql。"
      );
      sort = "discount";
      continue;
    }
    if (isPriceCountryListColumnError(res.error) && filterCountry) {
      console.warn(
        "[data] price_country_list 欄位不存在，國家篩選暫時關閉；請套用 supabase/migrations/20261119_add_price_country_list.sql。"
      );
      filterCountry = false;
      continue;
    }
    if (isReleaseColumnError(res.error) && sort === "release") {
      console.warn(
        "[data] release_date 欄位不存在，「上市日期」排序暫時退為名稱排序；請套用 supabase/migrations/20261118_add_release_date.sql。"
      );
      sort = "title";
      continue;
    }
    if (isUnnamedColumnError(res.error) && filterUnnamed) {
      console.warn(
        "[data] is_unnamed 欄位不存在，未具名過濾暫時關閉（此時尚無未具名遊戲）；請套用 supabase/migrations/20261118_unnamed_games.sql。"
      );
      filterUnnamed = false;
      continue;
    }
    if (isPlayersColumnError(res.error) && filterPlayers) {
      console.warn(
        "[data] players_*_max 欄位不存在，人數篩選暫時關閉；請重跑 supabase/migrations/20261205_recreate_price_stats_view_add_is_porn.sql 重建 view。"
      );
      filterPlayers = false;
      continue;
    }
    break;
  }
  if (!res || res.error || !res.data) {
    if (res?.error) console.warn("[data] 首頁查詢失敗：", res.error.message);
    // 失敗的空結果要帶 error 回去——呼叫端（快取層）靠它判斷不寫快取，
    // 頁面靠它顯示「資料載入失敗」而非誤寫「尚未匯入種子資料」。
    return { ...empty, error: res?.error?.message ?? "首頁查詢失敗" };
  }
  const total = res.count ?? 0;
  const totalPages = total > 0 ? Math.ceil(total / HOME_PAGE_SIZE) : 0;
  const games = res.data;
  if (games.length === 0) return { games: [], total, page, totalPages };

  const ids = games.map((g) => g.id);
  const extras = await fetchExtrasForIds(db, ids);
  // 價格查詢失手時（Supabase 瞬斷，pricesError=true）extras.prices 會是
  // 空陣列；此時名單上的遊戲在 view 裡明明有價（國家篩選已保證每款至少
  // 在一個可見國家有價），絕不能把「有名單、沒價格」的半空結果快取 1 小時
  // （2026-11-25 台港第一頁快取中毒：卡片全顯示「可見國家尚無價格」）。
  // 回 error，讓快取層不寫快取、下次請求重查。只看我的收藏不套用：
  // 那是使用者自己的清單，收藏的遊戲有可能真的沒有價格；退回模式
  // （view 不存在）也不套用。
  // 但價格查詢成功、只是這頁的遊戲本來就沒有價格列（pricesError=false、
  // 0 列）時，不是快取中毒、也不代表牆面是空的——照常往下回傳遊戲與
  // 真實總數，卡片顯示「可見國家尚無價格」。之前這裡回空結果（total 0），
  // 導致「上市日期：新 → 舊」排序第一頁全是尚未上市、還沒有價格的
  // 遊戲時，牆面誤顯示「共 0 款」（2026-12-06；搜尋只命中零價格遊戲
  // 時也一樣，例如 q=GTA 的 Ragtag Adventurers，顯示該遊戲而非
  // 「沒有符合條件的遊戲」）。
  if (useStats && !args.onlyMine && extras.prices.length === 0) {
    if (extras.pricesError) {
      return {
        ...empty,
        total,
        page,
        totalPages,
        error: "價格讀取失敗，請重整再試",
      };
    }
  }
  let result = games.map((g) =>
    toGameWithPrices(
      g,
      extras.prices,
      extras.likeCount.get(g.id) ?? 0,
      extras.collectionCount.get(g.id) ?? 0
    )
  );
  // 退回模式且只看特價：檢視的 has_sale 不能用，改用當頁價格過濾
  //（總數會是未過濾的數字，僅出現在 migration 尚未套用的短暫期間）。
  if (args.onlySale && !useStats) {
    result = result.filter((g) => isOnSale(g.prices));
  }
  return { games: result, total, page, totalPages };
}

/** 即時補上個人狀態（我是否按讚／收藏／已購買）：永遠即時查、不快取。
 *  userId 為 null 時原樣回傳。呼叫端在快取的公開結果上套用，確保
 *  個人狀態永遠是當下登入者自己的、不會從快取漏給別人。 */
export async function overlayMyGameFlags(
  db: SupabaseClient,
  games: GameWithPrices[],
  userId: string | null
): Promise<GameWithPrices[]> {
  if (!userId || games.length === 0) return games;
  const ids = games.map((g) => g.id);
  const [myLikesRes, myCollRes, myPurchRes] = await Promise.all([
    db
      .from("game_likes")
      .select("game_id")
      .in("game_id", ids)
      .eq("user_id", userId),
    db
      .from("collections")
      .select("game_id")
      .in("game_id", ids)
      .eq("user_id", userId),
    db
      .from("user_purchases")
      .select("game_id")
      .in("game_id", ids)
      .eq("user_id", userId),
  ]);
  const myLikeSet = new Set(
    ((myLikesRes.data as { game_id: string }[] | null) ?? []).map(
      (r) => r.game_id
    )
  );
  const myCollectionSet = new Set(
    ((myCollRes.data as { game_id: string }[] | null) ?? []).map(
      (r) => r.game_id
    )
  );
  const myPurchaseSet = new Set(
    ((myPurchRes.data as { game_id: string }[] | null) ?? []).map(
      (r) => r.game_id
    )
  );
  return games.map((g) => ({
    ...g,
    liked_by_me: myLikeSet.has(g.id),
    collected_by_me: myCollectionSet.has(g.id),
    purchased_by_me: myPurchaseSet.has(g.id),
  }));
}

/** 首頁分頁查詢：搜尋／篩選／排序／總數都在資料庫做，每頁 12 款。
 *  （即時版；頁面改走 lib/cached-data.ts 的快取版，邏輯相同。）
 *  注意：最低價／折扣排序是「全部國家」的最低價／最大折扣，
 *  不是「可見國家」的（封鎖清單只存在瀏覽器 localStorage，伺服器不知道）；
 *  卡片上顯示的最低價仍依可見國家計算，與以前一致。
 *  登入後，已購買的遊戲不顯示在遊戲牆／搜尋結果裡（伺服器端排除）；
 *  總數顯示維持全站總數（不過濾已購買），只看我的收藏／只看已購買
 *  是使用者自己的清單，不排除。 */
export async function getGamesPage(
  db: SupabaseClient,
  opts: GamesPageFilters
): Promise<GamesPageResult> {
  const page = Math.max(1, opts.page ?? 1);
  const empty: GamesPageResult = { games: [], total: 0, page, totalPages: 0 };

  if (opts.onlyMine && !opts.userId) return empty;

  // 個人 id 清單即時取（小查詢，不快取；它們同時是快取鍵的一部分，
  // 所以收藏／購買一變，下次就是新的 key，不會拿到舊的排除結果）。
  let mineIds: string[] | null = null;
  let excludePurchasedIds: string[] = [];
  if (opts.onlyMine) {
    mineIds = await getUserCollectionGameIds(db, opts.userId!);
  }
  // 排除已購買：登入時預設排除（一般遊戲牆／搜尋）；只看我的收藏是
  // 使用者自己的清單，不排除；excludePurchased=false 時不排除。
  if (opts.userId && !opts.onlyMine && opts.excludePurchased !== false) {
    excludePurchasedIds = await getUserPurchaseGameIds(db, opts.userId);
  }

  const result = await fetchGamesPagePublicCore(db, {
    q: opts.q,
    platform: opts.platform,
    productType: opts.productType,
    demo: opts.demo,
    players: opts.players,
    sort: opts.sort,
    onlySale: opts.onlySale,
    onlyMine: opts.onlyMine,
    excludePurchased: opts.excludePurchased,
    hideAdult: opts.hideAdult,
    page: opts.page,
    mineIds,
    excludePurchasedIds,
  });
  if (!opts.userId) return result;
  return {
    ...result,
    games: await overlayMyGameFlags(db, result.games, opts.userId),
  };
}

/** 已知商品類型（app/switch-price/page.tsx 的 PRODUCT_TYPES 同步）。
 *  2026-11-23 修正：舊寫法是 product_type 排序後取前 1,000 列再去重，
 *  bundle 破千列後前 1,000 列全是 bundle，結果永遠只有 ["bundle"]，
 *  牆上 DLC 按鈕消失。改成逐一 existence check，只回傳 DB 裡真的有的
 *  類型；game 含 product_type 為 NULL 的舊列。不要用加大 limit 的做法，
 *  那只是把問題往後推。 */
const KNOWN_PRODUCT_TYPES = ["game", "dlc", "bundle", "subscription"] as const;

export async function getProductTypes(
  db: SupabaseClient
): Promise<string[]> {
  const checks = await Promise.all(
    KNOWN_PRODUCT_TYPES.map(async (t) => {
      const query = db.from("games").select("id").limit(1);
      const { data, error } =
        t === "game"
          ? await query.or("product_type.is.null,product_type.eq.game")
          : await query.eq("product_type", t);
      return !error && data && data.length > 0 ? t : null;
    })
  );
  const types = checks.filter(
    (t): t is (typeof KNOWN_PRODUCT_TYPES)[number] => t !== null
  );
  return types.length > 0 ? types : ["game"];
}

/** 全部價格裡最新的 updated_at（首頁「價格最後更新時間」用）。 */
export async function getLatestPriceUpdate(
  db: SupabaseClient
): Promise<string | null> {
  const { data, error } = await db
    .from("prices")
    .select("updated_at")
    .not("updated_at", "is", null)
    .order("updated_at", { ascending: false, nullsFirst: false })
    .limit(1);
  if (error || !data || data.length === 0) return null;
  return (data[0] as { updated_at: string | null }).updated_at ?? null;
}

/** 讀單一遊戲的公開資料（可快取）：遊戲＋價格＋讚數／收藏數。
 *  個人狀態不在這裡，由 overlayMyGameFlags 即時補。 */
export async function fetchGamePublicCore(
  db: SupabaseClient,
  slug: string
): Promise<GameWithPrices | null> {
  const { data: game, error } = await db
    .from("games")
    .select("*")
    .eq("slug", slug)
    .maybeSingle();
  // 2026-12-04：查詢失敗（逾時等）要拋錯、不能回 null——回 null 會被
  // getCachedGamePublic 的 unstable_cache 當成「遊戲不存在」鎖 1 小時，
  // 之後同一款遊戲都 404（跟 2026-12-01 排行榜被逾時毒成 [] 同一類
  // bug；當時修 getRanking 也是改拋錯）。拋錯不會被快取，下次重查。
  // 只有真的查無此遊戲（無 error、無資料）才回 null（正常 404）。
  if (error) {
    console.warn("[data] game 讀取失敗：", error.message);
    throw new Error("遊戲讀取失敗：" + error.message);
  }
  if (!game) return null;
  const { data: prices } = await db
    .from("prices")
    .select("*")
    .eq("game_id", (game as Game).id);
  const [likes, collections] = await Promise.all([
    db
      .from("game_likes")
      .select("id", { count: "exact", head: true })
      .eq("game_id", (game as Game).id),
    db
      .from("collections")
      .select("id", { count: "exact", head: true })
      .eq("game_id", (game as Game).id),
  ]);
  return toGameWithPrices(
    game as Game,
    (prices as Price[]) ?? [],
    likes.count ?? 0,
    collections.count ?? 0
  );
}

/** 讀單一遊戲（詳細頁用；即時版，頁面改走快取版，邏輯相同）。 */
export async function getGameBySlug(
  db: SupabaseClient,
  slug: string,
  userId?: string | null
): Promise<GameWithPrices | null> {
  const game = await fetchGamePublicCore(db, slug);
  if (!game) return null;
  if (!userId) return game;
  const [overlaid] = await overlayMyGameFlags(db, [game], userId);
  return overlaid;
}

/** 依 id 清單讀遊戲的公開資料（可快取）：遊戲＋價格＋讚數／收藏數。
 *  回傳順序與傳入的 ids 一致（找不到的跳過）。 */
export async function fetchGamesByIdsPublic(
  db: SupabaseClient,
  ids: string[]
): Promise<GameWithPrices[]> {
  if (ids.length === 0) return [];
  const { data: games } = await db
    .from("games")
    .select(GAME_COLUMNS)
    .in("id", ids);
  if (!games) return [];
  const extras = await fetchExtrasForIds(db, ids);
  const byId = new Map<string, Game>(
    (games as Game[]).map((g) => [g.id, g])
  );
  return ids.flatMap((id) => {
    const g = byId.get(id);
    if (!g) return [];
    return [
      toGameWithPrices(
        g,
        extras.prices,
        extras.likeCount.get(id) ?? 0,
        extras.collectionCount.get(id) ?? 0
      ),
    ];
  });
}

/** 讀最新一期匯率快照（date_key 最新的那一批）。回傳 { rates, dateKey, asOf }。 */
export async function getLatestFx(
  db: SupabaseClient
): Promise<{ rates: FxRate[]; dateKey: string | null; asOf: string | null }> {
  const { data, error } = await db
    .from("fx_rates")
    .select("*")
    .order("date_key", { ascending: false })
    .order("currency")
    .limit(60);
  if (error || !data || data.length === 0) {
    if (error) console.warn("[data] fx_rates 讀取失敗：", error.message);
    return { rates: [], dateKey: null, asOf: null };
  }
  const rows = data as FxRate[];
  const dateKey = rows[0].date_key;
  const rates = rows.filter((r) => r.date_key === dateKey);
  return { rates, dateKey, asOf: rates[0]?.as_of ?? null };
}

/** 讀某遊戲留言（依讚數排序在前端做；這裡回傳原始留言 + 讚數 + 我是否按過讚）。
 * blockedUserIds：被封鎖者的 UUID 集合，過濾掉他們的留言（封鎖不刪文，
 * 解封後恢復顯示）。 */
export async function getComments(
  db: SupabaseClient,
  gameId: string,
  userId?: string | null,
  blockedUserIds?: ReadonlySet<string>
): Promise<CommentItem[]> {
  const { data, error } = await db
    .from("comments")
    .select("*")
    .eq("game_id", gameId)
    .order("created_at", { ascending: false });
  if (error || !data) {
    if (error) console.warn("[data] comments 讀取失敗：", error.message);
    return [];
  }
  // 封鎖過濾：被封鎖者的留言不顯示。
  const rows =
    blockedUserIds && blockedUserIds.size > 0
      ? (data as Record<string, unknown>[]).filter(
          (c) => !blockedUserIds.has(c.user_id as string)
        )
      : (data as Record<string, unknown>[]);
  const ids = rows.map((c) => c.id as string);
  const [likes, myLikes] = await Promise.all([
    ids.length > 0
      ? db.from("comment_likes").select("comment_id").in("comment_id", ids)
      : Promise.resolve({ data: [] as { comment_id: string }[] }),
    userId && ids.length > 0
      ? db
          .from("comment_likes")
          .select("comment_id")
          .in("comment_id", ids)
          .eq("user_id", userId)
      : Promise.resolve({ data: [] as { comment_id: string }[] }),
  ]);
  const likeCount = new Map<string, number>();
  (likes.data ?? []).forEach((r: { comment_id: string }) =>
    likeCount.set(r.comment_id, (likeCount.get(r.comment_id) ?? 0) + 1)
  );
  const myLikeSet = new Set((myLikes.data ?? []).map((r) => r.comment_id));
  return rows.map((c) => ({
    id: c.id as string,
    game_id: c.game_id as string,
    // 不回傳 user_id：前端只顯示 author_name，留言者的 UUID 不應隨詳情頁
    // 送給所有訪客（CommentItem.user_id 欄位保留型別相容，值固定為 null）。
    user_id: null,
    author_name:
      (c.author_name as string | null) ??
      (c.nickname as string | null) ??
      null,
    body: (c.body as string) ?? "",
    created_at: (c.created_at as string | null) ?? null,
    likes_count: likeCount.get(c.id as string) ?? 0,
    liked_by_me: myLikeSet.has(c.id as string),
    // 一層回覆：這裡用 select("*")，migration（20261124_add_comment_parent）
    // 還沒跑時欄位不存在也不會報錯，值就是 null、只回上層留言，GET 不 500。
    parent_comment_id: (c.parent_comment_id as string | null) ?? null,
  }));
}

/** 讀某使用者的收藏遊戲 id 清單。 */
export async function getUserCollectionGameIds(
  db: SupabaseClient,
  userId: string
): Promise<string[]> {
  const { data, error } = await db
    .from("collections")
    .select("game_id")
    .eq("user_id", userId);
  if (error || !data) return [];
  return (data as { game_id: string }[]).map((r) => r.game_id);
}

/** 讀某使用者的已購買遊戲 id 清單。 */
export async function getUserPurchaseGameIds(
  db: SupabaseClient,
  userId: string
): Promise<string[]> {
  const { data, error } = await db
    .from("user_purchases")
    .select("game_id")
    .eq("user_id", userId);
  if (error || !data) return [];
  return (data as { game_id: string }[]).map((r) => r.game_id);
}

/** 某使用者已收藏且正在特價的遊戲（首頁進站提醒、詳細頁提醒用）。 */
export async function getCollectedOnSale(
  db: SupabaseClient,
  userId: string
): Promise<CollectedOnSale[]> {
  const ids = await getUserCollectionGameIds(db, userId);
  if (ids.length === 0) return [];
  const { data: games } = await db.from("games").select("*").in("id", ids);
  const { data: prices } = await db
    .from("prices")
    .select("*")
    .in("game_id", ids);
  if (!games) return [];
  const result: CollectedOnSale[] = [];
  for (const g of games as Game[]) {
    const ps = ((prices as Price[]) ?? []).filter((p) => p.game_id === g.id);
    const salePrices = ps.filter(isPriceOnSale);
    if (salePrices.length === 0) continue;
    result.push({
      game: { ...g, cover_url: resolveCoverUrl(g.cover_url) },
      cheapest_sale: cheapestPrice(salePrices),
    });
  }
  return result.sort(
    (a, b) =>
      (a.cheapest_sale?.price_twd ?? Infinity) -
      (b.cheapest_sale?.price_twd ?? Infinity)
  );
}

/** 收藏排行 TOP 10。onlyOnSale=true 時只顯示特價中（預設）。
 *  只看有收藏的遊戲：先彙總 collections 再分批抓遊戲、價格、讚數，
 *  不再一次載入全部遊戲（舊版會撞上 PostgREST 1,000 筆上限）。
 *  注意：與舊版差一點——舊版在收藏數不足 50 款時會用 0 收藏的遊戲補滿，
 *  新版只列有收藏的遊戲（0 收藏的遊戲本來就不該出現在「收藏排行」）。
 *  hideAdult=true（預設）時色情遊戲先過濾再取前 N 名，名次由後面補上。 */
export async function getRanking(
  db: SupabaseClient,
  onlyOnSale = true,
  limit = 10,
  hideAdult = true
): Promise<RankingEntry[]> {
  // 1. 全部收藏彙總（range 迴圈，突破 1,000 筆上限）。
  const counts = new Map<string, number>();
  let from = 0;
  for (;;) {
    const { data, error } = await db
      .from("collections")
      .select("game_id")
      .range(from, from + 999);
    // 2026-12-01：查詢失敗要拋錯、不能回 []——回 [] 會被快取當成
    // 「無人收藏」鎖 1 小時（跟 /near-low 第 1 頁卡住同一類 bug；
    // 當天排行就是這樣被清空的：DB 明明有 2 筆收藏，頁面卻顯示
    // 「目前尚無排行資料」）。拋錯不會被 unstable_cache 寫入。
    if (error) {
      console.warn("[data] collections 讀取失敗：", error.message);
      throw new Error("收藏讀取失敗：" + error.message);
    }
    if (!data) return [];
    (data as { game_id: string }[]).forEach((r) =>
      counts.set(r.game_id, (counts.get(r.game_id) ?? 0) + 1)
    );
    if (data.length < 1000) break;
    from += 1000;
  }
  if (counts.size === 0) return [];
  const rankedIds = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id);

  // 2. 分批抓遊戲、價格、讚數（每批 200 個 id，避免 URL 過長）。
  const gamesById = new Map<string, Game>();
  const pricesByGame = new Map<string, Price[]>();
  const likeCounts = new Map<string, number>();
  for (let i = 0; i < rankedIds.length; i += 200) {
    const batch = rankedIds.slice(i, i + 200);
    const [gamesRes, pricesRes, likesRes] = await Promise.all([
      db.from("games").select(GAME_COLUMNS).in("id", batch),
      db.from("prices").select("*").in("game_id", batch),
      db.from("game_likes").select("game_id").in("game_id", batch),
    ]);
    ((gamesRes.data as Game[] | null) ?? []).forEach((g) =>
      gamesById.set(g.id, g)
    );
    ((pricesRes.data as Price[] | null) ?? []).forEach((p) => {
      const list = pricesByGame.get(p.game_id) ?? [];
      list.push(p);
      pricesByGame.set(p.game_id, list);
    });
    ((likesRes.data as { game_id: string }[] | null) ?? []).forEach((r) =>
      likeCounts.set(r.game_id, (likeCounts.get(r.game_id) ?? 0) + 1)
    );
  }

  const entries: RankingEntry[] = rankedIds.flatMap((id) => {
    const g = gamesById.get(id);
    if (!g) return [];
    const ps = pricesByGame.get(id) ?? [];
    return [
      {
        game: { ...g, cover_url: resolveCoverUrl(g.cover_url) },
        collections_count: counts.get(id) ?? 0,
        likes_count: likeCounts.get(id) ?? 0,
        cheapest: cheapestPrice(ps),
        on_sale: isOnSale(ps),
        sale_end: saleEndOf(ps),
      },
    ];
  });
  const filtered = onlyOnSale ? entries.filter((e) => e.on_sale) : entries;
  // 預設隱藏色情遊戲（2026-12-04）：先過濾再取前 N 名，名次由後面補上。
  const visible = hideAdult
    ? filtered.filter((e) => !isPornGame(e.game))
    : filtered;
  return visible.slice(0, limit);
}

/** 全部價格裡最新的 updated_at（首頁「價格最後更新時間」用）。 */
export function latestPriceUpdate(prices: Price[]): string | null {
  const times = prices
    .map((p) => p.updated_at)
    .filter((t): t is string => Boolean(t))
    .sort();
  return times.length > 0 ? times[times.length - 1] : null;
}

// ============================================================================
// 接近歷史低價（/near-low）
// ----------------------------------------------------------------------------
// 規則（寫死在程式裡，頁面也顯示）：
//   最低價（全部國家換算台幣後）> 歷史低價，且 <= 歷史低價 × 1.10。
//   也就是「現在買只比歷史最低貴 0–10%」，但還沒等於歷史低價。
//   歷史低價為 0／NULL、或尚無價格的遊戲不列入。
//   排序：離歷史低價越近（比值越小）越前面；比值相同時 id 收尾。
// 實作（2026-11-23 改版，不要照抄舊的全掃描）：
//   主路徑：migration 20261123_add_is_near_historical_low.sql 給
//     games_with_price_stats 加 is_near_historical_low 與 near_low_ratio
//     欄位，DB 層直接篩選＋排序＋分頁，單一查詢（跟 /historical-low 的
//     is_at_historical_low 同一套做法）。PostgREST 不能直接比較兩個欄位，
//     所以比值先算成 view 欄位。
//   備援路徑（migration 還沒套用、欄位不存在時）：舊的
//     fetchNearLowCandidates 全掃描（13 頁全掃 12,102 列，慢、偶爾超時，
//     只是過渡；套用 migration 後自動切回主路徑）。
//   只列遊戲本體：DLC／組合包（product_type dlc／bundle）不進這頁，
//   跟首頁遊戲牆的預設篩選一致（見 buildFilteredGamesQuery）。
// ============================================================================

/** 接近歷史低價的比值上限：最低價 <= 歷史低價 × 1.10。 */
export const NEAR_LOW_MAX_RATIO = 1.1;

export interface NearLowCandidate {
  id: string;
  /** 最低價 ÷ 歷史低價（>1 且 <= 1.1 才算接近）。 */
  ratio: number;
  /** 目前最低價的國家（migration 20261120 未跑時為 null，國家篩選不生效）。 */
  cheapestCountry: string | null;
}

/** 掃描全部有歷史低價與價格的遊戲，算出接近歷史低價的候選清單
 *  （已按比值由小到大排好）。失敗時回傳 error，不拋錯。
 *  備援路徑專用：只有 view 欄位 is_near_historical_low 還沒建時，
 *  fetchNearLowPagePublic 才呼叫它（慢、偶爾超時，只是過渡）；套用
 *  migration 後頁面改走單一查詢，不再經過這裡。
 *  未具名遊戲（games.is_unnamed）不列入：每日更新會幫它們寫
 *  historical_low_twd（見 app/api/refresh/route.ts），特價結束漲價後
 *  比值會落進 1.0–1.1 區間，若不排除就會以「未命名商品」出現在此頁。
 *  is_unnamed 欄位還沒建（migration 20261118_unnamed_games.sql 未跑）
 *  時退回不過濾——此時尚無未具名遊戲，退回是安全的。 */
export async function fetchNearLowCandidates(
  db: SupabaseClient,
  hideAdult = true
): Promise<{ candidates: NearLowCandidate[]; error: string | null }> {
  const scan = async (filterUnnamed: boolean, withCountry: boolean) => {
    const rows: {
      id: string;
      cheapest: number;
      hist: number;
      cheapestCountry: string | null;
    }[] = [];
    let from = 0;
    for (;;) {
      let q = db
        .from("games_with_price_stats")
        .select(
          withCountry
            ? "id,cheapest_twd,historical_low_twd,cheapest_country,title_zh,title_en"
            : "id,cheapest_twd,historical_low_twd,title_zh,title_en"
        )
        .not("cheapest_twd", "is", null)
        .not("historical_low_twd", "is", null);
      if (filterUnnamed) q = q.eq("is_unnamed", false);
      const { data, error } = await q
        .order("id", { ascending: true })
        .range(from, from + 999);
      if (error || !data) {
        return { rows, error: error?.message ?? "讀取失敗" };
      }
      // select 是動態字串（有／無 cheapest_country 兩種），Supabase 的
      // 型別推斷會算出聯集，先轉 unknown 再轉列型別。
      for (const r of data as unknown as {
        id: string;
        cheapest_twd: number;
        historical_low_twd: number;
        cheapest_country?: string | null;
        title_zh?: string | null;
        title_en?: string | null;
      }[]) {
        if (r.historical_low_twd > 0) {
          // 備援路徑也擋色情（主路徑在 DB 層擋，這裡標題在手邊、直接比對）。
          if (
            hideAdult &&
            (isPornTitle(r.title_zh) || isPornTitle(r.title_en))
          )
            continue;
          rows.push({
            id: r.id,
            cheapest: r.cheapest_twd,
            hist: r.historical_low_twd,
            cheapestCountry: withCountry ? (r.cheapest_country ?? null) : null,
          });
        }
      }
      if (data.length < 1000) break;
      from += 1000;
    }
    return { rows, error: null as string | null };
  };

  let filterUnnamed = true;
  let withCountry = true;
  let result = await scan(filterUnnamed, withCountry);
  if (result.error && /is_unnamed/i.test(result.error)) {
    console.warn(
      "[data] is_unnamed 欄位不存在，接近歷史低價暫時不過濾未具名遊戲；請套用 supabase/migrations/20261118_unnamed_games.sql。"
    );
    filterUnnamed = false;
    result = await scan(filterUnnamed, withCountry);
  }
  if (result.error && /cheapest_country/i.test(result.error)) {
    console.warn(
      "[data] cheapest_country 欄位不存在，接近歷史低價暫時不支援國家篩選；請套用 supabase/migrations/20261120_add_cheapest_country.sql。"
    );
    withCountry = false;
    result = await scan(filterUnnamed, withCountry);
  }
  if (result.error) return { candidates: [], error: result.error };
  const rows = result.rows;
  const candidates = rows
    .map((r) => ({
      id: r.id,
      ratio: r.cheapest / r.hist,
      cheapestCountry: r.cheapestCountry,
    }))
    .filter((c) => c.ratio > 1 && c.ratio <= NEAR_LOW_MAX_RATIO)
    .sort((a, b) => a.ratio - b.ratio || (a.id < b.id ? -1 : 1));
  return { candidates, error: null };
}

/** 候選清單切一頁（純函式；快取版與即時版共用）。
 *  country 有值時只留目前最低價在該國的遊戲；候選沒有國家資訊
 *  （cheapest_country 欄位未建）時不篩選，顯示全部。 */
export function paginateNearLow(
  candidates: NearLowCandidate[],
  page: number,
  country?: string
): { slice: NearLowCandidate[]; total: number; totalPages: number } {
  const p = Math.max(1, page);
  const hasCountry = candidates.some((c) => c.cheapestCountry != null);
  const filtered =
    country && hasCountry
      ? candidates.filter((c) => c.cheapestCountry === country)
      : candidates;
  const total = filtered.length;
  return {
    slice: filtered.slice((p - 1) * NEAR_LOW_PAGE_SIZE, p * NEAR_LOW_PAGE_SIZE),
    total,
    totalPages: total > 0 ? Math.ceil(total / NEAR_LOW_PAGE_SIZE) : 0,
  };
}

export interface NearLowPageResult {
  games: GameWithPrices[];
  /** 每款遊戲的比值（最低價 ÷ 歷史低價），顯示「比歷史低貴 X%」用。 */
  ratios: Record<string, number>;
  total: number;
  page: number;
  totalPages: number;
  error: string | null;
}

/** 主路徑：view 欄位 is_near_historical_low 直接篩選＋排序＋分頁（單一查詢）。
 *  欄位不存在時回傳 { error } 且 error 帶欄位名，呼叫端改走備援路徑。
 *  只列遊戲本體（product_type game／NULL），DLC／組合包不進這頁。
 *  hideAdult=true（預設）時色情遊戲在 DB 層就排除，總數也跟著扣掉。 */
async function fetchNearLowPageByView(
  db: SupabaseClient,
  page: number,
  country?: string,
  hideAdult = true
): Promise<NearLowPageResult> {
  const p = Math.max(1, page);
  const from = (p - 1) * NEAR_LOW_PAGE_SIZE;
  const build = (filterUnnamed: boolean, headCount: boolean) => {
    let q = db
      .from("games_with_price_stats")
      .select(
        "id,near_low_ratio",
        headCount ? { count: "exact", head: true } : { count: "exact" }
      )
      .eq("is_near_historical_low", true)
      .or("product_type.eq.game,product_type.is.null")
      .order("near_low_ratio", { ascending: true, nullsFirst: false })
      .order("id", { ascending: true });
    if (filterUnnamed) q = q.eq("is_unnamed", false);
    if (country) q = q.eq("cheapest_country", country);
    // 成人過濾用 games.is_porn 生成欄位（view 是 g.*，欄位自動在內；
    // pattern 太長不能塞 PostgREST URL，見 lib/adult-filter.ts）。
    if (hideAdult) {
      q = q.eq("is_porn", false);
    }
    return q;
  };
  // 越界頁碼的 head count（PostgREST 416 時用）：回正確 total，
  // 不要把 416 當錯誤，頁面層的「越界導回最後一頁」才能生效。
  const fetchTotal = async (filterUnnamed: boolean): Promise<number | null> => {
    const res = await build(filterUnnamed, true);
    if (res.error) {
      if (/is_unnamed/i.test(res.error.message) && filterUnnamed) {
        return fetchTotal(false);
      }
      return null;
    }
    return res.count ?? null;
  };
  let filterUnnamed = true;
  let res = await build(true, false).range(from, from + NEAR_LOW_PAGE_SIZE - 1);
  if (res.error && /is_unnamed/i.test(res.error.message)) {
    // is_unnamed 欄位不存在時退回不過濾（migration 未跑的舊庫才會發生）。
    filterUnnamed = false;
    res = await build(false, false).range(from, from + NEAR_LOW_PAGE_SIZE - 1);
  }
  if (res.error) {
    if (isRangeNotSatisfiableError(res.error)) {
      const total = await fetchTotal(filterUnnamed);
      if (total != null) {
        return {
          games: [],
          ratios: {},
          total,
          page: p,
          totalPages: total > 0 ? Math.ceil(total / NEAR_LOW_PAGE_SIZE) : 0,
          error: null,
        };
      }
    }
    return {
      games: [],
      ratios: {},
      total: 0,
      page: p,
      totalPages: 0,
      error: res.error.message,
    };
  }
  const rows = (res.data ?? []) as {
    id: string;
    near_low_ratio: number | null;
  }[];
  const games = await fetchGamesByIdsPublic(
    db,
    rows.map((r) => r.id)
  );
  const ratios: Record<string, number> = {};
  for (const r of rows) {
    if (r.near_low_ratio != null) ratios[r.id] = Number(r.near_low_ratio);
  }
  const total = res.count ?? 0;
  return {
    games,
    ratios,
    total,
    page: p,
    totalPages: total > 0 ? Math.ceil(total / NEAR_LOW_PAGE_SIZE) : 0,
    error: null,
  };
}

/** 接近歷史低價列表頁（即時版；頁面改走快取版，邏輯相同）。 */
export async function fetchNearLowPagePublic(
  db: SupabaseClient,
  page: number,
  country?: string,
  hideAdult = true
): Promise<NearLowPageResult> {
  const p = Math.max(1, page);
  const byView = await fetchNearLowPageByView(db, p, country, hideAdult);
  if (!byView.error) return byView;
  // 只有 view 欄位不存在時才走備援；其他錯誤直接回報（頁面顯示資料準備中）。
  if (/is_near_historical_low|near_low_ratio/i.test(byView.error)) {
    console.warn(
      "[data] is_near_historical_low 欄位不存在，接近歷史低價改走全掃描備援；請套用 supabase/migrations/20261123_add_is_near_historical_low.sql。"
    );
    const { candidates, error } = await fetchNearLowCandidates(db, hideAdult);
    if (error) {
      return {
        games: [],
        ratios: {},
        total: 0,
        page: p,
        totalPages: 0,
        error,
      };
    }
    const { slice, total, totalPages } = paginateNearLow(candidates, p, country);
    const games = await fetchGamesByIdsPublic(
      db,
      slice.map((c) => c.id)
    );
    const ratios: Record<string, number> = {};
    for (const c of slice) ratios[c.id] = c.ratio;
    return { games, ratios, total, page: p, totalPages, error: null };
  }
  return byView;
}

// ============================================================================
// 歷史低價（/historical-low）
// ----------------------------------------------------------------------------
// 規則：目前最低價 = 歷史低價（比值正好 = 1）的遊戲。
//   這正是 /near-low 收不到的區間：那頁只收 1 < 比值 <= 1.1，
//   比值 = 1 的遊戲（2026-11-23 實測 8,329 款，全部是具名遊戲）
//   一款都不在裡面，shawn 問得沒錯，所以獨立成頁。
//   還沒特價過的遊戲也在這裡（原價就是歷史最低價），只是排在後面；
//   排序：折扣最大優先，再按最低價由低到高、id 收尾。
// 實作（不要照抄 /near-low 的全掃描：13 頁全掃 12,175 列、常超時壞掉）：
//   主路徑：migration 20261123_add_is_at_historical_low.sql 給
//     games_with_price_stats 加 is_at_historical_low 欄位
//     （cheapest_twd = historical_low_twd），DB 層直接篩選＋分頁，
//     單一查詢（filter + order + range + count=exact）。
//   備援路徑（migration 還沒套用、欄位不存在時）：prices 表的
//     is_historical_low 旗標（refresh／catalog-sync 在寫入時算好：
//     該國現價 <= 歷史低價時為 true）由 DB 先篩選，只取符合的列
//     （2026-11-23 實測 9,396 列／9,282 款），程式端只做去重＋排序＋
//     切頁；顯示前再用即時查到的 cheapest／historical_low 驗證一次，
//     過期的剔掉。備援總數會比主路徑多約 11%（旗標最多約 4 天沒更新），
//     套用 migration 後自動切回主路徑。
// ============================================================================

/** 歷史低價每頁款數（比照 /near-low：100 款一頁）。 */
export const HISTORICAL_LOW_PAGE_SIZE = 100;

export interface HistoricalLowPageResult {
  games: GameWithPrices[];
  total: number;
  page: number;
  totalPages: number;
  error: string | null;
}

/** 主路徑：view 欄位 is_at_historical_low 直接篩選＋分頁（單一查詢）。
 *  欄位不存在時回傳 { error } 且 error 帶欄位名，呼叫端改走備援路徑。
 *  hideAdult=true（預設）時色情遊戲在 DB 層就排除，總數也跟著扣掉。
 *  2026-12-04：demo＋一直免費的遊戲（原價就是 NT$0）不進歷史低價：
 *  view 沒有原價欄位，用 cheapest_twd／max_discount_pct 組合判斷——
 *  只留「現在最低價 > 0」或「曾經有折扣」的列；限時免費的付費遊戲
 *  （cheapest=0 但 max_discount=100）是真的特價，保留。另加標題
 *  帶 體驗版／demo 的 demo 列，無條件排除（與 hideAdult 無關）。 */
async function fetchHistoricalLowPageByView(
  db: SupabaseClient,
  page: number,
  country?: string,
  hideAdult = true
): Promise<HistoricalLowPageResult> {
  const p = Math.max(1, page);
  const from = (p - 1) * HISTORICAL_LOW_PAGE_SIZE;
  const build = (filterUnnamed: boolean, headCount: boolean) => {
    let q = db
      .from("games_with_price_stats")
      .select(
        "id",
        headCount ? { count: "exact", head: true } : { count: "exact" }
      )
      .eq("is_at_historical_low", true)
      .eq("has_sale", true) // 從未降價的原價不算史低
      .or("product_type.eq.game,product_type.is.null")
      .or("cheapest_twd.gt.0,max_discount_pct.gt.0")
      .order("max_discount_pct", { ascending: false, nullsFirst: false })
      .order("cheapest_twd", { ascending: true, nullsFirst: false })
      .order("id", { ascending: true });
    if (filterUnnamed) q = q.eq("is_unnamed", false);
    if (country) q = q.eq("cheapest_country", country);
    // 成人過濾用 games.is_porn 生成欄位（view 是 g.*，欄位自動在內；
    // pattern 太長不能塞 PostgREST URL，見 lib/adult-filter.ts）。
    if (hideAdult) {
      q = q.eq("is_porn", false);
    }
    q = q.not("title_zh", "imatch", DEMO_PG_PATTERN);
    q = q.not("title_en", "imatch", DEMO_PG_PATTERN);
    return q;
  };
  // 越界頁碼的 head count（PostgREST 416 時用）：回正確 total，
  // 不要把 416 當錯誤，頁面層的「越界導回最後一頁」才能生效。
  const fetchTotal = async (filterUnnamed: boolean): Promise<number | null> => {
    const res = await build(filterUnnamed, true);
    if (res.error) {
      if (/is_unnamed/i.test(res.error.message) && filterUnnamed) {
        return fetchTotal(false);
      }
      return null;
    }
    return res.count ?? null;
  };
  let filterUnnamed = true;
  let res = await build(true, false).range(
    from,
    from + HISTORICAL_LOW_PAGE_SIZE - 1
  );
  if (res.error && /is_unnamed/i.test(res.error.message)) {
    // is_unnamed 欄位不存在時退回不過濾（migration 未跑的舊庫才會發生）。
    filterUnnamed = false;
    res = await build(false, false).range(
      from,
      from + HISTORICAL_LOW_PAGE_SIZE - 1
    );
  }
  if (res.error) {
    if (isRangeNotSatisfiableError(res.error)) {
      const total = await fetchTotal(filterUnnamed);
      if (total != null) {
        return {
          games: [],
          total,
          page: p,
          totalPages:
            total > 0 ? Math.ceil(total / HISTORICAL_LOW_PAGE_SIZE) : 0,
          error: null,
        };
      }
    }
    return { games: [], total: 0, page: p, totalPages: 0, error: res.error.message };
  }
  const ids = ((res.data as { id: string }[] | null) ?? []).map((r) => r.id);
  const games = await fetchGamesByIdsPublic(db, ids);
  const total = res.count ?? 0;
  return {
    games,
    total,
    page: p,
    totalPages: total > 0 ? Math.ceil(total / HISTORICAL_LOW_PAGE_SIZE) : 0,
    error: null,
  };
}

interface HistoricalLowFallbackCandidate {
  id: string;
  /** 該遊戲所有歷史低價列裡的最大折扣％（排序用）。 */
  maxDiscount: number;
  /** 該遊戲歷史低價列裡的最低價（排序用）。 */
  cheapest: number;
  /** 最低價的國家（同價時取國家代碼較小者，與 view 的 cheapest_country 同規則）。 */
  cheapestCountry: string | null;
}

/** 備援路徑：prices.is_historical_low 由 DB 篩選後取回符合的列，去重＋排序＋切頁。
 *  只在主路徑的 view 欄位還沒建時用。色情遊戲在顯示前用標題擋掉
 *  （備援總數本來就是旗標數、已略多，見上方說明，不再為此重算）。 */
async function fetchHistoricalLowPageByFlag(
  db: SupabaseClient,
  page: number,
  country?: string,
  hideAdult = true
): Promise<HistoricalLowPageResult> {
  const p = Math.max(1, page);
  // 符合的列約 9,400 筆（1000 列一頁），3 批並行抓，約數秒。
  type FlagRow = {
    game_id: string;
    price_twd: number;
    discount_pct: number | null;
    country: string;
    verified?: boolean | null;
  };
  const fetchAll = async (
    withVerified: boolean
  ): Promise<{ rows: FlagRow[]; error: string | null }> => {
    const rows: FlagRow[] = [];
    let offset = 0;
    let done = false;
    while (!done) {
      const batchOffsets = [offset, offset + 1000, offset + 2000];
      const settled = await Promise.allSettled(
        batchOffsets.map((off) =>
          db
            .from("prices")
            .select(
              withVerified
                ? "game_id,price_twd,discount_pct,country,verified"
                : "game_id,price_twd,discount_pct,country"
            )
            .eq("is_historical_low", true)
            .gt("discount_pct", 0)
            .not("price_twd", "is", null)
            .order("price_twd", { ascending: true })
            .range(off, off + 999)
        )
      );
      let fetched = 0;
      for (const s of settled) {
        if (s.status !== "fulfilled" || s.value.error || !s.value.data) {
          if (s.status === "fulfilled" && s.value.error) {
            return { rows, error: s.value.error.message };
          }
          continue;
        }
        const data = s.value.data as unknown as FlagRow[];
        fetched += data.length;
        rows.push(...data);
      }
      if (fetched < 3000) done = true;
      offset += 3000;
    }
    return { rows, error: null };
  };
  let fetched = await fetchAll(true);
  if (fetched.error && /verified/i.test(fetched.error)) {
    // verified 欄位還沒建（migration 未跑）：退回舊查詢，
    // 此時尚無未確認價格，全部視為已確認是安全的。
    console.warn(
      "[data] verified 欄位不存在，歷史低價備援暫時不區分未確認價格；請套用 price-verified-migration-20261124.sql。"
    );
    fetched = await fetchAll(false);
  }
  if (fetched.error) {
    return {
      games: [],
      total: 0,
      page: p,
      totalPages: 0,
      error: fetched.error,
    };
  }
  // 未確認價格不參與歷史低價計算：旗標是寫入時算的，未確認列
  // 也可能帶 is_historical_low = true，先在這裡濾掉。
  const rows = fetched.rows.filter(isVerifiedPrice);
  const byGame = new Map<string, HistoricalLowFallbackCandidate>();
  for (const r of rows) {
    const prev = byGame.get(r.game_id);
    const disc = r.discount_pct ?? 0;
    if (!prev) {
      byGame.set(r.game_id, {
        id: r.game_id,
        maxDiscount: disc,
        cheapest: r.price_twd,
        cheapestCountry: r.country,
      });
    } else {
      if (disc > prev.maxDiscount) prev.maxDiscount = disc;
      if (
        r.price_twd < prev.cheapest ||
        (r.price_twd === prev.cheapest &&
          (prev.cheapestCountry == null || r.country < prev.cheapestCountry))
      ) {
        prev.cheapest = r.price_twd;
        prev.cheapestCountry = r.country;
      }
    }
  }
  let candidates = [...byGame.values()];
  if (country) {
    candidates = candidates.filter((c) => c.cheapestCountry === country);
  }
  candidates.sort(
    (a, b) =>
      b.maxDiscount - a.maxDiscount || a.cheapest - b.cheapest || (a.id < b.id ? -1 : 1)
  );
  const total = candidates.length;
  const totalPages =
    total > 0 ? Math.ceil(total / HISTORICAL_LOW_PAGE_SIZE) : 0;
  const slice = candidates.slice(
    (p - 1) * HISTORICAL_LOW_PAGE_SIZE,
    p * HISTORICAL_LOW_PAGE_SIZE
  );
  const games = await fetchGamesByIdsPublic(
    db,
    slice.map((c) => c.id)
  );
  // 旗標可能過期（refresh 輪替約 4 天）：顯示前用即時價格驗證一次，
  // 最低價已經不等於歷史低價的剔掉（總數仍用旗標數，會略多，見上方說明）。
  // 只列遊戲本體：DLC／組合包不進這頁。
  // 色情遊戲也在這裡擋掉（備援路徑沒有標題欄位可先篩，顯示前比對標題）。
  // 2026-12-04：demo＋一直免費的遊戲（原價就是 NT$0）也不進這頁——
  // 候選的最低價是 0 且從未有折扣＝原價 0；限時免費的付費遊戲
  // maxDiscount > 0，保留。另加標題帶 體驗版／demo 的 demo 列。
  const candById = new Map(candidates.map((c) => [c.id, c]));
  const verified = games.filter((g) => {
    if (g.product_type != null && g.product_type !== "game") return false;
    if (hideAdult && (isPornTitle(g.title_zh) || isPornTitle(g.title_en)))
      return false;
    const cand = candById.get(g.id);
    if (cand && cand.cheapest === 0 && cand.maxDiscount === 0) return false;
    if (isDemoTitle(g.title_zh) || isDemoTitle(g.title_en)) return false;
    const cheapest = cheapestPrice(g.prices);
    return (
      cheapest?.price_twd != null &&
      g.historical_low_twd != null &&
      cheapest.price_twd === g.historical_low_twd
    );
  });
  return { games: verified, total, page: p, totalPages, error: null };
}

/** 歷史低價列表頁（即時版；頁面改走快取版，邏輯相同）。 */
export async function fetchHistoricalLowPagePublic(
  db: SupabaseClient,
  page: number,
  country?: string,
  hideAdult = true
): Promise<HistoricalLowPageResult> {
  const p = Math.max(1, page);
  const byView = await fetchHistoricalLowPageByView(db, p, country, hideAdult);
  if (!byView.error) return byView;
  // 只有 view 欄位不存在時才走備援；其他錯誤直接回報（頁面顯示資料準備中）。
  if (/is_at_historical_low/i.test(byView.error)) {
    console.warn(
      "[data] is_at_historical_low 欄位不存在，歷史低價改走 prices 旗標備援；請套用 supabase/migrations/20261123_add_is_at_historical_low.sql。"
    );
    return fetchHistoricalLowPageByFlag(db, p, country, hideAdult);
  }
  return byView;
}

// ============================================================================
// 限時免費（/switch-price 牆頂區塊，2026-12-04 shawn 決定）
// ----------------------------------------------------------------------------
// 定義：某個可見國家的價格列同時滿足——
//   原價 regular_raw > 0、現價 effective_raw = 0、
//   有截止日 sale_end 且在未來。
// 一直免費的遊戲（原價就是 0）不算；限時免費是「付費遊戲限時 0 元」。
// 2026-12-04 實測：prices 表裡符合條件的列是 0 筆（一直免費的 1,123 列
// 全部是 regular_raw = 0、sale_end = NULL），所以區塊平時不顯示，
// 有特價出現時自動出現。未確認價格（verified = false）不算。
// 成人過濾：hideAdult 時用標題擋掉色情遊戲（跟牆面同一套）；未具名
// 遊戲（is_unnamed）也不列入。失敗時回 []（區塊隱藏，不拖垮牆面）。
// ============================================================================

/** 單一價格列是否為限時免費（純函式，可單元測試；now 預設現在）。 */
export function isLimitedTimeFreePrice(
  p: Pick<
    Price,
    "regular_raw" | "effective_raw" | "sale_end" | "verified" | "country"
  >,
  now = Date.now(),
  visibleCountries?: ReadonlySet<string>
): boolean {
  if (visibleCountries && !visibleCountries.has(p.country)) return false;
  if (!isVerifiedPrice(p)) return false;
  if ((p.regular_raw ?? 0) <= 0) return false;
  if ((p.effective_raw ?? -1) !== 0) return false;
  if (!p.sale_end) return false;
  const end = new Date(p.sale_end).getTime();
  return !Number.isNaN(end) && end > now;
}

/** 限時免費的一款遊戲＋免費的那筆價格列（可見國家裡截止日最近的）。 */
export interface LimitedTimeFreeGame {
  game: GameWithPrices;
  freePrice: Price;
}

export async function fetchLimitedTimeFreePublic(
  db: SupabaseClient,
  opts: {
    country?: string;
    visibleCountries?: string[] | "ALL";
    hideAdult?: boolean;
  } = {}
): Promise<LimitedTimeFreeGame[]> {
  const nowIso = new Date().toISOString();
  // 可見國家：?country=XX 單一國家優先；"ALL"／未設定＝全部國家。
  const effectiveCountries: string[] | null = opts.country
    ? [opts.country]
    : opts.visibleCountries === "ALL" || !opts.visibleCountries
      ? null
      : opts.visibleCountries;
  const visibleSet = effectiveCountries
    ? new Set(effectiveCountries)
    : undefined;
  const PRICE_COLUMNS =
    "id,game_id,country,country_name,currency,regular_raw,effective_raw,discount_pct,discount_raw,sale_end,price_twd,is_historical_low,verified,updated_at";
  const rows: Price[] = [];
  const PAGE = 1000;
  let from = 0;
  for (;;) {
    let q = db
      .from("prices")
      .select(PRICE_COLUMNS)
      .eq("effective_raw", 0)
      .gt("regular_raw", 0)
      .gt("sale_end", nowIso)
      .order("sale_end", { ascending: true })
      .range(from, from + PAGE - 1);
    if (effectiveCountries) q = q.in("country", effectiveCountries);
    const { data, error } = await q;
    if (error) {
      console.warn("[data] 限時免費查詢失敗：", error.message);
      return [];
    }
    const batch = (data as Price[] | null) ?? [];
    rows.push(...batch);
    if (batch.length < PAGE || from + PAGE >= 5000) break;
    from += PAGE;
  }
  // 每款只留截止日最近的那筆免費列（同一款多國免費時顯示最急的那個）。
  const byGame = new Map<string, Price>();
  for (const r of rows) {
    if (!isLimitedTimeFreePrice(r, Date.now(), visibleSet)) continue;
    const cur = byGame.get(r.game_id);
    if (!cur || (r.sale_end ?? "") < (cur.sale_end ?? "")) {
      byGame.set(r.game_id, r);
    }
  }
  const ids = [...byGame.keys()];
  if (ids.length === 0) return [];
  const hideAdult = opts.hideAdult !== false;
  const games = await fetchGamesByIdsPublic(db, ids);
  const items: LimitedTimeFreeGame[] = [];
  for (const g of games) {
    if (g.is_unnamed) continue;
    if (hideAdult && isPornGame(g)) continue;
    const freePrice = byGame.get(g.id);
    if (!freePrice) continue;
    items.push({ game: g, freePrice });
  }
  // 截止日最近先（最急的先被看到）。
  items.sort((a, b) =>
    (a.freePrice.sale_end ?? "").localeCompare(b.freePrice.sale_end ?? "")
  );
  return items;
}

// ============================================================================
// 準備上市（/upcoming）
// ----------------------------------------------------------------------------
// 規則：release_date（上市日期）> 今天（台北日期）的遊戲，越快上市越前面。
//   今天上市的當天不列入（已經上市了，首頁遊戲牆看得到）。
//   沒有上市日期的遊戲不列入（不是排除在全站外，只是不出現在這區）。
// release_date 欄位還沒建（migration 未跑）或還沒有任何遊戲有上市日期時，
// 回傳 unavailable / hasAnyReleaseDate=false，頁面顯示「上市日期資料補充中」
// 而不是空白或壞掉。
// ============================================================================

export interface UpcomingPageResult {
  games: GameWithPrices[];
  total: number;
  page: number;
  totalPages: number;
  /** 全部遊戲裡至少有一款已有 release_date。 */
  hasAnyReleaseDate: boolean;
  /** release_date 欄位還不存在或查詢失敗（顯示「資料補充中」用）。 */
  unavailable: boolean;
}

/** 準備上市列表頁（即時版；頁面改走快取版，邏輯相同）。
 *  hideAdult=true（預設）時色情遊戲在 DB 層就排除，總數也跟著扣掉。
 *  hasAnyReleaseDate 不過濾——它只是「站上有沒有任何上市日期資料」
 *  的旗標，不是遊戲數量。 */
export async function fetchUpcomingPagePublic(
  db: SupabaseClient,
  page: number,
  hideAdult = true
): Promise<UpcomingPageResult> {
  const p = Math.max(1, page);
  const empty: UpcomingPageResult = {
    games: [],
    total: 0,
    page: p,
    totalPages: 0,
    hasAnyReleaseDate: false,
    unavailable: true,
  };
  const today = taipeiDateKey();
  // 成人過濾用 games.is_porn 生成欄位（pattern 太長不能塞
  // PostgREST URL，見 lib/adult-filter.ts）。
  const adultFilter = (
    q: PostgrestFilterBuilder<any, any, any, any>
  ): PostgrestFilterBuilder<any, any, any, any> =>
    hideAdult ? q.eq("is_porn", false) : q;
  const { data, count, error } = await adultFilter(
    db
      .from("games")
      .select(GAME_COLUMNS + ",release_date", { count: "exact" })
      .gt("release_date", today)
      .order("release_date", { ascending: true })
      .order("id", { ascending: true })
  ).range((p - 1) * UPCOMING_PAGE_SIZE, p * UPCOMING_PAGE_SIZE - 1);
  if (error || !data) {
    // 越界頁碼（PostgREST 416）：先跑一次 head count 取正確總數，
    // 回空頁＋正確 totalPages，不要把錯誤當成 unavailable，
    // 頁面層的「越界導回最後一頁」才能生效。
    if (error && isRangeNotSatisfiableError(error)) {
      const { count: totalCount, error: totalError } = await adultFilter(
        db
          .from("games")
          .select("id", { count: "exact", head: true })
          .gt("release_date", today)
      );
      if (!totalError && totalCount != null) {
        const { count: datedCount } = await db
          .from("games")
          .select("id", { count: "exact", head: true })
          .not("release_date", "is", null);
        const total = totalCount;
        return {
          games: [],
          total,
          page: p,
          totalPages: total > 0 ? Math.ceil(total / UPCOMING_PAGE_SIZE) : 0,
          hasAnyReleaseDate: (datedCount ?? 0) > 0,
          unavailable: false,
        };
      }
    }
    if (error) console.warn("[data] 準備上市查詢失敗：", error.message);
    return empty;
  }
  const total = count ?? 0;
  // 是否已有任何上市日期資料（決定顯示「資料補充中」或「目前沒有即將上市」）。
  const { count: datedCount } = await db
    .from("games")
    .select("id", { count: "exact", head: true })
    .not("release_date", "is", null);
  const games = data as unknown as Game[];
  if (games.length === 0) {
    return {
      games: [],
      total,
      page: p,
      totalPages: total > 0 ? Math.ceil(total / UPCOMING_PAGE_SIZE) : 0,
      hasAnyReleaseDate: (datedCount ?? 0) > 0,
      unavailable: false,
    };
  }
  const ids = games.map((g) => g.id);
  const extras = await fetchExtrasForIds(db, ids);
  const result = games.map((g) =>
    toGameWithPrices(
      g,
      extras.prices,
      extras.likeCount.get(g.id) ?? 0,
      extras.collectionCount.get(g.id) ?? 0
    )
  );
  return {
    games: result,
    total,
    page: p,
    totalPages: Math.ceil(total / UPCOMING_PAGE_SIZE),
    hasAnyReleaseDate: (datedCount ?? 0) > 0,
    unavailable: false,
  };
}

// ============================================================================
// 新上市（牆面 ?new=1 與首頁快捷卡，2026-12-06）
// ----------------------------------------------------------------------------
// 規則：release_date 在最近 30 天內（含今天，台北日期）；未來上市不算。
// 語意與 lib/deals-carousel.ts 的 isNewRelease／newReleaseCutoffISO
// 完全一致（diffDays 0..30）；也跟 /deals、/console 的「新上市」篩選
// 同一個定義。牆面是 DB 遊戲，不管有沒有特價都算（shawn 2026-12-06
// 原則：新上市跟特價沒關係）。
// 計數範圍跟旁邊的快捷卡一致：未具名不上牆、色情遊戲預設隱藏
// （hideAdult=true 時扣掉）；商品類型不限（牆面預設全部，DLC／
// 組合包也算——跟專屬頁 /new-releases 與牆面 ?new=1 畫面同一批）。
// ============================================================================

/** 新上市天數：跟 lib/deals-carousel.ts 的 NEW_RELEASE_DAYS 同步（30）。 */
const NEW_RELEASE_WINDOW_DAYS = 30;

/** 新上市視窗 { from, to }（台北日期 YYYY-MM-DD）：今天往前 30 天～今天。 */
export function newReleaseWindow(): { from: string; to: string } {
  const to = taipeiDateKey();
  const toMs = Date.UTC(
    Number(to.slice(0, 4)),
    Number(to.slice(5, 7)) - 1,
    Number(to.slice(8, 10))
  );
  const from = new Date(toMs - NEW_RELEASE_WINDOW_DAYS * 86400000)
    .toISOString()
    .slice(0, 10);
  return { from, to };
}

export interface NewReleasesCountResult {
  total: number;
  /** release_date 欄位還不存在或查詢失敗（顯示「資料準備中」用）。 */
  unavailable: boolean;
}

/** 新上市總數（快捷卡數字用；單一 head count 查詢）。
 *  hideAdult=true（預設）時色情遊戲在 DB 層就排除，總數也跟著扣掉。 */
export async function fetchNewReleasesCountPublic(
  db: SupabaseClient,
  hideAdult = true
): Promise<NewReleasesCountResult> {
  const win = newReleaseWindow();
  const adultFilter = (
    q: PostgrestFilterBuilder<any, any, any, any>
  ): PostgrestFilterBuilder<any, any, any, any> =>
    hideAdult ? q.eq("is_porn", false) : q;
  const { count, error } = await adultFilter(
    db
      .from("games")
      .select("id", { count: "exact", head: true })
      .eq("is_unnamed", false)
      .gte("release_date", win.from)
      .lte("release_date", win.to)
  );
  if (error) {
    console.warn("[data] 新上市總數查詢失敗：", error.message);
    return { total: 0, unavailable: true };
  }
  return { total: count ?? 0, unavailable: false };
}

// ============================================================================
// 類型款數（牆面「類型」chips，2026-12-06）
// ----------------------------------------------------------------------------
// 走 RPC genre_counts（見 migration
// 20261206_games_page_deals_order_v8_genre.sql）：把 genre 逗號串拆開
// 計數——PostgREST 沒辦法做 string_to_array＋unnest 的分組統計。
// 計數範圍跟牆面一致：未具名排除、可見國家有價（跟 RPC 排序同一條
// vis_prices 規則）、色情遊戲預設隱藏；但不套用平台／搜尋／人數／
// 語言等其他篩選（跟首頁快捷卡一樣是全域數字，點進去後疊加其他篩選
// 總數會再變小）。v8 還沒套用時 RPC 不存在→unavailable，牆面不顯示
// 「類型」篩選列（類型值也還沒回填歸一化，篩了也對不上）。
// ============================================================================

export interface GenreCountsResult {
  counts: Partial<Record<GenreCategory, number>>;
  /** RPC genre_counts 還不存在或查詢失敗（牆面不顯示「類型」列用）。 */
  unavailable: boolean;
}

/** 各類型款數（牆面「類型」chips 的數字用）。 */
export async function fetchGenreCountsPublic(
  db: SupabaseClient,
  hideAdult = true,
  visibleCountries?: string[] | "ALL"
): Promise<GenreCountsResult> {
  const pCountries =
    visibleCountries === "ALL" || visibleCountries === undefined
      ? null
      : visibleCountries.length > 0
        ? visibleCountries
        : null;
  const { data, error } = await db.rpc("genre_counts", {
    p_countries: pCountries,
    p_hide_adult: hideAdult,
  });
  if (error) {
    console.warn(
      "[data] 類型款數查詢失敗（RPC genre_counts 尚未套用？）：",
      error.message
    );
    return { counts: {}, unavailable: true };
  }
  const counts: Partial<Record<GenreCategory, number>> = {};
  if (Array.isArray(data)) {
    for (const row of data as { genre?: unknown; count?: unknown }[]) {
      if (
        typeof row?.genre === "string" &&
        isGenreCategory(row.genre) &&
        typeof row?.count === "number"
      ) {
        counts[row.genre] = row.count;
      }
    }
  }
  return { counts, unavailable: false };
}

export interface NewReleasesPageResult {
  games: GameWithPrices[];
  total: number;
  page: number;
  totalPages: number;
  /** release_date 欄位還不存在或查詢失敗（顯示「資料補充中」用）。 */
  unavailable: boolean;
}

/** 新上市列表頁（/new-releases 即時版；頁面改走快取版，邏輯相同）。
 *  查詢條件跟快捷卡總數 fetchNewReleasesCountPublic 完全一致
 *  （未具名排除、30 天視窗、成人過濾），總數才對得上卡片的數字。
 *  排序：上市日新 → 舊（這頁的主角就是新；同日再按 id，順序穩定）。
 *  hideAdult=true（預設）時色情遊戲在 DB 層就排除，總數也跟著扣掉。 */
export async function fetchNewReleasesPagePublic(
  db: SupabaseClient,
  page: number,
  hideAdult = true
): Promise<NewReleasesPageResult> {
  const p = Math.max(1, page);
  const empty: NewReleasesPageResult = {
    games: [],
    total: 0,
    page: p,
    totalPages: 0,
    unavailable: true,
  };
  const win = newReleaseWindow();
  // 成人過濾用 games.is_porn 生成欄位（pattern 太長不能塞
  // PostgREST URL，見 lib/adult-filter.ts）。
  const adultFilter = (
    q: PostgrestFilterBuilder<any, any, any, any>
  ): PostgrestFilterBuilder<any, any, any, any> =>
    hideAdult ? q.eq("is_porn", false) : q;
  const { data, count, error } = await adultFilter(
    db
      .from("games")
      .select(GAME_COLUMNS + ",release_date", { count: "exact" })
      .eq("is_unnamed", false)
      .gte("release_date", win.from)
      .lte("release_date", win.to)
      .order("release_date", { ascending: false })
      .order("id", { ascending: true })
  ).range((p - 1) * NEW_RELEASES_PAGE_SIZE, p * NEW_RELEASES_PAGE_SIZE - 1);
  if (error || !data) {
    // 越界頁碼（PostgREST 416）：先跑一次 head count 取正確總數，
    // 回空頁＋正確 totalPages，不要把錯誤當成 unavailable，
    // 頁面層的「越界導回最後一頁」才能生效。
    if (error && isRangeNotSatisfiableError(error)) {
      const { count: totalCount, error: totalError } = await adultFilter(
        db
          .from("games")
          .select("id", { count: "exact", head: true })
          .eq("is_unnamed", false)
          .gte("release_date", win.from)
          .lte("release_date", win.to)
      );
      if (!totalError && totalCount != null) {
        const total = totalCount;
        return {
          games: [],
          total,
          page: p,
          totalPages:
            total > 0 ? Math.ceil(total / NEW_RELEASES_PAGE_SIZE) : 0,
          unavailable: false,
        };
      }
    }
    if (error) console.warn("[data] 新上市列表查詢失敗：", error.message);
    return empty;
  }
  const total = count ?? 0;
  const games = data as unknown as Game[];
  if (games.length === 0) {
    return {
      games: [],
      total,
      page: p,
      totalPages: total > 0 ? Math.ceil(total / NEW_RELEASES_PAGE_SIZE) : 0,
      unavailable: false,
    };
  }
  const ids = games.map((g) => g.id);
  const extras = await fetchExtrasForIds(db, ids);
  const result = games.map((g) =>
    toGameWithPrices(
      g,
      extras.prices,
      extras.likeCount.get(g.id) ?? 0,
      extras.collectionCount.get(g.id) ?? 0
    )
  );
  return {
    games: result,
    total,
    page: p,
    totalPages: Math.ceil(total / NEW_RELEASES_PAGE_SIZE),
    unavailable: false,
  };
}
