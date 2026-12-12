import type { MetadataRoute } from "next";
import { createPublicClient } from "@/lib/supabase-public";

// SGS sitemap（2026-12-07 SEO 第一批，虎皮健檢 Critical 1）：
// Google 之前幾乎沒索引本站，主因是 sitemap.xml 與 robots.txt 都是 404。
// 遊戲頁約 32,600 款（具名＋非色情），單一 sitemap 上限 50,000 個 URL，裝得下。
// 每天重建一次即可（遊戲清單每天新增少量；Google 每天抓一次就夠）。
export const revalidate = 86400;

const SITE_URL = "https://shawn-game-studio.vercel.app";

// 內容頁清單（2026-12-07 B 方案：首頁搬回根目錄 /，sitemap 直接列 /；
// 舊 /home 由 middleware 301 轉到 /，不列入 sitemap——
// Google 建議不要把轉址 URL 放進 sitemap）。
const STATIC_PAGES: {
  path: string;
  priority: number;
  changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
}[] = [
  { path: "/", priority: 1.0, changeFrequency: "daily" },
  { path: "/switch-price", priority: 0.9, changeFrequency: "daily" },
  { path: "/steam", priority: 0.9, changeFrequency: "daily" },
  { path: "/deals", priority: 0.9, changeFrequency: "daily" },
  { path: "/console", priority: 0.9, changeFrequency: "daily" },
  { path: "/new-releases", priority: 0.8, changeFrequency: "daily" },
  { path: "/bestsellers", priority: 0.8, changeFrequency: "daily" },
  { path: "/historical-low", priority: 0.8, changeFrequency: "weekly" },
  { path: "/near-low", priority: 0.8, changeFrequency: "weekly" },
  { path: "/upcoming", priority: 0.7, changeFrequency: "weekly" },
  { path: "/ranking", priority: 0.7, changeFrequency: "daily" },
  { path: "/gacha", priority: 0.7, changeFrequency: "weekly" },
  { path: "/nso", priority: 0.7, changeFrequency: "weekly" },
  { path: "/taiwan", priority: 0.7, changeFrequency: "weekly" },
  { path: "/search", priority: 0.5, changeFrequency: "monthly" },
  { path: "/about", priority: 0.5, changeFrequency: "monthly" },
  { path: "/updates", priority: 0.4, changeFrequency: "weekly" },
  { path: "/privacy", priority: 0.3, changeFrequency: "monthly" },
  { path: "/terms", priority: 0.3, changeFrequency: "monthly" },
];

const PAGE_SIZE = 1000;
const CONCURRENCY = 6;

interface GameSlugRow {
  slug: string;
  created_at: string | null;
}

// 全部遊戲 slug：具名（is_unnamed = false）＋非色情（is_porn = false）。
// 未具名遊戲只有編號、沒有標題，不出現在牆面／搜尋，也不進 sitemap；
// 色情遊戲未登入看不到（站內成人過濾），同樣不進 sitemap。
// PostgREST 單次最多 1000 列，分頁平行抓；32,600 列約 33 頁。
async function fetchGameSlugs(): Promise<GameSlugRow[]> {
  const db = createPublicClient();
  const { count, error: countError } = await db
    .from("games")
    .select("slug", { count: "exact", head: true })
    .eq("is_unnamed", false)
    .eq("is_porn", false);
  if (countError || !count) {
    console.warn("[sitemap] 遊戲總數查詢失敗：", countError?.message);
    return [];
  }
  const pages = Math.ceil(count / PAGE_SIZE);
  const rows: GameSlugRow[] = [];
  for (let start = 0; start < pages; start += CONCURRENCY) {
    const batch = await Promise.all(
      Array.from(
        { length: Math.min(CONCURRENCY, pages - start) },
        (_, i) => {
          const page = start + i;
          return db
            .from("games")
            .select("slug,created_at")
            .eq("is_unnamed", false)
            .eq("is_porn", false)
            .order("slug")
            .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
        }
      )
    );
    for (const { data, error } of batch) {
      if (error) {
        console.warn("[sitemap] 遊戲 slug 分頁查詢失敗：", error.message);
        continue;
      }
      if (data) rows.push(...(data as GameSlugRow[]));
    }
  }
  return rows;
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const games = await fetchGameSlugs();
  const staticEntries: MetadataRoute.Sitemap = STATIC_PAGES.map((p) => ({
    url: `${SITE_URL}${p.path}`,
    changeFrequency: p.changeFrequency,
    priority: p.priority,
  }));
  // 遊戲頁只寫 loc＋lastmod：Google 已說明忽略 priority／changefreq，
  // 少寫這兩欄可把 sitemap 壓到 ~4MB（Vercel serverless 回應上限 6MB）。
  const gameEntries: MetadataRoute.Sitemap = games.map((g) => ({
    url: `${SITE_URL}/games/${g.slug}`,
    lastModified: g.created_at ? new Date(g.created_at) : undefined,
  }));
  return [...staticEntries, ...gameEntries];
}
