import {
  getCachedDealsPage,
  getCachedGamesPagePublic,
  getCachedPsDeals,
  getCachedShorts,
  getCachedXboxConsoleDeals,
  getCachedXboxPcDeals,
} from "@/lib/cached-data";
import { isPriceOnSale } from "@/lib/data";
import type { DealsCarouselItem } from "@/lib/deals-carousel";
import { filterPornItems } from "@/lib/adult-filter";
import type { ShortsVideo } from "@/lib/youtube-shorts";
import HomeMenu, { type HomePreviewItem, type HomePreviews } from "@/components/HomeMenu";

export const metadata = {
  title: "Shawn Game Studio｜遊戲比價首頁",
  description:
    "Switch 跨區比價、PC 與家機特價、NSO 會員跨區比價、歷史低價：價格取自各官方商店公開資料。",
  alternates: { canonical: "/" },
};

/** 首頁每小時重新抓一次預覽（ISR）：冷快取時外部來源約 10 秒內回來，
 *  之後 1 小時都吃快取；任一來源失敗只影響那一格預覽，不拖垮首頁。 */
export const revalidate = 3600;

/** 新首頁 /（2026-12-07 B 方案：從 /home 搬回根目錄，根路徑直接就是
 *  首頁、不再 307 轉址；舊 /home 由 middleware 301 轉到 /。
 *  2026-11-23 改版，shawn 定）：斜切抽屜式遊戲選單。
 *  左邊是斜切品牌板（SGS 標誌 public/sgs-logo.png）＋招牌語，
 *  右邊四個選單：SWITCH → /switch-price、PC GAMES → /deals、
 *  GAMING CONSOLE → /console、關於我 → /about（第四格，獨立成頁）；
 *  選單整體往下移，避開左邊的斜線。
 *  hover／點按選單時品牌板像抽屜一樣向左滑出、停住，露出預覽圖列
 *  （互動邏輯在 components/HomeMenu.tsx）。
 *  預覽圖全部用站上現成的官方圖：Switch 用站內特價遊戲的 Nintendo CDN
 *  封面；PC 用 Steam／Xbox PC 特價官方圖；家機用 Xbox／PS 特價官方圖。
 *  2026-11-23 下午 shawn 說下面兩組入口卡片（特價情報、會員・收藏）
 *  用不太到，整組刪掉——那些頁面（/upcoming、/near-low、
 *  /historical-low、/nso、/ranking、/taiwan）本身不動、還在站上，
 *  只是不在首頁列出來。選單圖標是 inline SVG，不用 emoji。 */

const PREVIEW_COUNT = 6;

/** 單一來源抓太久就放棄（回空陣列、該格顯示佔位），不讓首頁等它。 */
async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  try {
    return await Promise.race([
      p,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
    ]);
  } catch {
    return null;
  }
}

function fromDeal(item: DealsCarouselItem, source: string): HomePreviewItem {
  return {
    key: `${source}-${item.key}`,
    title: item.title,
    image: item.image,
    url: item.url,
    badge: item.badge,
    priceLine: item.priceLine,
    source,
    external: true,
  };
}

async function fetchSwitchPreviews(): Promise<HomePreviewItem[]> {
  const page = await withTimeout(
    getCachedGamesPagePublic({
      sort: "deals",
      onlySale: true,
      page: 1,
      mineIds: null,
      excludePurchasedIds: [],
      // 首頁是 ISR（不讀 cookie）：預覽永遠不顯示色情遊戲。
      hideAdult: true,
    }),
    30000
  );
  if (!page || page.error) return [];
  return page.games
    .filter((g) => g.cover_url && !g.cover_url.includes("placeholder"))
    .slice(0, PREVIEW_COUNT)
    .map((g) => {
      const priced = g.prices.filter((p) => p.price_twd != null);
      const cheapest =
        priced.length > 0
          ? priced.reduce((a, b) => (a.price_twd! <= b.price_twd! ? a : b))
          : null;
      const bestDiscount = Math.max(
        0,
        ...g.prices.filter(isPriceOnSale).map((p) => p.discount_pct ?? 0)
      );
      return {
        key: g.slug,
        title: g.title_zh,
        image: g.cover_url as string,
        url: `/games/${g.slug}`,
        badge: bestDiscount > 0 ? `-${bestDiscount}%` : "",
        // bestDiscount 只算還在特價的價格：特價已結束的遊戲
        // 徽章留空（HomeMenu 沒有 badge 就不渲染），不再掛 -%
        // 或「特價中」。預覽名單本身仍由 DB 的 has_sale 決定
        // （只看特價篩選），下次價格輪抓才會把它移出名單。
        priceLine:
          cheapest && cheapest.price_twd != null
            ? `最低 NT$ ${cheapest.price_twd.toLocaleString()}`
            : "查看各國價格",
        source: "Switch",
        external: false,
      } satisfies HomePreviewItem;
    });
}

