import AdultToggle from "@/components/AdultToggle";
import BackButton from "@/components/BackButton";
import BackToTop from "@/components/BackToTop";
import SteamDeals from "@/components/SteamDeals";
import { formatTaipei } from "@/lib/format";
import { loadSteamPage } from "@/lib/steam-page-data";
import { parseSteamQuery } from "@/lib/steam-core.mjs";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Steam 遊戲特價（台灣）｜Shawn Game Studio",
  description:
    "台灣區 Steam 特價清單：可搜尋遊戲名稱，依類型、單人／多人／合作、繁體中文、折扣、價格、好評與歷史低價篩選，含限時免費領取，每小時更新。",
  alternates: { canonical: "/steam" },
};

/** Steam 獨立頁（2026-12-12 shawn 定：Steam 資料最完整，拉出來做
 *  跟 Switch 比價頁一樣相對完整的獨立頁，不塞回 /deals 分頁）。
 *  上方搜尋只搜 Steam 特價清單；篩選／排序／分頁走 /api/steam-deals，
 *  初始 HTML 只帶當頁 30 款。資料口徑：折扣大→小取前 1500
 *  （本體 1200＋DLC 300）＋限時免費，不是台灣區全部特價。 */
export default async function SteamPage({
  searchParams,
}: {
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(searchParams)) {
    if (typeof v === "string") params.set(k, v);
  }
  const query = parseSteamQuery(params);
  const data = await loadSteamPage(query);
  const cov = data.coverage;

  return (
    <>
      <BackButton />
      <BackToTop />
      <h1 className="page-title">
        🔥 Steam 遊戲<span>特價</span>（台灣）
      </h1>
      <p className="muted">
        台灣區 Steam 特價完整細分：搜尋遊戲名稱，依遊戲類別、單人／多人／合作、
        繁體中文、折扣、價格與好評篩選，還有限時免費領取，每小時更新一次。
        只列台灣區——跨區帳號可能被鎖，這裡不做跨區切換。
      </p>
      <p className="muted">
        資料範圍：以折扣大到小取前 1500 款（本體前 1200＋DLC 前 300），
        不是台灣區全部
        {data.steamTotalCount > 0
          ? ` ${data.steamTotalCount.toLocaleString("zh-Hant-TW")} 款`
          : ""}
        特價；目前收錄 {data.listedCount.toLocaleString("zh-Hant-TW")} 款特價
        ＋限時免費 {data.limitedFreeCount} 款。
        類型／語言／評價資料覆蓋：類型 {cov.genre}/{cov.total}、
        玩家模式 {cov.player}/{cov.total}、語言 {cov.language}/{cov.total}、
        評論 {cov.review}/{cov.total}。
      </p>
      <p className="muted">
        資料更新：
        {data.fetchedAt ? formatTaipei(data.fetchedAt) : "尚無資料"}
        （台北時間每 6 小時刷新：00:00／06:00／12:00／18:00）
        {data.snapshotStale ? " · 本窗更新失敗，目前顯示上一窗資料" : ""}
        {data.historyLowAvailable
          ? " · 歷史低價資料來源：IsThereAnyDeal（台灣區）"
          : ""}
      </p>
      {data.steamFromFallback && (
        <p className="muted">
          ⚠️ Steam 資料暫時不完整：特價搜尋暫時抓不到，目前只顯示精選特價
          （不是完整清單）；每小時會重新抓取，恢復後自動回到完整清單。
        </p>
      )}
      <div className="filter-row">
        <AdultToggle showAdult={data.showAdult} isLoggedIn={data.isLoggedIn} />
      </div>
      <SteamDeals initial={data} />
      <p className="muted">
        更多 PC 平台特價（Xbox PC、Epic、GOG、免費遊戲等）請看{" "}
        <a href="/deals">更多PC特價 →</a>
      </p>
      <p className="muted">
        本頁遊戲名稱、圖片、價格、類型、語言與評論摘要取自 Steam 官方商店，
        歷史低價取自 IsThereAnyDeal，版權與商標歸各權利人所有；
        本站與 Valve、IsThereAnyDeal 均無關聯，亦未獲得其背書或授權。
      </p>
    </>
  );
}
