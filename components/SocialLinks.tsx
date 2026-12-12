import type { ReactNode } from "react";

/** 官方社群連結（2026-12-12 shawn 提供：IG／YT／脆／X／臉書，
 *  加上原有的 Discord 與 LINE）。/about 與首頁「關於我」預覽共用。 */
const OFFICIAL_LINKS: { name: string; handle: string; href: string; icon: ReactNode }[] = [
  {
    name: "Instagram",
    handle: "sgs.game",
    href: "https://www.instagram.com/sgs.game/",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.2" cy="6.8" r="0.9" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
  {
    name: "YouTube",
    handle: "@ShawnGameStudio",
    href: "https://www.youtube.com/@ShawnGameStudio",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2.5" y="5.5" width="19" height="13" rx="4" />
        <path d="M10.5 9.5v5l4.5-2.5Z" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
  {
    name: "Threads",
    handle: "sgs.game.food",
    href: "https://www.threads.com/@sgs.game.food",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="5" stroke="currentColor" strokeWidth="1.8" />
        <text x="12" y="16.5" textAnchor="middle" fontSize="11" fontWeight="800" fill="currentColor">
          @
        </text>
      </svg>
    ),
  },
  {
    name: "X",
    handle: "shawn1106x",
    href: "https://x.com/shawn1106x",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d="M4.5 4.5l15 15" />
        <path d="M19.5 4.5l-15 15" />
      </svg>
    ),
  },
  {
    name: "Facebook",
    handle: "粉絲專頁",
    href: "https://www.facebook.com/profile.php?id=61597127325812",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
        <text x="12" y="17" textAnchor="middle" fontSize="12" fontWeight="800" fill="currentColor">
          f
        </text>
      </svg>
    ),
  },
  {
    name: "LINE 官方帳號",
    handle: "@518huxix",
    href: "https://line.me/R/ti/p/@518huxix",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M5 4h14a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3h-8.5L7 19.5v-3.5H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z"
          stroke="#06C755"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <text x="12" y="12.6" textAnchor="middle" fontSize="5.2" fontWeight="800" fill="#06C755">
          LINE
        </text>
      </svg>
    ),
  },
];

/** 個人帳號（2026-12-12 shawn：舊的也留著、放下面三個，
 *  這樣別人才好聯絡他）。首頁預覽空間有限，只顯示官方那組。 */
const PERSONAL_LINKS: typeof OFFICIAL_LINKS = [
  {
    name: "Instagram（個人）",
    handle: "shawn1106_",
    href: "https://www.instagram.com/shawn1106_",
    icon: OFFICIAL_LINKS[0].icon,
  },
  {
    name: "Threads（個人）",
    handle: "shawn1106_",
    href: "https://www.threads.net/@shawn1106_",
    icon: OFFICIAL_LINKS[2].icon,
  },
  {
    name: "Discord",
    handle: "shawn1106",
    href: "https://discord.com/users/913092036079517717",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M8 17c-2.5 0-4.5-1.8-4.5-4.5v-1C3.5 8 6 5.5 9 5.5h6c3 0 5.5 2.5 5.5 5.5v1C20.5 15.2 18.5 17 16 17c-1 0-1.8-.5-2.4-1.3H10.4C9.8 16.5 9 17 8 17Z" />
        <circle cx="9" cy="11" r="0.9" fill="currentColor" stroke="none" />
        <circle cx="15" cy="11" r="0.9" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
];

function LinkList({ links }: { links: typeof OFFICIAL_LINKS }) {
  return (
    <ul className="home-about-social">
      {links.map((l) => (
        <li key={l.name}>
          <a
            href={l.href}
            target="_blank"
            rel="noopener noreferrer"
            className="home-about-social-link"
          >
            <span className="home-about-social-icon" aria-hidden="true">
              {l.icon}
            </span>
            <span className="home-about-social-text">
              <span className="home-about-social-name">{l.name}</span>
              <span className="home-about-social-handle">{l.handle}</span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export default function SocialLinks({
  showPersonal = true,
}: {
  showPersonal?: boolean;
}) {
  return (
    <>
      <LinkList links={OFFICIAL_LINKS} />
      {showPersonal && (
        <>
          <p className="social-links-group-label">個人帳號</p>
          <LinkList links={PERSONAL_LINKS} />
        </>
      )}
    </>
  );
}
