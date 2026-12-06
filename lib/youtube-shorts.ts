// ============================================================================
// YouTube Shorts 輪播（/gacha 標題正下方，2026-12-04 shawn 決定）：
// 頻道 Shawn Game Studio（UCs1-tBVIScJhNKa8lXmrtog）的公開 RSS，不用金鑰、
// 不用額度，直接抓最新影片；頻道原本只發 Shorts，但 2026-12-05 起多了
// 週報長影片（本週特價快報，16:9），RSS 最新一支就是週報——標題含
// 「每週特價」的即為週報（isWeekly），輪播裡黃框＋「本週快報」標籤區分。
// 抓取失敗回空陣列（頁面安靜隱藏整個區塊，不讓 /gacha 報錯）。
// 呼叫端用 lib/cached-data.ts 的 unstable_cache 包一層（1 小時）。
// ============================================================================

export interface ShortsVideo {
  /** YouTube videoId（Shorts 網址 /shorts/<id>、縮圖 i.ytimg.com/vi/<id>/）。 */
  id: string;
  /** 標題（已去掉結尾的 " #Shorts"）。 */
  title: string;
  /** 發布時間（ISO，台北時區顯示用）。 */
  published: string;
  /** 週報長影片（本週特價快報）：標題含「每週特價」，輪播黃框＋標籤區分。 */
  isWeekly?: boolean;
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
