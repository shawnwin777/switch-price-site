# Switch 遊戲比價 — 前端組交接文件（FRONTEND_NOTES.md）

前端：Next.js 14 App Router + TypeScript，標準 Next.js，不用任何只有 Vercel 才有的功能。
風格：賽博龐克（深藍黑 + 電光青 + 霓虹粉），繁體中文介面。

## 檔案清單

| 檔案 | 說明 |
|---|---|
| `package.json` | next、react、react-dom、@supabase/supabase-js、@supabase/ssr |
| `tsconfig.json` / `next.config.js` / `.env.example` / `.gitignore` | 標準設定；`.env.example` 只列變數名，值留空 |
| `app/layout.tsx` | html lang zh-Hant、頁首、頁尾、metadata |
| `app/globals.css` | 全站樣式（賽博龐克） |
| `app/page.tsx` | 首頁（force-dynamic） |
| `app/games/[slug]/page.tsx` | 遊戲詳細頁（force-dynamic） |
| `app/ranking/page.tsx` | 收藏排行 TOP 10（force-dynamic，`?sale=all` 切全部） |
| `app/add/page.tsx` | 已刪除（2026-11-23，shawn 從 GitHub 刪除；/add 現為 404） |
| `app/login/page.tsx` + `components/LoginClient.tsx` | 登入頁（Suspense 包 useSearchParams） |
| `lib/supabase-client.ts` / `lib/supabase-server.ts` / `lib/supabase-env.ts` | 瀏覽器／伺服器端 Supabase client（拆開是因為 `next/headers` 不能被 client component 間接 import） |
| `lib/data.ts` | 讀遊戲、價格、匯率、留言、排行、收藏的函式 |
| `lib/types.ts` | 型別（欄位名與資料表合約一致） |
| `lib/countries.ts` | 35 國清單、eShop 首頁連結、試玩／商品類型標籤 |
| `lib/format.ts` | 台幣／當地幣別格式化、台北時間、剩餘天數 |
| `components/SiteHeader.tsx` | 導覽列（登入狀態、登出） |
| `components/HomeClient.tsx` | 首頁互動：搜尋、篩選、排序、國家設定、遊戲牆、分頁（篩選條件走 URL 參數，伺服器端分頁每頁 12 款）、只看我的收藏／只看已購買 |
| `components/GameCard.tsx` | 遊戲卡片 |
| `components/CountrySettings.tsx` | 35 國顯示／封鎖（localStorage） |
| `components/SaleBanner.tsx` | 進站特價提醒（已收藏且特價中） |
| `components/GameDetailClient.tsx` | 詳細頁互動：價格表、留言、讚、收藏、已購買、特價提醒 |
| `components/PurchaseButton.tsx` | 已購買切換（POST /api/purchases，與 CollectionButton 同模式） |
| `app/api/purchases/route.ts` | 已購買切換 API（POST `{ gameId }` → `{ purchased }`，寫 `user_purchases`） |
| `components/CommentsSection.tsx` | 留言區（讚數排序、預設 5 則＋顯示全部） |
| `components/CollectionButton.tsx` | 愛心收藏（POST /api/collections） |
| `components/LikeButton.tsx` | 遊戲讚（POST /api/likes） |
| `components/LoginClient.tsx` | Google / Discord 登入按鈕 |
| `public/covers/placeholder.svg` | 手把圖示佔位封面（原手動新增遊戲用；/add 已於 2026-11-23 刪除） |

**沒有寫的（登入組的）**：`app/auth/callback`、`app/api/refresh`、`app/api/collections`、
`app/api/purchases`、`app/api/likes`、`app/api/comments`、`middleware.ts`、`vercel.json`。
**沒有動的（資料組的）**：`supabase/`、`scripts/`、`public/covers/` 既有封面
（只新增了 `public/covers/placeholder.svg` 這一個佔位檔，原任務要求手動新增遊戲用它；/add 已於 2026-11-23 刪除）。

## 本地跑起來

```bash
cd ~/workspace/switch-price-site
cp .env.example .env.local   # 填入 Supabase URL / Anon Key（專案建立後）
npm install
npm run dev                  # http://localhost:3000
npm run build                # 正式建置檢查
npm start                    # 跑 production build
```

## 資料怎麼讀

- 全部讀取都走 `lib/data.ts`，直接用 Supabase client 讀公開資料（`games`、`prices`、
  `fx_rates`、`collections`、`game_likes`、`comments`、`comment_likes`）。
- 寫入只走 API 合約（見下節）。「新增遊戲」已於 2026-11-23 刪除（/add 頁面由 shawn
  從 GitHub 刪除，現為 404），不再有瀏覽器端 Supabase client insert `games` + `prices` 的路徑。
- 資料頁面全部 `export const dynamic = "force-dynamic"`，建置時不呼叫 Supabase。
- Supabase 專案還不存在時，`lib/supabase-env.ts` 用 placeholder URL / key 建立 client，
  查詢失敗時 `lib/data.ts` 回傳空陣列、頁面顯示「尚無資料」，**`npm run build`
  在只有 placeholder 環境變數的情況下可以通過**（已驗證）。
- 封面 URL：種子檔的 `./blobs/<base64>` 會在 `lib/data.ts` 的 `resolveCoverUrl()`
  解成 `/covers/xxx.jpg`；讀不到封面時 fallback 到 `/covers/placeholder.svg`。
- 匯率：`getLatestFx()` 取 `fx_rates` 裡 `date_key` 最新的一批；頁面註明
  「匯率以當天 08:00 台北時間為準」，並顯示快照時間與遊戲價格最後更新時間。
- 國家封鎖：存在瀏覽器 `localStorage`（key `spc-blocked-countries`），至少保留一國可見；
  封鎖的國家不參與卡片最低價、價格表與排行計算。設定改動時同時寫進 cookie
  `spc-visible-countries`（值是 `ALL` 或逗號串接的可見代碼，有效期 1 年），
  伺服器端在查首頁名單前讀 cookie——沒 cookie（或非法值）時用預設 TW/HK。
  頁面載入時也會把 localStorage 的設定同步寫進 cookie 一次，舊設定不用重選就生效。

