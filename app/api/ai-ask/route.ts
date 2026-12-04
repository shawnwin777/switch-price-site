// ============================================================================
// 問 AI：POST /api/ai-ask { question }
// ----------------------------------------------------------------------------
// 訪客在 /gacha「問 AI」分頁問自然語言問題（例如「卡比之星跟 GTA 哪個
// 好玩？」「推薦一款 200 元以下的合作遊戲」），Gemini 用繁體中文回答，
// 回答裡帶站上的台灣真實價格。
//
// 流程：驗證問題 → 金鑰檢查 → 每 IP 每小時 30 問（in-memory 計數）→
// 第一次 Gemini 呼叫只抽遊戲名（最多 3 個，回 JSON 陣列）→
// 每個遊戲名用 lib/search-games.ts 的 searchGames 查價（跟 /api/search
// 同一套邏輯，台灣價優先）→ 問題提到上市／發售時，用維基百科 API
// （zh.wikipedia.org / en.wikipedia.org）查發行日期 → 第二次 Gemini
// 呼叫：system prompt 規定繁體中文、簡潔、只答遊戲問題、非遊戲問題
// 禮貌拒絕、不推薦色情遊戲，並把查到的價格與維基日期餵進去，讓回答
// 自然帶出價格與上市日期。
//
// 成人內容登入門檻（2026-12-04，shawn 的決定）：這是站上唯一還沒
// 門檻的搜尋面——system prompt 雖寫明不推薦色情，但 searchGames
// 本身不過濾（/api/search 刻意不擋，LINE 機器人要用），所以查價
// 結果裡可能帶出色情標題。做法：組裝 games[] 時用
// lib/adult-auth.ts 的 getAdultState() 判斷，未登入或未勾選時把
// 中英文標題命中色情關鍵字的項目整筆去掉（isPornTitle，跟全站
// isPornGame 同一標準）；過濾要在餵給 Gemini 之前做，價格資料
// 裡才不會出現色情遊戲的價格。回答文字本身不改（system prompt
// 已擋色情推薦）。LINE 不走這支 API，不受影響。
//
// 金鑰：GEMINI_API_KEY 存在 Vercel 環境變數（Production），程式在
// request 當下讀 process.env.GEMINI_API_KEY；沒設定時回 503 友善訊息，
// 不會真的去打 Gemini。金鑰絕對不寫進程式碼。
// ============================================================================
import { NextResponse, type NextRequest } from "next/server";
import { searchGames, type SearchResultItem } from "@/lib/search-games";
import { getAdultState } from "@/lib/adult-auth";
import { isPornTitle } from "@/lib/adult-filter";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// 模型（2026-12-04）：gemini-2.5-flash 已對新用戶停用，generateContent
// 回 404「no longer available to new users」，Google 建議改用
// gemini-3.5-flash-lite（key 本身是好的、API 也有開，壞的是模型名）。
const GEMINI_URL =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent";
const GEMINI_TIMEOUT_MS = 20_000;
const MAX_QUESTION_LENGTH = 300;
const RATE_LIMIT_PER_HOUR = 30;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const MAX_EXTRACT_NAMES = 3;
const SEARCH_LIMIT_PER_NAME = 3;
const MAX_GAMES = 6;

export interface AiGamePrice {
  name: string;
  platform: string;
  priceTwd: number | null;
  discount: number | null;
  saleEnd: string | null;
}

// ---------------------------------------------------------------------------
// 限流：每 IP 每小時最多 30 問（in-memory；重啟／多實例會重置，
// 免費額度內的簡易防濫用，夠用就好）。
// ---------------------------------------------------------------------------
const rateLimit = new Map<string, { count: number; resetAt: number }>();

function getClientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  return first ?? "unknown";
}

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  // 順手清掉過期的計數，避免 Map 無限長大。
  for (const [key, v] of rateLimit) {
    if (v.resetAt <= now) rateLimit.delete(key);
  }
  const entry = rateLimit.get(ip);
  if (!entry || entry.resetAt <= now) {
    rateLimit.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return false;
  }
  if (entry.count >= RATE_LIMIT_PER_HOUR) return true;
  entry.count += 1;
  return false;
}

// ---------------------------------------------------------------------------
// Gemini REST（plain fetch，不裝 SDK）：
// header x-goog-api-key；systemInstruction 放規則，contents 放使用者內容。
// ---------------------------------------------------------------------------
async function callGemini(
  apiKey: string,
  systemText: string | null,
  userText: string
): Promise<string> {
  const body: Record<string, unknown> = {
    contents: [{ parts: [{ text: userText }] }],
    generationConfig: { temperature: 0.7, maxOutputTokens: 1200 },
  };
  if (systemText) {
    body.systemInstruction = { parts: [{ text: systemText }] };
  }
  const res = await fetch(GEMINI_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Gemini HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("Gemini 無回答");
  }
  return text.trim();
}

