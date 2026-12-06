import type { DealsCarouselItem } from "./deals-carousel";
import { fetchUsdToTwd, formatTwd, usdToTwd } from "./fx";
import { decodeEntities } from "./html-entities";
import { fetchUbisoftDiscounts } from "./itad";

/** Ubisoft 特價（/deals UBISOFT 分頁用），伺服器端抓取（不需金鑰）。
 *  來源：Ubisoft 商店特價頁 https://store.ubisoft.com/us/bargain-bin-sale
 *  （美國商店，美元計價；黑五期間 379 款）。
 *  限制（2026-11-26 實測）：目前只列特價頁前 36 款——
 *  特價頁是伺服器渲染 HTML，只給第一頁 36 款；?start=36 翻頁無效
 *  （回同樣的第一頁）、Search-ShowProductGrid 端點回 410、
 *  OCAPI 需要有效的 client ID（頁面上的 abbs-us_ubisoft 被拒），
 *  所以拿不到完整的 379 款。36 款是目前穩定可抓的上限。
 *  解析方式：每款是一個 <a class="thumb-link" href="/us/{slug}/{id}.html">
 *  區塊，內含 <div class="prod-title"> 遊戲名、<div class="card-subtitle">
 *  版本、<span class="price-sales standard-price"> 特價、
 *  <img data-src="..."> 官方圖片（dw/image 官方圖床，lazy-load）。
 *  標題含 HTML 實體（&#39; 等）要解回原字。
 *  2026-12-06 改版（特價頁不再顯示原價）：<span class="price-item">
 *  原價整個消失、商品頁內嵌 JSON 的 price.list 也是 null、OCAPI 無
 *  有效 client ID、Search-ShowProductGrid 回 410、CheapShark Uplay
 *  只有 1 款在售——官方來源已拿不到原價／折扣 %。
 *  折扣 % 改由 ITAD 補（見 lib/itad.ts）：有 ITAD_API_KEY 時，
 *  依標題嚴格比對＋現價交叉驗證，認到的品項 badge 恢復成 -X%、
 *  依折扣大→小排；沒 key、對不到、ITAD 失敗時維持 badge「特價」、
 *  最便宜在前，頁面不受影響。
 *  免費／特價分流（2026-11-26）：特價 $0 的品項是免費領取，不進
 *  UBISOFT 特價分頁，改進免費遊戲區（badge「免費」、
 *  priceLine「免費（原價 $X.XX）」、freeKinds ["pc"]）；特價 >$0
 *  才進 UBISOFT 特價分頁。分流在 fetchDealsPage 做
 *  （見 lib/deals-carousel.ts），這裡只負責把免費品項標成免費格式
 *  （freeKinds ["pc"]）。
 *  抓取失敗回空陣列（不讓整個 /deals 頁面壞掉）；呼叫端用
 *  lib/cached-data.ts 的 unstable_cache 包一層（1 小時自動更新，
 *  不用另外開 cron、不用手動同步、不用推 GitHub 更新資料）。 */

const UBISOFT_DEALS_URL = "https://store.ubisoft.com/us/bargain-bin-sale";
const UBISOFT_STORE = "https://store.ubisoft.com";
const FETCH_TIMEOUT_MS = 20_000;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36";

/** 標題裡的 HTML 實體（&#39;、&amp;、&rsquo;、&ouml; 等）解回原字
 *  （共用 lib/html-entities.ts）。 */

