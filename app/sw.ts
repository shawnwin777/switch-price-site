/// <reference lib="webworker" />
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import {
  CacheFirst,
  ExpirationPlugin,
  Serwist,
  StaleWhileRevalidate,
} from "serwist";

declare const self: ServiceWorkerGlobalScope &
  SerwistGlobalConfig & {
    __SW_MANIFEST: (PrecacheEntry | string)[];
  };

// SGS PWA service worker (Serwist 9).
// 原則：只快取不會過期的靜態資源與遊戲封面；頁面與 /api 一律走網路，
// 價格、特價、庫存永遠拿最新資料，不快取。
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
    {
      // 遊戲封面（任天堂／Steam／IGDB 等官方 CDN）：30 天、最多 200 張。
      matcher: ({ request }) => request.destination === "image",
      handler: new CacheFirst({
        cacheName: "game-covers",
        plugins: [
          new ExpirationPlugin({
            maxAgeSeconds: 30 * 24 * 60 * 60,
            maxEntries: 200,
          }),
        ],
      }),
    },
  ],
});

serwist.addEventListeners();
