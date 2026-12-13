import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseAnonKey, supabaseUrl } from "./lib/supabase-env";
import { hasSupabaseAuthCookie } from "./lib/auth-cookie";
import slugRedirects from "./data/slug-redirects.json";

// 被刪遊戲的 301 轉址（2026-12-04 合併 v4：52,068 → 49,294，刪 2,774 列）。
// 對照表 data/slug-redirects.json（舊 slug → 保留列 slug，6,502 筆，
// 由 merge v4 的 merge_map＋線上資料重建；見該檔 _meta 說明）。
// 只有 /games/<slug> 且 slug 在表內才轉址；其他路徑不受影響。
function getSlugRedirect(pathname: string): string | null {
  if (!pathname.startsWith("/games/")) return null;
  const slug = pathname.slice("/games/".length).split("/")[0];
  if (!slug) return null;
  const target =
    (slugRedirects as { redirects?: Record<string, string> }).redirects?.[
      slug
    ] ?? null;
  return target ? `/games/${target}` : null;
}

// Supabase Auth session 刷新中介層（標準 @supabase/ssr 寫法）。
// 每個請求都用 getUser() 刷新 session，確保登入狀態在 server component
// 與 route handler 都讀得到；不做擋路（未登入也能看公開頁面，
// 需要登入的操作由各 API 路由自己回 401，前端再導向 /login）。
// 舊首頁路徑 /home 永久轉到 /（2026-12-07 B 方案：首頁搬回根目錄，
// /home 不再是頁面；不跑 auth，省一次往返。真正的 301 在這裡，
// app/home/page.tsx 另有 permanentRedirect 當備援）。
function getHomeRedirect(pathname: string): string | null {
  if (pathname === "/home") return "/";
  return null;
}

// 掃站爬蟲黑名單（2026-12-12：SemrushBot 12 小時掃 3.2K 次遊戲頁、
// 佔總請求 84%，把 Fluid CPU 免費額度燒到 91.4%）。命中直接 403，
// 不渲染、不打 DB/Auth，成本最低。SEO 工具與 AI 訓練爬蟲對本站
// 沒有價值；Googlebot/Bingbot（搜尋收錄）、oai-searchbot（AI 搜尋
// 引用）、facebookexternalhit/Discordbot（社群預覽）不在名單內。
const BLOCKED_BOT_UA =
  /SemrushBot|AhrefsBot|MJ12bot|DotBot|BLEXBot|DataForSeoBot|serpstatbot|ZoominfoBot|PetalBot|Bytespider|GPTBot|ClaudeBot|CCBot|Amazonbot|meta-externalagent|barkrowler|magpie-crawler|ImagesiftBot|TurnitinBot|Seekport/i;

export async function middleware(request: NextRequest) {
  // 黑名單爬蟲最先擋，連轉址與 auth 都不跑。
  const ua = request.headers.get("user-agent") ?? "";
  if (BLOCKED_BOT_UA.test(ua)) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  // 舊首頁網址先 301（不跑 auth，省一次往返）。
  const homeRedirect = getHomeRedirect(request.nextUrl.pathname);
  if (homeRedirect) {
    return NextResponse.redirect(new URL(homeRedirect, request.url), 301);
  }
  // 被刪遊戲的舊網址先 301（不跑 auth，省一次往返）。
  const redirectTarget = getSlugRedirect(request.nextUrl.pathname);
  if (redirectTarget) {
    return NextResponse.redirect(new URL(redirectTarget, request.url), 301);
  }

  // 沒有 auth cookie＝確定未登入（匿名訪客／爬蟲佔絕大多數），
  // 跳過 getUser() 網路往返（2026-12-12 CPU 優化：middleware 佔
  // Fluid CPU 23%，主因是每個請求都打 Supabase Auth）。
  if (
    !hasSupabaseAuthCookie(request.cookies.getAll().map((c) => c.name))
  ) {
    return NextResponse.next({ request });
  }

  const supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
      },
    },
  });

  // 刷新 session（同時驗證 access token 是否仍有效）。
  await supabase.auth.getUser();

  return supabaseResponse;
}

export const config = {
  matcher: [
    // 全部路徑都跑 session 刷新，排除靜態資源與圖片。
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|json|js|webmanifest)$).*)",
  ],
};
