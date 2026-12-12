/**
 * 網站更新資訊（2026-12-12 shawn 定：完整列表在 /updates 獨立頁，
 * /about 下方顯示最新 5 筆；首頁選單與導覽列不顯示，太擠）。
 * 只寫大項跟日期，讓玩家看得出
 * 網站一直在更新；之後有新功能上線，在陣列最前面加一筆即可。
 */
export interface SiteUpdate {
  date: string; // YYYY-MM-DD（台北時間上線日）
  title: string;
  href?: string;
}

export const SITE_UPDATES: SiteUpdate[] = [
  { date: "2026-12-12", title: "Steam 特價獨立頁上線：搜尋、類別、語言、評價篩選", href: "/steam" },
  { date: "2026-12-12", title: "PC 特價改名「更多PC特價」，首頁新增 STEAM 入口" },
  { date: "2026-12-12", title: "Steam／Xbox／PS 等平台特價改為每 6 小時更新" },
  { date: "2026-12-12", title: "封鎖掃站爬蟲，網站速度更穩定" },
  { date: "2026-12-08", title: "免費區新增 Steam 限時免費", href: "/steam?price=free" },
  { date: "2026-12-07", title: "特價頁載入加速，搜尋引擎收錄優化" },
  { date: "2026-12-06", title: "Switch 新增遊戲類型與中文語言篩選", href: "/switch-price" },
  { date: "2026-12-06", title: "PC／家機特價新增「新上市」篩選" },
  { date: "2026-12-05", title: "Switch 新增遊玩人數篩選，預告片改站內播放" },
  { date: "2026-12-04", title: "重複遊戲合併，詳情頁新增同系列與 DLC 連結" },
  { date: "2026-12-04", title: "全平台查價與問 AI 上線", href: "/gacha" },
  { date: "2026-12-04", title: "成人內容預設隱藏，登入後可自行開啟" },
  { date: "2026-12-04", title: "可安裝成 App，LINE 官方帳號上線" },
  { date: "2026-12-02", title: "LINE 查價機器人上線" },
  { date: "2026-11-26", title: "Shawn Game Studio 正式上線" },
  { date: "2026-11-26", title: "特價擴充 Steam／Xbox／PS／EA／Ubisoft／Fanatical" },
  { date: "2026-11-25", title: "會員登入、收藏與留言功能上線" },
  { date: "2026-11-23", title: "PC 遊戲特價、NSO 會員比價、接近歷史低價上線" },
  { date: "2026-11-23", title: "Switch 2、DLC 與組合包加入比價" },
  { date: "2026-11-17", title: "即將上市與歷史低價入口上線" },
  { date: "2026-11-16", title: "Switch 跨區比價站誕生" },
];
