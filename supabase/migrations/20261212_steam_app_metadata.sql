-- Steam metadata 持久快取（2026-12-12 /steam 獨立頁）
-- 以 appid 為鍵保存類型／玩家模式／語言／評論摘要／折扣截止日，
-- 來源 Steam IStoreBrowseService/GetItems 批次 API（見 lib/steam-metadata.ts）。
-- 程式在表未建時會 graceful degrade（只用 Next Data Cache＋即時批次抓），
-- 這支 SQL 跑完後才會開始 write-through 持久化，之後清單變動不用重抓全部。
-- RLS：公開讀（anon/authenticated 可 select），anon 不可寫；
-- 寫入只走 server service role（繞過 RLS）。

create table if not exists public.steam_app_metadata (
  appid bigint primary key,
  genre_keys text[] not null default '{}',
  category_ids integer[] not null default '{}',
  player_modes jsonb,
  has_traditional_chinese boolean not null default false,
  has_simplified_chinese boolean not null default false,
  language_known boolean not null default false,
  review_label text,
  review_positive_pct integer,
  review_total integer,
  sale_ends_at timestamptz,
  status text not null default 'ok',
  failure_count integer not null default 0,
  last_error text,
  fetched_at timestamptz not null default now(),
  next_retry_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists steam_app_metadata_fetched_at_idx
  on public.steam_app_metadata (fetched_at);

alter table public.steam_app_metadata enable row level security;

drop policy if exists "steam_app_metadata public read" on public.steam_app_metadata;
create policy "steam_app_metadata public read"
  on public.steam_app_metadata
  for select
  to anon, authenticated
  using (true);

-- 不建 insert/update/delete policy：anon 與 authenticated 都不能寫，
-- 只有 service role（server 端 lib/steam-metadata.ts／同步腳本）能寫。
revoke insert, update, delete on public.steam_app_metadata from anon, authenticated;
grant select on public.steam_app_metadata to anon, authenticated;
