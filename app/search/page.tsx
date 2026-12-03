// ============================================================================
// 遊戲查價（/search，2026-12-04 shawn 批准）：把 LINE 機器人的對話查價搬上網站。
// ----------------------------------------------------------------------------
// 使用者輸入遊戲名，server 端對統一查價 API（/api/search）平行打五次
// （switch／steam／xbox／ps／free，見 app/api/search/route.ts），結果依
// 平台分組顯示。每筆：遊戲名、平台、台幣價、原價、折扣；免費遊戲另有
// 領取資訊與領取連結；Switch 有站內遊戲頁、其他平台附商店連結。
//
// 限制（跟 API 相同，頁面不假裝查得到全部——附註直接寫在頁面上）：
//   Xbox 只找得到目前在台灣特價中的遊戲；PS 只找得到折扣 ≥50% 的遊戲；
//   Steam／PS 沒有特價截止日；Switch 任何遊戲都查得到，台灣價優先。
//
// 成人過濾（跟全站同一套，見 lib/adult-filter.ts）：預設不顯示色情遊戲
// 標題，只有 cookie sgs_show_adult=1 時才顯示。過濾在頁面層用 isPornTitle
// 做（/api/search 本身不擋，LINE 機器人也不受影響）；每平台多抓 5 款
// （limit=10、顯示 5），色情標題佔掉的名額由後面補上。
//
// 空結果顯示「找不到」繁中提示，絕對不編造遊戲。搜尋框是原生 GET 表單：
// Enter 送出、?q= 可分享連結。單一來源失敗不拖垮整頁（該組顯示查詢失敗）。
// ============================================================================
import Link from "next/link";
import { cookies, headers } from "next/headers";
import { formatTwd, saleEndLabel } from "@/lib/format";
import { COUNTRY_MAP } from "@/lib/countries";
import {
  ADULT_COOKIE_NAME,
  isPornTitle,
  isShowAdultCookieValue,
} from "@/lib/adult-filter";
import AdultToggle from "@/components/AdultToggle";
import type {
  SearchPlatform,
  SearchResultItem,
} from "@/app/api/search/route";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "遊戲查價｜Shawn Game Studio",
  description:
    "輸入遊戲名，Switch、Steam、Xbox、PS 與免費領取一次比價，台幣價、原價、折扣一次看清楚。",
};

/** 平台分組順序（跟 LINE 機器人一致：免費領取排最前面）。 */
const PLATFORM_GROUPS: { key: SearchPlatform; label: string }[] = [
  { key: "free", label: "免費遊戲" },
  { key: "switch", label: "Switch" },
  { key: "steam", label: "Steam" },
  { key: "xbox", label: "Xbox" },
  { key: "ps", label: "PlayStation" },
];

/** 每平台抓 10 款、顯示 5 款：成人過濾掉的名額由後面補上。 */
const FETCH_LIMIT = 10;
const SHOW_LIMIT = 5;

const SEARCH_NOTE =
  "免費遊戲（Epic＋GamerPower，領取中優先、本體優先、DLC 在後）排在最前面；Xbox 只找得到目前在台灣特價中的遊戲；PS 只找得到折扣 ≥50% 的遊戲；Steam／PS 沒有特價截止日。Switch 任何遊戲都查得到，台灣價優先。";

/** 同站 API 的 origin：headers 的 host（開發是 localhost、正式是本站網域）。 */
function getApiOrigin(): string {
  const host = headers().get("host");
  if (host) {
    const proto =
      host.startsWith("localhost") || host.startsWith("127.")
        ? "http"
        : "https";
    return `${proto}://${host}`;
  }
  return (
    process.env.NEXT_PUBLIC_SITE_URL ??
    "https://shawn-game-studio.vercel.app"
  );
}

interface ApiSearchResponse {
  ok: boolean;
  results?: SearchResultItem[];
  error?: string;
}

async function searchPlatform(
  origin: string,
  q: string,
  platform: SearchPlatform
): Promise<{ items: SearchResultItem[]; error: boolean }> {
  try {
    const res = await fetch(
      `${origin}/api/search?q=${encodeURIComponent(q)}&platform=${platform}&limit=${FETCH_LIMIT}`,
      { cache: "no-store", signal: AbortSignal.timeout(30000) }
    );
    if (!res.ok) return { items: [], error: true };
    const data = (await res.json()) as ApiSearchResponse;
    if (!data.ok) return { items: [], error: true };
    return { items: data.results ?? [], error: false };
  } catch {
    return { items: [], error: true };
  }
}

