// 任一區超過 36 小時沒有新價格就失敗，GitHub 會寄信通知
const { SUPABASE_URL: url, SUPABASE_ANON_KEY: key } = process.env;
if (!url || !key) throw new Error("缺少 SUPABASE_URL 或 SUPABASE_ANON_KEY");
let failed = false;
for (const c of ["TW", "HK", "JP", "US"]) {
  const res = await fetch(
    `${url}/rest/v1/prices?select=updated_at&country=eq.${c}&order=updated_at.desc.nullslast&limit=1`,
    { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(30000) }
  );
  const last = res.ok ? (await res.json())[0]?.updated_at : null;
  const hours = last ? (Date.now() - Date.parse(last)) / 3600000 : Infinity;
  console.log(c, res.status, last);
  if (!(hours <= 36)) failed = true;
}
if (failed) process.exit(1);