/** 從 Gemini 的抽取回覆裡解析 JSON 陣列（容忍 ```json 圍欄與前後雜字）。 */
function parseNameList(text: string): string[] {
  const cleaned = text
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) return [];
  try {
    const parsed: unknown = JSON.parse(cleaned.slice(start, end + 1));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .map((v) => v.trim())
      .slice(0, MAX_EXTRACT_NAMES);
  } catch {
    return [];
  }
}

const EXTRACT_USER_PROMPT = (question: string) =>
  `從以下使用者問題中，抽出其中提到的遊戲名稱（最多 ${MAX_EXTRACT_NAMES} 個）。只回傳 JSON 陣列，例如 ["薩爾達傳說", "GTA 5"]。如果問題裡沒有提到任何遊戲名稱，回傳空陣列 []。不要回傳其他文字。\n\n問題：${question}`;

const ANSWER_SYSTEM_PROMPT = `你是 Shawn Game Studio 比價網站的 AI 遊戲助手，只回答遊戲相關問題。
- 一律用繁體中文回答，語氣親切、簡潔，回答控制在 300 字以內。
- 價格只能引用下方提供的「站內真實價格資料」；沒有價格資料的遊戲，不要編造價格，直接說站上目前查不到價格。
- 上市／發售日期只能引用下方提供的「維基百科資料」；沒有資料就直接說查不到，不要編造日期。
- 問新作時，回答要同時說出遊戲名字和上市日期（都在維基百科資料裡）。
- 推薦遊戲時，只推薦價格資料裡出現的遊戲；絕對不要推薦色情遊戲或成人內容。
- 如果問題跟遊戲完全無關（例如天氣、政治、時事、功課），禮貌拒絕：「抱歉，我只回答遊戲相關的問題喔。」
- 如果問題問「哪款比較好玩」這類主觀問題，根據遊戲類型與玩法特色客觀比較就好，不要假裝自己真的玩過。`;

/** 價格資料餵給 Gemini 的文字版（台灣價；sale_end 轉台北日期）。 */
function formatPriceData(games: AiGamePrice[]): string {
  if (games.length === 0) {
    return "（本次問題沒有提到可查價的遊戲名稱，或站上目前查不到這些遊戲的價格）";
  }
  return games
    .map((g) => {
      const price =
        g.priceTwd != null ? `NT$${g.priceTwd.toLocaleString("en-US")}` : "查無價格";
      const discount =
        g.discount != null && g.discount > 0 ? `，-${g.discount}%` : "";
      const end = g.saleEnd
        ? `，特價至 ${new Date(g.saleEnd).toLocaleDateString("zh-Hant-TW", { timeZone: "Asia/Taipei" })}`
        : "";
      return `- ${g.name}（${g.platform}）：${price}${discount}${end}`;
    })
    .join("\n");
}

/** 每個遊戲名查價後，取前幾筆整理成回答用的價格清單（去重：同名＋同平台只留一筆）。
 *  hideAdult=true（未登入或未勾選）時，中英文標題任一命中色情關鍵字的項目整筆去掉
 *  （isPornTitle，跟全站 isPornGame 同一標準；searchGames 本身不過濾，因為
 *  /api/search 要留給 LINE 機器人用）。 */
