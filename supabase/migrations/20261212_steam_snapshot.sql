-- Steam snapshot 持久化（2026-12-12）：/steam 6 小時窗 snapshot write-through，
-- 更新失敗時讀上一窗 stale 資料；Cloudflare 備用站也可直接讀這份 payload。
-- RLS：公開讀、anon 不可寫；寫入只走 server service role。
create table if not exists public.steam_snapshot (
  id integer primary key,
  payload jsonb not null,
  window_start timestamptz not null,
  fetched_at timestamptz not null,
  updated_at timestamptz not null default now()
);
alter table public.steam_snapshot enable row level security;
drop policy if exists "steam_snapshot public read" on public.steam_snapshot;
create policy "steam_snapshot public read"
  on public.steam_snapshot for select to anon, authenticated using (true);
revoke insert, update, delete on public.steam_snapshot from anon, authenticated;
grant select on public.steam_snapshot to anon, authenticated;
