import { unstable_cache } from "next/cache";
import {
  fetchSteamSnapshotRaw,
  type DealsCarouselItem,
} from "./deals-carousel";
import { createPublicClient } from "./supabase-public";
import { taipeiSixHourWindow } from "./snapshot-window";

export { taipeiSixHourWindow };

// Steam snapshot 6 小時窗（2026-12-12 shawn 定，取代 1 小時／限免 20 分鐘）：
// 台北時間 00:00、06:00、12:00、18:00 重置／刷新；窗內搜尋、篩選、排序、
// 翻頁都讀同一份 snapshot，不重打 Steam。只針對 /steam 資料層，
// 全站其他 deals 快取維持原樣（1 小時），不無差別改。
// 更新失敗保留上一窗 stale 資料並標示更新時間，不要空頁：
//  1) Next Data Cache 以窗為 key、revalidate 6 小時；
//  2) Supabase steam_snapshot 表（migration 20261212_steam_snapshot.sql）
//     write-through 持久化，Cloudflare 備用站可直接讀同一份；
//  3) 程序內 last-good 記憶體 fallback。
// 既有 Steam 限免急件檢查排程是通知用途，跟網站 snapshot 6 小時是兩件事，不取消。

export interface SteamSnapshot {
  steam: DealsCarouselItem[];
  steamFree: DealsCarouselItem[];
  steamTotalCount: number;
  steamFromFallback: boolean;
  fetchedAt: string;
  /** 台北時間窗起點 ISO（00/06/12/18）。 */
  windowStart: string;
  /** true＝本窗更新失敗、目前顯示上一窗 stale 資料。 */
  stale: boolean;
}

let lastGood: SteamSnapshot | null = null;

async function readPersistedSnapshot(): Promise<SteamSnapshot | null> {
  try {
    const db = createPublicClient();
    const { data, error } = await db
      .from("steam_snapshot")
      .select("payload,window_start,fetched_at")
      .eq("id", 1)
      .maybeSingle();
    if (error || !data?.payload) return null;
    const payload = data.payload as Omit<SteamSnapshot, "stale">;
    return { ...payload, stale: true };
  } catch {
    return null;
  }
}

async function persistSnapshot(snapshot: SteamSnapshot): Promise<void> {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  try {
    const { createSupabaseAdminClient } = await import("./supabase-admin");
    const db = createSupabaseAdminClient();
    await db.from("steam_snapshot").upsert(
      {
        id: 1,
        payload: { ...snapshot, stale: false },
        window_start: snapshot.windowStart,
        fetched_at: snapshot.fetchedAt,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" }
    );
  } catch (e) {
    console.warn("[steam-snapshot] 持久化失敗（不影響頁面）：", e);
  }
}

export async function getSteamSnapshot(): Promise<SteamSnapshot> {
  const { windowStartIso, windowKey } = taipeiSixHourWindow();
  const cached = unstable_cache(
    async (): Promise<SteamSnapshot> => {
      const raw = await fetchSteamSnapshotRaw();
      const snapshot: SteamSnapshot = {
        ...raw,
        windowStart: windowStartIso,
        stale: false,
      };
      await persistSnapshot(snapshot);
      return snapshot;
    },
    ["steam-snapshot-v1", windowKey],
    { revalidate: 6 * 3600, tags: ["steam-snapshot"] }
  );
  try {
    const snapshot = await cached();
    lastGood = snapshot;
    return snapshot;
  } catch (e) {
    console.warn("[steam-snapshot] 本窗更新失敗，退回 stale 資料：", e);
    if (lastGood) return { ...lastGood, stale: true };
    const persisted = await readPersistedSnapshot();
    if (persisted) {
      lastGood = persisted;
      return persisted;
    }
    return {
      steam: [],
      steamFree: [],
      steamTotalCount: 0,
      steamFromFallback: false,
      fetchedAt: "",
      windowStart: windowStartIso,
      stale: true,
    };
  }
}