function collectGamePrices(
  perName: { name: string; items: SearchResultItem[] }[],
  hideAdult = false
): AiGamePrice[] {
  const seen = new Set<string>();
  const out: AiGamePrice[] = [];
  for (const { items } of perName) {
    for (const it of items) {
      if (
        hideAdult &&
        (isPornTitle(it.title) || isPornTitle(it.title_en))
      ) {
        continue;
      }
      const key = `${it.title}｜${it.platform_label}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        name: it.title,
        platform: it.platform_label,
        priceTwd: it.price_twd,
        discount: it.discount_pct,
        saleEnd: it.sale_end,
      });
      if (out.length >= MAX_GAMES) return out;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 維基百科：上市／發售日期查詢（2026-12-04 shawn：LINE 接的是維基百科
// API，zh.wikipedia.org / en.wikipedia.org；問 AI 沿用同一支）。
// 流程：先用遊戲名搜尋最接近的條目，再抓第 0 節 wikitext（資訊框在這
// 一節），只留帶發行／發售／上市字眼或年份的行餵給 Gemini——中文維基
// 的資訊框欄位常是英文（例如 latest release date），所以中英文關鍵字
// 都要比對。任一步失敗就當查無資料，不影響整題回答。
// ---------------------------------------------------------------------------
const WIKI_TIMEOUT_MS = 8_000;
const WIKI_UA = "ShawnGameStudio/1.0 (https://shawn-game-studio.vercel.app)";
const WIKI_LANGS = ["zh", "en"] as const;
const RELEASE_QUESTION_RE = /上市|發售|發行|推出|何時|什麼時候|新作|發售日|發行日/;

function wikiApiBase(lang: "zh" | "en"): string {
  return lang === "zh"
    ? "https://zh.wikipedia.org/w/api.php"
    : "https://en.wikipedia.org/w/api.php";
}

async function wikiSearchTitle(
  query: string,
  lang: "zh" | "en"
): Promise<string | null> {
  try {
    const url = `${wikiApiBase(lang)}?action=query&format=json&list=search&srsearch=${encodeURIComponent(query)}&srlimit=1`;
    const res = await fetch(url, {
      headers: { "User-Agent": WIKI_UA },
      signal: AbortSignal.timeout(WIKI_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      query?: { search?: { title?: string }[] };
    };
    const title = data?.query?.search?.[0]?.title;
    return typeof title === "string" ? title : null;
  } catch {
    return null;
  }
}

async function wikiSectionZero(
  title: string,
  lang: "zh" | "en"
): Promise<string | null> {
  try {
    const url = `${wikiApiBase(lang)}?action=parse&format=json&page=${encodeURIComponent(title)}&prop=wikitext&section=0`;
    const res = await fetch(url, {
      headers: { "User-Agent": WIKI_UA },
      signal: AbortSignal.timeout(WIKI_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      parse?: { wikitext?: { "*": string } };
    };
    const text = data?.parse?.wikitext?.["*"];
    return typeof text === "string" && text.trim() ? text : null;
  } catch {
    return null;
  }
}

/** 從第 0 節 wikitext 只留跟發行日期有關的行（資訊框的發行日＋導言提到的日期），以及最新作的名字（latest release version 行本身沒有年份，日期篩選會把它丟掉，所以另外保留）。 */
function pickWikiDateLines(wikitext: string, lang: "zh" | "en"): string {
  const dateRe = /20\d\d/;
  const keyRe =
    lang === "zh" ? /發行|發售|上市|release/i : /released|release date/i;
  const versionRe = /latest release/i;
  const clean = (l: string) =>
    l
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
      .replace(/\[\[([^\]]+)\]\]/g, "$1")
      .replace(/\{\{[^}]*\}\}/g, "")
      .replace(/<[^>]*>/g, "")
      .trim();
  const lines = wikitext
    .split("\n")
    .map(clean)
    .filter(
      (l) =>
        l.length > 0 &&
        (versionRe.test(l) || (dateRe.test(l) && keyRe.test(l)))
    )
    .map((l) => (l.length > 200 ? l.slice(0, 200) : l));
  return lines.slice(0, 6).join("\n").slice(0, 1500);
}

/** 抓條目的代表圖（通常是資訊框的封面）：有獨立遊戲條目時是封面，系列條目時是系列標誌；還沒上傳圖片的新作會回 null。 */
async function wikiPageImage(
  title: string,
  lang: "zh" | "en"
): Promise<string | null> {
  try {
    const url = `${wikiApiBase(lang)}?action=query&format=json&prop=pageimages&piprop=thumbnail&pithumbsize=600&titles=${encodeURIComponent(title)}`;
    const res = await fetch(url, {
      headers: { "User-Agent": WIKI_UA },
      signal: AbortSignal.timeout(WIKI_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      query?: { pages?: Record<string, { thumbnail?: { source?: string } }> };
    };
    const page = Object.values(data?.query?.pages ?? {})[0];
    const src = page?.thumbnail?.source;
    if (typeof src !== "string" || !src) return null;
    return src.split("?")[0];
  } catch {
    return null;
  }
}

/** 從 wikitext 的 latest release version 欄位取出最新作的條目名（系列頁才有）。 */
function latestReleaseTitle(wikitext: string): string | null {
  const m = wikitext.match(
    /\|\s*latest release version\s*=\s*\[\[([^\]|]+)/i
  );
  return m ? m[1].trim() : null;
}

export interface WikiInfo {
  name: string;
  title: string;
  lang: "zh" | "en";
  text: string;
  image: string | null;
  url: string;
}

async function fetchWikiForNames(names: string[]): Promise<WikiInfo[]> {
  const settled = await Promise.allSettled(
    names.map(async (name): Promise<WikiInfo | null> => {
      for (const lang of WIKI_LANGS) {
        const title = await wikiSearchTitle(name, lang);
        if (!title) continue;
        const wikitext = await wikiSectionZero(title, lang);
        if (!wikitext) continue;
        const text = pickWikiDateLines(wikitext, lang);
        if (!text) continue;
        // 圖片優先抓最新作的獨立條目封面（有的話），沒有才退回這頁的代表圖。
        let image: string | null = null;
        const versionTitle = latestReleaseTitle(wikitext);
        if (versionTitle && versionTitle !== title) {
          image = await wikiPageImage(versionTitle, lang);
        }
        if (!image) image = await wikiPageImage(title, lang);
        return {
          name,
          title,
          lang,
          text,
          image,
          url:
            lang === "zh"
              ? `https://zh.wikipedia.org/wiki/${encodeURIComponent(title)}`
              : `https://en.wikipedia.org/wiki/${encodeURIComponent(title)}`,
        };
      }
      return null;
    })
  );
  const out: WikiInfo[] = [];
  for (const r of settled) {
    if (r.status === "fulfilled" && r.value) out.push(r.value);
  }
  return out;
}

