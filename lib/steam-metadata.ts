import { createHash } from "node:crypto";
import { unstable_cache } from "next/cache";
import type { DealsCarouselItem } from "./deals-carousel";
import {
  genreKeysFromTagIds,
  playerModesFromCategories,
  type PlayerModes,
} from "./steam-core.mjs";
import { createPublicClient } from "./supabase-public";

// Steam metadata 持久快取（2026-12-12 /steam 獨立頁）：
// 來源是 Steam IStoreBrowseService/GetItems 批次 API（一次 100 個 appid，
// 2026-12-12 實測免 key 可用）：tagids（類型）、supported_player_categoryids
// （單人／多人／合作／MMO）、supported_languages（elanguage 6=簡體、7=繁體，
// 已用 EVE Online／艾爾登法環對 appdetails 驗證）、reviews.summary_filtered
// （全語言評論總數＋好評率＋繁中等級）、best_purchase_option 的折扣截止日。
// 1500 款只要 15 次批次請求，不用逐款打 appdetails（200 req/5min 限流）。
// 快取三層：
//  1) Next Data Cache 6 小時（key 含 appid 集合 hash，清單變了自動重抓）；
//  2) Supabase steam_app_metadata 表（migration 20261212_steam_app_metadata.sql，
//     公開讀、anon 不可寫）：新鮮列（<24h）直接用，缺的才打 GetItems，
//     抓到後用 service role write-through；表還沒建／沒 service role 時
//     graceful degrade，只用 Data Cache＋即時批次抓，頁面不 500；
//  3) 搜尋列即時 tag／review tooltip fallback（lib/deals-carousel.ts 已解析），
//     GetItems 失敗時類型／評價仍有資料，語言／玩家模式顯示未知、不猜。
// 限流紀律：批次 100、並行 3、429 退避後放棄本輪（下次快取到期再試）。

export interface SteamMetadata {
  appid: number;
  genreKeys: string[];
  categoryIds: number[];
  playerModes: PlayerModes | null;
  hasTraditionalChinese: boolean;
  hasSimplifiedChinese: boolean;
  languageKnown: boolean;
  reviewLabel: string | null;
  reviewPositivePct: number | null;
  reviewTotal: number | null;
  saleEndsAt: string | null;
  updatedAt: string;
  status: "ok" | "missing" | "error";
}

const BATCH_SIZE = 100;
const CONCURRENCY = 3;
// 分層 TTL：類型／語言／玩家模式幾乎不變，持久列可用 30 天；
 // 評論約 24 小時更新一次，超過就重抓 GetItems 批次（順便刷新靜態欄位）。
const FRESH_MS = 24 * 3600 * 1000;
const STATIC_FRESH_MS = 30 * 24 * 3600 * 1000;
const USER_AGENT = "shawn-game-studio-steam-metadata/1.0";

interface GetItemsStoreItem {
  appid?: number;
  success?: number;
  visible?: boolean;
  tagids?: number[];
  categories?: { supported_player_categoryids?: number[] };
  reviews?: {
    summary_filtered?: ReviewSummary;
    summary_unfiltered?: ReviewSummary;
  };
  supported_languages?: { elanguage?: number; supported?: boolean }[];
  best_purchase_option?: {
    active_discounts?: { discount_end_date?: number }[];
  };
}
interface ReviewSummary {
  review_count?: number;
  percent_positive?: number;
  review_score_label?: string;
}

function parseStoreItem(it: GetItemsStoreItem, nowIso: string): SteamMetadata | null {
  if (typeof it.appid !== "number" || it.appid <= 0) return null;
  const categoryIds = it.categories?.supported_player_categoryids ?? [];
  const modes = playerModesFromCategories(
    it.categories ? categoryIds : null
  );
  const genreKeys = genreKeysFromTagIds(it.tagids ?? []);
  // MMO 用 category 20 判斷補進類型（tag 128 不一定在前 20 個 tag 裡）。
  if (modes?.mmo && !genreKeys.includes("mmo")) genreKeys.push("mmo");
  const langs = Array.isArray(it.supported_languages)
    ? it.supported_languages
    : null;
  const hasLang = (code: number) =>
    langs?.some((l) => l.elanguage === code && l.supported !== false) ?? false;
  const summary =
    it.reviews?.summary_filtered ?? it.reviews?.summary_unfiltered;
  const endDate =
    it.best_purchase_option?.active_discounts?.[0]?.discount_end_date;
  return {
    appid: it.appid,
    genreKeys,
    categoryIds,
    playerModes: modes,
    hasTraditionalChinese: hasLang(7),
    hasSimplifiedChinese: hasLang(6),
    languageKnown: langs !== null,
    reviewLabel: summary?.review_score_label ?? null,
    reviewPositivePct:
      typeof summary?.percent_positive === "number"
        ? summary.percent_positive
        : null,
    reviewTotal:
      typeof summary?.review_count === "number" && summary.review_count > 0
        ? summary.review_count
        : null,
    saleEndsAt:
      typeof endDate === "number" && endDate > 0
        ? new Date(endDate * 1000).toISOString()
        : null,
    updatedAt: nowIso,
    status: it.success === 1 ? "ok" : "missing",
  };
}

