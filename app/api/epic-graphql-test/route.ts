import { NextResponse } from "next/server";

// 臨時測試（2026-12-06 Phase 0）：驗 Vercel 伺服器能不能打通 Epic GraphQL
// （本機 VM 打 store.epicgames.com/graphql 是 403 Cloudflare 挑戰頁）。
// ?count=N&start=N 回前 N 筆特價元素完整欄位（標題／offerType／台幣價／
// 折扣／截止日／上市日／圖片），供實作前核對欄位；驗完就刪，不要留著。
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const EPIC_GRAPHQL_URL = "https://store.epicgames.com/graphql";

const QUERY = `
  query searchStore($country: String!, $count: Int, $start: Int, $sortBy: String, $sortDir: String, $onSale: Boolean, $category: String) {
    Catalog {
      searchStore(country: $country, count: $count, start: $start, sortBy: $sortBy, sortDir: $sortDir, onSale: $onSale, category: $category) {
        paging { total count }
        elements {
          title
          urlSlug
          offerType
          releaseDate
          price(country: $country) {
            totalPrice {
              originalPrice
              discountPrice
              currencyCode
            }
          }
          promotions {
            promotionalOffers {
              promotionalOffers {
                startDate
                endDate
                discountSetting { discountPercentage }
              }
            }
          }
          keyImages { type url }
        }
      }
    }
  }
`;

export async function GET(req: Request) {
  const started = Date.now();
  const url = new URL(req.url);
  const count = Math.min(
    100,
    Math.max(1, parseInt(url.searchParams.get("count") ?? "1", 10) || 1)
  );
  const start = Math.max(0, parseInt(url.searchParams.get("start") ?? "0", 10) || 0);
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
          count,
          start,
          sortBy: "discountPercentage",
          sortDir: "DESC",
          onSale: true,
          category: "games",
        },
      }),
      signal: AbortSignal.timeout(20000),
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      // 非 JSON（Cloudflare 挑戰頁）。
    }
    const paging = (
      parsed as {
        data?: { Catalog?: { searchStore?: { paging?: { total?: number } } } };
      } | null
    )?.data?.Catalog?.searchStore?.paging;
    const elements = (
      parsed as {
        data?: { Catalog?: { searchStore?: { elements?: unknown[] } } };
      } | null
    )?.data?.Catalog?.searchStore?.elements;
    return NextResponse.json({
      ok: res.ok && paging?.total != null,
      httpStatus: res.status,
      pagingTotal: paging?.total ?? null,
      ms: Date.now() - started,
      elements: elements ?? null,
      bodySnippet: elements == null ? text.slice(0, 200) : undefined,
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
