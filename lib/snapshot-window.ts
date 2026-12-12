import { unstable_cache } from "next/cache";

// 非 Switch 特價來源 6 小時 snapshot 窗（2026-12-12 shawn 定）：
// 台北時間 00:00／06:00／12:00／18:00 重置，窗內讀同一份 snapshot，
// 省 Vercel CPU 與外部 API，之後 Cloudflare 備用站也可讀 snapshot。
// 適用：Steam、Xbox PC／家機、PS、PC Game Pass／XGP 家機、PS Plus、
// 免費遊戲、Epic、GOG、EA、Ubisoft、Fanatical（後四者在 deals snapshot 內）。
// Switch 比價牆、遊戲詳情、留言、收藏等主站核心不套用，維持原快取節奏。
// 更新失敗保留上一窗 last-good（程序內記憶體），不空結果中毒；
// 抓取函式本身仍要對 0 款拋錯，錯誤不會被 Data Cache 快取。

export function taipeiSixHourWindow(nowMs = Date.now()): {
  windowStartIso: string;
  windowKey: string;
} {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(nowMs));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  const hour = Math.floor(Number(get("hour")) / 6) * 6;
  const windowKey = `${get("year")}-${get("month")}-${get("day")}T${String(hour).padStart(2, "0")}`;
  const utcMs =
    Date.UTC(
      Number(get("year")),
      Number(get("month")) - 1,
      Number(get("day")),
      hour
    ) -
    8 * 3600 * 1000;
  return { windowStartIso: new Date(utcMs).toISOString(), windowKey };
}

const lastGood = new Map<string, unknown>();

/** 以 6 小時窗為 key 快取一份 snapshot；窗內不重打外部來源。
 *  本窗抓取失敗時回上一窗 last-good（若有），否則拋錯由呼叫端降級。 */
export async function windowSnapshot<T>(
  name: string,
  fetcher: () => Promise<T>
): Promise<T> {
  const { windowKey } = taipeiSixHourWindow();
  const cached = unstable_cache(fetcher, [`${name}-6h-v1`, windowKey], {
    revalidate: 6 * 3600,
    tags: [name],
  });
  try {
    const data = await cached();
    lastGood.set(name, data);
    return data;
  } catch (e) {
    const stale = lastGood.get(name) as T | undefined;
    if (stale !== undefined) {
      console.warn(`[snapshot-window] ${name} 本窗更新失敗，退回上一窗資料：`, e);
      return stale;
    }
    throw e;
  }
}
