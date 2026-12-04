-- ============================================================================
-- games.title_ja：日文標題（2026-12-04，合併重複遊戲 v3）
-- 為什麼需要這個欄位：同一款遊戲在不同地區列的標題語言不同——
--   tw-/hk- 列是中文標題、game- 列（日本來源）是日文原名、plain 列常是英文。
--   合併重複遊戲時，被刪列的日文標題會直接消失；title_zh／title_en 只有兩個
--   欄位，裝不下三種語言。新增 title_ja 專門存日文標題。
-- 顯示規則（shawn 2026-12-04 17:01）：詳情頁大標題中文（title_zh）、
--   副標題日文（title_ja）、小標題英文（title_en）；缺的語言就跳過不顯示，
--   與大標題相同的副標題／小標題也不顯示。就中、英、日三種語言，其他語言
--   有需求再說。
-- 部署順序（重要）：先跑這個 migration，再跑
--   merge-duplicates-20261204-v3.sql（v3 的 Part 2 會檢查本欄位是否存在，
--   沒跑會直接報錯停住）。程式碼（GameDetailClient 副標題顯示）不受順序
--   影響：欄位還沒建時 title_ja 是 undefined，副標題直接不顯示。
-- 驗證：跑完執行 SELECT column_name, data_type FROM information_schema.columns
--   WHERE table_name = 'games' AND column_name = 'title_ja'; 應回 1 列。
-- ============================================================================
ALTER TABLE games ADD COLUMN IF NOT EXISTS title_ja TEXT;
COMMENT ON COLUMN games.title_ja IS '日文標題（合併重複遊戲時保留，供詳情頁副標題顯示）';
