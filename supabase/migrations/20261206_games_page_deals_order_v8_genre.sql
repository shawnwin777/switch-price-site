-- ============================================================================
-- 可見國家「特價優先」排序 RPC：games_page_deals_order（類型篩選 v8）
-- 檔案：supabase/migrations/20261206_games_page_deals_order_v8_genre.sql
-- 變更（2026-12-06，牆面「類型」篩選 ?genre=＋類型款數）：
--   v7 基礎上加第 16 個參數 p_genre text（預設 null＝不過濾）：
--   有值時只列 genre 含該分類的遊戲。genre 是歸一化後的繁中逗號串
--   （見 lib/genre.ts，照 GENRE_ORDER 排序、例："動作,冒險"），
--   沒有任何一個分類是另一個分類的子字串，所以 p_genre =
--   any(string_to_array(g.genre, ',')) 就等於「含該分類」，
--   不需要 ilike（也避開分類名含 % 或 _ 的注入風險；呼叫端對照
--   GENRE_ORDER 驗證過）。其餘與 v7 完全一致（人數篩選、語言篩選、
--   新上市篩選、成人過濾仍用 games.is_porn 生成欄位；GTA 縮寫對照、
--   title_ja 搜尋不變）。
--   簽名從 15 參數變成 16 參數，先 DROP 舊的 15 參數版再 CREATE，
--   否則兩個版本並存、PostgREST 會報函式不明確。
--   另加 genre_counts(p_countries, p_hide_adult)：各類型款數（牆面
--   「類型」chips 的數字用）——genre 逗號串拆開計數，PostgREST 沒
--   辦法做 string_to_array＋unnest 的分組統計。計數範圍跟牆面一致：
--   未具名排除、可見國家有價（跟排序 RPC 同一條 vis_prices 規則）、
--   色情遊戲預設隱藏；不套用平台／搜尋／人數／語言等其他篩選
--   （跟首頁快捷卡一樣是全域數字）。
-- 套用方式：Supabase Dashboard → SQL Editor 貼上整個檔案執行。
--   不用先跑 v7：這個檔案 DROP 的是 v7 簽名（IF EXISTS，沒套用過也
--   沒差），CREATE 的 v8 已包含 v7 的新上市篩選邏輯，單獨跑 v8 就完整。
--   但若已跑過 v7，v8 要在 v7 之後跑（順序：v7 → v8，或只跑 v8）。
--   v6 絕對不要跑（v7 已含 v6 邏輯且 DROP 了 14 參數簽名；跑 v6
--   會把 14 參數版加回來）。
-- 部署順序：程式碼（lib/data.ts 只在 ?genre= 開啟時傳 p_genre）先
--   上線也沒關係——DB 還在 v7 時此呼叫會報錯、程式自動退回 view 排序，
--   view 那條路也在 buildFilteredGamesQuery 過濾類型，套用前後篩選
--   都不會漏、首頁不會 500；跑完 v8 後預設「特價優先」排序也走類型篩選。
--   沒開類型時程式不傳這個參數，牆面預設查詢完全不受影響。
--   genre_counts 也是同理：v8 沒套用前 RPC 不存在，牆面不顯示
--   「類型」篩選列（類型值也還沒回填歸一化，篩了也對不上）。
--   跑完 v8 後再跑 genre-backfill-20261206-* 的 UPDATE 檔（類型回填），
--   類型列才會有數字、篩選才有內容。
-- 注意：函式需 GRANT EXECUTE 給 anon, authenticated，否則公開牆打不到。
-- ============================================================================

drop function if exists public.games_page_deals_order(
  text[], boolean, text, text, text, int, boolean, uuid[], uuid[], int, int, boolean, int, int, boolean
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
  p_lang int default null,
  p_new_release boolean default false,
  p_genre text default null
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
      -- 新上市篩選（2026-12-06 v7）：release_date 在最近 30 天內
      -- （含今天，台北日期）；未來上市不算。語意與 lib/deals-carousel.ts
      -- 的 isNewRelease 完全一致（diffDays 0..30）。台北日期用
      -- (now() at time zone 'Asia/Taipei')::date，不能用 current_date——
      -- Supabase 資料庫時區是 UTC，會差一天。
      and (not p_new_release or (
        g.release_date >= ((now() at time zone 'Asia/Taipei')::date - 30)
        and g.release_date <= (now() at time zone 'Asia/Taipei')::date
      ))
      -- 類型篩選（2026-12-06 v8）：genre 是歸一化後的繁中逗號串
      -- （見 lib/genre.ts，照 GENRE_ORDER 排序），沒有任何一個分類
      -- 是另一個分類的子字串，所以 = any(string_to_array(...)) 就
      -- 等於「含該分類」。沒類型資料的遊戲不出現。
      and (p_genre is null or p_genre = any(string_to_array(g.genre, ',')))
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
  text[], boolean, text, text, text, int, boolean, uuid[], uuid[], int, int, boolean, int, int, boolean, text
) to anon, authenticated;

-- ============================================================================
-- 各類型款數 genre_counts（牆面「類型」chips 的數字用，2026-12-06）
-- ============================================================================

create or replace function public.genre_counts(
  p_countries text[] default null,
  p_hide_adult boolean default false
)
returns table (genre text, count bigint)
language sql
stable
security invoker
as $$
  with vis_prices as (
    -- 在「可見國家」有價格的遊戲（p_countries 為 NULL／空 = 全部國家）。
    -- 只取 game_id 存在與否，跟排序 RPC 的國家篩選同一條規則。
    select p.game_id
    from public.prices p
    where p_countries is null
       or cardinality(p_countries) = 0
       or p.country = any (p_countries)
    group by p.game_id
  ),
  candidates as (
    select g.genre
    from public.games g
    left join vis_prices vp on vp.game_id = g.id
    where g.is_unnamed = false
      and g.genre is not null
      and (
        p_countries is null
        or cardinality(p_countries) = 0
        or vp.game_id is not null
      )
      and (not p_hide_adult or g.is_porn = false)
  )
  select seg.genre, count(*)::bigint as count
  from candidates c, lateral unnest(string_to_array(c.genre, ',')) as seg(genre)
  group by seg.genre
  order by seg.genre;
$$;

grant execute on function public.genre_counts(
  text[], boolean
) to anon, authenticated;
