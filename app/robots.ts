import type { MetadataRoute } from "next";

// robots.txt（2026-12-07 SEO 第一批，虎皮健檢 Critical 1）：
// 之前 robots.txt 是 404，Google 只能靠連結慢慢爬。允許全部爬蟲，
// 擋掉非內容路徑（API、登入、管理、舊測試頁），sitemap 指向 /sitemap.xml。
// 2026-12-12：SEO 工具與 AI 訓練爬蟲全站 Disallow（SemrushBot 掃站
// 燒掉 Vercel Fluid CPU 額度）；middleware 同步 403 硬擋，不守規矩的
// 也進不來。Googlebot/Bingbot/oai-searchbot 與社群預覽爬蟲維持允許。
const BLOCKED_BOTS = [
  "SemrushBot",
  "AhrefsBot",
  "MJ12bot",
  "DotBot",
  "BLEXBot",
  "DataForSeoBot",
  "serpstatbot",
  "ZoominfoBot",
  "PetalBot",
  "Bytespider",
  "GPTBot",
  "ClaudeBot",
  "CCBot",
  "Amazonbot",
  "meta-externalagent",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/api/",
          "/admin/",
          "/login",
          "/auth/",
          "/add",
          "/membership",
          "/embed-test",
        ],
      },
      ...BLOCKED_BOTS.map((userAgent) => ({
        userAgent,
        disallow: "/",
      })),
    ],
    sitemap: "https://shawn-game-studio.vercel.app/sitemap.xml",
  };
}
