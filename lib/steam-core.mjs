// Steam 純邏輯（無 I/O）：類型／玩家模式對照、評價權重、篩選／排序／faceted counts。
// 抽成 .mjs 是為了讓 Node 20 的 node --test 能直接跑（tests/steam-core.test.mjs），
// TypeScript 端由 lib/steam-core.d.ts 提供型別。/steam 頁面與 /api/steam-deals
// 共用這一份真相，不要在 client 再複製一套篩選邏輯。

export const STEAM_GENRES = [
  { key: "action", label: "動作", tagId: 19 },
  { key: "adventure", label: "冒險", tagId: 21 },
  { key: "rpg", label: "角色扮演", tagId: 122 },
  { key: "simulation", label: "模擬", tagId: 599 },
  { key: "strategy", label: "策略", tagId: 9 },
  { key: "casual", label: "休閒", tagId: 597 },
  { key: "indie", label: "獨立製作", tagId: 492 },
  { key: "racing", label: "競速", tagId: 699 },
  { key: "sports", label: "運動", tagId: 701 },
  // 大型多人連線：tag 128（Massively Multiplayer）或 category 20（MMO）任一成立；
  // 一般多人遊戲（Multi-player／Co-op）不會被歸進來。
  { key: "mmo", label: "大型多人連線", tagId: 128 },
];

export const GENRE_LABEL = Object.fromEntries(
  STEAM_GENRES.map((g) => [g.key, g.label])
);
const TAG_TO_GENRE = new Map(STEAM_GENRES.map((g) => [g.tagId, g.key]));

/** Steam user tag ids（搜尋列 data-ds-tagids／GetItems tagids，熱門順序）
 *  → 站上類型 key 陣列（保留 tag 順序＝主要類型在前，去重）。 */
export function genreKeysFromTagIds(tagIds) {
  const out = [];
  for (const id of tagIds ?? []) {
    const key = TAG_TO_GENRE.get(Number(id));
    if (key && !out.includes(key)) out.push(key);
  }
  return out;
}

// Steam categories（appdetails／GetItems supported_player_categoryids）：
// 2 Single-player、1 Multi-player、9 Co-op、20 MMO、24 Shared/Split Screen、
// 27 Cross-Platform Multiplayer、36 Online PvP、37 Shared/Split Screen PvP、
// 38 Online Co-op、39 Shared/Split Screen Co-op、49 PvP。
export const SINGLE_CATEGORY = 2;
export const MULTI_CATEGORIES = [1, 9, 20, 24, 27, 36, 37, 38, 39, 49];
export const COOP_CATEGORIES = [9, 38, 39];
export const MMO_CATEGORY = 20;

/** categories → 玩家模式。未知（null／undefined）回 null，不猜；
 *  已知但單多人皆無（例如純工具）回三個 false，卡片不顯示標籤。 */
export function playerModesFromCategories(categoryIds) {
  if (!Array.isArray(categoryIds)) return null;
  const set = new Set(categoryIds.map(Number));
  return {
    single: set.has(SINGLE_CATEGORY),
    multi: MULTI_CATEGORIES.some((id) => set.has(id)),
    coop: COOP_CATEGORIES.some((id) => set.has(id)),
    mmo: set.has(MMO_CATEGORY),
  };
}

/** 小卡玩家模式標籤：單人／多人／單人／多人；未知或皆無回 null。 */
export function playerModeLabel(modes) {
  if (!modes) return null;
  if (modes.single && modes.multi) return "單人／多人";
  if (modes.single) return "單人";
  if (modes.multi) return "多人";
  return null;
}

/** 小卡語言標籤：繁體優先，其次簡體；皆無或未知不顯示（不寫「不支持中文」）。 */
export function languageLabel(item) {
  if (item?.hasTraditionalChinese) return "繁體中文";
  if (item?.hasSimplifiedChinese) return "簡體中文";
  return null;
}

/** Wilson score 下界（z=1.96）：評價排序用，避免少量評論 100% 霸榜。
 *  percentPositive 0–100、total 評論總數；資料不足回 -1（排最後）。 */
export function wilsonLowerBound(percentPositive, total) {
  if (
    typeof percentPositive !== "number" ||
    typeof total !== "number" ||
    !Number.isFinite(percentPositive) ||
    !Number.isFinite(total) ||
    total <= 0
  )
    return -1;
  const p = Math.min(1, Math.max(0, percentPositive / 100));
  const z = 1.96;
  const n = total;
  const denom = 1 + (z * z) / n;
  const centre = p + (z * z) / (2 * n);
  const margin =
    z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n);
  return (centre - margin) / denom;
}

