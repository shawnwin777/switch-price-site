-- ============================================================================
-- games.is_porn 生成欄位（成人過濾 SQL 側，2026-12-04）
-- 檔案：supabase/migrations/20261204_add_is_porn_generated_column.sql
-- 為什麼需要這個欄位：lib/adult-filter.ts 的 pattern 目前約 2500 字元，
--   URL-encoded 後約 9KB；PostgREST 查詢要在 title_zh＋title_en 各送
--   一次，完整 URL 約 18.5KB，超過 Supabase／PostgREST 的 URL 上限
--   （2026-12-04 實測：雙份 1300 字元 ~4.7KB 還通、雙份 2000 字元
--   ~12.9KB 就 empty reply／fetch failed），查詢直接失敗、列表頁變
--   「資料準備中」。pattern 放進資料庫後，程式碼只下
--   `.eq("is_porn", false)`，URL 剩幾十字元。
-- 機制：GENERATED ALWAYS AS (...) STORED——pattern 與
--   lib/adult-filter.ts 的 PORN_TITLE_RE 同一份，由程式產生，不要手改；
--   每次 INSERT／UPDATE 自動重算；games_with_price_stats 是 g.*，
--   欄位自動出現在 view 裡，所以比價牆／歷史低價／接近歷史低價／
--   即將上市／排行榜共用同一欄位。COALESCE 是為了標題為 NULL 的列
--   （NULL ~* pattern 是 NULL 不是 false；沒包 COALESCE，
--   .eq("is_porn", false) 會漏掉它們）。
-- 部署順序（重要）：先跑這個 migration，再推程式碼。順序反了，
--   列表頁會顯示「資料準備中」（fail-closed：寧可不顯示，也不漏
--   色情遊戲）。驗證：跑完先執行
--     select count(*) from public.games where is_porn = true;
--   預期約 400–500 筆（2026-12-04 實測：線上舊 regex 擋 368 款＋
--   系列擴充後的新增量）；再抽查幾列：
--     select title_zh, title_en from public.games where is_porn = true limit 5;
--   應全是擦邊系列標題。加欄位會重寫 games 表（52k 列，數秒），
--   執行時短暫鎖表，屬正常。
-- 日後 pattern 有變動：DROP COLUMN 再 ADD（生成欄位的運算式不能
--   ALTER），同時重產生 RPC v2 migration。
-- 套用方式：Supabase Dashboard → SQL Editor 貼上整個檔案執行。
-- ============================================================================

