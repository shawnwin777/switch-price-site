import type { MetadataRoute } from "next";

// robots.txt（2026-12-07 SEO 第一批，虎皮健檢 Critical 1）：
// 之前 robots.txt 是 404，Google 只能靠連結慢慢爬。允許全部爬蟲，
// 擋掉非內容路徑（API、登入、管理、舊測試頁），sitemap 指向 /sitemap.xml。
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
    ],
    sitemap: "https://shawn-game-studio.vercel.app/sitemap.xml",
  };
}
