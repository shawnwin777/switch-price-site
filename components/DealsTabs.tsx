"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import type { DealsCarouselItem } from "@/lib/deals-carousel";
import type {
  DealsTabKey,
  DealsTabPage,
  FreeFilter,
  KindFilter,
} from "@/lib/deals-page-data";
import { pageWindow } from "@/lib/pagination";
import DealCard from "./DealCard";
import MembershipServiceSection from "./MembershipTabs";

/** 每頁顯示款數（shawn 定：一次只呈現 30 款，900 款剛好 30 頁）。 */
const PAGE_SIZE = 30;

type TabKey = DealsTabKey;

const TABS: { key: TabKey; label: string }[] = [
  { key: "free", label: "免費遊戲" },
  { key: "steam", label: "STEAM" },
  { key: "xbox", label: "XBOX PC" },
  { key: "gamepass", label: "PC Game Pass" },
  { key: "ea", label: "EA" },
  { key: "ubisoft", label: "UBISOFT" },
  { key: "fanatical", label: "FANATICAL" },
  { key: "epic", label: "EPIC" },
  { key: "gog", label: "GOG" },
];

const EMPTY_TAB_PAGE: DealsTabPage = {
  items: [],
  total: 0,
  kindCounts: { all: 0, game: 0, dlc: 0 },
  newCount: 0,
  hasNewData: false,
};

/** /deals 分頁框：同一頁上方四個分頁，點了不跳頁（同路由，只更新
 *  ?tab=／?page=，見下方 URL 同步），當下就切換顯示該平台的遊戲。
 *  分頁狀態進 URL（低 B-3，2026-11-23）：server 從 ?tab=／?page=
 *  讀初始分頁／頁碼（app/deals/page.tsx 傳 initialTab／initialPage），
 *  切分頁用 history.pushState（上一頁能還原分頁），同分頁翻頁用
 *  history.replaceState（不污染上一頁紀錄）；瀏覽器上一頁／下一頁靠
 *  popstate 把 URL 讀回 state（元件不重掛，useSearchParams 會要
 *  Suspense 包裝所以不用它）。
 *  不用 router.push／replace：分頁內容全在前端（props 已帶全部資料），
 *  router 導覽會觸發伺服器端重新渲染、網址要 1–2 秒才跟上、快速連點
 *  還會落後一步；pushState 只改網址不發請求，網址跟內容永遠同步。
 *  面板永遠展開、不摺疊（2026-11-23：分頁框模式下摺疊沒意義）。
 *  免費遊戲分頁（2026-11-26 改吃免費資源自動抓的清單）：
 *  免費資源自動抓（Epic 官方＋GOG 官方＋GamerPower 聚合）的 PC 完整遊戲
 *  （進行中＋即將免費）＋Steam 限時免費領取（折扣 100% 的付費遊戲，
 *  可永久保留；免費遊玩 F2P 不在這裡）。Epic 本來就在免費資源清單裡，
 *  所以原本只顯示 Epic 的專區已併入免費資源清單，不再單獨列。
 *  每平台取前 900 款（2026-11-24 從 510 改成 900），一次只顯示 30 款，在頁內翻頁（900 款剛好 30 頁）。
 *  家機不在這頁：2026-11-23 12:17 shawn 改方向，Xbox 家機改去獨立頁
 *  /console，本頁維持 PC 頁（免費遊戲／STEAM／XBOX PC）。
 *  GAME PASS 分頁（2026-11-23 新增，標籤「PC Game Pass」）：
 *  Game Pass 最近新增（PC），官方最近新增清單順序、卡片標「新進」、
 *  不寫價格（訂閱內含）；下方接 Game Pass 方案價目。分頁永遠顯示，
 *  新進遊戲沒資料時只在遊戲區顯示空狀態。
 *  EA／UBISOFT／FANATICAL 分頁（2026-11-26 新增）：
 *  三家都是美國商店、美元計價；EA 抓特價頁全清單（104 款，見
 *  lib/ea-deals.ts）、Ubisoft 抓特價頁前 36 款（見 lib/ubisoft-deals.ts）、
 *  Fanatical 抓官方 MCP 特價前 100 款（見 lib/fanatical-deals.ts）。
 *  單一來源失敗只讓該分頁顯示空狀態，不拖垮其他分頁。
 *  EPIC／GOG 分頁（2026-12-06 新增）：
 *  Epic 走 GraphQL 直連（台灣商店、台幣計價，見 lib/epic-deals.ts，
 *  取折扣大→小前 300 款、本體優先）；GOG 走 CheapShark storeID=7
 *  （美元計價→台幣換算，見 lib/gog-deals.ts，取折扣大→小前 300 款、
 *  原聲帶／美術書已排除）。兩邊都有 releaseDate，所以新上市篩選
 *  會顯示（跟 STEAM／XBOX／Game Pass 一樣）；沒有截止日資料的
 *  （GOG）subLine 留空，跟 Steam 同先例。
 *  瘦身（2026-12-07 SEO 第二批）：之前全量 ~3000 款一次餵進來，
 *  初始 HTML 1.4MB；現在頁面只帶初始分頁當頁 30 款，切分頁／翻頁／
 *  篩選走 /api/deals-page 即時抓（伺服器端分頁＋篩選，見
 *  lib/deals-page-data.ts；成人過濾也在伺服器端，client 只拿到
 *  過濾後的結果）。切換時短暫顯示「載入中」，資料走同一份 1 小時快取、
 *  抓取很快。 */
