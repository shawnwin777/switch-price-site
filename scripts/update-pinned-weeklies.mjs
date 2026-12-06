// 週報釘選維護（2026-12-06）：每天由排程跑一次。
// 頻道 RSS 只回最新 15 支，週報 3 天後就不在 RSS 裡，光靠 RSS 釘不住
// 6–7 天，所以釘選另外記在 data/pinned-weeklies.json（最新兩支）。
// 這支腳本只做一件事：抓 RSS，看到比檔案新的週報就寫進檔案；
// RSS 裡沒看到週報時什麼都不做（舊片繼續釘著、不會消失）。
// 有異動才寫檔、回傳 "updated"；沒異動回傳 "no-change"；
// RSS 抓失敗回傳非 0（排程看到失敗就報錯，不寫檔）。
// 用法：node scripts/update-pinned-weeklies.mjs（在 repo 根目錄跑）

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CHANNEL_RSS =
  "https://www.youtube.com/feeds/videos.xml?channel_id=UCs1-tBVIScJhNKa8lXmrtog";
const DATA_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "data",
  "pinned-weeklies.json"
);

function decodeXmlEntities(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)));
}

function cleanTitle(raw) {
  return decodeXmlEntities(raw).replace(/\s+#Shorts\s*$/i, "").trim();
}

const res = await fetch(CHANNEL_RSS, {
  headers: { "User-Agent": "shawn-game-studio-site/1.0" },
  signal: AbortSignal.timeout(10_000),
});
if (!res.ok) {
  console.error(`RSS fetch failed: HTTP ${res.status}`);
  process.exit(1);
}
const xml = await res.text();
const fromRss = [];
for (const entry of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
  const body = entry[1];
  const id = /<yt:videoId>([^<]+)<\/yt:videoId>/.exec(body)?.[1]?.trim();
  const titleRaw = /<title>([\s\S]*?)<\/title>/.exec(body)?.[1]?.trim();
  const published = /<published>([^<]+)<\/published>/.exec(body)?.[1]?.trim();
  if (!id || !titleRaw || !published) continue;
  const title = cleanTitle(titleRaw);
  if (title.includes("每週特價")) fromRss.push({ id, title, published });
}

let pinned = [];
try {
  const data = JSON.parse(readFileSync(DATA_PATH, "utf8"));
  if (Array.isArray(data.weeklies)) pinned = data.weeklies;
} catch {
  pinned = [];
}

const byId = new Map();
for (const w of [...fromRss, ...pinned]) {
  if (typeof w.id === "string" && typeof w.title === "string") {
    if (!byId.has(w.id)) byId.set(w.id, w);
  }
}
const merged = [...byId.values()]
  .filter((w) => typeof w.published === "string" && !Number.isNaN(Date.parse(w.published)))
  .sort((a, b) => Date.parse(b.published) - Date.parse(a.published))
  .slice(0, 2)
  .map((w) => ({ id: w.id, title: w.title, published: w.published }));

const before = JSON.stringify(pinned);
const after = JSON.stringify(merged);
if (before === after) {
  console.log(`no-change: pinned still ${merged.map((w) => w.id).join(", ") || "(empty)"}`);
} else {
  writeFileSync(DATA_PATH, JSON.stringify({ weeklies: merged }) + "\n", "utf8");
  console.log(`updated: ${merged.map((w) => w.id).join(", ")}`);
}
