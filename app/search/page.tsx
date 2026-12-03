import { redirect } from "next/navigation";

/** /search 已併進 /gacha（2026-12-04 shawn 決定：查價跟今天玩什麼？其實是
 *  差不多的東西，只留一個入口）。舊連結不斷：/search?q=xxx → 查價分頁
 *  並把 q 帶過去；沒 q 就直接開查價分頁。 */
export default function SearchRedirect({
  searchParams,
}: {
  searchParams: { q?: string };
}) {
  const q = (searchParams.q ?? "").trim();
  redirect(
    q ? `/gacha?tab=search&q=${encodeURIComponent(q)}` : "/gacha?tab=search"
  );
}
