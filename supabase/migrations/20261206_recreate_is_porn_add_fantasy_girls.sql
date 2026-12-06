-- ============================================================================
-- games.is_porn 生成欄位重建（成人過濾 pattern 新增 fantasy girls，2026-12-06）
-- 檔案：supabase/migrations/20261206_recreate_is_porn_add_fantasy_girls.sql
-- 背景：2026-12-03 上市的 Dark Fantasy Girls（17Studio 性感拼圖）漏網，
--   出現在 /new-releases 與牆面。標題沒命中舊 pattern（girls 裸詞故意不加、
--   dark fantasy／fantasy desire 都對不上）。新增 `fantasy girls` 後全 DB
--   只命中 2 列——Hentai Fantasy Girls（已被 hentai 擋）＋Dark Fantasy Girls，
--   0 誤判（node 實測 13 組對照全過：換裝問答／真人戀愛 FMV／DONGDA／
--   Dark Fantasy 拼圖三款／River City Girls／DOA 皆不命中）。
--   同批調查不擋的：アイテムきせかえ！ハッピーストーリー（IARC 3+ 兒童向換裝問答）、
--   生まれ変わっても、まだ私にデートしろって言うの？（IARC 12+ 純戀愛 FMV）、
--   DONGDA Gangster（ESRB M 黑幫 FMV 劇情片，暴力不受成人過濾影響）。
-- 為什麼要 DROP＋重建這麼多東西：生成欄位的運算式不能 ALTER，只能 DROP COLUMN
--   再 ADD；但 games_with_price_stats view（g.* 展開含 is_porn）與
--   games_page_deals_order v7（本體參照 g.is_porn）都依賴 is_porn 欄位，
--   直接 DROP COLUMN 會被擋下，所以先 DROP view＋function，換完欄位再原樣重建。
--   view 定義與 20261205_recreate_price_stats_view_add_is_porn.sql 逐字一致；
--   function 定義與 20261206_games_page_deals_order_v7_new_release.sql 逐字一致
--   （15 參數 v7，含 p_lang＋p_new_release；GRANT 一併重建）。
--   執行時短暫鎖 games 表（52k 列，數秒）＋牆面 RPC／view 短暫不可用，屬正常。
-- 套用方式：Supabase Dashboard → SQL Editor 貼上整個檔案執行。
-- 部署順序：程式碼（lib/adult-filter.ts）已先上線；跑完此檔後 DB 欄位才翻轉，
--   跑完即生效，不需再推程式碼。
-- 驗證：跑完先執行
--     select count(*) from public.games where is_porn = true;
--   預期比跑之前 +1（只有 Dark Fantasy Girls 新增；Hentai Fantasy Girls 早就是 true）。
--   再抽查：
--     select title_zh, is_porn from public.games where title_zh = 'Dark Fantasy Girls';
--   應為 true；另查換裝／戀愛 FMV／DONGDA 三款應為 false。
-- ============================================================================

drop view if exists public.games_with_price_stats;

drop function if exists public.games_page_deals_order(
  text[], boolean, text, text, text, int, boolean, uuid[], uuid[], int, int, boolean, int, int, boolean
);

alter table public.games drop column if exists is_porn;