## 頁面清單

- `/` 首頁：搜尋（中英文遊戲名，伺服器端 ilike）、篩選（Switch / Switch 2、商品類型、
  試玩類型：免費 Demo／免費試玩／NSO 限時試玩）、排序、只看特價、只看我的收藏
  （需登入）、只看已購買（需登入，`?purchased=1`）、35 國切換與封鎖、遊戲卡片
  （封面、標題、最低價、歷史低價徽章、特價標記）、進站上方「已收藏且特價中」提醒、
  匯率 08:00 註明＋價格最後更新時間。
  搜尋／篩選／排序都在伺服器端做（`lib/data.ts` 的 `getGamesPage`），
  總數用 count exact，每頁 12 款（`?page=` 分頁）；價格／折扣排序與只看特價
  依賴 `games_with_price_stats` 檢視（見 supabase/migrations/20261117_homepage_price_stats.sql），
  檢視未建立時自動退回名稱排序，首頁不會壞。
  登入後，已購買的遊戲不顯示在遊戲牆／搜尋結果裡（伺服器端以
  `user_purchases` 排除，見 `lib/data.ts`）；總數顯示維持全站總數。
  只看我的收藏／只看已購買是使用者自己的清單，不排除已購買。
  注意：最低價排序用的是「全部國家」的最低價（檢視的統計欄位是全球的），
  卡片顯示的最低價仍依可見國家計算。
- `/games/[slug]` 詳細頁：價格表依台幣排序、最便宜高亮、比台版省多少、歷史低價徽章＋
  歷史低價金額、特價結束時間＋剩餘天數；留言區在價格上方（讚數排序、預設 5 則、
  其餘收在「顯示全部」）；遊戲讚；已購買切換（收藏按鈕旁，`user_purchases`，
  未登入導向登入頁；已購買的遊戲不顯示在首頁遊戲牆／搜尋結果裡）；點封面在新分頁開官方 YouTube 介紹影片
  （**沒有用 iframe 內嵌**，YouTube error 153 的教訓）；各區官方 eShop 首頁連結；
  已收藏且特價中時頁面有明顯提醒。
- `/ranking` 收藏排行 TOP 10，預設只顯示特價中，`?sale=all` 切全部。
- `/add` 已刪除：頁面由 shawn 從 GitHub 刪除（2026-11-23），現為 404（shawn：新增遊戲直接拔掉，用不到了）。
- `/login` 登入頁：Google / Discord 按鈕（`supabase.auth.signInWithOAuth`），
  頁面明寫「登入只用來做收藏，不收集任何 Gmail 或 Discord 資料、不存其他資料」。

## 等登入組的 API（前端已照合約呼叫，未登入回 401 時導向登入頁）

| 前端呼叫 | 合約 | 用在哪裡 |
|---|---|---|
| `POST /api/collections` `{ gameId }` → `{ collected }` | 切換收藏 | `CollectionButton.tsx`（卡片、詳細頁） |
| `POST /api/purchases` `{ gameId }` → `{ purchased }` | 切換已購買 | `PurchaseButton.tsx`（詳細頁，收藏按鈕旁） |
| `POST /api/likes` `{ gameId }` → `{ liked, count }` | 遊戲按讚 | `LikeButton.tsx`（詳細頁） |
| `POST /api/comments` `{ gameId, body }` → 留言物件 | 新增留言 | `CommentsSection.tsx` |
| `POST /api/comments/[id]/like` → `{ liked, count }` | 留言按讚 | `CommentsSection.tsx` |
| `GET /auth/callback`（登入組實作） | OAuth 回跳，登入按鈕 redirectTo 指向這裡 | `LoginClient.tsx` |

另外等登入組／資料組確認的事：

1. `collections`、`game_likes`、`comments`、`comment_likes` 的 RLS 政策：
   前端讀取用 anon key 直接 select（排行、讚數、收藏數、留言都靠它），
   若 RLS 擋住匿名讀取，首頁卡片會顯示 0 讚／0 收藏、留言區空白。
2. `comments` 表欄位：前端讀 `id / game_id / user_id / body / created_at`，
   作者名優先讀 `author_name`，其次 `nickname`，都沒有就顯示「玩家」。
   若登入組的 `POST /api/comments` 回傳欄位不同，請對照 `CommentsSection.tsx` 調整。
3. `has_demo` 對照：0 無試玩、1 免費 Demo、2 免費試玩（好友通行證等）、3 NSO 限時試玩、4 NSO會員遊戲
   （種子檔只有 0／1／2）。2 已確認為「免費試玩」（唯一一款是雙人成行，好友通行證免費試玩）。
   4 是 NSO 經典遊戲庫（紅白機／超任／N64／GB／GBA／MD／GC／VB 共 8 個系統的 app，2026-12-04
   以 SQL 把 26 列的 has_demo 設為 4，見 supabase/migrations/20261204_mark_nso_member_games.sql；
   未來新增 NSO app 時要再跑一次。注意：has_demo=4 的列是免費 app，本來就不進歷史低價／接近歷史低價。
4. 「新增遊戲」已於 2026-11-23 刪除：/add 頁面不存在（404），不再有瀏覽器端
   insert `games`／`prices` 的路徑。
5. 35 國清單（`lib/countries.ts`）含 SG / MY / TH 三國，種子檔 32 國價格沒有它們；
   資料組補上價格後自動出現，不需改前端。

## 已知缺口 / 注意事項

- Supabase 專案不存在、種子資料未匯入時，所有頁面顯示「尚無資料」空狀態（建置可通過，
  但站上是空的）。接上真實專案＋匯入種子後即有內容。
- 收藏／留言／按讚的寫入完全依賴登入組的 `/api/*`；在 API 上線前，點收藏／讚／留言
  會失敗並提示「需先登入」（或 404）。
