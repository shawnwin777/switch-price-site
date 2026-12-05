// 韓國 DLC 補齊調查（2026-12-05）：編號偏移猜測探測。結論：JP±5 窗口 30 款中 16 款 0 命中、8 款多命中，偏移猜測不可用。
// 一次性探測：以已知 JP DLC NSUID 為錨點，探 KR 價格 API 在 JP-5..JP+5
// 窗口內是否有 onsale 命中，以及 KRW 價與 JPY 價是否吻合。
// 目的：驗證「用編號偏移猜 KR DLC 編號」是否可用作配對依據。
import { readFileSync } from 'node:fs';

const PRICE_API = 'https://api.ec.nintendo.com/v1/price';
const UA = 'shawn-game-studio/1.0 (kr-dlc offset probe)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchBatch(country, ids, lang = 'en') {
  for (let a = 0; a < 5; a++) {
    try {
      const res = await fetch(`${PRICE_API}?country=${country}&ids=${ids.join(',')}&lang=${lang}`, {
        headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000),
      });
      if (res.status === 429 || res.status === 403) { await sleep(20000 * (a + 1)); continue; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) { await sleep(1500 * (a + 1)); }
  }
  throw new Error('fetch 失敗');
}

const patch = JSON.parse(readFileSync('/home/hatch/workspace/switch-price-site/data/dlc-coverage-patch-20261126.json', 'utf8'));
const games = Object.entries(patch.games)
  .filter(([, g]) => g.regionIds?.JP && g.prices?.some((p) => p.country === 'JP'))
  .slice(0, 30);

console.log('樣本 DLC 數：', games.length);
const probes = [];
for (const [slug, g] of games) {
  const jp = Number(g.regionIds.JP);
  const jpPrice = g.prices.find((p) => p.country === 'JP');
  for (let d = -5; d <= 5; d++) probes.push({ slug, jp: g.regionIds.JP, off: d, nsuid: String(jp + d), jpRegular: jpPrice.regularRaw });
}
// 依 nsuid 去重後分批查 KR
const uniq = [...new Map(probes.map((p) => [p.nsuid, p])).values()];
const krStatus = new Map();
for (let i = 0; i < uniq.length; i += 50) {
  const data = await fetchBatch('KR', uniq.slice(i, i + 50).map((p) => p.nsuid));
  for (const p of data.prices ?? []) krStatus.set(String(p.title_id ?? p.nsuid), p);
  await sleep(400);
}
let hit0 = 0, hit1 = 0, hitMulti = 0;
for (const [slug, g] of games) {
  const jp = Number(g.regionIds.JP);
  const hits = [];
  for (let d = -5; d <= 5; d++) {
    const p = krStatus.get(String(jp + d));
    if (p && p.sales_status === 'onsale') {
      hits.push({ off: d, nsuid: String(jp + d), krw: p.regular_price?.raw_value, krwDisc: p.discount_price?.raw_value });
    }
  }
  const jpPrice = g.prices.find((p) => p.country === 'JP').regularRaw;
  if (hits.length === 0) hit0++;
  else if (hits.length === 1) hit1++;
  else hitMulti++;
  console.log(`${slug} JP=${g.regionIds.JP} ¥${jpPrice} → KR 窗口命中 ${hits.length}：${JSON.stringify(hits)}`);
}
console.log(`\n總計 30 款：0 命中 ${hit0} 款、恰 1 命中 ${hit1} 款、多命中 ${hitMulti} 款`);
console.log('（即使恰 1 命中也無法確認身份：相鄰編號常是同一遊戲的另一款 DLC／同價位兄弟品，價格 API 不回標題）');
