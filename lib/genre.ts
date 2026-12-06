/**
 * 遊戲類型歸一化（2026-12-06）。
 *
 * 背景：類型資料之前只有 231／32,939 款（0.7%），唯一來源是 AU Algolia
 * 精選子集，101 個原始值未歸一化（英文大小寫不一、中日文混雜），所以
 * 類型只做顯示、沒做篩選。使用者說「官網都有分類 可以去抓」——實查
 * 確認是真的，三個官網來源都有逐遊戲的類型欄位：
 *   - NA Algolia（store_all_products_en_us）：gameGenres[].code，
 *     約 38,208 筆、樣本 98.9% 有類型；
 *   - EU Solr：game_categories_txt（小寫 slug），20,452／20,531 筆
 *     （99.6%）有類型；
 *   - JP search.json：genre（日文逗號串），樣本約 38–61% 有類型
 *     （不少是 DLC／無類型列）。
 * 台灣官方目錄（nintendo.com/tw/api/software）沒有遊戲類型欄位——
 * 只有 category: ["下載版"]（銷售形式）跟 rating（年齡分級），不是類型。
 *
 * 歸一化：全部對成下面 21 個繁體中文固定分類，存進 games.genre 時用
 * 逗號併多個（例：「競速,派對」），順序照 GENRE_ORDER（固定順序，
 * 卡片只顯示第一個，所以第一個要是主要類型）。篩選時用整段比對
 * （RPC：p_genre = any(string_to_array(genre, ','))；view 退回路：
 * ilike——固定分類裡沒有任何一個是另一個的子字串，所以 ilike 不會
 * 誤配；TEXT_ADVENTURE 特意翻成「視覺小說」而不是「文字冒險」，
 * 就是為了避開「冒險」是「文字冒險」子字串的問題）。
 *
 * 丟掉的值：OTHER／その他／other（「其他」當分類沒有篩選意義）、
 * MULTIPLAYER／multiplayer（多人是遊玩模式、不是類型）。
 * PINBALL 併入街機；卡牌遊戲在 NA 歸 TABLETOP（Balatro 只有
 * TABLETOP），所以沒有獨立的「卡牌」分類。
 *
 * scripts/backfill-genres.mjs 裡有一份同樣的對照表（.mjs 吃不到 .ts），
 * 改這裡時兩邊一起改；回填腳本遇到對照表沒有的 token 會記進報告、不寫庫。
 */

export const GENRE_ORDER = [
  "動作",
  "冒險",
  "角色扮演",
  "射擊",
  "格鬥",
  "平台跳躍",
  "競速",
  "運動",
  "益智",
  "策略",
  "模擬",
  "派對",
  "桌上遊戲",
  "音樂",
  "視覺小說",
  "街機",
  "生活",
  "教育",
  "健身",
  "實用",
  "交流",
] as const;

export type GenreCategory = (typeof GENRE_ORDER)[number];

export function isGenreCategory(v: string): v is GenreCategory {
  return (GENRE_ORDER as readonly string[]).includes(v);
}

/**
 * 原始 token → 固定分類。key 已正規化：小寫、底線／空白併成一個半形空白。
 * 值：一個分類、一組分類（例：「動作冒險」同時是動作＋冒險）、null＝丟掉。
 * 日文／中文 token 小寫無影響，直接當 key。
 */