function parseUsdAmount(text: string | null | undefined): number | null {
  if (!text) return null;
  const n = Number(text.replace(/[^0-9.]/g, ""));
  // $0.00 回 0（免費判斷用）；解析不到回 null。
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function formatUsd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

/** 解析特價頁 HTML：每款一個 thumb-link 區塊，取遊戲名＋版本＋
 *  特價＋官方圖；特價 $0 的進免費、其餘進特價分頁。
 *  2026-12-06：原價欄位已不存在（見檔頭），不再要求原價、也不算
 *  折扣 %；badge 改「特價」、priceLine 只寫特價（台幣＋美元）。
 *  usdToTwdRate：USD→TWD 匯率（fetchDealsPage 傳入；沒傳就自己抓一次，
 *  見 lib/fx.ts）。priceLine 台幣在前、美元在括號內
 *  （特價：NT$ 320（$9.99）；免費：免費（原價 NT$ 1,280／$39.99）——
 *  免費品項同樣無原價可寫，priceLine 只寫「免費領取」）。
 *  排序：無折扣 % 可排時 sortKey 用特價取負數，沿用折扣大→小排序
 *  就變成特價低→高（最便宜在前）；ITAD 補到折扣 % 的品項由
 *  fetchUbisoftDeals 改 badge 為 -X%、sortKey 改成折扣 %，排前面。
 *  回傳 saleUsdByKey（item key → 特價美元），給 ITAD 交叉驗證用。 */
function parseUbisoftDeals(
  html: string,
  rate: number
): { items: DealsCarouselItem[]; saleUsdByKey: Map<string, number> } {
  const items: DealsCarouselItem[] = [];
  const saleUsdByKey = new Map<string, number>();
  if (!html) return { items, saleUsdByKey };
  const anchorRe =
    /<a[^>]*class="thumb-link"[^>]*href="([^"]+)"/g;
  const anchors = [...html.matchAll(anchorRe)];
  for (let i = 0; i < anchors.length; i++) {
    const href = anchors[i][1];
    const start = anchors[i].index ?? 0;
    const end =
      i + 1 < anchors.length
        ? (anchors[i + 1].index ?? html.length)
        : Math.min(html.length, start + 12000);
    const seg = html.slice(start, end);
    const titleM = /<div class="prod-title">\s*([\s\S]*?)\s*<\/div>/.exec(seg);
    const subM = /<div class="card-subtitle">\s*([\s\S]*?)\s*<\/div>/.exec(seg);
    const saleM =
      /class="price-sales standard-price">\s*\$([0-9]+\.[0-9]{2})/.exec(seg);
    // 2026-12-06：圖片改 lazy-load，src 是 loading-state.gif、
    // 真圖在 data-src；先抓 data-src，舊版 src 當備援。
    const imgM =
      /<img[^>]*(?:data-src|src)="(https:\/\/store\.ubisoft\.com\/dw\/image\/v2\/ABBS_PRD\/[^"]+)"/.exec(
        seg
      );
    if (!titleM || !saleM) continue;
    const name = decodeEntities(titleM[1].trim());
    const edition = subM ? decodeEntities(subM[1].trim()) : "";
    const sale = parseUsdAmount(saleM[1]);
    const image = imgM ? imgM[1].replace(/&amp;/g, "&") : "";
    if (!name || sale == null || !image) continue;
    const path = href.split("?")[0];
    if (!path.startsWith("/us/")) continue;
    // 免費：特價 $0——標成免費格式（freeKinds ["pc"]），
    // fetchDealsPage 會把它合併進免費遊戲區，不放進 UBISOFT 特價分頁。
    // 本體／DLC：Ubisoft 特價頁 HTML 沒有類型欄位（只有版本副標），
    // 無法區分，依使用者規則一律算本體（kind="game"）。
    if (sale === 0) {
      items.push({
        source: "ubisoft",
        key: `ubisoft-${path}`,
        title: edition ? `${name} - ${edition}` : name,
        image,
        url: `${UBISOFT_STORE}${path}`,
        badge: "免費",
        priceLine: "免費領取",
        subLine: null,
        freeKinds: ["pc"],
        kind: "game",
        // Ubisoft 免費品項無截止日，免費區裡排最後。
        sortKey: Number.MAX_SAFE_INTEGER,
      });
      continue;
    }
    // 特價：原價已無從取得（見檔頭），badge「特價」、只寫特價；
    // 排序用特價取負數＝最便宜在前；ITAD 補到折扣 % 的品項，
    // fetchUbisoftDeals 會再改 badge 為 -X%、sortKey 改成折扣 %。
    saleUsdByKey.set(`ubisoft-${path}`, sale);
    items.push({
      source: "ubisoft",
      key: `ubisoft-${path}`,
      title: edition ? `${name} - ${edition}` : name,
      image,
      url: `${UBISOFT_STORE}${path}`,
      badge: "特價",
      priceLine: `${formatTwd(usdToTwd(sale, rate))}（${formatUsd(sale)}）`,
      // 特價頁沒有個別截止日。
      subLine: null,
      kind: "game",
      sortKey: -sale,
    });
  }
  // 同款多版本各算一款（不同 edition 不同 key）；特價低→高。
  items.sort((a, b) => b.sortKey - a.sortKey || a.key.localeCompare(b.key));
  return { items, saleUsdByKey };
}

