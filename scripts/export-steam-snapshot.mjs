#!/usr/bin/env node
// 匯出可攜 Steam snapshot JSON（Cloudflare 備用站用）：
// 從正式站 /api/steam-snapshot 拉一份結構化 snapshot 存成檔案，
// 備用站只讀這份就能搜尋篩選，不依賴 Vercel unstable_cache。
// 用法：node scripts/export-steam-snapshot.mjs [輸出路徑] [來源URL]
import { writeFile } from "node:fs/promises";

const out = process.argv[2] ?? "steam-snapshot.json";
const url =
  process.argv[3] ??
  "https://shawn-game-studio.vercel.app/api/steam-snapshot";

const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
if (!res.ok) throw new Error(`snapshot HTTP ${res.status}`);
const snapshot = await res.json();
await writeFile(out, JSON.stringify(snapshot));
console.log(
  `已寫入 ${out}：${snapshot.items?.length ?? 0} 款，generatedAt=${snapshot.generatedAt}`
);