- 登入按鈕的 `redirectTo` 是 `{origin}/auth/callback?next=...`，callback 由登入組實作；
  在它完成前，OAuth 登入無法走完流程。
- 價格與匯率的每日 08:00 更新由資料組的 cron 負責，前端只顯示 `updated_at`／`as_of`。
- 封面圖由資料組提供（`public/covers/`）；種子檔的 blob 路徑已做相容轉換，
  但若資料庫 `cover_url` 存的是其他格式，請對照 `resolveCoverUrl()` 調整。
- `user_purchases` 表尚未建立時（migration 未跑），已購買查詢回空、
  「已購買」按鈕寫入會失敗；跑完 `supabase/migrations/20261117_user_purchases.sql`
  後才真正可用。

## 已完成（2026-11-17 快取版）

- **新首頁 `/home`**（2026-11-23，shawn 定）：Shawn Game Studio 的大首頁
  （landing page）。2026-11-23 下午改版成遊戲選單風格：左邊放大圖標（SGS 標誌
  `public/sgs-logo.png`）＋招牌語「遊戲比價，從這裡開始」，右邊三個選單
  （SWITCH → `/switch-price`、PC GAMES → `/deals`、Gaming console → `/console`，
  inline SVG 圖標），最下面「關於我」（工作室／網站簡介，不編個人經歷；
  另放 shawn 給的社群：Instagram shawn1106_、Threads shawn1106_、Discord
  shawn1106（只有使用者名稱、不連無效連結）；贊助連結等他選好贊助網站再補）。
  下面兩組入口卡片（特價情報：`/upcoming`、`/near-low`、`/historical-low`；
  會員・收藏：`/nso`、`/ranking`、`/taiwan`）被 shawn 說用不太到、整組刪掉，
  那些頁面本身還在、只是不在 /home 列出來。本頁純靜態、不抓資料。
  導覽列加「首頁」連 `/home`、「Switch 比價」連 `/switch-price`，logo 也連
  `/home`；頁首左邊另有 SGS 標誌小圖標（同一張 `sgs-logo.png` CSS 裁切只取標誌）。
  比價牆 2026-11-23 從 `/` 搬到 `/switch-price`，`/` 導向 `/home`
  （`app/page.tsx` 只有 redirect；舊連結靠導向不會死）。
  - 2026-11-23 下午 shawn 否決了第一版做法（`/` 牆上方的「站內入口」卡片，
    會亂）：入口卡片已從 `/` 拆掉，比價牆恢復成只有牆本身（搜尋、篩選、排序、
    分頁不動）。準備上市與接近歷史低價是獨立列表頁（排行頁風格、
  每頁 12 款、與首頁同樣的 1 小時快取）。
  - 「準備上市」：`release_date` > 今天（台北日期），最近的先排；今天
    發售的不算（已上市，首頁牆上找得到）。資料來源：`games.release_date`
    （migration `supabase/migrations/20261118_add_release_date.sql`），
    目錄同步從各區來源（JP 搜尋 API sdate、EU Solr dates_released_dts、
    JP XML SalesDate、AU Algolia date_timestamp）順手寫入，舊遊戲用
    `scripts/backfill-release-dates.mjs` 從 EU Solr 批次回填。欄位還沒建
    或還沒有任何上市日資料時，頁面顯示「上市日期資料補充中」；有資料但
    沒有即將上市的遊戲時顯示「目前沒有即將上市的遊戲」。
  - 「接近歷史低價」：目前最低價（各區換算台幣的最小值）高於歷史低價
    且 ≤ 歷史低價 × 1.10（等於歷史低價的不算，那是已破底），依
    （最低價 ÷ 歷史低價）由小到大排，卡片顯示「比歷史低貴 X%」。
    未具名遊戲（`games.is_unnamed`）不列入——每日更新會幫它們寫歷史低價，
    特價結束漲價後比值會落進區間，若不排除就會以「未命名商品」出現在此頁。
- **未具名遊戲不上首頁／搜尋**：台港韓掃描掃出的無標題商品以
  `tw-<nsuid>`／`hk-<nsuid>`／`kr-<nsuid>` 佔位遊戲建檔（見
  `scripts/seed-unnamed-games.mjs`、DATA_NOTES.md §12.8），但
  `lib/data.ts` 的首頁查詢（`buildFilteredGamesQuery`，快取版與即時版共用
  的單一過濾點）會排除 `games.is_unnamed = true` 的遊戲；`POST
  /api/collections` 也擋下收藏未具名遊戲，所以不會透過收藏排行曝光。
  「準備上市」則因佔位遊戲的 `release_date` 為 NULL，本來就不列入。
  migration（`supabase/migrations/20261118_unnamed_games.sql`）還沒跑時，
  查詢會因欄位不存在而自動退回不過濾（此時尚無未具名遊戲，是安全的）；
  詳細頁直接輸入網址仍可打開（方便檢查）。
  - **首頁排序「上市日期：新 → 舊」**：資料庫端 `ORDER BY release_date
    DESC NULLS LAST`，沒有上市日的遊戲排在最後面、不被排除；欄位還沒建
    時自動退回名稱排序（快取 1 小時內恢復）。

## 已完成（2026-11-23：Steam＋Epic 輪播、首頁第一頁修正）

