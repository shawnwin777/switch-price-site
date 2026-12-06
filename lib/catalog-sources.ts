// 各區官方遊戲清單抓取器 + 目錄同步的純函式（不碰 DB，可單元驗算）。
//
// 類型歸一化見 lib/genre.ts（2026-12-06）：四個官網來源都有逐遊戲
// 的類型欄位（NA gameGenres、EU game_categories_txt、JP genre、
// AU genre），解析時直接歸一化成繁中固定分類寫進條目。
import { normalizeGenreValue } from "./genre";
//
// 背景：使用者要求「網頁自主更新、自己串聯」——每日更新不能再靠手動跑
// 種子腳本把新遊戲灌進目錄。本模組是全自動更新的第一半：
//   (a) 自己去抓各區官方遊戲清單（每區一個抓取器，來源可插拔）；
//   (b) 把清單條目對進現有目錄（比對規則見 planCatalogSync），
//       產出「新遊戲／補編號／補 title_id」的計畫；寫庫由 lib/catalog-sync.ts 做。
//
// 來源可插拔的設計：
//   - 每個來源是一個 CatalogSourceDef：{ id, country, label, status, fetch }。
//   - status = "active" 會被每日同步排程呼叫；"pending" 是來源調查結果
//     還沒回來、或端點還沒驗證的來源，只在回報裡列出，不會被呼叫、
//     不會讓同步失敗。調查結果一到：把該來源的 fetch 實作補上、
//     status 改 active、註冊進 ACTIVE_SOURCES 即可，不用改路由與排程。
//   - 抓取器永遠不拋錯：單一來源失敗回 { status: "failed", error }，
//     其他來源照常跑；整批失敗也不影響當天的價格更新（不同 cron）。

// ---------------------------------------------------------------------------
// 共用型別
// ---------------------------------------------------------------------------

/** 一條清單條目：某區官方清單上的一款遊戲。titleId 是「該區」的 NSUID。 */
export interface CatalogListEntry {
  /** 該區專屬 NSUID（JP 區即 games.title_id，TW/HK 區即 game_region_ids 的值）。 */
  titleId: string;
  /** 清單上的標題原文（JP 區是日文、TW/HK 區是中文）。 */
  title: string;
  /** 製作／發行商（只有 JP XML 有 MakerName；TW/HK 清單沒有）。 */
  maker?: string | null;
  /** 封面圖網址（只有 JP XML 有 ScreenshotImgURL；TW/HK 清單沒有）。 */
  coverUrl?: string | null;
  /** 發售日（只有 JP XML 有 SalesDate，格式如 2025-05-01）。 */
  salesDate?: string | null;
  /** 國家代碼（JP / TW / HK / US …）。 */
  country: string;
  /** 來源 id（jp-search / na-algolia / eu-solr / au-algolia / jp-xml …）。 */
  source: string;
  /** 完整 product code（8／9 字元，如 HACPAAAAA）：EU Solr
   *  product_code_txt（部分遊戲有）、JP XML InitialCode（全部有）。
   *  NA／AU 命中沒有此欄位；TW／HK／KR 清單的 softCode 不是 product code。 */
  productCode?: string | null;
  /** 日本搜尋 API 的 icode（product code 核心 5 碼，如 BDGEA）；
   *  跨區 join 用的 unique_id 約為 icode 前 4 碼，但推導規則尚未驗證，
   *  目前只記錄、不自動合併（見 DATA_NOTES.md §12.4）。 */
  icode?: string | null;
  /** 平台（完整來源才有：JP 搜尋 API 的 hard、EU Solr 的
   *  system_names_txt、NA／AU Algolia 的 platform／console；
   *  JP XML 與台港清單一律視為 Switch）。 */
  platform?: "Switch" | "Switch 2" | null;
  /** 遊戲類型（歸一化後的繁中逗號串，見 lib/genre.ts）：
   *  NA Algolia gameGenres[].code、EU Solr game_categories_txt、
   *  JP search.json genre、AU Algolia genre——四個官網來源都有類型
   *  （2026-12-06 實查）；台灣官方目錄沒有類型欄位。 */
  genre?: string | null;
  /** 項目種類：game＝遊戲本體才會進目錄；dlc／bundle／upgrade 由各來源
   *  的編號前綴（NA 7005／7007、EU nsuid_txt、JP id 含 "_"）判斷，
   *  規劃時跳過、只計數（見 planCatalogSync）。 */
  productKind?: "game" | "dlc" | "bundle" | "upgrade";
  /** 商店前端自帶的價格（已驗證，可當新遊戲即時價；見 DATA_NOTES.md §12.6）：
   *  - JP 搜尋 API：dprice＝下載版定價、pprice＝套裝定價、sprice＝特價、
   *    current_price＝現價，皆日圓整數；sale_flg 0／1。實測 BOTW 7,678
   *    與價格 API 一致；特價例 pprice 4,290 → current_price／sprice 2,574。
   *    無特價結束日欄位（saleEnd 永為 null，特價剩餘天數以價格 API 為準）。
   *  - NA Algolia eshopDetails：regularPrice／discountPrice／
   *    discountPriceEndTimestamp（特價結束 Unix 秒）／currency／
   *    isPurchasable／productType（TITLE／ADD_ON_CONTENT）。實測 MKW
   *    regularPrice 79.99 USD 與價格 API 一致。
   *  規則：只寫新遊戲的「本國價」（JP 搜尋→JP、NA Algolia→US）；每日更新
   *  仍以價格 API 為準，價格 API 查到該國價時會覆蓋這筆（見
   *  lib/catalog-sync.ts 第 5 步），兩者不一致時價格 API 勝出。 */
  storePrice?: {
    regularRaw: number | null;
    effectiveRaw: number | null;
    currency: string;
    /** 特價結束時間（ISO；NA 有，JP 無）。 */
    saleEnd?: string | null;
    /** 是否特價中。 */
    onSale?: boolean;
  } | null;
  /** EU Solr 參考價（只記錄、永不寫入 prices）：price_regular_f／
   *  price_lowest_f／price_discount_percentage_f，僅 /en/ locale（≈GB，GBP）。
   *  只能當參考價——每個 locale 只有一個價（無法給 EU 20 國逐國價），
   *  且有異常樣本：BOTW de 三欄皆 89.98（＝69.99＋19.99），與價格 API
   *  的 DE €69.99 不符；BOTW en regular 77.98（＝59.99＋17.99）。
   *  新遊戲同步時以價格 API 的 GB 價交叉驗證，差異記進
   *  reference_price_mismatches，價格 API 勝出（見 lib/catalog-sync.ts）。 */
  referencePrice?: {
    regularRaw: number | null;
    effectiveRaw: number | null;
    discountPct: number | null;
    currency: string;
  } | null;
  /** 人數（2026-12-04）：單機／鄰近主機／線上三段 min／max，null＝來源沒給。
   *  欄位對照（已實測，瑪利歐賽車世界＋星露谷）：
   *  - 單機 players_local_* ＝ JP `player` ＝ EU `players_from/to_system_i`
   *  - 鄰近主機 players_system_* ＝ JP `lplayer` ＝ EU `players_from/to_local_i`
   *  - 線上 players_online_* ＝ JP `nplayer` ＝ EU `players_from/to_online_i`
   *  注意 EU 的 local／system 命名跟直覺相反：system 才是單機（1 台主機，
   *  MKW 1~4＝TV 分割畫面）、local 是鄰近主機通訊（多台主機，MKW 2~8），
   *  以數字為準、不要以名字猜；JP 的 player／lplayer／nplayer 則與中文
   *  名稱一一對應（player＝單機、lplayer＝鄰近主機、nplayer＝線上）。 */
  players?: {
    localMin: number | null;
    localMax: number | null;
    systemMin: number | null;
    systemMax: number | null;
    onlineMin: number | null;
    onlineMax: number | null;
  } | null;
  /** 支援語言（2026-12-04）：JP lang 陣列原值（zh_TW／zh_CN 分開）；
   *  EU language_availability（單一逗號字串拆成的陣列，只有 "chinese"，
   *  分不開簡／繁）。 */
  languages?: string[] | null;
}

/** 單一來源的抓取結果（永遠有值，失敗也以 failed 回報、不拋錯）。 */
export interface CatalogSourceResult {
  source: string;
  country: string;
  entries: CatalogListEntry[];
  fetchedAt: string;
  status: "ok" | "partial" | "failed" | "pending";
  /** 失敗或部分失敗的原因（HTTP 狀態、逾時、解析異常…）。 */
  error?: string;
  /** 來源備註（筆數、覆蓋限制、停更日期…）。 */
  note?: string;
  /** 分頁進度（完整來源才有）：這次從第幾頁抓到第幾頁、下次從哪頁繼續、
   *  總共幾頁（total 未知時為 null）、是否已跑完一整輪。 */
  paging?: {
    startPage: number;
    nextPage: number | null;
    totalPages: number | null;
    done: boolean;
  };
}

export interface CatalogSourceDef {
  id: string;
  country: string;
  label: string;
  /** active：每日同步會呼叫；pending：來源未定／未驗證，不呼叫、只列在回報。 */
  status: "active" | "pending";
  /** pending 時寫明待補什麼（調查結果回來後照著補）。 */
  reason?: string;
  /** 全量抓取（小來源）；完整來源另有 fetchPaged（分頁窗口＋游標）。 */
  fetch: () => Promise<CatalogSourceResult>;
  fetchPaged?: (
    startPage: number,
    pageCount: number,
    extra?: FetchExtra
  ) => Promise<PagedFetchResult>;
}

/** fetchPaged 的額外輸入：目前只有 NA 逐款查詢用（缺 US 編號的遊戲清單，
 *  由 lib/catalog-sync.ts 在讀庫後傳入；不傳時 NA 只跑人氣帶）。 */
export interface FetchExtra {
  naTitleTargets?: NaTitleTarget[];
}

// ---------------------------------------------------------------------------
// 純函式：標題正規化 / 拉丁抽取 / slug（沿用 scripts/build-expanded-catalog.mjs，
// 與擴大目錄同一套規則，舊目錄的 slug 才能對得上）
// ---------------------------------------------------------------------------

/** 標題正規化：比對鍵用。先去掉 ™®©℠（NFKD 會把 ™ 展開成 "TM"，
 *  導致 "Mario Kart™ 8 Deluxe" 等第一方標題比對失敗，見
 *  data/region-sources-report.md §11），再 NFKD → 小寫 → 只留字母數字。 */