function formatWikiData(infos: WikiInfo[]): string {
  if (infos.length === 0) {
    return "（本次問題沒有提到可查上市日期的遊戲，或維基百科上查不到這些遊戲的發行日期）";
  }
  return infos
    .map((w) => `- ${w.name}（維基百科「${w.title}」）：\n${w.text}`)
    .join("\n");
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "請用 JSON 傳送問題（{ question }）。" },
      { status: 400 }
    );
  }
  const question = (body as { question?: unknown } | null)?.question;
  if (typeof question !== "string" || question.trim().length === 0) {
    return NextResponse.json(
      { ok: false, error: "請先輸入問題。" },
      { status: 400 }
    );
  }
  const q = question.trim();
  if (q.length > MAX_QUESTION_LENGTH) {
    return NextResponse.json(
      { ok: false, error: `問題太長了，最多 ${MAX_QUESTION_LENGTH} 字。` },
      { status: 400 }
    );
  }

  // 金鑰沒設定：AI 功能尚未啟用（上線前在 Vercel 加 GEMINI_API_KEY）。
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { ok: false, error: "AI 功能尚未啟用，請稍後再試。" },
      { status: 503 }
    );
  }

  if (isRateLimited(getClientIp(request))) {
    return NextResponse.json(
      {
        ok: false,
        error: "你問得太快了，每小時最多問 30 次，請稍後再試。",
      },
      { status: 429 }
    );
  }

  // 第一次 Gemini 呼叫：只抽遊戲名（最多 3 個）。
  let names: string[];
  try {
    const extracted = await callGemini(apiKey, null, EXTRACT_USER_PROMPT(q));
    names = parseNameList(extracted);
  } catch (e) {
    console.warn("[api/ai-ask] 抽取遊戲名失敗：", e);
    return NextResponse.json(
      { ok: false, error: "AI 暫時無法回答，請稍後再試。" },
      { status: 502 }
    );
  }

  // 每個遊戲名查價（五平台一次查，跟 /api/search 同一套邏輯）。
  const perName: { name: string; items: SearchResultItem[] }[] = [];
  if (names.length > 0) {
    const settled = await Promise.allSettled(
      names.map(async (name) => ({
        name,
        items: (await searchGames(name, SEARCH_LIMIT_PER_NAME)).results,
      }))
    );
    for (const r of settled) {
      if (r.status === "fulfilled") perName.push(r.value);
    }
  }
  // 成人內容登入門檻（2026-12-04）：未登入或未勾選時，games[] 不帶
  // 色情標題；過濾要在餵給 Gemini 之前做，價格資料裡才不會出現
  // 色情遊戲的價格。已登入＋已勾選時不過濾（showAdult=true）。
  const { showAdult } = await getAdultState();
  const games = collectGamePrices(perName, !showAdult);

  // 問上市／發售時間時，用維基百科查發行日期（失敗就當查無資料）。
  const wiki: WikiInfo[] =
    names.length > 0 && RELEASE_QUESTION_RE.test(q)
      ? await fetchWikiForNames(names)
      : [];

  // 第二次 Gemini 呼叫：帶價格資料與維基日期回答。
  let answer: string;
  try {
    answer = await callGemini(
      apiKey,
      ANSWER_SYSTEM_PROMPT,
      `使用者問題：${q}\n\n站內真實價格資料（台灣價；沒有列出的遊戲表示站上目前查不到價格）：\n${formatPriceData(games)}\n\n維基百科資料（上市／發售日期；沒有列出的遊戲表示維基百科上查不到）：\n${formatWikiData(wiki)}\n\n請用繁體中文回答。`
    );
  } catch (e) {
    console.warn("[api/ai-ask] 生成回答失敗：", e);
    return NextResponse.json(
      { ok: false, error: "AI 暫時無法回答，請稍後再試。" },
      { status: 502 }
    );
  }

  return NextResponse.json({ ok: true, answer, games, wiki });
}
