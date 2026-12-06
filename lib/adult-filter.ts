// 成人內容過濾（2026-12-04，shawn 的決定）：
// 站上所有遊戲列表預設不顯示成人內容（色情＋擦邊），只有使用者
// 「已登入＋已勾選顯示成人內容」才顯示（2026-12-04 16:21 改為
// 登入才能看，未登入時勾選框藏起來／顯示登入提示；判斷見
// lib/adult-auth.ts）。暴力 18+（GTA、惡靈古堡、Mortal Kombat 等）
// 不受影響，照常出現。純戀愛／乙女向遊戲不擋（2026-12-04 16:10
// 範圍確認：只擋「單純色情／擦邊那種」；邊界範例：生死格鬥
// 沙灘排球是正規主流遊戲，有性感元素也不擋）。
//
// 限制（不要假裝沒有）：只認「標題關鍵字」，資料庫沒有年齡分級
// 欄位，所以標題完全乾淨、又不在下面系列清單裡的色情遊戲還是
// 擋不到（shawn 已接受：即使補 ESRB／PEGI 也沒用，各國分級不一樣，
// 用正常封面藏擦邊的遊戲本來就很難查）。直接進遊戲詳情頁
// （/games/<slug>）不擋——使用者是自己點進去的，只擋列表／
// 推薦／抽獎這種「被動出現」的場面。
//
// 2026-12-04 擴充（shawn 截圖回報歷史低價頁被擦邊遊戲佔滿）：
// 標題沒有髒字、照樣大喇喇出現在列表上的系列，改以「系列名」擋。
// 每一批新增 pattern 都對資料庫驗證過（見下方各節註解），系列層級
// 優先、不列副標題；太寬的詞不加（girls／bikini／naughty／
// desire／passion／美女／寫真／写真／間違い探し／ドキドキ／
// 魅惑／trial 等裸詞都會誤殺正常遊戲，見「故意不加」）。
// 故意不加的（實測會誤擋正常遊戲）：
//   bikini（裸詞）→ 海綿寶寶 Battle for Bikini Bottom
//   naughty（裸詞）→ Arcade Archives NAUGHTY BOY、Jackbox Naughty Pack
//   desire／passion（裸詞）→ KONOSUBA、Magic City Detective、
//     網球王子 eternal passion
//   girls（裸詞）→ 太廣（River City Girls、DC Super Hero Girls、
//     ガールズ＆パンツァー、バンドリ等正常遊戲）
//   secret／private／romance → 太廣
//   美女（裸詞）→ 完蛋！我被美女包圍了（FMV 戀愛）、100人の美女とデート
//     （戀愛）、美女請別影響我成仙（修仙戀愛）等正常／戀愛遊戲
//   寫真（裸詞）→ 安琪莉可 Luminarise 圓夢寫真卡（13 款正規乙女 DLC）
//   写真（裸詞）→ 貓／熊貓／風景／恐怖照片腦力訓練遊戲（21 款正常）
//   間違い探し（裸詞）→ 36 款大半是正常腦力訓練（貓／狗／風景／歷史）
//   魅惑（裸詞）→ 魔界王子（乙女戀愛）、変貌カレシ（乙女）等
//   trial → Trials of Mana；get fit → Let's Get Fit（正常健身遊戲）
//   hot blood（裸詞）→ KEMCO 的 Nice Disc: The Last Hot Blood（正常 RPG）
//   魔物娘（裸詞）→ 魔物娘と不思議な冒険（地牢冒險，有實際玩法）
// 所以 bikini／desire／passion／美女只擋系列詞（bikini match、
// forbidden desire、dark passion、セクシー美女、水着美女等）。
// 已知誤殺（shawn 決定前先註明）：The Sexy Brutale（正常解謎冒險，
// PEGI 12）被 \bsex\w* 擋掉——它本來就被舊的 \bsexy\b 擋掉，
// 不是新誤殺；是否特別放行等他決定。
// 確認是正常／純戀愛、不加的（封面已看過）：Hotel Business Simulator
// （飯店經營模擬）、Kamikaze Lassplanes（T 級 VN＋彈幕射擊，
// Metacritic 均分 80）、Saga of the Moon Priestess（像素動作）、
// Super Geisha Neon（霓虹像素街機）、GET FIT Women's Fitness
// （健身遊戲）、LoveR Kiss（Dragami 戀愛遊戲）、Love Chemistry
// （戀愛約會 VN）、ドキドキ文芸部プラス！、Shantae、Little Rocket
// Lab、新テニスの王子様、ひめひび／神さまと恋ゴコロ／SWEET CLOWN／
// Money Parasite／月影の鎖／恋の花咲く百花園（TAKUYO 乙女向）、
// Revenge On Gold Diggers／God bless, or Goddess／心動戀旅：櫻花篇／
// 生まれ変わっても（真人戀愛 FMV）、DopePie Survivors 3D（倖存者
// 動作，有真玩法）、たまご娘の牧場（魔物娘農場模擬，有玩法）、
// 美女請別影響我成仙／學習（修仙戀愛）、完蛋！我被美女包圍了、
// 阿西美女室友、100人の美女とデート、まさか！下宿生が美女ですって？、
// モモコの火星ボウリング（G-MODE 保齡球）、プリンセスのジグソー
// パズル（兒童拼圖）、リラクゼーション技術（放鬆呼吸瑜伽）。
// 2026-12-04 16:40 後驗證、不加的（upcoming／near-low 批，封面皆已
// 看過）：制服カノジョ／制服カノジョ2（Entergram 戀愛 VN）、D.C.4
// （Entergram Da Capo 系列）、Royal Secret Love（乙女向戀愛）、
// Grisaia Phantom Trigger 08（Prototype 知名 VN，全齡）、雲上の
// フェアリーテイル（iMel 奇幻戀愛 VN）、阿西美女室友（真人 FMV 戀愛，
// 同完蛋！我被美女包圍了）、Yeah! Fighting Girl（roguelike 競技場
// 格鬥，ESRB T）、The Sun Shines Over Us（SOFT SOURCE 百合戀愛）、
// The Purge Club（CyberStep 恐怖／動作 VN，粉髮女孩拿刀是恐怖風）、
// 姉恋ごっこ（CyberStep 姊妹戀愛 VN）、美少女ストリーマーの秘密恋愛／
// SUMMER GIRLFRIEND／Shape of Happiness／Tale of the fallen Onmyoji／
// Spirit Swap／SENGOKU Princess／Probationary Girlfriend（皆 CyberStep
// 戀愛 VN，封面標準戀愛 VN 畫風）、The Savage Hypnotist's Puppets
// （CyberStep 催眠主題戀愛 VN，封面無擦邊證據——主題黑暗但無露骨
// 內容，不擋）、SELFY COLLECTION（Cocone 換裝遊戲）、Disgaea Refine
// （日本一軟體）、Scott Pilgrim（Ubisoft）、RIOT - Civil Unrest
// （Merge Games）、Slaycation Paradise（Merge Games 雙搖桿射擊，比基
// 尼造型但有真玩法，依 DOA 校準不擋）、YGGDRA UNION（Sting 戰略 RPG）。
// I Married a Dragon（Boys／Girls）目前仍被 anime boys／anime girls
// 擋住：屬工廠「育成・進化・約會」模具；若確認為純戀愛要放行，需
// allowlist 機制或接受誤擋，不可擅自拿掉 anime girls（67 款全擦邊）。
// 2026-12-04 新增擋的：Phuket Paradise（1 列，比基尼海灘）、まもっこ
// （1 列，兔女郎／女僕裝動漫女孩）——upcoming 批，封面已看過；
// スーパーリアル麻雀（PⅤ／PⅥ／P7／Graffiti 共 4 列，脫衣麻雀，
// CERO D，Gematsu 證實 strip mahjong）。Puzzle Boys（1 列，
// publisher Nerd Games，封面是海灘上打赤膊的肌肉男——男性版
// Puzzle Girls 式性感拼圖，按濕身型男／爆肌獸人先例：男版同工廠
// 照片拼圖也擋）。
// 2026-12-06 新上市漏網調查（shawn 截圖回報，皆 2026/12/03 上市）：
// Dark Fantasy Girls（17Studio）——擋，新增 `fantasy girls`（全 DB 2 列皆擦邊，
// 0 誤判）；描述明寫 jigsaw puzzles reveal fantasy heroines，封面床上半裸
// 天使／惡魔，ESRB T 也擋不住擦邊（分級不可靠，見下）。アイテムきせかえ！
// ハッピーストーリー（TT，¥378）——不擋：2 択ファッションクイズ，40 關，
// IARC 3+，兒童向換裝問答；おきがえ裸詞照舊不加。生まれ変わっても、まだ私に
// デートしろって言うの？（Kunyu Studio）——不擋：真人戀愛 FMV，IARC 12+（性的
// ほのめかし），同完蛋！我被美女包圍了／阿西美女室友的純戀愛 FMV 校準，2026-12-04
// 已驗過一次，本次重查結論不變。DONGDA Gangster（NiuGamer／ERGOU，2026/11/26
// 上市）——不擋：改編自孔二狗 4000 萬冊小說《東北往事》的真人黑幫 FMV 劇情片，
// ESRB M 是暴力／黑幫題材（同 GTA／惡靈古堡校準，暴力不受成人過濾影響），無色情內容。
// 分級欄位評估（2026-12-06）：DB 沒有 CERO／ESRB／PEGI 欄位（games 表 34 欄已確認，
// publisher 亦全為 NULL）；商店頁雖有分級（任天堂日版 IARC、美版 ESRB），但 ingestion
// 沒存、且分級擋不住擦邊（Dark Fantasy Girls 是 ESRB T），shawn 2026-12-04 已接受
// 分級不可靠，維持 title-only，不另開分級過濾。
// Dark Fantasy: Jigsaw Puzzle 一家（NAISU，2021，3 列）——不擋：描述是 gloomy
// portraits，PEGI 12（Sexual Innuendo），無證據顯示是性感拼圖；`fantasy girls`
// 也不會命中它們，留給 shawn 決定。
// 2026-12-04 16:59 後驗證、不加的（near-low 批，封面皆已看過）：
// Replica: Survivors（レプリカ：サバイバー，1 列）——封面 6 名白髮
// 動漫女孩、其中一名低胸大胸，但遊戲本身是倖存者類動作遊戲（拿刀
// 戰鬥姿勢、黑暗奇幻風），依 DopePie／Slaycation／Yeah! Fighting
// Girl 先例：有真玩法的動作遊戲、性感只在封面畫風，不擋（邊界，
// shawn 可推翻）；Speed Dates（1 列）——Dolores Entertainment 的
// FMV 互動約會遊戲（18 名女性、54 條路線、36 種結局、500+ 場景、
// 8 小時、ESRB Teen），有實質互動玩法，同阿西／完蛋！我被美女包圍
// 了（FMV 戀愛）不擋；Puzzle World: Neko Girls（1 列，17Studio）——
// 封面是穿正常服裝（連帽衫／圍巾）的貓耳動漫女孩站在夜晚城市，
// 無露骨內容，普通拼圖＋貓耳吉祥物，不擋。
//
// 2026-12-04 全站掃描合併（52,068 款全掃，建議新增擋掉 433 款；
// 其中 307 款已被上面規則擋住，剩下 126 款逐一驗證後：新增 pattern
// 擋掉 68 款，排除 58 款（戀愛／正常遊戲，見下）。最終重算（node
// 對 433 款 ID 跑最終 regex）：375 款已擋、58 款未擋且全是已驗證
// 的排除項。更正（2026-12-04 16:40 後驗證）：制服カノジョ 4 款
// （Entergram 戀愛 VN，封面是制服女學生、無擦邊）與 SUMMER
// GIRLFRIEND 2 款（CyberStep 夏日戀愛 VN，白襯衫微露但屬標準戀愛
// VN 封面）本來在掃描 BLOCK 裡，驗證後確認是純戀愛，已從 regex
// 移除；若 shawn 要擋，把 pattern 加回來即可。封面已看過的
// 邊界判定：Snapshot Girls（真人豹紋低胸）、となりに彼女のいる幸せ
// （制服女角煽情姿勢）、年上お姉さんの恋愛トレーニング、バナナを探せ
// 美少女脳トレ（比基尼）、アニメ ガールズ、美人OL（真人白襯衫短裙、
// 朝から夜まで完全密着＝偷窺向）、妄想デートコーデパズル（真人
// 晚禮服）、ニンジャガールズ（動漫女忍者拼圖，同 幻角／メディカル
// 模具）、SAEKO: Giantess Dating Sim（巨乳 fetish 約會模擬，全名
// 指定）——皆屬擦邊，擋；美少女校園／学園生活（正常校園戀愛封面）、
// ヒミツのこねこ美少女アイテム探し（紅帽 T 抱貓，可愛向）、
// Criminal Hearts（刺青肌肉男，乙女向壞男孩戀愛）、Cherry Girls
// vs Zombie／バンバンガールズ（殭屍／射擊動作遊戲，有真玩法，依 DOA
// 校準不擋）、Menhera Girls Ensemble（正常校園戀愛封面）、
// EmyLiveShow 其餘三款（How To Write a Bestseller／King of Desires／
// Dangers and Mysteries 皆無擦邊證據，只擋 Demons and Mistresses）——
// 不擋。裸詞 おきがえ 絕對不加：會誤殺おきがえしましょ～ニャン蔵＆
// クマ吉の脱出ゲーム～（兒童換裝逃脫遊戲）。
// 掃描 BLOCK 誤傷、已排除的（絕對不要加）：LoveR Kiss（Dragami 純戀愛）、
// Love Chemistry（戀愛約會 VN）、Love Elysion（純戀愛）、魔物娘
// 裸詞（會誤殺魔物娘と不思議な冒険地牢遊戲；只擋「魔物娘的 魅惑」）、
// モモコ裸詞（G-MODE 保齡球正常遊戲）、換裝裸詞（會誤殺女神異聞錄5
// 皇家版換裝套組 DLC）、100人の美女とデート／My Girlfriend is a
// Mermaid／Dream Daddy／LongStory／Motesolo／Dating Life／C14 Dating／
// K-pop Idols Dating／Speed Dating for Ghosts／Raptor Boyfriend／
// Dr. Frank's Build a Boyfriend／Probationary Girlfriend／Virtual
// Girlfriend Dating Simulator／Dungeon of Love／Kaichu（以上皆為
// 正常約會／戀愛遊戲）、Girlfriend from Hell（無封面、無擦邊證據）、
// BEAST Darling けもみみ（BL 戀愛）、Moe Yamauchi（Pure / Electric
// Love 角色名，戀愛遊戲）、Girlfriend from Hell（無封面、無擦邊證據）。
// 写真パズル／照片拼图（簡體）在全 DB 是 0 款，不用加。
//
// 單一真相來源：PORN_TITLE_RE / PORN_PG_PATTERN / isPornTitle。
// /api/gacha 與各列表頁都從這裡 import，不要各自複製一份。
// SQL 側（2026-12-04 16:59 改）：不要再把 PORN_PG_PATTERN 直接塞進
// PostgREST URL——pattern 目前 2517 字元，URL-encoded 後 9KB、
// title_zh＋title_en 各一次共 ~18.5KB，超過 Supabase／PostgREST
// 的 URL 上限（實測：雙份 1300 字元 ~4.7KB 還通、雙份 2000 字元
// ~12.9KB 就 empty reply），查詢直接失敗、頁面變「資料準備中」
// （historical-low／near-low／upcoming 皆然，且 fallback 只在欄位
// 缺失時才跑，不會救 URL 失敗）。改用 games.is_porn 生成欄位
// （migration supabase/migrations/20261204_add_is_porn_generated_column.sql，
// 由 PORN_TITLE_RE 同一份產生）：SQL 側只下 `.eq("is_porn", false)`，
// URL 剩幾十字元。部署順序：先跑 migration（shawn 在 Supabase SQL
// Editor 執行，驗證 `select count(*) from games where is_porn = true`
// 約 400–500 筆），再推程式碼——順序反了，列表頁會顯示資料準備中
// （fail-closed：寧可不顯示，也不漏色情遊戲）。pattern 日後有變動，
// 兩個 migration（RPC v2＋is_porn 欄位）要一起重產生。
// DEMO_TITLE_RE：demo 上架列（標題帶 體驗版／獨立 demo 一詞），
// 歷史低價頁用來排除 demo（demo 列沒有 has_demo 標記，has_demo
// 是「本體有沒有試玩」，demo 列本身 has_demo=0）。

