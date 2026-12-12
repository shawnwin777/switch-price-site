"use client";

import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { createSupabaseBrowserClient } from "@/lib/supabase-client";
import { InstallHint, useInstallApp } from "./InstallAppButton";
import CoverImage from "./CoverImage";
import SiteUpdates from "./SiteUpdates";
import type { ShortsVideo } from "@/lib/youtube-shorts";

/** 首頁斜切抽屜選單（2026-11-23 shawn 定；順序 2026-12-04 shawn 定）。
 *  左邊是斜切品牌板（SGS logo＋標語），右邊是六個選單，順序：
 *  今天玩什麼？ → /gacha（第一格，遊戲扭蛋＋查價；滑過去／點按展開
 *  抽屜預覽：最新 4 支 YT Shorts 2x2，點縮圖站內 lightbox 播放，
 *  點選單本身直接進 /gacha）、SWITCH → /switch-price、PC GAMES → /deals、
 *  GAMING CONSOLE → /console、會員登入 → /login?next=/（第五格，
 *  關於我正上方；首頁不顯示上方導覽列，登入入口在這裡，點了直接進
 *  登入頁、不開抽屜，2026-11-25 shawn：抽屜裡的「前往登入」不好按）、
 *  關於我 → /about（第六格，2026-11-26 從展開面板拉出來獨立成頁，
 *  點了直接進頁面、不再跳到封面；滑過去照樣展開預覽，跟其他選單一樣）。
 *  查價原本是獨立一格（/search，2026-12-04 上線），同日 shawn 決定併進
 *  今天玩什麼？（兩個差不多），選單只留今天玩什麼？。
 *  hover／點按其他選單時，品牌板像抽屜一樣被抽走（向左滑出＋微斜），
 *  露出底下的預覽圖列，停在那裡不彈回；移開後延遲一下才收回。
 *  SWITCH 預覽 = 站內特價 Switch 遊戲（Nintendo CDN 封面）；
 *  PC 預覽 = Steam＋Xbox PC 特價（官方圖）；家機預覽 = Xbox＋PS 特價；
 *  關於我預覽 = 介紹文字＋IG／Threads／Discord 圖標。
 *  預覽圖由 server 端 page.tsx 抓好當 props 傳進來，失敗時這裡
 *  顯示漸層佔位、不讓整頁掛掉。
 *  手機（≤860px）不玩抽屜：上下堆疊看不到品牌板滑開，選單點一下
 *  直接進連結（hover／focus 也不展開預覽，避免點按時頁面先被拉長）；
 *  品牌板的滑出動畫在手機版停用。 */

export interface HomePreviewItem {
  key: string;
  title: string;
  /** 官方圖（Nintendo／Steam／Microsoft／PlayStation CDN）。 */
  image: string;
  url: string;
  badge: string;
  priceLine: string;
  /** 來源標籤：Switch／Steam／Xbox PC／Xbox／PlayStation。 */
  source: string;
  /** true = 外站商店連結（新分頁開）；false = 站內遊戲頁。 */
  external: boolean;
}

export interface HomePreviews {
  switch: HomePreviewItem[];
  steam: HomePreviewItem[];
  pc: HomePreviewItem[];
  console: HomePreviewItem[];
  /** 今天玩什麼？預覽：最新 4 支 YT Shorts（抓不到時為空陣列，顯示佔位）。 */
  gachaShorts: ShortsVideo[];
}

/** PWA 安裝入口（2026-12-04 shawn 決定：首頁選單最後一格「安裝 App」，
 *  跟手機版導覽列的「app」小框按鈕共用同一套邏輯，見
 *  components/InstallAppButton.tsx 的 useInstallApp）。 */

type MenuKey =
  | "login"
  | "switch"
  | "steam"
  | "pc"
  | "console"
  | "gacha"
  | "about"
  | "updates";

