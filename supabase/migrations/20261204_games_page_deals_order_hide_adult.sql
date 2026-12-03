-- ============================================================================
-- 可見國家「特價優先」排序 RPC：games_page_deals_order（加成人過濾）
-- 檔案：supabase/migrations/20261204_games_page_deals_order_hide_adult.sql
-- 變更（2026-12-04，shawn 的決定：色情遊戲預設不顯示）：
--   新增 p_hide_adult boolean 參數（預設 false＝顯示，程式碼傳 true
--   時擋掉色情遊戲）。關鍵字與 lib/adult-filter.ts 的 PORN_TITLE_RE
--   同一份（標題關鍵字比對；DB 沒有年齡分級欄位，標題乾淨的色情遊戲
--   擋不到，例如 Hidden Pleasure）。故意不含 `18+`——「Nintendo 64™ –
--   Nintendo Classics 18+」是 NSO 的 18+ 專區 App，不是色情遊戲。
--   暴力 18+（GTA、惡靈古堡等）不受影響。
-- 套用方式：Supabase Dashboard → SQL Editor 貼上整個檔案執行；
--           可重複執行（先 DROP 舊的 11 參數簽名，再 CREATE 新的 12 參數
--           簽名；CREATE OR REPLACE 只會取代相同簽名，舊簽名會殘留成
--           另一個 overload，所以這裡先 DROP）。
-- 部署順序：程式碼可先部署——函式還沒更新時，程式碼帶 p_hide_adult
--           打 RPC 會報 PGRST202（函式簽名對不上），fetchDealsOrderIds
--           會自動退回既有的 view 全域排序，view 那條路也在
--           buildFilteredGamesQuery 過濾，套用前後都不會漏色情遊戲；
--           套用此 migration 後 RPC 排序自動生效，不需重部署。
-- 注意：函式需 GRANT EXECUTE 給 anon, authenticated，否則公開牆打不到。
-- ============================================================================

drop function if exists public.games_page_deals_order(
  text[], boolean, text, text, text, int, boolean, uuid[], uuid[], int, int
);