async function fetchSteamPreviews(): Promise<HomePreviewItem[]> {
  const deals = await withTimeout(getCachedDealsPage(), 12000);
  return filterPornItems(deals?.steam ?? [], true)
    .slice(0, PREVIEW_COUNT)
    .map((i) => fromDeal(i, "Steam"));
}

async function fetchPcPreviews(): Promise<HomePreviewItem[]> {
  const [deals, xboxPc] = await Promise.all([
    withTimeout(getCachedDealsPage(), 12000),
    withTimeout(getCachedXboxPcDeals(), 12000),
  ]);
  // 更多PC特價預覽不混 Steam（2026-12-12 Steam 拉出獨立頁）：
  // Xbox PC 3 款＋Epic／GOG／免費遊戲補滿。
  const xbox = filterPornItems(xboxPc?.items ?? [], true)
    .slice(0, 3)
    .map((i) => fromDeal(i, "Xbox PC"));
  const others = [
    ...filterPornItems(deals?.epicDeals ?? [], true).slice(0, 2).map((i) => fromDeal(i, "Epic")),
    ...filterPornItems(deals?.gog ?? [], true).slice(0, 1).map((i) => fromDeal(i, "GOG")),
    ...filterPornItems(deals?.freeGames ?? [], true).slice(0, 2).map((i) => fromDeal(i, "免費遊戲")),
  ];
  return [...xbox, ...others].slice(0, PREVIEW_COUNT);
}

async function fetchConsolePreviews(): Promise<HomePreviewItem[]> {
  const [xboxConsole, ps] = await Promise.all([
    withTimeout(getCachedXboxConsoleDeals(), 12000),
    withTimeout(getCachedPsDeals(), 12000),
  ]);
  // 首頁預覽永遠不顯示色情遊戲（2026-12-04）。
  const xbox = filterPornItems(xboxConsole?.items ?? [], true)
    .slice(0, 3)
    .map((i) => fromDeal(i, "Xbox"));
  const psItems = filterPornItems(ps?.items ?? [], true)
    .slice(0, 3)
    .map((i) => fromDeal(i, "PlayStation"));
  return [...xbox, ...psItems];
}

/** 今天玩什麼？預覽：最新 4 支 YT Shorts（2026-12-04 shawn 決定）。
 *  抓不到（RSS 失敗／超時）回空陣列，該格顯示佔位、不拖垮首頁；
 *  getCachedShorts 本身 0 支就拋錯、不快取空結果，下次重建再重抓。 */
async function fetchGachaShorts(): Promise<ShortsVideo[]> {
  const videos = await withTimeout(getCachedShorts(), 12000);
  return (videos ?? []).slice(0, 4);
}

export default async function HomeLandingPage() {
  const [switchItems, steamItems, pcItems, consoleItems, gachaShorts] = await Promise.all([
    fetchSwitchPreviews(),
    fetchSteamPreviews(),
    fetchPcPreviews(),
    fetchConsolePreviews(),
    fetchGachaShorts(),
  ]);
  const previews: HomePreviews = {
    switch: switchItems,
    steam: steamItems,
    pc: pcItems,
    console: consoleItems,
    gachaShorts,
  };
  return <HomeMenu previews={previews} />;
}
