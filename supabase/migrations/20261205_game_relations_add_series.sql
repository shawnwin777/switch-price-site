-- ============================================================================
-- game_relations：新增 relation_type='series'（同系列遊戲）
-- 2026-12-04，關聯遊戲／DLC 互相連結功能
--
-- 為什麼需要：結城友奈 vol.1–8、卡比、寶可夢等同系列遊戲目前
--   game_relations 是 0 筆，詳情頁看不到同系列。
-- 區分（shawn 2026-12-04 特別交代）：
--   - series：同系列的不同遊戲（寶可夢劍／盾／朱／紫、卡比各作）。
--   - dlc／bundle：依附在「某一款特定本體」上（寶可夢朱 → 朱 DLC），
--     只屬於那款本體，不屬於整個系列——兩者分開呈現，不要混在一起。
--
-- 回填：scripts/link-series-games.mjs 產生 SQL
--   （~/workspace/series-relations-20261204.sql，21,248 對），
--   在這個 migration 之後跑。
-- 部署順序：先跑這個 migration，再跑 series 回填 SQL。
-- 驗證（跑完執行）：
--   SELECT count(*) FROM game_relations WHERE relation_type='series';
--     -- 應回 21,248 上下（合併後被刪的列會被 JOIN 跳過，數字可能略少）
-- ============================================================================

-- 舊 CHECK 是建表時 inline 寫的（20261124_add_game_relations.sql），
-- Postgres 自動命名為 game_relations_relation_type_check；
-- 用 DO block 找出所有提到 relation_type 的 CHECK 約束並移除，
-- 避免約束名稱與預期不同時 ADD 失敗或舊約束殘留繼續擋 'series'。
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.game_relations'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%relation_type%'
  LOOP
    EXECUTE 'ALTER TABLE public.game_relations DROP CONSTRAINT ' || quote_ident(r.conname);
  END LOOP;
END $$;

ALTER TABLE public.game_relations
  ADD CONSTRAINT game_relations_relation_type_check
  CHECK (relation_type IN ('dlc', 'language_pack', 'upgrade_pass', 'bundle', 'edition', 'series'));

COMMENT ON TABLE public.game_relations IS '遊戲關聯：dlc／language_pack／upgrade_pass／bundle（子項→本體）、edition（雙向）、series（同系列不同遊戲，單向一列即可，查詢兩邊都查）';