- **PC遊戲特價獨立頁面 /deals**（2026-11-23 上午先上首頁輪播，當天中午依 shawn 決定改成獨立頁面，輪播下架；當天下午再改成分頁框）：
  `app/deals/page.tsx`＋`components/DealCard.tsx`＋`components/DealsTabs.tsx`＋`lib/deals-carousel.ts`＋`lib/xbox-deals.ts`（檔名未改，內容已是 /deals 用）。
  伺服器端抓取、每小時快取（`lib/cached-data.ts` 的 `getCachedDealsPage`，key `deals-page-v7`；`getCachedXboxPcDeals`，key `xbox-pc-deals-v5`，revalidate 3600 秒），不每次載入頁面都打 API。
  只做台灣區（Steam `cc=TW`、Epic `country=TW&locale=zh-Hant`、Xbox `market=TW`），不加跨區切換——跨區帳號可能被鎖。
  頁面大標題與導覽列標籤都是「PC遊戲特價」（2026-11-23 從「Steam＋Epic＋Xbox 特價」改短）。
  上方四個平台分頁框（免費遊戲／STEAM／XBOX PC／PC Game Pass，`DealsTabs` client component，預設 Steam），點了不跳頁、不換路由，當下切換；面板永遠展開、不摺疊（2026-11-23：分頁框模式下摺疊沒意義，收合按鈕全部拿掉）。每平台取前 900 款（2026-11-24 從 510 改成 900），一次只顯示 30 款，在頁內翻頁（900 款剛好 30 頁）（頁碼用 `lib/pagination.ts` 的 `pageWindow`）。
  PC Game Pass 分頁（2026-11-23 新增）：Game Pass 最近新增（PC），詳見下方「訂閱新進遊戲」；下方接 Game Pass 方案價目（`MembershipServiceSection`，serviceId="game-pass"）。分頁永遠顯示，新進遊戲沒資料時只在遊戲區顯示空狀態。
  家機不在這頁：2026-11-23 12:17 shawn 改方向，Xbox 家機改去獨立頁 /console（見下方「家機特價頁」），本頁維持 PC 頁。
  Epic 只有免費遊戲（本週＋下週預告）；Epic 特價抓不到——免費遊戲那支公開 API 不含特價資料，特價要走的 Epic GraphQL 與商店瀏覽頁都被 403 擋下（2026-11-23 實測，連瀏覽器標頭也一樣），不要再試。
  Steam 取折扣最大的前 900 款：走特價搜尋 API（`search/results/?specials=1&cc=TW`，回 results_html 要解析；2026-11-23 實測台灣區特價中 15,020 款；`sort_by=Discount_DESC` 與 `_ASC` 順序相同、不支援折扣排序，所以抓前十頁 1000 列再在伺服器端按折扣大→小取前 900——注意這是「取回 1000 列裡的前 900」，不是全台灣 15,020 款裡的全域前 900；搜尋結果沒有特價截止日）。舊的 `featuredcategories` specials 只回 10 款精選，搜尋失敗時才當備援。
  Steam 限時免費領取（免費遊戲分頁的 Steam 部分）：同一支特價搜尋 API 裡折扣 100% 的品項（付費遊戲降到 0 元、可永久保留；特價寫「免費」，解析器要另外認出 final 0 元，舊版 `!final` 守衛會直接把 100% 列丟掉）。跟「免費遊玩」（F2P）分得開：F2P 沒有原價也不在 `specials=1` 的結果裡（2026-11-23 實測 `maxprice=free` 前 100 列全是 F2P、0 款 100%），100% 列必須有原價才算。抓法：前六頁解析後拆出 100% 列，另外再用 `sort_by=Price_ASC` 抓一頁（特價按最終價低→高排，0 元一定在最前面，一頁就能抓齊、不怕它排在 600 列之外），兩邊合併去重。2026-11-23 實測當週台灣區 100% 品項 0 款（Price_ASC 第一頁最便宜是 NT$ 11，沒有 0 元列），所以免費分頁目前只有 Epic 的 1 款預告——這是資料現況、不是 bug；有 100% 遊戲出現時會自動列進來。
  Xbox PC 取折扣最大的前 900 款（2026-11-24 從 510 改成 900；清單第 1–10 頁各 100 個 productId，Display Catalog 每批 50 個 id、最多 3 批並行補資料；總數約 500 款，頁面註明總數並連去微軟商店台灣區 PC 特價頁看完整清單）。
  原「XBOX」分頁標籤改為「XBOX PC」，免得跟家機頁混淆。
  Epic 取 `freeGamesPromotions`（TW，`discountSetting.discountPercentage === 0` 才是免費——實測回應沒有 `discountPrice` 欄位；進行中顯示「免費／領取截止日」，下週預告顯示「即將免費／開始日」，連去 Epic 商店）。
  單一來源失敗時只顯示其他來源；全部失敗時顯示空狀態、頁面不壞。
  首頁不再有輪播；入口改放新首頁 `/home`（2026-11-23 下午，`/` 牆上方
  的「站內入口」卡片被 shawn 否決、已拆掉）＋導覽列「PC遊戲特價」連結。
  注意：2026-11-23 實測 TW 本週無進行中免費遊戲（Mark of the Deep 只在 US 回應有），當時只有 1 款 Epic 下週預告（Bread and Fred，11/26 起免費）＋Steam 限時免費 0 款，這是資料現況、不是 bug。
  舊輪播元件 `components/DealsCarousel.tsx` 與舊 Epic 區塊 `components/EpicDealsSection.tsx` 已無引用，留在 repo 裡（push-files 不支援刪檔，之後要刪請用網頁上傳）。