export function normalizeTitle(s: string | null | undefined): string {
  if (!s) return "";
  return String(s)
    .replace(/[™®©℠]/g, "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/** 從標題抽出拉丁字母部分作英文名；沒有拉丁字母回 null（呼叫端改用原文）。
 *  先看括號外的部分（例：「ゼルダの伝説 (ゼノブレイド3)」→ 括號是日文附註，
 *  應去掉）；括號外沒有拉丁字母時，再看括號內容
 *  （例：「ゼルダの伝説 (The Legend of Zelda)」→ 拉丁名在括號裡）。 */
export function extractLatin(title: string | null | undefined): string | null {
  if (!title) return null;
  const s = String(title).normalize("NFKD");
  const latinOnly = (str: string): string | null => {
    const latin = str
      .replace(/[^\x20-\x7E]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
    return /[A-Za-z]/.test(latin) ? latin : null;
  };
  const noParen = s.replace(/\([^)]*\)/g, " ");
  const fromNoParen = latinOnly(noParen);
  if (fromNoParen) return fromNoParen;
  for (const m of s.matchAll(/\(([^)]*)\)/g)) {
    const fromParen = latinOnly(m[1]);
    if (fromParen) return fromParen;
  }
  return null;
}

/** 英文名 → slug：小寫連字號、去標點；無英文名回 null（呼叫端用 game-<id>）。 */
export function slugify(en: string | null | undefined): string | null {
  if (!en) return null;
  const s = String(en)
    .normalize("NFKD")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
  return s || null;
}

/** slug 佔用時取唯一 slug：先試原 slug，再試 slug-<nsuid 末 6 碼>，再試 -2、-3…。 */
export function uniqueSlug(
  base: string,
  nsuid: string,
  taken: Set<string>
): string {
  if (!taken.has(base)) return base;
  const suffix = String(nsuid).slice(-6);
  const withId = `${base}-${suffix}`;
  if (!taken.has(withId)) return withId;
  let i = 2;
  while (taken.has(`${withId}-${i}`)) i++;
  return `${withId}-${i}`;
}

/** 疑似 DLC／追加內容的標題關鍵字：只列入 needs_review，不自動改 product_type。 */
const DLC_KEYWORDS =
  /dlc|追加|season\s*pass|季票|expansion|擴充|追加包|服裝| costume|DLCパック|追加コンテンツ/i;

export function looksLikeDlc(title: string | null | undefined): boolean {
  return title != null && DLC_KEYWORDS.test(title);
}

// ---------------------------------------------------------------------------
// 清單解析（純函式）：JP XML、台港 RSC payload
// ---------------------------------------------------------------------------

/** 解析日本 XML（https://www.nintendo.co.jp/data/software/xml/switch.xml）。
 *  欄位：TitleName / MakerName / SalesDate / SoftType / ScreenshotImgURL /
 *  LinkURL（/titles/<id> 即 JP 區 NSUID）。SoftType 只有 dl / pkg_dl，
 *  無法區分 DLC（見 planCatalogSync 的 needs_review）。 */
export function parseJpXml(xml: string): CatalogListEntry[] {
  const entries: CatalogListEntry[] = [];
  const seen = new Set<string>();
  const re = /<TitleInfo>([\s\S]*?)<\/TitleInfo>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const b = m[1];
    const get = (t: string): string =>
      b.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`))?.[1]?.trim() ?? "";
    const id = /\/titles\/(\d+)/.exec(get("LinkURL"))?.[1] ?? "";
    const title = get("TitleName");
    if (!id || !title || seen.has(id)) continue;
    seen.add(id);
    entries.push({
      titleId: id,
      title,
      maker: get("MakerName") || null,
      coverUrl: get("ScreenshotImgURL") || null,
      salesDate: get("SalesDate") || null,
      country: "JP",
      source: "jp-xml",
      // InitialCode 即完整 product code（如 HACA6EVA），是 product code
      // 的全量來源（搜尋 API 只有 icode 核心 5 碼）；XML 本身已停更，
      // 只當 product code 輔助，不當新遊戲來源。
      productCode: get("InitialCode") || null,
      platform: "Switch",
      productKind: "game",
    });
  }
  return entries;
}

/** 解析台港／韓國官方清單頁的 RSC payload（source 隨國家取 <cc>-list）。 */
export function parseTwHkRsc(text: string, country: string): CatalogListEntry[] {
  const source = `${country.toLowerCase()}-list`;
  const unescaped = text.replace(/\\"/g, '"');
  const byNsuid = new Map<string, CatalogListEntry>();
  for (const m of unescaped.matchAll(
    /"title":"([^"]{1,120})","nsuid":"(\d+)"/g
  )) {
    const nsuid = m[2];
    if (!byNsuid.has(nsuid)) {
      byNsuid.set(nsuid, {
        titleId: nsuid,
        title: m[1].trim(),
        country,
        source,
      });
    }
  }
  return [...byNsuid.values()];
}

// ---------------------------------------------------------------------------
// 完整來源解析（純函式）：NA Algolia、EU Solr、JP 搜尋 API、AU Algolia
//   欄位與篩選規則見 data/region-sources-report.md §1–§4；
//   探測腳本 scripts/probe-region-lists.mjs 與建置腳本
//   scripts/build-region-title-ids.mjs 已實測同一套規則。
//   DLC／升級包／組合包一律標 productKind、不進遊戲目錄。
// ---------------------------------------------------------------------------

type JsonRecord = Record<string, unknown>;
const asStr = (v: unknown): string => (typeof v === "string" ? v : String(v ?? ""));
const asStrArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => asStr(x)).filter(Boolean) : [];

/** NSUID 前綴 → 項目種類：7001 本體、7005 升級包、7007 DLC／組合包。 */
export function kindFromNsuid(nsuid: string): "game" | "dlc" | "bundle" | "upgrade" {
  if (nsuid.startsWith("7005")) return "upgrade";
  if (nsuid.startsWith("7007")) return "dlc";
  return "game";
}

/** NSUID 前綴 → DB product_type（寫庫用）：7005→dlc、7007→bundle，其餘→game。
 *  注意與 kindFromNsuid 的區別：kindFromNsuid 是來源端的「項目種類」
 *  （7005＝upgrade、7007＝dlc，僅用於過濾／計數、不寫 DB）；這裡是寫入
 *  games.product_type 用的值（DB 只有 game／dlc／bundle 三種，見
 *  scripts/import-tw-addons.mjs 的 productTypeOf）。TW/HK 清單不帶
 *  productKind（見 parseTwHkRsc），台灣獨佔的 7007 組合包若不經這裡
 *  守衛，會直接以 product_type=game 進庫（實例：tw-70070000030643
 *  「超級瑪利歐銀河 ＋ 超級瑪利歐銀河 ２」）；JP 路徑的來源已濾掉
 *  7005／7007，這裡是保險。 */
export function productTypeFromNsuid(nsuid: string): "game" | "dlc" | "bundle" {
  if (nsuid.startsWith("7005")) return "dlc";
  if (nsuid.startsWith("7007")) return "bundle";
  return "game";
}

function platformFromText(
  s: string | null | undefined
): "Switch" | "Switch 2" | null {
  if (!s) return null;
  if (/switch\s*2/i.test(s)) return "Switch 2";
  if (/switch/i.test(s)) return "Switch";
  return null;
}

/** NA Algolia 命中 → 條目（index store_all_products_en_us，約 37,632 筆，
 *  遊戲 36,745）。不加 productType filter（各地語言值不同會回 0 筆），
 *  客戶端以 nsuid 前綴篩。命中沒有 product code 欄位。 */
export function parseNaAlgoliaHits(hits: unknown[]): CatalogListEntry[] {
  const out: CatalogListEntry[] = [];
  const seen = new Set<string>();
  for (const h of hits as JsonRecord[]) {
    const nsuid = asStr(h?.nsuid);
    const title = asStr(h?.title).trim();
    if (!nsuid || !title || seen.has(nsuid)) continue;
    seen.add(nsuid);
    // eshopDetails.productType 可區分本體與 DLC（TITLE／ADD_ON_CONTENT）：
    // 曠野之息查詢首筆即為 ADD_ON_CONTENT（$9.99），nsuid 前綴未必能分。
    const details = (h?.eshopDetails ?? null) as JsonRecord | null;
    const productType = asStr(details?.productType);
    const kind =
      productType === "ADD_ON_CONTENT" ? "dlc" : kindFromNsuid(nsuid);
    // eshopDetails 價格（已驗證：MKW regularPrice 79.99 USD＝價格 API）。
    const regularRaw = parseRawNumber(details?.regularPrice);
    const discountRaw = parseRawNumber(details?.discountPrice);
    const currency = asStr(details?.currency) || "USD";
    // 封面：productImage 是 16:9 主視覺（1920×1080，已驗證），相對路徑需補
    // assets.nintendo.com 前綴；沒有時退回方形圖 productImageSquare。
    const productImage = asStr(h?.productImage);
    const coverUrl = productImage
      ? `https://assets.nintendo.com/image/upload/q_auto/f_auto/${productImage}`
      : asStr(h?.productImageSquare) || null;
    out.push({
      titleId: nsuid,
      title,
      country: "US",
      source: "na-algolia",
      platform: platformFromText(asStr(h?.platform)),
      // 類型（2026-12-06）：gameGenres[].code 歸一化成繁中固定分類
      // （例：PARTY,RACING → 競速,派對）；沒有時留 null。
      genre: normalizeGenreValue(
        ((h?.gameGenres ?? []) as { code?: unknown }[])
          .map((g) => asStr(g?.code))
          .filter(Boolean)
          .join(",")
      ),
      productKind: kind,
      coverUrl,
      storePrice:
        regularRaw != null || discountRaw != null
          ? {
              regularRaw: regularRaw ?? discountRaw,
              effectiveRaw: discountRaw ?? regularRaw,
              currency,
              saleEnd: parseSaleEnd(
                details?.discountPriceEndTimestamp ?? details?.discountPriceEnd
              ),
              onSale:
                discountRaw != null &&
                regularRaw != null &&
                discountRaw < regularRaw,
            }
          : null,
    });
  }
  return out;
}

/** 特價結束時間解析（Algolia discountPriceEndTimestamp：Unix 秒或毫秒；
 *  字串時先試數字、再試 Date.parse；解析失敗回 null）。 */
