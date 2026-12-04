"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { formatTwd, saleEndLabel } from "@/lib/format";
import { PLACEHOLDER_COVER } from "@/lib/data";
import { ADULT_COOKIE_NAME, ADULT_TOGGLE_LABEL } from "@/lib/adult-filter";
import type { GachaGame } from "@/app/api/gacha/route";

type PlatformValue = "all" | "switch" | "switch2" | "steam" | "ps" | "xbox" | "free";

const PLATFORM_CHIPS: { value: PlatformValue; label: string }[] = [
  { value: "all", label: "不限平台" },
  { value: "switch", label: "Switch" },
  { value: "switch2", label: "Switch 2" },
  { value: "steam", label: "Steam" },
  { value: "ps", label: "PS" },
  { value: "xbox", label: "Xbox" },
  { value: "free", label: "免費遊戲" },
];

/** 平台獨有色（跟遊戲影片介紹同一套，2026-12-04 shawn 定）：
 *  不限 SGS 青、Switch／Switch 2 任天堂紅、Steam 電腦白、PS 藍、
 *  Xbox 綠、免費黃。 */
const PLATFORM_COLORS: Record<PlatformValue, string> = {
  all: "#00f0ff",
  switch: "#E60012",
  switch2: "#E60012",
  steam: "#FFFFFF",
  ps: "#0070D1",
  xbox: "#52B043",
  free: "#FFD800",
};

