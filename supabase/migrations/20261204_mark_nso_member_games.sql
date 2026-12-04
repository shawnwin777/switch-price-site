-- NSO會員遊戲標記（2026-12-04，shawn 決定）
-- 把 NSO 經典遊戲庫 8 個系統的 app 共 26 列 has_demo 設為 4，
-- 讓 /switch-price「試玩類型」篩選的「NSO會員遊戲」一格能篩出它們。
-- 系統：紅白機／超任／N64／GB／GBA／MD／GC／VB，兩種命名
-- （Nintendo Classics＋Nintendo Switch Online）＋各區重複列全含。
-- 排除：Nintendo Switch Online加入者限定特典的家具（動森 DLC，不是遊戲庫）。
-- 執行：Supabase SQL Editor 直接跑。未來新增 NSO app 時，把新列 id 補進來再跑一次。
-- 注意：這些列都是免費 app（原價 0），本來就不進歷史低價／接近歷史低價。

UPDATE games SET has_demo = 4 WHERE id IN (
  '0c8dff94-e4d3-41f7-bf98-1dca1b82dd5a',
  '0f9deb34-6310-4d24-87f0-2c1d363899d6',
  '13a2ce70-01dc-4690-955b-63fef183545c',
  '161a102c-920c-4a00-8086-15c0eb2c82ee',
  '244a0389-693f-430e-8c7b-43c08d4fe64d',
  '33577a1a-8fd7-4ce4-8203-c96eae1635ba',
  '4469dbe9-5901-438d-92f1-4202fb9e9a37',
  '483bde4f-f1d1-491e-b62b-ce7dc644540d',
  '60c48183-4eb5-490c-894f-a448bb778f9e',
  '62ad2ddd-2f5e-4428-8ffa-739cceba14b7',
  '65a7c568-8807-428c-ac16-c93c3ef53711',
  '6d2b06f8-7da4-4e89-ae2f-8685b75e27a9',
  '709198be-dba3-4acf-a89c-49794f4f3f73',
  '72ab1cf0-9ec9-4565-af29-c69c69379315',
  '7e797021-cc94-482d-9e22-645c8519ef2f',
  '820911f5-69e1-473f-8438-29b7e4c2549f',
  '908241af-8132-4d6d-8d2b-5a1607ede08b',
  '9e4b790d-d430-462b-b56f-dc779763f868',
  'a031c174-c109-467d-8129-def8cf75d43b',
  'a0f26a53-cd27-4ff4-91e8-f2c23f64cdf0',
  'af573fa3-809a-4941-8590-e35f5fdc11cc',
  'b2c47753-9686-43bf-8c5c-c1fd56b31559',
  'b6d2ddd2-2976-4769-baeb-8cfc4c26a4ff',
  'bf64e4aa-3710-493e-a9f6-5ecd2091a04c',
  'c58524ed-2e48-40b3-9e22-33b48edc2f68',
  'ee0da4c5-acfc-4bb8-8c16-673f11648740'
);

-- 驗證（應回 26）：
SELECT count(*) AS nso_member_games FROM games WHERE has_demo = 4;
SELECT title_zh, title_en, slug FROM games WHERE has_demo = 4 ORDER BY title_en, slug;
