import Link from "next/link";
import { redirect } from "next/navigation";
import { getCachedNewReleasesPage } from "@/lib/cached-data";
import { cheapestPrice, NEW_RELEASES_PAGE_SIZE } from "@/lib/data";
import { pageWindow } from "@/lib/pagination";
import { formatTwd } from "@/lib/format";
import { getAdultState } from "@/lib/adult-auth";
import AdultToggle from "@/components/AdultToggle";
import RankCover from "@/components/RankCover";
import PaginationFab from "@/components/PaginationFab";
import BackButton from "@/components/BackButton";
import BackToTop from "@/components/BackToTop";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "新上市遊戲｜Shawn Game Studio",
};

/** "2026-04-10" → "2026/04/10"（直接切字串，不經過時區換算）。 */
function fmtDate(d: string | null | undefined): string {
  if (!d) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  return m ? `${m[1]}/${m[2]}/${m[3]}` : d;
}

/** 新上市遊戲列表頁（/new-releases，2026-12-06 新增）：
 *  最近 30 天內上市的遊戲（上市日含今天，未來上市不算），
 *  最新上市的排最前面。不管有沒有特價都算——新上市跟特價沒關係
 *  （shawn 2026-12-06 原則）。版式、分頁、快取、成人門檻比照
 *  /upcoming；牆頂快捷卡「🔥 新上市遊戲」連到這裡（之前連
 *  /switch-price?new=1 牆面篩選，篩選本身留著不動）。 */
export default async function NewReleasesPage({
  searchParams,
}: {
  searchParams: { page?: string };
}) {
  const page = Math.max(1, parseInt(searchParams.page ?? "1", 10) || 1);
  // 成人 opt-in（2026-12-04，登入才能看）：必須同時已登入＋已勾選
  // 才顯示色情遊戲，預設隱藏（見 lib/adult-auth.ts）。
  const { showAdult, isLoggedIn } = await getAdultState();
  const hideAdult = !showAdult;
  // 快取 getter 查詢失敗（unavailable）時拋錯（不快取「資料補充中」
  // 的空結果）；接住後照樣顯示「資料補充中」，畫面不變，下次請求會
  // 重查（2026-11-23 改）。
  let result;
  try {
    result = await getCachedNewReleasesPage(page, hideAdult);
  } catch {
    result = {
      games: [],
      total: 0,
      page,
      totalPages: 0,
      unavailable: true,
    };
  }
  const offset = (result.page - 1) * NEW_RELEASES_PAGE_SIZE;
  // 頁數超出範圍時導回最後一頁。
  if (!result.unavailable && result.total > 0 && page > result.totalPages) {
    redirect(`/new-releases?page=${result.totalPages}`);
  }

  return (
    <>
      <BackButton />
      <BackToTop />
      <h1>🔥 新上市遊戲</h1>
      <p className="muted">
        最近 30 天內上市的遊戲，最新上市的排最前面。不管有沒有特價都算，
        沒特價的顯示原價。上市日期來自各區官方目錄，每小時更新一次。
      </p>
      <div className="filter-row">
        <AdultToggle showAdult={showAdult} isLoggedIn={isLoggedIn} />
      </div>
      {result.unavailable ? (
        <div className="empty">
          <p>
            上市日期資料補充中——正在從各區目錄把上市日期補進來，
            補好後這裡會列出新上市的遊戲。
          </p>
        </div>
      ) : result.total === 0 ? (
        <div className="empty">
          <p>目前沒有新上市的遊戲。</p>
        </div>
      ) : (
        <>
          <p className="muted">共 {result.total} 款最近 30 天上市。</p>
          <div className="rank-list four-col">
            {result.games.map((game, i) => {
              const cheapest = cheapestPrice(game.prices);
              return (
                <div key={game.id} className="rank-row">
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
                      上市 {fmtDate(game.release_date)}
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
                        {game.platform ?? "Switch"}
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
                    <div className="rank-num">{offset + i + 1}</div>
                  </Link>
                </div>
              );
            })}
          </div>
          {result.totalPages > 1 && (
            <nav className="pagination" aria-label="分頁">
              {result.page > 1 && (
                <Link
                  className="chip"
                  href={`/new-releases?page=${result.page - 1}`}
                  style={{ textDecoration: "none" }}
                >
                  ← 上一頁
                </Link>
              )}
              {pageWindow(result.page, result.totalPages).map((n, i) =>
                n === "…" ? (
                  <span key={`e${i}`} className="ellipsis">
                    …
                  </span>
                ) : (
                  <Link
                    key={n}
                    className={`chip page-num ${
                      n === result.page ? "active" : ""
                    }`}
                    href={`/new-releases?page=${n as number}`}
                    style={{ textDecoration: "none" }}
                    aria-current={n === result.page ? "page" : undefined}
                  >
                    {n}
                  </Link>
                )
              )}
              {result.page < result.totalPages && (
                <Link
                  className="chip"
                  href={`/new-releases?page=${result.page + 1}`}
                  style={{ textDecoration: "none" }}
                >
                  下一頁 →
                </Link>
              )}
            </nav>
          )}
          <PaginationFab
            page={result.page}
            totalPages={result.totalPages}
            basePath="/new-releases"
          />
        </>
      )}
    </>
  );
}
