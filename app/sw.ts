/// <reference lib="webworker" />
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import { Serwist, StaleWhileRevalidate } from "serwist";

declare const self: ServiceWorkerGlobalScope &
  SerwistGlobalConfig & {
    __SW_MANIFEST: (PrecacheEntry | string)[];
  };

// SGS PWA service worker (Serwist 9).
// 原則：只快取不會過期的靜態資源；頁面、/api 與遊戲封面一律走網路，
// 價格、特價、庫存永遠拿最新資料，不快取。
// 遊戲封面不走 SW（2026-12-04，shawn 回報圖片時好時壞）：
// 直接開 IGDB 圖網址能顯示、站內詳情頁卻持續「圖片載入失敗」，
// 且不經 SW 的 ctfassets 封面都正常、經 SW CacheFirst 的 IGDB／
// 任天堂 CDN 封面會失敗，連重試 ?sgs_retry=N 也救不回來——
// SW 的 game-covers CacheFirst 是嫌疑最大的兇手。拿掉它，
// 封面跟 ctfassets 一樣直接走網路＋瀏覽器 HTTP 快取；
// CoverImage 的重試（3 次、?sgs_retry=N）繼續當瞬斷的安全網。
// 舊 game-covers 快取不會再被讀到（路由已移除），放著無害。
const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    {
      // Next.js 編譯產物（帶 hash 的 JS/CSS）：新版上線即失效，安全。
      matcher: /\/_next\/static\/.*/i,
      handler: new StaleWhileRevalidate({ cacheName: "next-static" }),
    },
    // 遊戲封面不經 SW（2026-12-04）：見上方說明。COVER_IMAGE_HOSTS
    // 白名單已移除（不再有任何路由引用它），封面直接走網路。
  ],
});

serwist.addEventListeners();
