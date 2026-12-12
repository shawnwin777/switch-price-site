"use client";

import { useEffect, useRef, useState } from "react";
import type { SteamPageResult } from "@/lib/steam-page-data";
import {
  DEFAULT_STEAM_QUERY,
  STEAM_GENRES,
  parseSteamQuery,
  steamQueryToParams,
  type SteamQuery,
} from "@/lib/steam-core.mjs";
import { pageWindow } from "@/lib/pagination";
import DealCard from "./DealCard";

const SORT_OPTIONS: { key: SteamQuery["sort"]; label: string }[] = [
  { key: "discount", label: "折扣最深" },
  { key: "rating", label: "評價最好" },
  { key: "price-asc", label: "價格最低" },
  { key: "savings", label: "省最多" },
  { key: "popular", label: "熱門程度（評論數）" },
  { key: "release-desc", label: "最新發行" },
];

/** /steam 獨立頁 client：上方搜尋（只搜 Steam 特價清單）＋快速入口＋
 *  類型／玩家模式／語言／折扣／價格／好評／史低篩選，全部可疊加、
 *  URL 可分享、上一頁／下一頁還原。資料走 /api/steam-deals
 *  （伺服器端分頁＋成人過濾，初始 HTML 只帶當頁 30 款）。 */
export default function SteamDeals({
  initial,
}: {
  initial: SteamPageResult;
}) {
  const [data, setData] = useState<SteamPageResult>(initial);
  const [query, setQuery] = useState<SteamQuery>(initial.query);
  const [searchText, setSearchText] = useState(initial.query.q);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(true);
  useEffect(() => {
    if (window.matchMedia("(max-width: 760px)").matches) setFiltersOpen(false);
  }, []);
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const topRef = useRef<HTMLDivElement>(null);

  const fetchPage = async (next: SteamQuery) => {
    const seq = ++seqRef.current;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setLoadError(false);
    try {
      const qs = steamQueryToParams(next);
      const res = await fetch(`/api/steam-deals?${qs}`, {
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as SteamPageResult;
      if (seq !== seqRef.current) return;
      setData(json);
      setQuery(json.query);
      setSearchText(json.query.q);
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return;
      if (seq !== seqRef.current) return;
      setLoadError(true);
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  };

  /** 套用新 query：更新 URL（push，上一頁可還原）＋抓資料。 */
  const apply = (patch: Partial<SteamQuery>, keepPage = false) => {
    const next: SteamQuery = {
      ...query,
      ...patch,
      page: keepPage ? (patch.page ?? query.page) : 1,
    };
    setQuery(next);
    const qs = steamQueryToParams(next).toString();
    window.history.pushState(null, "", qs ? `/steam?${qs}` : "/steam");
    void fetchPage(next);
  };

  useEffect(() => {
    const onPopState = () => {
      const restored = parseSteamQuery(
        new URLSearchParams(window.location.search)
      );
      setQuery(restored);
      setSearchText(restored.q);
      void fetchPage(restored);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clearAll = () => {
    setSearchText("");
    apply({ ...DEFAULT_STEAM_QUERY });
  };

  const hasFilters =
    query.q !== "" ||
    query.kind !== "all" ||
    query.genre !== "all" ||
    query.player !== "all" ||
    query.language !== "all" ||
    query.discount !== "all" ||
    query.price !== "all" ||
    query.good ||
    query.history !== "all" ||
    query.newOnly;

  const counts = data.counts;
  const chipRow = (
    label: string,
    options: { key: string; label: string; count?: number }[],
    active: string,
    onPick: (key: string) => void
  ) => (
    <div className="deals-filter-row">
      <h3 className="deals-subhead">{label}</h3>
      <div className="deals-filter-btns" role="group" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.key}
            type="button"
            className={`chip ${active === o.key ? "active" : ""}`}
            aria-pressed={active === o.key}
            onClick={() => onPick(o.key)}
          >
            {o.label}
            {typeof o.count === "number" ? ` (${o.count})` : ""}
          </button>
        ))}
      </div>
    </div>
  );

  const goPage = (p: number) => {
    const next = Math.min(Math.max(1, p), data.totalPages);
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    apply({ page: next }, true);
  };

  return (
    <div ref={topRef} style={{ scrollMarginTop: 64 }}>
      {/* 上方搜尋：只搜 Steam 特價清單，不混其他平台。 */}
      <form
        className="steam-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          apply({ q: searchText.trim() });
        }}
      >
        <label className="steam-search-label" htmlFor="steam-search-input">
          搜尋 Steam 特價
        </label>
        <div className="steam-search-row">
          <input
            id="steam-search-input"
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="搜尋 Steam 特價遊戲…"
            autoComplete="off"
          />
          <button type="submit" className="btn">
            搜尋
          </button>
          {query.q && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                setSearchText("");
                apply({ q: "" });
              }}
            >
              清除關鍵字
            </button>
          )}
        </div>
      </form>

      {/* 快速入口：方便黑丸／虎皮查特價跟免費，點了套用對應篩選並更新 URL。 */}
      <div className="steam-quick" aria-label="快速入口">
        {(counts.price.free > 0 || query.price === "free") && (
        <button
          type="button"
          className={`chip steam-quick-free ${query.price === "free" ? "active" : ""}`}
          onClick={() =>
            apply({ price: query.price === "free" ? "all" : "free" })
          }
        >
          限時免費 ({counts.price.free})
        </button>
        )}
        <button
          type="button"
          className={`chip ${query.discount === "90" ? "active" : ""}`}
          onClick={() =>
            apply({ discount: query.discount === "90" ? "all" : "90" })
          }
        >
          -90% 以上 ({counts.discount["90"]})
        </button>
        <button
          type="button"
          className={`chip ${query.price === "100" ? "active" : ""}`}
          onClick={() =>
            apply({ price: query.price === "100" ? "all" : "100" })
          }
        >
          NT$100 以下 ({counts.price["100"]})
        </button>
        <button
          type="button"
          className={`chip ${query.good ? "active" : ""}`}
          onClick={() => apply({ good: !query.good })}
        >
          好評 85%+ ({counts.good})
        </button>
        <button
          type="button"
          className={`chip ${query.language === "trad" ? "active" : ""}`}
          onClick={() =>
            apply({ language: query.language === "trad" ? "all" : "trad" })
          }
        >
          有繁體中文 ({counts.language.trad})
        </button>
      </div>

      <div className="steam-toolbar">
        <p className="steam-total" aria-live="polite">
          符合 {data.total.toLocaleString("zh-Hant-TW")} 款
          {loading ? " · 載入中…" : ""}
        </p>
        <div className="steam-toolbar-btns">
          <button
            type="button"
            className="chip"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((v) => !v)}
          >
            {filtersOpen ? "收起篩選" : "展開篩選"}
          </button>
          {hasFilters && (
            <button type="button" className="chip" onClick={clearAll}>
              清除篩選
            </button>
          )}
        </div>
      </div>

      {filtersOpen && (
        <div className="steam-filters">
          {chipRow(
            "排序",
            SORT_OPTIONS.map((o) => ({ key: o.key, label: o.label })),
            query.sort,
            (key) => apply({ sort: key as SteamQuery["sort"] })
          )}
          {chipRow(
            "分類",
            [
              { key: "all", label: "全部", count: counts.kind.all },
              { key: "game", label: "本體", count: counts.kind.game },
              { key: "dlc", label: "DLC", count: counts.kind.dlc },
            ],
            query.kind,
            (key) => apply({ kind: key as SteamQuery["kind"] })
          )}
          {chipRow(
            "遊戲類別",
            [
              { key: "all", label: "全部類型", count: counts.genre.all },
              ...STEAM_GENRES.map((g) => ({
                key: g.key,
                label: g.label,
                count: counts.genre[g.key] ?? 0,
              })),
            ],
            query.genre,
            (key) => apply({ genre: key })
          )}
          {chipRow(
            "玩家模式",
            [
              { key: "all", label: "全部", count: counts.player.all },
              { key: "single", label: "單人", count: counts.player.single },
              { key: "multi", label: "多人", count: counts.player.multi },
              { key: "coop", label: "合作", count: counts.player.coop },
            ],
            query.player,
            (key) => apply({ player: key as SteamQuery["player"] })
          )}
          {chipRow(
            "語言",
            [
              { key: "all", label: "全部語言", count: counts.language.all },
              { key: "chinese", label: "有中文", count: counts.language.chinese },
              { key: "trad", label: "繁體中文", count: counts.language.trad },
              { key: "none", label: "不支持中文", count: counts.language.none },
            ],
            query.language,
            (key) => apply({ language: key as SteamQuery["language"] })
          )}
          {chipRow(
            "折扣",
            [
              { key: "all", label: "全部折扣", count: counts.discount.all },
              { key: "50", label: "-50% 以上", count: counts.discount["50"] },
              { key: "75", label: "-75% 以上", count: counts.discount["75"] },
              { key: "90", label: "-90% 以上", count: counts.discount["90"] },
            ],
            query.discount,
            (key) => apply({ discount: key as SteamQuery["discount"] })
          )}
          {chipRow(
            "價格",
            [
              { key: "all", label: "不限價格", count: counts.price.all },
              { key: "free", label: "限時免費", count: counts.price.free },
              { key: "100", label: "NT$100 以下", count: counts.price["100"] },
              { key: "300", label: "NT$300 以下", count: counts.price["300"] },
              { key: "600", label: "NT$600 以下", count: counts.price["600"] },
            ],
            query.price,
            (key) => apply({ price: key as SteamQuery["price"] })
          )}
          <div className="deals-filter-row">
            <h3 className="deals-subhead">評價與上市</h3>
            <div className="deals-filter-btns" role="group" aria-label="評價與上市">
              <button type="button" className={`chip ${query.good ? "active" : ""}`} aria-pressed={query.good} onClick={() => apply({ good: !query.good })}>
                好評 85%+ ({counts.good})
              </button>
              {(counts.historyLow > 0 || query.history === "low") && (
              <button type="button" className={`chip ${query.history === "low" ? "active" : ""}`} aria-pressed={query.history === "low"} onClick={() => apply({ history: query.history === "low" ? "all" : "low" })}>
                歷史新低／平史低 ({counts.historyLow})
              </button>
              )}
              <button type="button" className={`chip ${query.newOnly ? "active" : ""}`} aria-pressed={query.newOnly} onClick={() => apply({ newOnly: !query.newOnly })}>
                🔥 新上市 ({counts.new})
              </button>
            </div>
          </div>
          <p className="muted steam-filter-note">
            好評 85%+＝好評率 85% 以上且至少 50 篇評論；評價最好依評論數加權
            （Wilson 下界），熱門程度以評論總數計算，不是即時玩家數。
            限時免費只收原價大於 0、現價 0 的付費遊戲，預設清單不列入，
            點「限時免費」或搜尋時才會出現。
            {!data.historyLowAvailable &&
              " 歷史低價資料準備中（IsThereAnyDeal 台灣區），目前先不標史低。"}
          </p>
        </div>
      )}

      {loadError && (
        <p className="muted">資料載入失敗，請稍後再試。</p>
      )}

      {data.items.length > 0 ? (
        <div className="deals-grid">
          {data.items.map((item) => (
            <DealCard key={item.key} item={item} />
          ))}
        </div>
      ) : (
        !loading && (
          <div className="steam-empty">
            <p className="muted">
              {query.q
                ? `Steam 特價清單裡找不到「${query.q}」，換個關鍵字試試，或清除搜尋／篩選看全部特價。`
                : "這個篩選組合目前沒有符合的遊戲，清除篩選看全部特價。"}
            </p>
            <button type="button" className="btn" onClick={clearAll}>
              清除搜尋／篩選
            </button>
          </div>
        )
      )}

      {data.totalPages > 1 && (
        <nav className="pagination deals-pager" aria-label="分頁">
          <button
            type="button"
            className="chip"
            disabled={data.page <= 1}
            onClick={() => goPage(data.page - 1)}
          >
            ← 上一頁
          </button>
          {pageWindow(data.page, data.totalPages).map((n, i) =>
            n === "…" ? (
              <span key={`e${i}`} className="ellipsis">
                …
              </span>
            ) : (
              <button
                key={n}
                type="button"
                className={`chip page-num ${n === data.page ? "active" : ""}`}
                aria-current={n === data.page ? "page" : undefined}
                onClick={() => goPage(n)}
              >
                {n}
              </button>
            )
          )}
          <button
            type="button"
            className="chip"
            disabled={data.page >= data.totalPages}
            onClick={() => goPage(data.page + 1)}
          >
            下一頁 →
          </button>
        </nav>
      )}
    </div>
  );
}
