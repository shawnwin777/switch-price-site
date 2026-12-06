import Link from "next/link";
import { getCachedBestsellers } from "@/lib/cached-data";
import { cheapestPrice } from "@/lib/data";
import { formatTaipei, formatTwd } from "@/lib/format";
import { getAdultState } from "@/lib/adult-auth";
import AdultToggle from "@/components/AdultToggle";
import RankCover from "@/components/RankCover";
import BackButton from "@/components/BackButton";
import BackToTop from "@/components/BackToTop";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "熱門遊戲｜Shawn Game Studio",
};

/** 熱門遊戲列表頁（/bestsellers，2026-12-06 新增）：
 *  美國 Nintendo eShop 暢銷榜前 48 名（shawn 選方案 B 前 30 名，
 *  同日 12:20 改前 48 名＝四欄 12 排）。任天堂從來
 *  不公開逐遊戲的下載次數，榜單只有名次、沒有數字，且 2025-04-30 後
 *  改照近 3 天銷售額排——頁面只寫名次／款數，絕對不寫下載次數。
 *  地區是美國（台灣官方沒有公開榜單，見 lib/bestsellers.ts）。
 *  比對不上的跳過不硬湊，頁面誠實顯示實際比對到的款數；同款不同
 *  平台版本在榜單上是兩個名次，名次照榜單保留（不合併，合併會跳號）。
 *  版式比照 /new-releases（rank-list 四欄卡片格）；48 款一頁，不分頁。
 *  榜單每小時重抓一次，快取失敗時顯示「目前抓不到」，不拿舊榜單當新榜單。
 *  牆頂快捷卡「🏆 熱門遊戲」連到這裡。 */
export default async function BestsellersPage() {
  // 成人 opt-in（2026-12-04，登入才能看）：必須同時已登入＋已勾選
  // 才顯示色情遊戲，預設隱藏（見 lib/adult-auth.ts）。
  const { showAdult, isLoggedIn } = await getAdultState();
  const hideAdult = !showAdult;
  // 快取 getter 查詢失敗（unavailable／比對到 0 款）時拋錯（不快取
  // 空結果）；接住後顯示「目前抓不到榜單」，下次請求會重查
  // （跟準備上市／新上市同一套做法）。
  let result;
  try {
    result = await getCachedBestsellers(hideAdult);
  } catch {
    result = {
      items: [],
      chartTotal: 0,
      matchedTotal: 0,
      fetchedAt: "",
      source: "",
      unavailable: true,
    };
  }

  return (
    <>
      <BackButton />
      <BackToTop />
      <h1>🏆 熱門遊戲</h1>
      <p className="muted">
        美國 Nintendo eShop 暢銷榜前 48 名，依近期銷售排名。任天堂不公開
        下載次數，榜單只有名次、沒有下載數；台灣官方沒有公開榜單，所以
        先用美國榜。榜單每小時重新抓取一次。
      </p>
      <div className="filter-row">
        <AdultToggle showAdult={showAdult} isLoggedIn={isLoggedIn} />
      </div>
      {result.unavailable ? (
        <div className="empty">
          <p>目前抓不到任天堂暢銷榜，請稍後再試。</p>
        </div>
      ) : result.matchedTotal === 0 ? (
        <div className="empty">
          <p>暢銷榜上的遊戲目前都還沒比對到站內資料。</p>
        </div>
      ) : (
        <>
          <p className="muted">
            榜單前 {result.chartTotal} 名中，已比對到 {result.matchedTotal}{" "}
            款。
            {result.fetchedAt ? (
              <>榜單更新時間：{formatTaipei(result.fetchedAt)}（台北時間）。</>
            ) : null}
          </p>
          <div className="rank-list four-col">
            {result.items.map((item) => {
              const game = item.game;
              const cheapest = cheapestPrice(game.prices);
              return (
                <div key={`${item.rank}-${game.id}`} className="rank-row">
                  <div className="rank-info">
                    <div className="t">
                      <Link
                        href={`/games/${game.slug}`}
                        style={{ color: "var(--text)" }}
                      >
                        {game.title_zh}
                      </Link>
                    </div>
                    <div className="rank-meta">
                      暢銷榜第 {item.rank} 名
                      {cheapest ? (
                        <>
                          {" · "}最低 {formatTwd(cheapest.price_twd)}（
                          {cheapest.country_name ?? cheapest.country}）
                        </>
                      ) : (
                        " · 尚無價格"
                      )}
                    </div>
                    <div>
                      <span className="badge badge-platform">
                        {item.platform}
                      </span>{" "}
                      <span className="muted">
                        ♥ {game.collections_count} 人收藏 · 👍{" "}
                        {game.likes_count}
                      </span>
                    </div>
                  </div>
                  <Link href={`/games/${game.slug}`} className="rank-cover-link">
                    <RankCover
                      src={game.cover_url ?? "/covers/placeholder.svg"}
                      alt={game.title_zh}
                    />
                    <div className="rank-num">{item.rank}</div>
                  </Link>
                </div>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
