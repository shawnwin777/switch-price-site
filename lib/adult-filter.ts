// 成人內容過濾（2026-12-04，shawn 的決定）：
// 站上所有遊戲列表預設不顯示成人內容（色情＋擦邊，16+ 標準），
// 只有使用者勾選「顯示成人內容（18+）」才顯示。暴力 18+（GTA、
// 惡靈古堡、Mortal Kombat 等）不受影響，照常出現。
//
// 限制（不要假裝沒有）：只認「標題關鍵字」，資料庫沒有年齡分級
// 欄位，所以標題完全乾淨、又不在下面系列清單裡的色情遊戲還是
// 擋不到。直接進遊戲詳情頁（/games/<slug>）不擋——使用者是自己
// 點進去的，只擋列表／推薦／抽獎這種「被動出現」的場面。
//
// 2026-12-04 擴充：shawn 截圖指出一整類「美女拼圖／引導式擦邊」
// 遊戲（Photo Girls、Puzzle Girls、Hidden Pleasure、Bad/Good Girls、
// Triple Trouble、Real Girls、Anime Codex、Dirty Little Puzzle 等）
// 標題沒有髒字、照樣大喇喇出現在列表上——改以「系列名」擋。
// 2026-12-04 下修到 16+：shawn 說連色情擦邊都不要，暴力遊戲留著
// 無所謂。資料庫沒有分級欄位，所謂 16+ 只能用標題關鍵字逼近：
// 在系列名之外，再加一層擦邊通用詞（temptation／seduction／
// harem／yandere／love island／cheerleader／anime girls／
// naughty school 等）。故意不加的（實測會誤擋正常遊戲）：
//   bikini（裸詞）→ 海綿寶寶 Battle for Bikini Bottom
//   naughty（裸詞）→ Arcade Archives NAUGHTY BOY、Jackbox Naughty Pack
//   desire／passion（裸詞）→ KONOSUBA、Magic City Detective、
//     網球王子 eternal passion
//   girls（裸詞）→ 太廣（River City Girls 等正常遊戲）
//   secret／private／romance → 太廣
// 所以 bikini／desire／passion 只擋系列詞（bikini match、
// forbidden desire、dark passion、passion puzzle 等）。
//
// 單一真相來源：PORN_TITLE_RE / PORN_PG_PATTERN / isPornTitle。
// /api/gacha 與各列表頁都從這裡 import，不要各自複製一份。

/** 色情標題關鍵字（JS 正則）。注意：故意不含 `18+`——
 *  「Nintendo 64™ – Nintendo Classics 18+」是 NSO 的 18+ 專區 App，
 *  不是色情遊戲，含 `18+` 會誤擋。`18禁` 與 `r-18`／`r18` 保留。 */
export const PORN_TITLE_RE =
  /(?:hentai|eroge|\bero\b|\bsex\b|\bsexy\b|porn|\br18\b|r-18|18禁|ecchi|\boppai\b|\bntr\b|futanari|ahegao|\berotic\b|\blewd\b|\bnude\b|nudity|\bstrip\b|エロ|色情|成人|情色|裸體|全裸|脫衣|巨乳|爆乳|調教|凌辱|痴漢|淫|援交|媚藥|性愛|做愛|露骨|hidden pleasure|photo girls|puzzle girls|puzzle x|fashion girls|bad girls|good girls|triple trouble|bikini match|bikini beach|hidden girls|beach girls|panty|dirty little puzzle|call of beauty|real girls|anime codex|match girls|temptation|seduction|seductive|harem|yandere|love island|cheerleader|anime girls|naughty neko|naughty school|naughty housewives|forbidden desire|fantasy desire|dark passion|passion puzzle|passion fruits)/i;

/** 同一份關鍵字，供 PostgREST `imatch`（Postgres ARE，`~*` 不分大小寫、
 *  不需包 `.*`，不需加 `i` 旗標）。直接用 PORN_TITLE_RE.source，
 *  保證 JS 與 SQL 永遠同一份。 */
export const PORN_PG_PATTERN: string = PORN_TITLE_RE.source;

/** 標題是否為色情遊戲（只看標題）。 */
export function isPornTitle(title: string | null | undefined): boolean {
  return !!title && PORN_TITLE_RE.test(title);
}

/** 遊戲是否為色情遊戲（中英文標題任一命中就算）。 */
export function isPornGame(game: {
  title_zh?: string | null;
  title_en?: string | null;
}): boolean {
  return isPornTitle(game.title_zh) || isPornTitle(game.title_en);
}

/** 顯示色情遊戲的 opt-in cookie 名稱。值為 "1" 才顯示；缺省或
 *  任何其他值＝預設隱藏。 */
export const ADULT_COOKIE_NAME = "sgs_show_adult";

/** cookie 值是否代表「顯示色情遊戲」。 */
export function isShowAdultCookieValue(
  value: string | undefined | null
): boolean {
  return value === "1";
}

/** 過濾只有 title 欄位的列表（例如 DealsCarouselItem[]）：hideAdult
 *  時去掉色情標題；showAdult 時原樣回傳。 */
export function filterPornItems<T extends { title: string }>(
  items: T[],
  hideAdult: boolean
): T[] {
  if (!hideAdult) return items;
  return items.filter((it) => !isPornTitle(it.title));
}

/** 過濾有中英文標題的遊戲列表（例如 GameWithPrices[]）：hideAdult
 *  時去掉色情遊戲；showAdult 時原樣回傳。 */
export function filterPornGames<
  T extends { title_zh?: string | null; title_en?: string | null },
>(games: T[], hideAdult: boolean): T[] {
  if (!hideAdult) return games;
  return games.filter((g) => !isPornGame(g));
}