- **首頁第一頁修正**（`lib/data.ts` 的 `buildFilteredGamesQuery`，快取版與即時版共用的單一過濾點）：
  沒選國家時，查詢階段就只撈預設可見國家（TW、HK）有價的遊戲參與排序與分頁（`price_country_list` 包含 TW 或 HK）。
  舊版先照全球特價排序分頁、再由前端依可見國家過濾，導致預設首頁第一頁 18 款 TW/HK 價格 0/18、整頁「可見國家尚無價格」（2026-11-20 驗證、2026-11-23 上線前再驗證仍是 0/18）。
  `?country=XX` 單一國家篩選、排除已購買、特價優先排序都保留；「只看我的收藏」不套用預設篩選（自己的清單不該因沒台港價而消失）。
  伺服器端只知道預設值 TW/HK（使用者 localStorage 的可見國家設定伺服器端看不到），實作以預設 TW/HK 為準。
  快取 key 依慣例 bump：`games-page-v2` → `games-page-v3`（部署不會清 Data Cache，舊項目留到過期；換 key 立刻重算）。
  2026-11-23 改走 cookie：瀏覽器改設定時把可見國家同步寫進 cookie `spc-visible-countries`
 （`ALL` 或逗號代碼；非法值視為預設 TW/HK），`app/page.tsx` 在查詢前用
  `lib/countries.ts` 的 `parseVisibleCountriesCookie` 讀它，`lib/data.ts` 依此撈遊戲
  （`ALL` 不做國家過濾、代碼清單只撈那些國家有價的、沒 cookie 用預設 TW/HK；
  `?country=XX` 優先於 cookie、「只看我的收藏」不套用國家篩選）。
  頁面載入時 `HomeClient` 會把 localStorage 的設定同步寫進 cookie 一次，設定變了就
  `router.refresh()` 讓伺服器端重查（重整後伺服器端範圍與瀏覽器端一致，不會循環）。
  快取：可見範圍字串放進 `GamesPagePublicArgs`，是 `unstable_cache` key 的一部分，
  不同設定不會共用同一份快取；靜態 key 再 bump：`games-page-v3` → `games-page-v4`。
  驗證（2026-11-23 上線後 curl 實測）：無 cookie → 4,891 款／第 1 / 272 頁；
  `ALL` cookie → 29,570 款／第 1 / 1643 頁；`?country=JP` → 13,231 款／第 1 / 736 頁；
  無效 cookie（`XX`）與 `TW,HK` cookie 都退回預設 4,891 款／第 1 / 272 頁。
  限制：特價統計（has_sale、min_sale_end）仍是全部國家的（見 migration `20261119_add_price_country_list.sql` 的已知限制），卡片上的最低價／特價徽章／特價至只看可見國家。

- **NSO 會員跨區比價頁 /nso**（2026-11-23，首頁第三張卡從 /deals 入口換成這頁；導覽列「PC遊戲特價」與 /deals 頁本身不動）：
  `lib/nso-prices.ts`（靜態查證價目表＋匯率快照（退回值）＋最便宜計算）＋`app/nso/page.tsx`（force-dynamic）＋`lib/cached-data.ts` 的 `getCachedNsoFx`（快取 key `nso-fx-v1`，每小時）＋`app/globals.css` 的 `.nso-notice`／`.cheapest-cell`／`.tw-row`。
  五個品項：一般 30 天／90 天／12 個月、家庭 12 個月、擴充個人／家庭 12 個月，另加兌換券（2 張組）最後販售價一欄；35 國全列（站上 35 國清單），每格寫當地幣別原價＋換算台幣，最便宜國家標 👑 最便宜，台灣列底色標示。匯率 2026-11-23 起改即時：伺服器端抓 open.er-api.com `v6/latest/USD`（USD 基準，每天 00:02 UTC 左右更新一次），每小時快取一次，頁面顯示即時抓到的日期；抓不到（斷線、回應異常、缺幣別）就退回 `lib/nso-prices.ts` 的 2026-11-23 靜態快照表，頁面照常顯示、只在匯率行註明是快照。價格表本身維持靜態不動（shawn：以官方網站為主，有人反應再說）。
  價目來源（查核日期 2026-11-23，詳見 lib/nso-prices.ts 檔頭）：底表 Bulbapedia（2025-11-18）；2026 年已證實調價的國家用新價——韓國 2026-07-01 漲價（1 個月 5,900、12 個月 24,900 等）、巴西 2026-03 降價（12 個月 109.90 等）、墨西哥／秘魯／智利／哥倫比亞／阿根廷 2026 年調價（墨西哥 12 個月 409、家庭 719；秘魯 1 個月 16、家庭 139；智利 1 個月 3,990、家庭 35,990；哥倫比亞家庭 139,900；阿根廷 1 個月 5,999）。調價後查不到的格子留「未查到」（韓國 90 天、墨西哥 90 天、阿根廷 12 個月／家庭等），絕對不編價格。
  兌換券：任天堂 2026-01-30 23:59 各區停售，已買的自購買日起 12 個月內有效（最晚 2027-01-30），不適用 Switch 2 專用遊戲；僅列最後販售價——日本 ¥9,980、美國 $99.98、英國 £84、香港 HKD 649（期間限定）；台灣未販售，其餘國家未查到。頁面有停售說明框。
  驗證（2026-11-23 上線後 curl 實測）：首頁第三張卡為 NSO 且連 /nso；/nso 回 200；台灣價 79／199／599／1,179／1,279／2,399 正確；兌換券標示已停售。