/** 關抽屜前的停頓（毫秒）：滑鼠離開選單／預覽區後先等一下，
 *  避免在兩個區域之間移動時閃爍、也做出「停在那裡」的感覺。 */
const CLOSE_DELAY_MS = 450;

const MENU: {
  key: MenuKey;
  href: string;
  title: string;
  sub: string;
  icon: ReactNode;
}[] = [
  {
    key: "gacha",
    href: "/gacha",
    title: "今天玩什麼？",
    sub: "遊戲扭蛋＋查價 · 隨機推薦一款好遊戲，也能查價比價",
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="3" y="3" width="18" height="18" rx="4" />
        <circle cx="8.5" cy="8.5" r="1.1" fill="currentColor" stroke="none" />
        <circle cx="15.5" cy="8.5" r="1.1" fill="currentColor" stroke="none" />
        <circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none" />
        <circle cx="8.5" cy="15.5" r="1.1" fill="currentColor" stroke="none" />
        <circle cx="15.5" cy="15.5" r="1.1" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
  {
    key: "switch",
    href: "/switch-price",
    title: "SWITCH",
    sub: "Switch 比價 · 35 國 eShop 跨區比價",
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="2.5" y="6" width="19" height="12" rx="3" />
        <rect x="8" y="9" width="8" height="6" rx="1" />
        <circle cx="5.5" cy="12" r="0.9" fill="currentColor" stroke="none" />
        <circle cx="18.5" cy="12" r="0.9" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
  {
    key: "steam",
    href: "/steam",
    title: "STEAM",
    sub: "Steam 特價 · 類型、語言、評價篩選",
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="12" cy="12" r="9" />
        <circle cx="15.5" cy="8.5" r="2.5" />
        <path d="M13.8 10.2 5 16" />
        <circle cx="5" cy="16.5" r="1.6" />
      </svg>
    ),
  },
  {
    key: "pc",
    href: "/deals",
    title: "PC GAMES",
    sub: "更多PC特價 · Xbox PC、Epic、GOG、免費遊戲",
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="3" y="4" width="18" height="12" rx="2" />
        <path d="M9 20h6" />
        <path d="M12 16v4" />
      </svg>
    ),
  },
  {
    key: "console",
    href: "/console",
    title: "GAMING CONSOLE",
    sub: "家機特價 · Xbox 家機、PlayStation",
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M7 7h10a5 5 0 0 1 5 5v1a3 3 0 0 1-3 3c-1.2 0-2-.7-2.6-1.8H7.6C7 15.3 6.2 16 5 16a3 3 0 0 1-3-3v-1a5 5 0 0 1 5-5Z" />
        <path d="M8 10.5v3M6.5 12h3" />
        <circle cx="16" cy="11" r="0.8" fill="currentColor" stroke="none" />
        <circle cx="18" cy="13" r="0.8" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
  {
    key: "login",
    href: "/login?next=/",
    title: "會員登入",
    sub: "登入會員 · 收藏遊戲、同步已購買",
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <circle cx="9" cy="11" r="2" />
        <path d="M5.5 16.5c.8-2 2-2.8 3.5-2.8s2.7.8 3.5 2.8" />
        <path d="M15.5 9.5h4" />
        <path d="M15.5 13h4" />
      </svg>
    ),
  },
  {
    key: "about",
    href: "/about",
    title: "關於我",
    sub: "SHAWN GAME STUDIO · Instagram／Threads／Discord",
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5" />
      </svg>
    ),
  },
  {
    // 更新資訊（2026-12-12 shawn 指定放在「關於我」下方、「安裝 App」上方；
    // 點進 /about#updates 看從開站到現在的大更新，hover 預覽最新幾筆）。
    key: "updates",
    href: "/about#updates",
    title: "更新資訊",
    sub: "網站工作日誌 · 新功能與大改版都在這",
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 12a9 9 0 1 0 3-6.7" />
        <path d="M3 4v5h5" />
        <path d="M12 7v5l3.5 2" />
      </svg>
    ),
  },
];

