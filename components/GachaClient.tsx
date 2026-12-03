"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { formatTwd, saleEndLabel } from "@/lib/format";
import { PLACEHOLDER_COVER } from "@/lib/data";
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

export default function GachaClient() {
  const [platform, setPlatform] = useState<PlatformValue>("all");
  const [count, setCount] = useState<1 | 3>(1);
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const [disc, setDisc] = useState("");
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
    [platform, min, max, disc, budgetEnabled, discEnabled]
  );

  const clearSeen = () => {
    seenRef.current = [];
    writeSeen([]);
  };

  return (
    <div className="container narrow" style={{ paddingBottom: 48 }}>
      <h1 style={{ fontSize: 26, margin: "18px 0 4px" }}>今天玩什麼？</h1>
      <p className="muted" style={{ marginTop: 0, lineHeight: 1.7 }}>
        遊戲扭蛋：隨機推薦一款好遊戲，不知道玩什麼的時候就抽一支。
        每次抽樣都是隨機的，結果不會重複出現已經抽過的遊戲。
      </p>

      <div className="filter-row" role="group" aria-label="平台">
        {PLATFORM_CHIPS.map((chip) => (
          <button
            key={chip.value}
            type="button"
            className={`chip ${platform === chip.value ? "active" : ""}`}
            onClick={() => changePlatform(chip.value)}
            aria-pressed={platform === chip.value}
          >
            {chip.label}
          </button>
        ))}
      </div>

      <div className="filter-row" style={{ marginTop: 8 }}>
        <button
          type="button"
          className={`chip ${count === 1 ? "active" : ""}`}
          onClick={() => setCount(1)}
          aria-pressed={count === 1}
        >
          抽 1 個
        </button>
        <button
          type="button"
          className={`chip ${count === 3 ? "active" : ""}`}
          onClick={() => setCount(3)}
          aria-pressed={count === 3}
        >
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
            placeholder="例如 70"
            style={{ width: 110, padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--bg)", color: "inherit" }}
          />
        </label>
      </div>

      <div style={{ display: "flex", gap: 10, marginTop: 16, flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => draw(count)}
          disabled={loading}
          style={{ fontSize: 17, padding: "12px 28px", borderRadius: 9999 }}
        >
          {loading ? "抽獎中…" : "🎲 抽一個遊戲"}
        </button>
        {drawn && !loading && (
          <>
            <button
              type="button"
              className="btn"
              onClick={() => draw(1)}
              disabled={loading}
            >
              再抽一個
            </button>
            <button
              type="button"
              className="btn"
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
        <div style={{ marginTop: 20, display: "grid", gap: 16 }}>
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
            const card = (
              <div className="game-card">
                <div className="game-card-cover">
                  <img
                    src={g.cover_url ?? PLACEHOLDER_COVER}
                    alt={g.title_zh}
                    loading="lazy"
                  />
                </div>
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
            return <div key={g.id}>{card}</div>;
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
    </div>
  );
}
