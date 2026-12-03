// 成人內容過濾（2026-12-04，shawn 的決定）：
// 站上所有遊戲列表預設「不顯示色情遊戲」，只有使用者勾選
// 「顯示色情遊戲（18+）」才顯示。暴力 18+（GTA、惡靈古堡、
// Mortal Kombat 等）不受影響，照常出現。
//
// 限制（不要假裝沒有）：只認「標題關鍵字」，資料庫沒有年齡分級
// 欄位，所以標題乾淨的色情遊戲擋不到（例如 Hidden Pleasure）。
// 直接進遊戲詳情頁（/games/<slug>）不擋——使用者是自己點進去的，
// 只擋列表／推薦／抽獎這種「被動出現」的場面。
//
// 單一真相來源：PORN_TITLE_RE / PORN_PG_PATTERN / isPornTitle。
// /api/gacha 與各列表頁都從這裡 import，不要各自複製一份。

/** 色情標題關鍵字（JS 正則）。注意：故意不含 `18+`——
 *  「Nintendo 64™ – Nintendo Classics 18+」是 NSO 的 18+ 專區 App，
 *  不是色情遊戲，含 `18+` 會誤擋。`18禁` 與 `r-18`／`r18` 保留。 */
export const PORN_TITLE_RE =
  /(?:hentai|eroge|\bero\b|\bsex\b|\bsexy\b|porn|\br18\b|r-18|18禁|ecchi|\boppai\b|\bntr\b|futanari|ahegao|\berotic\b|\blewd\b|\bnude\b|nudity|\bstrip\b|エロ|色情|成人|情色|裸體|全裸|脫衣|巨乳|爆乳|調教|凌辱|痴漢|淫|援交|媚藥|性愛|做愛|露骨)/i;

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