alter table public.games
  add column if not exists is_porn boolean
  generated always as (
    coalesce(title_zh ~* '(?:hentai|eroge|\yero\y|\ysex\w*|porn|\yr18\y|r-18|18禁|ecchi|\yoppai\y|\yntr\y|futanari|ahegao|\yerotic\y|\ylewd\y|\ynude\y|nudity|\ystrip\y|エロ|色情|成人|情色|裸體|全裸|脫衣|巨乳|爆乳|調教|凌辱|痴漢|淫|援交|媚藥|性愛|做愛|露骨|hidden pleasure|photo girls|puzzle girls|puzzle boys|puzzle x|fashion girls|bad girls|good girls|triple trouble|bikini match|bikini beach|hidden girls|beach girls|panty|dirty little puzzle|call of beauty|real girls?|anime codex|match girls|temptation|seduction|seductive|harem|yandere|love island|cheerleader|anime girls|naughty neko|naughty school|naughty housewives|forbidden desire|fantasy desire|dark passion|passion puzzle|passion fruits|love chat|yummy girls?|sugoi girls|yabai girls|kawaii girls|pretty girls|りっく☆じあ[～〜]す|ホッピングガールこはね|hospital romance|maid-sama|youtuber boys|youtuber girls|女神たちの恋物語|princess date diaries|garden of the greek god|how to steal your best friend''s girlfriend|sky love|dino evolution|aphrodite evolve|kaiju girls|kaiju boys|incubus hearts|succubus hearts|pixel hunters|anime feet|vampire girls|vampire boys|cats vs internet|villain boys|villain girls|mom crush|sugar daddy crush|my pet seduced me|the arcana|rainbow romance|pool party girls|pool party boys|furry pride paradise|furry girls paradise|bug error 404|spa massage girls|spa massage boys|dangerous superheroes after dark|gods of olympus|goddesses of olympus|geisha''s heart|farm love legend|anime school love|soft coven|four bloods academy|horror love|anime boys|神々の恋物語|カボチャ|フォトパズル|ボクがメイド|だらだら彼女|モン娘|コスプレ美女|ぶん殴れ|気になるあの子|気になるあの人|照片拼圖|寫真拼圖|約會拼圖|waifu|幻角ガールズ|メディカルガールズ|スーチーパイ|モンタージュパズル|蒙太奇拼圖|メロメロ|おきがえパズル|セクシー美女|性感美女|水着美女|泳裝美女|美女ol|美女穿搭檢查|美女コーデチェック|アジア美女パズル|亞洲美女拼圖|美女のアクアパークパズル|美女水上樂園拼圖|ドキドキの瞬間|灼夏のプールサイド|けもみみ間違い探し|獸耳娘|きゅんかわメイドパズル|魅惑の生活パズル|ごほうび間違い探し|魔物娘的 ?魅惑|慵懶女友|魅惑生活|紳士拼圖|心動超萌女僕拼圖|cosplay女友|角色扮演美女|濕身型男|爆肌獸人|アオハル！ヒロイン|ドs上司|心動寫真|寫真記憶|美少女スナップ|beauties unveiled|ドキドキショット|夢幻美女|癒し系美女|湯けむり美女|溫泉美女|リゾート美女|黒髪美女|黑髮美女|和美女一起|美女と一緒にフィットネス|キレイなお姉さん|snapshot girls|となりに彼女のいる幸せ|beach volleyball girls|beach volleyball boys|ビーチバレーガールズ|アイドル麻雀|shirogane maid club|どきどきメイド部|年上お姉さんの恋愛トレーニング|elder sister''s love training|ビーチガールズ|ラブリー間違い探し|mommy''s warm hot spring|ぽかぽかママ恋温泉|poolside girls kiss|poolside boys kiss|プールサイド美少女キス|プールサイド美少年キス|demons and mistresses|美少女脳トレ|青澀時光！女主角找不同|メイドさんのいる暮らし|眼鏡娘|お姉さんが食べたい|イケない彼女|イキすぎ|人妻jk|お姉さんを独り占め|beach boys|ビーチボーイズ|ビーチ・ボーイズ|girlfriend''s betrayal|背信カノジョ|blackberry honey|制服男子パズル|制服型男拼圖|お色気|ドキドキサプライズ|誘惑：ある僧|オフィスの誘惑|アニメ ガールズ|熱帶之眼|メイドガールズ|美人ol|妄想デートコーデパズル|男生的我變成女僕|ニンジャガールズ|saeko: giantess dating sim|phuket paradise|まもっこ|スーパーリアル麻雀)' or title_en ~* '(?:hentai|eroge|\yero\y|\ysex\w*|porn|\yr18\y|r-18|18禁|ecchi|\yoppai\y|\yntr\y|futanari|ahegao|\yerotic\y|\ylewd\y|\ynude\y|nudity|\ystrip\y|エロ|色情|成人|情色|裸體|全裸|脫衣|巨乳|爆乳|調教|凌辱|痴漢|淫|援交|媚藥|性愛|做愛|露骨|hidden pleasure|photo girls|puzzle girls|puzzle boys|puzzle x|fashion girls|bad girls|good girls|triple trouble|bikini match|bikini beach|hidden girls|beach girls|panty|dirty little puzzle|call of beauty|real girls?|anime codex|match girls|temptation|seduction|seductive|harem|yandere|love island|cheerleader|anime girls|naughty neko|naughty school|naughty housewives|forbidden desire|fantasy desire|dark passion|passion puzzle|passion fruits|love chat|yummy girls?|sugoi girls|yabai girls|kawaii girls|pretty girls|りっく☆じあ[～〜]す|ホッピングガールこはね|hospital romance|maid-sama|youtuber boys|youtuber girls|女神たちの恋物語|princess date diaries|garden of the greek god|how to steal your best friend''s girlfriend|sky love|dino evolution|aphrodite evolve|kaiju girls|kaiju boys|incubus hearts|succubus hearts|pixel hunters|anime feet|vampire girls|vampire boys|cats vs internet|villain boys|villain girls|mom crush|sugar daddy crush|my pet seduced me|the arcana|rainbow romance|pool party girls|pool party boys|furry pride paradise|furry girls paradise|bug error 404|spa massage girls|spa massage boys|dangerous superheroes after dark|gods of olympus|goddesses of olympus|geisha''s heart|farm love legend|anime school love|soft coven|four bloods academy|horror love|anime boys|神々の恋物語|カボチャ|フォトパズル|ボクがメイド|だらだら彼女|モン娘|コスプレ美女|ぶん殴れ|気になるあの子|気になるあの人|照片拼圖|寫真拼圖|約會拼圖|waifu|幻角ガールズ|メディカルガールズ|スーチーパイ|モンタージュパズル|蒙太奇拼圖|メロメロ|おきがえパズル|セクシー美女|性感美女|水着美女|泳裝美女|美女ol|美女穿搭檢查|美女コーデチェック|アジア美女パズル|亞洲美女拼圖|美女のアクアパークパズル|美女水上樂園拼圖|ドキドキの瞬間|灼夏のプールサイド|けもみみ間違い探し|獸耳娘|きゅんかわメイドパズル|魅惑の生活パズル|ごほうび間違い探し|魔物娘的 ?魅惑|慵懶女友|魅惑生活|紳士拼圖|心動超萌女僕拼圖|cosplay女友|角色扮演美女|濕身型男|爆肌獸人|アオハル！ヒロイン|ドs上司|心動寫真|寫真記憶|美少女スナップ|beauties unveiled|ドキドキショット|夢幻美女|癒し系美女|湯けむり美女|溫泉美女|リゾート美女|黒髪美女|黑髮美女|和美女一起|美女と一緒にフィットネス|キレイなお姉さん|snapshot girls|となりに彼女のいる幸せ|beach volleyball girls|beach volleyball boys|ビーチバレーガールズ|アイドル麻雀|shirogane maid club|どきどきメイド部|年上お姉さんの恋愛トレーニング|elder sister''s love training|ビーチガールズ|ラブリー間違い探し|mommy''s warm hot spring|ぽかぽかママ恋温泉|poolside girls kiss|poolside boys kiss|プールサイド美少女キス|プールサイド美少年キス|demons and mistresses|美少女脳トレ|青澀時光！女主角找不同|メイドさんのいる暮らし|眼鏡娘|お姉さんが食べたい|イケない彼女|イキすぎ|人妻jk|お姉さんを独り占め|beach boys|ビーチボーイズ|ビーチ・ボーイズ|girlfriend''s betrayal|背信カノジョ|blackberry honey|制服男子パズル|制服型男拼圖|お色気|ドキドキサプライズ|誘惑：ある僧|オフィスの誘惑|アニメ ガールズ|熱帶之眼|メイドガールズ|美人ol|妄想デートコーデパズル|男生的我變成女僕|ニンジャガールズ|saeko: giantess dating sim|phuket paradise|まもっこ|スーパーリアル麻雀)', false)
  ) stored;