/** 好評 85%+ 定義：好評率 >=85 且評論數 >=50，避免少量評論誤導。 */
export const GOOD_REVIEW_MIN_PCT = 85;
export const GOOD_REVIEW_MIN_TOTAL = 50;
export function isGoodReview(item) {
  return (
    typeof item?.reviewPositivePct === "number" &&
    item.reviewPositivePct >= GOOD_REVIEW_MIN_PCT &&
    typeof item?.reviewTotal === "number" &&
    item.reviewTotal >= GOOD_REVIEW_MIN_TOTAL
  );
}

export const STEAM_SORTS = [
  "discount",
  "rating",
  "price-asc",
  "savings",
  "popular",
  "release-desc",
];

export const DEFAULT_STEAM_QUERY = {
  q: "",
  sort: "discount",
  kind: "all",
  genre: "all",
  player: "all",
  language: "all",
  discount: "all",
  price: "all",
  good: false,
  history: "all",
  newOnly: false,
  page: 1,
};

const oneOf = (v, list, fallback) => (list.includes(v) ? v : fallback);

/** URLSearchParams／plain object → 正規化 query（無效值回預設，不拋錯）。 */
export function parseSteamQuery(params) {
  const get = (k) =>
    typeof params?.get === "function" ? params.get(k) : params?.[k];
  return {
    q: String(get("q") ?? "").trim().slice(0, 80),
    sort: oneOf(get("sort"), STEAM_SORTS, "discount"),
    kind: oneOf(get("kind"), ["all", "game", "dlc"], "all"),
    genre: oneOf(
      get("genre"),
      ["all", ...STEAM_GENRES.map((g) => g.key)],
      "all"
    ),
    player: oneOf(get("player"), ["all", "single", "multi", "coop"], "all"),
    language: oneOf(
      get("lang") ?? get("language"),
      ["all", "chinese", "trad", "none"],
      "all"
    ),
    discount: oneOf(get("discount"), ["all", "50", "75", "90"], "all"),
    price: oneOf(
      get("price"),
      ["all", "free", "100", "300", "600"],
      "all"
    ),
    good: get("good") === "1" || get("good") === true,
    history: oneOf(get("history"), ["all", "low"], "all"),
    newOnly: get("new") === "1" || get("new") === true,
    page: Math.max(1, parseInt(get("page") ?? "1", 10) || 1),
  };
}

/** query → URLSearchParams（預設值不寫，網址保持短；page>1 才寫）。 */
export function steamQueryToParams(query) {
  const p = new URLSearchParams();
  if (query.q) p.set("q", query.q);
  if (query.sort !== "discount") p.set("sort", query.sort);
  if (query.kind !== "all") p.set("kind", query.kind);
  if (query.genre !== "all") p.set("genre", query.genre);
  if (query.player !== "all") p.set("player", query.player);
  if (query.language !== "all") p.set("lang", query.language);
  if (query.discount !== "all") p.set("discount", query.discount);
  if (query.price !== "all") p.set("price", query.price);
  if (query.good) p.set("good", "1");
  if (query.history !== "all") p.set("history", query.history);
  if (query.newOnly) p.set("new", "1");
  if (query.page > 1) p.set("page", String(query.page));
  return p;
}

function matchesSearch(item, q) {
  if (!q) return true;
  const needle = q.toLowerCase().replace(/\s+/g, " ").trim();
  if (!needle) return true;
  const title = String(item.title ?? "").toLowerCase();
  if (title.includes(needle)) return true;
  // 多關鍵字：每個詞都要出現在標題裡（順序不限）。
  return needle.split(" ").every((w) => title.includes(w));
}

function isNew(item, todayIso) {
  if (!item.releaseDate || !todayIso) return false;
  const rel = Date.parse(`${item.releaseDate}T00:00:00Z`);
  const today = Date.parse(`${todayIso}T00:00:00Z`);
  if (!Number.isFinite(rel) || !Number.isFinite(today)) return false;
  const diff = Math.round((today - rel) / 86400000);
  return diff >= 0 && diff <= 30;
}

/** 單一維度是否符合。except＝faceted counts 計算時跳過的維度。
 *  限時免費口徑：price=all 且沒有搜尋字時，預設清單排除限時免費
 *  （避免被 100% 洗版）；選了限時免費／價格門檻／折扣門檻、或有搜尋字時，
 *  限時免費正常參與。faceted 計算 price 維度時（except=price）不排除，
 *  這樣「限時免費 (N)」的 N 才算得出來。 */
