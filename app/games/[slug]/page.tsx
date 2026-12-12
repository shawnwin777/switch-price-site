import { notFound } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import {
  cheapestPrice,
  getComments,
  isPriceOnSale,
  overlayMyGameFlags,
} from "@/lib/data";
import {
  getCachedBlockedUserIds,
  getCachedCommentsPublic,
  getCachedGamePublic,
  getCachedRelatedGames,
} from "@/lib/cached-data";
import { hasSupabaseAuthCookie } from "@/lib/auth-cookie";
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

// 詳情頁專屬 metadata（2026-12-07 SEO 第一批，虎皮健檢 Critical 2）：
// 之前每頁 title 都是「Shawn Game Studio」，Google 眼中數千頁長一樣。
// 現在每頁 title 帶遊戲名＋台灣價／特價，description 帶台幣價與折數，
// og:image 用遊戲封面，canonical 指自己。只動 <head>，頁面可見內容不變。
// 抓不到遊戲或查詢失敗時回 {}，沿用 layout 的全站預設，不讓頁面炸掉。
export async function generateMetadata({
  params,
}: {
  params: { slug: string };
}): Promise<Metadata> {
  let game: Awaited<ReturnType<typeof getCachedGamePublic>>;
  try {
    game = await getCachedGamePublic(params.slug);
  } catch {
    return {};
  }
  if (!game) return {};
  // 色情遊戲頁加 noindex（2026-12-07，shawn 批准）：Google 不要收錄，
  // 搜尋遊戲名時標題／描述不會出現在搜尋結果裡，保護網站整體形象。
  // 判斷用 DB is_porn 生成欄位（select("*") 一定有），標題 pattern 當備援。
  const isAdult =
    game.is_porn === true ||
    isPornTitle(game.title_zh) ||
    isPornTitle(game.title_en);
  const name = game.title_zh || game.title_en || params.slug;
  const platform = game.platform ?? "Switch";
  // 價格優先台灣價（本站主力客群），沒有台灣價才用最低價。
  const twPrice =
    game.prices.find((p) => p.country === "TW" && p.price_twd != null) ??
    null;
  const price = twPrice ?? cheapestPrice(game.prices);
  const priceTwd = price?.price_twd ?? null;
  const onSale = price ? isPriceOnSale(price) : false;
  const discount = price?.discount_pct ?? 0;
  const fmt = (n: number) => n.toLocaleString("en-US");
  const siteSuffix = "｜Shawn Game Studio";
  let title: string;
  if (priceTwd === 0) {
    title = `${name} ${platform} 免費${siteSuffix}`;
  } else if (priceTwd != null && onSale && discount > 0) {
    title = `${name} ${platform} 特價 NT$${fmt(priceTwd)}（-${discount}%）${siteSuffix}`;
  } else if (priceTwd != null) {
    title = `${name} ${platform} NT$${fmt(priceTwd)}${siteSuffix}`;
  } else {
    title = `${name} ${platform}${siteSuffix}`;
  }
  const saleEnd =
    onSale && price?.sale_end
      ? new Date(price.sale_end).toLocaleDateString("zh-TW", {
          timeZone: "Asia/Taipei",
        })
      : null;
  let description: string;
  if (twPrice && priceTwd != null) {
    if (onSale && discount > 0 && saleEnd) {
      const original =
        twPrice.regular_raw != null && twPrice.regular_raw > priceTwd
          ? `（原價 NT$${fmt(twPrice.regular_raw)}，-${discount}%）`
          : `（-${discount}%）`;
      description = `《${name}》${platform} 台灣特價 NT$${fmt(priceTwd)}${original}，特價至 ${saleEnd}。Shawn Game Studio 跨區比價，查 35 國價格與歷史低價。`;
    } else {
      description = `《${name}》${platform} 台灣售價 NT$${fmt(priceTwd)}。Shawn Game Studio 跨區比價，查 35 國價格與歷史低價。`;
    }
  } else if (priceTwd != null) {
    description = `《${name}》${platform} 最低 NT$${fmt(priceTwd)}（${price?.country ?? ""}）。Shawn Game Studio 跨區比價，查 35 國價格與歷史低價。`;
  } else {
    description = `《${name}》${platform} 遊戲資訊、跨區比價與歷史低價。Shawn Game Studio。`;
  }
  const cover =
    game.cover_url && game.cover_url.startsWith("http")
      ? game.cover_url
      : "https://shawn-game-studio.vercel.app/og-image.png";
  return {
    title,
    description,
    ...(isAdult ? { robots: { index: false, follow: true } } : {}),
    alternates: { canonical: `/games/${params.slug}` },
    openGraph: {
      title,
      description,
      images: [{ url: cover, alt: name }],
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [cover],
    },
  };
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
  // 無 auth cookie＝確定未登入，跳過 getUser() 網路往返
  //（2026-12-12 CPU 優化；有 cookie 仍照常驗證）。
  const hasAuthCookie = hasSupabaseAuthCookie(
    cookies().getAll().map((c) => c.name)
  );
  const [user, game0, blockedUserIds] = await Promise.all([
    hasAuthCookie
      ? db.auth.getUser().then(({ data }) => data.user)
      : Promise.resolve(null),
    getCachedGamePublic(params.slug).catch(() => undefined),
    getCachedBlockedUserIds().catch(() => [] as string[]),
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
  // overlay 與留言沒有依賴關係，平行跑。2026-12-12 CPU 優化後：
  // 已登入者留言即時查（發了立刻看得到），未登入走公開快取；
  // 相關內容走 1 小時快取（表不存在時回空分組、頁面不 500）。
  const [[game], comments, related] = await Promise.all([
    userId
      ? overlayMyGameFlags(db, [game0], userId)
      : Promise.resolve([game0]),
    // 未登入（爬蟲／匿名絕大多數）留言走 120 秒公開快取；
    // 已登入即時查，發留言立刻看得到。相關內容走 1 小時快取，
    // key 含 hideAdult，成人過濾不共用。
    userId
      ? getComments(db, game0.id, userId, new Set(blockedUserIds))
      : getCachedCommentsPublic(
          game0.id,
          [...blockedUserIds].sort().join(",")
        ),
    getCachedRelatedGames(game0.id, hideAdult),
  ]);

  // JSON-LD（2026-12-07 SEO 第二批）：Product＋Offer，只寫已驗證的事實、
  // 跟頁面可見內容一致（價格選擇跟 generateMetadata 同一套：台灣價優先、
  // 沒有台灣價才用最低價；priceValidUntil＝可見「特價至」那天的台北日期）。
  // 色情遊戲不輸出（跟 noindex 同一套判斷：不把成人內容餵給搜尋引擎）。
  // 沒有價格時只寫 Product 本體、不寫 offers，不捏數字。
  const jsonLd = (() => {
    const isAdult =
      game.is_porn === true ||
      isPornTitle(game.title_zh) ||
      isPornTitle(game.title_en);
    if (isAdult) return null;
    const name = game.title_zh || game.title_en || params.slug;
    const twPrice =
      game.prices.find((p) => p.country === "TW" && p.price_twd != null) ??
      null;
    const price = twPrice ?? cheapestPrice(game.prices);
    const priceTwd = price?.price_twd ?? null;
    const onSale = price ? isPriceOnSale(price) : false;
    const url = `https://shawn-game-studio.vercel.app/games/${params.slug}`;
    const product: Record<string, unknown> = {
      "@context": "https://schema.org",
      "@type": "Product",
      name,
      url,
    };
    if (game.cover_url && game.cover_url.startsWith("http")) {
      product.image = game.cover_url;
    }
    if (priceTwd != null) {
      const offer: Record<string, unknown> = {
        "@type": "Offer",
        priceCurrency: "TWD",
        price: priceTwd,
        availability: "https://schema.org/InStock",
        url,
      };
      if (onSale && price?.sale_end) {
        const end = new Date(price.sale_end);
        if (!Number.isNaN(end.getTime())) {
          offer.priceValidUntil = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Taipei",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(end);
        }
      }
      product.offers = offer;
    }
    return product;
  })();

  return (
    <>
      {jsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
          }}
        />
      )}
      <GameDetailClient
        game={game}
        initialComments={comments}
        collectedByMe={game.collected_by_me}
        purchasedByMe={game.purchased_by_me}
        related={related}
      />
    </>
  );
}

