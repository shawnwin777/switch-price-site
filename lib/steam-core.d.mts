export interface SteamGenreDef {
  key: string;
  label: string;
  tagId: number;
}
export const STEAM_GENRES: SteamGenreDef[];
export const GENRE_LABEL: Record<string, string>;
export function genreKeysFromTagIds(tagIds: number[] | null | undefined): string[];

export interface PlayerModes {
  single: boolean;
  multi: boolean;
  coop: boolean;
  mmo: boolean;
}
export const SINGLE_CATEGORY: number;
export const MULTI_CATEGORIES: number[];
export const COOP_CATEGORIES: number[];
export const MMO_CATEGORY: number;
export function playerModesFromCategories(
  categoryIds: number[] | null | undefined
): PlayerModes | null;
export function playerModeLabel(modes: PlayerModes | null | undefined): string | null;
export function languageLabel(item: {
  hasTraditionalChinese?: boolean;
  hasSimplifiedChinese?: boolean;
} | null | undefined): string | null;

export function wilsonLowerBound(
  percentPositive: number | null | undefined,
  total: number | null | undefined
): number;
export const GOOD_REVIEW_MIN_PCT: number;
export const GOOD_REVIEW_MIN_TOTAL: number;
export function isGoodReview(item: {
  reviewPositivePct?: number | null;
  reviewTotal?: number | null;
}): boolean;

export type SteamSort =
  | "discount"
  | "rating"
  | "price-asc"
  | "savings"
  | "popular"
  | "release-desc";
export const STEAM_SORTS: SteamSort[];

export interface SteamQuery {
  q: string;
  sort: SteamSort;
  kind: "all" | "game" | "dlc";
  genre: string;
  player: "all" | "single" | "multi" | "coop";
  language: "all" | "chinese" | "trad" | "none";
  discount: "all" | "50" | "75" | "90";
  price: "all" | "free" | "100" | "300" | "600";
  good: boolean;
  history: "all" | "low";
  newOnly: boolean;
  page: number;
}
export const DEFAULT_STEAM_QUERY: SteamQuery;
export function parseSteamQuery(
  params: URLSearchParams | Record<string, string | boolean | undefined>
): SteamQuery;
export function steamQueryToParams(query: SteamQuery): URLSearchParams;

export interface SteamFilterableItem {
  title: string;
  kind?: "game" | "dlc";
  genreKeys?: string[];
  playerModes?: PlayerModes | null;
  hasTraditionalChinese?: boolean;
  hasSimplifiedChinese?: boolean;
  languageKnown?: boolean;
  discountPct?: number | null;
  originalPriceTwd?: number | null;
  finalPriceTwd?: number | null;
  isLimitedFree?: boolean;
  reviewPositivePct?: number | null;
  reviewTotal?: number | null;
  historyLowStatus?: "new-low" | "tie-low" | null;
  releaseDate?: string;
}

export interface SteamCounts {
  kind: Record<"all" | "game" | "dlc", number>;
  genre: Record<string, number>;
  player: Record<"all" | "single" | "multi" | "coop", number>;
  language: Record<"all" | "chinese" | "trad" | "none", number>;
  discount: Record<"all" | "50" | "75" | "90", number>;
  price: Record<"all" | "free" | "100" | "300" | "600", number>;
  good: number;
  historyLow: number;
  new: number;
}

export function sortSteamItems<T extends SteamFilterableItem>(
  items: T[],
  sort: SteamSort
): T[];
export function querySteamItems<T extends SteamFilterableItem>(
  items: T[],
  query: SteamQuery,
  opts?: { pageSize?: number; todayIso?: string | null }
): {
  items: T[];
  total: number;
  page: number;
  totalPages: number;
  pageSize: number;
  counts: SteamCounts;
};
export function parseReviewTooltip(text: string | null | undefined): {
  label: string;
  percentPositive: number;
  total: number;
} | null;
