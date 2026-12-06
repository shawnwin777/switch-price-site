-- ============================================================================
-- 可見國家「特價優先」排序 RPC：games_page_deals_order（語言篩選 v6）
-- 檔案：supabase/migrations/20261206_games_page_deals_order_v6_lang.sql
-- 變更（2026-12-06，牆面「語言」篩選）：
--   v5 基礎上加第 14 個參數 p_lang int（預設 NULL＝不過濾）：
--   1=繁體中文（has_chinese_trad=true）、2=簡體中文
--   （has_chinese_simp=true）。兩個是分開的選項，不再只有一個「有中文」。
--   其餘與 v5 完全一致（人數篩選、成人過濾仍用 games.is_porn 生成欄位；
--   GTA 縮寫對照、title_ja 搜尋不變）。
--   簽名從 13 參數變成 14 參數，先 DROP 舊的 13 參數版再 CREATE，
--   否則兩個版本並存、PostgREST 會報函式不明確。
-- 套用方式：Supabase Dashboard → SQL Editor 貼上整個檔案執行。
-- 部署順序：程式碼（lib/data.ts 傳 p_lang）先上線也沒關係——
--   DB 還在 v5 時此呼叫會報錯、程式自動退回 view 排序，view 那條路
--   也在 buildFilteredGamesQuery 過濾語言，套用前後篩選都不會漏、
--   首頁不會 500；跑完 v6 後預設「特價優先」排序也走語言篩選。
-- 注意：函式需 GRANT EXECUTE 給 anon, authenticated，否則公開牆打不到。
-- ============================================================================

drop function if exists public.games_page_deals_order(
  text[], boolean, text, text, text, int, boolean, uuid[], uuid[], int, int, boolean, int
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
  p_hide_adult boolean default false,
  p_players int default null,
  p_lang int default null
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
      -- title_ja 也比對（2026-12-04 title_ja 進搜尋，牆面 view 那條路
      -- 已加，這裡同步，兩邊一致）。
      -- GTA 縮寫對照（2026-12-04）：查 GTA 也要找到 Grand Theft Auto
      -- 三部曲（標題不含 GTA）；只加展開、不改標題資料。
      and (
        p_q is null or p_q = ''
        or g.title_zh ilike '%' || p_q || '%' escape '\'
        or g.title_en ilike '%' || p_q || '%' escape '\'
        or g.title_ja ilike '%' || p_q || '%' escape '\'
        or (p_q ilike '%gta%' escape '\' and (
          g.title_zh ilike '%grand theft auto%' escape '\'
          or g.title_en ilike '%grand theft auto%' escape '\'
          or g.title_ja ilike '%grand theft auto%' escape '\'
        ))
      )
      and (p_platform is null or g.platform = p_platform)
      -- 商品類型：'game' 含 product_type 為 NULL 的舊資料（與既有邏輯一致）。
      and (
        p_product_type is null or p_product_type = 'all'
        or (p_product_type = 'game' and (g.product_type = 'game' or g.product_type is null))
        or (p_product_type <> 'game' and p_product_type <> 'all' and g.product_type = p_product_type)
      )
      and (p_demo is null or g.has_demo = p_demo)
      -- 人數篩選（2026-12-05 v5）：三段人數的最大值
      -- GREATEST(單機, 鄰近主機, 線上)；NULL 段先 COALESCE 成 0，
      -- 否則 GREATEST 遇 NULL 整體回 NULL。三段全 NULL 時最大值為 0，
      -- 當作「沒有人數資料」，between 1 and … 把它擋掉。
      -- 編碼（lib/data.ts PlayersFilter）：1=1人（max=1）、2=1~2人
      -- （1<=max<=2）、4=1~4人（1<=max<=4）、5=4人以上（max>=4）。
      and (p_players is null or
        case p_players
          when 1 then greatest(coalesce(g.players_local_max, 0), coalesce(g.players_system_max, 0), coalesce(g.players_online_max, 0)) = 1
          when 2 then greatest(coalesce(g.players_local_max, 0), coalesce(g.players_system_max, 0), coalesce(g.players_online_max, 0)) between 1 and 2
          when 4 then greatest(coalesce(g.players_local_max, 0), coalesce(g.players_system_max, 0), coalesce(g.players_online_max, 0)) between 1 and 4
          when 5 then greatest(coalesce(g.players_local_max, 0), coalesce(g.players_system_max, 0), coalesce(g.players_online_max, 0)) >= 4
          else true
        end)
      -- 語言篩選（2026-12-06 v6）：1=繁體中文、2=簡體中文。
      -- 沒資料（兩欄都是 NULL／false）的遊戲不出現。
      and (p_lang is null or
        case p_lang
          when 1 then g.has_chinese_trad is true
          when 2 then g.has_chinese_simp is true
          else true
        end)
      and (p_mine_ids is null or g.id = any (p_mine_ids))
      -- 成人過濾（2026-12-04 v3）：p_hide_adult=true 時擋掉色情標題。
      -- v2 在此處內聯 239 項 pattern 用 !~* 對每列 title_zh＋title_en
      -- 各算一次，實測 p_hide_adult=false 1.9 秒、true 直接 statement
      -- timeout（57014）。v3 改用 games.is_porn 生成欄位（同一份
      -- pattern，寫入時算好存著），查詢只做布林比對。is_porn 是
      -- GENERATED ALWAYS ... STORED，永不為 NULL。
      and (not p_hide_adult or g.is_porn = false)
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
  text[], boolean, text, text, text, int, boolean, uuid[], uuid[], int, int, boolean, int, int
) to anon, authenticated;