- **家機特價獨立頁 /console**（2026-11-23 12:17 shawn 改方向：家機不做 /deals 第四分頁，改獨立頁；/deals 維持 PC 頁，導覽列加「家機特價」入口；三大頁面是 PC（/deals）、家機（本頁）、SWITCH（首頁））：
  `app/console/page.tsx`＋`components/ConsoleTabs.tsx`（分頁框結構比照 DealsTabs，每頁 30 款）＋`lib/xbox-console-deals.ts`＋快取 `getCachedXboxConsoleDeals`（key `xbox-console-deals-v4`，2026-11-23 每頁 24 款→30 款時換的）。
  XBOX 家機：與 PC 版同一條管線（Reco 清單＋Display Catalog），只差平台 filter 為 Windows.Xbox；實測抽 50 款有 48 款是家機＋台幣折價（Forza Horizon 6、Gears of War: E-Day 等）。前 900 款（2026-11-24 從 510 改成 900，Reco 取 10 頁 1000 個 id）、折扣大→小，頁面註明台灣區總數（Reco totalCount 約 500）並連去微軟商店台灣區 Xbox 特價頁。
  PS 家機分頁（2026-11-23 上線，`lib/ps-deals.ts`＋快取 `getCachedPsDeals`，key `ps-deals-v10`，2026-11-24 空頁重掃＋本頁 maxDuration 拉到 60 時換的）：優惠清單來源不是之前卡住的 EMS 查詢（`getDefaultView`，hash 未知），而是同一支 GraphQL 的另一個 persisted 操作 `categoryGridRetrieve`，hash `4ce7d410a4db2c8b635a48c1dcec375906ff63b19dadd87e073f8fd0c0481d35`（公開文件 mrt1m/playstation-store-api 的 OperationSha256Enum；README 舊範例的 `9845afc0…` 實測也通）。2026-11-23 擴量：改抓優惠頁「所有優惠」→「檢視全部」的分類 `3f772501-f6f8-49b7-abac-874a88ca4897`（瀏覽器實測抓到的分類頁網址裡的 ID；`pageInfo.totalCount = 2862`，注意 totalCount 在 pageInfo 裡）。舊做法 SALES（`803cee19…`，總數 210）＋OFFERS（`16b8d09a…`，總數 150）聯集去重後只有 44 款，已棄用——那兩個分類不是完整優惠清單。
  關鍵：這個分類不是預先篩過折扣的——按發售日倒序第 1 頁 24 款裡 0 款有折扣；改用 sortBy `sales30` 倒序後，每頁幾乎全是有折扣的（offset 0～2800 抽 9 頁，每頁 19～24 款有折扣、其中 10～19 款 ≥50%）。該操作沒有折扣排序（只有 default／sales30／downloads30／productName／productReleaseDate／webBasePrice）也沒有折扣篩選，所以分段抓＋程式端篩選：sales30 倒序、每批 3 頁並行、抓滿 1621 款折扣 ≥50%（去重後）就停，最多 130 頁（2026-11-24 上限 900→1621；2026-11-24 全分類 2,864 款實測 ≥50% 去重後 1,621 款、整輪約 25 秒，仍在 Vercel 60 秒上限內；上限 200 時實測整輪 16 頁、232 款 ≥50%、7.1 秒）。空頁／失敗頁會重掃（隔 2 秒、5 秒各一次；2026-11-24 Vercel 兩輪掃描都停在 90 頁、live 只收到 1,378 款，缺的都在 offset 2160 之後的頁面，疑似 Sony 限流 Vercel 出口 IP，本機全掃 120 頁都通；本頁也加了 `export const maxDuration = 60`）。只列折扣 ≥50%（shawn：大致上抓到 -50% 就好），折扣大→小、前 1621 款；totalCount 是分類總數（2,864），shownCount 才是列出的 1621 款。同名去重（PS4／PS5 版留折扣最大、再留特價最低）。標頭要加 `apollo-require-preflight: true`＋`x-apollo-operation-name`，否則被擋 CSRF。價格抽 2 款對照未登入商店產品頁驗證過：Monster Harvest NT$590→59、Saints Row NT$890→133，內嵌 originalPriceValue／discountPriceValue（分）完全一致；擴量後再驗：《霍格沃茨之遗》PS5 版 NT$2,090→209、《無主之地3》季票同捆包 NT$2,090→689，也一致（注意產品頁內嵌多個 offer 物件，第一個 discountPriceValue 可能是「內含」那個的 0，要對主購買 offer 的那組比）。名稱尾巴的語言清單（如「 (日语, 简体中文, 繁体中文, 英语)」）顯示前去掉；圖片挑 media 的 FOUR_BY_THREE_BANNER（官方 CDN image.api.playstation.com），連結 `store.playstation.com/zh-hant-tw/product/<id>`；沒有特價截止日，subLine 放平台（PS4 · PS5）。
  2026-11-23 14:00 shawn 再定四分頁（順序固定）：XBOX 家機（預設）／XGP 家機／PlayStation／PS Plus——獨立的「🎫 會員方案」分頁拿掉，方案價目改放進 XGP 家機與 PS Plus 兩個分頁裡（新進遊戲在上、方案價目在下，各自呈現、不做對比表；見下方「會員方案」）。PS 分頁標籤與區塊標題從「PS」改成「PlayStation」。XGP 家機、PS Plus 兩個分頁永遠顯示（裡面有靜態方案價目），新進遊戲沒資料時只在遊戲區顯示「目前沒有資訊，請稍後再試」。
  驗證（2026-11-23 部署後 curl 實測）：/console 回 200、XBOX 家機分頁款數與內容正確、/deals 回四個分頁且無家機分頁、導覽列有「家機特價」；PS 分頁 200 款（首位《霍格沃茨之遗》PS5 版 -90% NT$209，第 200 款 -50%），與未登入商店頁價格一致。

- **訂閱新進遊戲**（2026-11-23，shawn：Xbox PC＋家機加本期 Game Pass 新進、PS 加 PS Plus 新進；只列本期／本月新進、不列整個目錄）：
  Game Pass（`lib/gamepass.ts`，快取 `gamepass-new-console-v1`／`gamepass-new-pc-v1`，revalidate 3600）：sigls v3 `catalog.gamepass.com/sigls/v3`，分類 recentlyadded `06323672-b8c8-43cc-b0de-32d5a9834749`（xbox.com `xgpcatPopulate-2025.js` 拆出），`platformContext` 家機=`ConsoleGen8;ConsoleGen9`、PC=`pc`，`subscriptionContext` ultimate=`cfq7ttc0khs0`；回應陣列 `[0]` 是清單 meta、`[1..]` 是 productId；Display Catalog 補標題／圖片／平台（PC 留 Windows.Desktop、家機留 Windows.Xbox；Play Anywhere 顯示「家機 · PC」）。sigls 沒有逐款加入日期，只能標「本期／近期新增」＋官方清單順序。實測：家機 31 款、PC 33 款。地雷：`id` 只能是裸 UUID（加 `,console,ultimate` → 400）、`platformContext` 不能寫 "console"（→ 400）、`subscriptionContext` 不能用 `GP_BIGID` 佔位（→ 400）。
  PS Plus（`lib/ps-plus.ts`，快取 `ps-plus-new-v1`，revalidate 3600）：PS Blog sitemap 自動發現當月文章——`blog.playstation.com/sitemap.xml` → `wp-sitemap-posts-recent.xml`（最近 40 篇）找 `/playstation-plus-game-catalog-for-/` 與 `/playstation-plus-monthly-games-for-/`，取 URL 日期最新的；分類頁 HTML 是空殼、抓不到連結，PS_PLUS 分類 categoryGridRetrieve 回 totalCount 0——兩條都是死路。解析 `<strong>遊戲名 | PS5, PS4</strong>`（解 HTML 實體；排除含 "PlayStation Plus"／"Game Catalog" 的標頭行）。標題對商店商品走 `getSearchResults`（hash `4df6284f…1958aa`，呼叫形式見 PS 特價段：無 nextCursor、languageCode "zh"、countryCode "TW"、標頭 `X-PSN-Store-Locale-Override: zh-hant-tw`）：先濾掉試玩版／DLC／附加包／升級包（搜尋常把試玩版排第一），再比對核心名稱（去平台／版本後綴；"Monster Train" 不可配 "Monster Train 2"），多個完全相符時選無版本標記者，最後退回搜尋第一個存活候選；配不到就跳過、絕不編造。實測 2026 年 11 月：目錄文 2026-11-10（8 款＋2 款 Premium 經典）＋每月遊戲文 2026-10-28（3 款），13 款全對應到商店商品。
  呈現：卡片沿用 `DealCard`（source "xbox"／"ps"，徽章「新進」、價位行寫訂閱包含、不寫價格）；/deals 的 PC Game Pass 分頁（PC 新進＋Game Pass 價目）、/console 的 XGP 家機分頁（家機新進＋Game Pass 價目）與 PS Plus 分頁（本月新進＋PS Plus 價目，標月份、附兩篇 PS Blog 來源連結）。