create or replace function public.games_page_deals_order(
  p_countries text[] default null,
  p_require_visible_price boolean default true,
  p_q text default null,
  p_platform text default null,
  p_product_type text default null,
  p_demo int default null,
  p_only_sale boolean default false,
  p_mine_ids uuid[] default null,
  p_exclude_ids uuid[] default null,
  p_page int default 1,
  p_page_size int default 18,
  p_hide_adult boolean default false
)
returns table (ids jsonb, total_count bigint)
language sql
stable
security invoker
as $$
  with vis_prices as (
    -- 每款遊戲在「可見國家」的價格彙總（p_countries 為 NULL／空 = 全部國家）。
    select
      p.game_id,
      bool_or(
        p.verified is not false
        and p.discount_pct > 0
        and (p.sale_end is null or p.sale_end >= now())
      ) as vis_has_sale,
      min(p.sale_end) filter (
        where p.verified is not false
          and p.discount_pct > 0
          and p.sale_end >= now()
      ) as vis_min_sale_end,
      min(p.price_twd) filter (
        where p.verified is not false
      ) as vis_cheapest_twd
    from public.prices p
    where p_countries is null
       or cardinality(p_countries) = 0
       or p.country = any (p_countries)
    group by p.game_id
  ),
  candidates as (
    select
      g.id,
      g.title_zh,
      coalesce(vp.vis_has_sale, false) as vis_has_sale,
      vp.vis_min_sale_end,
      vp.vis_cheapest_twd
    from public.games g
    left join vis_prices vp on vp.game_id = g.id
    where g.is_unnamed = false
      -- 國家篩選：遊戲在可見國家有價（p_require_visible_price=false 時
      -- 不篩，例如只看我的收藏——那是使用者自己的清單）。
      and (
        not p_require_visible_price
        or p_countries is null
        or cardinality(p_countries) = 0
        or vp.game_id is not null
      )
      -- 搜尋：p_q 由呼叫端清理過（% _ \ 已跳脫），比照 PostgREST ilike。
      and (
        p_q is null or p_q = ''
        or g.title_zh ilike '%' || p_q || '%' escape '\'
        or g.title_en ilike '%' || p_q || '%' escape '\'
      )
      and (p_platform is null or g.platform = p_platform)
      -- 商品類型：'game' 含 product_type 為 NULL 的舊資料（與既有邏輯一致）。
      and (
        p_product_type is null or p_product_type = 'all'
        or (p_product_type = 'game' and (g.product_type = 'game' or g.product_type is null))
        or (p_product_type <> 'game' and p_product_type <> 'all' and g.product_type = p_product_type)
      )
      and (p_demo is null or g.has_demo = p_demo)
      and (p_mine_ids is null or g.id = any (p_mine_ids))
      -- 成人過濾（2026-12-04）：p_hide_adult=true 時擋掉色情標題。
      -- !~* 是 Postgres 不分大小寫「不符合正則」；pattern 與
      -- lib/adult-filter.ts 的 PORN_TITLE_RE 同一份（不含 18+）。
      -- coalesce 防 NULL：NULL !~* 會是 NULL、整列被排除，標題
      -- 為空的遊戲會無辜消失（目前 DB 沒有 NULL 標題，純防禦）。
      and (
        not p_hide_adult
        or (
          coalesce(g.title_zh, '') !~* '(?:hentai|eroge|\bero\b|\bsex\b|\bsexy\b|porn|\br18\b|r-18|18禁|ecchi|\boppai\b|\bntr\b|futanari|ahegao|\berotic\b|\blewd\b|\bnude\b|nudity|\bstrip\b|エロ|色情|成人|情色|裸體|全裸|脫衣|巨乳|爆乳|調教|凌辱|痴漢|淫|援交|媚藥|性愛|做愛|露骨)'
          and coalesce(g.title_en, '') !~* '(?:hentai|eroge|\bero\b|\bsex\b|\bsexy\b|porn|\br18\b|r-18|18禁|ecchi|\boppai\b|\bntr\b|futanari|ahegao|\berotic\b|\blewd\b|\bnude\b|nudity|\bstrip\b|エロ|色情|成人|情色|裸體|全裸|脫衣|巨乳|爆乳|調教|凌辱|痴漢|淫|援交|媚藥|性愛|做愛|露骨)'
        )
      )
  ),
  ordered as (
    -- 排序：特價先、結束時間近→遠、最低價低→高、中文名、id。
    -- total_count 是不過濾已購買的總數；excluded 只影響當頁名單。
    select
      c.id,
      (p_exclude_ids is not null
        and cardinality(p_exclude_ids) > 0
        and c.id = any (p_exclude_ids)) as excluded,
      row_number() over (
        order by c.vis_has_sale desc,
                 c.vis_min_sale_end asc nulls last,
                 c.vis_cheapest_twd asc nulls last,
                 c.title_zh asc,
                 c.id asc
      ) as rn_all,
      count(*) over () as total_count
    from candidates c
    where (not p_only_sale or c.vis_has_sale)
  ),
  kept as (
    select id, row_number() over (order by rn_all) as rn
    from ordered
    where not excluded
  )
  select
    coalesce(
      (select jsonb_agg(id order by rn)
         from kept
        where rn > (greatest(p_page, 1) - 1) * greatest(p_page_size, 1)
          and rn <= greatest(p_page, 1) * greatest(p_page_size, 1)),
      '[]'::jsonb
    ) as ids,
    coalesce((select max(total_count) from ordered), 0) as total_count;
$$;

grant execute on function public.games_page_deals_order(
  text[], boolean, text, text, text, int, boolean, uuid[], uuid[], int, int, boolean
) to anon, authenticated;
