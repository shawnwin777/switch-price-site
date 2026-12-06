import { NextResponse } from "next/server";

// 臨時測試（2026-12-06 Phase 0）：驗 Vercel 伺服器能不能打通 Epic GraphQL
// （本機 VM 打 store.epicgames.com/graphql 是 403 Cloudflare 挑戰頁）。
// 只回 HTTP 狀態＋paging.total，不寫任何資料；驗完就刪，不要留著。
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const EPIC_GRAPHQL_URL = "https://store.epicgames.com/graphql";

const QUERY = `
  query searchStore($country: String!, $count: Int, $start: Int, $sortBy: String, $onSale: Boolean, $category: String) {
    Catalog {
      searchStore(country: $country, count: $count, start: $start, sortBy: $sortBy, onSale: $onSale, category: $category) {
        paging { total count }
        elements { title }
      }
    }
  }
`;

export async function GET() {
  const started = Date.now();
  try {
    const res = await fetch(EPIC_GRAPHQL_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": "shawn-game-studio-deals-page/1.0",
      },
      body: JSON.stringify({
        query: QUERY,
        variables: {
          country: "TW",
          count: 1,
          start: 0,
          sortBy: "discountPercentage",
          onSale: true,
          category: "games",
        },
      }),
      signal: AbortSignal.timeout(20000),
    });
    const text = await res.text();
    let total: number | null = null;
    try {
      const data = JSON.parse(text) as {
        data?: { Catalog?: { searchStore?: { paging?: { total?: number } } } };
      };
      total = data?.data?.Catalog?.searchStore?.paging?.total ?? null;
    } catch {
      // 非 JSON（Cloudflare 挑戰頁）就留 null。
    }
    return NextResponse.json({
      ok: res.ok && total != null,
      httpStatus: res.status,
      pagingTotal: total,
      ms: Date.now() - started,
      bodySnippet: text.slice(0, 200),
    });
  } catch (e) {
    return NextResponse.json({
      ok: false,
      httpStatus: null,
      pagingTotal: null,
      ms: Date.now() - started,
      error: String(e),
    });
  }
}
