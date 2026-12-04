-- ============================================================================
-- 可見國家「特價優先」排序 RPC：games_page_deals_order（成人過濾 v2）
-- 檔案：supabase/migrations/20261204_games_page_deals_order_hide_adult_v2.sql
-- 變更（2026-12-04，shawn 的決定：色情遊戲預設不顯示）：
--   1. pattern 換成 lib/adult-filter.ts 目前完整版（系列名＋16+ 通用詞
--      ＋全站掃描合併 433 款），與 PORN_TITLE_RE 同一份、由程式產生，
--      不要手改。
--   2. 關鍵修正：Postgres ARE 裡 `\b` 不是字邊界，是 backspace——
--      v1 的 `\bsex\b|\berotic\b` 等在 SQL 側永遠比對不到（實測：
--      q=sexy＋hide_adult=true 仍回 20 款全是 Sexy 遊戲），所以
--      v2 的 pattern 把 `\b` 換成 ARE 的字邊界 `\y`。一般字串字面量
--      寫法（standard_conforming_strings=on），不要用 v1 的雙反斜線。
--   3. 簽名不變（12 參數），CREATE OR REPLACE 直接覆蓋 v1。
-- 套用方式：Supabase Dashboard → SQL Editor 貼上整個檔案執行。
-- 部署順序：程式碼可先部署——函式還沒更新時，牆面 RPC 排序會用舊
--           pattern（只擋基礎關鍵字），但牆面另有 JS 第二層重濾
--           （fetchDealsPageViaRpc），顯示不會漏；套用此 migration 後
--           RPC 的 total_count 也會正確（不再把色情遊戲算進總數）。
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
          coalesce(g.title_zh, '') !~* '(?:hentai|eroge|\yero\y|\ysex\w*|porn|\yr18\y|r-18|18禁|ecchi|\yoppai\y|\yntr\y|futanari|ahegao|\yerotic\y|\ylewd\y|\ynude\y|nudity|\ystrip\y|エロ|色情|成人|情色|裸體|全裸|脫衣|巨乳|爆乳|調教|凌辱|痴漢|淫|援交|媚藥|性愛|做愛|露骨|hidden pleasure|photo girls|puzzle girls|puzzle boys|puzzle x|fashion girls|bad girls|good girls|triple trouble|bikini match|bikini beach|hidden girls|beach girls|panty|dirty little puzzle|call of beauty|real girls?|anime codex|match girls|temptation|seduction|seductive|harem|yandere|love island|cheerleader|anime girls|naughty neko|naughty school|naughty housewives|forbidden desire|fantasy desire|dark passion|passion puzzle|passion fruits|love chat|yummy girls?|sugoi girls|yabai girls|kawaii girls|pretty girls|りっく☆じあ[～〜]す|ホッピングガールこはね|hospital romance|maid-sama|youtuber boys|youtuber girls|女神たちの恋物語|princess date diaries|garden of the greek god|how to steal your best friend''s girlfriend|sky love|dino evolution|aphrodite evolve|kaiju girls|kaiju boys|incubus hearts|succubus hearts|pixel hunters|anime feet|vampire girls|vampire boys|cats vs internet|villain boys|villain girls|mom crush|sugar daddy crush|my pet seduced me|the arcana|rainbow romance|pool party girls|pool party boys|furry pride paradise|furry girls paradise|bug error 404|spa massage girls|spa massage boys|dangerous superheroes after dark|gods of olympus|goddesses of olympus|geisha''s heart|farm love legend|anime school love|soft coven|four bloods academy|horror love|anime boys|神々の恋物語|カボチャ|フォトパズル|ボクがメイド|だらだら彼女|モン娘|コスプレ美女|ぶん殴れ|気になるあの子|気になるあの人|照片拼圖|寫真拼圖|約會拼圖|waifu|幻角ガールズ|メディカルガールズ|スーチーパイ|モンタージュパズル|蒙太奇拼圖|メロメロ|おきがえパズル|セクシー美女|性感美女|水着美女|泳裝美女|美女ol|美女穿搭檢查|美女コーデチェック|アジア美女パズル|亞洲美女拼圖|美女のアクアパークパズル|美女水上樂園拼圖|ドキドキの瞬間|灼夏のプールサイド|けもみみ間違い探し|獸耳娘|きゅんかわメイドパズル|魅惑の生活パズル|ごほうび間違い探し|魔物娘的 ?魅惑|慵懶女友|魅惑生活|紳士拼圖|心動超萌女僕拼圖|cosplay女友|角色扮演美女|濕身型男|爆肌獸人|アオハル！ヒロイン|ドs上司|心動寫真|寫真記憶|美少女スナップ|beauties unveiled|ドキドキショット|夢幻美女|癒し系美女|湯けむり美女|溫泉美女|リゾート美女|黒髪美女|黑髮美女|和美女一起|美女と一緒にフィットネス|キレイなお姉さん|snapshot girls|となりに彼女のいる幸せ|beach volleyball girls|beach volleyball boys|ビーチバレーガールズ|アイドル麻雀|shirogane maid club|どきどきメイド部|年上お姉さんの恋愛トレーニング|elder sister''s love training|ビーチガールズ|ラブリー間違い探し|mommy''s warm hot spring|ぽかぽかママ恋温泉|poolside girls kiss|poolside boys kiss|プールサイド美少女キス|プールサイド美少年キス|demons and mistresses|美少女脳トレ|青澀時光！女主角找不同|メイドさんのいる暮らし|眼鏡娘|お姉さんが食べたい|イケない彼女|イキすぎ|人妻jk|お姉さんを独り占め|beach boys|ビーチボーイズ|ビーチ・ボーイズ|girlfriend''s betrayal|背信カノジョ|blackberry honey|制服男子パズル|制服型男拼圖|お色気|ドキドキサプライズ|誘惑：ある僧|オフィスの誘惑|アニメ ガールズ|熱帶之眼|メイドガールズ|美人ol|妄想デートコーデパズル|男生的我變成女僕|ニンジャガールズ|saeko: giantess dating sim|phuket paradise|まもっこ|スーパーリアル麻雀)'
          and coalesce(g.title_en, '') !~* '(?:hentai|eroge|\yero\y|\ysex\w*|porn|\yr18\y|r-18|18禁|ecchi|\yoppai\y|\yntr\y|futanari|ahegao|\yerotic\y|\ylewd\y|\ynude\y|nudity|\ystrip\y|エロ|色情|成人|情色|裸體|全裸|脫衣|巨乳|爆乳|調教|凌辱|痴漢|淫|援交|媚藥|性愛|做愛|露骨|hidden pleasure|photo girls|puzzle girls|puzzle boys|puzzle x|fashion girls|bad girls|good girls|triple trouble|bikini match|bikini beach|hidden girls|beach girls|panty|dirty little puzzle|call of beauty|real girls?|anime codex|match girls|temptation|seduction|seductive|harem|yandere|love island|cheerleader|anime girls|naughty neko|naughty school|naughty housewives|forbidden desire|fantasy desire|dark passion|passion puzzle|passion fruits|love chat|yummy girls?|sugoi girls|yabai girls|kawaii girls|pretty girls|りっく☆じあ[～〜]す|ホッピングガールこはね|hospital romance|maid-sama|youtuber boys|youtuber girls|女神たちの恋物語|princess date diaries|garden of the greek god|how to steal your best friend''s girlfriend|sky love|dino evolution|aphrodite evolve|kaiju girls|kaiju boys|incubus hearts|succubus hearts|pixel hunters|anime feet|vampire girls|vampire boys|cats vs internet|villain boys|villain girls|mom crush|sugar daddy crush|my pet seduced me|the arcana|rainbow romance|pool party girls|pool party boys|furry pride paradise|furry girls paradise|bug error 404|spa massage girls|spa massage boys|dangerous superheroes after dark|gods of olympus|goddesses of olympus|geisha''s heart|farm love legend|anime school love|soft coven|four bloods academy|horror love|anime boys|神々の恋物語|カボチャ|フォトパズル|ボクがメイド|だらだら彼女|モン娘|コスプレ美女|ぶん殴れ|気になるあの子|気になるあの人|照片拼圖|寫真拼圖|約會拼圖|waifu|幻角ガールズ|メディカルガールズ|スーチーパイ|モンタージュパズル|蒙太奇拼圖|メロメロ|おきがえパズル|セクシー美女|性感美女|水着美女|泳裝美女|美女ol|美女穿搭檢查|美女コーデチェック|アジア美女パズル|亞洲美女拼圖|美女のアクアパークパズル|美女水上樂園拼圖|ドキドキの瞬間|灼夏のプールサイド|けもみみ間違い探し|獸耳娘|きゅんかわメイドパズル|魅惑の生活パズル|ごほうび間違い探し|魔物娘的 ?魅惑|慵懶女友|魅惑生活|紳士拼圖|心動超萌女僕拼圖|cosplay女友|角色扮演美女|濕身型男|爆肌獸人|アオハル！ヒロイン|ドs上司|心動寫真|寫真記憶|美少女スナップ|beauties unveiled|ドキドキショット|夢幻美女|癒し系美女|湯けむり美女|溫泉美女|リゾート美女|黒髪美女|黑髮美女|和美女一起|美女と一緒にフィットネス|キレイなお姉さん|snapshot girls|となりに彼女のいる幸せ|beach volleyball girls|beach volleyball boys|ビーチバレーガールズ|アイドル麻雀|shirogane maid club|どきどきメイド部|年上お姉さんの恋愛トレーニング|elder sister''s love training|ビーチガールズ|ラブリー間違い探し|mommy''s warm hot spring|ぽかぽかママ恋温泉|poolside girls kiss|poolside boys kiss|プールサイド美少女キス|プールサイド美少年キス|demons and mistresses|美少女脳トレ|青澀時光！女主角找不同|メイドさんのいる暮らし|眼鏡娘|お姉さんが食べたい|イケない彼女|イキすぎ|人妻jk|お姉さんを独り占め|beach boys|ビーチボーイズ|ビーチ・ボーイズ|girlfriend''s betrayal|背信カノジョ|blackberry honey|制服男子パズル|制服型男拼圖|お色気|ドキドキサプライズ|誘惑：ある僧|オフィスの誘惑|アニメ ガールズ|熱帶之眼|メイドガールズ|美人ol|妄想デートコーデパズル|男生的我變成女僕|ニンジャガールズ|saeko: giantess dating sim|phuket paradise|まもっこ|スーパーリアル麻雀)'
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