function PreviewTiles({ items }: { items: HomePreviewItem[] }) {
  if (items.length === 0) {
    return (
      <div className="home-preview-empty">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="home-preview-tile home-preview-tile-empty" aria-hidden="true">
            <span className="home-preview-tile-shimmer" />
            <span className="home-preview-tile-text">預覽準備中…</span>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="home-preview-grid">
      {items.map((item) => {
        const inner = (
          <>
            <span className="home-preview-thumb">
              <CoverImage src={item.image} alt={item.title} loading="lazy" />
              {item.badge ? <span className="home-preview-badge">{item.badge}</span> : null}
              <span className="home-preview-source">{item.source}</span>
            </span>
            <span className="home-preview-tile-title">{item.title}</span>
            <span className="home-preview-tile-price">{item.priceLine}</span>
          </>
        );
        return item.external ? (
          <a
            key={item.key}
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="home-preview-tile"
          >
            {inner}
          </a>
        ) : (
          <Link key={item.key} href={item.url} className="home-preview-tile">
            {inner}
          </Link>
        );
      })}
    </div>
  );
}

/** 今天玩什麼？預覽：最新 4 支 YT Shorts，2x2（左上、右上、左下、右下）。
 *  直式 9:16 縮圖（i.ytimg.com，跟 /gacha 輪播同一張圖），點縮圖站內
 *  lightbox 播放（onPlay 回傳給 HomeMenu 開 lightbox，不跳離首頁）。
 *  抓不到 Shorts 時顯示佔位（跟其他預覽同一套 shimmer），不讓首頁壞掉。 */
function GachaShortsPreview({
  videos,
  onPlay,
}: {
  videos: ShortsVideo[];
  onPlay: (v: ShortsVideo) => void;
}) {
  if (videos.length === 0) {
    return (
      <div className="home-preview-empty">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="home-preview-tile home-preview-tile-empty" aria-hidden="true">
            <span className="home-preview-tile-shimmer" />
            <span className="home-preview-tile-text">預覽準備中…</span>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="home-shorts-grid" role="list" aria-label="最新 Shorts 預覽">
      {videos.map((v) => (
        <button
          key={v.id}
          type="button"
          role="listitem"
          className="home-shorts-tile"
          onClick={() => onPlay(v)}
          aria-label={`播放：${v.title}`}
        >
          <span className="shorts-thumb">
            <img
              src={`https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`}
              alt={v.title}
              loading="lazy"
            />
            <span className="shorts-card-play" aria-hidden="true">
              ▶
            </span>
          </span>
          <span className="home-shorts-title">{v.title}</span>
        </button>
      ))}
    </div>
  );
}

function AboutPreview() {
  return (
    <div className="home-about-preview">
      <p className="home-about-preview-text">
        SHAWN GAME STUDIO
        是個人經營的非官方遊戲比價站：Switch 跨區比價、PC
        與家機特價、NSO 會員跨區比價與歷史低價，價格取自 Nintendo、Sony、
        Microsoft、Valve、Epic 各官方商店的公開資料，僅供參考，實際價格以商店頁面為準。
        本站與任天堂、索尼、微軟、Valve、Epic、EA、Ubisoft、Fanatical、GamerPower、GOG
        沒有任何關聯。
      </p>
      <ul className="home-about-social">
        <li>
          <a
            href="https://www.instagram.com/shawn1106_"
            target="_blank"
            rel="noopener noreferrer"
            className="home-about-social-link"
          >
            <span className="home-about-social-icon" aria-hidden="true">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="3" y="3" width="18" height="18" rx="5" />
                <circle cx="12" cy="12" r="4" />
                <circle cx="17.2" cy="6.8" r="0.9" fill="currentColor" stroke="none" />
              </svg>
            </span>
            <span className="home-about-social-text">
              <span className="home-about-social-name">Instagram</span>
              <span className="home-about-social-handle">shawn1106_</span>
            </span>
          </a>
        </li>
        <li>
          <a
            href="https://www.threads.net/@shawn1106_"
            target="_blank"
            rel="noopener noreferrer"
            className="home-about-social-link"
          >
            <span className="home-about-social-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect
                  x="3"
                  y="3"
                  width="18"
                  height="18"
                  rx="5"
                  stroke="currentColor"
                  strokeWidth="1.8"
                />
                <text
                  x="12"
                  y="16.5"
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="800"
                  fill="currentColor"
                >
                  @
                </text>
              </svg>
            </span>
            <span className="home-about-social-text">
              <span className="home-about-social-name">Threads</span>
              <span className="home-about-social-handle">shawn1106_</span>
            </span>
          </a>
        </li>
        <li>
          <a
            href="https://discord.com/users/913092036079517717"
            target="_blank"
            rel="noopener noreferrer"
            className="home-about-social-link"
          >
            <span className="home-about-social-icon" aria-hidden="true">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M8 17c-2.5 0-4.5-1.8-4.5-4.5v-1C3.5 8 6 5.5 9 5.5h6c3 0 5.5 2.5 5.5 5.5v1C20.5 15.2 18.5 17 16 17c-1 0-1.8-.5-2.4-1.3H10.4C9.8 16.5 9 17 8 17Z" />
                <circle cx="9" cy="11" r="0.9" fill="currentColor" stroke="none" />
                <circle cx="15" cy="11" r="0.9" fill="currentColor" stroke="none" />
              </svg>
            </span>
            <span className="home-about-social-text">
              <span className="home-about-social-name">Discord</span>
              <span className="home-about-social-handle">shawn1106</span>
            </span>
          </a>
        </li>
        <li>
          <a
            href="https://line.me/R/ti/p/@518huxix"
            target="_blank"
            rel="noopener noreferrer"
            className="home-about-social-link"
          >
            <span className="home-about-social-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M5 4h14a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3h-8.5L7 19.5v-3.5H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z"
                  stroke="#06C755"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <text
                  x="12"
                  y="12.6"
                  textAnchor="middle"
                  fontSize="5.2"
                  fontWeight="800"
                  fill="#06C755"
                >
                  LINE
                </text>
              </svg>
            </span>
            <span className="home-about-social-text">
              <span className="home-about-social-name">LINE 官方帳號</span>
              <span className="home-about-social-handle">@518huxix</span>
            </span>
          </a>
        </li>
      </ul>
      <div className="home-about-donate">
        <p className="home-about-donate-text">
          你的贊助，是我繼續抓價格的燃料。
        </p>
        <a
          href="https://shawn-game-studio.bobaboba.me"
          target="_blank"
          rel="noopener noreferrer"
          className="home-about-donate-btn"
        >
          <img
            src="https://s3.ap-southeast-1.amazonaws.com/media.anyonelab.com/images/boba/boba-embed-icon.png"
            alt=""
            aria-hidden="true"
            className="home-about-donate-icon"
          />
          請我喝珍奶！
        </a>
      </div>
    </div>
  );
}

export default function HomeMenu({ previews }: { previews: HomePreviews }) {
  const [active, setActive] = useState<MenuKey | null>(null);
  const [loggedIn, setLoggedIn] = useState(false);
  /** 今天玩什麼？預覽 Shorts 的站內 lightbox（跟 /gacha 輪播同一套）。 */
  const [playing, setPlaying] = useState<ShortsVideo | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // PWA 安裝（2026-12-04）：共用 useInstallApp（beforeinstallprompt 存起來，
  // 點了再 prompt()；裝好後把「安裝 App」這一格隱藏；沒提示就顯示操作說明）。
  const { installed, showHint, install } = useInstallApp();

  // 已登入時藏起「會員登入」卡（點了只會導回首頁、容易誤導）；
  // 跟上方導覽列一樣用瀏覽器端 auth 狀態（首頁是 ISR 快取，不能由 server 端依使用者決定）。
  useEffect(() => {
    const db = createSupabaseBrowserClient();
    db.auth.getUser().then(({ data }) => setLoggedIn(!!data.user));
    const {
      data: { subscription },
    } = db.auth.onAuthStateChange((_event, session) =>
      setLoggedIn(!!session?.user)
    );
    return () => subscription.unsubscribe();
  }, []);

  // Shorts lightbox 開著時按 Esc 關閉（跟 /gacha 的 ShortsCarousel 同一套）。
  useEffect(() => {
    if (!playing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPlaying(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playing]);

  const cancelClose = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => setActive(null), CLOSE_DELAY_MS);
  };

  const open = (key: MenuKey) => {
    cancelClose();
    setActive(key);
  };

  /** 手機寬度（≤860px）：上下堆疊不玩抽屜，選單點了直接進連結。 */
  const isMobileWidth = () =>
    typeof window !== "undefined" &&
    window.matchMedia("(max-width: 860px)").matches;

  /** 觸控裝置點連結：第一次點先展開預覽、留在本頁，
   *  已經展開時再點才真的進連結；手機寬度不攔截、直接進連結，
   *  桌機 hover 不受影響。會員登入不攔截：點了直接進連結。
   *  今天玩什麼？也攔截（第一下展開 Shorts 預覽，第二下才進 /gacha）。 */
  const handleLinkClick = (key: MenuKey, e: MouseEvent) => {
    if (
      key !== "login" &&
      typeof window !== "undefined" &&
      window.matchMedia("(hover: none)").matches &&
      !isMobileWidth()
    ) {
      if (active !== key) {
        e.preventDefault();
        open(key);
      }
    }
  };

  const previewItems: HomePreviewItem[] =
    active === "switch" ? previews.switch : active === "steam" ? previews.steam : active === "pc" ? previews.pc : active === "console" ? previews.console : [];

  return (
    <section
      className={`home-diagonal${active ? " drawer-open" : ""}`}
      data-active={active ?? ""}
      onMouseEnter={cancelClose}
      onMouseLeave={scheduleClose}
    >
      <div className="home-drawer-zone" onMouseEnter={cancelClose}>
        {/* 抽屜底層：預覽圖列，品牌板被抽走後露出來 */}
        <div
          className="home-preview-panel"
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
          aria-hidden={active === null}
        >
          {active === "about" ? (
            <AboutPreview key="about" />
          ) : active === "updates" ? (
            <div key="updates" className="home-updates-preview">
              <p className="home-updates-preview-title">最近工作日誌</p>
              <SiteUpdates limit={6} />
            </div>
          ) : active === "gacha" ? (
            <GachaShortsPreview
              key="gacha"
              videos={previews.gachaShorts}
              onPlay={setPlaying}
            />
          ) : active ? (
            <PreviewTiles key={active} items={previewItems} />
          ) : null}
        </div>

        {/* 抽屜前板：斜切品牌區，hover 時向左滑出 */}
        <div className="home-brand-panel" onMouseEnter={cancelClose}>
          <Image
            src="/sgs-logo.png"
            alt="SHAWN GAME STUDIO"
            width={2172}
            height={724}
            priority
            className="home-menu-logo"
          />
          <h1 className="home-hero-title">
            遊戲比價，<span>從這裡開始</span>
          </h1>
          <p className="home-hero-sub">
            Switch 跨區比價、PC 與家機特價、NSO 會員跨區比價、歷史低價——
            價格取自各官方商店公開資料，僅供參考。
          </p>
        </div>
      </div>

      <nav className="home-menu-list" aria-label="遊戲選單">
        {/* hover 橋接（2026-12-05 修 hover 斷層）：選單跟預覽面板之間隔著
         *  32px grid gap，加上預覽面板斜切 clip-path 裁掉的右緣，滑鼠慢慢
         *  移過去時中途沒有任何元素接住 hover，450ms 關閉計時器跑完抽屜
         *  就先關了、點不到縮圖（快速滑過才點得到，就是因為趕在計時器
         *  跑完前進了面板）。這塊透明帶蓋住整段 gap，滑進來就 cancelClose；
         *  再往左進抽屜區（.home-drawer-zone onMouseEnter）跟面板本身
         *  （onMouseEnter）也都會取消，整條路徑不斷 hover、不會中途關掉。
         *  手機版上下直排、沒有左右 gap，CSS 直接 display:none（見 globals.css）。 */}
        <div
          className="home-menu-bridge"
          aria-hidden="true"
          onMouseEnter={cancelClose}
        />
        {MENU.filter((item) => !loggedIn || item.key !== "login").map((item) => {
          const isActive = active === item.key;
          const body = (
            <>
              <span className="home-menu-icon" aria-hidden="true">
                {item.icon}
              </span>
              <span className="home-menu-item-text">
                <span className="home-menu-item-title">{item.title}</span>
                <span className="home-menu-item-sub">{item.sub}</span>
              </span>
              <span className="home-menu-arrow" aria-hidden="true">
                →
              </span>
            </>
          );
          const common = {
            className: `home-menu-item${isActive ? " is-active" : ""}`,
            /* 會員登入不開抽屜：hover／focus 也不展開預覽，點了直接進連結。
             * 手機寬度不展開預覽：點按時 hover／focus 的合成事件
             * 也不要先把預覽展開、把頁面拉長。
             * 關於我現在是連到 /about 的連結（2026-11-26），跟其他選項一樣
             * 滑過去就展開預覽、點了進頁面，不再是開關面板的按鈕。
             * 今天玩什麼？滑過去展開 Shorts 預覽（2026-12-04），點了進 /gacha。 */
            onMouseEnter: () => {
              if (item.key !== "login" && !isMobileWidth()) open(item.key);
            },
            onFocus: () => {
              if (item.key !== "login" && !isMobileWidth()) open(item.key);
            },
          };
          return (
            <Link
              key={item.key}
              href={item.href}
              {...common}
              onClick={(e) => handleLinkClick(item.key, e)}
            >
              {body}
            </Link>
          );
        })}
        {/* PWA 安裝（2026-12-04）：首頁選單最後一格，在「關於我」正下方；
         *  裝好後隱藏；只在首頁出現。 */}
        {!installed && (
          <>
            <button
              type="button"
              className="home-menu-item"
              onClick={install}
              aria-label="安裝 App"
            >
              <span className="home-menu-icon" aria-hidden="true">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 3v11" />
                  <path d="M7.5 10.5 12 15l4.5-4.5" />
                  <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
                </svg>
              </span>
              <span className="home-menu-item-text">
                <span className="home-menu-item-title">安裝 App</span>
                <span className="home-menu-item-sub">
                  安裝到主畫面 · 像 App 一樣快速開啟
                </span>
              </span>
              <span className="home-menu-arrow" aria-hidden="true">
                →
              </span>
            </button>
            {showHint && (
              <InstallHint className="home-install-hint" />
            )}
          </>
        )}
      </nav>

      {/* 今天玩什麼？預覽 Shorts 的站內 lightbox（跟 /gacha 輪播同一套樣式）：
       * 點背景／✕／Esc 關閉，播完留在首頁。 */}
      {playing && (
        <div
          className="shorts-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={playing.title}
          onClick={() => setPlaying(null)}
        >
          <div
            className="shorts-lightbox-frame"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="shorts-lightbox-close"
              onClick={() => setPlaying(null)}
              aria-label="關閉影片"
            >
              ✕
            </button>
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${playing.id}?autoplay=1&rel=0`}
              title={playing.title}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
            />
            <p className="shorts-lightbox-title">{playing.title}</p>
          </div>
        </div>
      )}
    </section>
  );
}