function hexToRgba(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** 平台色寫進 CSS 變數（--pc／--pc-soft／--pc-glow），給
 *  .gacha-chip 的選中狀態用（見 app/globals.css）。 */
function platformStyle(color: string): React.CSSProperties {
  return {
    "--pc": color,
    "--pc-soft": hexToRgba(color, 0.16),
    "--pc-glow": hexToRgba(color, 0.45),
  } as React.CSSProperties;
}

/** 抽出結果的平台色（結果的 platform 是顯示字串，如 "Switch 2"、
 *  "XBOX雙平台"、"Epic 免費"）：免費先認，避免 "Steam 免費" 誤判成 Steam 白。 */
function resultPlatformColor(platform: string): string {
  const p = platform.toLowerCase();
  if (p.includes("免費")) return "#FFD800";
  if (p.includes("switch")) return "#E60012";
  if (p.includes("steam")) return "#FFFFFF";
  if (p.includes("ps")) return "#0070D1";
  if (p.includes("xbox")) return "#52B043";
  if (p.includes("epic") || p.includes("gog") || p.includes("itch"))
    return "#FFD800";
  return "#00f0ff";
}

const SEEN_KEY = "sgs_gacha_seen_v1";
const SEEN_MAX = 150;

function readSeen(): string[] {
  try {
    const raw = window.localStorage.getItem(SEEN_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function writeSeen(ids: string[]) {
  try {
    window.localStorage.setItem(
      SEEN_KEY,
      JSON.stringify(ids.slice(-SEEN_MAX))
    );
  } catch {
    // localStorage 不可用時（例如隱私模式）忽略，扭蛋仍可正常運作。
  }
}

function platformBadgeClass(platform: string): string {
  const p = platform.toLowerCase();
  if (p.includes("switch")) return "badge-platform";
  return "badge-platform";
}

export default function GachaClient({
  showAdult,
  isLoggedIn,
}: {
  showAdult: boolean;
  isLoggedIn: boolean;
}) {
  const [platform, setPlatform] = useState<PlatformValue>("all");
  const [count, setCount] = useState<1 | 3>(1);
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const [disc, setDisc] = useState("");
  // 成人 opt-in（2026-12-04，登入才能看）：必須同時已登入＋已勾選
  // 才抽色情遊戲，預設不抽。未登入時不顯示勾選框（改顯示登入提示），
  // 抽獎也不帶 adult 參數。狀態寫進 cookie（跟其他列表頁共用），
  // 抽獎時用 ?adult=1 帶給 API（API 端也會再驗登入，見 route.ts）。
  const [adult, setAdult] = useState(showAdult);
  const [games, setGames] = useState<GachaGame[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const seenRef = useRef<string[]>([]);

  useEffect(() => {
    seenRef.current = readSeen();
  }, []);

  const budgetEnabled = platform === "switch" || platform === "switch2";
  const discEnabled = platform !== "all" && platform !== "free";

  const changePlatform = (p: PlatformValue) => {
    setPlatform(p);
    // 換平台或條件＝重新開始：清掉已抽紀錄，避免被舊條件的排除名單卡住。
    seenRef.current = [];
    writeSeen([]);
  };

  const changeFilter = () => {
    seenRef.current = [];
    writeSeen([]);
  };

  const draw = useCallback(
    async (n: 1 | 3) => {
      setLoading(true);
      setError(null);
      setMessage(null);
      setNotice(null);
      const params = new URLSearchParams();
      params.set("platform", platform);
      params.set("count", String(n));
      if (adult && isLoggedIn) params.set("adult", "1");
      const minTrim = min.trim();
      const maxTrim = max.trim();
      const discTrim = disc.trim();
      if (budgetEnabled && minTrim !== "") params.set("min", minTrim);
      if (budgetEnabled && maxTrim !== "") params.set("max", maxTrim);
      if (discEnabled && discTrim !== "") params.set("discMin", discTrim);
      if (seenRef.current.length) {
        params.set("exclude", seenRef.current.join(","));
      }
      try {
        const res = await fetch(`/api/gacha?${params.toString()}`);
        const data = (await res.json()) as {
          ok: boolean;
          games?: GachaGame[];
          message?: string;
          notice?: string;
          error?: string;
        };
        if (!res.ok || !data.ok) {
          setError(data.error ?? "查詢失敗，請稍後再試。");
          setGames([]);
          return;
        }
        const list = data.games ?? [];
        setGames(list);
        setMessage(data.message ?? null);
        setNotice(data.notice ?? null);
        if (list.length) {
          seenRef.current = [
            ...seenRef.current,
            ...list.map((g) => g.id),
          ].slice(-SEEN_MAX);
          writeSeen(seenRef.current);
        }
      } catch {
        setError("連線失敗，請檢查網路後再試一次。");
        setGames([]);
      } finally {
        setLoading(false);
        setDrawn(true);
      }
    },
    [platform, min, max, disc, budgetEnabled, discEnabled, adult, isLoggedIn]
  );

  const changeAdult = (next: boolean) => {
    if (!isLoggedIn) return;
    setAdult(next);
    // 寫進 cookie：其他列表頁的勾選框共用同一個狀態。
    if (next) {
      document.cookie = `${ADULT_COOKIE_NAME}=1; path=/; max-age=31536000; SameSite=Lax`;
    } else {
      document.cookie = `${ADULT_COOKIE_NAME}=; path=/; max-age=0; SameSite=Lax`;
    }
    // 換抽獎池＝重新開始：清掉已抽紀錄。
    seenRef.current = [];
    writeSeen([]);
  };

  const clearSeen = () => {
    seenRef.current = [];
    writeSeen([]);
  };

  return (
    <>
      <div className="filter-row" role="group" aria-label="平台">
        {PLATFORM_CHIPS.map((chip) => {
          const color = PLATFORM_COLORS[chip.value];
          const active = platform === chip.value;
          return (
            <button
              key={chip.value}
              type="button"
              className={`chip gacha-chip ${active ? "active" : ""}`}
              style={platformStyle(color)}
              onClick={() => changePlatform(chip.value)}
              aria-pressed={active}
            >
              <span className="gacha-dot" aria-hidden="true" />
              {chip.label}
            </button>
          );
        })}
      </div>

      <div className="filter-row" style={{ marginTop: 8 }}>
        <button
          type="button"
          className={`chip gacha-chip ${count === 1 ? "active" : ""}`}
          style={platformStyle("#00f0ff")}
          onClick={() => setCount(1)}
          aria-pressed={count === 1}
        >
          <span className="gacha-dot" aria-hidden="true" />
          抽 1 個
        </button>
        <button
          type="button"
          className={`chip gacha-chip ${count === 3 ? "active" : ""}`}
          style={platformStyle("#00f0ff")}
          onClick={() => setCount(3)}
          aria-pressed={count === 3}
        >
          <span className="gacha-dot" aria-hidden="true" />
          抽 3 個
        </button>
        <span className="muted" style={{ fontSize: 13 }}>
          預算僅限 Switch／Switch 2
        </span>
      </div>

      <div className="filter-row" style={{ marginTop: 8, alignItems: "flex-end" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          預算下限（NT$）
          <input
            type="number"
            min={0}
            inputMode="numeric"
            value={min}
            onChange={(e) => {
              setMin(e.target.value);
              changeFilter();
            }}
            disabled={!budgetEnabled}
            className="gacha-input"
            placeholder="例如 100"
            style={{ width: 130, padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--bg)", color: "inherit" }}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          預算上限（NT$）
          <input
            type="number"
            min={0}
            inputMode="numeric"
            value={max}
            onChange={(e) => {
              setMax(e.target.value);
              changeFilter();
            }}
            disabled={!budgetEnabled}
            className="gacha-input"
            placeholder="例如 500"
            style={{ width: 130, padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--bg)", color: "inherit" }}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          折扣至少（%）
          <input
            type="number"
            min={0}
            max={100}
            inputMode="numeric"
            value={disc}
            onChange={(e) => {
              setDisc(e.target.value);
              changeFilter();
            }}
            disabled={!discEnabled}
            className="gacha-input"
            placeholder="例如 70"
            style={{ width: 110, padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--bg)", color: "inherit" }}
          />
        </label>
      </div>

      <div className="filter-row" style={{ marginTop: 8 }}>
        {isLoggedIn ? (
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 14 }}>
            <input
              type="checkbox"
              checked={adult}
              onChange={(e) => changeAdult(e.target.checked)}
            />
            {ADULT_TOGGLE_LABEL}
          </label>
        ) : (
          <a href="/login">登入後可顯示成人內容</a>
        )}
      </div>

      <div style={{ display: "flex", gap: 10, marginTop: 16, flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn btn-primary gacha-draw"
          onClick={() => draw(count)}
          disabled={loading}
        >
          {loading ? "抽獎中…" : "🎲 抽一個遊戲"}
        </button>
        {drawn && !loading && (
          <>
            <button
              type="button"
              className="btn gacha-retry"
              onClick={() => draw(1)}
              disabled={loading}
            >
              再抽一個
            </button>
            <button
              type="button"
              className="btn gacha-retry"
              onClick={() => draw(3)}
              disabled={loading}
            >
              再抽三個
            </button>
          </>
        )}
      </div>

      {notice && (
        <p className="muted" style={{ fontSize: 13, marginTop: 12, lineHeight: 1.6 }}>
          提醒：{notice}
        </p>
      )}
      {error && (
        <p className="empty" style={{ color: "var(--pink)", marginTop: 16 }}>
          {error}
        </p>
      )}
      {!error && drawn && !loading && games.length === 0 && message && (
        <p className="empty" style={{ marginTop: 16 }}>
          {message}
        </p>
      )}
      {!error && !drawn && (
        <p className="empty" style={{ marginTop: 16 }}>
          選好平台，按下「抽一個遊戲」開始。
        </p>
      )}

      {games.length > 0 && (
        <div className="game-grid" style={{ marginTop: 20 }}>
          {games.map((g) => {
            const isInternal = g.url.startsWith("/games/");
            const title = (
              <>
                {g.title_zh}
                {g.title_en && g.title_en !== g.title_zh && (
                  <div className="game-card-en">{g.title_en}</div>
                )}
              </>
            );
            // 封面跟比價牆的 GameCard 同一套做法：game-card-cover  class
            // 直接放在 <img> 上（不是包一層 div——包 div 時 img 只剩
            // 原始尺寸，卡片會被 16:9 的空 div 撐得超大），整張圖包
            // 進連結，點圖就進商店／詳情頁。
            const cover = (
              <img
                className="game-card-cover"
                src={g.cover_url ?? PLACEHOLDER_COVER}
                alt={g.title_zh}
                loading="lazy"
                onError={(e) => {
                  const img = e.currentTarget;
                  if (img.src !== window.location.origin + PLACEHOLDER_COVER) {
                    img.src = PLACEHOLDER_COVER;
                  }
                }}
              />
            );
            return (
              <div
                key={g.id}
                className="game-card"
                style={{
                  boxShadow: `0 0 24px ${hexToRgba(
                    resultPlatformColor(g.platform),
                    0.12
                  )}`,
                }}
              >
                <div
                  aria-hidden="true"
                  style={{
                    height: 3,
                    flexShrink: 0,
                    background: `linear-gradient(90deg, ${resultPlatformColor(
                      g.platform
                    )}, transparent)`,
                    boxShadow: `0 0 10px ${resultPlatformColor(g.platform)}`,
                  }}
                />
                {isInternal ? (
                  <Link href={g.url}>{cover}</Link>
                ) : (
                  <a href={g.url} target="_blank" rel="noopener noreferrer">
                    {cover}
                  </a>
                )}
                <div className="game-card-body">
                  <div className="game-card-title">
                    {isInternal ? (
                      <Link href={g.url}>{title}</Link>
                    ) : (
                      <a href={g.url} target="_blank" rel="noopener noreferrer">
                        {title}
                      </a>
                    )}
                  </div>
                  <div className="game-card-badges">
                    <span className={`badge ${platformBadgeClass(g.platform)}`}>
                      {g.platform}
                    </span>
                    {g.is_free ? (
                      <span className="badge badge-sale">免費</span>
                    ) : g.discount_pct != null && g.discount_pct > 0 ? (
                      <span className="badge badge-sale">-{g.discount_pct}%</span>
                    ) : null}
                    {g.is_historical_low && (
                      <span className="badge badge-histlow">歷史低價</span>
                    )}
                  </div>
                  <div className="game-card-price">
                    {g.is_free ? (
                      <>
                        <strong>免費領取</strong>
                        {g.claim_info && (
                          <span className="muted" style={{ display: "block", fontSize: 13, lineHeight: 1.6 }}>
                            {g.claim_info}
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <strong>{formatTwd(g.price_twd)}</strong>
                        {g.original_twd != null &&
                          g.original_twd > (g.price_twd ?? 0) && (
                            <span className="muted" style={{ marginLeft: 8, textDecoration: "line-through" }}>
                              {formatTwd(g.original_twd)}
                            </span>
                          )}
                      </>
                    )}
                    {g.sale_end && (
                      <span className="muted" style={{ display: "block", fontSize: 13 }}>
                        {saleEndLabel(g.sale_end)}
                      </span>
                    )}
                  </div>
                  <div style={{ marginTop: 10 }}>
                    {isInternal ? (
                      <Link href={g.url} className="btn" style={{ fontSize: 13 }}>
                        查看遊戲
                      </Link>
                    ) : (
                      <a
                        href={g.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn"
                        style={{ fontSize: 13 }}
                      >
                        前往商店
                      </a>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {drawn && games.length > 0 && (
        <div style={{ marginTop: 20 }}>
          <button type="button" className="btn" onClick={clearSeen} style={{ fontSize: 13 }}>
            清除已抽紀錄（重新開始）
          </button>
          <p className="muted" style={{ fontSize: 12, marginTop: 12, lineHeight: 1.7 }}>
            抽樣說明：Switch／Switch 2 從台灣特價清單隨機抽樣；Steam、PS、Xbox
            以關鍵字對特價清單抽樣（Xbox 僅限台灣特價清單，PS
            僅限折扣 50% 以上的特價清單）；免費遊戲來自免費清單。價格與截止日以商店頁面為準。
          </p>
        </div>
      )}
    </>
  );
}
