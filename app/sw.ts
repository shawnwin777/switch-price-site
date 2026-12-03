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

// 遊戲封面 CDN 白名單（2026-12-04）：舊 matcher 攔截所有圖片，連 YouTube
// 縮圖（i.ytimg.com）也被攔進 game-covers 快取，結果 /gacha 的 Shorts
// 縮圖 12 張全破。收緊成只快取真正會顯示的遊戲封面來源；白名單外的
// 圖片請求不攔截、直接走網路（舊快取裡若有 YouTube 縮圖殘留，也因
// matcher 不再命中而不會被取出來，自動失效）。
const COVER_IMAGE_HOSTS = new Set([
  "img-eshop.cdn.nintendo.net", // 任天堂 eShop 封面（DB cover_url）
  "cdn.akamai.steamstatic.com", // Steam 大圖
  "shared.akamai.steamstatic.com", // Steam header.jpg
  "cdn.cloudflare.steamstatic.com", // Steam（Cloudflare 前端）
  "images.igdb.com", // IGDB 封面／截圖
  "cdn1.epicgames.com", // Epic 免費遊戲圖
  "www.gamerpower.com", // GamerPower 縮圖
  "static.gamerpower.com", // GamerPower 縮圖（備用 host）
  "displaycatalog.mp.microsoft.com", // Xbox／Game Pass BoxArt／截圖
  "image.api.playstation.com", // PS 封面
  "cdn-ext.fanatical.com", // Fanatical 圖片
  "media.contentapi.ea.com", // EA packArt
  "store.ubisoft.com", // Ubisoft 圖片
  "res.cloudinary.com", // Cloudinary（封面／截圖，2026-11-24 決定，程式尚未引用）
]);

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
      // 遊戲封面（本站自己的圖片＋白名單上的封面 CDN）：30 天、最多 200 張。
      matcher: ({ request, url }) => {
        if (request.destination !== "image") return false;
        return (
          url.origin === self.origin || COVER_IMAGE_HOSTS.has(url.hostname)
        );
      },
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
