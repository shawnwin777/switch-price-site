import SiteUpdates from "@/components/SiteUpdates";

export const metadata = {
  title: "更新資訊｜Shawn Game Studio",
  description:
    "Shawn Game Studio 網站工作日誌：從開站到現在的新功能與大改版紀錄。",
};

/** 更新資訊獨立頁（2026-12-12 shawn 定：首頁選單多一格太擠，
 *  導覽列不用顯示；完整工作日誌放這頁，/about 下方顯示最新 5 筆＋連結）。 */
export default function UpdatesPage() {
  return (
    <div className="narrow">
      <h1>🛠️ 更新資訊</h1>
      <p>網站工作日誌：從開站到現在做過的大更新，都記在這裡。</p>
      <SiteUpdates />
    </div>
  );
}