function matches(item, query, todayIso, except = null) {
  if (!matchesSearch(item, query.q)) return false;
  const free = item.isLimitedFree === true;
  if (except !== "price") {
    if (query.price === "free") {
      if (!free) return false;
    } else if (query.price !== "all") {
      const cap = Number(query.price);
      if (typeof item.finalPriceTwd !== "number" || item.finalPriceTwd > cap)
        return false;
    } else if (free && !query.q && query.discount === "all") {
      return false;
    }
  }
  if (except !== "kind" && query.kind !== "all") {
    const kind = item.kind === "dlc" ? "dlc" : "game";
    if (kind !== query.kind) return false;
  }
  if (except !== "genre" && query.genre !== "all") {
    if (!(item.genreKeys ?? []).includes(query.genre)) return false;
  }
  if (except !== "player" && query.player !== "all") {
    const modes = item.playerModes;
    if (!modes || modes[query.player] !== true) return false;
  }
  if (except !== "language" && query.language !== "all") {
    if (query.language === "trad") {
      if (!item.hasTraditionalChinese) return false;
    } else if (query.language === "chinese") {
      if (!item.hasTraditionalChinese && !item.hasSimplifiedChinese)
        return false;
    } else if (query.language === "none") {
      // 不支持中文只能算 metadata 已知且繁簡皆無；未知不算。
      if (
        item.languageKnown !== true ||
        item.hasTraditionalChinese ||
        item.hasSimplifiedChinese
      )
        return false;
    }
  }
  if (except !== "discount" && query.discount !== "all") {
    if (
      typeof item.discountPct !== "number" ||
      item.discountPct < Number(query.discount)
    )
      return false;
  }
  if (except !== "good" && query.good && !isGoodReview(item)) return false;
  if (except !== "history" && query.history === "low") {
    if (item.historyLowStatus !== "new-low" && item.historyLowStatus !== "tie-low")
      return false;
  }
  if (except !== "new" && query.newOnly && !isNew(item, todayIso))
    return false;
  return true;
}

const num = (v, fallback) =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;

export function sortSteamItems(items, sort) {
  const byTitle = (a, b) => String(a.title).localeCompare(String(b.title));
  const sorted = [...items];
  switch (sort) {
    case "rating":
      sorted.sort(
        (a, b) =>
          wilsonLowerBound(b.reviewPositivePct, b.reviewTotal) -
            wilsonLowerBound(a.reviewPositivePct, a.reviewTotal) ||
          num(b.reviewTotal, 0) - num(a.reviewTotal, 0) ||
          byTitle(a, b)
      );
      break;
    case "price-asc":
      sorted.sort(
        (a, b) =>
          num(a.finalPriceTwd, Infinity) - num(b.finalPriceTwd, Infinity) ||
          num(b.discountPct, 0) - num(a.discountPct, 0) ||
          byTitle(a, b)
      );
      break;
    case "savings":
      sorted.sort(
        (a, b) =>
          num(b.originalPriceTwd, 0) -
            num(b.finalPriceTwd, 0) -
            (num(a.originalPriceTwd, 0) - num(a.finalPriceTwd, 0)) ||
          byTitle(a, b)
      );
      break;
    case "popular":
      // 熱門程度口徑＝評論總數（不是即時玩家數），UI 會標明。
      sorted.sort(
        (a, b) =>
          num(b.reviewTotal, -1) - num(a.reviewTotal, -1) || byTitle(a, b)
      );
      break;
    case "release-desc":
      sorted.sort((a, b) => {
        const ra = a.releaseDate ?? "";
        const rb = b.releaseDate ?? "";
        if (!ra && !rb) return byTitle(a, b);
        if (!ra) return 1; // 未知上市日排最後
        if (!rb) return -1;
        return rb.localeCompare(ra) || byTitle(a, b);
      });
      break;
    default: // discount
      sorted.sort(
        (a, b) =>
          num(b.discountPct, 0) - num(a.discountPct, 0) ||
          num(b.originalPriceTwd, 0) -
            num(b.finalPriceTwd, 0) -
            (num(a.originalPriceTwd, 0) - num(a.finalPriceTwd, 0)) ||
          byTitle(a, b)
      );
  }
  return sorted;
}

