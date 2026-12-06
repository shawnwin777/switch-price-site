// 顯示用格式化工具（皆以台北時間呈現）。

export function formatTwd(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return "—";
  return `NT$ ${Math.round(n).toLocaleString("zh-Hant-TW")}`;
}

export function formatRaw(
  raw: number | null | undefined,
  currency: string | null | undefined
): string {
  if (raw == null || Number.isNaN(raw)) return "—";
  const cur = currency ?? "";
  // 日圓、韓元等無小數貨幣直接顯示整數；其餘保留兩位小數。
  const noDecimal = ["JPY", "KRW", "TWD", "CLP", "COP", "ARS", "IDR", "VND"];
  const text = noDecimal.includes(cur)
    ? Math.round(raw).toLocaleString("zh-Hant-TW")
    : raw.toLocaleString("zh-Hant-TW", {
        maximumFractionDigits: 2,
        minimumFractionDigits: 2,
      });
  return cur ? `${cur} ${text}` : text;
}

/** ISO 時間 → 台北時間「2026/11/15 18:30」；無效回 "—"。 */
export function formatTaipei(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-Hant-TW", {
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
    minute: "2-digit",
    month: "2-digit",
    timeZone: "Asia/Taipei",
    year: "numeric",
  }).format(d);
}

/** ISO 日期 → 台北時間「2026/11/15」；無效回 "—"。 */
export function formatTaipeiDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-Hant-TW", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "Asia/Taipei",
    year: "numeric",
  }).format(d);
}

/** 特價結束時間 → 剩餘天數（無條件進位；已結束回 0；無結束時間回 null）。 */
export function daysLeft(saleEnd: string | null | undefined): number | null {
  if (!saleEnd) return null;
  const end = new Date(saleEnd).getTime();
  if (Number.isNaN(end)) return null;
  const diff = end - Date.now();
  if (diff <= 0) return 0;
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

export function saleEndLabel(saleEnd: string | null | undefined): string {
  if (!saleEnd) return "長期特價";
  const end = new Date(saleEnd).getTime();
  if (Number.isNaN(end)) return "—";
  const diff = end - Date.now();
  if (diff <= 0) return "已結束";
  // 不到一天：顯示小時（不到一小時顯示分鐘），讓快結束的特價一眼看得出。
  if (diff < 1000 * 60 * 60) {
    return `${formatTaipei(saleEnd)}（剩 ${Math.ceil(diff / (1000 * 60))} 分鐘）`;
  }
  if (diff < 1000 * 60 * 60 * 24) {
    return `${formatTaipei(saleEnd)}（剩 ${Math.ceil(diff / (1000 * 60 * 60))} 小時）`;
  }
  const left = daysLeft(saleEnd);
  if (left === null) return "—";
  return `${formatTaipei(saleEnd)}（剩 ${left} 天）`;
}

/** 特價是否在 24 小時內結束（已結束、長期特價或無效時間回 false）。 */
export function isSaleEndingSoon(saleEnd: string | null | undefined): boolean {
  if (!saleEnd) return false;
  const end = new Date(saleEnd).getTime();
  if (Number.isNaN(end)) return false;
  const diff = end - Date.now();
  return diff > 0 && diff < 1000 * 60 * 60 * 24;
}

/** 今天的台北日期 YYYY-MM-DD（給 fx_rates.date_key 用）。 */
export function taipeiDateKey(d = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "Asia/Taipei",
    year: "numeric",
  }).format(d);
  return parts; // en-CA 輸出 YYYY-MM-DD
}

/** 支援語言代碼 → 中文顯示名（2026-12-06，詳情頁「支援語言」行用）。
 *  資料來源 games.languages：JP 來源是 lang 代碼（ja／en／zh_TW／zh_CN／
 *  en_US…），EU 來源是英文全名（japanese／english／chinese…）；不認得
 *  的代碼原樣顯示、不猜。EU 的 "chinese" 分不開簡／繁，只能顯示「中文」。
 *  zh_TW／zh_CN 必須完整比對（不能先去 _XX 後綴，否則繁簡會混在一起）。 */