/** 色情標題關鍵字（JS 正則）。注意：故意不含 `18+`——
 *  「Nintendo 64™ – Nintendo Classics 18+」是 NSO 的 18+ 專區 App，
 *  不是色情遊戲，含 `18+` 會誤擋。`18禁` 與 `r-18`／`r18` 保留。
 *  各批驗證依據（2026-12-04 對 DB 逐批驗證）：
 *  - `\bsex\w*` 取代舊的 `\bsex\b|\bsexy\b`：含 sex 的標題共 37 款
 *    全是 sex 字首（0 款 Essex／Middlesex／unisex 誤判），31 款 sexy
 *    ＋6 款 Fantasy Tavern Sextet；舊寫法漏 Sextet。
 *  - `fantasy girls`（2026-12-06）：全 DB 2 列——Hentai Fantasy Girls（已被 hentai 擋）＋Dark Fantasy Girls（2026-12-03 上市，17Studio 性感拼圖：描述明寫 jigsaw puzzles reveal fantasy heroines，封面是床上半裸天使／惡魔），0 誤判。裸詞 girls 本身仍不加。
 *  - `real girls?`：含 real girl 共 10 列，全是 Real Girls 系列。
 *  - `love chat`：2 列，Anime Love Chat Girls。`yummy girls?`：
 *    8 列 5 款（Honey Bloom、Mint Whisper、Peach Mirage…）。
 *  - `fantasy girls`：全 DB 2 列皆擦邊（見上），只擋這詞，不擋裸詞 girls。
 *  - X Girls 系列層級：sugoi girls 36、yabai girls 17、kawaii girls
 *    19、pretty girls 26、anime girls 67——全部擦邊，0 誤判。
 *  - 工廠量產戀愛批（排名 1225–1300，-60%、NT$286–369）：每系列
 *    1–4 列、publisher 全 NULL，只能用標題前綴擋；同一價段的
 *    Bee Simulator: The Hive、Darwin's Paradox!、THE LAST REMNANT
 *    Remastered 絕對不能擋（皆不在 pattern 內）。
 *  - 日文寫真拼圖批（NT$41、-53%）：フォトパズル全 DB 5 款皆是
 *    真人寫真拼圖；モンタージュパズル 5 款皆是同批；蒙太奇拼圖
 *    5 款皆是同批中文譯名；メロメロ 2 款皆是同批；おきがえパズル
 *    1 款。中文譯名列（NT$55）與日文原名是同一款，兩種都要覆蓋
 *    （照片拼圖／寫真拼圖／約會拼圖）。
 *  - waifu：31 列全是擦邊家族（Hentai Waifu、Moe Waifu H…）。
 *  - 幻角ガールズ／メディカルガールズ：封面已看過，動漫女孩拼圖。
 *  - スーチーパイ：脫衣麻雀（strip mahjong）系列，6 款。
 *  - セクシー美女／性感美女／水着美女／泳裝美女／美女ol／美女穿搭
 *    檢查／美女コーデチェック／アジア美女パズル／亞洲美女拼圖／
 *    美女のアクアパークパズル／美女水上樂園拼圖／ドキドキの瞬間／
 *    灼夏のプールサイド／けもみみ間違い探し／獸耳娘／きゅんかわ
 *    メイドパズル／魅惑の生活パズル／ごほうび間違い探し／魔物娘的
 *    魅惑／紳士拼圖／心動超萌女僕拼圖／cosplay女友／角色扮演美女／
 *    ドキドキショット／夢幻美女／癒し系美女／湯けむり美女／溫泉美女／
 *    リゾート美女／黒髪美女／黑髮美女／和美女一起／心動寫真／寫真記憶／
 *    美少女スナップ／beauties unveiled：各 1 列（或該系列全數），
 *    皆屬 real girl／美女拼圖批，封面或標題語義已確認。
 *  - 濕身型男／爆肌獸人：男版同工廠照片拼圖（濕身型男 1 款、爆肌
 *    獸人 2 款），同樣「照片本身就是內容、沒實際玩法」，一併擋。
 *  - アオハル！ヒロイン：NT$41／-53% 同價段、同間違い探し模具。
 *  - ドs上司：真人女性辦公室制服封面，NT$41／-53% 同批。
 *  - りっく☆じあ～す／ホッピングガールこはね：封面已看過，粉絲服務。
 *  - ボクがメイド／だらだら彼女／モン娘／コスプレ美女／ぶん殴れ／
 *    気になるあの子／気になるあの人：各 1 列，日文原名＋中文譯名皆覆蓋。
 */
