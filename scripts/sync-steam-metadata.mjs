#!/usr/bin/env node
// Steam metadata 同步腳本（可重跑）：抓目前 Steam 特價清單 appid
// （本體＋DLC 各 25 頁搜尋列）→ IStoreBrowseService/GetItems 批次補
// 類型／玩家模式／語言／評論 → upsert 到 Supabase steam_app_metadata。
// 用法：NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
//       node scripts/sync-steam-metadata.mjs
// 沒給 Supabase env 時只印 coverage 統計（dry run），不寫入。
// 自動更新路徑：.github/workflows/steam-metadata-sync.yml 每日跑一次；
// 網站本身也會在 /steam 載入時 write-through（lib/steam-metadata.ts），
// 兩邊寫同一張表、同一套欄位，不會漂移。

const GENRE_TAGS = new Map([
  [19, "action"],
  [21, "adventure"],
  [122, "rpg"],
  [599, "simulation"],
  [9, "strategy"],
  [597, "casual"],
  [492, "indie"],
  [699, "racing"],
  [701, "sports"],
  [128, "mmo"],
]);
const MULTI = [1, 9, 20, 24, 27, 36, 37, 38, 39, 49];
const COOP = [9, 38, 39];
const UA = "shawn-game-studio-steam-metadata-sync/1.0";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchWithRetry(url, label) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": UA },
      signal: AbortSignal.timeout(20000),
    });
    if (res.ok) return res;
    if (res.status !== 429 && res.status < 500) {
      throw new Error(`${label} HTTP ${res.status}`);
    }
    const wait = 5000 * 2 ** attempt;
    console.log(`${label} HTTP ${res.status}，${wait / 1000}s 後重試（${attempt + 1}/5）…`);
    await sleep(wait);
  }
  throw new Error(`${label} 重試 5 次仍失敗`);
}

async function fetchSearchAppIds(category1) {
  const ids = new Set();
  for (let start = 0; start < 2500; start += 100) {
    const url =
      "https://store.steampowered.com/search/results/?query&dynamic_data=" +
      `&infinite=1&cc=TW&l=tchinese&specials=1&sort_by=_ASC&start=${start}&count=100&category1=${category1}`;
    const res = await fetchWithRetry(url, "Steam search");
    const data = await res.json();
    for (const m of (data.results_html ?? "").matchAll(
      /data-ds-appid="(\d+)"/g
    )) {
      ids.add(Number(m[1]));
    }
    await sleep(1500);
  }
  return ids;
}

async function fetchMetadataBatch(appids) {
  const payload = {
    ids: appids.map((appid) => ({ appid })),
    context: { language: "tchinese", country_code: "TW" },
    data_request: {
      include_tag_count: 20,
      include_reviews: true,
      include_supported_languages: true,
    },
  };
  const url =
    "https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=" +
    encodeURIComponent(JSON.stringify(payload));
  const res = await fetchWithRetry(url, "GetItems");
  const data = await res.json();
  const now = new Date().toISOString();
  return (data.response?.store_items ?? [])
    .filter((it) => typeof it.appid === "number")
    .map((it) => {
      const categoryIds = it.categories?.supported_player_categoryids ?? [];
      const set = new Set(categoryIds);
      const modes = it.categories
        ? {
            single: set.has(2),
            multi: MULTI.some((id) => set.has(id)),
            coop: COOP.some((id) => set.has(id)),
            mmo: set.has(20),
          }
        : null;
      const genreKeys = [];
      for (const tag of it.tagids ?? []) {
        const key = GENRE_TAGS.get(tag);
        if (key && !genreKeys.includes(key)) genreKeys.push(key);
      }
      if (modes?.mmo && !genreKeys.includes("mmo")) genreKeys.push("mmo");
      const langs = Array.isArray(it.supported_languages)
        ? it.supported_languages
        : null;
      const hasLang = (code) =>
        langs?.some((l) => l.elanguage === code && l.supported !== false) ??
        false;
      const summary =
        it.reviews?.summary_filtered ?? it.reviews?.summary_unfiltered;
      const endDate =
        it.best_purchase_option?.active_discounts?.[0]?.discount_end_date;
      return {
        appid: it.appid,
        genre_keys: genreKeys,
        category_ids: categoryIds,
        player_modes: modes,
        has_traditional_chinese: hasLang(7),
        has_simplified_chinese: hasLang(6),
        language_known: langs !== null,
        review_label: summary?.review_score_label ?? null,
        review_positive_pct: summary?.percent_positive ?? null,
        review_total: summary?.review_count || null,
        sale_ends_at:
          typeof endDate === "number" && endDate > 0
            ? new Date(endDate * 1000).toISOString()
            : null,
        status: it.success === 1 ? "ok" : "missing",
        failure_count: it.success === 1 ? 0 : 1,
        fetched_at: now,
        updated_at: now,
      };
    });
}

async function main() {
  const gameIds = await fetchSearchAppIds(998);
  const dlcIds = await fetchSearchAppIds(21);
  const appids = [...new Set([...gameIds, ...dlcIds])];
  console.log(`Steam 特價 appid 共 ${appids.length} 款，開始批次補 metadata…`);
  const rows = [];
  for (let i = 0; i < appids.length; i += 100) {
    rows.push(...(await fetchMetadataBatch(appids.slice(i, i + 100))));
    if (i % 1000 === 0) console.log(`  ${Math.min(i + 100, appids.length)}/${appids.length}`);
    await sleep(1000);
  }
  const cov = {
    total: rows.length,
    genre: rows.filter((r) => r.genre_keys.length > 0).length,
    player: rows.filter((r) => r.player_modes).length,
    language: rows.filter((r) => r.language_known).length,
    trad: rows.filter((r) => r.has_traditional_chinese).length,
    review: rows.filter((r) => r.review_total > 0).length,
  };
  console.log("coverage:", cov);

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    console.log("未設定 Supabase env，dry run 結束（不寫入）。");
    return;
  }
  for (let i = 0; i < rows.length; i += 500) {
    const res = await fetch(`${supabaseUrl}/rest/v1/steam_app_metadata`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates",
      },
      body: JSON.stringify(rows.slice(i, i + 500)),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) {
      throw new Error(`Supabase upsert HTTP ${res.status}: ${await res.text()}`);
    }
  }
  console.log(`已 upsert ${rows.length} 列到 steam_app_metadata。`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
