import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_STEAM_QUERY,
  genreKeysFromTagIds,
  isGoodReview,
  languageLabel,
  parseReviewTooltip,
  parseSteamQuery,
  playerModeLabel,
  playerModesFromCategories,
  querySteamItems,
  steamQueryToParams,
  wilsonLowerBound,
} from "../lib/steam-core.mjs";

const TODAY = "2026-12-12";
const item = (over) => ({
  title: "Game",
  kind: "game",
  genreKeys: ["action"],
  playerModes: { single: true, multi: false, coop: false, mmo: false },
  hasTraditionalChinese: true,
  hasSimplifiedChinese: false,
  languageKnown: true,
  discountPct: 50,
  originalPriceTwd: 1000,
  finalPriceTwd: 500,
  isLimitedFree: false,
  reviewLabel: "極度好評",
  reviewPositivePct: 90,
  reviewTotal: 1000,
  historyLowStatus: null,
  releaseDate: "2020-01-01",
  ...over,
});
const q = (over) => ({ ...DEFAULT_STEAM_QUERY, ...over });

test("genre tag mapping keeps tag order, mmo tag included", () => {
  assert.deepEqual(genreKeysFromTagIds([492, 19, 9999, 19, 128]), [
    "indie",
    "action",
    "mmo",
  ]);
});

test("player modes from categories", () => {
  assert.equal(playerModeLabel(playerModesFromCategories([2])), "單人");
  assert.equal(playerModeLabel(playerModesFromCategories([1, 9, 38])), "多人");
  assert.equal(playerModeLabel(playerModesFromCategories([2, 1, 49])), "單人／多人");
  assert.equal(playerModesFromCategories(null), null);
  assert.equal(playerModeLabel(null), null);
  const coop = playerModesFromCategories([9, 38, 39]);
  assert.equal(coop.coop, true);
  assert.equal(coop.multi, true);
  assert.equal(playerModesFromCategories([20]).mmo, true);
  // 一般多人不是 MMO
  assert.equal(playerModesFromCategories([1, 9]).mmo, false);
});

test("language label trad first, then simp, else hidden", () => {
  assert.equal(
    languageLabel({ hasTraditionalChinese: true, hasSimplifiedChinese: true }),
    "繁體中文"
  );
  assert.equal(
    languageLabel({ hasTraditionalChinese: false, hasSimplifiedChinese: true }),
    "簡體中文"
  );
  assert.equal(languageLabel({}), null);
});

test("wilson ranking: many reviews beat tiny 100%", () => {
  assert.ok(wilsonLowerBound(92, 10000) > wilsonLowerBound(100, 5));
  assert.equal(wilsonLowerBound(null, 100), -1);
});

test("good review needs pct and total", () => {
  assert.equal(isGoodReview({ reviewPositivePct: 85, reviewTotal: 50 }), true);
  assert.equal(isGoodReview({ reviewPositivePct: 100, reviewTotal: 10 }), false);
  assert.equal(isGoodReview({ reviewPositivePct: 84, reviewTotal: 5000 }), false);
});

test("review tooltip zh and en", () => {
  assert.deepEqual(
    parseReviewTooltip("極度好評&lt;br&gt;989 篇使用者評論中有 92% 給予此遊戲好評。"),
    { label: "極度好評", percentPositive: 92, total: 989 }
  );
  assert.deepEqual(
    parseReviewTooltip("Very Positive<br>94% of the 427,532 user reviews for this game are positive."),
    { label: "Very Positive", percentPositive: 94, total: 427532 }
  );
  assert.equal(parseReviewTooltip(""), null);
});

test("query parse and round-trip", () => {
  const parsed = parseSteamQuery(
    new URLSearchParams("q=elden&genre=rpg&player=coop&lang=trad&price=free&good=1&page=3&sort=rating")
  );
  assert.equal(parsed.q, "elden");
  assert.equal(parsed.genre, "rpg");
  assert.equal(parsed.player, "coop");
  assert.equal(parsed.language, "trad");
  assert.equal(parsed.price, "free");
  assert.equal(parsed.good, true);
  assert.equal(parsed.page, 3);
  const again = parseSteamQuery(steamQueryToParams(parsed));
  assert.deepEqual(again, parsed);
  assert.equal(parseSteamQuery(new URLSearchParams("genre=bogus")).genre, "all");
});

