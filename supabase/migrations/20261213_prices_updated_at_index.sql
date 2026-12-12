-- 讓「價格最後更新時間」查詢走索引
create index if not exists prices_updated_at_idx on public.prices (updated_at desc nulls last);
