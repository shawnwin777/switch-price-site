-- ============================================================================
-- 清掉 games_page_deals_order 的 v5 舊版多載（2026-12-06）
-- 檔案：supabase/migrations/20261206_drop_games_page_deals_order_v5_overload.sql
-- 背景：shawn 跑 v7 migration 時，v7 的 DROP 只清 14 參數版（v6，從來
--   沒跑過、所以不存在），13 參數的 v5 留了下來。DB 現在有兩個多載：
--   v5（13 參數，到 p_players）＋ v7（15 參數，到 p_lang＋p_new_release）。
--   呼叫時不帶 p_lang 會報 PGRST203「Could not choose the best candidate
--   function」（2026-12-06 實測）。程式現在每次呼叫都帶 p_lang（就算
--   null 也帶），所以只會命中 v7、牆面正常；但不帶 p_lang 的呼叫一律
--   失敗，是顆未爆彈，清掉比較乾淨。
-- 做法：只 DROP 13 參數的 v5 簽名，v7（15 參數）完全不動。
--   絕對不要跑 v6 migration（20261206_games_page_deals_order_v6_lang.sql）：
--   v6 會把 14 參數版加回來，變成三個多載、更混亂。
-- 套用方式：Supabase Dashboard → SQL Editor 貼上整個檔案執行。
-- 驗證：跑完後不帶 p_lang 呼叫 RPC 不再報 PGRST203（會命中 v7）。
-- ============================================================================

drop function if exists public.games_page_deals_order(
  text[], boolean, text, text, text, int, boolean, uuid[], uuid[], int, int, boolean
);