export const PORN_TITLE_RE =
  /(?:hentai|eroge|\bero\b|\bsex\w*|porn|\br18\b|r-18|18禁|ecchi|\boppai\b|\bntr\b|futanari|ahegao|\berotic\b|\blewd\b|\bnude\b|nudity|\bstrip\b|エロ|色情|成人|情色|裸體|全裸|脫衣|巨乳|爆乳|調教|凌辱|痴漢|淫|援交|媚藥|性愛|做愛|露骨|hidden pleasure|photo girls|puzzle girls|puzzle boys|puzzle x|fashion girls|bad girls|good girls|triple trouble|bikini match|bikini beach|hidden girls|beach girls|panty|dirty little puzzle|call of beauty|real girls?|anime codex|match girls|temptation|seduction|seductive|harem|yandere|love island|cheerleader|anime girls|naughty neko|naughty school|naughty housewives|forbidden desire|fantasy desire|fantasy girls|dark passion|passion puzzle|passion fruits|love chat|yummy girls?|sugoi girls|yabai girls|kawaii girls|pretty girls|りっく☆じあ[～〜]す|ホッピングガールこはね|hospital romance|maid-sama|youtuber boys|youtuber girls|女神たちの恋物語|princess date diaries|garden of the greek god|how to steal your best friend's girlfriend|sky love|dino evolution|aphrodite evolve|kaiju girls|kaiju boys|incubus hearts|succubus hearts|pixel hunters|anime feet|vampire girls|vampire boys|cats vs internet|villain boys|villain girls|mom crush|sugar daddy crush|my pet seduced me|the arcana|rainbow romance|pool party girls|pool party boys|furry pride paradise|furry girls paradise|bug error 404|spa massage girls|spa massage boys|dangerous superheroes after dark|gods of olympus|goddesses of olympus|geisha's heart|farm love legend|anime school love|soft coven|four bloods academy|horror love|anime boys|神々の恋物語|カボチャ|フォトパズル|ボクがメイド|だらだら彼女|モン娘|コスプレ美女|ぶん殴れ|気になるあの子|気になるあの人|照片拼圖|寫真拼圖|約會拼圖|waifu|幻角ガールズ|メディカルガールズ|スーチーパイ|モンタージュパズル|蒙太奇拼圖|メロメロ|おきがえパズル|セクシー美女|性感美女|水着美女|泳裝美女|美女ol|美女穿搭檢查|美女コーデチェック|アジア美女パズル|亞洲美女拼圖|美女のアクアパークパズル|美女水上樂園拼圖|ドキドキの瞬間|灼夏のプールサイド|けもみみ間違い探し|獸耳娘|きゅんかわメイドパズル|魅惑の生活パズル|ごほうび間違い探し|魔物娘的 ?魅惑|慵懶女友|魅惑生活|紳士拼圖|心動超萌女僕拼圖|cosplay女友|角色扮演美女|濕身型男|爆肌獸人|アオハル！ヒロイン|ドs上司|心動寫真|寫真記憶|美少女スナップ|beauties unveiled|ドキドキショット|夢幻美女|癒し系美女|湯けむり美女|溫泉美女|リゾート美女|黒髪美女|黑髮美女|和美女一起|美女と一緒にフィットネス|キレイなお姉さん|snapshot girls|となりに彼女のいる幸せ|beach volleyball girls|beach volleyball boys|ビーチバレーガールズ|アイドル麻雀|shirogane maid club|どきどきメイド部|年上お姉さんの恋愛トレーニング|elder sister's love training|ビーチガールズ|ラブリー間違い探し|mommy's warm hot spring|ぽかぽかママ恋温泉|poolside girls kiss|poolside boys kiss|プールサイド美少女キス|プールサイド美少年キス|demons and mistresses|美少女脳トレ|青澀時光！女主角找不同|メイドさんのいる暮らし|眼鏡娘|お姉さんが食べたい|イケない彼女|イキすぎ|人妻jk|お姉さんを独り占め|beach boys|ビーチボーイズ|ビーチ・ボーイズ|girlfriend's betrayal|背信カノジョ|blackberry honey|制服男子パズル|制服型男拼圖|お色気|ドキドキサプライズ|誘惑：ある僧|オフィスの誘惑|アニメ ガールズ|熱帶之眼|メイドガールズ|美人ol|妄想デートコーデパズル|男生的我變成女僕|ニンジャガールズ|saeko: giantess dating sim|phuket paradise|まもっこ|スーパーリアル麻雀)/i;

/** 同一份關鍵字，供 PostgREST `imatch`（Postgres ARE，`~*` 不分大小寫、
 *  不需包 `.*`，不需加 `i` 旗標）。直接用 PORN_TITLE_RE.source，
 *  保證 JS 與 SQL 永遠同一份。
 *  用途（2026-12-04 16:59 起）：只供 migration 產生器使用——
 *  RPC v2（supabase/migrations/20261204_games_page_deals_order_hide_adult_v2.sql）
 *  與 games.is_porn 生成欄位（…/20261204_add_is_porn_generated_column.sql）
 *  都由這裡產生。不要再把它直接塞進 PostgREST 查詢 URL（見上方
 *  「單一真相來源」註解：pattern 太長會打爆 URL 上限）。
 *  重要（2026-12-04 實測）：Postgres ARE 裡 `\b` 不是字邊界，是
 *  backspace——`\berotic\b` 對「Sexy Erotic Xtreme Club」回 0 筆，
 *  而 `\yerotic\y` 正確命中。所以 SQL 版必須把 `\b` 換成 ARE 的
 *  字邊界 `\y`（`!~*`／`imatch` 皆然）。舊 migration 用 `\\b`
 *  是雙重錯誤（字串字面量＋backspace），牆的 RPC 因此擋不住
 *  sexy／erotic 等詞（實測：q=sexy＋hide_adult=true 仍回 20 款）。
 *  `\w` 在 ARE 是合法的字元類，不用換。 */
export const PORN_PG_PATTERN: string = PORN_TITLE_RE.source.replace(
  /\\b/g,
  "\\y"
);

/** demo 上架列標題（JS 正則）：「體驗版」或獨立的 demo 一詞。
 *  `\bdemo\b` 不會誤殺 Demon／Demolish／Democracy（demo 後面接
 *  字母就沒有字邊界）；全 DB 獨立 demo 一詞的只有真正的 demo
 *  （例如 OCTOPATH TRAVELER Prologue Demo）。`trial` 不用——
 *  會誤殺 Trials of Mana。 */
export const DEMO_TITLE_RE = /(?:體驗版|\bdemo\b)/i;

/** DEMO_TITLE_RE 的 Postgres ARE 版（同上，`\b`→`\y`）。 */
export const DEMO_PG_PATTERN: string = DEMO_TITLE_RE.source.replace(
  /\\b/g,
  "\\y"
);

/** 標題是否為 demo 上架列（只看標題）。 */
export function isDemoTitle(title: string | null | undefined): boolean {
  return !!title && DEMO_TITLE_RE.test(title);
}

/** 標題是否為色情遊戲（只看標題）。 */
export function isPornTitle(title: string | null | undefined): boolean {
  return !!title && PORN_TITLE_RE.test(title);
}

/** 遊戲是否為色情遊戲（中英文標題任一命中就算）。 */
export function isPornGame(game: {
  title_zh?: string | null;
  title_en?: string | null;
}): boolean {
  return isPornTitle(game.title_zh) || isPornTitle(game.title_en);
}

/** 顯示色情遊戲的 opt-in cookie 名稱。值為 "1" 才顯示；缺省或
 *  任何其他值＝預設隱藏。 */
export const ADULT_COOKIE_NAME = "sgs_show_adult";

/** 勾選框文案（2026-12-04 shawn 指定）：「顯示成人內容（需登入）」，
 *  18+ 不用特別顯示。AdultToggle 與 GachaClient 共用此常數。 */
export const ADULT_TOGGLE_LABEL = "顯示成人內容（需登入）";

/** cookie 值是否代表「顯示色情遊戲」。 */
export function isShowAdultCookieValue(
  value: string | undefined | null
): boolean {
  return value === "1";
}

/** 過濾只有 title 欄位的列表（例如 DealsCarouselItem[]）：hideAdult
 *  時去掉色情標題；showAdult 時原樣回傳。 */
export function filterPornItems<T extends { title: string }>(
  items: T[],
  hideAdult: boolean
): T[] {
  if (!hideAdult) return items;
  return items.filter((it) => !isPornTitle(it.title));
}

/** 過濾有中英文標題的遊戲列表（例如 GameWithPrices[]）：hideAdult
 *  時去掉色情遊戲；showAdult 時原樣回傳。 */
export function filterPornGames<
  T extends { title_zh?: string | null; title_en?: string | null },
>(games: T[], hideAdult: boolean): T[] {
  if (!hideAdult) return games;
  return games.filter((g) => !isPornGame(g));
}