export default function DealsTabs({
  initialData,
  counts,
  newDataTabs,
  steamTotalCount,
  steamFromFallback,
  xboxTotalCount,
  gamepassTotalCount,
  initialTab,
  initialPage,
  initialNew,
}: {
  /** server 算好的初始分頁當頁資料（30 款＋篩選款數）。 */
  initialData: DealsTabPage;
  /** 各分頁總款數（分頁按鈕上的數字，篩選不影響）。 */
  counts: Record<TabKey, number>;
  /** 有上市日資料的分頁（才顯示「新上市」篩選）。 */
  newDataTabs: TabKey[];
  steamTotalCount: number;
  steamFromFallback: boolean;
  xboxTotalCount: number;
  gamepassTotalCount: number;
  /** server 從 ?tab=／?page= 讀到的初始分頁／頁碼（無效值已在 page 層濾掉）。 */
  initialTab?: TabKey;
  initialPage?: number;
  /** server 從 ?new=1 讀到的初始新上市篩選（只有有上市日資料的分頁才生效）。 */
  initialNew?: boolean;
}) {
  const pathname = usePathname();
  // 分頁區塊頂部錨點：手機浮動分頁／頁內分頁翻頁後捲回這裡，避免留在頁面
  // 底部看不到新內容；scrollMarginTop 64 是給 sticky 頁首留的空間。
  const tabsRef = useRef<HTMLDivElement>(null);
  // 預設 Steam（內容最多，特賣會期間第一眼就有 30 款可看）；?tab= 有值時用它。
  const [active, setActive] = useState<TabKey>(initialTab ?? "steam");
  const [pages, setPages] = useState<Record<TabKey, number>>({
    free: 1,
    steam: 1,
    xbox: 1,
    gamepass: 1,
    ea: 1,
    ubisoft: 1,
    fanatical: 1,
    epic: 1,
    gog: 1,
    ...(initialTab && initialPage && initialPage > 1
      ? { [initialTab]: initialPage }
      : {}),
  });
  // 當前分頁的資料（初始由 server 帶進來，之後走 API 即時抓）。
  // null＝抓取中（切分頁／翻頁／篩選時短暫顯示「載入中」）。
  const [tabData, setTabData] = useState<DealsTabPage | null>(initialData);
  const [loadError, setLoadError] = useState(false);
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  // 免費遊戲領取的分類篩選（全部／PC／DLC），切換時回到第 1 頁
  //  （篩選後總頁數變了，殘留頁碼會超出範圍）。
  //  2026-11-26：家機／家機 DLC 兩個篩選鈕拿掉——家機免費遊戲搬去
  //  /console 免費遊戲分頁（見 lib/deals-carousel.ts 分流說明），
  //  /deals 免費區只留 PC 側（freeKinds 含 pc／dlc；跨平台品項仍在
  //  這裡，算進 PC 或 DLC 計數）。
  const [freeFilter, setFreeFilter] = useState<FreeFilter>("all");

  // 各特價分頁的本體／DLC 分類篩選（全部／本體／DLC），跟免費區同一套寫法。
  // kind 由各平台 fetcher 在抓取時標記（見 lib/*-deals.ts）；未標記的
  // （舊快取）一律算本體，DLC 只算 kind === "dlc" 者。切換時回到第 1 頁。
  const [kindFilters, setKindFilters] = useState<Record<TabKey, KindFilter>>({
    free: "all",
    steam: "all",
    xbox: "all",
    gamepass: "all",
    ea: "all",
    ubisoft: "all",
    fanatical: "all",
    epic: "all",
    gog: "all",
  });

  // 「新上市」篩選（2026-12-06，上市日 30 天內含今天，見
  //  lib/deals-carousel.ts isNewRelease）：全頁共用一個開關，跟分類
  //  疊加（先分本體／DLC、再篩新上市）。只有有上市日資料的分頁顯示：
  //  STEAM（搜尋列 search_released）、XBOX PC 與 PC Game Pass
  //  （Display Catalog OriginalReleaseDate）；免費／EA／UBISOFT／
  //  FANATICAL 沒有上市日資料，不顯示、不硬篩（沒資料的品項一律不算
  //  新上市，留著開關會把清單篩成空的、誤導人）。
  //  語意（2026-12-06 shawn 原則）：新上市跟特價沒關係——新上市模式
  //  併入補充清單（steamNew／xboxNew：30 天內上市、未特價的原價遊戲），
  //  切回「全部」時只顯示特價清單（補充清單不出現）。新上市模式依
  //  上市日新→舊排（不是折扣大→小）。
  const [newOnly, setNewOnly] = useState(
    (initialNew ?? false) && newDataTabs.includes(initialTab ?? "steam")
  );

  // popstate 要讀最新的篩選狀態（useEffect [] 的 closure 會殘留舊值），
  // 用 ref 同步一份。
  const liveRef = useRef({ kindFilters, freeFilter, newOnly });
  useEffect(() => {
    liveRef.current = { kindFilters, freeFilter, newOnly };
  });

  /** 抓一分頁的資料（伺服器端分頁＋篩選）。快速連點時只認最後一次
   *  的回應（seq 守衛＋AbortController），舊回應不蓋掉新畫面。 */
  const fetchTab = async (
    tab: TabKey,
    page: number,
    kind: KindFilter,
    newOn: boolean,
    freeF: FreeFilter
  ) => {
    const seq = ++seqRef.current;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setTabData(null);
    setLoadError(false);
    try {
      const qs = new URLSearchParams({
        tab,
        page: String(page),
        kind,
        ...(newOn ? { new: "1" } : {}),
        ...(tab === "free" ? { free: freeF } : {}),
      });
      const res = await fetch(`/api/deals-page?${qs}`, {
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as DealsTabPage;
      if (seq !== seqRef.current) return;
      setTabData(json);
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return;
      if (seq !== seqRef.current) return;
      // 抓取失敗不顯示錯分頁的舊資料：給空清單＋錯誤提示，下次切換重抓。
      setTabData(EMPTY_TAB_PAGE);
      setLoadError(true);
    }
  };

  /** 分頁 URL：?tab= 一定帶，?page= 只有 >1 才帶（第 1 頁保持短網址），
   *  ?new=1 只有新上市篩選開著才帶（可分享連結）。 */
  const tabUrl = (tab: TabKey, page: number, newOn = newOnly) =>
    `${pathname}?tab=${tab}${page > 1 ? `&page=${page}` : ""}${newOn ? "&new=1" : ""}`;

  /** 切分頁：push 進歷史紀錄，瀏覽器上一頁能還原上一個分頁。
   *  切到沒有上市日資料的分頁時，新上市篩選自動關掉（那頁沒有資料可篩）。 */
  const switchTab = (key: TabKey) => {
    if (key === active) return;
    setJumpOpen(false);
    const keepNew = newOnly && newDataTabs.includes(key);
    if (!keepNew && newOnly) setNewOnly(false);
    setActive(key);
    window.history.pushState(null, "", tabUrl(key, pages[key] ?? 1, keepNew));
    void fetchTab(key, pages[key] ?? 1, kindFilters[key], keepNew, freeFilter);
  };

  // 瀏覽器上一頁／下一頁：URL 變了但元件不重掛，靠 popstate 把
  // ?tab=／?page= 讀回 state（pushState／replaceState 不觸發 popstate，
  // 所以這裡不會跟切換邏輯打架）。
  useEffect(() => {
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search);
      const rawTab = params.get("tab");
      const tab: TabKey | null =
        rawTab === "free" ||
        rawTab === "steam" ||
        rawTab === "xbox" ||
        rawTab === "gamepass" ||
        rawTab === "ea" ||
        rawTab === "ubisoft" ||
        rawTab === "fanatical" ||
        rawTab === "epic" ||
        rawTab === "gog"
          ? rawTab
          : null;
      if (!tab) return;
      const page = Math.max(1, parseInt(params.get("page") ?? "1", 10) || 1);
      const newOn = params.get("new") === "1";
      setJumpOpen(false);
      setActive(tab);
      // 沒有上市日資料的分頁不保留新上市篩選（見 switchTab 同一套邏輯）。
      const keepNew = newOn && newDataTabs.includes(tab);
      setNewOnly(keepNew);
      setPages((prev) => ({ ...prev, [tab]: page }));
      void fetchTab(
        tab,
        page,
        liveRef.current.kindFilters[tab],
        keepNew,
        liveRef.current.freeFilter
      );
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 當前分頁的總頁數（以篩選後的總款數為準）。 */
  const totalPagesActive = Math.max(
    1,
    Math.ceil((tabData?.total ?? 0) / PAGE_SIZE)
  );
  const goPage = (key: TabKey, p: number) => {
    const next = Math.min(Math.max(1, p), totalPagesActive);
    setPages((prev) => ({ ...prev, [key]: next }));
    // 同分頁翻頁用 replace（不污染上一頁紀錄），URL 的 ?page= 跟著變。
    if (key === active) window.history.replaceState(null, "", tabUrl(key, next));
    // 翻頁後捲回分頁區塊頂部，避免留在頁面底部看不到新內容
    // （手機浮動分頁／頁內分頁都在頁面下方，翻頁後不捲回就看不到新頁）。
    tabsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    void fetchTab(key, next, kindFilters[key], newOnly, freeFilter);
  };

  /** 分類篩選切換（共用）：回到第 1 頁、URL 的 ?page= 清掉、重抓。 */
  const changeKindFilter = (tab: TabKey, f: KindFilter) => {
    setKindFilters((prev) => ({ ...prev, [tab]: f }));
    setPages((prev) => ({ ...prev, [tab]: 1 }));
    window.history.replaceState(null, "", tabUrl(tab, 1));
    void fetchTab(tab, 1, f, newOnly, freeFilter);
  };

  /** 新上市篩選切換：回到第 1 頁、?new=1 進 URL、可分享連結。 */
  const changeNewOnly = (tab: TabKey, on: boolean) => {
    setNewOnly(on);
    setPages((prev) => ({ ...prev, [tab]: 1 }));
    window.history.replaceState(null, "", tabUrl(tab, 1, on));
    void fetchTab(tab, 1, kindFilters[tab], on, freeFilter);
  };

  /** 免費分類篩選切換：回到第 1 頁、URL 的 ?page= 清掉、重抓。 */
  const changeFreeFilter = (f: FreeFilter) => {
    setFreeFilter(f);
    setPages((prev) => ({ ...prev, free: 1 }));
    window.history.replaceState(null, "", tabUrl("free", 1));
    void fetchTab("free", 1, kindFilters.free, newOnly, f);
  };

  // 浮動分頁的跳頁彈框：點中間「第 X / Y 頁」才打開（跟牆頁同一套做法）。
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpValue, setJumpValue] = useState("");

  /** 手機浮動分頁（跟牆頁同一套：左下角 fixed、一排三顆、點中間跳頁；
   *  只有當前分頁超過 1 頁時才出現；免費分頁也分頁（篩選後的清單每頁 30 款）。
   *  桌機隱藏、手機才顯示是 CSS 控制（.pagination-fab，見 globals.css）。 */
  const renderFab = () => {
    const total = totalPagesActive;
    if (total <= 1) return null;
    const p = Math.min(Math.max(1, pages[active]), total);
    return (
      <nav className="pagination-fab" aria-label="分頁（浮動）">
        <button
          type="button"
          className="btn"
          disabled={p <= 1}
          onClick={() => {
            setJumpOpen(false);
            goPage(active, p - 1);
          }}
          aria-label="上一頁"
        >
          ← 上一頁
        </button>
        <button
          type="button"
          className="pagination-fab-page"
          onClick={() => {
            setJumpValue(String(p));
            setJumpOpen((v) => !v);
          }}
          aria-expanded={jumpOpen}
          aria-label="跳到指定頁數"
        >
          第 {p} / {total} 頁
        </button>
        <button
          type="button"
          className="btn"
          disabled={p >= total}
          onClick={() => {
            setJumpOpen(false);
            goPage(active, p + 1);
          }}
          aria-label="下一頁"
        >
          下一頁 →
        </button>
        {jumpOpen && (
          <form
            className="pagination-fab-jump"
            onSubmit={(e) => {
              e.preventDefault();
              const n = Math.max(1, Math.min(total, Number(jumpValue) || p));
              setJumpOpen(false);
              if (n !== p) goPage(active, n);
            }}
          >
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={total}
              value={jumpValue}
              onChange={(e) => setJumpValue(e.target.value)}
              aria-label="頁數"
              autoFocus
            />
            <button type="submit" className="btn">
              前往
            </button>
          </form>
        )}
      </nav>
    );
  };

  const renderPager = () => {
    const total = totalPagesActive;
    if (total <= 1) return null;
    const p = Math.min(Math.max(1, pages[active]), total);
    return (
      <nav className="pagination deals-pager" aria-label="分頁">
        <button
          type="button"
          className="chip"
          disabled={p <= 1}
          onClick={() => goPage(active, p - 1)}
        >
          ← 上一頁
        </button>
        {pageWindow(p, total).map((n, i) =>
          n === "…" ? (
            <span key={`e${i}`} className="ellipsis">
              …
            </span>
          ) : (
            <button
              key={n}
              type="button"
              className={`chip page-num ${n === p ? "active" : ""}`}
              aria-current={n === p ? "page" : undefined}
              onClick={() => goPage(active, n)}
            >
              {n}
            </button>
          )
        )}
        <button
          type="button"
          className="chip"
          disabled={p >= total}
          onClick={() => goPage(active, p + 1)}
        >
          下一頁 →
        </button>
      </nav>
    );
  };

  const sectionHead = (title: string, meta: string) => (
    <div className="deals-section-head">
      <h2 className="deals-section-title">{title}</h2>
      <span className="deals-section-meta">{meta}</span>
    </div>
  );

  /** 本體／DLC 分類篩選列（全部／本體／DLC，附各分類款數；跟免費區同一套寫法）。
   *  切換時回到第 1 頁（篩選後總頁數變了，殘留頁碼會超出範圍），URL 的
   *  ?page= 也清掉。 */
  const renderKindFilter = (
    tab: TabKey,
    filter: KindFilter,
    label: string
  ) => {
    // 抓取中不顯示篩選列（款數還是舊分頁的 0，閃一下很醜），只留「載入中」。
    if (!tabData) return null;
    const filterCounts = tabData.kindCounts;
    return (
      <div className="deals-filter-row">
        <h3 className="deals-subhead">分類</h3>
        <div className="deals-filter-btns" role="group" aria-label={label}>
          {(
            [
              ["all", "全部"],
              ["game", "本體"],
              ["dlc", "DLC"],
            ] as const
          ).map(([key, lab]) => (
            <button
              key={key}
              type="button"
              className={`chip ${filter === key ? "active" : ""}`}
              aria-pressed={filter === key}
              onClick={() => changeKindFilter(tab, key)}
            >
              {lab} ({filterCounts[key]})
            </button>
          ))}
        </div>
      </div>
    );
  };

  /** 「新上市」篩選列（全部／新上市，附新上市款數；跟分類同一套寫法）。
   *  只在有上市日資料的分頁顯示。切換時回到
   *  第 1 頁、?new=1 進 URL、可分享連結。
   *  「全部」的數字＝目前分類篩選後的特價清單款數；
   *  「新上市」的數字＝同分類再併新上市補充清單後 30 天內上市的款數。
   *  2026-12-06 語意修正：新上市跟特價沒關係，有沒有特價都算。 */
  const renderNewFilter = (tab: TabKey) => {
    // 抓取中不顯示篩選列（見 renderKindFilter 同一套理由）。
    if (!tabData) return null;
    const kind = kindFilters[tab];
    const saleCount = tabData.kindCounts[kind];
    return (
      <>
        <div className="deals-filter-row">
          <h3 className="deals-subhead">上市</h3>
          <div className="deals-filter-btns" role="group" aria-label="新上市篩選">
            <button
              type="button"
              className={`chip ${!newOnly ? "active" : ""}`}
              aria-pressed={!newOnly}
              onClick={() => changeNewOnly(tab, false)}
            >
              全部 ({saleCount})
            </button>
            <button
              type="button"
              className={`chip ${newOnly ? "active" : ""}`}
              aria-pressed={newOnly}
              onClick={() => changeNewOnly(tab, true)}
            >
              🔥 新上市 ({tabData?.newCount ?? 0})
            </button>
          </div>
        </div>
        <p className="muted">
          新上市＝上市日在最近 30 天內（含今天），有沒有特價都算。
        </p>
      </>
    );
  };

  /** 載入中／載入失敗的佔位（切分頁／翻頁／篩選抓取時）。 */
  const renderLoading = () => (
    <p className="muted">
      {loadError ? "資料載入失敗，請稍後再試。" : "載入中…"}
    </p>
  );

  const pageItems = tabData?.items ?? [];
  const freeCounts = tabData?.freeCounts ?? { all: 0, pc: 0, dlc: 0 };
  const freeUpcoming = tabData?.upcoming ?? [];
  const freeSteamFree = tabData?.steamFree ?? [];

  return (
    <div ref={tabsRef} style={{ scrollMarginTop: 64 }}>
      <div className="deals-tabs" role="tablist" aria-label="平台切換">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={active === t.key}
            className={`deals-tab ${active === t.key ? "active" : ""}`}
            onClick={() => {
              switchTab(t.key);
            }}
          >
            {t.label} ({counts[t.key]})
          </button>
        ))}
      </div>

      {active === "free" && (
        <section className="deals-section" aria-label="免費遊戲">
          {sectionHead(
            "🎮 免費遊戲",
            `免費領取 ${freeCounts.all} 款 · 即將免費 ${freeUpcoming.length} 款 · Steam 限時免費 ${freeSteamFree.length} 款`
          )}
          <div className="deals-section-body">
            {tabData === null ? (
              renderLoading()
            ) : freeCounts.all > 0 ? (
              <>
                <div className="deals-filter-row">
                  <h3 className="deals-subhead">免費遊戲領取</h3>
                  <div
                    className="deals-filter-btns"
                    role="group"
                    aria-label="免費遊戲分類"
                  >
                    {(
                      [
                        ["all", "全部"],
                        ["pc", "PC"],
                        ["dlc", "DLC"],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        className={`chip ${freeFilter === key ? "active" : ""}`}
                        aria-pressed={freeFilter === key}
                        onClick={() => changeFreeFilter(key)}
                      >
                        {label} ({freeCounts[key]})
                      </button>
                    ))}
                  </div>
                </div>
                <p className="muted">
                  免費領取（Epic／GOG／GamerPower 聚合，點卡片去官方頁面領取；DLC
                  有標註。家機免費遊戲請看 /console 免費遊戲分頁）。
                </p>
                {pageItems.length > 0 ? (
                  <>
                    <div className="deals-grid">
                      {pageItems.map((item) => (
                        <DealCard key={item.key} item={item} />
                      ))}
                    </div>
                    {renderPager()}
                  </>
                ) : (
                  <p className="muted">
                    這個分類目前沒有免費領取的項目。
                  </p>
                )}
              </>
            ) : (
              <p className="muted">
                目前沒有進行中的免費遊戲領取，下週預告如下。
              </p>
            )}
            {freeUpcoming.length > 0 && (
              <>
                <h3 className="deals-subhead">即將免費</h3>
                <div className="deals-grid">
                  {freeUpcoming.map((item) => (
                    <DealCard key={item.key} item={item} />
                  ))}
                </div>
              </>
            )}
            {freeSteamFree.length > 0 && (
              <>
                <h3 className="deals-subhead">Steam 限時免費領取</h3>
                <div className="deals-grid">
                  {freeSteamFree.map((item) => (
                    <DealCard key={item.key} item={item} />
                  ))}
                </div>
              </>
            )}
            {counts.free === 0 && (
              <p className="muted">
                目前沒有免費遊戲資訊，請稍後再試。
              </p>
            )}
          </div>
        </section>
      )}

      {active === "steam" && (
        <section className="deals-section" aria-label="STEAM">
          {sectionHead(
            "🔥 STEAM",
            `折扣大→小 · 前 ${counts.steam} 款` +
              (steamTotalCount > 0
                ? ` · 台灣區特價中 ${steamTotalCount.toLocaleString("zh-Hant-TW")} 款`
                : "")
          )}
          {/* 高-1：Steam 顯示 specials 備援（只有 10 款精選）時，在 STEAM
              分頁內顯示「資料暫時不完整」提示（頁面層分頁框上方另有一份，
              切換分頁後仍顯示的那份就是這裡；見 app/deals/page.tsx）。 */}
          {steamFromFallback && (
            <p className="muted">
              ⚠️ Steam 資料暫時不完整：特價搜尋暫時抓不到，目前 STEAM 只顯示{" "}
              {counts.steam} 款精選（不是完整特價清單）；每小時會重新抓取，
              恢復後自動回到完整清單。Epic 免費遊戲與其他分頁不受影響。
            </p>
          )}
          {renderKindFilter("steam", kindFilters.steam, "STEAM 分類")}
          {newDataTabs.includes("steam") && renderNewFilter("steam")}
          {tabData === null ? (
            renderLoading()
          ) : pageItems.length > 0 ? (
            <div className="deals-grid">
              {pageItems.map((item) => (
                <DealCard key={item.key} item={item} />
              ))}
            </div>
          ) : newOnly && counts.steam > 0 ? (
            <p className="muted">最近 30 天內上市的遊戲目前沒有。</p>
          ) : kindFilters.steam !== "all" && counts.steam > 0 ? (
            <p className="muted">這個分類目前沒有項目。</p>
          ) : (
            <p className="muted">
              目前 Steam 台灣區沒有特價資訊，請稍後再試。
            </p>
          )}
          {renderPager()}
          {/* 中-6：STEAM 取數範圍附註——白話版：依折扣大→小取前 1500
              （本體 1200＋DLC 300），不是台灣區全部特價
              （程式現況，見 lib/deals-carousel.ts）；總數用 live
              steamTotalCount。 */}
          <p className="muted">
            STEAM 是以折扣大到小，取前 1500 款（本體前 1200＋DLC 前 300），不是台灣區全部
            {steamTotalCount > 0
              ? ` ${steamTotalCount.toLocaleString("zh-Hant-TW")} 款`
              : "約 20,529 款"}
            特價。
          </p>
        </section>
      )}

      {active === "xbox" && (
        <section className="deals-section" aria-label="XBOX PC">
          {sectionHead(
            "🟢 XBOX PC",
            `折扣最大的 ${counts.xbox} 款` +
              (xboxTotalCount > 0
                ? ` · 台灣區共 ${xboxTotalCount.toLocaleString("zh-Hant-TW")} 款特價`
                : "")
          )}
          {renderKindFilter("xbox", kindFilters.xbox, "XBOX PC 分類")}
          {newDataTabs.includes("xbox") && renderNewFilter("xbox")}
          {tabData === null ? (
            renderLoading()
          ) : pageItems.length > 0 ? (
            <div className="deals-grid">
              {pageItems.map((item) => (
                <DealCard key={item.key} item={item} />
              ))}
            </div>
          ) : newOnly && counts.xbox > 0 ? (
            <p className="muted">最近 30 天內上市的遊戲目前沒有。</p>
          ) : kindFilters.xbox !== "all" && counts.xbox > 0 ? (
            <p className="muted">這個分類目前沒有項目。</p>
          ) : (
            <p className="muted">
              目前 Xbox PC 台灣區沒有特價資訊，請稍後再試。
            </p>
          )}
          {renderPager()}
          <p className="muted">
            完整清單請看{" "}
            <a
              href="https://www.microsoft.com/zh-tw/store/top-paid/games/pc?isdeal=true"
              target="_blank"
              rel="noopener noreferrer"
            >
              微軟商店台灣區 PC 特價頁 →
            </a>
          </p>
        </section>
      )}

      {active === "gamepass" && (
        <section className="deals-section" aria-label="PC Game Pass">
          {sectionHead(
            "🎮 Game Pass 最近新增（PC）",
            `本期新增 ${counts.gamepass} 款` +
              (gamepassTotalCount > 0
                ? ` · 官方最近新增清單共 ${gamepassTotalCount} 款`
                : "")
          )}
          {renderKindFilter("gamepass", kindFilters.gamepass, "PC Game Pass 分類")}
          {newDataTabs.includes("gamepass") && renderNewFilter("gamepass")}
          {tabData === null ? (
            renderLoading()
          ) : pageItems.length > 0 ? (
            <div className="deals-grid">
              {pageItems.map((item) => (
                <DealCard key={item.key} item={item} />
              ))}
            </div>
          ) : newOnly && counts.gamepass > 0 ? (
            <p className="muted">最近 30 天內上市的新進遊戲目前沒有。</p>
          ) : kindFilters.gamepass !== "all" && counts.gamepass > 0 ? (
            <p className="muted">這個分類目前沒有項目。</p>
          ) : (
            <p className="muted">
              目前 Game Pass PC 沒有最近新增的資訊，請稍後再試。
            </p>
          )}
          {renderPager()}
          <p className="muted">
            完整目錄請看{" "}
            <a
              href="https://www.xbox.com/zh-TW/xbox-game-pass/games"
              target="_blank"
              rel="noopener noreferrer"
            >
              Xbox Game Pass 遊戲目錄 →
            </a>
          </p>
          <MembershipServiceSection serviceId="game-pass" />
        </section>
      )}

      {active === "ea" && (
        <section className="deals-section" aria-label="EA">
          {sectionHead(
            "🟠 EA",
            `折扣大→小 · 特價中 ${counts.ea} 款`
          )}
          {renderKindFilter("ea", kindFilters.ea, "EA 分類")}
          {tabData === null ? (
            renderLoading()
          ) : pageItems.length > 0 ? (
            <div className="deals-grid">
              {pageItems.map((item) => (
                <DealCard key={item.key} item={item} />
              ))}
            </div>
          ) : kindFilters.ea !== "all" && counts.ea > 0 ? (
            <p className="muted">這個分類目前沒有項目。</p>
          ) : (
            <p className="muted">
              目前 EA 美國商店沒有特價資訊，請稍後再試。
            </p>
          )}
          {renderPager()}
          <p className="muted">
            EA 特價為美元計價（EA 美國商店）。完整清單請看{" "}
            <a
              href="https://www.ea.com/sales/deals/"
              target="_blank"
              rel="noopener noreferrer"
            >
              EA 特價頁 →
            </a>
          </p>
        </section>
      )}

      {active === "ubisoft" && (
        <section className="deals-section" aria-label="UBISOFT">
          {sectionHead(
            "🟣 UBISOFT",
            `折扣大→小 · 特價頁前 ${counts.ubisoft} 款`
          )}
          {renderKindFilter("ubisoft", kindFilters.ubisoft, "UBISOFT 分類")}
          {tabData === null ? (
            renderLoading()
          ) : pageItems.length > 0 ? (
            <div className="deals-grid">
              {pageItems.map((item) => (
                <DealCard key={item.key} item={item} />
              ))}
            </div>
          ) : kindFilters.ubisoft !== "all" && counts.ubisoft > 0 ? (
            <p className="muted">這個分類目前沒有項目。</p>
          ) : (
            <p className="muted">
              目前 Ubisoft 美國商店沒有特價資訊，請稍後再試。
            </p>
          )}
          {renderPager()}
          <p className="muted">
            Ubisoft 特價為美元計價（Ubisoft 美國商店）；目前只列特價頁前 36
            款。完整清單請看{" "}
            <a
              href="https://store.ubisoft.com/us/bargain-bin-sale"
              target="_blank"
              rel="noopener noreferrer"
            >
              Ubisoft 特價頁 →
            </a>
          </p>
        </section>
      )}

      {active === "fanatical" && (
        <section className="deals-section" aria-label="FANATICAL">
          {sectionHead(
            "💎 FANATICAL",
            `折扣大→小 · 特價中 ${counts.fanatical} 款`
          )}
          {renderKindFilter("fanatical", kindFilters.fanatical, "FANATICAL 分類")}
          {tabData === null ? (
            renderLoading()
          ) : pageItems.length > 0 ? (
            <div className="deals-grid">
              {pageItems.map((item) => (
                <DealCard key={item.key} item={item} />
              ))}
            </div>
          ) : kindFilters.fanatical !== "all" && counts.fanatical > 0 ? (
            <p className="muted">這個分類目前沒有項目。</p>
          ) : (
            <p className="muted">
              目前 Fanatical 沒有特價資訊，請稍後再試。
            </p>
          )}
          {renderPager()}
          <p className="muted">
            Fanatical 特價為美元計價（美國商店）；官方授權序號商，賣
            Steam／Epic／GOG 序號。完整清單請看{" "}
            <a
              href="https://www.fanatical.com/"
              target="_blank"
              rel="noopener noreferrer"
            >
              Fanatical 商店 →
            </a>
          </p>
        </section>
      )}

      {active === "epic" && (
        <section className="deals-section" aria-label="EPIC">
          {sectionHead(
            "🟡 EPIC",
            `折扣大→小 · 特價中 ${counts.epic} 款`
          )}
          {renderKindFilter("epic", kindFilters.epic, "EPIC 分類")}
          {newDataTabs.includes("epic") && renderNewFilter("epic")}
          {tabData === null ? (
            renderLoading()
          ) : pageItems.length > 0 ? (
            <div className="deals-grid">
              {pageItems.map((item) => (
                <DealCard key={item.key} item={item} />
              ))}
            </div>
          ) : newOnly && counts.epic > 0 ? (
            <p className="muted">最近 30 天內上市的遊戲目前沒有。</p>
          ) : kindFilters.epic !== "all" && counts.epic > 0 ? (
            <p className="muted">這個分類目前沒有項目。</p>
          ) : (
            <p className="muted">
              目前 Epic 台灣商店沒有特價資訊，請稍後再試。
            </p>
          )}
          {renderPager()}
          <p className="muted">
            Epic 特價為台幣計價（Epic 台灣商店）。完整清單請看{" "}
            <a
              href="https://store.epicgames.com/en-US/browse?onSale=true&sortBy=releaseDate&sortDir=DESC&count=40"
              target="_blank"
              rel="noopener noreferrer"
            >
              Epic 特價頁 →
            </a>
          </p>
        </section>
      )}

      {active === "gog" && (
        <section className="deals-section" aria-label="GOG">
          {sectionHead(
            "🟣 GOG",
            `折扣大→小 · 特價中 ${counts.gog} 款`
          )}
          {renderKindFilter("gog", kindFilters.gog, "GOG 分類")}
          {newDataTabs.includes("gog") && renderNewFilter("gog")}
          {tabData === null ? (
            renderLoading()
          ) : pageItems.length > 0 ? (
            <div className="deals-grid">
              {pageItems.map((item) => (
                <DealCard key={item.key} item={item} />
              ))}
            </div>
          ) : newOnly && counts.gog > 0 ? (
            <p className="muted">最近 30 天內上市的遊戲目前沒有。</p>
          ) : kindFilters.gog !== "all" && counts.gog > 0 ? (
            <p className="muted">這個分類目前沒有項目。</p>
          ) : (
            <p className="muted">
              目前 GOG 沒有特價資訊，請稍後再試。
            </p>
          )}
          {renderPager()}
          <p className="muted">
            GOG 特價為美元計價（GOG 全球商店無地區鎖、DRM-free，台灣可買；
            價格已換算台幣）。完整清單請看{" "}
            <a
              href="https://www.gog.com/en/games?priceRange=0,100&discounted=1"
              target="_blank"
              rel="noopener noreferrer"
            >
              GOG 特價頁 →
            </a>
          </p>
        </section>
      )}

      {renderFab()}
    </div>
  );
}
