// ============================================================================
// 今天玩什麼？（遊戲扭蛋）API：GET /api/gacha
// ----------------------------------------------------------------------------
// 把 LINE 機器人 V5.8 的扭蛋規則搬到網站上（見
// SGS_LINE_BOT_V5_8.gs：gachaReplyCore、allPlatformGacha、
// otherPlatformRecommendation、freeCatalog、catalogEligible）。
//
// ?platform= all | switch | switch2 | steam | ps | xbox | free（預設 all）
// ?count= 1 或 3（預設 1；其他值夾成 1 或 3）
// ?min= / ?max= 台幣預算下限／上限（只對 Switch／Switch 2 有效，
//   其他平台不套用金額篩選——LINE 的規則，見下方 notice）
// ?discMin= 折扣 % 以上（例如 70＝-70% 以上；0～100）
// ?low=1 只推薦資料庫標記的歷史低價（Switch 家族才有此標記）
// ?exclude= 已抽過的遊戲 id／slug，逗號分隔（再抽時避免重複，上限 150）
//
// 回傳：{ ok: true, games: GachaGame[], message?: string, notice?: string }
// 沒有符合條件時回 { ok: true, games: [], message }——不捏造遊戲。
// 價格、截止日、封面全部來自資料庫或 /api/search，不編造。
//
// 抽樣方式（跟 LINE 一致）：
// - Switch／Switch 2：直接查 Supabase prices（TW、特價未截止），
//   先 count 再隨機 offset 取 70 列視窗、最多 4 輪；遊戲本體用
//   games.product_type 判斷（dlc 排除、bundle 保留），不用 LINE
//   的標題啟發式。
// - 其他平台／不限平台：用 OTHER_SAMPLE_TERMS＋任天堂關鍵字打
//   /api/search 抽樣（最多 8 個關鍵字），不是完整目錄均勻抽樣；
//   Xbox 只找得到台灣特價清單、PS 只找得到折扣 ≥50% 的清單。
// - 免費：/api/search?platform=free&limit=20，本體優先的順序
//   由該 API 處理；免費 DLC 也可領取，排在本體後面補位。
// ============================================================================
import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { createPublicClient } from "@/lib/supabase-public";
import { isLoggedIn } from "@/lib/adult-auth";
import { resolveCoverUrl, PLACEHOLDER_COVER } from "@/lib/data";
import {
  isPornTitle,
  ADULT_COOKIE_NAME,
  isShowAdultCookieValue,
} from "@/lib/adult-filter";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const LIVE_ORIGIN = "https://shawn-game-studio.vercel.app";
const SEARCH_TIMEOUT_MS = 20_000;

/** 單次請求的抽樣上限（跟 LINE 一致：Switch 最多 4 輪、其他平台最多 8 個關鍵字）。 */
const SWITCH_MAX_ATTEMPTS = 4;
const SWITCH_WINDOW = 70;
const OTHER_MAX_TERMS = 8;

export interface GachaGame {
  /** Switch DB 抽樣：games.id；搜尋抽樣：`平台|標題`（跟 LINE 的 pool key 一致）。 */
  id: string;
  slug: string | null;
  title_zh: string;
  title_en: string | null;
  /** 顯示用平台名：Switch／Switch 2／Steam／PS／Xbox／Epic 免費… */
  platform: string;
  price_twd: number | null;
  original_twd: number | null;
  discount_pct: number | null;
  sale_end: string | null;
  is_historical_low: boolean;
  is_free: boolean;
  cover_url: string | null;
  /** Switch 是站內 /games/<slug>，其他平台是商店連結。 */
  url: string;
  /** 免費領取資訊原文（原價美金＋截止日，免費來源才有）。 */
  claim_info?: string | null;
}