/** 站內遊戲頁連結：Switch 結果的 url 是本站 /games/<slug>（可能是絕對網址），
 *  轉成相對路徑走 Next Link；其他平台是商店外連。 */
function internalGamePath(url: string): string | null {
  const m = /\/games\/([^\/?#]+)/.exec(url);
  return m ? `/games/${m[1]}` : null;
}

function ResultLink({
  item,
  children,
}: {
  item: SearchResultItem;
  children: React.ReactNode;
}) {
  const internal = internalGamePath(item.url);
  if (internal) {
    return <Link href={internal}>{children}</Link>;
  }
  return (
    <a href={item.url} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

export default async function SearchPage({
  searchParams,
}: {
  searchParams: { q?: string };
}) {
  const q = (searchParams.q ?? "").trim().slice(0, 100);
  // 成人 opt-in（2026-12-04）：cookie sgs_show_adult=1 才顯示色情遊戲，預設隱藏。
  const showAdult = isShowAdultCookieValue(
    cookies().get(ADULT_COOKIE_NAME)?.value
  );
  const hideAdult = !showAdult;

  let groups: Record<SearchPlatform, SearchResultItem[]> | null = null;
  let failed: SearchPlatform[] = [];
  if (q) {
    const origin = getApiOrigin();
    const settled = await Promise.all(
      PLATFORM_GROUPS.map(async ({ key }) => ({
        key,
        ...(await searchPlatform(origin, q, key)),
      }))
    );
    groups = {
      free: [],
      switch: [],
      steam: [],
      xbox: [],
      ps: [],
    };
    for (const s of settled) {
      if (s.error) failed.push(s.key);
      const visible = hideAdult
        ? s.items.filter(
            (it) => !isPornTitle(it.title) && !isPornTitle(it.title_en)
          )
        : s.items;
      groups[s.key] = visible.slice(0, SHOW_LIMIT);
    }
  }
  const total = groups
    ? PLATFORM_GROUPS.reduce((n, p) => n + groups![p.key].length, 0)
    : 0;

  return (
    <>
      <h1 className="page-title">
        🔍 遊戲<span>查價</span>
      </h1>
      <p className="muted">
        輸入遊戲名，Switch、Steam、Xbox、PlayStation 與免費領取一次比價：
        台幣價、原價、折扣一次看清楚。
      </p>

      <form action="/search" method="get" style={{ display: "flex", gap: 8 }}>
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="輸入遊戲名，例如 JOJO、薩爾達傳說"
          aria-label="搜尋遊戲"
          autoComplete="off"
          style={{
            flex: 1,
            padding: "10px 12px",
            borderRadius: 8,
            border: "1px solid var(--line)",
            background: "var(--bg)",
            color: "inherit",
            fontSize: 15,
          }}
        />
        <button type="submit" className="btn btn-primary">
          查價
        </button>
      </form>

      <div className="filter-row" style={{ marginTop: 12 }}>
        <AdultToggle showAdult={showAdult} />
      </div>

      <p className="muted" style={{ fontSize: 13, lineHeight: 1.7 }}>
        {SEARCH_NOTE}
      </p>

      {!q ? (
        <div className="empty">
          <p>輸入遊戲名開始查價。試試看：</p>
          <p>
            <Link href="/search?q=JOJO">JOJO</Link>
            {" · "}
            <Link href="/search?q=薩爾達傳說">薩爾達傳說</Link>
            {" · "}
            <Link href="/search?q=艾爾登法環">艾爾登法環</Link>
          </p>
        </div>
      ) : total === 0 ? (
        <div className="empty">
          <p>找不到「{q}」的相關遊戲。</p>
          <p className="muted" style={{ fontSize: 13, lineHeight: 1.7 }}>
            試試檢查拼字、改用英文名搜尋，或是換個關鍵字。Xbox 只找得到目前在台灣特價中的遊戲、PS
            只找得到折扣 50%
            以上的遊戲，沒特價的遊戲在這兩個平台查不到是正常的。
          </p>
        </div>
      ) : (
        <>
          <p className="muted">
            「{q}」共 {total} 筆結果
            {failed.length > 0 &&
              `（${failed
                .map(
                  (p) => PLATFORM_GROUPS.find((g) => g.key === p)?.label ?? p
                )
                .join("、")}查詢失敗，請稍後再試）`}
          </p>
          {PLATFORM_GROUPS.map(({ key, label }) => {
            const items = groups![key];
            if (items.length === 0) {
              return failed.includes(key) ? (
                <section key={key} style={{ marginTop: 24 }}>
                  <h2 style={{ fontSize: 18, margin: "0 0 8px" }}>{label}</h2>
                  <p className="muted" style={{ fontSize: 13 }}>
                    查詢失敗，請稍後再試。
                  </p>
                </section>
              ) : null;
            }
            return (
              <section key={key} style={{ marginTop: 24 }}>
                <h2 style={{ fontSize: 18, margin: "0 0 8px" }}>
                  {label}
                  <span
                    className="muted"
                    style={{ fontSize: 13, marginLeft: 8 }}
                  >
                    {items.length} 筆
                  </span>
                </h2>
                <div style={{ display: "grid", gap: 10 }}>
                  {items.map((item, i) => {
                    const key2 = `${key}-${i}-${item.title}`;
                    const isFree = item.is_free === true;
                    const discounted =
                      item.original_twd != null &&
                      item.price_twd != null &&
                      item.original_twd > item.price_twd;
                    return (
                      <div
                        key={key2}
                        style={{
                          display: "flex",
                          gap: 12,
                          alignItems: "flex-start",
                          justifyContent: "space-between",
                          border: "1px solid var(--line)",
                          borderRadius: 12,
                          padding: "12px 14px",
                          background: "var(--card)",
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, lineHeight: 1.5 }}>
                            <ResultLink item={item}>
                              {item.title}
                            </ResultLink>
                            {item.title_en &&
                              item.title_en !== item.title && (
                                <div className="game-card-en">
                                  {item.title_en}
                                </div>
                              )}
                          </div>
                          <div
                            style={{
                              display: "flex",
                              gap: 6,
                              flexWrap: "wrap",
                              marginTop: 6,
                            }}
                          >
                            <span className="badge badge-platform">
                              {item.platform_label}
                            </span>
                            {isFree ? (
                              <span className="badge badge-sale">
                                {item.free_status === "upcoming"
                                  ? "即將免費"
                                  : "免費"}
                              </span>
                            ) : (
                              item.discount_pct != null &&
                              item.discount_pct > 0 && (
                                <span className="badge badge-sale">
                                  -{item.discount_pct}%
                                </span>
                              )
                            )}
                            {item.is_historical_low && (
                              <span className="badge badge-histlow">
                                歷史低價
                              </span>
                            )}
                            {item.kind === "dlc" && (
                              <span className="badge">DLC</span>
                            )}
                          </div>
                          <div
                            className="muted"
                            style={{
                              fontSize: 13,
                              lineHeight: 1.6,
                              marginTop: 6,
                            }}
                          >
                            {isFree && item.claim_info
                              ? item.claim_info
                              : null}
                            {item.sale_end && (
                              <span style={{ display: "block" }}>
                                {saleEndLabel(item.sale_end)}
                              </span>
                            )}
                            {item.country &&
                              item.country !== "TW" && (
                                <span style={{ display: "block" }}>
                                  最低價：
                                  {COUNTRY_MAP[item.country]?.name ??
                                    item.country}
                                  （無台灣價）
                                </span>
                              )}
                          </div>
                        </div>
                        <div
                          style={{
                            textAlign: "right",
                            flexShrink: 0,
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "flex-end",
                            gap: 6,
                          }}
                        >
                          <div>
                            {isFree ? (
                              <strong>免費領取</strong>
                            ) : item.price_twd != null ? (
                              <strong>{formatTwd(item.price_twd)}</strong>
                            ) : (
                              <span className="muted">尚無價格</span>
                            )}
                            {discounted && (
                              <span
                                className="muted"
                                style={{
                                  marginLeft: 8,
                                  textDecoration: "line-through",
                                  fontSize: 13,
                                }}
                              >
                                {formatTwd(item.original_twd)}
                              </span>
                            )}
                          </div>
                          <ResultLink item={item}>
                            <span className="btn" style={{ fontSize: 13 }}>
                              {isFree
                                ? "前往領取"
                                : internalGamePath(item.url)
                                  ? "查看遊戲"
                                  : "前往商店"}
                            </span>
                          </ResultLink>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </>
      )}
    </>
  );
}