- **歷史低價頁 /historical-low**（2026-11-23，shawn 問：/near-low 的篩選是 1 < 最低價／歷史低價 <= 1.1，所以比值正好 = 1 的遊戲確實不在裡面）：
  內容全部是目前最低價 = 歷史低價（比值 = 1）的遊戲，首頁第四張卡（最右，「💰 歷史低價」，副標「X 款正在歷史低價」）連到本頁；原本三張卡（準備上市、接近歷史低價、NSO）不動。
  版式比照 /near-low：100 款一頁、直式卡片、排名徽章、最低價國家篩選（`NearLowCountryFilter` 加 `basePath` prop 共用）；排序是折扣最大優先（還沒特價過的遊戲也在歷史低價——原價就是最低價——排在後面），再按最低價由低到高。
  關鍵：不用 /near-low 的全掃描做法（13 頁全掃 12,175 列、常超時壞掉）。主路徑是 migration `supabase/migrations/20261123_add_is_at_historical_low.sql` 給 `games_with_price_stats` 加 `is_at_historical_low` 欄位（cheapest_twd = 歷史低價），DB 層單一查詢＋分頁（filter＋order＋range＋count=exact）；快取 key 另外開 `historical-low-page-v1`，不跟 near-low 共用。2026-11-23 實測比值 = 1 的具名遊戲 8,329 款（未具名 0 款）。
  欄位未建時自動改走備援：`prices.is_historical_low` 旗標由 DB 先篩選（2026-11-23 實測 9,396 列／9,282 款），程式端只做去重＋排序＋切頁，顯示前再用即時價格驗證一次、過期的剔掉；備援總數比主路徑多約 11%（旗標最多約 4 天沒更新），套用 migration 後自動切回主路徑。/near-low 本身不動（仍是暫停狀態，不要修它）。
  注意：migration 需 shawn 在 Supabase SQL Editor 執行（短檔案，手機可貼）；執行前頁面走備援、執行後走主路徑，兩邊都會動。

- **頁尾免責聲明**（2026-11-23，shawn 批准「省得麻煩 先加進去」）：全站共用頁尾在 `app/layout.tsx`（`.footer-sub`，12px 灰色），副行換成完整文案：「本站為非官方網站，與任天堂、索尼互動娛樂、微軟、Valve、Epic Games 無關。Nintendo Switch、PlayStation、Xbox、Steam、Epic Games 等名稱與商標屬各權利人所有。價格與特價資訊取自各官方商店公開資料，僅供參考，實際價格以商店頁面為準。」原副行只提任天堂，已被新文案涵蓋。

- **特價卡片徽章去中間點**（2026-11-23，shawn：/console 卡片「Xbox · -90%」的中間點容易混淆）：`components/DealCard.tsx` 的徽章 `{來源} · {折扣}` 改成兩個 span，`app/globals.css` 新增 `.deals-badge { display: inline-flex; gap: 12px; }`（`.badge` 的 inline-block 同權重、後出現的規則勝出）。DealCard 是 /deals 與 /console 共用卡片，兩頁一起改好；`components/DealsCarousel.tsx` 也有同樣寫法但該元件已無引用，不動。只改顯示，不改價格或折扣邏輯。