alter table public.games
  add column if not exists is_porn boolean
  generated always as (
    coalesce(title_zh ~* '(?:hentai|eroge|\yero\y|\ysex\w*|porn|\yr18\y|r-18|18禁|ecchi|\yoppai\y|\yntr\y|futanari|ahegao|\yerotic\y|\ylewd\y|\ynude\y|nudity|\ystrip\y|エロ|色情|成人|情色|裸體|全裸|脫衣|巨乳|爆乳|調教|凌辱|痴漢|淫|援交|媚藥|性愛|做愛|露骨|hidden pleasure|photo girls|puzzle girls|puzzle boys|puzzle x|fashion girls|bad girls|good girls|triple trouble|bikini match|bikini beach|hidden girls|beach girls|panty|dirty little puzzle|call of beauty|real girls?|anime codex|match girls|temptation|seduction|seductive|harem|yandere|love island|cheerleader|anime girls|naughty neko|naughty school|naughty housewives|forbidden desire|fantasy desire|fantasy girls|dark passion|passion puzzle|passion fruits|love chat|yummy girls?|sugoi girls|yabai girls|kawaii girls|pretty girls|りっく☆じあ[～〜]す|ホッピングガールこはね|hospital romance|maid-sama|youtuber boys|youtuber girls|女神たちの恋物語|princess date diaries|garden of the greek god|how to steal your best friend''s girlfriend|sky love|dino evolution|aphrodite evolve|kaiju girls|kaiju boys|incubus hearts|succubus hearts|pixel hunters|anime feet|vampire girls|vampire boys|cats vs internet|villain boys|villain girls|mom crush|sugar daddy crush|my pet seduced me|the arcana|rainbow romance|pool party girls|pool party boys|furry pride paradise|furry girls paradise|bug error 404|spa massage girls|spa massage boys|dangerous superheroes after dark|gods of olympus|goddesses of olympus|geisha''s heart|farm love legend|anime school love|soft coven|four bloods academy|horror love|anime boys|神々の恋物語|カボチャ|フォトパズル|ボクがメイド|だらだら彼女|モン娘|コスプレ美女|ぶん殴れ|気になるあの子|気になるあの人|照片拼圖|寫真拼圖|約會拼圖|waifu|幻角ガールズ|メディカルガールズ|スーチーパイ|モンタージュパズル|蒙太奇拼圖|メロメロ|おきがえパズル|セクシー美女|性感美女|水着美女|泳裝美女|美女ol|美女穿搭檢查|美女コーデチェック|アジア美女パズル|亞洲美女拼圖|美女のアクアパークパズル|美女水上樂園拼圖|ドキドキの瞬間|灼夏のプールサイド|けもみみ間違い探し|獸耳娘|きゅんかわメイドパズル|魅惑の生活パズル|ごほうび間違い探し|魔物娘的 ?魅惑|慵懶女友|魅惑生活|紳士拼圖|心動超萌女僕拼圖|cosplay女友|角色扮演美女|濕身型男|爆肌獸人|アオハル！ヒロイン|ドs上司|心動寫真|寫真記憶|美少女スナップ|beauties unveiled|ドキドキショット|夢幻美女|癒し系美女|湯けむり美女|溫泉美女|リゾート美女|黒髪美女|黑髮美女|和美女一起|美女と一緒にフィットネス|キレイなお姉さん|snapshot girls|となりに彼女のいる幸せ|beach volleyball girls|beach volleyball boys|ビーチバレーガールズ|アイドル麻雀|shirogane maid club|どきどきメイド部|年上お姉さんの恋愛トレーニング|elder sister''s love training|ビーチガールズ|ラブリー間違い探し|mommy''s warm hot spring|ぽかぽかママ恋温泉|poolside girls kiss|poolside boys kiss|プールサイド美少女キス|プールサイド美少年キス|demons and mistresses|美少女脳トレ|青澀時光！女主角找不同|メイドさんのいる暮らし|眼鏡娘|お姉さんが食べたい|イケない彼女|イキすぎ|人妻jk|お姉さんを独り占め|beach boys|ビーチボーイズ|ビーチ・ボーイズ|girlfriend''s betrayal|背信カノジョ|blackberry honey|制服男子パズル|制服型男拼圖|お色気|ドキドキサプライズ|誘惑：ある僧|オフィスの誘惑|アニメ ガールズ|熱帶之眼|メイドガールズ|美人ol|妄想デートコーデパズル|男生的我變成女僕|ニンジャガールズ|saeko: giantess dating sim|phuket paradise|まもっこ|スーパーリアル麻雀)' or title_en ~* '(?:hentai|eroge|\yero\y|\ysex\w*|porn|\yr18\y|r-18|18禁|ecchi|\yoppai\y|\yntr\y|futanari|ahegao|\yerotic\y|\ylewd\y|\ynude\y|nudity|\ystrip\y|エロ|色情|成人|情色|裸體|全裸|脫衣|巨乳|爆乳|調教|凌辱|痴漢|淫|援交|媚藥|性愛|做愛|露骨|hidden pleasure|photo girls|puzzle girls|puzzle boys|puzzle x|fashion girls|bad girls|good girls|triple trouble|bikini match|bikini beach|hidden girls|beach girls|panty|dirty little puzzle|call of beauty|real girls?|anime codex|match girls|temptation|seduction|seductive|harem|yandere|love island|cheerleader|anime girls|naughty neko|naughty school|naughty housewives|forbidden desire|fantasy desire|fantasy girls|dark passion|passion puzzle|passion fruits|love chat|yummy girls?|sugoi girls|yabai girls|kawaii girls|pretty girls|りっく☆じあ[～〜]す|ホッピングガールこはね|hospital romance|maid-sama|youtuber boys|youtuber girls|女神たちの恋物語|princess date diaries|garden of the greek god|how to steal your best friend''s girlfriend|sky love|dino evolution|aphrodite evolve|kaiju girls|kaiju boys|incubus hearts|succubus hearts|pixel hunters|anime feet|vampire girls|vampire boys|cats vs internet|villain boys|villain girls|mom crush|sugar daddy crush|my pet seduced me|the arcana|rainbow romance|pool party girls|pool party boys|furry pride paradise|furry girls paradise|bug error 404|spa massage girls|spa massage boys|dangerous superheroes after dark|gods of olympus|goddesses of olympus|geisha''s heart|farm love legend|anime school love|soft coven|four bloods academy|horror love|anime boys|神々の恋物語|カボチャ|フォトパズル|ボクがメイド|だらだら彼女|モン娘|コスプレ美女|ぶん殴れ|気になるあの子|気になるあの人|照片拼圖|寫真拼圖|約會拼圖|waifu|幻角ガールズ|メディカルガールズ|スーチーパイ|モンタージュパズル|蒙太奇拼圖|メロメロ|おきがえパズル|セクシー美女|性感美女|水着美女|泳裝美女|美女ol|美女穿搭檢查|美女コーデチェック|アジア美女パズル|亞洲美女拼圖|美女のアクアパークパズル|美女水上樂園拼圖|ドキドキの瞬間|灼夏のプールサイド|けもみみ間違い探し|獸耳娘|きゅんかわメイドパズル|魅惑の生活パズル|ごほうび間違い探し|魔物娘的 ?魅惑|慵懶女友|魅惑生活|紳士拼圖|心動超萌女僕拼圖|cosplay女友|角色扮演美女|濕身型男|爆肌獸人|アオハル！ヒロイン|ドs上司|心動寫真|寫真記憶|美少女スナップ|beauties unveiled|ドキドキショット|夢幻美女|癒し系美女|湯けむり美女|溫泉美女|リゾート美女|黒髪美女|黑髮美女|和美女一起|美女と一緒にフィットネス|キレイなお姉さん|snapshot girls|となりに彼女のいる幸せ|beach volleyball girls|beach volleyball boys|ビーチバレーガールズ|アイドル麻雀|shirogane maid club|どきどきメイド部|年上お姉さんの恋愛トレーニング|elder sister''s love training|ビーチガールズ|ラブリー間違い探し|mommy''s warm hot spring|ぽかぽかママ恋温泉|poolside girls kiss|poolside boys kiss|プールサイド美少女キス|プールサイド美少年キス|demons and mistresses|美少女脳トレ|青澀時光！女主角找不同|メイドさんのいる暮らし|眼鏡娘|お姉さんが食べたい|イケない彼女|イキすぎ|人妻jk|お姉さんを独り占め|beach boys|ビーチボーイズ|ビーチ・ボーイズ|girlfriend''s betrayal|背信カノジョ|blackberry honey|制服男子パズル|制服型男拼圖|お色気|ドキドキサプライズ|誘惑：ある僧|オフィスの誘惑|アニメ ガールズ|熱帶之眼|メイドガールズ|美人ol|妄想デートコーデパズル|男生的我變成女僕|ニンジャガールズ|saeko: giantess dating sim|phuket paradise|まもっこ|スーパーリアル麻雀)', false)
  ) stored;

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

drop function if exists public.games_page_deals_order(
  text[], boolean, text, text, text, int, boolean, uuid[], uuid[], int, int, boolean, int, int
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
  p_new_release boolean default false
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
  text[], boolean, text, text, text, int, boolean, uuid[], uuid[], int, int, boolean, int, int, boolean
) to anon, authenticated;
