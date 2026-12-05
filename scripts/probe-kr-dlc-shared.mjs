// 韓國 DLC 補齊調查（2026-12-05）：共用編號探測。結論：TW/JP DLC 編號在 KR 全數 not_found，DLC 編號完全分區。
// 一次性探測：TW DLC／組合包 NSUID（scan-TW-ext3 7005 區＋ext2 7007 區）
// 與已配對 DLC 的 JP NSUID，是否在 KR 價格 API 查得到價（共用編號？）。
// 若有 onsale＝同一編號在 KR 在售＝可確定的配對；若全 not_found＝
// DLC 編號完全分區，KR 必須另尋標題來源。
import { readFileSync } from 'node:fs';

const PRICE_API = 'https://api.ec.nintendo.com/v1/price';
const UA = 'shawn-game-studio/1.0 (kr-dlc probe)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchBatch(ids) {
  for (let a = 0; a < 5; a++) {
    try {
      const res = await fetch(`${PRICE_API}?country=KR&ids=${ids.join(',')}&lang=en`, {
        headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000),
      });
      if (res.status === 429 || res.status === 403) { await sleep(20000 * (a + 1)); continue; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) { await sleep(1500 * (a + 1)); }
  }
  throw new Error('fetch 失敗');
}

async function probe(label, ids) {
  const counts = { onsale: 0, sales_termination: 0, preorder: 0, not_found: 0, other: 0 };
  const hits = [];
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    const data = await fetchBatch(batch);
    for (const p of data.prices ?? []) {
      const st = p.sales_status ?? 'other';
      counts[st] = (counts[st] ?? 0) + 1;
      if (st === 'onsale' || st === 'preorder') hits.push({ nsuid: p.title_id ?? p.nsuid, st, price: p.regular_price?.raw_value });
    }
    if ((i / 50) % 20 === 0) console.log(`[${label}] ${i}/${ids.length}…`);
    await sleep(400);
  }
  console.log(`\n[${label}] 總數 ${ids.length} →`, JSON.stringify(counts));
  console.log(`[${label}] 非 not_found：`, JSON.stringify(hits.slice(0, 30), null, 1));
  return hits;
}

const twExt3 = JSON.parse(readFileSync('/home/hatch/workspace/switch-price-site/data/.cache/scan-TW-ext3.json', 'utf8'));
const twExt2 = JSON.parse(readFileSync('/home/hatch/workspace/switch-price-site/data/.cache/scan-TW-ext2.json', 'utf8'));
const patch = JSON.parse(readFileSync('/home/hatch/workspace/switch-price-site/data/dlc-coverage-patch-20261126.json', 'utf8'));

const twDlcIds = [...Object.keys(twExt3.results ?? {}), ...Object.keys(twExt2.results ?? {})];
console.log('TW DLC/組合包 NSUID 總數：', twDlcIds.length);
await probe('TW-DLC-vs-KR', twDlcIds);

const jpIds = [...new Set(Object.values(patch.games).map((g) => g.regionIds?.JP).filter(Boolean))];
console.log('\n已配對 DLC 的 JP NSUID 總數：', jpIds.length);
await probe('JP-DLC-vs-KR', jpIds);
console.log('\n完成');