- **會員方案價目**（2026-11-23，shawn：PS 跟 Xbox 會員放同一頁、不用對比，各自差異寫上、讓玩家自己看）：`lib/membership-plans.ts`（靜態價目表）＋`components/MembershipTabs.tsx`（檔名沿用，內容已改：default export 是 `MembershipServiceSection({ serviceId })`，serviceId 只能是 `"game-pass"` 或 `"ps-plus"`，單一服務的方案價目區）＋`app/globals.css` 的 `.plan-grid`／`.plan-card` 等。2026-11-23 13:55 先從 /membership 移進 /console 第一分頁（第二層切換），14:00 shawn 再定：獨立分頁拿掉，方案價目改放進 /console 的 XGP 家機（Game Pass）與 PS Plus 兩個分頁裡（新進遊戲在上、方案價目在下）以及 /deals 的 PC Game Pass 分頁下方；兩家各自呈現、不做對比表。`app/membership/page.tsx` 只剩 `redirect("/console")`，導覽列不再單獨列會員方案。
  PS Plus 三方案：基本 12個月 NT$1,654（原 2,068，省20%）／3個月 750／1個月 290；升級 12個月 NT$2,616（原 3,488，省25%）／3個月 1,210／1個月 430；高級 12個月 NT$2,732（原 4,078，省33%）／3個月 1,430／1個月 500（截圖標「最超值」）。權益勾選照截圖：基本 6 項（每月遊戲、線上多人遊玩、專屬折扣、獨家組合包、雲端儲存 100GB、分享遊玩）、升級加遊戲目錄＋Ubisoft+ Classics、高級再加經典遊戲目錄＋遊戲試玩；12 個月優惠價至 2026/11/30（Black Friday）。
  Xbox Game Pass 四方案（前 14 天皆 $30，之後按月）：Essential $259（50+ 款、主機＋電腦）、Premium $349（200+ 款、發佈後一年內新遊戲、2 倍 Rewards）、Ultimate $449（400+ 款、首發當日新遊戲、EA Play＋Ubisoft+ Classics、4 倍 Rewards）、僅限電腦 $339（300+ 款、僅電腦、首發當日新遊戲、EA Play、2 倍 Rewards）；隨時可取消。
  來源與核對（2026-11-23）：價目是 shawn 傳的兩張官方商店截圖；權益用官方頁面再核對過一次——PS Plus 官方頁三級距勾選與截圖完全一致、基本 1 個月 NT$290 對得上（JSON-LD）；Xbox 官方頁四方案權益一致，但價格是遮罩的（$XX.XX，需登入），所以價格以截圖為準。頁面標註查核日期與來源，實際價格以商店為準。
  驗證（2026-11-23 部署後 curl 實測）：/membership 導向 /console；/console 的 XGP 家機與 PS Plus 分頁、/deals 的 PC Game Pass 分頁下方都有對應方案價目（PS 三方案、Xbox 四方案價格與權益正確）；導覽列不再單獨列會員方案。

- **改名「Shawn Game Studio」**（2026-11-23，shawn 決定：站名不要再用任天堂的「Switch」商標）：顯示名稱全站改成 Shawn Game Studio——`app/layout.tsx` 的 metadata title 與頁尾第一行、各頁 metadata title（/deals、/nso、/historical-low、/console、/taiwan/addons 的「｜Switch 遊戲比價」後綴）；SGS logo 不動；頁面內容的「Switch」平台名、遊戲描述不動（正當指名使用）。API 用的 User-Agent 字串（`switch-price-site/1.0` 等）不是顯示名稱，不動。
  網域已換（2026-11-23 shawn 在 Vercel dashboard 加了新網域 `shawn-game-studio.vercel.app`，已驗證 200；舊網域 `switch-price-site.vercel.app` 保留、還能用）。程式裡沒有寫死舊網址，不用改 code。連帶四處 shawn 同日都補完了：Vercel 環境變數 `NEXT_PUBLIC_SITE_URL`、Supabase Dashboard → Authentication → URL Configuration 的 Site URL 與 Redirect URLs、Google Cloud（switchgameinfo）與 Discord 應用程式的 OAuth redirect URI——新 `https://shawn-game-studio.vercel.app/auth/callback` 已加，舊的保留。Supabase 那段已驗證：authorize 帶新網域 callback 回 302 到 Google（接受）。⚠️ 更正（2026-11-23 驗證發現）：`NEXT_PUBLIC_SITE_URL` 被填成完整 callback 網址（`https://shawn-game-studio.vercel.app/auth/callback`），不是裸網域，結果 /auth/callback 會導向 …/auth/callback/login（404），登入是壞的；要改成 `https://shawn-game-studio.vercel.app`（不帶路徑）再重新部署。正確規則：`NEXT_PUBLIC_SITE_URL` 與 Supabase Site URL 都是裸網域，只有 Redirect URLs 條目與 Google／Discord 的 OAuth redirect URI 才加 `/auth/callback` 後綴。注意：改 `NEXT_PUBLIC_SITE_URL` 要重新部署才生效；站上目前沒有 og:url／canonical，所以沒有舊網域殘留的問題。GitHub repo 名（switch-price-site）不改；Google／Discord OAuth 應用程式顯示名（目前「Switch 遊戲比價」）先不動。

- **首頁快取中毒修復**（2026-11-23，shawn 回報：cookie TW,HK 時首頁 0 款＋「尚未匯入種子資料」橫幅，其他 cookie 都正常；DB 直接查 TW/HK 有 4,891 款）：原因不是查詢壞掉，是 12:57 跑 migration（DROP VIEW＋CREATE VIEW 的空窗）時 TW,HK 這把快取 key 寫進了空的／錯誤結果，`unstable_cache`（key `games-page-v4`，revalidate 3600）一直吐舊的空結果；頁面只要 total===0 且無篩選就顯示「尚未匯入種子資料」，文案也在誤導。
  三處改法：(1) 快取 key bump `games-page-v4` → `games-page-v5`，舊的空結果立刻失效；(2) 查詢失敗的空結果不再快取 1 小時——`lib/data.ts` 的 `GamesPageResult` 加 `error?: string | null`（`fetchGamesPagePublicCore` 最終失敗時回傳帶 error 的空結果），`lib/cached-data.ts` 的 `getCachedGamesPagePublic` 改成內外兩層：內層 `unstable_cache` 遇到 `result.error` 直接拋錯（Next 14.2.35 實測原始碼確認：`unstable_cache` 只在 cb 成功回傳後才呼叫 `cacheNewResult`，拋錯不會寫進 Data Cache，下次請求重新查詢），外層接住錯誤回傳帶 error 的空結果；(3) 橫幅分得出「查詢失敗」跟「資料庫真的沒遊戲」——`app/page.tsx` 狀態列 `pageRes.error` 時顯示「⚠️ 資料載入失敗，請稍後再試。」，真的 total=0 且無篩選時才顯示舊的「尚未匯入種子資料」；空狀態也一樣（`HomeClient` 加 `loadError` prop，失敗時顯示「⚠️ 資料載入失敗，請稍後再試。」而非「沒有符合條件的遊戲。」）。
  教訓：任何回傳「空結果」的查詢都要帶 error 區分，否則一次短暫錯誤就會被快取鎖住 1 小時；key bump 是同一類事故的標準解法（部署不會清 Data Cache）。

## 未來規劃（目前不做，只記下來）
