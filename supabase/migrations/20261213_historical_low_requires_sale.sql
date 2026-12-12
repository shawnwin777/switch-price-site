drop view if exists public.games_with_price_stats;

create view public.games_with_price_stats
with (security_invoker = true) as
select
  g.*,
  (select min(p.price_twd)
     from public.prices p
    where p.game_id = g.id) as cheapest_twd,
  (select max(p.discount_pct)
     from public.prices p
    where p.game_id = g.id) as max_discount_pct,
  exists (select 1
            from public.prices p
           where p.game_id = g.id
             and p.discount_pct > 0) as has_sale,
  (select min(p.sale_end)
     from public.prices p
    where p.game_id = g.id
      and p.discount_pct > 0
      and p.sale_end >= now()) as min_sale_end,
  (select coalesce(array_agg(distinct p.country), '{}'::text[])
     from public.prices p
    where p.game_id = g.id) as price_country_list,
  (select p.country
     from public.prices p
    where p.game_id = g.id
      and p.price_twd is not null
    order by p.price_twd asc, p.country asc
    limit 1) as cheapest_country,
  -- 目前最低價 = 歷史低價（比值正好 = 1）。任一邊 NULL 時為 false，
  -- 這樣 .eq("is_at_historical_low", true) 只會抓到真正符合的列。
  (case
     when g.historical_low_twd is not null
       and (select min(p.price_twd)
              from public.prices p
             where p.game_id = g.id) = g.historical_low_twd
       -- 最低價的那一國必須正在打折
       and coalesce((select p.discount_pct from public.prices p
                      where p.game_id = g.id and p.price_twd is not null
                      order by p.price_twd, p.discount_pct desc nulls last limit 1), 0) > 0
     then true
     else false
   end) as is_at_historical_low,
  -- 目前最低價接近歷史低價：比值 1 < 最低價／歷史低價 <= 1.1。
  -- 歷史低價為 0／NULL、或尚無價格時為 false。
  (case
     when g.historical_low_twd is not null
       and g.historical_low_twd > 0
       and (select min(p.price_twd)
              from public.prices p
             where p.game_id = g.id) is not null
       and (select min(p.price_twd)
              from public.prices p
             where p.game_id = g.id) > g.historical_low_twd
       and (select min(p.price_twd)
              from public.prices p
             where p.game_id = g.id)::numeric <= g.historical_low_twd * 1.1
     then true
     else false
   end) as is_near_historical_low,
  -- 比值本身（最低價 ÷ 歷史低價）：排序與「比歷史低貴 X%」顯示用。
  -- 歷史低價為 0／NULL、或尚無價格時為 NULL。
  (case
     when g.historical_low_twd is not null
       and g.historical_low_twd > 0
       and (select min(p.price_twd)
              from public.prices p
             where p.game_id = g.id) is not null
     then (select min(p.price_twd)
             from public.prices p
            where p.game_id = g.id)::numeric / g.historical_low_twd
     else null
   end) as near_low_ratio
from public.games g;