const LANGUAGE_LABELS: Record<string, string> = {
  ja: "日文",
  japanese: "日文",
  en: "英文",
  english: "英文",
  fr: "法文",
  french: "法文",
  de: "德文",
  german: "德文",
  it: "義大利文",
  italian: "義大利文",
  es: "西班牙文",
  spanish: "西班牙文",
  ko: "韓文",
  korean: "韓文",
  zh_tw: "繁體中文",
  zh_cn: "簡體中文",
  zh: "中文",
  chinese: "中文",
  nl: "荷蘭文",
  dutch: "荷蘭文",
  pt: "葡萄牙文",
  portuguese: "葡萄牙文",
  ru: "俄文",
  russian: "俄文",
  pl: "波蘭文",
  polish: "波蘭文",
  th: "泰文",
  thai: "泰文",
  uk: "烏克蘭文",
  ukrainian: "烏克蘭文",
  ar: "阿拉伯文",
  arabic: "阿拉伯文",
  tr: "土耳其文",
  turkish: "土耳其文",
  sv: "瑞典文",
  swedish: "瑞典文",
  da: "丹麥文",
  danish: "丹麥文",
  fi: "芬蘭文",
  finnish: "芬蘭文",
  no: "挪威文",
  norwegian: "挪威文",
  cs: "捷克文",
  czech: "捷克文",
  hu: "匈牙利文",
  hungarian: "匈牙利文",
  ro: "羅馬尼亞文",
  romanian: "羅馬尼亞文",
  id: "印尼文",
  indonesian: "印尼文",
  vi: "越南文",
  vietnamese: "越南文",
  ms: "馬來文",
  malay: "馬來文",
  hi: "印地文",
  hindi: "印地文",
};

export function languageLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  const raw = String(code).trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  // 繁／簡先完整比對（zh_TW／zh_CN），再去地區後綴（en_US→en）。
  if (lower === "zh_tw") return "繁體中文";
  if (lower === "zh_cn") return "簡體中文";
  if (LANGUAGE_LABELS[lower]) return LANGUAGE_LABELS[lower];
  const base = lower.split(/[_-]/)[0] ?? "";
  if (base && LANGUAGE_LABELS[base]) return LANGUAGE_LABELS[base];
  return raw;
}

export interface SupportedLanguage {
  label: string;
  /** 繁體中文／簡體中文：呼叫端特別標記（加粗／上色）。 */
  isChinese: boolean;
}

/** 支援語言顯示清單（2026-12-06）：繁／簡放最前面（台灣玩家最在意），
 *  其餘照原始順序、去重；languages 為空時用 has_chinese_* 旗標補繁／簡；
 *  全部沒有回 []（呼叫端整行不顯示）。 */
export function supportedLanguageLabels(
  languages: string[] | null | undefined,
  hasChineseTrad?: boolean | null,
  hasChineseSimp?: boolean | null
): SupportedLanguage[] {
  const out: SupportedLanguage[] = [];
  const seen = new Set<string>();
  const push = (label: string | null) => {
    if (!label || seen.has(label)) return;
    seen.add(label);
    out.push({
      label,
      isChinese: label === "繁體中文" || label === "簡體中文",
    });
  };
  if (hasChineseTrad) push("繁體中文");
  if (hasChineseSimp) push("簡體中文");
  for (const raw of languages ?? []) push(languageLabel(raw));
  return out;
}

/** 卡片用人數小標籤（2026-12-06）：一顆就好，優先單機、其次鄰近主機、
 *  最後線上（非單機的加前綴說明）。沒資料回 null、不顯示。 */
export function cardPlayersLabel(g: {
  players_local_min?: number | null;
  players_local_max?: number | null;
  players_system_min?: number | null;
  players_system_max?: number | null;
  players_online_min?: number | null;
  players_online_max?: number | null;
}): string | null {
  const range = (
    min: number | null | undefined,
    max: number | null | undefined
  ): string | null => {
    if (min == null || max == null) return null;
    return min === max ? `${min}人` : `${min}–${max}人`;
  };
  const local = range(g.players_local_min, g.players_local_max);
  if (local) return local;
  const system = range(g.players_system_min, g.players_system_max);
  if (system) return `鄰近 ${system}`;
  const online = range(g.players_online_min, g.players_online_max);
  if (online) return `線上 ${online}`;
  return null;
}

/** 類型小標籤顯示（2026-12-06）：DB 的 genre 是歸一化後的繁中逗號串
 *  （見 lib/genre.ts，照 GENRE_ORDER 排序、例："動作,冒險"），卡片／
 *  詳情頁只顯示第一個（主要類型）、太長截斷加 …。回填前殘留的舊原始值
 *  （英文大小寫不一、如 ACTION,ADVENTURE）也一樣只取第一段顯示。 */
export function genreLabel(genre: string | null | undefined): string | null {
  if (!genre) return null;
  const first = genre.split(",")[0]?.trim() ?? "";
  if (!first) return null;
  return first.length > 12 ? `${first.slice(0, 12)}…` : first;
}
