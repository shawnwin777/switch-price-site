"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import type { DealsCarouselItem } from "@/lib/deals-carousel";
import { isNewRelease } from "@/lib/deals-carousel";
import { pageWindow } from "@/lib/pagination";
import DealCard from "./DealCard";
import MembershipServiceSection from "./MembershipTabs";

/** 每頁顯示款數（shawn 定：一次只呈現 30 款，900 款剛好 30 頁）。 */
const PAGE_SIZE = 30;

type TabKey = "free" | "steam" | "xbox" | "gamepass" | "ea" | "ubisoft" | "fanatical" | "epic" | "gog";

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
 *  （GOG）subLine 留空，跟 Steam 同先例。 */
export default function DealsTabs({
  freeGames,
  freeGamesUpcoming,
  steamFree,
  steam,
  steamNew,
  steamTotalCount,
  steamFromFallback,
  xbox,
  xboxNew,
  xboxTotalCount,
  gamepass,
  gamepassTotalCount,
  ea,
  ubisoft,
  fanatical,
  epicDeals,
  gog,
  initialTab,
  initialPage,
  initialNew,
}: {
  freeGames: DealsCarouselItem[];
  freeGamesUpcoming: DealsCarouselItem[];
  steamFree: DealsCarouselItem[];
  steam: DealsCarouselItem[];
  /** Steam 新上市補充（30 天內上市、未特價的原價遊戲，見
   *  lib/deals-carousel.ts steamNew；只有新上市模式才併入顯示）。 */
  steamNew: DealsCarouselItem[];
  steamTotalCount: number;
  steamFromFallback: boolean;
  xbox: DealsCarouselItem[];
  /** XBOX PC 新上市補充（同上，見 lib/xbox-deals.ts newItems）。 */
  xboxNew: DealsCarouselItem[];
  xboxTotalCount: number;
  gamepass: DealsCarouselItem[];
  gamepassTotalCount: number;
  ea: DealsCarouselItem[];
  ubisoft: DealsCarouselItem[];
  fanatical: DealsCarouselItem[];
  /** Epic 特價（台灣商店、台幣計價，見 lib/epic-deals.ts）。 */
  epicDeals: DealsCarouselItem[];
  /** GOG 特價（CheapShark，見 lib/gog-deals.ts）。 */
  gog: DealsCarouselItem[];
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

  // 免費遊戲領取的分類篩選（全部／PC／DLC），切換時回到第 1 頁
  //  （篩選後總頁數變了，殘留頁碼會超出範圍）。
  //  2026-11-26：家機／家機 DLC 兩個篩選鈕拿掉——家機免費遊戲搬去
  //  /console 免費遊戲分頁（見 lib/deals-carousel.ts 分流說明），
  //  /deals 免費區只留 PC 側（freeKinds 含 pc／dlc；跨平台品項仍在
  //  這裡，算進 PC 或 DLC 計數）。
  const [freeFilter, setFreeFilter] = useState<"all" | "pc" | "dlc">("all");
  const freeFilterCounts: Record<"all" | "pc" | "dlc", number> = {
    all: freeGames.length,
    pc: freeGames.filter((it) => it.freeKinds?.includes("pc")).length,
    dlc: freeGames.filter((it) => it.freeKinds?.includes("dlc")).length,
  };
  const freeFiltered =
    freeFilter === "all"
      ? freeGames
      : freeGames.filter((it) => it.freeKinds?.includes(freeFilter));

  // 各特價分頁的本體／DLC 分類篩選（全部／本體／DLC），跟免費區同一套寫法。
  // kind 由各平台 fetcher 在抓取時標記（見 lib/*-deals.ts）；未標記的
  // （舊快取）一律算本體，DLC 只算 kind === "dlc" 者。切換時回到第 1 頁。
  type KindFilter = "all" | "game" | "dlc";
  const kindCounts = (
    items: DealsCarouselItem[]
  ): Record<KindFilter, number> => ({
    all: items.length,
    game: items.filter((it) => it.kind !== "dlc").length,
    dlc: items.filter((it) => it.kind === "dlc").length,
  });
  const kindFiltered = (items: DealsCarouselItem[], f: KindFilter) =>
    f === "all"
      ? items
      : f === "dlc"
        ? items.filter((it) => it.kind === "dlc")
        : items.filter((it) => it.kind !== "dlc");
  const [steamFilter, setSteamFilter] = useState<KindFilter>("all");
  const [xboxFilter, setXboxFilter] = useState<KindFilter>("all");
  const [gamepassFilter, setGamepassFilter] = useState<KindFilter>("all");
  const [eaFilter, setEaFilter] = useState<KindFilter>("all");
  const [ubisoftFilter, setUbisoftFilter] = useState<KindFilter>("all");
  const [fanaticalFilter, setFanaticalFilter] = useState<KindFilter>("all");
  const [epicFilter, setEpicFilter] = useState<KindFilter>("all");
  const [gogFilter, setGogFilter] = useState<KindFilter>("all");
  const steamFilterCounts = kindCounts(steam);
  const xboxFilterCounts = kindCounts(xbox);
  const gamepassFilterCounts = kindCounts(gamepass);
  const eaFilterCounts = kindCounts(ea);
  const ubisoftFilterCounts = kindCounts(ubisoft);
  const fanaticalFilterCounts = kindCounts(fanatical);
  const epicFilterCounts = kindCounts(epicDeals);
  const gogFilterCounts = kindCounts(gog);
  const steamFiltered = kindFiltered(steam, steamFilter);
  const xboxFiltered = kindFiltered(xbox, xboxFilter);
  const gamepassFiltered = kindFiltered(gamepass, gamepassFilter);
  const eaFiltered = kindFiltered(ea, eaFilter);
  const ubisoftFiltered = kindFiltered(ubisoft, ubisoftFilter);
  const fanaticalFiltered = kindFiltered(fanatical, fanaticalFilter);
  const epicFiltered = kindFiltered(epicDeals, epicFilter);
  const gogFiltered = kindFiltered(gog, gogFilter);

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
  /** 特價清單＋新上市補充清單合併（補充品項 key 不重複才併入；
   *  伺服器端已去重，這裡再防一次）。 */
  const mergeNew = (base: DealsCarouselItem[], extra: DealsCarouselItem[]) => {
    const seen = new Set(base.map((it) => it.key));
    return [...base, ...extra.filter((it) => !seen.has(it.key))];
  };
  /** 新上市模式排序：上市日新→舊，同日再按折扣大→小。 */
  const sortByReleaseDesc = (items: DealsCarouselItem[]) =>
    [...items].sort(
      (a, b) =>
        (b.releaseDate ?? "").localeCompare(a.releaseDate ?? "") ||
        b.sortKey - a.sortKey
    );
  const steamAll = mergeNew(steam, steamNew ?? []);
  const xboxAll = mergeNew(xbox, xboxNew ?? []);
  const hasNewData = (key: TabKey) =>
    key === "steam"
      ? steamAll.some((it) => it.releaseDate)
      : key === "xbox"
        ? xboxAll.some((it) => it.releaseDate)
        : key === "gamepass"
          ? gamepass.some((it) => it.releaseDate)
          : key === "epic"
            ? epicDeals.some((it) => it.releaseDate)
            : key === "gog"
              ? gog.some((it) => it.releaseDate)
              : false;
  const [newOnly, setNewOnly] = useState(
    (initialNew ?? false) && hasNewData(initialTab ?? "steam")
  );
  const newCount = (items: DealsCarouselItem[]) =>
    items.filter((it) => isNewRelease(it.releaseDate)).length;
  const applyNew = (items: DealsCarouselItem[]) =>
    newOnly
      ? sortByReleaseDesc(
          items.filter((it) => isNewRelease(it.releaseDate))
        )
      : items;
  // 新上市模式：分類篩選後再併補充清單、篩 30 天內、依上市日排；
  // 全部模式：維持特價清單（補充清單不出現）。
  const steamVisible = newOnly
    ? applyNew(kindFiltered(steamAll, steamFilter))
    : steamFiltered;
  const xboxVisible = newOnly
    ? applyNew(kindFiltered(xboxAll, xboxFilter))
    : xboxFiltered;
  const gamepassVisible = applyNew(gamepassFiltered);
  // EPIC／GOG：沒有新上市補充清單（跟 EA／UBISOFT／FANATICAL 一樣，
  // 新上市模式只篩特價清單裡 30 天內上市者）；兩邊的 releaseDate
  // 是 fetcher 抓的（Epic GraphQL、GOG CheapShark）。
  const epicVisible = newOnly ? applyNew(epicFiltered) : epicFiltered;
  const gogVisible = newOnly ? applyNew(gogFiltered) : gogFiltered;

  /** 分頁 URL：?tab= 一定帶，?page= 只有 >1 才帶（第 1 頁保持短網址），
   *  ?new=1 只有新上市篩選開著才帶（可分享連結）。 */
  const tabUrl = (tab: TabKey, page: number, newOn = newOnly) =>
    `${pathname}?tab=${tab}${page > 1 ? `&page=${page}` : ""}${newOn ? "&new=1" : ""}`;

  /** 切分頁：push 進歷史紀錄，瀏覽器上一頁能還原上一個分頁。
   *  切到沒有上市日資料的分頁時，新上市篩選自動關掉（那頁沒有資料可篩）。 */
  const switchTab = (key: TabKey) => {
    if (key === active) return;
    setJumpOpen(false);
    const keepNew = newOnly && hasNewData(key);
    if (!keepNew && newOnly) setNewOnly(false);
    setActive(key);
    window.history.pushState(null, "", tabUrl(key, pages[key] ?? 1, keepNew));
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
      setNewOnly(newOn && hasNewData(tab));
      setPages((prev) => ({ ...prev, [tab]: page }));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const counts: Record<TabKey, number> = {
    free: freeGames.length + freeGamesUpcoming.length + steamFree.length,
    steam: steam.length,
    xbox: xbox.length,
    gamepass: gamepass.length,
    ea: ea.length,
    ubisoft: ubisoft.length,
    fanatical: fanatical.length,
    epic: epicDeals.length,
    gog: gog.length,
  };
  /** 免費分頁與各特價分頁的分頁數都以「目前篩選後的清單」為準
   *  （篩選切換時總頁數跟著變）。 */
  const visibleCount = (key: TabKey) =>
    key === "free"
      ? freeFiltered.length
      : key === "steam"
        ? steamVisible.length
        : key === "xbox"
          ? xboxVisible.length
          : key === "gamepass"
            ? gamepassVisible.length
            : key === "ea"
              ? eaFiltered.length
              : key === "ubisoft"
                ? ubisoftFiltered.length
                : key === "fanatical"
                  ? fanaticalFiltered.length
                  : key === "epic"
                    ? epicVisible.length
                    : key === "gog"
                      ? gogVisible.length
                      : counts[key];
  const totalPages = (key: TabKey) =>
    Math.max(1, Math.ceil(visibleCount(key) / PAGE_SIZE));
  const pageItems = (key: TabKey, all: DealsCarouselItem[]) => {
    const p = Math.min(Math.max(1, pages[key]), totalPages(key));
    return all.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE);
  };
  const goPage = (key: TabKey, p: number) => {
    const next = Math.min(Math.max(1, p), totalPages(key));
    setPages((prev) => ({ ...prev, [key]: next }));
    // 同分頁翻頁用 replace（不污染上一頁紀錄），URL 的 ?page= 跟著變。
    if (key === active) window.history.replaceState(null, "", tabUrl(key, next));
    // 翻頁後捲回分頁區塊頂部，避免留在頁面底部看不到新內容
    // （手機浮動分頁／頁內分頁都在頁面下方，翻頁後不捲回就看不到新頁）。
    tabsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // 浮動分頁的跳頁彈框：點中間「第 X / Y 頁」才打開（跟牆頁同一套做法）。
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpValue, setJumpValue] = useState("");

  /** 手機浮動分頁（跟牆頁同一套：左下角 fixed、一排三顆、點中間跳頁；
   *  只有當前分頁超過 1 頁時才出現；免費分頁也分頁（篩選後的清單每頁 30 款）。
   *  桌機隱藏、手機才顯示是 CSS 控制（.pagination-fab，見 globals.css）。 */
  const renderFab = () => {
    const total = totalPages(active);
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

  const renderPager = (key: TabKey) => {
    const total = totalPages(key);
    if (total <= 1) return null;
    const p = Math.min(Math.max(1, pages[key]), total);
    return (
      <nav className="pagination deals-pager" aria-label="分頁">
        <button
          type="button"
          className="chip"
          disabled={p <= 1}
          onClick={() => goPage(key, p - 1)}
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
              onClick={() => goPage(key, n)}
            >
              {n}
            </button>
          )
        )}
        <button
          type="button"
          className="chip"
          disabled={p >= total}
          onClick={() => goPage(key, p + 1)}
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
    setFilter: (f: KindFilter) => void,
    filterCounts: Record<KindFilter, number>,
    label: string
  ) => (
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
            onClick={() => {
              setFilter(key);
              setPages((prev) => ({ ...prev, [tab]: 1 }));
              window.history.replaceState(null, "", tabUrl(tab, 1));
            }}
          >
            {lab} ({filterCounts[key]})
          </button>
        ))}
      </div>
    </div>
  );

  /** 「新上市」篩選列（全部／新上市，附新上市款數；跟分類同一套寫法）。
   *  只在有上市日資料的分頁顯示（由呼叫端 hasNewData 把關）。切換時回到
   *  第 1 頁、?new=1 進 URL、可分享連結。
   *  saleItems＝分類篩選後的特價清單（「全部」的數字）；mergedItems＝
   *  同分類再併新上市補充清單（「新上市」的數字，含未特價的原價遊戲）。
   *  2026-12-06 語意修正：新上市跟特價沒關係，有沒有特價都算。 */
  const renderNewFilter = (
    tab: TabKey,
    saleItems: DealsCarouselItem[],
    mergedItems: DealsCarouselItem[]
  ) => (
    <>
      <div className="deals-filter-row">
        <h3 className="deals-subhead">上市</h3>
        <div className="deals-filter-btns" role="group" aria-label="新上市篩選">
          <button
            type="button"
            className={`chip ${!newOnly ? "active" : ""}`}
            aria-pressed={!newOnly}
            onClick={() => {
              setNewOnly(false);
              setPages((prev) => ({ ...prev, [tab]: 1 }));
              window.history.replaceState(null, "", tabUrl(tab, 1, false));
            }}
          >
            全部 ({saleItems.length})
          </button>
          <button
            type="button"
            className={`chip ${newOnly ? "active" : ""}`}
            aria-pressed={newOnly}
            onClick={() => {
              setNewOnly(true);
              setPages((prev) => ({ ...prev, [tab]: 1 }));
              window.history.replaceState(null, "", tabUrl(tab, 1, true));
            }}
          >
            🔥 新上市 ({newCount(mergedItems)})
          </button>
        </div>
      </div>
      <p className="muted">
        新上市＝上市日在最近 30 天內（含今天），有沒有特價都算。
      </p>
    </>
  );

  const freePage = pageItems("free", freeFiltered);
  const steamPage = pageItems("steam", steamVisible);
  const xboxPage = pageItems("xbox", xboxVisible);
  const gamepassPage = pageItems("gamepass", gamepassVisible);
  const eaPage = pageItems("ea", eaFiltered);
  const ubisoftPage = pageItems("ubisoft", ubisoftFiltered);
  const fanaticalPage = pageItems("fanatical", fanaticalFiltered);
  const epicPage = pageItems("epic", epicVisible);
  const gogPage = pageItems("gog", gogVisible);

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
            `免費領取 ${freeGames.length} 款 · 即將免費 ${freeGamesUpcoming.length} 款 · Steam 限時免費 ${steamFree.length} 款`
          )}
          <div className="deals-section-body">
            {freeGames.length > 0 ? (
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
                        onClick={() => {
                          setFreeFilter(key);
                          // 分類切換時回到第 1 頁（篩選後總頁數變了，殘留頁碼會超出範圍），URL 的 ?page= 也清掉。
                          setPages((prev) => ({ ...prev, free: 1 }));
                          window.history.replaceState(null, "", tabUrl("free", 1));
                        }}
                      >
                        {label} ({freeFilterCounts[key]})
                      </button>
                    ))}
                  </div>
                </div>
                <p className="muted">
                  免費領取（Epic／GOG／GamerPower 聚合，點卡片去官方頁面領取；DLC
                  有標註。家機免費遊戲請看 /console 免費遊戲分頁）。
                </p>
                {freeFiltered.length > 0 ? (
                  <>
                    <div className="deals-grid">
                      {freePage.map((item) => (
                        <DealCard key={item.key} item={item} />
                      ))}
                    </div>
                    {renderPager("free")}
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
            {freeGamesUpcoming.length > 0 && (
              <>
                <h3 className="deals-subhead">即將免費</h3>
                <div className="deals-grid">
                  {freeGamesUpcoming.map((item) => (
                    <DealCard key={item.key} item={item} />
                  ))}
                </div>
              </>
            )}
            {steamFree.length > 0 && (
              <>
                <h3 className="deals-subhead">Steam 限時免費領取</h3>
                <div className="deals-grid">
                  {steamFree.map((item) => (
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
            `折扣大→小 · 前 ${steam.length} 款` +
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
              {steam.length} 款精選（不是完整特價清單）；每小時會重新抓取，
              恢復後自動回到完整清單。Epic 免費遊戲與其他分頁不受影響。
            </p>
          )}
          {renderKindFilter(
            "steam",
            steamFilter,
            setSteamFilter,
            steamFilterCounts,
            "STEAM 分類"
          )}
          {hasNewData("steam") &&
            renderNewFilter(
              "steam",
              steamFiltered,
              kindFiltered(steamAll, steamFilter)
            )}
          {steamPage.length > 0 ? (
            <div className="deals-grid">
              {steamPage.map((item) => (
                <DealCard key={item.key} item={item} />
              ))}
            </div>
          ) : newOnly && steam.length > 0 ? (
            <p className="muted">最近 30 天內上市的遊戲目前沒有。</p>
          ) : steamFilter !== "all" && steam.length > 0 ? (
            <p className="muted">這個分類目前沒有項目。</p>
          ) : (
            <p className="muted">
              目前 Steam 台灣區沒有特價資訊，請稍後再試。
            </p>
          )}
          {renderPager("steam")}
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
            `折扣最大的 ${xbox.length} 款` +
              (xboxTotalCount > 0
                ? ` · 台灣區共 ${xboxTotalCount.toLocaleString("zh-Hant-TW")} 款特價`
                : "")
          )}
          {renderKindFilter(
            "xbox",
            xboxFilter,
            setXboxFilter,
            xboxFilterCounts,
            "XBOX PC 分類"
          )}
          {hasNewData("xbox") &&
            renderNewFilter(
              "xbox",
              xboxFiltered,
              kindFiltered(xboxAll, xboxFilter)
            )}
          {xboxPage.length > 0 ? (
            <div className="deals-grid">
              {xboxPage.map((item) => (
                <DealCard key={item.key} item={item} />
              ))}
            </div>
          ) : newOnly && xbox.length > 0 ? (
            <p className="muted">最近 30 天內上市的遊戲目前沒有。</p>
          ) : xboxFilter !== "all" && xbox.length > 0 ? (
            <p className="muted">這個分類目前沒有項目。</p>
          ) : (
            <p className="muted">
              目前 Xbox PC 台灣區沒有特價資訊，請稍後再試。
            </p>
          )}
          {renderPager("xbox")}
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
            `本期新增 ${gamepass.length} 款` +
              (gamepassTotalCount > 0
                ? ` · 官方最近新增清單共 ${gamepassTotalCount} 款`
                : "")
          )}
          {renderKindFilter(
            "gamepass",
            gamepassFilter,
            setGamepassFilter,
            gamepassFilterCounts,
            "PC Game Pass 分類"
          )}
          {hasNewData("gamepass") &&
            renderNewFilter("gamepass", gamepassFiltered, gamepassFiltered)}
          {gamepassPage.length > 0 ? (
            <div className="deals-grid">
              {gamepassPage.map((item) => (
                <DealCard key={item.key} item={item} />
              ))}
            </div>
          ) : newOnly && gamepass.length > 0 ? (
            <p className="muted">最近 30 天內上市的新進遊戲目前沒有。</p>
          ) : gamepassFilter !== "all" && gamepass.length > 0 ? (
            <p className="muted">這個分類目前沒有項目。</p>
          ) : (
            <p className="muted">
              目前 Game Pass PC 沒有最近新增的資訊，請稍後再試。
            </p>
          )}
          {renderPager("gamepass")}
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
            `折扣大→小 · 特價中 ${ea.length} 款`
          )}
          {renderKindFilter(
            "ea",
            eaFilter,
            setEaFilter,
            eaFilterCounts,
            "EA 分類"
          )}
          {eaPage.length > 0 ? (
            <div className="deals-grid">
              {eaPage.map((item) => (
                <DealCard key={item.key} item={item} />
              ))}
            </div>
          ) : eaFilter !== "all" && ea.length > 0 ? (
            <p className="muted">這個分類目前沒有項目。</p>
          ) : (
            <p className="muted">
              目前 EA 美國商店沒有特價資訊，請稍後再試。
            </p>
          )}
          {renderPager("ea")}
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
            `折扣大→小 · 特價頁前 ${ubisoft.length} 款`
          )}
          {renderKindFilter(
            "ubisoft",
            ubisoftFilter,
            setUbisoftFilter,
            ubisoftFilterCounts,
            "UBISOFT 分類"
          )}
          {ubisoftPage.length > 0 ? (
            <div className="deals-grid">
              {ubisoftPage.map((item) => (
                <DealCard key={item.key} item={item} />
              ))}
            </div>
          ) : ubisoftFilter !== "all" && ubisoft.length > 0 ? (
            <p className="muted">這個分類目前沒有項目。</p>
          ) : (
            <p className="muted">
              目前 Ubisoft 美國商店沒有特價資訊，請稍後再試。
            </p>
          )}
          {renderPager("ubisoft")}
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
            `折扣大→小 · 特價中 ${fanatical.length} 款`
          )}
          {renderKindFilter(
            "fanatical",
            fanaticalFilter,
            setFanaticalFilter,
            fanaticalFilterCounts,
            "FANATICAL 分類"
          )}
          {fanaticalPage.length > 0 ? (
            <div className="deals-grid">
              {fanaticalPage.map((item) => (
                <DealCard key={item.key} item={item} />
              ))}
            </div>
          ) : fanaticalFilter !== "all" && fanatical.length > 0 ? (
            <p className="muted">這個分類目前沒有項目。</p>
          ) : (
            <p className="muted">
              目前 Fanatical 沒有特價資訊，請稍後再試。
            </p>
          )}
          {renderPager("fanatical")}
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
            `折扣大→小 · 特價中 ${epicDeals.length} 款`
          )}
          {renderKindFilter(
            "epic",
            epicFilter,
            setEpicFilter,
            epicFilterCounts,
            "EPIC 分類"
          )}
          {hasNewData("epic") &&
            renderNewFilter("epic", epicFiltered, epicFiltered)}
          {epicPage.length > 0 ? (
            <div className="deals-grid">
              {epicPage.map((item) => (
                <DealCard key={item.key} item={item} />
              ))}
            </div>
          ) : newOnly && epicDeals.length > 0 ? (
            <p className="muted">最近 30 天內上市的遊戲目前沒有。</p>
          ) : epicFilter !== "all" && epicDeals.length > 0 ? (
            <p className="muted">這個分類目前沒有項目。</p>
          ) : (
            <p className="muted">
              目前 Epic 台灣商店沒有特價資訊，請稍後再試。
            </p>
          )}
          {renderPager("epic")}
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
            `折扣大→小 · 特價中 ${gog.length} 款`
          )}
          {renderKindFilter(
            "gog",
            gogFilter,
            setGogFilter,
            gogFilterCounts,
            "GOG 分類"
          )}
          {hasNewData("gog") &&
            renderNewFilter("gog", gogFiltered, gogFiltered)}
          {gogPage.length > 0 ? (
            <div className="deals-grid">
              {gogPage.map((item) => (
                <DealCard key={item.key} item={item} />
              ))}
            </div>
          ) : newOnly && gog.length > 0 ? (
            <p className="muted">最近 30 天內上市的遊戲目前沒有。</p>
          ) : gogFilter !== "all" && gog.length > 0 ? (
            <p className="muted">這個分類目前沒有項目。</p>
          ) : (
            <p className="muted">
              目前 GOG 沒有特價資訊，請稍後再試。
            </p>
          )}
          {renderPager("gog")}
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