/** 篩選＋排序＋faceted counts＋分頁。items 是成人過濾後的完整 Steam 清單
 *  （特價＋限時免費＋必要時新上市補充），counts 一律在這份清單上算，
 *  不會洩漏被成人過濾隱藏的品項。 */
export function querySteamItems(items, query, opts = {}) {
  const pageSize = opts.pageSize ?? 30;
  const todayIso = opts.todayIso ?? null;
  const facet = (except) =>
    items.filter((it) => matches(it, query, todayIso, except));
  const countIn = (list, pred) => list.filter(pred).length;

  const kindBase = facet("kind");
  const genreBase = facet("genre");
  const playerBase = facet("player");
  const languageBase = facet("language");
  const discountBase = facet("discount");
  const priceBase = facet("price");
  const goodBase = facet("good");
  const historyBase = facet("history");
  const newBase = facet("new");

  const counts = {
    kind: {
      all: kindBase.length,
      game: countIn(kindBase, (it) => it.kind !== "dlc"),
      dlc: countIn(kindBase, (it) => it.kind === "dlc"),
    },
    genre: {
      all: genreBase.length,
      ...Object.fromEntries(
        STEAM_GENRES.map((g) => [
          g.key,
          countIn(genreBase, (it) => (it.genreKeys ?? []).includes(g.key)),
        ])
      ),
    },
    player: {
      all: playerBase.length,
      single: countIn(playerBase, (it) => it.playerModes?.single === true),
      multi: countIn(playerBase, (it) => it.playerModes?.multi === true),
      coop: countIn(playerBase, (it) => it.playerModes?.coop === true),
    },
    language: {
      all: languageBase.length,
      chinese: countIn(
        languageBase,
        (it) => it.hasTraditionalChinese || it.hasSimplifiedChinese
      ),
      trad: countIn(languageBase, (it) => it.hasTraditionalChinese === true),
      none: countIn(
        languageBase,
        (it) =>
          it.languageKnown === true &&
          !it.hasTraditionalChinese &&
          !it.hasSimplifiedChinese
      ),
    },
    discount: {
      all: discountBase.length,
      50: countIn(discountBase, (it) => num(it.discountPct, 0) >= 50),
      75: countIn(discountBase, (it) => num(it.discountPct, 0) >= 75),
      90: countIn(discountBase, (it) => num(it.discountPct, 0) >= 90),
    },
    price: {
      // price facet 的 all＝預設清單口徑（排除限時免費，除非有搜尋字）。
      all: countIn(
        priceBase,
        (it) => !it.isLimitedFree || Boolean(query.q)
      ),
      free: countIn(priceBase, (it) => it.isLimitedFree === true),
      100: countIn(priceBase, (it) => num(it.finalPriceTwd, Infinity) <= 100),
      300: countIn(priceBase, (it) => num(it.finalPriceTwd, Infinity) <= 300),
      600: countIn(priceBase, (it) => num(it.finalPriceTwd, Infinity) <= 600),
    },
    good: countIn(goodBase, isGoodReview),
    historyLow: countIn(
      historyBase,
      (it) =>
        it.historyLowStatus === "new-low" || it.historyLowStatus === "tie-low"
    ),
    new: countIn(newBase, (it) => isNew(it, todayIso)),
  };

  const filtered = sortSteamItems(
    items.filter((it) => matches(it, query, todayIso)),
    query.sort
  );
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, query.page || 1), totalPages);
  return {
    items: filtered.slice((page - 1) * pageSize, page * pageSize),
    total,
    page,
    totalPages,
    pageSize,
    counts,
  };
}

/** 解析搜尋列 review tooltip（tchinese／英文皆可）。
 *  注意：tchinese tooltip 的評論數是「以您的語言撰寫」的子集，
 *  只當 GetItems 全語言摘要抓不到時的 fallback，UI 口徑以全語言為準。 */
export function parseReviewTooltip(text) {
  if (!text) return null;
  const clean = String(text)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/<br\s*\/?>/gi, "\n");
  const label = clean.split("\n")[0]?.trim();
  const zh = /([\d,]+)\s*篇使用者評論中有\s*(\d+)%/.exec(clean);
  const en = /(\d+)% of the ([\d,]+) user reviews/.exec(clean);
  let pct = null;
  let total = null;
  if (zh) {
    total = Number(zh[1].replace(/,/g, ""));
    pct = Number(zh[2]);
  } else if (en) {
    pct = Number(en[1]);
    total = Number(en[2].replace(/,/g, ""));
  }
  if (!label || pct == null || !total) return null;
  return { label, percentPositive: pct, total };
}
