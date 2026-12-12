import Link from "next/link";
import { SITE_UPDATES } from "@/lib/site-updates";

/** 更新資訊列表：日期＋大項（2026-12-12 shawn 指定）。
 *  /about 顯示全部，首頁選單 hover 預覽顯示最新幾筆。 */
export default function SiteUpdates({ limit }: { limit?: number }) {
  const items = limit ? SITE_UPDATES.slice(0, limit) : SITE_UPDATES;
  return (
    <ul className="site-updates">
      {items.map((u) => {
        const inner = (
          <>
            <time className="site-update-date" dateTime={u.date}>
              {u.date.replaceAll("-", "/")}
            </time>
            <span className="site-update-title">{u.title}</span>
          </>
        );
        return (
          <li key={`${u.date}-${u.title}`}>
            {u.href ? (
              <Link href={u.href} className="site-update-row site-update-link">
                {inner}
              </Link>
            ) : (
              <span className="site-update-row">{inner}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