const GENRE_TOKEN_MAP: Record<string, string | string[] | null> = {
  // -- 英文（NA code／EU slug／AU label 共用，小寫）--
  action: "動作",
  adventure: "冒險",
  "role playing": "角色扮演",
  rpg: "角色扮演",
  shooting: "射擊",
  shooter: "射擊",
  "first person shooter": "射擊",
  "first person": "射擊",
  fps: "射擊",
  fighting: "格鬥",
  fight: "格鬥",
  platformer: "平台跳躍",
  platformers: "平台跳躍",
  platform: "平台跳躍",
  racing: "競速",
  race: "競速",
  sports: "運動",
  sport: "運動",
  golf: "運動",
  tennis: "運動",
  football: "運動",
  soccer: "運動",
  baseball: "運動",
  basketball: "運動",
  boxing: "運動",
  hockey: "運動",
  extreme: "運動",
  "american football": "運動",
  puzzle: "益智",
  strategy: "策略",
  simulation: "模擬",
  "animal life": "模擬",
  shop: "模擬",
  cooking: "模擬",
  party: "派對",
  tabletop: "桌上遊戲",
  "board game": "桌上遊戲",
  board: "桌上遊戲",
  "board/table": "桌上遊戲",
  table: "桌上遊戲",
  music: "音樂",
  "text adventure": "視覺小說",
  arcade: "街機",
  pinball: "街機",
  lifestyle: "生活",
  education: "教育",
  study: "教育",
  training: "健身",
  "health and fitness": "健身",
  tool: "實用",
  utility: "實用",
  "practical system tool": "實用",
  "system tool": "實用",
  communication: "交流",
  other: null,
  multiplayer: null,
  // -- 日文（JP genre）--
  "アクション": "動作",
  "アドベンチャー": "冒險",
  "ロールプレイング": "角色扮演",
  "シューティング": "射擊",
  "格闘": "格鬥",
  "レース": "競速",
  "スポーツ": "運動",
  "パズル": "益智",
  "ストラテジー": "策略",
  "シミュレーション": "模擬",
  "パーティー": "派對",
  "テーブル": "桌上遊戲",
  "音楽": "音樂",
  "アーケード": "街機",
  "実用": "實用",
  "学習": "教育",
  "トレーニング": "健身",
  "コミュニケーション": "交流",
  "その他": null,
  // -- 繁中（DB 舊值，2026-12-06 回填時一併歸一化）--
  "動作": "動作",
  "冒險": "冒險",
  "模擬": "模擬",
  "益智": "益智",
  "派對": "派對",
  "運動": "運動",
  "競速": "競速",
  "格鬥": "格鬥",
  "平台": "平台跳躍",
  "動作冒險": ["動作", "冒險"],
  "動作roguelike": "動作",
  "動作格鬥": ["動作", "格鬥"],
  "格鬥動作": ["動作", "格鬥"],
  "格鬥運動": ["格鬥", "運動"],
  "合作冒險": "冒險",
  "策略rpg": ["策略", "角色扮演"],
  "策略模擬": ["策略", "模擬"],
  "運動派對": ["運動", "派對"],
  "卡牌roguelike": ["策略", "桌上遊戲"],
  "類銀河戰士惡魔城": ["動作", "冒險"],
};

function normalizeTokenKey(token: string): string {
  return token.toLowerCase().replace(/[_\s]+/g, " ").trim();
}

/** 原始 token 陣列 → 歸一化分類陣列（去重、照 GENRE_ORDER 排序）。 */
export function normalizeGenreTokens(tokens: unknown[]): GenreCategory[] {
  const found = new Set<GenreCategory>();
  for (const t of tokens) {
    if (t == null) continue;
    const raw = String(t).trim();
    if (!raw) continue;
    const mapped = GENRE_TOKEN_MAP[normalizeTokenKey(raw)];
    if (mapped == null) continue;
    const list = Array.isArray(mapped) ? mapped : [mapped];
    for (const c of list) {
      if (isGenreCategory(c)) found.add(c);
    }
  }
  return GENRE_ORDER.filter((c) => found.has(c));
}

/**
 * 原始類型字串（逗號／全形逗號併多個，如 "Action,Adventure"、
 * "アクション,アドベンチャー"）→ 歸一化逗號串（例："動作,冒險"），
 * 沒有任何對得上的分類時回 null（不要存原始值、不要存空字串）。
 */
export function normalizeGenreValue(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  const cats = normalizeGenreTokens(String(raw).split(/[,，]/));
  return cats.length > 0 ? cats.join(",") : null;
}

/** 已歸一化的 genre 欄位值拆成一段一段的分類（顯示／比對用）。 */
export function genreSegments(
  genre: string | null | undefined
): GenreCategory[] {
  if (!genre) return [];
  return String(genre)
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is GenreCategory => isGenreCategory(s));
}