test("default list excludes limited free; free filter and search include it", () => {
  const items = [
    item({ title: "Sale Game" }),
    item({
      title: "Free Game",
      discountPct: 100,
      finalPriceTwd: 0,
      isLimitedFree: true,
    }),
  ];
  assert.equal(querySteamItems(items, q({}), { todayIso: TODAY }).total, 1);
  const free = querySteamItems(items, q({ price: "free" }), { todayIso: TODAY });
  assert.equal(free.total, 1);
  assert.equal(free.items[0].title, "Free Game");
  assert.equal(free.counts.price.free, 1);
  assert.equal(free.counts.price.all, 1);
  const search = querySteamItems(items, q({ q: "free game" }), { todayIso: TODAY });
  assert.equal(search.total, 1);
  // -90% 以上包含限時免費
  assert.equal(
    querySteamItems(items, q({ discount: "90" }), { todayIso: TODAY }).total,
    1
  );
});

test("language none only counts known metadata", () => {
  const items = [
    item({ title: "Trad" }),
    item({
      title: "NoChinese",
      hasTraditionalChinese: false,
      hasSimplifiedChinese: false,
      languageKnown: true,
    }),
    item({
      title: "Unknown",
      hasTraditionalChinese: false,
      hasSimplifiedChinese: false,
      languageKnown: false,
    }),
  ];
  const none = querySteamItems(items, q({ language: "none" }), { todayIso: TODAY });
  assert.equal(none.total, 1);
  assert.equal(none.items[0].title, "NoChinese");
  assert.equal(none.counts.language.none, 1);
  assert.equal(none.counts.language.chinese, 1);
});

test("faceted counts exclude own dimension, stacking works", () => {
  const items = [
    item({ title: "A", genreKeys: ["action"], finalPriceTwd: 90 }),
    item({ title: "B", genreKeys: ["rpg"], finalPriceTwd: 90 }),
    item({ title: "C", genreKeys: ["action"], finalPriceTwd: 900 }),
  ];
  const res = querySteamItems(items, q({ genre: "action", price: "100" }), {
    todayIso: TODAY,
  });
  assert.equal(res.total, 1);
  // genre facet 在 price<=100 條件下算：action 1、rpg 1
  assert.equal(res.counts.genre.action, 1);
  assert.equal(res.counts.genre.rpg, 1);
  // price facet 在 genre=action 條件下算：<=100 有 1、all 有 2
  assert.equal(res.counts.price["100"], 1);
  assert.equal(res.counts.price.all, 2);
});

test("sorts: rating weighted, price, savings, popular, release unknown last", () => {
  const items = [
    item({ title: "TinyPerfect", reviewPositivePct: 100, reviewTotal: 5, finalPriceTwd: 100, originalPriceTwd: 200, releaseDate: undefined }),
    item({ title: "BigGreat", reviewPositivePct: 92, reviewTotal: 10000, finalPriceTwd: 300, originalPriceTwd: 2000, releaseDate: "2026-12-01" }),
    item({ title: "Cheap", reviewPositivePct: 70, reviewTotal: 500, finalPriceTwd: 50, originalPriceTwd: 100, releaseDate: "2024-01-01" }),
  ];
  const titles = (sort) =>
    querySteamItems(items, q({ sort }), { todayIso: TODAY }).items.map((i) => i.title);
  assert.equal(titles("rating")[0], "BigGreat");
  assert.equal(titles("price-asc")[0], "Cheap");
  assert.equal(titles("savings")[0], "BigGreat");
  assert.equal(titles("popular")[0], "BigGreat");
  assert.deepEqual(titles("release-desc"), ["BigGreat", "Cheap", "TinyPerfect"]);
});

test("discount and price boundaries inclusive", () => {
  const items = [
    item({ title: "Edge", discountPct: 90, finalPriceTwd: 100 }),
    item({ title: "Under", discountPct: 89, finalPriceTwd: 101 }),
  ];
  assert.equal(querySteamItems(items, q({ discount: "90" }), { todayIso: TODAY }).total, 1);
  assert.equal(querySteamItems(items, q({ price: "100" }), { todayIso: TODAY }).total, 1);
});

test("history low and new filters", () => {
  const items = [
    item({ title: "Low", historyLowStatus: "tie-low", releaseDate: "2026-12-10" }),
    item({ title: "Old", historyLowStatus: null, releaseDate: "2020-01-01" }),
  ];
  assert.equal(querySteamItems(items, q({ history: "low" }), { todayIso: TODAY }).total, 1);
  const fresh = querySteamItems(items, q({ newOnly: true }), { todayIso: TODAY });
  assert.equal(fresh.total, 1);
  assert.equal(fresh.counts.new, 1);
});

test("pagination clamps page", () => {
  const items = Array.from({ length: 65 }, (_, i) => item({ title: `G${i}` }));
  const res = querySteamItems(items, q({ page: 99 }), { todayIso: TODAY });
  assert.equal(res.page, 3);
  assert.equal(res.items.length, 5);
  assert.equal(res.total, 65);
});
