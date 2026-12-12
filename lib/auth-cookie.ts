// Supabase Auth cookie 是否存在（2026-12-12 CPU 優化）。
// @supabase/ssr 把 session 存在 sb-<project-ref>-auth-token cookie
//（太大時切成 .0/.1 分片）。沒有這個 cookie 就不可能已登入，
// 可以直接跳過 supabase.auth.getUser() 的網路往返——匿名訪客與
// 爬蟲佔絕大多數請求，這是 middleware 與各頁面最大的 CPU 來源。
// 注意：有 cookie 不代表 session 有效，仍要走 getUser() 驗證；
// 這裡只是「確定未登入」的快速路徑，不改變任何登入判斷結果。
const AUTH_COOKIE_RE = /^sb-.+-auth-token(\.\d+)?$/;

export function hasSupabaseAuthCookie(
  cookieNames: Iterable<string>
): boolean {
  for (const name of cookieNames) {
    if (AUTH_COOKIE_RE.test(name)) return true;
  }
  return false;
}