/** /api/search 回傳的單筆（只取扭蛋需要的欄位；完整型別見 app/api/search/route.ts）。 */
interface SearchResultItem {
  platform: string;
  platform_label: string;
  title: string;
  title_en: string | null;
  price_twd: number | null;
  original_twd: number | null;
  discount_pct: number | null;
  sale_end: string | null;
  is_historical_low: boolean;
  url: string;
  is_free?: boolean;
  kind?: "game" | "dlc";
  free_status?: "now" | "upcoming";
  claim_info?: string | null;
  /** 封面圖（/api/search 回的；Switch 來源沒有，再由 enrichSwitchItems 補）。 */
  cover_url?: string | null;
}

type GachaPlatform = "all" | "switch" | "switch2" | "steam" | "ps" | "xbox" | "free";

interface GachaOptions {
  platform: GachaPlatform;
  count: number;
  min: number | null;
  max: number | null;
  discMin: number | null;
  low: boolean;
  exclude: Set<string>;
  /** 預設 true＝不抽色情遊戲；使用者勾選「顯示成人內容（需登入）」
   *  時為 false。 */
  hideAdult: boolean;
}

interface PriceRow {
  game_id: string;
  country: string;
  currency: string | null;
  regular_raw: number | null;
  effective_raw: number | null;
  price_twd: number | null;
  discount_pct: number | null;
  sale_end: string | null;
  is_historical_low: boolean | null;
}

interface GameRow {
  id: string;
  slug: string;
  title_zh: string | null;
  title_en: string | null;
  platform: string | null;
  product_type: string | null;
  cover_url: string | null;
}

const PLATFORM_VALUES: GachaPlatform[] = [
  "all",
  "switch",
  "switch2",
  "steam",
  "ps",
  "xbox",
  "free",
];

const BUDGET_NOTICE =
  "價格預算目前只限制 Switch／Switch 2；本平台不套用金額篩選。";
const DISCOUNT_NOTICE =
  "折扣篩選不適用於全平台扭蛋與免費遊戲。";

/** LINE 的其他平台抽樣關鍵字（V5.8 OTHER_SAMPLE_TERMS 原樣）。 */
const OTHER_SAMPLE_TERMS = [
  "Final Fantasy",
  "Resident Evil",
  "Assassin",
  "Dragon",
  "Monster Hunter",
  "Sonic",
  "Yakuza",
  "Persona",
  "Tales",
  "Tekken",
  "Street Fighter",
  "Forza",
  "Halo",
  "Doom",
  "Fallout",
  "Borderlands",
  "Civilization",
  "Hades",
  "Dead Cells",
  "Metro",
  "Batman",
  "LEGO",
  "Darksiders",
  "Nier",
  "Dark Souls",
  "Elden Ring",
  "The Witcher",
  "Tomb Raider",
  "Far Cry",
  "Fable",
  "Diablo",
  "Disgaea",
  "Gundam",
  "Atelier",
  "Ys",
  "Trails",
  "Need for Speed",
  "Sniper",
  "Hitman",
  "BioShock",
  "Ninja",
  "Gears",
  "Sims",
  "Mafia",
  "RPG",
  "Warhammer",
  "Star Wars",
  "Kingdom Hearts",
];

/** 全平台扭蛋額外的任天堂關鍵字（V5.8 allPlatformGacha 原樣）。 */
const NINTENDO_TERMS = [
  "Mario",
  "Kirby",
  "Zelda",
  "Pokemon",
  "Donkey Kong",
  "Metroid",
  "Nintendo",
  "Splatoon",
];

const GACHA_PLATFORMS = ["switch", "switch2", "steam", "ps", "xbox"];

/** /api/search 的 platform 參數沒有 switch2：SW2 用 switch 查、結果層再篩。 */
function apiPlatform(p: string): string {
  if (/^ps|playstation/.test(p)) return "ps";
  if (p === "pc") return "steam";
  if (p === "switch 2" || p === "switch2") return "switch";
  return p;
}

function shuffle<T>(arr: T[]): T[] {
  return arr
    .map((v) => ({ v, r: Math.random() }))
    .sort((a, b) => a.r - b.r)
    .map((x) => x.v);
}

function moneyValue(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v !== "string") return null;
  const t = v.trim().replace(/^(?:NT\$|TWD)\s*/i, "").replace(/,/g, "");
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