async function fetchGetItemsBatch(
  appids: number[]
): Promise<SteamMetadata[]> {
  const payload = {
    ids: appids.map((appid) => ({ appid })),
    context: { language: "tchinese", country_code: "TW" },
    data_request: {
      include_tag_count: 20,
      include_reviews: true,
      include_supported_languages: true,
    },
  };
  const url =
    "https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=" +
    encodeURIComponent(JSON.stringify(payload));
  const nowIso = new Date().toISOString();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(20000),
      });
      if (res.status === 429) {
        // 被限流就退避一次，仍 429 放棄本批（fallback 用搜尋列資料）。
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 3000));
          continue;
        }
        return [];
      }
      if (!res.ok) throw new Error(`GetItems HTTP ${res.status}`);
      const data = (await res.json()) as {
        response?: { store_items?: GetItemsStoreItem[] };
      };
      return (data.response?.store_items ?? [])
        .map((it) => parseStoreItem(it, nowIso))
        .filter((m): m is SteamMetadata => m !== null);
    } catch (e) {
      if (attempt === 1) {
        console.warn("[steam-metadata] GetItems 批次失敗：", e);
        return [];
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  return [];
}

interface MetadataRow {
  appid: number;
  genre_keys: string[] | null;
  category_ids: number[] | null;
  player_modes: PlayerModes | null;
  has_traditional_chinese: boolean;
  has_simplified_chinese: boolean;
  language_known: boolean;
  review_label: string | null;
  review_positive_pct: number | null;
  review_total: number | null;
  sale_ends_at: string | null;
  status: string;
  fetched_at: string;
}

function rowToMetadata(row: MetadataRow): SteamMetadata {
  return {
    appid: row.appid,
    genreKeys: row.genre_keys ?? [],
    categoryIds: row.category_ids ?? [],
    playerModes: row.player_modes,
    hasTraditionalChinese: row.has_traditional_chinese,
    hasSimplifiedChinese: row.has_simplified_chinese,
    languageKnown: row.language_known,
    reviewLabel: row.review_label,
    reviewPositivePct: row.review_positive_pct,
    reviewTotal: row.review_total,
    saleEndsAt: row.sale_ends_at,
    updatedAt: row.fetched_at,
    status: row.status === "ok" ? "ok" : "missing",
  };
}

/** 從 Supabase 讀新鮮 metadata（表未建／查詢失敗回空 Map，不拋錯）。 */
async function readPersisted(appids: number[]): Promise<{
  fresh: Map<number, SteamMetadata>;
  staleStatic: Map<number, SteamMetadata>;
}> {
  const out = new Map<number, SteamMetadata>();
  const staleStatic = new Map<number, SteamMetadata>();
  try {
    const db = createPublicClient();
    for (let i = 0; i < appids.length; i += 500) {
      const chunk = appids.slice(i, i + 500);
      const { data, error } = await db
        .from("steam_app_metadata")
        .select(
          "appid,genre_keys,category_ids,player_modes,has_traditional_chinese,has_simplified_chinese,language_known,review_label,review_positive_pct,review_total,sale_ends_at,status,fetched_at"
        )
        .in("appid", chunk);
      if (error) return { fresh: out, staleStatic };
      for (const row of (data ?? []) as MetadataRow[]) {
        const age = Date.now() - Date.parse(row.fetched_at);
        if (age < FRESH_MS) {
          out.set(row.appid, rowToMetadata(row));
        } else if (age < STATIC_FRESH_MS) {
          // 靜態欄位（類型／語言／玩家模式）30 天內仍可用，
          // 只有評論過期：當 fallback，重抓失敗時至少靜態欄位不空。
          staleStatic.set(row.appid, rowToMetadata(row));
        }
      }
    }
  } catch {
    return { fresh: out, staleStatic };
  }
  return { fresh: out, staleStatic };
}

/** write-through 到 Supabase（沒 service role／表未建就跳過，不影響頁面）。 */
async function persistMetadata(list: SteamMetadata[]): Promise<void> {
  if (list.length === 0 || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  try {
    const { createSupabaseAdminClient } = await import("./supabase-admin");
    const db = createSupabaseAdminClient();
    const rows = list.map((m) => ({
      appid: m.appid,
      genre_keys: m.genreKeys,
      category_ids: m.categoryIds,
      player_modes: m.playerModes,
      has_traditional_chinese: m.hasTraditionalChinese,
      has_simplified_chinese: m.hasSimplifiedChinese,
      language_known: m.languageKnown,
      review_label: m.reviewLabel,
      review_positive_pct: m.reviewPositivePct,
      review_total: m.reviewTotal,
      sale_ends_at: m.saleEndsAt,
      status: m.status,
      failure_count: m.status === "ok" ? 0 : 1,
      fetched_at: m.updatedAt,
      updated_at: m.updatedAt,
    }));
    for (let i = 0; i < rows.length; i += 500) {
      await db
        .from("steam_app_metadata")
        .upsert(rows.slice(i, i + 500), { onConflict: "appid" });
    }
  } catch (e) {
    console.warn("[steam-metadata] 持久化失敗（不影響頁面）：", e);
  }
}

async function loadSteamMetadataUncached(
  appids: number[]
): Promise<Record<string, SteamMetadata>> {
  const unique = [...new Set(appids.filter((n) => n > 0))];
  const { fresh, staleStatic } = await readPersisted(unique);
  const result = new Map([...staleStatic, ...fresh]);
  const missing = unique.filter((id) => !fresh.has(id));
  const fetched: SteamMetadata[] = [];
  const batches: number[][] = [];
  for (let i = 0; i < missing.length; i += BATCH_SIZE) {
    batches.push(missing.slice(i, i + BATCH_SIZE));
  }
  for (let i = 0; i < batches.length; i += CONCURRENCY) {
    const settled = await Promise.all(
      batches.slice(i, i + CONCURRENCY).map(fetchGetItemsBatch)
    );
    for (const list of settled) {
      for (const m of list) {
        result.set(m.appid, m);
        fetched.push(m);
      }
    }
  }
  // 不 await 持久化擋住頁面太久：upsert 失敗也不影響本次結果。
  await persistMetadata(fetched);
  return Object.fromEntries([...result.entries()].map(([k, v]) => [String(k), v]));
}

/** metadata 批次載入（Data Cache 6 小時，key 含 appid 集合 hash）。 */
export async function loadSteamMetadata(
  appids: number[]
): Promise<Map<number, SteamMetadata>> {
  const unique = [...new Set(appids.filter((n) => n > 0))].sort((a, b) => a - b);
  if (unique.length === 0) return new Map();
  const hash = createHash("sha256")
    .update(unique.join(","))
    .digest("hex")
    .slice(0, 16);
  const cached = unstable_cache(
    async () => loadSteamMetadataUncached(unique),
    ["steam-metadata-v1", hash],
    { revalidate: 6 * 3600, tags: ["steam-metadata"] }
  );
  try {
    const record = await cached();
    return new Map(
      Object.entries(record).map(([k, v]) => [Number(k), v])
    );
  } catch (e) {
    console.warn("[steam-metadata] 載入失敗，退回搜尋列 fallback：", e);
    return new Map();
  }
}

/** 把 metadata 併回 Steam 品項（GetItems 優先，缺的保留搜尋列 fallback）。 */
export function enrichSteamItems(
  items: DealsCarouselItem[],
  metadata: Map<number, SteamMetadata>
): DealsCarouselItem[] {
  return items.map((it) => {
    const m = it.appid ? metadata.get(it.appid) : undefined;
    if (!m) return it;
    const saleEndsAt = m.saleEndsAt ?? it.saleEndsAt ?? null;
    return {
      ...it,
      genreKeys: m.genreKeys.length ? m.genreKeys : it.genreKeys,
      categoryIds: m.categoryIds,
      playerModes: m.playerModes,
      hasTraditionalChinese: m.hasTraditionalChinese,
      hasSimplifiedChinese: m.hasSimplifiedChinese,
      languageKnown: m.languageKnown,
      reviewLabel: m.reviewLabel ?? it.reviewLabel ?? null,
      reviewPositivePct: m.reviewPositivePct ?? it.reviewPositivePct ?? null,
      reviewTotal: m.reviewTotal ?? it.reviewTotal ?? null,
      saleEndsAt,
      metadataUpdatedAt: m.updatedAt,
      subLine: saleEndsAt
        ? `${it.isLimitedFree ? "限時免費至" : "特價至"} ${formatMonthDay(saleEndsAt)}`
        : it.subLine,
    };
  });
}

function formatMonthDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("zh-Hant-TW", {
    month: "numeric",
    day: "numeric",
    timeZone: "Asia/Taipei",
  }).format(d);
}

export interface SteamCoverage {
  total: number;
  genre: number;
  player: number;
  language: number;
  review: number;
}

export function steamCoverage(items: DealsCarouselItem[]): SteamCoverage {
  return {
    total: items.length,
    genre: items.filter((it) => (it.genreKeys?.length ?? 0) > 0).length,
    player: items.filter((it) => it.playerModes != null).length,
    language: items.filter((it) => it.languageKnown === true).length,
    review: items.filter(
      (it) => typeof it.reviewTotal === "number" && it.reviewTotal > 0
    ).length,
  };
}
