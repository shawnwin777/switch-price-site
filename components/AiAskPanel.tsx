// ============================================================================
// 問 AI 分頁（/gacha?tab=ai，2026-12-04 shawn 決定加做）：
// 訪客問自然語言問題（例如「卡比之星跟 GTA 哪個好玩？」），
// POST /api/ai-ask，Gemini 用繁體中文回答，回答裡帶站上台灣真實價格。
// 範例問題點了直接填入送出；回答是純文字換行顯示（不用 markdown 套件）；
// 錯誤／429／未啟用（503）都有友善文案。AdultToggle 不放這裡——
// system prompt 已經擋掉色情推薦。
// ============================================================================
"use client";

import { useState } from "react";
import { formatTwd, saleEndLabel } from "@/lib/format";
import type { AiGamePrice, WikiInfo } from "@/app/api/ai-ask/route";

const EXAMPLES = [
  "卡比之星跟 GTA 哪個好玩？",
  "薩爾達跟星之卡比哪個好玩？",
];

type Status = "idle" | "loading" | "done" | "error";

export default function AiAskPanel() {
  const [question, setQuestion] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [answer, setAnswer] = useState("");
  const [games, setGames] = useState<AiGamePrice[]>([]);
  const [wiki, setWiki] = useState<WikiInfo[]>([]);
  const [error, setError] = useState("");

  async function ask(q: string) {
    const trimmed = q.trim();
    if (!trimmed || status === "loading") return;
    setQuestion(trimmed);
    setStatus("loading");
    setError("");
    setAnswer("");
    setGames([]);
    setWiki([]);
    try {
      const res = await fetch("/api/ai-ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: trimmed }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        answer?: string;
        games?: AiGamePrice[];
        wiki?: WikiInfo[];
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setError(data.error ?? "AI 暫時無法回答，請稍後再試。");
        setStatus("error");
        return;
      }
      setAnswer(data.answer ?? "");
      setGames(data.games ?? []);
      setWiki(data.wiki ?? []);
      setStatus("done");
    } catch {
      setError("連線失敗，請檢查網路後再試一次。");
      setStatus("error");
    }
  }

  return (
    <>
      <p className="muted" style={{ marginTop: 0, lineHeight: 1.7 }}>
        不知道玩什麼、想比較兩款遊戲、想找符合預算的遊戲，或想問新作什麼時候上市，直接問 AI：
        回答會附上站上的台灣真實價格。
      </p>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void ask(question);
        }}
        style={{ display: "flex", gap: 8 }}
      >
        <input
          type="search"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="例如：卡比之星跟 GTA 哪個好玩？"
          aria-label="問 AI 遊戲問題"
          autoComplete="off"
          disabled={status === "loading"}
          style={{
            flex: 1,
            padding: "10px 12px",
            borderRadius: 8,
            border: "1px solid var(--line)",
            background: "var(--bg)",
            color: "inherit",
            fontSize: 15,
          }}
        />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={status === "loading" || question.trim().length === 0}
        >
          {status === "loading" ? "思考中…" : "問 AI"}
        </button>
      </form>

      <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
        試試看：
        {EXAMPLES.map((ex, i) => (
          <span key={ex}>
            {i > 0 && " · "}
            <button
              type="button"
              onClick={() => void ask(ex)}
              disabled={status === "loading"}
              style={{
                background: "none",
                border: "none",
                padding: 0,
                color: "var(--cyan)",
                fontSize: 13,
                cursor: "pointer",
                textDecoration: "underline",
              }}
            >
              {ex}
            </button>
          </span>
        ))}
      </p>

      {status === "loading" && (
        <div className="empty">
          <p>AI 思考中，正在查站上的價格…</p>
        </div>
      )}

      {status === "error" && (
        <div className="empty">
          <p>{error}</p>
          <p className="muted" style={{ fontSize: 13 }}>
            如果一直失敗，可能是 AI 功能還沒啟用或問得太快，稍後再試一次。
          </p>
        </div>
      )}

      {status === "done" && (
        <>
          <div
            style={{
              border: "1px solid var(--line)",
              borderRadius: 12,
              padding: "14px 16px",
              background: "var(--card)",
              lineHeight: 1.8,
              whiteSpace: "pre-wrap",
            }}
          >
            {answer}
          </div>
          {wiki.length > 0 && (
            <section style={{ marginTop: 16 }}>
              <h2 style={{ fontSize: 16, margin: "0 0 8px" }}>
                維基百科（上市日期來源）
              </h2>
              <div style={{ display: "grid", gap: 8 }}>
                {wiki.map((w, i) => (
                  <div
                    key={`${w.title}-${i}`}
                    style={{
                      display: "flex",
                      gap: 12,
                      alignItems: "center",
                      border: "1px solid var(--line)",
                      borderRadius: 10,
                      padding: "10px 12px",
                      background: "var(--card)",
                      fontSize: 14,
                      lineHeight: 1.6,
                    }}
                  >
                    {w.image && (
                      <img
                        src={w.image}
                        alt={w.title}
                        style={{
                          width: 72,
                          height: 72,
                          objectFit: "contain",
                          borderRadius: 8,
                          background: "var(--bg)",
                          flexShrink: 0,
                        }}
                      />
                    )}
                    <span>
                      <strong>{w.title}</strong>
                      <a
                        href={w.url}
                        target="_blank"
                        rel="noreferrer"
                        style={{
                          display: "block",
                          fontSize: 13,
                          color: "var(--cyan)",
                        }}
                      >
                        在維基百科上查看
                      </a>
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
          {games.length > 0 && (
            <section style={{ marginTop: 16 }}>
              <h2 style={{ fontSize: 16, margin: "0 0 8px" }}>
                回答提到的價格（站上台灣價）
              </h2>
              <div style={{ display: "grid", gap: 8 }}>
                {games.map((g, i) => (
                  <div
                    key={`${g.name}-${g.platform}-${i}`}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: 12,
                      border: "1px solid var(--line)",
                      borderRadius: 10,
                      padding: "10px 12px",
                      background: "var(--card)",
                      fontSize: 14,
                      lineHeight: 1.6,
                    }}
                  >
                    <span>
                      <strong>{g.name}</strong>
                      <span className="muted">（{g.platform}）</span>
                      {g.saleEnd && (
                        <span
                          className="muted"
                          style={{ display: "block", fontSize: 13 }}
                        >
                          {saleEndLabel(g.saleEnd)}
                        </span>
                      )}
                    </span>
                    <span style={{ textAlign: "right", flexShrink: 0 }}>
                      {g.priceTwd != null ? (
                        <strong>{formatTwd(g.priceTwd)}</strong>
                      ) : (
                        <span className="muted">查無價格</span>
                      )}
                      {g.discount != null && g.discount > 0 && (
                        <span
                          className="badge badge-sale"
                          style={{ marginLeft: 6 }}
                        >
                          -{g.discount}%
                        </span>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
          <p className="muted" style={{ fontSize: 13, lineHeight: 1.7 }}>
            AI 回答僅供參考，價格以站上查價為準；Xbox
            只找得到目前在台灣特價中的遊戲、PS 只找得到折扣 50%
            以上的遊戲。
          </p>
        </>
      )}
    </>
  );
}
