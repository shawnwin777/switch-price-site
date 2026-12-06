import type { Metadata } from "next";
import Link from "next/link";
import { getAdultState } from "@/lib/adult-auth";
import GachaClient from "@/components/GachaClient";
import SearchPanel from "@/components/SearchPanel";
import AiAskPanel from "@/components/AiAskPanel";
import ShortsCarousel from "@/components/ShortsCarousel";
import { getCachedShorts } from "@/lib/cached-data";
import { mergeWeeklyPins } from "@/lib/youtube-shorts";
import type { ShortsVideo } from "@/lib/youtube-shorts";

export const metadata: Metadata = {
  title: "今天玩什麼？｜Shawn Game Studio",
  description:
    "遊戲扭蛋：隨機推薦一款好遊戲，支援預算與折扣篩選；心裡有想玩的遊戲，也可以直接查價，Switch、Steam、Xbox、PS 與免費領取一次比價；不知道玩什麼、想比較兩款遊戲，問 AI 幫你推薦。",
};

/** 分頁：隨機扭蛋（預設）／遊戲查價（?tab=search）／問 AI（?tab=ai）。
 *  2026-12-04 shawn 決定：查價併進今天玩什麼？，兩個其實是差不多的東西，
 *  只留一個入口；/search redirect 到這裡（見 app/search/page.tsx）。
 *  問 AI 是第三個分頁（2026-12-04）：自然語言問問題，Gemini 用繁中回答，
 *  回答帶站上台灣真實價格（見 app/api/ai-ask/route.ts）。 */
type GachaTab = "gacha" | "search" | "ai";

export default async function GachaPage({
  searchParams,
}: {
  searchParams: { tab?: string; q?: string };
}) {
  const tab: GachaTab =
    searchParams.tab === "search"
      ? "search"
      : searchParams.tab === "ai"
        ? "ai"
        : "gacha";
  const q = (searchParams.q ?? "").trim().slice(0, 100);
  // 成人 opt-in（2026-12-04，登入才能看）：必須同時已登入＋已勾選
  // 才抽／查色情遊戲，預設不抽（見 lib/adult-auth.ts）。
  const { showAdult, isLoggedIn } = await getAdultState();
  // YT Shorts 輪播（2026-12-04）：頻道公開 RSS、每小時快取；抓不到
  // 就拋錯（getCachedShorts 不快取空結果），這裡接住、輪播安靜隱藏，
  // 整頁照常顯示，不讓 RSS 失敗拖垮 /gacha。
  // 週報滯留（2026-12-06）：最新兩支週報釘在最前面（新的第一張、舊的
  // 第二張），見 lib/youtube-shorts.ts 的 mergeWeeklyPins。
  const shorts = mergeWeeklyPins(
    await getCachedShorts().catch((): ShortsVideo[] => [])
  );
  const searchHref = q
    ? `/gacha?tab=search&q=${encodeURIComponent(q)}`
    : "/gacha?tab=search";

  return (
    <div className="container narrow gacha-shell" style={{ paddingBottom: 48 }}>
      <p className="gacha-kicker">CYBER LOTTERY · 賽博扭蛋</p>
      <h1 className="gacha-title">今天玩什麼？</h1>
      <p className="muted" style={{ marginTop: 0, lineHeight: 1.7 }}>
        遊戲扭蛋：隨機推薦一款好遊戲，不知道玩什麼的時候就抽一支；
        心裡有想玩的遊戲，直接用查價一次比價；想比較兩款遊戲、不知道
        哪款好玩，問 AI 幫你推薦。
      </p>

      {/* YT Shorts 輪播：標題正下方、分頁切換上方，兩個分頁都看得到。 */}
      <ShortsCarousel videos={shorts} />

      <div className="gacha-tabs" role="tablist" aria-label="找遊戲方式">
        <Link
          href="/gacha"
          role="tab"
          aria-selected={tab === "gacha"}
          className={`gacha-tab${tab === "gacha" ? " active" : ""}`}
        >
          🎲 隨機扭蛋
        </Link>
        <Link
          href={searchHref}
          role="tab"
          aria-selected={tab === "search"}
          className={`gacha-tab${tab === "search" ? " active" : ""}`}
        >
          🔍 遊戲查價
        </Link>
        <Link
          href="/gacha?tab=ai"
          role="tab"
          aria-selected={tab === "ai"}
          className={`gacha-tab${tab === "ai" ? " active" : ""}`}
        >
          🤖 問 AI
        </Link>
      </div>

      {tab === "search" ? (
        <SearchPanel q={q} showAdult={showAdult} isLoggedIn={isLoggedIn} />
      ) : tab === "ai" ? (
        <AiAskPanel />
      ) : (
        <GachaClient showAdult={showAdult} isLoggedIn={isLoggedIn} />
      )}

      {/* LINE 導流（2026-12-04）：頁面最底部，抽獎／查價結果之下。 */}
      <a
        href="https://line.me/R/ti/p/@518huxix"
        target="_blank"
        rel="noopener noreferrer"
        className="gacha-line-banner"
      >
        <span className="gacha-line-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M5 4h14a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3h-8.5L7 19.5v-3.5H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z"
              stroke="#06C755"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <text
              x="12"
              y="12.6"
              textAnchor="middle"
              fontSize="5.2"
              fontWeight="800"
              fill="#06C755"
            >
              LINE
            </text>
          </svg>
        </span>
        <span className="gacha-line-text">
          <span className="gacha-line-title">相同功能 LINE 上面也有囉！</span>
          <span className="gacha-line-sub">
            加 LINE 官方帳號 @518huxix，查價、扭蛋隨時用
          </span>
        </span>
        <span className="gacha-line-arrow" aria-hidden="true">
          →
        </span>
      </a>
    </div>
  );
}