function discountValue(v: unknown): number {
  if (v === null || v === undefined || v === "") return -1;
  const t = String(v).trim();
  return /^[-−]?\d+(?:\.\d+)?%?$/.test(t)
    ? Math.abs(parseFloat(t.replace("−", "-")))
    : -1;
}

function isFutureSaleEnd(saleEnd: string | null | undefined): boolean {
  if (!saleEnd) return true;
  const t = Date.parse(saleEnd);
  return Number.isFinite(t) && t > Date.now();
}

/** 搜尋結果沒有 product_type，只能用保守的標題特徵擋明顯的單獨 DLC。
 *  Switch DB 抽樣走 product_type（見 sampleSwitch），不用這套。
 *  組合包／豪華版／完全版不排除（含本體）。
 *  2026-12-04 補：Art Book／畫集／畫冊／設定集／裝飾品套裝（實測
 *  從全平台扭蛋溜進來的 DLC），並對照 LINE V5.8 isFullGame 補齊
 *  升級套件／賽季通行證／資料片／擴展包／附加內容／下載內容／點數包
 *  ／map pack／booster pack／year pass／遊戲幣（V-Bucks 等）。 */
const DLC_TITLE_RE =
  /(?:\bdlc\b|add[\s-]?ons?|追加內容|追加内容|追加劇情|追加角色|追加關卡|追加任務|追加地圖|追加服裝|追加道具|追加武器|劇情發布|季票|賽季通行證|戰鬥通行證|擴充(?:包|內容|通行證)|擴張包|擴展(?:包|內容)|升級(?:包|通行證|套件|內容)|資料片|附加(?:內容|包)|下載內容|角色(?:包|套組|套裝)|造型(?:包|套組|套裝)|服裝(?:包|套組|套裝)|武器(?:包|套組|套裝)|道具(?:包|套組|套裝)|裝飾品?(?:包|套組|套裝)|原聲帶|虛擬貨幣|點數包|畫集|畫冊|設定集|art ?book|試玩版|\bdemo\b|\btrial\b|season pass|expansion(?: pack| pass)?|upgrade (?:pack|kit|bundle)|character pass|fighter'?s? pass|fighters pass|year \d+ pass|costume pack|skin pack|weapon pack|map pack|booster pack|soundtrack|battle pass|starter pack|currency pack|v-bucks|cod points|fc points|madden points|robux|minecoins)/i;

function searchEligible(x: SearchResultItem, hideAdult = true): boolean {
  const price = moneyValue(x.price_twd);
  if (price === null) return false;
  if (!isFutureSaleEnd(x.sale_end)) return false;
  if (DLC_TITLE_RE.test(x.title)) return false;
  if (hideAdult && (isPornTitle(x.title) || isPornTitle(x.title_en)))
    return false;
  return true;
}

// 色情標題特徵見 lib/adult-filter.ts（PORN_TITLE_RE，全站共用）。
// 只擋色情，不擋暴力等其他 18+ 內容（2026-12-04 shawn 的決定）。
// 注意：標題看不出來的色情遊戲擋不到（DB 沒有分級欄位），例如
// Hidden Pleasure 這類標題乾淨的成人向作品。

/** 全平台扭蛋的平台歸屬（V5.8 gachaPlatformMatch，改用搜尋 API 的
 *  platform／platform_label 判斷；Switch 2 只看標籤）。 */
function gachaPlatformMatch(x: SearchResultItem, p: string): boolean {
  const label = String(x.platform_label ?? "")
    .toLowerCase()
    .replace(/\s/g, "");
  const plat = String(x.platform ?? "").toLowerCase();
  if (p === "switch2") return label.includes("switch2");
  if (p === "switch") return plat === "switch" && !label.includes("switch2");
  if (p === "ps") return plat === "ps";
  if (p === "steam") return plat === "steam";
  return plat === "xbox";
}

function slugFromUrl(url: string): string | null {
  const m = /\/games\/([a-z0-9][a-z0-9-]*)/i.exec(url);
  return m ? m[1] : null;
}

function steamCoverFromUrl(url: string): string | null {
  const m = /^https:\/\/store\.steampowered\.com\/app\/(\d+)(?:[/?#]|$)/i.exec(
    url
  );
  if (!m) return null;
  return `https://cdn.cloudflare.steamstatic.com/steam/apps/${m[1]}/header.jpg`;
}

function toGachaGame(x: SearchResultItem): GachaGame {
  const slug = slugFromUrl(x.url);
  // 搜尋 API 回的站內連結可能是線上站的絕對網址（本機開發時走
  // fallback 打線上站），統一改回相對路徑，站內跳轉不開新分頁。
  const url = x.url.startsWith(`${LIVE_ORIGIN}/games/`)
    ? x.url.slice(LIVE_ORIGIN.length)
    : x.url;
  return {
    id: `${x.platform}|${x.title}`,
    slug,
    title_zh: x.title,
    title_en: x.title_en ?? null,
    platform: x.platform_label || x.platform,
    price_twd:
      x.price_twd != null ? Math.round(x.price_twd) : null,
    original_twd:
      x.original_twd != null ? Math.round(x.original_twd) : null,
    discount_pct:
      x.discount_pct != null ? Math.abs(x.discount_pct) : null,
    sale_end: x.sale_end ?? null,
    is_historical_low: x.is_historical_low === true,
    is_free: x.is_free === true,
    // 封面：搜尋 API 帶回來的優先（Steam／Xbox／PS／免費都有）；
    // 沒有時 Steam 用商店 header 圖、其餘放占位圖；Switch 再由
    // enrichSwitchItems 用 DB 封面覆蓋。
    cover_url:
      x.cover_url ?? steamCoverFromUrl(x.url) ?? PLACEHOLDER_COVER,
    url,
    claim_info: x.claim_info ?? null,
  };
}

/** 打 /api/search：先打同站（正式環境就是本站），本機開發時本站還沒有
 *  search 路由會 404，再退回線上站。跟 LINE GAS 一樣走 HTTP，不假設
 *  search 路由的內部函式可 import。 */
async function searchApi(
  origin: string,
  term: string,
  platform: string,
  limit: number
): Promise<SearchResultItem[]> {
  const params = new URLSearchParams();
  if (term) params.set("q", term);
  params.set("platform", platform);
  params.set("limit", String(limit));
  const query = params.toString();
  const origins = origin === LIVE_ORIGIN ? [origin] : [origin, LIVE_ORIGIN];
  let lastError: Error | null = null;
  for (const base of origins) {
    try {
      const res = await fetch(`${base}/api/search?${query}`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`SGS search HTTP ${res.status}`);
      const data = (await res.json()) as {
        ok?: boolean;
        results?: unknown;
      };
      const list = Array.isArray(data) ? data : data.results;
      if (!Array.isArray(list)) {
        throw new Error("SGS search JSON 格式未確認");
      }
      return list as SearchResultItem[];
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
    }
  }
  throw lastError ?? new Error("SGS search 查詢失敗");
}

/** Switch 遊戲的站內封面＋product_type：搜尋結果沒有封面欄位，
 *  用 slug 一次查回來補上；同時把 product_type='dlc' 的 Switch
 *  結果剔除（搜尋 API 沒給 product_type，這裡用 DB 補）。 */
async function enrichSwitchItems(
  items: GachaGame[]
): Promise<GachaGame[]> {
  const slugs = items
    .filter((it) => it.slug && it.platform.toLowerCase().includes("switch"))
    .map((it) => it.slug as string);
  if (!slugs.length) return items;
  const db = createPublicClient();
  const { data, error } = await db
    .from("games")
    .select("slug, cover_url, product_type")
    .in("slug", [...new Set(slugs)]);
  if (error || !data) return items;
  const bySlug = new Map(
    (data as { slug: string; cover_url: string | null; product_type: string | null }[]).map(
      (g) => [g.slug, g]
    )
  );
  return items.filter((it) => {
    if (!it.slug) return true;
    const g = bySlug.get(it.slug);
    if (!g) return true;
    if (g.product_type === "dlc") return false;
    if (g.cover_url) it.cover_url = resolveCoverUrl(g.cover_url);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Switch／Switch 2：Supabase prices 直接抽樣（V5.8 gachaReplyCore）
// ---------------------------------------------------------------------------
async function sampleSwitch(
  opts: GachaOptions
): Promise<GachaGame[]> {
  const db = createPublicClient();
  const isSwitch2 = opts.platform === "switch2";

  // 先算符合條件的總筆數，再隨機取 offset 視窗（不是只抽前 70 筆）。
  // 兩次查詢的 filters 寫成同樣的 inline 串法（不要包泛型 helper，
  // supabase-js 的 builder 型別是遞迴的，泛型會觸發 TS2589）。
  let countQuery = db
    .from("prices")
    .select("game_id", { count: "exact", head: true })
    .eq("country", "TW");
  if (opts.min != null) countQuery = countQuery.gte("price_twd", opts.min);
  if (opts.max != null) countQuery = countQuery.lte("price_twd", opts.max);
  if (opts.discMin != null)
    countQuery = countQuery.gte("discount_pct", opts.discMin);
  if (opts.low) countQuery = countQuery.eq("is_historical_low", true);
  const { count, error: countError } = await countQuery;
  if (countError) throw new Error(`prices 查詢失敗：${countError.message}`);
  const total = count ?? 0;
  if (total <= 0) return [];

  const seen = opts.exclude;
  const candidates: GachaGame[] = [];
  const used = new Set<string>();

  for (
    let attempt = 0;
    attempt < SWITCH_MAX_ATTEMPTS && candidates.length < opts.count;
    attempt++
  ) {
    const offset = Math.floor(
      Math.random() * Math.max(1, total - (SWITCH_WINDOW - 1))
    );
    let rangeQuery = db
      .from("prices")
      .select(
        "game_id,country,currency,regular_raw,effective_raw,price_twd,discount_pct,sale_end,is_historical_low"
      )
      .eq("country", "TW")
      .order("game_id", { ascending: true })
      .range(offset, offset + SWITCH_WINDOW - 1);
    if (opts.min != null) rangeQuery = rangeQuery.gte("price_twd", opts.min);
    if (opts.max != null) rangeQuery = rangeQuery.lte("price_twd", opts.max);
    if (opts.discMin != null)
      rangeQuery = rangeQuery.gte("discount_pct", opts.discMin);
    if (opts.low) rangeQuery = rangeQuery.eq("is_historical_low", true);
    const { data: rows, error } = await rangeQuery;
    if (error) throw new Error(`prices 查詢失敗：${error.message}`);
    const list = (rows ?? []) as PriceRow[];
    // 程式層再過濾一次（跟 GAS 一樣）：價格有效、折扣、預算、特價未截止。
    // 價格 0 的列視為無效價格（庫裡少數 DLC 的台灣價誤寫成 0）。
    const valid = list.filter((r) => {
      const price = moneyValue(r.price_twd);
      if (price === null || price <= 0) return false;
      if (
        opts.discMin != null &&
        discountValue(r.discount_pct) < opts.discMin
      )
        return false;
      if (opts.min != null && price < opts.min) return false;
      if (opts.max != null && price > opts.max) return false;
      return isFutureSaleEnd(r.sale_end);
    });
    const shuffled = shuffle(valid).filter(
      (r) => !seen.has(r.game_id) && !used.has(r.game_id)
    );
    if (!shuffled.length) continue;
    const ids = [...new Set(shuffled.map((r) => r.game_id))];
    const { data: games, error: gameError } = await db
      .from("games")
      .select("id,slug,title_zh,title_en,platform,product_type,cover_url")
      .in("id", ids)
      .eq("is_unnamed", false);
    if (gameError) throw new Error(`games 查詢失敗：${gameError.message}`);
    const byId = new Map(
      ((games ?? []) as GameRow[]).map((g) => [g.id, g])
    );
    for (const r of shuffled) {
      if (candidates.length >= opts.count) break;
      const g = byId.get(r.game_id);
      if (!g || used.has(r.game_id)) continue;
      used.add(r.game_id);
      // 平台：Switch 與 Switch 2 分開（platform 欄位是 Switch／Switch 2／null）。
      const plat = String(g.platform ?? "")
        .toLowerCase()
        .replace(/\s/g, "");
      if (!/switch/.test(plat)) continue;
      if (isSwitch2 && !/switch2/.test(plat)) continue;
      if (!isSwitch2 && /switch2/.test(plat)) continue;
      // 本體判斷：product_type='dlc' 排除，bundle／null 視為本體。
      if (g.product_type === "dlc") continue;
      const name = g.title_zh || g.title_en;
      if (!name) continue;
      // 色情遊戲不推薦（2026-12-04 shawn 決定；只擋色情，其他 18+ 照常）。
      // 使用者勾選「顯示成人內容（需登入）」時（opts.hideAdult=false）照常抽。
      if (
        opts.hideAdult &&
        (isPornTitle(g.title_zh) || isPornTitle(g.title_en))
      )
        continue;
      const price = moneyValue(r.price_twd);
      if (price === null) continue;
      candidates.push({
        id: g.id,
        slug: g.slug,
        title_zh: name,
        title_en: g.title_en ?? null,
        platform: /switch2/.test(plat) ? "Switch 2" : "Switch",
        price_twd: Math.round(price),
        original_twd:
          moneyValue(r.regular_raw) != null
            ? Math.round(moneyValue(r.regular_raw) as number)
            : Math.round(price),
        discount_pct: Math.abs(r.discount_pct ?? 0),
        sale_end: r.sale_end ?? null,
        is_historical_low: r.is_historical_low === true,
        is_free: false,
        cover_url: resolveCoverUrl(g.cover_url),
        url: `/games/${g.slug}`,
      });
    }
  }
  return candidates;
}

// ---------------------------------------------------------------------------
// 免費遊戲：/api/search?platform=free&limit=20（V5.8 freeCatalog）
// ---------------------------------------------------------------------------
async function sampleFree(
  origin: string,
  opts: GachaOptions
): Promise<GachaGame[]> {
  let rows: SearchResultItem[];
  try {
    rows = await searchApi(origin, "", "free", 20);
  } catch {
    return [];
  }
  // 免費必須 is_free 且 0 元、特價未截止；API 已排本體優先、截止日近→遠。
  // 色情遊戲不推薦（2026-12-04 shawn 決定；勾選顯示時照常抽）。
  const eligible = rows.filter(
    (x) =>
      x.is_free === true &&
      moneyValue(x.price_twd) === 0 &&
      isFutureSaleEnd(x.sale_end) &&
      (!opts.hideAdult ||
        (!isPornTitle(x.title) && !isPornTitle(x.title_en)))
  );
  const deduped = [
    ...new Map(
      eligible.map((x) => [`${x.platform}|${x.title}`, x] as const)
    ).values(),
  ];
  // 本體優先補位：先取沒看過的本體，再用 DLC 補滿（LINE 的免費清單本來就含 DLC）。
  const key = (x: SearchResultItem) => `${x.platform}|${x.title}`;
  const unseen = deduped.filter((x) => !opts.exclude.has(key(x)));
  const games = unseen.filter((x) => x.kind !== "dlc");
  const dlcs = unseen.filter((x) => x.kind === "dlc");
  let selected = [...games, ...dlcs].slice(0, opts.count);
  if (!selected.length && deduped.length) {
    // 全部看過了：從頭再抽（跟 LINE 一樣重置 seen 再取）。
    selected = [...deduped.filter((x) => x.kind !== "dlc"), ...deduped.filter((x) => x.kind === "dlc")].slice(
      0,
      opts.count
    );
  }
  return selected.map(toGachaGame);
}

// ---------------------------------------------------------------------------
// 其他平台：關鍵字抽樣（V5.8 otherPlatformRecommendation）
// ---------------------------------------------------------------------------
async function sampleOtherPlatform(
  origin: string,
  opts: GachaOptions
): Promise<{ games: GachaGame[]; apiOk: boolean }> {
  const platform = apiPlatform(opts.platform);
  const seen = opts.exclude;
  const pool = new Map<string, SearchResultItem>();
  const terms = shuffle(OTHER_SAMPLE_TERMS).slice(0, OTHER_MAX_TERMS);
  let success = 0;
  for (const term of terms) {
    try {
      const rows = await searchApi(origin, term, platform, 20);
      success++;
      for (const x of rows) {
        // 預算不套用（LINE 規則）；只要求非免費、有價格、折扣門檻。
        if (x.is_free === true) continue;
        const price = moneyValue(x.price_twd);
        if (price === null || price <= 0) continue;
        if (
          opts.discMin != null &&
          discountValue(x.discount_pct) < opts.discMin
        )
          continue;
        if (!searchEligible(x, opts.hideAdult)) continue;
        pool.set(`${x.platform}|${x.title}`, x);
      }
    } catch {
      // 單一關鍵字失敗不拖垮整輪（跟搜尋 API 的來源隔離一致）。
    }
    const unseenCount = [...pool.keys()].filter((k) => !seen.has(k)).length;
    if (unseenCount >= 9) break;
  }
  let entries = shuffle([...pool.entries()]);
  let available = entries.filter(([k]) => !seen.has(k));
  if (!available.length && entries.length) {
    available = entries;
  }
  const selected = available.slice(0, opts.count).map(([, x]) => x);
  const games = await enrichSwitchItems(selected.map(toGachaGame));
  return { games, apiOk: success > 0 };
}

// ---------------------------------------------------------------------------
// 全平台扭蛋（V5.8 allPlatformGacha）
// ---------------------------------------------------------------------------
async function sampleAllPlatforms(
  origin: string,
  opts: GachaOptions
): Promise<{ games: GachaGame[]; apiOk: boolean }> {
  const platforms = shuffle(GACHA_PLATFORMS);
  const terms = shuffle([...OTHER_SAMPLE_TERMS, ...NINTENDO_TERMS]).slice(0, 2);
  const pool = new Map<string, SearchResultItem>();
  let success = 0;
  for (const p of platforms) {
    for (const term of terms) {
      try {
        const rows = await searchApi(origin, term, apiPlatform(p), 20);
        success++;
        for (const x of rows) {
          if (gachaPlatformMatch(x, p) && searchEligible(x, opts.hideAdult)) {
            pool.set(`${p}|${x.title}`, x);
          }
        }
      } catch {
        // 單一平台／關鍵字失敗不拖垮整輪。
      }
      if ([...pool.keys()].some((k) => k.startsWith(`${p}|`))) break;
    }
  }
  const seen = opts.exclude;
  let entries = shuffle([...pool.entries()]);
  let available = entries.filter(([k]) => !seen.has(k));
  if (!available.length && entries.length) {
    available = entries;
  }
  const selected = available.slice(0, opts.count).map(([, x]) => x);
  const games = await enrichSwitchItems(selected.map(toGachaGame));
  return { games, apiOk: success > 0 };
}

// ---------------------------------------------------------------------------
// Route
// ---------------------------------------------------------------------------
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const origin = request.nextUrl.origin;

  const platformRaw = (params.get("platform") ?? "all").trim().toLowerCase();
  const platform: GachaPlatform = (
    platformRaw === "switch 2" ? "switch2" : platformRaw
  ) as GachaPlatform;
  if (!PLATFORM_VALUES.includes(platform)) {
    return NextResponse.json(
      {
        ok: false,
        error: "平台參數不正確（請用 all / switch / switch2 / steam / ps / xbox / free）",
      },
      { status: 400 }
    );
  }

  const countRaw = Number(params.get("count") ?? "1");
  const count = !Number.isFinite(countRaw) || countRaw <= 1 ? 1 : 3;

  const parseMoney = (raw: string | null): number | null => {
    if (raw == null || raw.trim() === "") return null;
    const n = Number(raw.replace(/,/g, ""));
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : NaN;
  };
  const min = parseMoney(params.get("min"));
  const max = parseMoney(params.get("max"));
  if (Number.isNaN(min) || Number.isNaN(max)) {
    return NextResponse.json(
      { ok: false, error: "預算請輸入 0 以上的整數。" },
      { status: 400 }
    );
  }
  if (min != null && max != null && min > max) {
    return NextResponse.json(
      { ok: false, error: "價格範圍不合理，請重新輸入。" },
      { status: 400 }
    );
  }

  const discRaw = params.get("discMin");
  let discMin: number | null = null;
  if (discRaw != null && discRaw.trim() !== "") {
    const n = Number(discRaw);
    if (!Number.isFinite(n) || n < 0 || n > 100) {
      return NextResponse.json(
        { ok: false, error: "折扣請輸入 0～100%，例如 -70%以上填 70。" },
        { status: 400 }
      );
    }
    discMin = Math.floor(n);
  }

  const low = params.get("low") === "1";
  // 成人 opt-in（2026-12-04 全站擴充＋登入才能看）：?adult=1 或
  // cookie sgs_show_adult=1 才抽色情遊戲，而且必須同時已登入——
  // 匿名訪客就算帶 ?adult=1 也抽不到。扭蛋頁的勾選框用 ?adult=1 帶，
  // cookie 是跨頁的共用狀態（其他列表頁的勾選框也寫同一個 cookie）。
  // 短路：兩個條件都沒有時不呼叫 getUser（省一次往返）。
  const adultRequested =
    params.get("adult") === "1" ||
    isShowAdultCookieValue(cookies().get(ADULT_COOKIE_NAME)?.value);
  const showAdult = adultRequested && (await isLoggedIn());
  const exclude = new Set(
    (params.get("exclude") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 150)
  );

  const opts: GachaOptions = {
    platform,
    count,
    min,
    max,
    discMin,
    low,
    exclude,
    hideAdult: !showAdult,
  };
  const notices: string[] = [];
  if ((min != null || max != null) && platform !== "switch" && platform !== "switch2") {
    notices.push(BUDGET_NOTICE);
  }
  if (discMin != null && (platform === "all" || platform === "free")) {
    notices.push(DISCOUNT_NOTICE);
  }

  try {
    let games: GachaGame[] = [];
    let apiOk = true;
    if (platform === "switch" || platform === "switch2") {
      games = await sampleSwitch(opts);
    } else if (platform === "free") {
      games = await sampleFree(origin, opts);
    } else if (platform === "all") {
      const r = await sampleAllPlatforms(origin, opts);
      games = r.games;
      apiOk = r.apiOk;
    } else {
      const r = await sampleOtherPlatform(origin, opts);
      games = r.games;
      apiOk = r.apiOk;
    }

    if (!games.length && !apiOk) {
      return NextResponse.json({
        ok: true,
        games: [],
        message: "目前無法取得遊戲資料，請稍後再試。",
        notice: notices.join(" ") || undefined,
      });
    }
    if (!games.length) {
      return NextResponse.json({
        ok: true,
        games: [],
        message:
          platform === "free"
            ? "目前免費清單內沒有符合條件的遊戲，不代表該平台沒有免費遊戲。請試試不限平台。"
            : "這次抽樣沒有符合條件的遊戲，請調整平台、預算或折扣後再試一次。",
        notice: notices.join(" ") || undefined,
      });
    }
    return NextResponse.json({
      ok: true,
      games,
      notice: notices.join(" ") || undefined,
    });
  } catch (e) {
    console.error("[api/gacha]", e);
    return NextResponse.json(
      { ok: false, error: "查詢失敗，請稍後再試。" },
      { status: 500 }
    );
  }
}
