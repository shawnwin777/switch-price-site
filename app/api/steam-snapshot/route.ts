import { NextResponse } from "next/server";
import { loadSteamSnapshot } from "@/lib/steam-page-data";

// 可攜 Steam snapshot JSON（Cloudflare 備用站／黑丸虎皮查價用）：
// 一份含全部收錄品項結構化欄位＋metadata，備用站只讀這份就能搜尋篩選，
// 不依賴 Vercel unstable_cache。成人內容一律排除。
export const dynamic = "force-dynamic";

export async function GET() {
  const snapshot = await loadSteamSnapshot();
  return NextResponse.json(snapshot, {
    headers: {
      "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=21600",
    },
  });
}
