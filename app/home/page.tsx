import { permanentRedirect } from "next/navigation";

// 舊首頁路徑 /home（2026-12-07 B 方案：首頁搬回根目錄 /，
// /home 永久轉到 /）。真正的 301 在 middleware.ts（跟被刪遊戲
// 的 301 同一套做法、請求還沒進路由就轉走，省一次 auth 往返）；
// 這裡是備援：萬一 middleware 沒攔到，頁面層再永久轉一次（308）。
// 首頁內容已搬到 app/page.tsx，本檔不再抓資料。
export default function HomeLegacyRedirect() {
  permanentRedirect("/");
}
