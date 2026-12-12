// 成人內容登入門檻（2026-12-04，shawn 的決定）：色情遊戲必須同時
// 「已登入」＋「已勾選顯示成人內容」才顯示。動機：站上多少都會有
// 小朋友，過濾是為了減少他們好奇的機會。
//
// 這個檔案只能被 server component / route handler import（它 import
// next/headers＋supabase-server），絕對不要被 client component 引用。
// Client 端只收 boolean prop（isLoggedIn／showAdult）。
//
// 分層說明（給之後維護的人）：
// - 頁面層是唯一的門檻執行點：各列表頁呼叫 getShowAdult()，未登入
//   時一律 hideAdult=true，連 RPC／快取都不會拿到 show_adult。
// - RPC games_page_deals_order 刻意不做 auth.uid() 檢查：牆面走
//   getCachedGamesPage → createPublicClient()（anon key），RPC 裡
//   auth.uid() 永遠是 NULL；加了檢查會讓已登入的使用者也看不到，
//   所以 RPC 只信任呼叫端傳的 p_hide_adult（跟以前同一套信任模型）。
// - /api/search 不受此限：它是給 LINE 機器人用的對外 API，沒有
//   登入概念，預設行為不動。

import { cookies } from "next/headers";
import { createSupabaseServerClient } from "./supabase-server";
import { hasSupabaseAuthCookie } from "./auth-cookie";
import { ADULT_COOKIE_NAME, isShowAdultCookieValue } from "./adult-filter";

/** 是否已登入（Supabase Auth session 有效）。任何失敗／無 session
 *  都視為未登入，絕不拋錯、不讓未登入的使用者看到錯誤訊息。 */
export async function isLoggedIn(): Promise<boolean> {
  // 無 auth cookie＝確定未登入，跳過 getUser() 網路往返
  //（2026-12-12 CPU 優化；有 cookie 仍照常驗證，結果不變）。
  if (!hasSupabaseAuthCookie(cookies().getAll().map((c) => c.name))) {
    return false;
  }
  try {
    const supabase = createSupabaseServerClient();
    const { data } = await supabase.auth.getUser();
    return !!data.user;
  } catch {
    return false;
  }
}

/** 成人內容是否可顯示：必須同時「已勾選」＋「已登入」。
 *  先看 cookie（便宜、不用打網路），有勾才去驗登入狀態。 */
export async function getShowAdult(): Promise<boolean> {
  if (!isShowAdultCookieValue(cookies().get(ADULT_COOKIE_NAME)?.value)) {
    return false;
  }
  return isLoggedIn();
}

/** getShowAdult 的反義：列表頁傳給 fetch／快取用的 hideAdult。 */
export async function getHideAdult(): Promise<boolean> {
  return !(await getShowAdult());
}

/** 列表頁一次取齊：showAdult（過濾用）＋isLoggedIn（勾選框顯示用）。
 *  只打一次 getUser：有勾 cookie 時 showAdult = isLoggedIn；沒勾時
 *  showAdult=false，但仍要知道登入狀態（未登入顯示登入提示）。 */
export async function getAdultState(): Promise<{
  showAdult: boolean;
  isLoggedIn: boolean;
}> {
  const cookieSet = isShowAdultCookieValue(
    cookies().get(ADULT_COOKIE_NAME)?.value
  );
  const loggedIn = await isLoggedIn();
  return { showAdult: cookieSet && loggedIn, isLoggedIn: loggedIn };
}
