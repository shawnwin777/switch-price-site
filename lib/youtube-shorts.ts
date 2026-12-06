// ============================================================================
// YouTube Shorts 輪播（/gacha 標題正下方，2026-12-04 shawn 決定）：
// 頻道 Shawn Game Studio（UCs1-tBVIScJhNKa8lXmrtog）的公開 RSS，不用金鑰、
// 不用額度，直接抓最新影片；頻道原本只發 Shorts，但 2026-12-05 起多了
// 週報長影片（本週特價快報，16:9），RSS 最新一支就是週報——標題含
// 「每週特價」的即為週報（isWeekly），輪播裡黃框＋「本週快報」標籤區分。
// 抓取失敗回空陣列（頁面安靜隱藏整個區塊，不讓 /gacha 報錯）。
// 呼叫端用 lib/cached-data.ts 的 unstable_cache 包一層（1 小時）。
// ============================================================================

import pinnedWeekliesData from "@/data/pinned-weeklies.json";

export interface ShortsVideo {
  /** YouTube videoId（Shorts 網址 /shorts/<id>、縮圖 i.ytimg.com/vi/<id>/）。 */
  id: string;
  /** 標題（已去掉結尾的 " #Shorts"）。 */
  title: string;
  /** 發布時間（ISO，台北時區顯示用）。 */
  published: string;
  /** 週報長影片（本週特價快報）：標題含「每週特價」，輪播黃框＋標籤區分。 */
  isWeekly?: boolean;
  /** 上一支週報（最新兩支裡較舊的那支）：灰框＋「上週快報」標籤。 */
  isPreviousWeekly?: boolean;
}


const CHANNEL_RSS =
  "https://www.youtube.com/feeds/videos.xml?channel_id=UCs1-tBVIScJhNKa8lXmrtog";

const FETCH_TIMEOUT_MS = 10_000;

/** 輪播最多放幾支（2026-12-04 示意圖說好：最新 10–12 支）。 */
export const SHORTS_MAX = 12;

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)));
}

/** 標題結尾的 " #Shorts" 拿掉（RSS 標題每支都有，卡片上不用重複顯示）。 */
function cleanTitle(raw: string): string {
  return decodeXmlEntities(raw).replace(/\s+#Shorts\s*$/i, "").trim();
}

export async function fetchYoutubeShorts(): Promise<ShortsVideo[]> {
  const res = await fetch(CHANNEL_RSS, {
    headers: { "User-Agent": "shawn-game-studio-site/1.0" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`YouTube RSS HTTP ${res.status}`);
  const xml = await res.text();
  const videos: ShortsVideo[] = [];
  // RSS 很單純：每個 <entry> 一支影片，順序就是最新在前。
  // <title> 只取 entry 的第一個（<media:group> 裡的 <media:title> 在後面，不碰）。
  for (const entry of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const body = entry[1];
    const id = /<yt:videoId>([^<]+)<\/yt:videoId>/.exec(body)?.[1]?.trim();
    const titleRaw = /<title>([\s\S]*?)<\/title>/.exec(body)?.[1]?.trim();
    const published = /<published>([^<]+)<\/published>/.exec(body)?.[1]?.trim();
    if (!id || !titleRaw || !published) continue;
    const title = cleanTitle(titleRaw);
    if (!title) continue;
    // 週報長影片：系列固定字尾「｜SGS 每週特價」，標題含「每週特價」即是。
    videos.push({ id, title, published, isWeekly: title.includes("每週特價") });
  }
  // 保險：照發布時間新→舊排，最多 SHORTS_MAX 支。
  videos.sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
  return videos.slice(0, SHORTS_MAX);
}

// ============================================================================
// 週報滯留（2026-12-06 shawn 決定）：輪播一天 5 支、只放 12 支，週報兩天
// 多就被刷掉，所以最新兩支週報故意釘在輪播最前面（新的第一張、舊的第二
// 張），一直到下一篇週報出現才換掉（約 6–7 天；分身每週四 20:00 做、
// 每週五 19:00 發）。技術坑：頻道 RSS 只回最新 15 支，週報 3 天後就不
// 在 RSS 裡，只靠 RSS 釘不住——所以釘選另外記在 data/pinned-weeklies.json
//（repo 裡的小資料檔，排程 scripts/update-pinned-weeklies.mjs 每天維護；
// 新週報延遲發布時舊片繼續釘著、不會消失）。
// 檔案是 build 時包進去的靜態 import，更新檔案要推上 GitHub 才生效
//（推檔即觸發 Vercel 重新部署）。
// ============================================================================

/** 檔案裡釘住的週報（最多兩支、新→舊），格式不對就回空陣列、不報錯。 */
export function getPinnedWeeklies(): ShortsVideo[] {
  const raw = (pinnedWeekliesData as unknown as { weeklies?: unknown })
    .weeklies;
  if (!Array.isArray(raw)) return [];
  const list: ShortsVideo[] = [];
  for (const item of raw) {
    const w = item as Partial<ShortsVideo>;
    if (typeof w.id !== "string" || typeof w.title !== "string") continue;
    if (typeof w.published !== "string" || Number.isNaN(Date.parse(w.published)))
      continue;
    list.push({
      id: w.id,
      title: w.title,
      published: w.published,
      isWeekly: true,
    });
  }
  list.sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
  return list.slice(0, 2);
}

/** 輪播最終順序（只給 /gacha 用；首頁 Shorts 預覽不走這裡）：
//   [新的週報（黃框 本週快報）, 舊的週報（灰框 上週快報）, 正常 Shorts…]
// RSS 裡的週報和檔案釘住的週報以 id 去重（RSS 的較新、優先）；還沒有上
// 一支週報時（像現在只有一支），就只有黃色那張，不憑空生一張舊的。
// 總數維持 SHORTS_MAX 支。 */
export function mergeWeeklyPins(rssVideos: ShortsVideo[]): ShortsVideo[] {
  const byId = new Map<string, ShortsVideo>();
  const fromRss = rssVideos.filter((v) => v.isWeekly);
  for (const v of [...fromRss, ...getPinnedWeeklies()]) {
    if (!byId.has(v.id)) byId.set(v.id, { ...v, isWeekly: true });
  }
  const weeklies = [...byId.values()]
    .sort((a, b) => Date.parse(b.published) - Date.parse(a.published))
    .slice(0, 2);
  const weeklyIds = new Set(weeklies.map((w) => w.id));
  const shorts = rssVideos.filter((v) => !v.isWeekly && !weeklyIds.has(v.id));
  const out: ShortsVideo[] = [];
  if (weeklies[0]) out.push({ ...weeklies[0], isPreviousWeekly: false });
  if (weeklies[1]) out.push({ ...weeklies[1], isPreviousWeekly: true });
  out.push(...shorts);
  return out.slice(0, SHORTS_MAX);
}
