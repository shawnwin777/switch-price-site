import { notFound } from "next/navigation";
import Link from "next/link";
import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { getComments, overlayMyGameFlags } from "@/lib/data";
import { getCachedGamePublic } from "@/lib/cached-data";
import { fetchRelatedGames } from "@/lib/related-games";
import {
  ADULT_COOKIE_NAME,
  isPornTitle,
  isShowAdultCookieValue,
} from "@/lib/adult-filter";
import GameDetailClient from "@/components/GameDetailClient";

// 404 備援（2026-12-04 合併 v4 後）：舊 slug 不在 301 轉址表時，
// 用 slug 猜標題、找最接近的遊戲建議（例如合併後唯一沒對照的
// Lost Lands: Dark Overlord 被刪列）。建議一律不過色情標題。
async function findSimilarGames(
  db: SupabaseClient,
  slug: string
): Promise<{ slug: string; title_zh: string | null }[]> {
  // tw-/hk-/game- 前綴去掉；連字號換空白；尾端純數字後綴去掉
  //（uniqueSlug 的 -<nsuid 末 6 碼>／-2 之類）。
  const term = decodeURIComponent(slug)
    .replace(/^(tw|hk|game)-/, "")
    .replace(/-/g, " ")
    .replace(/\s+\d+$/, "")
    .trim();
  // 逐字比對：標題裡的標點（例如 "Lost Lands: Dark Overlord" 的冒號）
  // 會讓整句 ilike 對不上，所以拆成單字、要求每個字都出現
  //（PostgREST and=(or(…),or(…))：每字在 title_zh 或 title_en 任一出現）。
  const words = term.split(/\s+/).filter((w) => w.length >= 2);
  if (words.length === 0) return [];
  const esc = (s: string) => s.replace(/[%_\\]/g, (m) => `\\${m}`);
  const andParts = words
    .map(
      (w) =>
        `or(title_zh.ilike.%${esc(w)}%,title_en.ilike.%${esc(w)}%)`
    )
    .join(",");
  const { data, error } = await db
    .from("games")
    .select("slug,title_zh,title_en")
    .eq("is_unnamed", false)
    .or(`and(${andParts})`)
    .limit(5);
  if (error || !data) return [];
  return (data as { slug: string; title_zh: string | null; title_en: string | null }[])
    .filter(
      (g) => !isPornTitle(g.title_zh) && !isPornTitle(g.title_en)
    )
    .slice(0, 5)
    .map((g) => ({ slug: g.slug, title_zh: g.title_zh }));
}

export const dynamic = "force-dynamic";

// 封鎖名單（service-role 讀 comment_blocks；表還沒建時回空集合、
// 頁面不 500；migration 跑完後自動生效）。
async function getBlockedUserIds(): Promise<Set<string>> {
  try {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from("comment_blocks")
      .select("user_id");
    if (error || !data) return new Set();
    return new Set(
      (data as { user_id: string }[]).map((r) => r.user_id)
    );
  } catch {
    return new Set();
  }
}

export default async function GameDetailPage({
  params,
}: {
  params: { slug: string };
}) {
  const db = createSupabaseServerClient();
  // auth 與快取遊戲沒有依賴關係，平行跑：未登入時 auth 很快回 null，
  // 登入時則省掉一次序列等待（Supabase 免費版單次往返約 0.3–0.4 秒）。
  // 2026-12-04：遊戲查詢失敗（逾時等）會拋錯（見 lib/data.ts
  // fetchGamePublicCore；拋錯不會被快取，下次重查）。這裡接住拋錯
  // 顯示「資料載入失敗」，不要讓錯誤頁炸掉、也不要誤判成 404
  // （跟 /ranking 頁 try/catch 後顯示「資料準備中」同一套做法；
  // undefined = 載入失敗、null = 真的查無此遊戲）。
  const [{ data: { user } }, game0, blockedUserIds] = await Promise.all([
    db.auth.getUser(),
    getCachedGamePublic(params.slug).catch(() => undefined),
    getBlockedUserIds(),
  ]);
  const userId = user?.id ?? null;
  if (game0 === undefined) {
    return (
      <div className="empty">
        <p>⚠️ 資料載入失敗，請稍後再試。</p>
      </div>
    );
  }
  if (!game0) {
    // 查無此遊戲：先試 404 備援（用 slug 猜標題找類似遊戲），
    // 有建議就顯示，沒建議才走標準 404。
    const suggestions = await findSimilarGames(db, params.slug).catch(
      () => []
    );
    if (suggestions.length > 0) {
      return (
        <div className="empty">
          <p>找不到這個遊戲了（可能已與重複的資料合併）。您是不是在找：</p>
          <ul>
            {suggestions.map((s) => (
              <li key={s.slug}>
                <Link href={`/games/${s.slug}`}>{s.title_zh ?? s.slug}</Link>
              </li>
            ))}
          </ul>
        </div>
      );
    }
    notFound();
  }
  // 成人 opt-in（2026-12-04，登入才能看）：相關內容預設不列色情遊戲，
  // 必須同時已登入＋已勾選「顯示成人內容（需登入）」才列。詳情頁本身
  // 不擋（使用者自己點進來的）。
  const hideAdult = !(
    user &&
    isShowAdultCookieValue(cookies().get(ADULT_COOKIE_NAME)?.value)
  );
  // 公開資料走快取；個人狀態（收藏／購買）即時補上。
  // overlay 與留言沒有依賴關係，平行跑；留言仍每次即時查（不進快取），
  // 發了留言要立刻看得到。相關內容同樣即時查（不進 getCachedGamePublic
  // 的 1 小時快取）：表不存在時回空分組、頁面不 500；shawn 跑完
  // migration＋回填後，相關內容立刻出現，不用等快取過期。
  const [[game], comments, related] = await Promise.all([
    userId
      ? overlayMyGameFlags(db, [game0], userId)
      : Promise.resolve([game0]),
    getComments(db, game0.id, userId, blockedUserIds),
    fetchRelatedGames(db, game0.id, hideAdult),
  ]);

  return (
    <GameDetailClient
      game={game}
      initialComments={comments}
      collectedByMe={game.collected_by_me}
      purchasedByMe={game.purchased_by_me}
      related={related}
    />
  );
}
