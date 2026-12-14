/** @type {import('next').NextConfig} */
const withSerwist = require("@serwist/next").default({
  swSrc: "app/sw.ts",
  swDest: "public/sw.js",
});

const nextConfig = {
  reactStrictMode: true,
  // 靜態頁生成逾時放寬到 180 秒（預設 60）：CI build 時外部來源
  // （Steam/Nintendo/Supabase）偶爾慢，2026-12-14 /bestsellers 因此
  // 逾時 3 次拖垮 DLC 目錄 workflow 的 build。
  staticPageGenerationTimeout: 180,
  async headers() {
    return [
      {
        headers: [
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          // CSP（2026-11-26 上架前補上；本站無外部腳本／字體，圖片來
          // 自多家官方 CDN 故 img-src 放寬為 https:；Next.js 內聯
          // 腳本與樣式需 unsafe-inline／unsafe-eval，否則水合會壞；
          // 瀏覽器端只連本站 /api 與 Supabase，故 connect-src 只放這兩處；
          // frame-src 只放 YouTube 兩個網域——/gacha 的 Shorts lightbox
          // 用 youtube-nocookie iframe 站內播放（2026-12-04 修）。
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob: https:",
              "font-src 'self' data:",
              "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
              "frame-src https://www.youtube-nocookie.com https://www.youtube.com",
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join("; "),
          },
        ],
        source: "/:path*",
      },
    ];
  },
};

module.exports = withSerwist(nextConfig);