function parseSaleEnd(raw: unknown): string | null {
  if (raw == null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (Number.isFinite(n) && n > 0) {
    const ms = n > 1e12 ? n : n * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const d = new Date(String(raw));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** JP 人數範圍解析："1~4"／"1"／"1~40" → [min, max]；null／解析失敗 → [null, null]。
 *  JP 欄位是單元素陣列（如 ["1~4"]），取第一個元素。 */
export function parseJpPlayerRange(v: unknown): [number | null, number | null] {
  const raw = Array.isArray(v) ? v[0] : v;
  if (typeof raw !== "string") return [null, null];
  const m = raw.trim().match(/^(\d+)(?:\s*~\s*(\d+))?$/);
  if (!m) return [null, null];
  const min = Number(m[1]);
  const max = m[2] != null ? Number(m[2]) : min;
  return [min, max];
}

/** EU Solr 人數解析：from／to 兩個整數欄位 → [min, max]；任一缺失 → [null, null]。 */
function parseEuPlayerRange(
  from: unknown,
  to: unknown
): [number | null, number | null] {
  const f = typeof from === "number" ? from : null;
  const t = typeof to === "number" ? to : null;
  if (f == null || t == null) return [null, null];
  return [f, t];
}

/** 由人數三段判定是否多人：任一 max > 1 → true；全部已知 max 都是 1 → false；
 *  完全沒人數資料 → null（未知，不要猜）。 */
export function isMultiplayerFromPlayers(
  p: CatalogListEntry["players"]
): boolean | null {
  if (!p) return null;
  const maxes = [p.localMax, p.systemMax, p.onlineMax].filter(
    (x): x is number => x != null
  );
  if (maxes.length === 0) return null;
  return maxes.some((x) => x > 1);
}

/** 條目的人數／語言 → games 欄位值（planCatalogSync 新遊戲＋既有遊戲回填共用）。
 *  條目完全沒人數也沒語言資料時回 null（不要寫一列全 NULL 的回填）。
 *  - has_chinese_trad／simp：只有 JP 分得開（lang 含 zh_TW／zh_CN）；
 *    EU 的 "chinese" 分不開——有 "chinese" 時兩個都留 null（不猜），
 *    沒 "chinese" 時兩個都是 false（EU 清單是完整清單，沒列就是不支援）。
 *  - languages：JP 存 lang 陣列原值；EU 存 language_availability 拆開的陣列。
 *  - is_multiplayer：任一 max>1 → true；已知 max 全是 1 → false；沒人數資料 → null。 */
export function playersLangFromEntry(e: CatalogListEntry): {
  players_local_min: number | null;
  players_local_max: number | null;
  players_system_min: number | null;
  players_system_max: number | null;
  players_online_min: number | null;
  players_online_max: number | null;
  has_chinese_trad: boolean | null;
  has_chinese_simp: boolean | null;
  languages: string[] | null;
  players_lang_source: string;
  is_multiplayer: boolean | null;
} | null {
  const p = e.players ?? null;
  const langs = e.languages ?? null;
  const hasPlayers =
    p != null &&
    [p.localMin, p.localMax, p.systemMin, p.systemMax, p.onlineMin, p.onlineMax].some(
      (x) => x != null
    );
  const hasLangs = langs != null && langs.length > 0;
  if (!hasPlayers && !hasLangs) return null;
  let trad: boolean | null = null;
  let simp: boolean | null = null;
  if (e.source === "jp-search") {
    if (langs) {
      trad = langs.includes("zh_TW");
      simp = langs.includes("zh_CN");
    }
  } else if (e.source === "eu-solr") {
    if (langs) {
      // EU 清單完整：沒 "chinese" 就是不支援中文；有也分不開簡／繁，不猜。
      if (!langs.includes("chinese")) {
        trad = false;
        simp = false;
      }
    }
  }
  return {
    players_local_min: p?.localMin ?? null,
    players_local_max: p?.localMax ?? null,
    players_system_min: p?.systemMin ?? null,
    players_system_max: p?.systemMax ?? null,
    players_online_min: p?.onlineMin ?? null,
    players_online_max: p?.onlineMax ?? null,
    has_chinese_trad: trad,
    has_chinese_simp: simp,
    languages: langs,
    players_lang_source: e.source,
    is_multiplayer: isMultiplayerFromPlayers(p),
  };
}

/** EU Solr 文件 → 條目（/en/ GAME 有 nsuid 共 20,217 筆）。
 *  nsuid_txt 是陣列（常含 7001 本體＋7007 DLC），取 7001 者；
 *  system_names_txt 過濾 Switch／Switch 2（排除 Wii U／3DS／手機遊戲）；
 *  product_code_txt 只部分遊戲有（Switch 2 新作多無）。 */
export function parseEuSolrDocs(docs: unknown[]): CatalogListEntry[] {
  const out: CatalogListEntry[] = [];
  const seen = new Set<string>();
  for (const d of docs as JsonRecord[]) {
    const title = asStr(d?.title).trim();
    const systems = asStrArray(d?.system_names_txt);
    const platform =
      systems.find((s) => /Nintendo Switch 2/i.test(s)) != null
        ? "Switch 2"
        : systems.find((s) => /Nintendo Switch/i.test(s)) != null
          ? "Switch"
          : null;
    if (!title || !platform) continue;
    const nsuid = asStrArray(d?.nsuid_txt).find((n) => n.startsWith("7001"));
    if (!nsuid || seen.has(nsuid)) continue;
    seen.add(nsuid);
    const productCode =
      asStrArray(d?.product_code_txt).find((c) => /^HAC/i.test(c)) ?? null;
    const released = asStrArray(d?.dates_released_dts)[0] ?? null;
    // 參考價（只記錄、永不寫入 prices）：/en/ locale ≈ GB，幣別 GBP。
    // 星露谷 en 10.99＝GB £10.99、de 13.99＝DE €13.99，與價格 API 一致；
    // 但 BOTW de 三欄皆 89.98（與價格 API €69.99 不符），故需交叉驗證。
    const regularRaw = parseRawNumber(d?.price_regular_f);
    const lowestRaw = parseRawNumber(d?.price_lowest_f);
    // 人數（2026-12-04）：EU 的 local／system 命名跟直覺相反——
    // system 才是單機（MKW 1~4＝TV 分割畫面）、local 是鄰近主機通訊
    // （MKW 2~8），以數字為準（見 CatalogListEntry.players 註解）。
    const [localMin, localMax] = parseEuPlayerRange(
      d?.players_from_system_i,
      d?.players_to_system_i
    );
    const [systemMin, systemMax] = parseEuPlayerRange(
      d?.players_from_local_i,
      d?.players_to_local_i
    );
    const [onlineMin, onlineMax] = parseEuPlayerRange(
      d?.players_from_online_i,
      d?.players_to_online_i
    );
    // 語言：language_availability 是單元素陣列、內含逗號分隔字串
    // （"japanese, english, ..., chinese, ..."），拆成陣列；只有
    // "chinese"，分不開簡／繁（見 playersLangFromEntry）。
    const langRaw = asStrArray(d?.language_availability)[0] ?? "";
    const languages = langRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    out.push({
      titleId: nsuid,
      title,
      country: "GB",
      source: "eu-solr",
      productCode,
      platform,
      // 類型（2026-12-06）：game_categories_txt（小寫 slug，如
      // action,shooter）歸一化成繁中固定分類；沒有時留 null。
      genre: normalizeGenreValue(
        asStrArray(d?.game_categories_txt).join(",")
      ),
      salesDate: released ? released.slice(0, 10) : null,
      // 16:9 主視覺（本站卡片就是 16:9 框）；Solr 抓取時需列入 fl 欄位。
      coverUrl: asStr(d?.image_url_h16x9_s) || null,
      productKind: "game",
      players: {
        localMin,
        localMax,
        systemMin,
        systemMax,
        onlineMin,
        onlineMax,
      },
      languages: languages.length > 0 ? languages : null,
      referencePrice:
        regularRaw != null || lowestRaw != null
          ? {
              regularRaw: regularRaw ?? lowestRaw,
              effectiveRaw: lowestRaw ?? regularRaw,
              discountPct: parseRawNumber(d?.price_discount_percentage_f),
              currency: "GBP",
            }
          : null,
    });
  }
  return out;
}

/** JP 搜尋 API 項目 → 條目（search.json，total 約 29,995 筆 Switch 軟體）。
 *  過濾：nsuid 為空跳過（下架如健身環）、非 7001 開頭跳過、
 *  id 含 "_" 跳過（nintendeals noj 的非本體項目過濾規則）、
 *  hard 不是 1_HAC／05_BEE 跳過（非 Switch 軟體）。
 *  價格（已驗證：BOTW pprice／dprice／current_price 皆 7,678＝價格 API；
 *  特價例 pprice 4,290 → current_price／sprice 2,574、sale_flg=1；
 *  純 DLC pprice 為 null、dprice／current_price 199）：原價取下載版定價
 *  dprice（無則 pprice），現價取 current_price（無則 sprice／dprice／pprice）。
 *  無特價結束日欄位，saleEnd 永為 null。 */
export function parseJpSearchItems(items: unknown[]): CatalogListEntry[] {
  const out: CatalogListEntry[] = [];
  const seen = new Set<string>();
  for (const it of items as JsonRecord[]) {
    const nsuid = asStr(it?.nsuid);
    const title = asStr(it?.title).trim();
    if (!nsuid || !nsuid.startsWith("7001") || !title || seen.has(nsuid)) continue;
    if (typeof it?.id === "string" && it.id.includes("_")) continue;
    const hard = asStr(it?.hard);
    const platform =
      hard === "05_BEE" ? "Switch 2" : hard === "1_HAC" ? "Switch" : null;
    if (hard && !platform) continue;
    seen.add(nsuid);
    const dprice = parseRawNumber(it?.dprice);
    const pprice = parseRawNumber(it?.pprice);
    const sprice = parseRawNumber(it?.sprice);
    const current = parseRawNumber(it?.current_price);
    // iurl 是任天堂 CDN 圖片 hash（64 碼 hex）：封面＝
    // https://img-eshop.cdn.nintendo.net/i/<hash>.jpg（已驗證回 200 image/jpeg）。
    const iurl = asStr(it?.iurl);
    const coverUrl = /^[0-9a-f]{64}$/.test(iurl)
      ? `https://img-eshop.cdn.nintendo.net/i/${iurl}.jpg`
      : null;
    const regularRaw = dprice ?? pprice;
    const effectiveRaw = current ?? sprice ?? dprice ?? pprice;
    // 人數／語言（2026-12-04）：player＝單機、lplayer＝鄰近主機、
    // nplayer＝線上（皆為 ["1~4"] 形式的單元素陣列）；lang 陣列含
    // zh_TW／zh_CN（分得開簡／繁）。DLC 列這些欄位是 null（但 DLC
    // 已在上方被 7001 過濾掉，不會進來）。
    const [localMin, localMax] = parseJpPlayerRange(it?.player);
    const [systemMin, systemMax] = parseJpPlayerRange(it?.lplayer);
    const [onlineMin, onlineMax] = parseJpPlayerRange(it?.nplayer);
    const langs = asStrArray(it?.lang);
    out.push({
      titleId: nsuid,
      title,
      country: "JP",
      source: "jp-search",
      icode: asStr(it?.icode) || null,
      platform,
      // 類型（2026-12-06）：genre 是日文逗號串（如
      // アクション,アドベンチャー），歸一化成繁中固定分類；
      // DLC 列此欄是 null（但 DLC 已被 7001 過濾掉，不會進來）。
      genre: normalizeGenreValue(asStr(it?.genre)),
      salesDate: asStr(it?.sdate) || null,
      coverUrl,
      productKind: "game",
      players: {
        localMin,
        localMax,
        systemMin,
        systemMax,
        onlineMin,
        onlineMax,
      },
      languages: langs.length > 0 ? langs : null,
      storePrice:
        regularRaw != null || effectiveRaw != null
          ? {
              regularRaw: regularRaw ?? effectiveRaw,
              effectiveRaw: effectiveRaw ?? regularRaw,
              currency: "JPY",
              saleEnd: null,
              onSale:
                asStr(it?.sale_flg) === "1" ||
                (regularRaw != null &&
                  effectiveRaw != null &&
                  effectiveRaw < regularRaw),
            }
          : null,
    });
  }
  return out;
}

/** 價格數字解析（"7,678"／7678／null → number／null，與 lib/nintendo.ts
 *  的 parseRawValue 同義；本檔獨立編譯驗證用，故本地重寫一份）。 */
function parseRawNumber(raw: unknown): number | null {
  if (raw == null) return null;
  const n = Number(String(raw).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : null;
}

/** AU Algolia 命中 → 條目（index prod_games_and_products，1,707 筆精選子集）。
 *  只取 objectType=game 且 nsuid 為 7001 開頭者；命中帶 genre
 *  （2026-12-06 起四個來源都有類型，見 CatalogListEntry.genre）
 *  與 date_timestamp（Unix 秒）。 */
export function parseAuAlgoliaHits(hits: unknown[]): CatalogListEntry[] {
  const out: CatalogListEntry[] = [];
  const seen = new Set<string>();
  for (const h of hits as JsonRecord[]) {
    if (asStr(h?.objectType) !== "game") continue;
    const nsuid = asStr(h?.nsuid);
    const title = asStr(h?.title).trim();
    if (!nsuid || !title || seen.has(nsuid)) continue;
    seen.add(nsuid);
    const ts = typeof h?.date_timestamp === "number" ? h.date_timestamp : null;
    out.push({
      titleId: nsuid,
      title,
      country: "AU",
      source: "au-algolia",
      platform: platformFromText(asStr(h?.console)),
      // 類型（2026-12-06）：genre 是陣列（如 ["Action","Adventure"]），
      // asStr 會併成逗號串，再歸一化成繁中固定分類。
      genre: normalizeGenreValue(asStr(h?.genre)),
      salesDate: ts ? new Date(ts * 1000).toISOString().slice(0, 10) : null,
      productKind: kindFromNsuid(nsuid),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 抓取器（每區一個；失敗回 failed、不拋錯）
// ---------------------------------------------------------------------------

const FETCH_TIMEOUT_MS = 20_000;
const UA = "shawn-game-studio/1.0 (catalog sync)";

async function fetchTextRetry(
  url: string,
  attempts = 2
): Promise<{ ok: boolean; status: number; text: string }> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      const text = await res.text();
      return { ok: res.ok, status: res.status, text };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < attempts - 1) {
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      }
    }
  }
  throw lastError ?? new Error("fetch 失敗");
}

export const JP_XML_URL =
  "https://www.nintendo.co.jp/data/software/xml/switch.xml";

/** 日本官方 Switch 軟體清單（約 10,045 個 title ID；最新發售日約 2025-05-01，
 *  Switch 2 發售後的遊戲不在其中——這是目前最大的覆蓋缺口，見 pending 來源）。 */
export async function fetchJpXml(): Promise<CatalogSourceResult> {
  const fetchedAt = new Date().toISOString();
  try {
    const { ok, status, text } = await fetchTextRetry(JP_XML_URL);
    if (!ok) {
      return {
        source: "jp-xml",
        country: "JP",
        entries: [],
        fetchedAt,
        status: "failed",
        error: `日本 XML HTTP ${status}`,
      };
    }
    const entries = parseJpXml(text);
    return {
      source: "jp-xml",
      country: "JP",
      entries,
      fetchedAt,
      status: entries.length > 0 ? "ok" : "failed",
      error: entries.length === 0 ? "日本 XML 解析出 0 筆（格式可能已變）" : undefined,
      note: "約 10,045 筆；最新發售日約 2025-05-01，Switch 2 之後的新作不在其中",
    };
  } catch (err) {
    return {
      source: "jp-xml",
      country: "JP",
      entries: [],
      fetchedAt,
      status: "failed",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export const TW_LIST_URL = "https://www.nintendo.com/tw/software/switch/";
export const HK_LIST_URL = "https://www.nintendo.com/hk/software/switch/";

/** 台灣／香港官方軟體清單（Next.js 頁，RSC payload 含 title＋nsuid）。
 *  分頁 ?spage=N，每頁約 96 筆但多數是精選＋最新重複項；
 *  抓到「某一頁沒有新 nsuid」就停（沿用 map-tw-hk 腳本的停止規則）。
 *  上限 12 頁，避免對方改版成無限分頁時把 60 秒燒光。 */
export async function fetchTwHkList(
  country: "TW" | "HK"
): Promise<CatalogSourceResult> {
  const source = country === "TW" ? "tw-list" : "hk-list";
  const baseUrl = country === "TW" ? TW_LIST_URL : HK_LIST_URL;
  const fetchedAt = new Date().toISOString();
  const byNsuid = new Map<string, CatalogListEntry>();
  let pagesFetched = 0;
  let lastError: string | undefined;
  for (let page = 1; page <= 12; page++) {
    let res: { ok: boolean; status: number; text: string };
    try {
      res = await fetchTextRetry(`${baseUrl}?spage=${page}`);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      break;
    }
    pagesFetched++;
    if (!res.ok) {
      lastError = `清單 HTTP ${res.status}（${baseUrl}?spage=${page}）`;
      break;
    }
    const before = byNsuid.size;
    for (const e of parseTwHkRsc(res.text, country)) {
      if (!byNsuid.has(e.titleId)) byNsuid.set(e.titleId, e);
    }
    if (byNsuid.size === before) break; // 這頁沒有新 nsuid，後面只會重複
  }
  const entries = [...byNsuid.values()];
  return {
    source,
    country,
    entries,
    fetchedAt,
    status:
      entries.length > 0
        ? lastError
          ? "partial"
          : "ok"
        : "failed",
    error:
      entries.length === 0
        ? (lastError ?? "台港清單解析出 0 筆（格式可能已變）")
        : lastError,
    note: `分頁抓了 ${pagesFetched} 頁；清單僅含任天堂發行＋部分第三方精選（台灣約 166 款、香港約 176 款），不是 eShop 全部目錄`,
  };
}

/** 韓國官方軟體清單（單頁精選＋新作，僅約 13 個 nsuid 項目，
 *  無 ?spage= 分頁、不是完整目錄；見 region-sources-report.md §6）。 */
export const KR_LIST_URL = "https://www.nintendo.com/kr/software/switch/";

export async function fetchKrList(): Promise<CatalogSourceResult> {
  const fetchedAt = new Date().toISOString();
  try {
    const { ok, status, text } = await fetchTextRetry(KR_LIST_URL);
    if (!ok) {
      return {
        source: "kr-list",
        country: "KR",
        entries: [],
        fetchedAt,
        status: "failed",
        error: `韓國清單 HTTP ${status}`,
      };
    }
    const entries = parseTwHkRsc(text, "KR");
    return {
      source: "kr-list",
      country: "KR",
      entries,
      fetchedAt,
      status: entries.length > 0 ? "ok" : "failed",
      error: entries.length === 0 ? "韓國清單解析出 0 筆" : undefined,
      note: "單頁精選＋新作約 13 筆，不是完整目錄；KR 完整來源仍缺",
    };
  } catch (err) {
    return {
      source: "kr-list",
      country: "KR",
      entries: [],
      fetchedAt,
      status: "failed",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// ---------------------------------------------------------------------------
// 完整來源：分頁抓取（NA Algolia／EU Solr／JP 搜尋 API／AU Algolia）
//   完整清單太大（EU 21 頁、JP 約 300 頁），單次 60 秒執行裝不下
//   「全量」——所以用游標分片：每次只抓一個窗口（startPage＋pageCount），
//   游標存在 sync_state 表（見 supabase/migrations/20261117_catalog_sync_state.sql），
//   下次從上次停的地方繼續；跑完一輪游標歸零。每日 4 支 sync cron
//   各推進一個窗口（JP 約 300 頁是瓶頸，見 DATA_NOTES.md §12.3）。
//   單頁失敗就停在該頁（游標不前進，下次重試）、已抓到的照常用。
//   NA／AU 不再是「頁」：Algolia offset 分頁上限 1,000 筆（見下方 NA／AU
//   段落），窗口單位改為「切片（unit）」——NA 是人氣排名帶＋逐款標題
//   查詢，AU 是發售年份切片；游標即單位編號，語義見各來源註解。
// ---------------------------------------------------------------------------

export interface PagedFetchResult {
  source: string;
  country: string;
  entries: CatalogListEntry[];
  /** 下次從第幾頁繼續（null＝已跑完一輪）；失敗時停在失敗那頁。 */
  nextPage: number | null;
  totalPages: number | null;
  done: boolean;
  error?: string;
}

/** 單次執行每來源最多抓幾個窗口單位（預設窗口；?pages= 可調）。
 *  EU 21 頁一輪、JP 約 300 頁需 3 次；NA／AU 的單位見下方（NA 一輪約
 *  18 個人氣帶＋數百個標題批次，AU 一輪 14 個年份切片）。 */
export const PAGE_CAP: Record<string, number> = {
  // 每輪抓的單位數要小到一次同步能在 Vercel Hobby 60 秒上限內跑完
  // （抓＋比對＋寫庫＋查價），否則整輪被砍、游標永遠不前進、
  // 封面與上市日期永遠補不上（2026-11-18 前就是這樣：JP 100 頁／輪跑不完）。
  // NA 壓到 5：一個標題批次是 40 次查詢（約 3.5 秒），5 個單位上限
  // 約 200 款查詢 ≈ 17 秒；人氣帶單位只有 1 次查詢，更輕。
  "na-algolia": 5,
  "eu-solr": 10,
  "jp-search": 20,
  "au-algolia": 5,
};

/** 外國編號分組展開（2026-11-24 外國價格匯入計畫 §1.4 實測證實：
 *  一個美國號可在美洲 8 國查到價、一個英國號可在歐洲 20 國查到價，
 *  跨組查價全 not_found；分組表沿用 scripts/build-region-title-ids.mjs）。
 *  只展開錨點國（US／GB 來源的 upsert）；TW／HK／KR／AU 來源不展開
 *  （台港號是獨立編號空間；AU 號即 EU 號，已被 GB 展開覆蓋）。 */
export const NA_EXPANSION_COUNTRIES = ["US", "CA", "MX", "BR", "CL", "CO", "AR", "PE"];
export const EU_EXPANSION_COUNTRIES = [
  "GB", "IE", "DE", "FR", "ES", "IT", "NL", "BE", "AT", "CH",
  "PT", "PL", "CZ", "DK", "FI", "SE", "NO", "AU", "NZ", "ZA",
];
/** 錨點國 → 展開後國家清單（只含 US／GB 兩個錨點）。 */
export const REGION_ID_EXPANSION: Record<string, string[]> = {
  US: NA_EXPANSION_COUNTRIES,
  GB: EU_EXPANSION_COUNTRIES,
};
/** 外國價格國家集合（美洲 8 國＋歐洲 20 國）：寫入端 verified 合約用——
 *  這些國家的「新匯入」價格一律先標 verified=false（見 lib/catalog-sync.ts
 *  與 app/api/refresh/route.ts）；TW／HK／JP／KR 維持已確認。 */
export const FOREIGN_PRICE_COUNTRIES = new Set<string>([
  ...NA_EXPANSION_COUNTRIES,
  ...EU_EXPANSION_COUNTRIES,
]);
/** 外國匯入來源（NA Algolia／EU Solr）：prices.verified 欄位未建時暫緩
 *  （見 planCatalogSync 的 foreignImportEnabled 守衛）。 */
export const FOREIGN_IMPORT_SOURCES = ["na-algolia", "eu-solr"];

/** 分頁抓取的小型並行池（保持頁面順序；單頁失敗即停、回傳已抓到的部分）。 */
async function fetchPagesInPool<T>(
  pages: number[],
  worker: (page: number) => Promise<T>,
  concurrency: number
): Promise<{ results: Map<number, T>; failedPage: number | null; error?: string }> {
  const results = new Map<number, T>();
  let failedPage: number | null = null;
  let failedError: string | undefined;
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, pages.length) }, async () => {
    while (next < pages.length && failedPage == null) {
      const page = pages[next++];
      try {
        results.set(page, await worker(page));
      } catch (err) {
        if (failedPage == null) {
          failedPage = page;
          failedError = err instanceof Error ? err.message : String(err);
        }
      }
    }
  });
  await Promise.all(runners);
  return { results, failedPage, error: failedError };
}

// NA Algolia：nintendo.com 官網商店前端自己的搜尋後端。
// app／key 是官網前端內嵌的「公開 search key」（不是使用者憑證，
// 同值已在 scripts/probe-region-lists.mjs；任天堂輪換 key 時抓取失敗、
// 其他來源照常，屆時從官網前端重新取得並更新此處或環境變數）。
const NA_ALGOLIA_APP = "U3B6GR4UA3";
const NA_ALGOLIA_KEY =
  process.env.NA_ALGOLIA_API_KEY ?? "a29c6927638bfd8cee23993e51e721c9";
// AU Algolia：nintendo.com/au 官網首頁 RSC payload 內嵌的公開 search key。
const AU_ALGOLIA_APP = "FMW57F6ERV";
const AU_ALGOLIA_KEY =
  process.env.AU_ALGOLIA_API_KEY ?? "c8e4e9f60190ef785d167da77ba0b4fe";
const EU_PAGE_SIZE = 1000;
const JP_PAGE_SIZE = 100; // limit 上限未實測超過 150，用 100 保守值

/** Algolia 搜尋請求（params 是 URL-encoded 查詢字串：query／hitsPerPage／
 *  facetFilters／numericFilters 任選；不帶 page——offset 分頁有 1,000 筆
 *  上限，page × hitsPerPage ≥ 1,000 時回空，NA／AU 不再用它）。
 *  探測實測：250–400ms 節流下數百次請求無 429；每請求前停 200ms，
 *  逐款查詢並行度壓在 4（2026-11-24 實測 60 次查詢、4 並行、約 12 次／秒，
 *  全數 200、無 429）。 */
async function algoliaQuery(
  app: string,
  key: string,
  index: string,
  params: string
): Promise<{ hits: unknown[]; nbHits: number }> {
  await new Promise((r) => setTimeout(r, 200));
  const res = await fetch(`https://${app}-dsn.algolia.net/1/indexes/${index}/query`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Algolia-Application-Id": app,
      "X-Algolia-API-Key": key,
    },
    body: JSON.stringify({ params }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Algolia ${index} HTTP ${res.status}（${params.slice(0, 80)}）`);
  const data = (await res.json()) as { hits?: unknown[]; nbHits?: number };
  return { hits: data?.hits ?? [], nbHits: data?.nbHits ?? 0 };
}

async function fetchPagedSource(
  source: string,
  country: string,
  pageSize: number,
  startPage: number,
  pageCount: number,
  fetchPage: (page: number) => Promise<{ entries: CatalogListEntry[]; total: number }>
): Promise<PagedFetchResult> {
  const pages = Array.from({ length: pageCount }, (_, i) => startPage + i);
  const { results, failedPage, error } = await fetchPagesInPool(
    pages,
    fetchPage,
    source.includes("algolia") ? 2 : 4
  );
  const entries: CatalogListEntry[] = [];
  let total: number | null = null;
  let lastOk = startPage - 1;
  for (const page of pages) {
    const r = results.get(page);
    if (!r) break;
    entries.push(...r.entries);
    if (total == null) total = r.total;
    lastOk = page;
  }
  const totalPages = total != null ? Math.max(1, Math.ceil(total / pageSize)) : null;
  const done = totalPages != null && lastOk + 1 >= totalPages;
  return {
    source,
    country,
    entries,
    nextPage: failedPage ?? (done ? null : lastOk + 1),
    totalPages,
    done,
    error,
  };
}

// ---------------------------------------------------------------------------
// NA Algolia：offset 分頁上限 1,000 筆的繞法（2026-11-24 實測，見任務回報）
//   舊作法：空查詢＋offset 分頁（page 0..37），但 page ≥ 10（offset ≥ 1,000）
//   永遠回空——每輪都在重抓第 0 頁的 1,000 筆，nbHits 37,800 只是假象；
//   這很可能就是 game_region_ids 的 US 編號至今只有 31 款的原因。
//   實測排除的作法：/browse（search key 回 403 Method not allowed）、
//   facet 切分（最便宜的價格帶 × 評級仍有 6,580 筆／格，再拆要 6 維、
//   數百切片）、其他排名（trendingRank 與 popularityRank 並集只到 17,331 筆）。
//   新作法＝兩段式「單位（unit）」列舉，游標即單位編號：
//   (1) 單位 0–17：popularityRank 數值帶，每帶 1,000 名，實測 912–991 筆，
//       18 帶共 16,998 筆（人氣排名只覆蓋前約 17,500 名，長尾沒有排名）。
//       排名會浮動，帶邊界的記錄可能在兩輪間換帶、當輪漏查，下輪補回。
//   (2) 單位 18 起：逐款標題查詢（DB 驅動：lib/catalog-sync.ts 傳入的
//       targets——缺 US 編號的遊戲，slug 排序）。每款 query=<標題>、
//       hitsPerPage=10，只收「正規化標題完全相等」的第一筆命中
//       （normalizeTitle，與 planCatalogSync 同規則），其餘命中一律不收——
//       寧可漏查，不可錯掛編號。實測 20 款知名遊戲 20/20 命中；
//       Edition 後綴款（標題多「– Nintendo Switch 2 Edition …」）因標題
//       不完全相等會漏查，留給人氣帶或第二階段進口處理。
//   單位總數 totalUnits ＝ 18 ＋ ceil(缺編號遊戲數 / NA_TITLE_BATCH_SIZE)；
//   缺編號清單會縮水（編號補上後退出清單），游標若超出新總數視為跑完
//   一輪、下次從頭（漏掉的下輪補回，冪等安全）。
//   舊游標遷移：舊 totalPages＝38 是 offset 頁數；舊游標若停在 ≥18 頁
//   （offset 幻影區），新語義會誤讀為「標題批次」、跳過人氣帶 0–17——
//   lib/catalog-sync.ts 在組窗口時偵測到就歸零重跑（見該處註解）。
// ---------------------------------------------------------------------------
/** 人氣排名帶數：popularityRank 1–18,000，每帶 1,000 名。 */
export const NA_RANK_BAND_COUNT = 18;
/** 一個標題批次查幾款（40 款約 3.5 秒，4 並行、每請求前停 200ms）。 */
export const NA_TITLE_BATCH_SIZE = 40;

/** 逐款查詢的目標（一款缺 US 編號的遊戲；由 lib/catalog-sync.ts 產生）。 */
export interface NaTitleTarget {
  slug: string;
  /** 查詢用標題（title_en 優先，無則 title_zh；須含拉丁字母，見同步端）。 */
  title: string;
}

/** 逐款查詢一款：query=<標題>，只收正規化標題完全相等的命中，否則回 null。 */
async function algoliaTitleLookup(title: string): Promise<unknown | null> {
  const want = normalizeTitle(title);
  if (!want) return null;
  const { hits } = await algoliaQuery(
    NA_ALGOLIA_APP,
    NA_ALGOLIA_KEY,
    "store_all_products_en_us",
    `query=${encodeURIComponent(title)}&hitsPerPage=10`
  );
  return (
    (hits as JsonRecord[]).find(
      (h) => asStr(h?.nsuid) && normalizeTitle(asStr(h?.title)) === want
    ) ?? null
  );
}

/** 一個標題批次：每款 1 次查詢（4 並行）；單款失敗只跳過該款，不中斷整批。 */
async function fetchNaTitleBatch(targets: NaTitleTarget[]): Promise<CatalogListEntry[]> {
  const out: CatalogListEntry[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < targets.length; i += 4) {
    const slice = targets.slice(i, i + 4);
    const results = await Promise.all(
      slice.map(async (t) => {
        try {
          return await algoliaTitleLookup(t.title);
        } catch {
          return null;
        }
      })
    );
    for (const hit of results) {
      if (!hit) continue;
      for (const e of parseNaAlgoliaHits([hit])) {
        if (!seen.has(e.titleId)) {
          seen.add(e.titleId);
          out.push(e);
        }
      }
    }
  }
  return out;
}

/** NA Algolia 單位抓取：startUnit 起抓 unitCount 個單位（人氣帶＋標題批次）。
 *  無 targets 時只跑人氣帶（totalUnits＝18；標題批次需 DB 清單才能跑）。 */
export async function fetchNaAlgoliaPages(
  startUnit: number,
  unitCount: number,
  targets?: NaTitleTarget[]
): Promise<PagedFetchResult> {
  const titleUnits = targets ? Math.ceil(targets.length / NA_TITLE_BATCH_SIZE) : 0;
  const totalUnits = NA_RANK_BAND_COUNT + titleUnits;
  const entries: CatalogListEntry[] = [];
  const seen = new Set<string>();
  let error: string | undefined;
  let lastOk = startUnit - 1;
  if (startUnit >= totalUnits) {
    return {
      source: "na-algolia",
      country: "US",
      entries,
      nextPage: null,
      totalPages: totalUnits,
      done: true,
    };
  }
  for (
    let unit = startUnit;
    unit < Math.min(startUnit + unitCount, totalUnits);
    unit++
  ) {
    try {
      let unitEntries: CatalogListEntry[];
      if (unit < NA_RANK_BAND_COUNT) {
        const lo = unit * 1000;
        const hi = (unit + 1) * 1000;
        const { hits, nbHits } = await algoliaQuery(
          NA_ALGOLIA_APP,
          NA_ALGOLIA_KEY,
          "store_all_products_en_us",
          `query=&hitsPerPage=1000&numericFilters=popularityRank%3E${lo}%2CpopularityRank%3C%3D${hi}`
        );
        if (nbHits > 1000) {
          error = `人氣帶 ${lo + 1}–${hi} 有 ${nbHits} 筆、超過單頁 1000 筆上限（已截斷，請拆帶）`;
        }
        unitEntries = parseNaAlgoliaHits(hits);
      } else {
        const batch = (targets ?? []).slice(
          (unit - NA_RANK_BAND_COUNT) * NA_TITLE_BATCH_SIZE,
          (unit - NA_RANK_BAND_COUNT + 1) * NA_TITLE_BATCH_SIZE
        );
        unitEntries = await fetchNaTitleBatch(batch);
      }
      for (const e of unitEntries) {
        if (!seen.has(e.titleId)) {
          seen.add(e.titleId);
          entries.push(e);
        }
      }
      lastOk = unit;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      break;
    }
  }
  const done = lastOk + 1 >= totalUnits;
  return {
    source: "na-algolia",
    country: "US",
    entries,
    nextPage: done ? null : lastOk + 1,
    totalPages: totalUnits,
    done,
    error,
  };
}

/** EU Solr 分頁：/en/ select，fq=type:GAME＋nsuid_txt:*，rows=1000。
 *  fl 含人數三段（players_from/to_*_i）、語言（language_availability）
 *  與類型（game_categories_txt，2026-12-06），供 parseEuSolrDocs 解析。 */
export async function fetchEuSolrPages(
  startPage: number,
  pageCount: number
): Promise<PagedFetchResult> {
  return fetchPagedSource("eu-solr", "GB", EU_PAGE_SIZE, startPage, pageCount, async (page) => {
    const url =
      `https://search.nintendo-europe.com/en/select?q=*&fq=type%3AGAME` +
      `&fq=nsuid_txt%3A*&rows=${EU_PAGE_SIZE}&start=${page * EU_PAGE_SIZE}` +
      `&wt=json&fl=title,nsuid_txt,product_code_txt,system_names_txt,dates_released_dts,image_url_h16x9_s,players_from_local_i,players_to_local_i,players_from_system_i,players_to_system_i,players_from_online_i,players_to_online_i,language_availability,game_categories_txt`;
    const { ok, status, text } = await fetchTextRetry(url);
    if (!ok) throw new Error(`EU Solr HTTP ${status}（start=${page * EU_PAGE_SIZE}）`);
    const data = JSON.parse(text) as {
      response?: { numFound?: number; docs?: unknown[] };
    };
    return {
      entries: parseEuSolrDocs(data?.response?.docs ?? []),
      total: data?.response?.numFound ?? 0,
    };
  });
}

/** JP 搜尋 API 分頁：search.json，空查詢、不加 opt_hard（一次取 Switch 1＋2），
 *  limit=100。total 約 29,995 筆，約 300 頁。 */
export async function fetchJpSearchPages(
  startPage: number,
  pageCount: number
): Promise<PagedFetchResult> {
  return fetchPagedSource("jp-search", "JP", JP_PAGE_SIZE, startPage, pageCount, async (page) => {
    const url =
      `https://search.nintendo.jp/nintendo_soft/search.json` +
      `?q=&limit=${JP_PAGE_SIZE}&page=${page + 1}`;
    const { ok, status, text } = await fetchTextRetry(url);
    if (!ok) throw new Error(`JP 搜尋 API HTTP ${status}（page=${page + 1}）`);
    const data = JSON.parse(text) as {
      result?: { total?: number; items?: unknown[] };
    };
    return {
      entries: parseJpSearchItems(data?.result?.items ?? []),
      total: data?.result?.total ?? 0,
    };
  });
}

// ---------------------------------------------------------------------------
// AU Algolia：同樣有 offset 1,000 筆上限（2026-11-24 實測：page=1 回
// nbHits 0；總量 1,713 筆，舊作法只拿到前 1,000 筆）。AU 索引沒有任何
// facet（facets=* 回空），但 date_timestamp 是 Unix 秒、numericFilters
// 可用：按發售年份切片，每年最多 343 筆（2024 年），全在單頁上限內。
// 14 個單位：2015 年前、2015–2026、2027 年後（2027+ 有 28 筆預購）。
// 缺 date_timestamp 的記錄共 2 筆（1,713−1,711），無法用任何過濾條件
// 選出、offset 也搆不到——目前無解，先記在這裡；佔 AU 總量 0.1%，
// 且很可能本就無 nsuid（parseAuAlgoliaHits 會跳過無 nsuid 者）。
// 舊游標（totalPages＝2）對應的單位 0–1 只是年份切片 0–1，重抓冪等
// 安全，不需遷移處理。
// ---------------------------------------------------------------------------
/** AU 年份切片：{ label, lo, hi }（Unix 秒，lo／hi 為 null 表不設下／上限）。 */
export const AU_YEAR_SLICES: { label: string; lo: number | null; hi: number | null }[] = (() => {
  const slices: { label: string; lo: number | null; hi: number | null }[] = [
    { label: "pre-2015", lo: null, hi: Date.UTC(2015, 0, 1) / 1000 },
  ];
  for (let y = 2015; y <= 2026; y++) {
    slices.push({
      label: String(y),
      lo: Date.UTC(y, 0, 1) / 1000,
      hi: Date.UTC(y + 1, 0, 1) / 1000,
    });
  }
  slices.push({ label: "2027+", lo: Date.UTC(2027, 0, 1) / 1000, hi: null });
  return slices;
})();

/** AU Algolia 單位抓取：startUnit 起抓 unitCount 個年份切片（每片 1 次查詢）。 */
export async function fetchAuAlgoliaPages(
  startUnit: number,
  unitCount: number
): Promise<PagedFetchResult> {
  const totalUnits = AU_YEAR_SLICES.length;
  const entries: CatalogListEntry[] = [];
  const seen = new Set<string>();
  let error: string | undefined;
  let lastOk = startUnit - 1;
  if (startUnit >= totalUnits) {
    return {
      source: "au-algolia",
      country: "AU",
      entries,
      nextPage: null,
      totalPages: totalUnits,
      done: true,
    };
  }
  for (
    let unit = startUnit;
    unit < Math.min(startUnit + unitCount, totalUnits);
    unit++
  ) {
    try {
      const slice = AU_YEAR_SLICES[unit];
      const filters: string[] = [];
      if (slice.lo != null) filters.push(`date_timestamp%3E%3D${slice.lo}`);
      if (slice.hi != null) filters.push(`date_timestamp%3C${slice.hi}`);
      const { hits, nbHits } = await algoliaQuery(
        AU_ALGOLIA_APP,
        AU_ALGOLIA_KEY,
        "prod_games_and_products",
        `query=&hitsPerPage=1000${filters.length ? `&numericFilters=${filters.join("%2C")}` : ""}`
      );
      if (nbHits > 1000) {
        error = `AU 年份切片 ${slice.label} 有 ${nbHits} 筆、超過單頁 1000 筆上限（已截斷，請拆片）`;
      }
      for (const e of parseAuAlgoliaHits(hits)) {
        if (!seen.has(e.titleId)) {
          seen.add(e.titleId);
          entries.push(e);
        }
      }
      lastOk = unit;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      break;
    }
  }
  const done = lastOk + 1 >= totalUnits;
  return {
    source: "au-algolia",
    country: "AU",
    entries,
    nextPage: done ? null : lastOk + 1,
    totalPages: totalUnits,
    done,
    error,
  };
}

/** 分頁來源調度：sourceId → 該窗口的抓取結果（小來源不用分頁，走全量）。 */
export async function fetchSourcePages(
  sourceId: string,
  startPage: number,
  pageCount: number
): Promise<PagedFetchResult> {
  switch (sourceId) {
    case "na-algolia":
      return fetchNaAlgoliaPages(startPage, pageCount);
    case "eu-solr":
      return fetchEuSolrPages(startPage, pageCount);
    case "jp-search":
      return fetchJpSearchPages(startPage, pageCount);
    case "au-algolia":
      return fetchAuAlgoliaPages(startPage, pageCount);
    default:
      throw new Error(`來源 ${sourceId} 不支援分頁抓取（小來源請走全量 fetch）`);
  }
}

/** 分頁來源一覽（需要 sync_state 游標的來源）。 */
export const PAGED_SOURCES = ["na-algolia", "eu-solr", "jp-search", "au-algolia"];

/** 分頁抓取結果 → 來源結果（供 fetchCatalogLists 與預設 fetch 共用）。 */
export function toSourceResult(p: PagedFetchResult): CatalogSourceResult {
  return {
    source: p.source,
    country: p.country,
    entries: p.entries,
    fetchedAt: new Date().toISOString(),
    status: p.entries.length > 0 ? (p.error ? "partial" : "ok") : "failed",
    error: p.error ?? (p.entries.length === 0 ? "分頁抓取回 0 筆" : undefined),
    paging: {
      startPage: 0,
      nextPage: p.nextPage,
      totalPages: p.totalPages,
      done: p.done,
    },
  };
}

// ---------------------------------------------------------------------------
// 來源註冊表：來源可插拔的唯一入口。
//   - 每日同步只跑 status = "active" 的來源（fetchCatalogLists）。
//   - pending 來源：調查結果還沒回來、或端點還沒驗證；回報時列出，
//     讓人知道「這區還沒自動化、為什麼」。調查結果一到：
//     把 fetch 實作補上、status 改 active 即可，不用改路由與排程。
// ---------------------------------------------------------------------------

export const CATALOG_SOURCES: CatalogSourceDef[] = [
  {
    id: "jp-search",
    country: "JP",
    label: "日本官網搜尋 API（主來源，約 29,995 筆，含 Switch 2）",
    status: "active",
    fetch: () => fetchSourcePages("jp-search", 0, PAGE_CAP["jp-search"]).then(toSourceResult),
    fetchPaged: (startPage, pageCount) => fetchJpSearchPages(startPage, pageCount),
  },
  {
    id: "na-algolia",
    country: "US",
    label: "美洲 Algolia（主來源，約 37,800 筆：人氣排名帶 18 切片＋逐款標題查詢）",
    status: "active",
    fetch: () => fetchSourcePages("na-algolia", 0, PAGE_CAP["na-algolia"]).then(toSourceResult),
    fetchPaged: (startPage, pageCount, extra) =>
      fetchNaAlgoliaPages(startPage, pageCount, extra?.naTitleTargets),
  },
  {
    id: "eu-solr",
    country: "GB",
    label: "歐洲 Solr（主來源，GAME 有 nsuid 共 20,217 筆）",
    status: "active",
    fetch: () => fetchSourcePages("eu-solr", 0, PAGE_CAP["eu-solr"]).then(toSourceResult),
    fetchPaged: (startPage, pageCount) => fetchEuSolrPages(startPage, pageCount),
  },
  {
    id: "au-algolia",
    country: "AU",
    label: "澳洲 Algolia（精選子集 1,713 筆，發售年份 14 切片）",
    status: "active",
    fetch: () => fetchSourcePages("au-algolia", 0, PAGE_CAP["au-algolia"]).then(toSourceResult),
    fetchPaged: (startPage, pageCount) => fetchAuAlgoliaPages(startPage, pageCount),
  },
  {
    id: "jp-xml",
    country: "JP",
    label: "日本官方 Switch 軟體清單（XML，已停更，僅當 product code 輔助）",
    status: "active",
    fetch: fetchJpXml,
  },
  {
    id: "tw-list",
    country: "TW",
    label: "台灣官方軟體清單（RSC payload，精選約 166 款）",
    status: "active",
    fetch: () => fetchTwHkList("TW"),
  },
  {
    id: "hk-list",
    country: "HK",
    label: "香港官方軟體清單（RSC payload，精選約 176 款）",
    status: "active",
    fetch: () => fetchTwHkList("HK"),
  },
  {
    id: "kr-list",
    country: "KR",
    label: "韓國官方軟體清單（單頁精選約 13 筆，非完整目錄）",
    status: "active",
    fetch: fetchKrList,
  },
  {
    id: "hk-json",
    country: "HK",
    label: "香港軟體清單 JSON（舊端點）",
    status: "pending",
    reason:
      "內容約停在 2022-06 且偏舊，已被 tw-list／hk-list 取代；僅在新清單失效時才考慮作備援，不列入每日同步",
    fetch: async () => ({
      source: "hk-json",
      country: "HK",
      entries: [],
      fetchedAt: new Date().toISOString(),
      status: "pending",
      error: "來源未啟用：內容停在 2022-06，見 DATA_NOTES.md §10.2",
    }),
  },
  {
    id: "weekly-articles",
    country: "TW",
    label: "港台每週新作文章（107 篇，內文自帶 title＋nsuid）",
    status: "pending",
    reason:
      "新遊戲台港編號的主要來源，但要逐篇爬 107 篇文章，單次同步 60 秒內跑不完；目前仍由 scripts/harvest-weekly-articles.mjs 在外部跑、再經 seed-region-ids.mjs 灌對照表。待找到輕量索引端點（或把文章爬取拆成多天輪轉）再接入",
    fetch: async () => ({
      source: "weekly-articles",
      country: "TW",
      entries: [],
      fetchedAt: new Date().toISOString(),
      status: "pending",
      error: "來源未啟用：107 篇逐篇爬取超出單次 60 秒預算，見 DATA_NOTES.md §12.5",
    }),
  },
  {
    id: "sg-my-th",
    country: "SG",
    label: "新加坡／馬來西亞／泰國（無官方清單來源）",
    status: "pending",
    reason:
      "eShop 存在、價格 API 支援這三國幣別，但編號體系不明、無官方清單入口（nintendo.com 無商店前端、ec.nintendo.com/SG 404、價格 API 掃描零個 onsale）；對照表目前不含這三國，待找到 SG 清單或掃描到在售編號再補。不要以 US／EU 編號硬填（實測皆 not_found），見 region-sources-report.md §7",
    fetch: async () => ({
      source: "sg-my-th",
      country: "SG",
      entries: [],
      fetchedAt: new Date().toISOString(),
      status: "pending",
      error: "來源未啟用：SG／MY／TH 無官方清單入口",
    }),
  },
];

/** 抓全部 active 來源（並行；單一來源失敗不影響其他來源）。
 *  分頁來源（NA／EU／JP／AU）可帶 pageWindows 指定窗口
 *  （{ startPage, pageCount }；預設從第 0 單位抓 PAGE_CAP 個單位）；
 *  小來源（JP XML、台港、韓國）每次全量抓，不用窗口。
 *  extra.naTitleTargets 傳給 NA 逐款查詢（不傳時 NA 只跑人氣帶）。
 *  回傳含 paging（nextPage／totalPages／done），呼叫端據此推進游標。 */
export async function fetchCatalogLists(
  onlyIds?: string[],
  pageWindows?: Record<string, { startPage: number; pageCount: number }>,
  extra?: FetchExtra
): Promise<CatalogSourceResult[]> {
  const wanted = CATALOG_SOURCES.filter(
    (s) => s.status === "active" && (!onlyIds || onlyIds.includes(s.id))
  );
  const results = await Promise.all(
    wanted.map(async (s) => {
      try {
        if (s.fetchPaged) {
          const window = pageWindows?.[s.id] ?? {
            startPage: 0,
            pageCount: PAGE_CAP[s.id] ?? 10,
          };
          const paged = await s.fetchPaged(window.startPage, window.pageCount, extra);
          return {
            ...toSourceResult(paged),
            paging: {
              startPage: window.startPage,
              nextPage: paged.nextPage,
              totalPages: paged.totalPages,
              done: paged.done,
            },
          };
        }
        return await s.fetch();
      } catch (err) {
        return {
          source: s.id,
          country: s.country,
          entries: [],
          fetchedAt: new Date().toISOString(),
          status: "failed" as const,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    })
  );
  return results;
}

/** pending 來源一覽（供回報與文件對照：哪些區還沒自動化、為什麼）。 */
export function pendingCatalogSources(): {
  id: string;
  country: string;
  label: string;
  reason: string;
}[] {
  return CATALOG_SOURCES.filter((s) => s.status === "pending").map((s) => ({
    id: s.id,
    country: s.country,
    label: s.label,
    reason: s.reason ?? "",
  }));
}

// ---------------------------------------------------------------------------
// 比對與計畫（純函式）：清單條目 → 新遊戲／補編號／補 title_id
// ---------------------------------------------------------------------------

export interface ExistingGameLite {
  id: string;
  slug: string;
  title_id: string | null;
  title_zh: string;
  title_en: string;
  cover_url: string | null;
  /** 歷史低價（台幣；目錄同步不用，/api/refresh 讀庫時共用此型別）。 */
  historical_low_twd?: number | null;
  /** 上市日期（YYYY-MM-DD；目錄同步讀取用，寫入時只補空值）。 */
  release_date?: string | null;
  /** 可查價國家數（games.price_countries；目錄同步步驟 2 讀取時有欄位才帶，
   *  供 §4e-2 全量重算比對用；缺欄位時為 undefined）。 */
  price_countries?: number | null;
  /** 人數／語言資料來源（2026-12-04）：null＝尚未填過人數／語言，
   *  回填時以此判斷該遊戲需不需要補（見 planCatalogSync 的
   *  maybeFillExistingPlayersLang）。 */
  players_lang_source?: string | null;
  /** 遊戲類型（歸一化後的繁中逗號串，見 lib/genre.ts；null＝尚未填過，
   *  回填時以此判斷該遊戲需不需要補，見 maybeFillExistingGenre）。 */
  genre?: string | null;
}

export interface ExistingRegionId {
  game_id: string;
  country: string;
  title_id: string;
}

export interface NewGameRow {
  slug: string;
  title_zh: string;
  title_en: string;
  genre: string | null;
  publisher: string | null;
  platform: string;
  product_type: string;
  has_demo: number;
  cover_url: string;
  youtube_id: null;
  /** JP 區 NSUID；TW/HK-only 新遊戲為 null（等 JP 清單出現再補）。 */
  title_id: string | null;
  /** 上市日期（YYYY-MM-DD）：來源條目的 salesDate（JP 搜尋 API sdate、
   *  EU Solr dates_released_dts、JP XML SalesDate、AU Algolia date_timestamp；
   *  TW/HK 清單沒有）；沒有時為 null，等回填腳本或日後來源補。 */
  release_date: string | null;
  /** 人數／語言（2026-12-04）：來源條目的人數／語言（見 playersLangFromEntry），
   *  沒有時全部為 null（新遊戲進庫時若來源沒給就留空，等回填腳本補）。
   *  注意：upsert by slug 會整列寫入，欄位未建時（migration 未跑）呼叫端
   *  要先把這 11 個欄位拿掉（見 lib/catalog-sync.ts 4a 的守衛）。 */
  players_local_min: number | null;
  players_local_max: number | null;
  players_system_min: number | null;
  players_system_max: number | null;
  players_online_min: number | null;
  players_online_max: number | null;
  has_chinese_trad: boolean | null;
  has_chinese_simp: boolean | null;
  languages: string[] | null;
  players_lang_source: string | null;
  is_multiplayer: boolean | null;
  is_manual: false;
}

export interface RegionIdUpsert {
  /** 已在庫的遊戲用 id；新遊戲用 slug（寫庫後再對 id）。 */
  gameId: string | null;
  gameSlug: string;
  country: string;
  title_id: string;
  source: string;
}

export interface CatalogSyncPlan {
  newGames: NewGameRow[];
  regionIdUpserts: RegionIdUpsert[];
  /** 已在庫、title_id 目前為 null 的遊戲，補上 JP 清單找到的編號。 */
  titleIdFills: { gameId: string; slug: string; title_id: string }[];
  /** 已在庫、cover_url 目前為 null 的遊戲，補上 JP 清單的封面。 */
  coverFills: { gameId: string; slug: string; cover_url: string }[];
  /** 已在庫、release_date 目前為 null 的遊戲，補上來源條目的發售日。
   *  只在為空時寫（寫庫時有 .is("release_date", null) 守衛，絕不覆蓋已有值）。 */
  releaseDateFills: { gameId: string; slug: string; release_date: string }[];
  /** 已在庫、players_lang_source 目前為 null（尚未填過人數／語言）的遊戲，
   *  補上來源條目的人數／語言（2026-12-04）。只在為空時寫（寫庫時有
   *  .is("players_lang_source", null) 守衛，絕不覆蓋已有值；回填腳本寫過的
   *  遊戲也不會被同步蓋掉）。 */
  playersLangFills: {
    gameId: string;
    slug: string;
    players_local_min: number | null;
    players_local_max: number | null;
    players_system_min: number | null;
    players_system_max: number | null;
    players_online_min: number | null;
    players_online_max: number | null;
    has_chinese_trad: boolean | null;
    has_chinese_simp: boolean | null;
    languages: string[] | null;
    players_lang_source: string;
    is_multiplayer: boolean | null;
  }[];
  /** 已在庫、genre 目前為 null（尚未填過類型）的遊戲，補上來源條目的
   *  類型（2026-12-06）。只在為空時寫（寫庫時有 .is("genre", null)
   *  守衛，絕不覆蓋已有值；回填腳本寫過的遊戲也不會被同步蓋掉）。
   *  條目的 genre 在解析時已歸一化成繁中固定分類（見 lib/genre.ts）。 */
  genreFills: { gameId: string; slug: string; genre: string }[];
  /** 需人工看一眼的項目（標題撞名、疑似 DLC 等）：不自動寫入、不擋同步。 */
  needsReview: { slug: string; title: string; reason: string }[];
  /** 衝突（同名不同編號等）：本次跳過、只記錄。 */
  conflicts: string[];
  /** 新遊戲自帶的商店前端價（JP 搜尋 API／NA Algolia，已驗證與價格 API
   *  一致；見 §12.6）：同步時先寫入當新遊戲即時價，價格 API 查到該國價
   *  時覆蓋它（價格 API 為準）。 */
  storefrontPrices: {
    gameSlug: string;
    title: string;
    country: string;
    regularRaw: number | null;
    effectiveRaw: number | null;
    currency: string;
    saleEnd: string | null;
    onSale: boolean;
    source: string;
  }[];
  /** 新遊戲的 EU Solr 參考價（只記錄、永不寫入 prices）：同步時以價格 API
   *  的 GB 價交叉驗證，差異記進回報的 reference_price_mismatches。 */
  referencePrices: {
    gameSlug: string;
    title: string;
    country: string;
    regularRaw: number | null;
    effectiveRaw: number | null;
    discountPct: number | null;
    currency: string;
    source: string;
  }[];
  stats: {
    listEntries: number;
    matchedByTitleId: number;
    matchedByRegionId: number;
    matchedByTitle: number;
    /** 佔位列排除後才成功掛上的標題比對數（外國匯入計畫 §3.1）。 */
    matchedByTitlePlaceholderResolved: number;
    /** 外國匯入暫緩時跳過的 NA／EU 條目數（prices.verified 欄位未建，見
     *  planCatalogSync 的 foreignImportEnabled 守衛；migration 跑完自動恢復）。 */
    skippedForeignPaused: number;
    newFromJp: number;
    newFromNonJp: number;
    titleIdFills: number;
    coverFills: number;
    /** 類型回填列入數（2026-12-06）：本次計畫裡 genreFills 的筆數。 */
    genreFills: number;
    /** 非遊戲項目（DLC／組合包／升級包）跳過數：只計數、不進目錄。 */
    skippedNonGame: number;
  };
}

/**
 * 比對鍵（優先順序，決定性、與擴大目錄同一套規則；30,000 款規模重估見
 * DATA_NOTES.md §12.4——跨語言標題比對在大規模下失效率高，編號 diff
 * 才是主力，標題比對只是跨區合併的輔助）：
 *
 *   0. 分區 NSUID diff（主力）：每區清單用自己的 NSUID 對自己的索引
 *      （JP 對 games.title_id、NA 對 game_region_ids 的 US 列、EU 對 GB 列…）。
 *      已在庫 → 什麼都不做；不在庫 → 候選新遊戲。30,000 款下絕大多數
 *      條目走這條路，不需要標題比對。
 *   1. title_id（NSUID，分區）：JP 條目對 games.title_id；
 *      TW/HK 條目對 game_region_ids（country, title_id）。
 *      編號命中即同一款遊戲，不看標題。
 *   1b. 跨區編號碰撞守衛：某編號已在他區對照表出現（例如 JP 編號恰好等於
 *      某遊戲的 TW 編號），但標題對不上 → 不建新遊戲、不自動合併，
 *      列入 needs_review（可能是同一款遊戲、也可能只是數字撞號）。
 *   2. 標題正規化（normalizeTitle）：先去 ™®©℠ 再 NFKD（否則 "Mario Kart™
 *      8 Deluxe" 會比對失敗，見 region-sources-report.md §11），去掉
 *      標點／空白／大小寫差異後比對 games.title_zh 與 title_en。
 *      只在「唯一命中」時採用；命中 0 款 → 新遊戲；命中 ≥2 款 → 撞名，
 *      列 needs_review、不自動合併。佔位列（slug tw-/hk-<nsuid> 且 title_id
 *      為 null）不參與比對：排除後恰好剩 1 款真列即掛上；全是佔位列或
 *      剩 ≥2 款真列都列 needs_review（見 resolveTitleMatch，外國匯入計畫 §3.1）。
 *      限制（大規模下更明顯）：片假名標題對不上中文／英文標題
 *      （例：マリオカートワールド vs 瑪利歐賽車世界／Mario Kart World），
 *      這類跨語言合併目前無自動解，只能靠 product code（見下）。
 *   3. product code（unique_id，中間 4 碼）：目前「只記錄、不自動合併」。
 *      供應：JP 搜尋 API 的 icode（全部有）、JP XML 的 InitialCode（全部有）、
 *      EU Solr 的 product_code_txt（部分有）；NA／AU 命中沒有、TW／HK／KR
 *      的 softCode 不是 product code。推導規則（完整碼第 4–7 字元＝icode
 *      前 4 碼）尚未以實例驗證，驗證通過後才能當跨區合併鍵（見 §12.4 開放問題）。
 *
 * 新遊戲進庫時：
 *   - 能自動填：slug（拉丁 slug 或 game-<title_id>／tw-<nsuid>）、
 *     title_zh（TW/HK 標題優先，否則該區原文標題）、title_en
 *     （標題的拉丁部分，無則沿用原文）、title_id（JP 條目才有；
 *     NA／EU 條目掛 game_region_ids，不填 games.title_id）、
 *     publisher（JP XML 的 MakerName；其他來源沒有 → null）、
 *     cover_url（JP XML 的 ScreenshotImgURL；其他來源用佔位圖）、
 *     platform（完整來源的 hard／system_names／console；JP XML 與台港
 *     清單一律視為 Switch）、genre（條目的 genre，2026-12-06 起四個
 *     官網來源都有類型，解析時已歸一化成繁中固定分類）、
 *     release_date（條目的 salesDate：JP 搜尋 API sdate、EU Solr
 *     dates_released_dts、JP XML SalesDate、AU Algolia date_timestamp；
 *     TW/HK 清單沒有 → null，等回填腳本或日後來源補）、
 *     product_type（NSUID 前綴定：7005→dlc、7007→bundle，其餘→game，
 *     見 productTypeFromNsuid；TW/HK 清單不帶 productKind，全靠這裡守衛）、
 *     has_demo = 0。
 *   - 填不了（留 null，等人工或日後來源補）：youtube_id、中文名
 *     （台港清單只覆蓋約 342 款，其餘新遊戲的 title_zh
 *     是日文／英文原文）、publisher（除 JP XML 外沒有來源）、封面
 *     （除 JP XML 外沒有來源，新遊戲多半是佔位圖）。
 *   - DLC／組合包／升級包：完整來源用編號前綴區分（NA 7005／7007、
 *     EU nsuid_txt 取 7001、JP id 含 "_" 過濾），直接跳過、不進目錄，
 *     只計入 stats.skippedNonGame；JP XML 的 SoftType 仍無法區分，
 *     標題含 DLC 關鍵字的另列入 needs_review。
 */
/**
 * 分組展開（純函式；外國匯入計畫 §3 步驟 2）：把錨點國的對照編號展開成
 * 整組國家的對照列（US → 美洲 8 國、GB → 歐洲 20 國，同一個 title_id）。
 * 只展開錨點國：TW／HK／KR／AU 來源的 upsert 原樣通過。
 *
 * 去重與衝突：
 *   - 同一 (game, country) 已有相同 title_id 的列（既有對照表或本次計畫
 *     裡的另一筆）→ 只留一筆，不重複寫入。
 *   - 展開列與既有對照表同一 (game_id, country) 的編號不同 → 跳過該列、
 *     記一筆 conflicts（不覆蓋既有編號）。新遊戲（gameId 為 null）的展開
 *     列沒有既有對照可比，直接通過（寫庫時以 slug 對上新遊戲 id）。
 * 呼叫端（runCatalogSync）在 plan 產出後、寫庫前呼叫一次。
 */
export function expandRegionIdUpserts(
  upserts: RegionIdUpsert[],
  existingRegionIds: ExistingRegionId[]
): { upserts: RegionIdUpsert[]; conflicts: string[] } {
  const existingByGameCountry = new Map<string, string>();
  for (const r of existingRegionIds) {
    existingByGameCountry.set(
      `${r.game_id}|${r.country.toUpperCase()}`,
      String(r.title_id)
    );
  }
  const conflicts: string[] = [];
  const out: RegionIdUpsert[] = [];
  const seen = new Map<string, string>(); // `${gameKey}|${country}` → title_id
  const gameKey = (u: RegionIdUpsert) => u.gameId ?? `slug:${u.gameSlug}`;
  const pushRow = (u: RegionIdUpsert): void => {
    const key = `${gameKey(u)}|${u.country.toUpperCase()}`;
    const prev = seen.get(key);
    if (prev != null) {
      if (prev === String(u.title_id)) return; // 同編號重複，留一筆
      conflicts.push(
        `${u.gameSlug} 的 ${u.country} 編號衝突：${prev} 與 ${u.title_id} 不同，已跳過後者`
      );
      return;
    }
    if (u.gameId) {
      const existing = existingByGameCountry.get(
        `${u.gameId}|${u.country.toUpperCase()}`
      );
      if (existing != null && existing !== String(u.title_id)) {
        conflicts.push(
          `${u.gameSlug} 的 ${u.country} 編號衝突：既有 ${existing}、展開 ${u.title_id}，已跳過展開列`
        );
        return;
      }
    }
    seen.set(key, String(u.title_id));
    out.push(u);
  };
  for (const u of upserts) {
    const group = REGION_ID_EXPANSION[u.country.toUpperCase()];
    if (!group) {
      pushRow(u);
      continue;
    }
    for (const country of group) {
      pushRow({ ...u, country });
    }
  }
  return { upserts: out, conflicts };
}

export function planCatalogSync(
  existingGames: ExistingGameLite[],
  existingRegionIds: ExistingRegionId[],
  sourceResults: CatalogSourceResult[],
  opts: { foreignImportEnabled?: boolean } = {}
): CatalogSyncPlan {
  // 外國匯入守衛（2026-11-24 外國價格匯入）：prices.verified 欄位未建時，
  // NA／EU 條目一律暫緩（不掛編號、不建新遊戲），等 shawn 跑完
  // price-verified-migration-20261124.sql 後自動恢復。原因：未確認價格
  // 必須帶 verified=false 寫入，欄位不存在時寫入會報 42703；且 cron
  // 每天自動跑同步，不守衛就會在 migration 之前把外國編號偷偷寫進庫、
  // 刷新再以「已確認」寫出未驗證的價格。守衛關閉時 NA／EU 游標也不推進
  // （見 lib/catalog-sync.ts 4d），窗口下次重跑，不會漏掉。
  // 預設 true：純函式驗算與本機 dry-run 直接跑完整路徑。
  const foreignImportEnabled = opts.foreignImportEnabled !== false;
  const byTitleId = new Map<string, ExistingGameLite>();
  const byNormTitle = new Map<string, ExistingGameLite[]>();
  const takenSlugs = new Set<string>();
  for (const g of existingGames) {
    takenSlugs.add(g.slug);
    if (g.title_id) byTitleId.set(String(g.title_id), g);
    for (const t of [g.title_zh, g.title_en]) {
      const n = normalizeTitle(t);
      if (!n) continue;
      const list = byNormTitle.get(n) ?? [];
      if (!list.includes(g)) list.push(g);
      byNormTitle.set(n, list);
    }
  }
  const regionIndex = new Map<string, string>(); // `${country}|${titleId}` → game_id
  for (const r of existingRegionIds) {
    regionIndex.set(`${r.country.toUpperCase()}|${String(r.title_id)}`, r.game_id);
  }
  // 跨區編號索引：titleId（不分國家）→ game_id。同一數字編號若已在他區
  // 對照表出現，JP 條目不能直接當新遊戲建檔（可能是同一款遊戲、也可能
  // 只是不同區的編號撞號），一律進 needs_review、由人工確認。
  const regionTitleIdToGameId = new Map<string, string>();
  for (const r of existingRegionIds) {
    const key = String(r.title_id);
    if (!regionTitleIdToGameId.has(key)) regionTitleIdToGameId.set(key, r.game_id);
  }
  const gameById = new Map(existingGames.map((g) => [g.id, g]));

  const plan: CatalogSyncPlan = {
    newGames: [],
    regionIdUpserts: [],
    titleIdFills: [],
    coverFills: [],
    releaseDateFills: [],
    playersLangFills: [],
    genreFills: [],
    needsReview: [],
    conflicts: [],
    storefrontPrices: [],
    referencePrices: [],
    stats: {
      listEntries: 0,
      matchedByTitleId: 0,
      matchedByRegionId: 0,
      matchedByTitle: 0,
      matchedByTitlePlaceholderResolved: 0,
      skippedForeignPaused: 0,
      newFromJp: 0,
      newFromNonJp: 0,
      titleIdFills: 0,
      coverFills: 0,
      genreFills: 0,
      skippedNonGame: 0,
    },
  };

  /** 新遊戲候選列的人數／語言：來源條目有資料且該列還沒帶資料時才填
   *  （JP 候選列已帶 JP 資料時，後到的 EU 條目不覆蓋——JP 的語言分得開簡／繁，
   *  比 EU 的 "chinese" 好）。 */
  const fillNewRowPlayersLang = (row: NewGameRow, e: CatalogListEntry) => {
    if (row.players_lang_source != null) return;
    const pl = playersLangFromEntry(e);
    if (!pl) return;
    row.players_local_min = pl.players_local_min;
    row.players_local_max = pl.players_local_max;
    row.players_system_min = pl.players_system_min;
    row.players_system_max = pl.players_system_max;
    row.players_online_min = pl.players_online_min;
    row.players_online_max = pl.players_online_max;
    row.has_chinese_trad = pl.has_chinese_trad;
    row.has_chinese_simp = pl.has_chinese_simp;
    row.languages = pl.languages;
    row.players_lang_source = pl.players_lang_source;
    row.is_multiplayer = pl.is_multiplayer;
  };
  /** 已在庫遊戲的人數／語言回填：該遊戲 players_lang_source 為 null
   *  （尚未填過）且條目有資料時，才列入 playersLangFills；寫庫時另有
   *  .is("players_lang_source", null) 守衛（回填腳本先寫過的不會被蓋掉）。 */
  const maybeFillExistingPlayersLang = (
    g: ExistingGameLite,
    e: CatalogListEntry
  ) => {
    if (g.players_lang_source != null) return;
    const pl = playersLangFromEntry(e);
    if (!pl) return;
    // 同一遊戲在同一輪可能被多個條目命中（JP＋EU）：先列入的勝出，
    // 後到的跳過（JP 先跑，語言分得開，優先）。
    if (plan.playersLangFills.some((f) => f.gameId === g.id)) return;
    plan.playersLangFills.push({ gameId: g.id, slug: g.slug, ...pl });
  };
  /** 已在庫遊戲的類型回填（2026-12-06）：該遊戲 genre 為 null
   *  （尚未填過）且條目有歸一化後的類型時，才列入 genreFills；寫庫時
   *  另有 .is("genre", null) 守衛（回填腳本先寫過的不會被同步蓋掉）。
   *  同一遊戲在同一輪可能被多個條目命中（JP＋NA＋EU）：先列入的勝出，
   *  後到的跳過（JP 先跑；NA 的類型覆蓋最全，JP 沒有時 NA 再補——
   *  但同一輪裡先到的條目已經列入時，後到的不再覆蓋）。 */
  const maybeFillExistingGenre = (
    g: ExistingGameLite,
    e: CatalogListEntry
  ) => {
    if (g.genre != null && g.genre !== "") return;
    if (!e.genre) return;
    if (plan.genreFills.some((f) => f.gameId === g.id)) return;
    plan.genreFills.push({ gameId: g.id, slug: g.slug, genre: e.genre });
    plan.stats.genreFills++;
  };

  // JP 新遊戲候選：key = JP title_id（寫庫後要把 TW/HK 編號掛上去）。
  const jpCandidates = new Map<string, NewGameRow>();
  const candidateByNormTitle = new Map<string, NewGameRow[]>();
  /** 全部「本次新建」遊戲的正規化標題索引（JP 候選＋TW-only 新遊戲皆登記，
   *  否則同一款的另一區條目會誤建成第二款重複遊戲）。 */
  const pendingByNorm = new Map<string, NewGameRow[]>();
  const indexPendingTitle = (row: NewGameRow) => {
    for (const t of [row.title_zh, row.title_en]) {
      const n = normalizeTitle(t);
      if (!n) continue;
      const list = pendingByNorm.get(n) ?? [];
      if (!list.includes(row)) list.push(row);
      pendingByNorm.set(n, list);
    }
  };
  /** 把候選遊戲的一個標題寫進 JP 候選索引（TW/HK 中文標題掛上來時也要補，
   *  否則同一款的另一區條目會誤建成重複遊戲）。 */
  const indexCandidateTitle = (row: NewGameRow) => {
    for (const t of [row.title_zh, row.title_en]) {
      const n = normalizeTitle(t);
      if (!n) continue;
      const list = candidateByNormTitle.get(n) ?? [];
      if (!list.includes(row)) list.push(row);
      candidateByNormTitle.set(n, list);
    }
    indexPendingTitle(row);
  };
  const registerCandidate = (row: NewGameRow, jpTitleId: string) => {
    jpCandidates.set(jpTitleId, row);
    indexCandidateTitle(row);
  };
  /** 佔位列（外國匯入計畫 §3.1）：slug 為 tw-<nsuid>／hk-<nsuid>、
   *  title_id 為 null 的未命名列。佔位列與已命名列常共用同一個正規化標題，
   *  是標題比對假撞名的主因（NA 樣本 47.5%），比對時直接忽略。 */
  const isPlaceholderGame = (g: ExistingGameLite): boolean =>
    g.title_id == null && /^(tw|hk)-[0-9]/.test(g.slug);
  /**
   * 佔位列感知的標題比對（外國匯入計畫 §3.1），取代舊的 uniqueNormMatch：
   *   - 同名命中裡恰好剩 1 款「真列」（非佔位列）→ 掛到那一款；
   *   - 剩 0 款真列（全是佔位列）→ kind "none"，呼叫端列 needsReview、
   *     等每週 ingest 合併佔位列，不自動建新遊戲；
   *   - 剩 ≥2 款真列 → kind "collision"，真撞名，列 needsReview、不自動合併。
   * 候選遊戲（本次新建的 JP 候選）的規則不變：與真列同時命中即撞名。
   * excludedPlaceholders 供統計與 needsReview 原因加註用。
   */
  type TitleMatch =
    | {
        kind: "game";
        game: ExistingGameLite;
        excludedPlaceholders: number;
      }
    | {
        kind: "candidate";
        candidate: NewGameRow;
        excludedPlaceholders: number;
      }
    | {
        kind: "collision";
        realGames: number;
        placeholders: number;
        candidates: number;
      }
    | { kind: "none"; placeholders: number };
  const resolveTitleMatch = (norm: string): TitleMatch => {
    const all = byNormTitle.get(norm) ?? [];
    const realGames = all.filter((g) => !isPlaceholderGame(g));
    const placeholders = all.length - realGames.length;
    const cands = candidateByNormTitle.get(norm) ?? [];
    if (realGames.length === 1 && cands.length === 0)
      return { kind: "game", game: realGames[0], excludedPlaceholders: placeholders };
    if (realGames.length === 0 && cands.length === 1)
      return { kind: "candidate", candidate: cands[0], excludedPlaceholders: placeholders };
    if (realGames.length === 0 && cands.length === 0)
      return { kind: "none", placeholders };
    return {
      kind: "collision",
      realGames: realGames.length,
      placeholders,
      candidates: cands.length,
    };
  };

  const jpResults = sourceResults.filter((r) => r.country === "JP");
  const otherResults = sourceResults.filter((r) => r.country !== "JP");
  const allEntries: CatalogListEntry[] = [];
  for (const r of [...jpResults, ...otherResults]) {
    plan.stats.listEntries += r.entries.length;
    for (const e of r.entries) {
      // 非遊戲項目（DLC／組合包／升級包）不進遊戲目錄，只計數。
      if (e.productKind && e.productKind !== "game") {
        plan.stats.skippedNonGame++;
        continue;
      }
      allEntries.push(e);
    }
  }

  // ---- 第 1 步：JP 條目（先跑：建立新遊戲候選，TW/HK 條目才能掛上去）----
  const jpEntries = allEntries.filter((e) => e.country === "JP");
  const seenJp = new Set<string>();
  for (const e of jpEntries) {
    if (seenJp.has(e.titleId)) continue;
    seenJp.add(e.titleId);
    const existing = byTitleId.get(e.titleId);
    if (existing) {
      plan.stats.matchedByTitleId++;
      maybeFillExistingPlayersLang(existing, e);
      maybeFillExistingGenre(existing, e);
      if (
        (!existing.cover_url ||
          existing.cover_url === "/covers/placeholder.svg") &&
        e.coverUrl
      ) {
        plan.coverFills.push({
          gameId: existing.id,
          slug: existing.slug,
          cover_url: e.coverUrl,
        });
      }
      if (!existing.release_date && e.salesDate) {
        plan.releaseDateFills.push({
          gameId: existing.id,
          slug: existing.slug,
          release_date: e.salesDate,
        });
      }
      continue;
    }
    // 編號對不到：標題唯一命中且該遊戲 title_id 為空 → 補編號（例如先以
    // TW/HK-only 進庫的 Switch 2 遊戲，JP 清單出現後回填）。
    // 但若此 JP 編號已在他區對照表屬於另一款遊戲，標題命中也不可信，
    // 一律跳過、列衝突（不同區的數字編號可能撞號）。
    const norm = normalizeTitle(e.title);
    const match = resolveTitleMatch(norm);
    const regionOwnerId = regionTitleIdToGameId.get(e.titleId);
    if (match.kind === "game") {
      const g = match.game;
      if (match.excludedPlaceholders > 0) {
        plan.stats.matchedByTitlePlaceholderResolved++;
      }
      if (regionOwnerId && regionOwnerId !== g.id) {
        plan.conflicts.push(
          `JP ${e.titleId}「${e.title}」標題對到 ${g.slug}，但此編號已在他區對照表屬於 ${gameById.get(regionOwnerId)?.slug ?? regionOwnerId}，未合併（可能是編號撞號）`
        );
        continue;
      }
      if (!g.release_date && e.salesDate) {
        plan.releaseDateFills.push({
          gameId: g.id,
          slug: g.slug,
          release_date: e.salesDate,
        });
      }
      if (!g.title_id) {
        plan.titleIdFills.push({ gameId: g.id, slug: g.slug, title_id: e.titleId });
        maybeFillExistingPlayersLang(g, e);
        maybeFillExistingGenre(g, e);
        if (
          (!g.cover_url || g.cover_url === "/covers/placeholder.svg") &&
          e.coverUrl
        ) {
          plan.coverFills.push({ gameId: g.id, slug: g.slug, cover_url: e.coverUrl });
        }
        continue;
      }
      plan.conflicts.push(
        `JP ${e.titleId}「${e.title}」標題對到已有編號 ${g.title_id} 的 ${g.slug}，未合併（可能是同名不同版本）`
      );
      continue;
    }
    if (match.kind === "candidate") {
      plan.conflicts.push(
        `JP ${e.titleId}「${e.title}」標題撞名（已有同名候選），未建新遊戲`
      );
      continue;
    }
    if (
      match.kind === "collision" ||
      (match.kind === "none" && match.placeholders > 0)
    ) {
      // 真撞名（≥2 款真列）或全是佔位列：不填編號、不建新遊戲，
      // 列 needsReview（佔位列等每週 ingest 合併、真撞名等人工判）。
      const excluded = match.placeholders;
      plan.needsReview.push({
        slug: "",
        title: e.title,
        reason:
          match.kind === "collision"
            ? `JP 編號 ${e.titleId} 的標題撞名（${match.realGames} 款真列同名${excluded > 0 ? `，已排除 ${excluded} 筆佔位列` : ""}），未填編號、未建新遊戲，待人工確認是哪一款`
            : `JP 編號 ${e.titleId} 的標題只對到佔位列（已排除 ${excluded} 筆佔位列），未填編號、未建新遊戲，等每週 ingest 合併佔位列後再對`,
      });
      continue;
    }
    // 此 JP 編號已在他區對照表出現（例如先以 TW/HK-only 進庫的遊戲，
    // 其 TW 編號恰好與 JP 編號同號）：可能是同一款遊戲、也可能只是
    // 不同區的數字編號撞號，標題語言不同又無法自動確認——不建新遊戲，
    // 列入 needs_review 待人工確認，避免目錄出現重複遊戲。
    if (regionOwnerId) {
      const owner = gameById.get(regionOwnerId);
      plan.needsReview.push({
        slug: owner?.slug ?? "",
        title: e.title,
        reason: `JP 編號 ${e.titleId} 已在他區對照表出現（${owner?.slug ?? regionOwnerId} 的某國編號），疑似同一款遊戲但標題無法自動對上，未建新遊戲，待人工確認是否合併`,
      });
      continue;
    }
    const latin = extractLatin(e.title);
    const base = slugify(latin) ?? `game-${e.titleId}`;
    const slug = uniqueSlug(base, e.titleId, takenSlugs);
    takenSlugs.add(slug);
    const pl = playersLangFromEntry(e);
    const row: NewGameRow = {
      slug,
      title_zh: e.title,
      title_en: latin ?? e.title,
      genre: e.genre ?? null,
      publisher: e.maker ?? null,
      platform: e.platform ?? "Switch",
      product_type: productTypeFromNsuid(e.titleId),
      has_demo: 0,
      cover_url: e.coverUrl ?? "/covers/placeholder.svg",
      youtube_id: null,
      title_id: e.titleId,
      release_date: e.salesDate ?? null,
      players_local_min: pl?.players_local_min ?? null,
      players_local_max: pl?.players_local_max ?? null,
      players_system_min: pl?.players_system_min ?? null,
      players_system_max: pl?.players_system_max ?? null,
      players_online_min: pl?.players_online_min ?? null,
      players_online_max: pl?.players_online_max ?? null,
      has_chinese_trad: pl?.has_chinese_trad ?? null,
      has_chinese_simp: pl?.has_chinese_simp ?? null,
      languages: pl?.languages ?? null,
      players_lang_source: pl?.players_lang_source ?? null,
      is_multiplayer: pl?.is_multiplayer ?? null,
      is_manual: false,
    };
    plan.newGames.push(row);
    registerCandidate(row, e.titleId);
    plan.stats.newFromJp++;
    if (e.storePrice) {
      plan.storefrontPrices.push({
        gameSlug: slug,
        title: e.title,
        country: e.country,
        regularRaw: e.storePrice.regularRaw,
        effectiveRaw: e.storePrice.effectiveRaw,
        currency: e.storePrice.currency,
        saleEnd: e.storePrice.saleEnd ?? null,
        onSale: e.storePrice.onSale ?? false,
        source: e.source,
      });
    }
    if (looksLikeDlc(e.title)) {
      plan.needsReview.push({
        slug,
        title: e.title,
        reason: `標題疑似 DLC／追加內容，但 JP XML 的 SoftType 無法區分，仍先記 product_type=${row.product_type}，待人工確認`,
      });
    }
  }

  // ---- 第 2 步：TW/HK（及其他區）條目：掛編號 → 掛到 JP 候選 → 新遊戲 ----
  const seenRegion = new Set<string>();
  for (const e of allEntries.filter((x) => x.country !== "JP")) {
    // 外國匯入守衛：prices.verified 欄位未建時 NA／EU 條目整批暫緩
    // （不掛編號、不建新遊戲；游標也不推進，見 lib/catalog-sync.ts 4d）。
    if (!foreignImportEnabled && FOREIGN_IMPORT_SOURCES.includes(e.source)) {
      plan.stats.skippedForeignPaused++;
      continue;
    }
    const regionKey = `${e.country}|${e.titleId}`;
    if (seenRegion.has(regionKey)) continue;
    seenRegion.add(regionKey);
    const existingGameId = regionIndex.get(regionKey);
    if (existingGameId) {
      plan.stats.matchedByRegionId++;
      const g = gameById.get(existingGameId);
      if (g) maybeFillExistingPlayersLang(g, e);
      if (g) maybeFillExistingGenre(g, e);
      if (g && !g.release_date && e.salesDate) {
        plan.releaseDateFills.push({
          gameId: g.id,
          slug: g.slug,
          release_date: e.salesDate,
        });
      }
      // 非 JP 條目（NA／EU 帶圖）也能補封面：佔位圖一樣算缺圖。
      if (
        g &&
        (!g.cover_url || g.cover_url === "/covers/placeholder.svg") &&
        e.coverUrl
      ) {
        plan.coverFills.push({
          gameId: g.id,
          slug: g.slug,
          cover_url: e.coverUrl,
        });
      }
      continue; // 編號已在對照表，什麼都不用做
    }
    const norm = normalizeTitle(e.title);
    const match = resolveTitleMatch(norm);
    if (match.kind === "game") {
      // 標題唯一命中已在庫遊戲 → 只補該國編號，不新建遊戲、不改標題。
      // （佔位列已被 resolveTitleMatch 排除；排除後才成功的計入統計。）
      if (match.excludedPlaceholders > 0) {
        plan.stats.matchedByTitlePlaceholderResolved++;
      }
      maybeFillExistingPlayersLang(match.game, e);
      plan.regionIdUpserts.push({
        gameId: match.game.id,
        gameSlug: match.game.slug,
        country: e.country,
        title_id: e.titleId,
        source: e.source,
      });
      if (!match.game.release_date && e.salesDate) {
        plan.releaseDateFills.push({
          gameId: match.game.id,
          slug: match.game.slug,
          release_date: e.salesDate,
        });
      }
      if (
        (!match.game.cover_url ||
          match.game.cover_url === "/covers/placeholder.svg") &&
        e.coverUrl
      ) {
        plan.coverFills.push({
          gameId: match.game.id,
          slug: match.game.slug,
          cover_url: e.coverUrl,
        });
      }
      plan.stats.matchedByTitle++;
      continue;
    }
    if (match.kind === "candidate") {
      // 掛到本次 JP 新遊戲候選：TW/HK 標題是中文，優先作 title_zh，
      // 並把中文標題補進索引（否則同一款的另一區條目會誤建成重複遊戲）。
      const cand = match.candidate;
      cand.title_zh = e.title;
      if (!cand.release_date && e.salesDate) cand.release_date = e.salesDate;
      fillNewRowPlayersLang(cand, e);
      if (
        (!cand.cover_url || cand.cover_url === "/covers/placeholder.svg") &&
        e.coverUrl
      ) {
        cand.cover_url = e.coverUrl;
      }
      indexCandidateTitle(cand);
      plan.regionIdUpserts.push({
        gameId: null,
        gameSlug: cand.slug,
        country: e.country,
        title_id: e.titleId,
        source: e.source,
      });
      plan.stats.matchedByTitle++;
      continue;
    }
    // 撞名／全佔位列：佔位列不計入撞名數（已排除數寫進原因）。
    const allHit = byNormTitle.get(norm) ?? [];
    const realHit = allHit.filter((g) => !isPlaceholderGame(g)).length;
    const placeholderHit = allHit.length - realHit;
    const candsHit = (candidateByNormTitle.get(norm) ?? []).length;
    const pendHit = (pendingByNorm.get(norm) ?? []).length;
    if (
      realHit + candsHit + pendHit > 1 ||
      (realHit === 0 && placeholderHit > 0 && candsHit === 0 && pendHit === 0)
    ) {
      plan.needsReview.push({
        slug: "",
        title: e.title,
        reason:
          realHit === 0 && placeholderHit > 0
            ? `${e.country} 編號 ${e.titleId} 的標題只對到佔位列（已排除 ${placeholderHit} 筆佔位列），未掛編號、未建新遊戲，等每週 ingest 合併佔位列後再對`
            : `${e.country} 編號 ${e.titleId} 的標題撞名（${realHit + candsHit + pendHit} 款同名${placeholderHit > 0 ? `，已排除 ${placeholderHit} 筆佔位列` : ""}），未自動建新遊戲、未掛編號，待人工確認是哪一款`,
      });
      continue;
    }
    if (pendHit === 1) {
      // 同一款的另一區條目：本次已建的 TW-only 新遊戲（JP 候選已在
      // resolveTitleMatch 處理），只掛編號，不再建第二款。
      const row = pendingByNorm.get(norm)![0];
      plan.regionIdUpserts.push({
        gameId: null,
        gameSlug: row.slug,
        country: e.country,
        title_id: e.titleId,
        source: e.source,
      });
      plan.stats.matchedByTitle++;
      continue;
    }
    // 全新 TW/HK-only 遊戲（多半是 JP XML 還沒有的 Switch 2 新作，或
    // 台港獨佔上架）：沒有 JP 編號，title_id 留空等 JP 清單出現再補。
    const latin = extractLatin(e.title);
    const base = slugify(latin) ?? `tw-${e.titleId}`;
    const slug = uniqueSlug(base, e.titleId, takenSlugs);
    takenSlugs.add(slug);
    const pl = playersLangFromEntry(e);
    const row: NewGameRow = {
      slug,
      title_zh: e.title,
      title_en: latin ?? e.title,
      genre: e.genre ?? null,
      publisher: null,
      platform: e.platform ?? "Switch",
      product_type: productTypeFromNsuid(e.titleId),
      has_demo: 0,
      cover_url: e.coverUrl ?? "/covers/placeholder.svg",
      youtube_id: null,
      title_id: null,
      release_date: e.salesDate ?? null,
      players_local_min: pl?.players_local_min ?? null,
      players_local_max: pl?.players_local_max ?? null,
      players_system_min: pl?.players_system_min ?? null,
      players_system_max: pl?.players_system_max ?? null,
      players_online_min: pl?.players_online_min ?? null,
      players_online_max: pl?.players_online_max ?? null,
      has_chinese_trad: pl?.has_chinese_trad ?? null,
      has_chinese_simp: pl?.has_chinese_simp ?? null,
      languages: pl?.languages ?? null,
      players_lang_source: pl?.players_lang_source ?? null,
      is_multiplayer: pl?.is_multiplayer ?? null,
      is_manual: false,
    };
    plan.newGames.push(row);
    indexPendingTitle(row);
    if (e.storePrice) {
      plan.storefrontPrices.push({
        gameSlug: slug,
        title: e.title,
        country: e.country,
        regularRaw: e.storePrice.regularRaw,
        effectiveRaw: e.storePrice.effectiveRaw,
        currency: e.storePrice.currency,
        saleEnd: e.storePrice.saleEnd ?? null,
        onSale: e.storePrice.onSale ?? false,
        source: e.source,
      });
    }
    if (e.referencePrice) {
      plan.referencePrices.push({
        gameSlug: slug,
        title: e.title,
        country: e.country,
        regularRaw: e.referencePrice.regularRaw,
        effectiveRaw: e.referencePrice.effectiveRaw,
        discountPct: e.referencePrice.discountPct,
        currency: e.referencePrice.currency,
        source: e.source,
      });
    }
    plan.regionIdUpserts.push({
      gameId: null,
      gameSlug: slug,
      country: e.country,
      title_id: e.titleId,
      source: e.source,
    });
    plan.stats.newFromNonJp++;
    if (looksLikeDlc(e.title)) {
      plan.needsReview.push({
        slug,
        title: e.title,
        reason: `標題疑似 DLC／追加內容，但清單無法區分，仍先記 product_type=${row.product_type}，待人工確認`,
      });
    }
  }

  plan.stats.titleIdFills = plan.titleIdFills.length;
  // coverFills 去重（同一遊戲可能被多個 JP 條目命中，實際只會有一條）。
  const seenCover = new Set<string>();
  plan.coverFills = plan.coverFills.filter((c) => {
    if (seenCover.has(c.gameId)) return false;
    seenCover.add(c.gameId);
    return true;
  });
  plan.stats.coverFills = plan.coverFills.length;
  return plan;
}