/** 下架檢查：特價頁偶爾列出已下架商品（店面 URL 301 到 ubisoft.com
 *  遊戲介紹頁、買不到；2026-12-06 實測 36 款中有 5 款）。
 *  用 HEAD（無 body）逐一確認，明確非 200 的剔除；HEAD 本身失敗
 *  （逾時／斷線）時保留品項、不因檢查失敗誤殺整批。
 *  36 款並行、單款 8 秒逾時；/deals 整頁每小時快取，檢查最多每小時跑一次。 */
async function filterDelisted(
  items: DealsCarouselItem[]
): Promise<DealsCarouselItem[]> {
  const checked = await Promise.all(
    items.map(async (it) => {
      try {
        const res = await fetch(`${it.url}?lang=en_US`, {
          method: "HEAD",
          headers: { "User-Agent": USER_AGENT },
          redirect: "manual",
          signal: AbortSignal.timeout(8_000),
        });
        return { it, ok: res.status === 200 };
      } catch {
        return { it, ok: true };
      }
    })
  );
  const kept = checked.filter((c) => c.ok).map((c) => c.it);
  if (kept.length !== items.length) {
    console.warn(
      "[ubisoft-deals] 剔除已下架商品：",
      checked.filter((c) => !c.ok).map((c) => c.it.title)
    );
  }
  return kept;
}

/** 抓 Ubisoft 特價頁前 36 款（失敗回空陣列）。
 *  usdToTwdRate：USD→TWD 匯率（fetchDealsPage 傳入；沒傳就自己抓一次，
 *  見 lib/fx.ts）。
 *  抓完後用 ITAD 補折扣 %（見 lib/itad.ts）：認到的品項 badge 改
 *  -X%、sortKey 改成折扣 %（排前面，折扣大→小）；認不到的維持
 *  badge「特價」，sortKey 改成 -sale - 1000（排在有折扣的後面，
 *  彼此間仍最便宜在前）。沒 ITAD key 或 ITAD 失敗時全部維持原樣。 */
export async function fetchUbisoftDeals(
  usdToTwdRate?: number
): Promise<DealsCarouselItem[]> {
  const rate = usdToTwdRate ?? (await fetchUsdToTwd());
  try {
    const res = await fetch(UBISOFT_DEALS_URL, {
      headers: { Accept: "text/html", "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${UBISOFT_DEALS_URL}`);
    const html = await res.text();
    const { items, saleUsdByKey } = parseUbisoftDeals(html, rate);
    if (items.length === 0) {
      console.warn("[ubisoft-deals] 特價頁解析出 0 款（版面可能變了）");
    }
    const kept = await filterDelisted(items);
    const paid = kept.filter((it) => !it.freeKinds);
    if (paid.length > 0) {
      const discounts = await fetchUbisoftDiscounts(
        paid.map((it) => ({
          key: it.key,
          title: it.title,
          saleUsd: saleUsdByKey.get(it.key) ?? 0,
        }))
      );
      if (discounts.size > 0) {
        for (const it of paid) {
          const cut = discounts.get(it.key);
          if (cut != null) {
            it.badge = `-${cut}%`;
            it.sortKey = cut;
          } else {
            const sale = saleUsdByKey.get(it.key) ?? 0;
            it.sortKey = -sale - 1000;
          }
        }
        kept.sort(
          (a, b) => b.sortKey - a.sortKey || a.key.localeCompare(b.key)
        );
      }
    }
    return kept;
  } catch (e) {
    console.warn("[ubisoft-deals] Ubisoft 特價抓取失敗：", e);
    return [];
  }
}
