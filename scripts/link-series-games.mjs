/**
 * Switch 遊戲比價 — 同系列遊戲連結回填腳本
 * ============================================================
 * 把 product_type=game 的具名遊戲按「同系列」分群（標題比對），
 * 寫進 public.game_relations（relation_type='series'，migration
 * supabase/migrations/20261205_game_relations_add_series.sql，需先跑）。
 *
 * 重要區分（shawn 2026-12-04 特別交代）：
 *   - 「關聯遊戲」（series）：同系列的不同遊戲
 *     （寶可夢劍／盾／朱／紫、卡比各作、結城友奈 vol.1–8）。
 *     詳情頁顯示在「📚 同系列」區。
 *   - 「DLC／組合包」（dlc／bundle）：依附在「某一款特定本體」上
 *     （寶可夢朱 → 朱 DLC、朱 DLC 完整體），只屬於那款本體，
 *     由 scripts/link-related-games.mjs 處理，絕對不要混進 series。
 *     詳情頁顯示在「🧩 DLC／📦 組合包」區。
 *
 * 分群規則（完整推導與量測見 /tmp/series-analysis.mjs 實驗檔；
 * 此檔的規則與該實驗檔一致，改規則時兩邊要同步）：
 *   正規化：去 ®™©（要在 NFKC 之前，否則 ™ 會變成 "TM"），NFKC
 *     全半形統一、小寫、標點轉空白、羅馬數字轉阿拉伯數字；再拆音標
 *     （Pokémon → Pokemon，否則 é ≠ e，別名對不上），拆完必須 NFC
 *     重組——NFD 也會拆日文濁點（ド → ト＋゛）與韓文音節，不重組
 *     會讓所有日文比對失效。
 *   標題候選：title_zh 為主；title_en／title_ja 只有在「不是
 *     title_zh 的子字串」時才加入（排除 "Let's Go"、"DX"、
 *     "Nintendo Switch" 這類殘缺英文名；同 link-related-games 規則）。
 *   清理：去括號 → editionBase（去版本後綴：NS2 Edition／完整體／
 *     完全體／豪華版／Remastered 等）→ stripVolume（去 vol N／第N話／
 *     episode／part）→ stripLinePrefix（去復刻合輯線名前綴：
 *     アーケードアーカイブス／Arcade Archives／EGGコンソール／
 *     G-MODEアーカイブス／Console Archives／ツクールシリーズ——
 *     合輯線不是系列，剝掉後各遊戲按自己的名字分群）。
 *   系列 key：三語對照表優先（最長變體先比；變體 ≥6 字可無空格接續，
 *     如 韓国ドローン飛行ツアー南楊州市），否則最長共享 leading 前綴
 *     （CJK 字元前綴 ≥3 字，<5 字需 ≥5 款不同遊戲共用；拉丁 token
 *     前綴 ≥2 token，1 token 全面停用，2 token 需長度 ≥12 且首字
 *     不在 FIRST_TOKEN_STOP、第二字不是 'of'；CJK 候選必須含 CJK 字，
 *     避免混寫標題裡的純拉丁前綴如 "one" 誤併）。
 *   通用詞停用：CJK_GENERIC_STOP（ドローン／ウィッチ／マンハッタン／
 *     100ドア／スペース／ゾンビ／ドラゴン／オーバー／ハロウィン／
 *     フライ／オペレーション／キャット／フット／フォレスト／ミスター／
 *     エンジェル／キャッ；2026-12-04 補 プロジェクト／グラビティ／
 *     アルカナ）與 JUNK_KEYS（工具品牌／合輯線／Nintendo
 *     Switch 等；2026-12-04 補 "once upon a"／"the last hero"）——
 *     這些字開頭的遊戲不算同系列。別名排除 ALIAS_EXCLUDE
 *     （2026-12-04 補：trails 別名排除 "trails and traces"）。
 *     union-find：同一款遊戲的 zh／en／ja key 互連；只連
 *     product_type='game' 的具名列；editionBase 相同的配對跳過
 *     （同款重複列／另一代，edition 另外處理）；群組 rows > 100
 *     不產生（寶可夢正規系列 69 列，上限放 100 才不會跳過它）。
 *   寫入：一對無序配對只寫一列（game_id＝slug 較小者；
 *     fetchRelatedGames 兩邊都查，單向列就夠）；method＝
 *     series-alias（對照表命中）或 series-prefix（前綴命中）；
 *     confidence：群內任一成員有 alias key＝high，否則 medium。
 *
 * 量測（2026-12-04，母體為庫內具名本體 32,176 筆）：
 *   分群 2,096 群、7,064 列有 key；產生約 21,251 對（單向）。
 *   測試案例：結城友奈 8/8、卡比 22 列／26 款、寶可夢 69 列／92 款
 *     （中英日全併）、薩爾達 25 列／28 款、瑪利歐 53 列／65 款。
 *   隨機抽樣 24 群：22 群全對，1 群誤判（The Last Hero of
 *     Nostalgaia／Journey to the Unknown，共用 "the last hero"），
 *   1 群邊緣（SEGA Mega Drive Classics／NSO 版同線合輯）。
 *   已知殘留誤判極少且多為 2 款小群；發現誤連請回報補停用詞。
 *   2026-12-04 補差後又發現 15 對誤判（已從補差 SQL 剔除）：
 *     プロジェクト／グラビティ／アルカナ／トゥー（two）／once upon a／
 *     trails 別名誤咬／SHINOBI 美術書誤分類——本次已補停用規則
 *     （CJK_GENERIC_STOP＋JUNK_KEYS＋ALIAS_EXCLUDE），重跑不再產出；
 *     The Last Hero 那對已寫入的連結另用 DELETE SQL 拆開
 *     （series-relations-20261204-delete-last-hero.sql）；
 *     SHINOBI 美術書 product_type 另用 UPDATE SQL 修正
 *     （series-relations-20261204-fix-shinobi-artbook.sql）。
 *
 * 用法（在專案根目錄 ~/workspace/switch-price-site/ 執行）：
 *
 *   node scripts/link-series-games.mjs --dry-run
 *     只讀不寫：印出預計寫入的筆數與方法分布，並寫出
 *     data/series-relations-YYYYMMDD.json（連結資料檔）與
 *     <workspace>/series-relations-YYYYMMDD.sql（給 shawn 在
 *     Supabase SQL Editor 跑；用 slug JOIN games，合併後被刪的
 *     列自動跳過；ON CONFLICT DO NOTHING，重跑安全）。
 *     讀取可用 anon key（NEXT_PUBLIC_SUPABASE_ANON_KEY）。
 *
 *   node scripts/link-series-games.mjs --dry-run --data /tmp/dup/games.json
 *     用本地全量 dump 代替 Supabase 讀取（dump 格式：games 列陣列，
 *     含 id／slug／title_zh／title_en／title_ja（可選）／
 *     product_type／is_unnamed）。
 *
 *   NEXT_PUBLIC_SUPABASE_URL=https://<你的專案>.supabase.co \
 *   SUPABASE_SERVICE_ROLE_KEY=<service_role key> \
 *   node scripts/link-series-games.mjs --apply
 *     正式寫入 game_relations（冪等：重跑只新增、不重複建檔）。
 *     寫入前 migration 必須已跑（否則 upsert 會 404／PGRST205）。
 *
 *   加上 --emit <路徑> 指定連結資料檔輸出位置（預設
 *   data/series-relations-YYYYMMDD.json），--emit-sql <路徑>
 *   指定 SQL 輸出位置（預設寫到 --data 模式的同名 .sql，或
 *   ~/workspace/series-relations-YYYYMMDD.sql）。
 *
 * 連線：只用環境變數 NEXT_PUBLIC_SUPABASE_URL、
 *       SUPABASE_SERVICE_ROLE_KEY（寫入用）／NEXT_PUBLIC_SUPABASE_ANON_KEY
 *       （讀取用）。絕對不要把 key 寫進程式碼或 commit 進 repo。
 */

import { readFileSync, writeFileSync } from "node:fs";

// ============================================================================
// 正規化（與 scripts/link-related-games.mjs 相同邏輯，另加拆音標＋NFC 重組）
// ============================================================================

const PUNCT_RE =
  /[《》「」『』<>\[\]\(\)（）:：\-–—―/\\|"'’‘`.,，、·・~!！?？。♡#＃*＊]/g;
const ROMAN = {
  ii: "2",
  iii: "3",
  iv: "4",
  v: "5",
  vi: "6",
  vii: "7",
  viii: "8",
  ix: "9",
};

function norm(s) {
  if (s == null) return "";
  let t = String(s).replace(/[®™©]/g, "");
  t = t.normalize("NFKC").toLowerCase();
  // 拆音標：Pokémon → Pokemon（否則 é ≠ e，別名對不上）。
  // 注意：NFD 也會拆日文濁點（ド → ト＋゛）與韓文音節，strip 後必須
  // NFC 重組，否則日文比對全部失效。
  t = t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC");
  t = t.replace(PUNCT_RE, " ");
  t = t.replace(/\+/g, " ");
  t = t.replace(/\s+/g, " ").trim();
  return t
    .split(" ")
    .map((tok) => ROMAN[tok] ?? tok)
    .join(" ");
}

function stripParens(s) {
  return (s ?? "").replace(/\([^)]*\)|（[^）]*）/g, " ");
}

function hasCjk(s) {
  return /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(s);
}

// 去版本後綴：NS2 Edition／完整體／完全體／豪華版／Remastered 等。
// （與 link-related-games.mjs 的 EDITION_MARKERS 相同，另加
// for Nintendo Switch 2（夾在中間）、リマスター、おまとめセット。）
const EDITION_MARKERS = [
  /\s*nintendo\s+switch\s*2\s+edition\s*$/,
  /\s*switch\s*2\s+edition\s*$/,
  /\s*complete\s+edition\s*$/,
  /\s*remastered\s*$/,
  /\s*remaster\s*$/,
  /\s*deluxe\s+edition\s*$/,
  /\s*definitive\s+edition\s*$/,
  /\s*ultimate\s+edition\s*$/,
  /\s*game\s+of\s+the\s+year\s+edition\s*$/,
  /\s*goty\s+edition\s*$/,
  /\s*digital\s+deluxe\s+edition\s*$/,
  /\s*collector\s*s\s+edition\s*$/,
  /\s*special\s+edition\s*$/,
  /\s*limited\s+edition\s*$/,
  /\s*重製版\s*$/,
  /\s*完全版\s*$/,
  /\s*終極版\s*$/,
  /\s*豪華版\s*$/,
  /\s*決定版\s*$/,
  /\s*典藏版\s*$/,
  /\s*年度版\s*$/,
  /\s*加強版\s*$/,
  /\s*導演剪輯版\s*$/,
  /\s*完全收藏版\s*$/,
  /\s*hd\s*2d\s+remake\s*$/,
  /\s*remake\s*$/,
  /\s*完整體\s*$/,
  /\s*完全體\s*$/,
  /\s*for\s+nintendo\s+switch\s*2\s*/, // 夾在中間的「for Nintendo Switch 2」
  /\s*リマスター\s*$/,
  /\s*おまとめセット\s*$/,
];

function editionBase(n) {
  let b = n;
  let changed = true;
  while (changed) {
    changed = false;
    for (const pat of EDITION_MARKERS) {
      const nb = b.replace(pat, "").trim();
      if (nb !== b && nb) {
        b = nb;
        changed = true;
      }
    }
  }
  return b;
}

// 剝掉集數／卷數後綴：vol 1、vol.1、第1話、episode 1、part 1 等；
// 末尾純數字也剝（如 "Resident Evil 6" → "resident evil"），讓續作
// 併進同一系列群（不剝的話 2 代／3 代／4 代會各自成群）。
function stripVolume(n) {
  let b = n;
  b = b.replace(/\s*vol\.?\s*\d+\s*$/, "").trim();
  b = b.replace(/\s*第\s*\d+\s*[話卷集部篇章]\s*$/, "").trim();
  b = b.replace(/\s*episode\s*\d+\s*$/, "").trim();
  b = b.replace(/\s*part\s*\d+\s*$/, "").trim();
  b = b.replace(/\s*\d+\s*$/, "").trim();
  return b;
}

// 復刻合輯線名前綴：先剝掉，否則 "アーケードアーカイブス X" 會把整條線
// 併成一大群（合輯線不是系列；剝掉後各遊戲按自己的名字分群）。
const LINE_PREFIXES = [
  "アーケードアーカイブス",
  "arcade archives",
  "アケアカ",
  "eggコンソール",
  "eggconsole",
  "g modeアーカイブス",
  "g-modeアーカイブス",
  "console archives",
  "コンソールアーカイブス",
  "ツクールシリーズ", // RPG Maker 製作遊戲標籤，不是系列
];

function stripLinePrefix(n) {
  let b = n;
  for (const pre of LINE_PREFIXES) {
    if (b.startsWith(pre + " ") || b === pre) {
      b = b.slice(pre.length).trim();
      break;
    }
    if (b.startsWith(pre)) {
      b = b.slice(pre.length).trim();
      break;
    }
  }
  return b;
}

// ============================================================================
// 三語對照表（canonical -> variants，皆為 norm 後的形式）
// 格式：[canonical, zh變體..., en變體..., ja變體...]（不分欄，統一比對）
// 站上主流就是中、英、日三種語言，同一個系列的三種寫法都要連在一起。
// ============================================================================
const ALIASES = [
  ['pokemon', '寶可夢', 'pokemon', 'ポケモン', 'ポケットモンスター'],
  ['kirby', '卡比', '星之卡比', 'kirby', 'カービィ', '星のカービィ'],
  ['zelda', '薩爾達', '薩爾達傳說', 'zelda', 'the legend of zelda', 'ゼルダ', 'ゼルダの伝説'],
  ['mario', '瑪利歐', '超級瑪利歐', 'mario', 'super mario', 'マリオ', 'スーパーマリオ'],
  ['mario-kart', '瑪利歐賽車', 'mario kart', 'マリオカート'],
  ['mario-party', '瑪利歐派對', 'mario party', 'マリオパーティ'],
  ['pikmin', '皮克敏', 'pikmin', 'ピクミン'],
  ['animal-crossing', '動物森友會', '集合啦 動物森友會', 'animal crossing', 'どうぶつの森'],
  ['splatoon', '斯普拉遁', 'splatoon', 'スプラトゥーン'],
  ['xenoblade', '異度神劍', 'xenoblade', 'ゼノブレイド'],
  ['fire-emblem', '火焰紋章', '聖火降魔錄', 'fire emblem', 'ファイアーエムブレム'],
  ['dragon-quest', '勇者鬥惡龍', 'dragon quest', 'ドラゴンクエスト'],
  ['final-fantasy', '太空戰士', 'final fantasy', 'ファイナルファンタジー'],
  ['monster-hunter', '怪物獵人', '魔物獵人', 'monster hunter', 'モンスターハンター'],
  ['resident-evil', '惡靈古堡', '生化危機', 'resident evil', 'biohazard', 'バイオハザード'],
  ['sonic', '索尼克', '音速小子', 'sonic', 'ソニック'],
  ['mega-man', '洛克人', 'mega man', 'ロックマン'],
  ['castlevania', '惡魔城', 'castlevania', '悪魔城ドラキュラ'],
  ['kingdom-hearts', '王國之心', 'kingdom hearts', 'キングダムハーツ'],
  ['donkey-kong', '大金剛', 'donkey kong', 'ドンキーコング'],
  ['luigi', '路易吉', 'luigi', 'ルイージ'],
  ['yoshi', '耀西', 'yoshi', 'ヨッシー'],
  ['metroid', '銀河戰士', '密特羅德', 'metroid', 'メトロイド'],
  ['star-fox', '星際火狐', 'star fox', 'スターフォックス'],
  ['smash-bros', '任天堂明星大亂鬥', 'super smash bros', '大乱闘スマッシュブラザーズ'],
  ['ring-fit', '健身環', 'ring fit adventure', 'リングフィットアドベンチャー'],
  ['persona', '女神異聞錄', 'persona', 'ペルソナ'],
  ['shin-megami-tensei', '真女神轉生', 'shin megami tensei', '真 女神転生'],
  ['tales', '傳說', 'tales of', 'テイルズオブ'],
  ['octopath', '歧路旅人', 'octopath traveler', 'オクトパストラベラー'],
  ['atelier-ryza', '萊莎', 'atelier ryza', 'ライザ'],
  ['story-of-seasons', '牧場物語', 'story of seasons', '牧場物語'],
  ['rune-factory', '符文工廠', 'rune factory', 'ルーンファクトリー'],
  ['sword-art-online', '刀劍神域', 'sword art online', 'ソードアート オンライン'],
  ['god-eater', '噬神者', 'god eater', 'ゴッドイーター'],
  ['trails', '軌跡', 'trails', '軌跡'],
  ['mana', '聖劍傳說', '聖剣伝説'],
  ['saga', '浪漫沙加', 'ロマンシング サガ'],
  // 單字系列（泛用比對抓不到 1 token，必須寫進對照表）
  ['shantae', 'shantae', 'シャンティ'],
  ['bayonetta', 'bayonetta', 'ベヨネッタ', '蓓優妮塔'],
  ['undertale', 'undertale', 'アンダーテール'],
  ['celeste', 'celeste', 'セレステ'],
  ['cuphead', 'cuphead', 'カップヘッド'],
  ['ori', 'ori', 'オリ'],
  ['yakuza', 'yakuza', '龍が如く', '人中之龍'],
  ['hades', 'hades', 'ハデス', '黑帝斯'],
  ['stardew', 'stardew', 'スターデューバレー'],
  ['terraria', 'terraria', 'テラリア'],
  ['minecraft', 'minecraft', 'マインクラフト', '當個創世神'],
  ['fortnite', 'fortnite', 'フォートナイト'],
  ['overwatch', 'overwatch', 'オーバーウォッチ', '鬥陣特攻'],
  ['diablo', 'diablo', 'ディアブロ', '暗黑破壞神'],
  ['warcraft', 'warcraft', 'ウォークラフト', '魔獸'],
  ['starcraft', 'starcraft', 'スタークラフト', '星海爭霸'],
  ['doom', 'doom', 'ドゥーム', '毀滅戰士'],
  ['wolfenstein', 'wolfenstein', 'ウルフェンシュタイン'],
  ['dishonored', 'dishonored', 'ディスオナード'],
  ['fallout', 'fallout', 'フォールアウト', '異塵餘生'],
  ['skyrim', 'skyrim', 'スカイリム', '上古卷軸'],
  ['witcher', 'witcher', 'ウィッチャー', '巫師'],
  ['tekken', 'tekken', '鉄拳'],
  ['blazblue', 'blazblue', 'ブレイブルー', '蒼翼默示錄'],
  ['soulcalibur', 'soulcalibur', 'ソウルキャリバー', '劍魂'],
  ['naruto', 'naruto', 'ナルト', '火影忍者'],
  ['gundam', 'gundam', 'ガンダム', '鋼彈'],
  ['xenogears', 'xenogears', 'ゼノギアス'],
  ['xenosaga', 'xenosaga', 'ゼノサーガ'],
  ['fifa', 'fifa'],
  ['madden', 'madden'],
  ['granblue', 'granblue fantasy', 'グランブルーファンタジー', '碧藍幻想'],
  ['bravely-default', 'bravely default', 'ブレイブリーデフォルト'],
  ['chrono-trigger', 'chrono trigger', 'クロノ トリガー'],
  ['live-a-live', 'live a live', 'ライブアライブ'],
  ['ni-no-kuni', 'ni no kuni', '二ノ国'],
  ['korean-drone-tour', 'korean drone flying tour', '韓国ドローン飛行ツアー'],
  ['dragon-ball', 'dragon ball', 'ドラゴンボール', '七龍珠'],
];

// alias 變體 -> canonical（最長變體優先比對）
const aliasList = [];
for (const [canon, ...vars] of ALIASES) {
  for (const v of vars) aliasList.push([norm(v), canon]);
}
aliasList.sort((a, b) => b[0].length - a[0].length);

// 別名排除（2026-12-04 補）：某個別名變體誤咬不相關遊戲時，在這裡列出
// 排除標題前綴（norm 後形式）。只排除該標題，不動別名本身——
// "Trails and Traces" 是尋物解謎遊戲，不是軌跡系列，但真正的軌跡系列
// （Trails in the Sky／of Cold Steel／from Zero／to Azure／into Reverie
// 等）仍要靠 'trails' 別名連在一起，所以不能把別名本身縮小，只能排除。
const ALIAS_EXCLUDE = new Map([
  ["trails", ["trails and traces"]],
]);

function aliasMatch(cleaned) {
  // 先試完整標題，再試剝掉開頭修飾詞（super／new super／new／the），
  // 讓 "Super Mario Party" 對到 mario-party 而不是 mario。
  const tries = [cleaned];
  for (const pre of ["super ", "new super ", "new ", "the "]) {
    if (cleaned.startsWith(pre)) tries.push(cleaned.slice(pre.length));
  }
  for (const t of tries) {
    for (const [v, canon] of aliasList) {
      // 排除標題（如 trails and traces）：不匹配該別名，繼續找其他變體
      const excl = ALIAS_EXCLUDE.get(canon);
      if (excl && excl.some((e) => t === e || t.startsWith(e + " "))) continue;
      if (t === v) return canon;
      if (t.startsWith(v + " ")) return canon;
      // 無空格接續：日韓標題常把系列名跟副標連寫（如 韓国ドローン飛行ツアー南楊州市）。
      // 只放行較長變體（≥6 字），短變體（mario／kirby／zelda）仍須空格，避免誤咬
      // （如 マリオネット 誤判成 mario）。
      if (v.length >= 6 && t.startsWith(v)) return canon;
    }
  }
  return null;
}

// ============================================================================
// 泛用前綴 key：最長共享 leading 子字串（先建前綴索引）
// ============================================================================
const GENERIC_STOP = new Set([
  "super", "the", "new", "mega", "ultra", "big", "little", "my", "our",
]);
const JUNK_KEYS = new Set([
  "nintendo switch",
  "for nintendo switch",
  "nintendo switch online",
  "nintendo classics",
  "nintendo",
  "switch",
  "遊戲",
  "合集",
  "特別版",
  "pixel game maker series",
  "rpg maker",
  // 通用片語開頭不是系列（2026-12-04 補）：Once Upon a Jester／
  // Once Upon a Time on Halloween／Once Upon A KATAMARI 曾因共用
  // "once upon a" 被誤併；The Last Hero of Nostalgaia／Journey to
  // the Unknown 曾因共用 "the last hero" 被誤併（另見 DELETE SQL
  // series-relations-20261204-delete-last-hero.sql 拆開已寫入的配對）。
  "once upon a",
  "the last hero",
]);
// 通用 2 token 首字停用詞（ultimate battle、dark xx 等泛用詞；冠詞開頭的
// 2 token 如 the mysterious 也不是系列）
const FIRST_TOKEN_STOP = new Set([
  "the", "a", "an",
  "ultimate", "super", "mega", "ultra", "new", "dark", "dead", "last", "final",
  "lost", "hidden", "secret", "mystic", "magic", "dragon", "shadow", "night",
  "king", "war", "star", "moon", "sun", "sea", "sky", "land", "world", "city",
  "town", "hero", "legend", "quest", "adventure", "puzzle", "racing", "fighter",
  "warrior", "knight", "samurai", "ninja", "pirate", "zombie", "ghost", "demon",
  "angel", "witch", "wizard", "monster", "animal", "space", "galaxy", "planet",
  "robot", "cyber", "turbo", "hyper", "extreme", "deluxe", "classic", "retro",
  "arcade", "pocket", "mini", "tiny", "big", "little", "happy", "crazy", "battle",
  "sword", "shield", "crown", "throne", "empire", "kingdom", "castle", "dungeon",
  "fantasy", "mystery", "horror", "love", "dream", "time", "soul", "spirit",
  "heart", "blood", "fire", "ice", "thunder", "storm", "wind", "earth", "power",
  "force", "metal", "steel", "iron", "gold", "silver", "crystal", "diamond", "over",
]);
// 通用詞 CJK 停用：這些字開頭的遊戲不算同系列（地名／通用名詞／格式名／
// 節日主題／動物等皆非系列；發現新的誤連時往這裡加）
// 2026-12-04 補：プロジェクト（Project Highrise／Nimbus／Starship X
//   ↔ Project Neon 誤併）、グラビティ（Gravity Heroes／Thrust／
//   Trials／Rider ZERO 誤併）、アルカナ（Arcana Alchemia ↔ Arcana
//   Famiglia 誤併）。
const CJK_GENERIC_STOP = new Set([
  "ドローン", "ウィッチ", "マンハッタン", "100ドア", "スペース", "ゾンビ", "ドラゴン",
  "オーバー", "ハロウィン", "フライ", "オペレーション", "キャット", "フット",
  "フォレスト", "ミスター", "エンジェル", "キャッ",
  "プロジェクト", "グラビティ", "アルカナ",
]);

// 前綴索引：prefix -> Set<原始正規化標題>（去卷數「前」的標題，用來計 distinct 遊戲；
// 結城友奈 vol.1–8 清掉卷數後標題全相同，必須用原始標題計才算 8 款不同遊戲）
const cjkPrefixOriginals = new Map(); // char-prefix (去空白) -> Set<original>
const latinPrefixOriginals = new Map(); // token-prefix -> Set<original>

function buildPrefixIndex(pairs) {
  // pairs: [cleaned, original][]
  for (const [t, orig] of pairs) {
    if (hasCjk(t)) {
      const ns = t.replace(/ /g, "");
      for (let k = 3; k < ns.length; k++) {
        const p = ns.slice(0, k);
        if (!cjkPrefixOriginals.has(p)) cjkPrefixOriginals.set(p, new Set());
        cjkPrefixOriginals.get(p).add(orig);
      }
    } else {
      const toks = t.split(" ");
      for (let k = 1; k < toks.length; k++) {
        const p = toks.slice(0, k).join(" ");
        if (!latinPrefixOriginals.has(p)) latinPrefixOriginals.set(p, new Set());
        latinPrefixOriginals.get(p).add(orig);
      }
    }
  }
}

function genericKey(cleaned) {
  if (!cleaned) return null;
  // 工具品牌／合輯線開頭：整題不取泛用 key（別名已先處理過）
  for (const j of JUNK_KEYS) {
    if (cleaned === j || cleaned.startsWith(j + " ")) return null;
  }
  if (hasCjk(cleaned)) {
    const ns = cleaned.replace(/ /g, "");
    for (let k = ns.length - 1; k >= 3; k--) {
      const cand = ns.slice(0, k);
      // CJK 分支只取含 CJK 字的 key：混寫標題裡的純拉丁前綴（如 "one"）不是系列
      //（One Strike／One Step From Eden 曾因此被誤併）
      if (!hasCjk(cand)) continue;
      // 通用詞開頭（如 ドローン／ウィッチ／マンハッタン）不是系列：整題不取 key
      if (CJK_GENERIC_STOP.has(cand)) return null;
      if (JUNK_KEYS.has(cand)) continue;
      const n = cjkPrefixOriginals.get(cand)?.size ?? 0;
      // 短 key（<5 字）證據要更強：至少 5 款不同遊戲共用（如 ブロッ 只有 3 款就排除；
      // 真的短系列如 マリオ／ドラクエ 都有幾十款，不會被誤殺）
      if (n >= (k < 5 ? 5 : 2)) return cand;
    }
    return null;
  }
  const toks = cleaned.split(" ");
  // 1 token 泛用 key 全面停用（space／destiny／kingdom 等通用字不是系列）；
  // 單字系列由三語對照表覆蓋。
  for (let k = toks.length - 1; k >= 2; k--) {
    const cand = toks.slice(0, k).join(" ");
    if (JUNK_KEYS.has(cand)) continue;
    if (k === 2) {
      // "tears of"、"echoes of" 這類 "X of" 通用片語會誤連不相關遊戲
      const toks2 = cand.split(" ");
      if (toks2[1] === "of" || FIRST_TOKEN_STOP.has(toks2[0]) || cand.length < 12)
        continue;
    }
    if ((latinPrefixOriginals.get(cand)?.size ?? 0) >= 2) return cand;
  }
  return null;
}

// 每款遊戲的標題候選：zh 一定用；en／ja 只有在「不是 zh 的子字串」時才用
//（排除殘缺英文名，如 "Let's Go"、"Nintendo Switch"、"DX"；同 link-related-games 規則）
function gameTitles(g) {
  const out = []; // [cleaned, original]
  const nzh = norm(g.title_zh);
  const addTitle = (t) => {
    const orig = editionBase(norm(stripParens(t)));
    if (!orig) return;
    out.push([stripLinePrefix(stripVolume(orig)), orig]);
  };
  addTitle(g.title_zh);
  for (const extra of [g.title_en, g.title_ja]) {
    const nen = norm(extra);
    if (nen && nen !== nzh && !nzh.includes(nen) && nen.length >= 3) {
      addTitle(extra);
    }
  }
  return out;
}

function editionBaseOf(g) {
  const o = editionBase(norm(stripParens(g.title_zh)));
  const o2 = editionBase(norm(stripParens(g.title_en)));
  const o3 = editionBase(norm(stripParens(g.title_ja)));
  return o || o2 || o3;
}

// ============================================================================
// 分群（union-find）＋配對產生
// ============================================================================

const CAP = 100; // 群組 rows > 100 不產生（寶可夢正規系列 69 列，上限放 100 才不會跳過它）

function groupSeries(games) {
  const named = games.filter((g) => !g.is_unnamed && g.product_type === "game");
  const titlePairs = []; // [cleaned, original]
  const gameKeys = new Map(); // slug -> Set<key>（key 帶前綴：A:=alias, K:=generic）
  for (const g of named) {
    const titles = gameTitles(g);
    for (const [c, orig] of titles) titlePairs.push([c, orig]);
  }
  buildPrefixIndex(titlePairs);
  for (const g of named) {
    const keys = new Set();
    for (const [c] of gameTitles(g)) {
      const a = aliasMatch(c);
      if (a) keys.add("A:" + a);
      else {
        const k = genericKey(c);
        if (k) keys.add("K:" + k);
      }
    }
    if (keys.size > 0) gameKeys.set(g.slug, keys);
  }
  const parent = new Map();
  const find = (x) => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r);
    while (parent.get(x) !== r) {
      const n = parent.get(x);
      parent.set(x, r);
      x = n;
    }
    return r;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const k of new Set([...gameKeys.values()].flatMap((s) => [...s]))) {
    parent.set(k, k);
  }
  for (const keys of gameKeys.values()) {
    const arr = [...keys];
    for (let i = 1; i < arr.length; i++) union(arr[0], arr[i]);
  }
  const groups = new Map(); // root -> slugs
  for (const [slug, keys] of gameKeys) {
    const r = find([...keys][0]);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(slug);
  }
  const bySlug = new Map(named.map((g) => [g.slug, g]));
  const groupList = [...groups.values()].filter((s) => s.length >= 2);
  // 群內 key 性質：任一成員有 alias key＝high，否則 medium
  const groupMeta = new Map(); // root -> {alias:boolean}
  for (const [root, slugs] of groups) {
    let alias = false;
    for (const sl of slugs) {
      for (const k of gameKeys.get(sl) ?? []) {
        if (k.startsWith("A:")) alias = true;
      }
    }
    groupMeta.set(root, { alias });
  }
  return { named, bySlug, groupList, groups, groupMeta };
}

function buildPairs({ bySlug, groupList, groups, groupMeta }) {
  const pairs = []; // {aSlug, bSlug, method, confidence}
  const seen = new Set();
  let skippedGroups = 0;
  let skippedRows = 0;
  for (const slugs of groupList) {
    if (slugs.length > CAP) {
      skippedGroups++;
      skippedRows += slugs.length;
      continue;
    }
    // 找出這群的 root（任一成員的 key root）
    const root = [...groups.entries()].find(([, s]) => s === slugs)?.[0];
    const alias = root ? groupMeta.get(root)?.alias : false;
    const method = alias ? "series-alias" : "series-prefix";
    const confidence = alias ? "high" : "medium";
    for (let i = 0; i < slugs.length; i++) {
      for (let j = i + 1; j < slugs.length; j++) {
        const a = slugs[i];
        const b = slugs[j];
        if (a === b) continue;
        // editionBase 相同＝同款重複列／另一代，跳過（edition 另外處理）
        if (editionBaseOf(bySlug.get(a)) === editionBaseOf(bySlug.get(b))) continue;
        const [x, y] = [a, b].sort();
        const k = x + "|" + y;
        if (seen.has(k)) continue;
        seen.add(k);
        pairs.push({ aSlug: x, bSlug: y, method, confidence });
      }
    }
  }
  return { pairs, skippedGroups, skippedRows };
}

// ============================================================================
// Supabase REST（live 模式讀取／寫入用）
// ============================================================================

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

function restHeaders(json = true) {
  const key = SERVICE_ROLE_KEY ?? ANON_KEY;
  const h = {
    apikey: key,
    Authorization: `Bearer ${key}`,
  };
  if (json) h["Content-Type"] = "application/json";
  return h;
}

async function readAll(table, select, extra = "") {
  const rows = [];
  let offset = 0;
  for (;;) {
    const url =
      `${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${table}` +
      `?select=${encodeURIComponent(select)}&limit=1000&offset=${offset}${extra}`;
    const res = await fetch(url, { headers: restHeaders(false) });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`讀取 ${table} 失敗（HTTP ${res.status}）：${text.slice(0, 500)}`);
    }
    const page = await res.json();
    rows.push(...page);
    if (page.length < 1000) break;
    offset += page.length;
  }
  return rows;
}

async function postgrestUpsert(table, rows, onConflict) {
  const url = `${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      ...restHeaders(),
      Prefer: "resolution=merge-duplicates,return=representation",
    },
    body: JSON.stringify(rows),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`寫入 ${table} 失敗（HTTP ${res.status}）：${text.slice(0, 500)}`);
  }
  return res.json();
}

// ============================================================================
// SQL 產生（給 shawn 在 SQL Editor 跑；slug JOIN，合併後被刪的列自動跳過）
// ============================================================================

function sqlEscape(s) {
  return String(s).replace(/'/g, "''");
}

function buildSql(pairs, stamp) {
  const lines = [];
  lines.push(`-- 同系列遊戲連結回填（relation_type='series'）`);
  lines.push(`-- 產生：scripts/link-series-games.mjs，${stamp}`);
  lines.push(`-- 前置：先跑 supabase/migrations/20261205_game_relations_add_series.sql`);
  lines.push(`-- 寫入 ${pairs.length.toLocaleString()} 對（單向；fetchRelatedGames 兩邊都查）。`);
  lines.push(`-- slug 在合併後被刪的配對會被 JOIN 自動跳過；重跑安全（ON CONFLICT DO NOTHING）。`);
  lines.push(`-- 驗證（跑完執行）：`);
  lines.push(`--   SELECT count(*) FROM game_relations WHERE relation_type='series';`);
  lines.push(`--   SELECT * FROM game_relations WHERE relation_type='series' AND game_id IN`);
  lines.push(`--     (SELECT id FROM games WHERE slug LIKE 'vol-1%'); -- 結城友奈 vol.1 應有 7 筆`);
  lines.push(``);
  const CHUNK = 5000;
  for (let i = 0; i < pairs.length; i += CHUNK) {
    const chunk = pairs.slice(i, i + CHUNK);
    lines.push(`INSERT INTO public.game_relations (game_id, related_game_id, relation_type, method, confidence, source)`);
    lines.push(`SELECT ga.id, gb.id, 'series', v.method, v.confidence, 'link-series-games'`);
    lines.push(`FROM (VALUES`);
    lines.push(
      chunk
        .map(
          (p) =>
            `  ('${sqlEscape(p.aSlug)}','${sqlEscape(p.bSlug)}','${p.method}','${p.confidence}')`
        )
        .join(",\n")
    );
    lines.push(`) AS v(a_slug, b_slug, method, confidence)`);
    lines.push(`JOIN public.games ga ON ga.slug = v.a_slug`);
    lines.push(`JOIN public.games gb ON gb.slug = v.b_slug`);
    lines.push(`ON CONFLICT (game_id, related_game_id, relation_type) DO NOTHING;`);
    lines.push(``);
  }
  return lines.join("\n");
}

// ============================================================================
// CLI
// ============================================================================

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
}

const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
const dryRun = process.argv.includes("--dry-run") || !process.argv.includes("--apply");
const dataPath = arg("--data");
const emitJson = arg("--emit") ?? `data/series-relations-${stamp}.json`;
const emitSql =
  arg("--emit-sql") ??
  (dataPath
    ? dataPath.replace(/\.json$/, "") + "-series.sql"
    : `series-relations-${stamp}.sql`);

async function main() {
  let games;
  if (dataPath) {
    console.log(`讀取本地 dump：${dataPath}`);
    games = JSON.parse(readFileSync(dataPath, "utf8"));
  } else {
    if (!SUPABASE_URL || !(SERVICE_ROLE_KEY ?? ANON_KEY)) {
      throw new Error(
        "需要 NEXT_PUBLIC_SUPABASE_URL＋SUPABASE_SERVICE_ROLE_KEY（或 NEXT_PUBLIC_SUPABASE_ANON_KEY），或用 --data <本地 dump>"
      );
    }
    console.log("從 Supabase 讀取 games 全表…");
    games = await readAll(
      "games",
      "id,slug,title_zh,title_en,title_ja,product_type,is_unnamed",
      "&order=slug"
    );
  }
  console.log(`遊戲列：${games.length.toLocaleString()}`);
  const grouped = groupSeries(games);
  console.log(
    `具名本體遊戲：${grouped.named.length.toLocaleString()}，系列群組：${grouped.groupList.length.toLocaleString()} 群`
  );
  const { pairs, skippedGroups, skippedRows } = buildPairs(grouped);
  const byMethod = {};
  for (const p of pairs) byMethod[p.method] = (byMethod[p.method] ?? 0) + 1;
  console.log(`產生配對：${pairs.length.toLocaleString()} 對（單向）`, byMethod);
  if (skippedGroups > 0) {
    console.log(`跳過大群組：${skippedGroups} 群，共 ${skippedRows} 列（rows > ${CAP}）`);
  }
  // 測試案例
  const bySlug = grouped.bySlug;
  const showCase = (label, pred) => {
    const g = grouped.named.find(pred);
    if (!g) {
      console.log(`[${label}] 找不到測試遊戲`);
      return;
    }
    const keys = [];
    for (const [c] of gameTitles(g)) {
      const a = aliasMatch(c);
      keys.push(a ? "A:" + a : "K:" + (genericKey(c) ?? "-"));
    }
    const group = grouped.groupList.find((s) => s.includes(g.slug));
    console.log(
      `[${label}] ${g.title_zh}（${g.slug}）：keys=${keys.join(",")}，同群 ${group ? group.length : 0} 列`
    );
  };
  showCase("結城友奈", (g) => g.title_zh.includes("結城友奈") && g.title_zh.includes("vol.1"));
  showCase("卡比", (g) => g.title_zh.includes("星之卡比") && g.title_zh.includes("探索發現") && !g.title_zh.includes("Switch 2"));
  showCase("寶可夢朱", (g) => g.slug === "tw-70010000053969");
  showCase("薩爾達", (g) => g.slug === "totk");
  showCase("瑪利歐", (g) => g.slug === "mario-odyssey");

  const json = {
    generated_at: new Date().toISOString(),
    generator: "scripts/link-series-games.mjs",
    counts: {
      games: games.length,
      named_base_games: grouped.named.length,
      groups: grouped.groupList.length,
      pairs: pairs.length,
      skipped_groups: skippedGroups,
      skipped_rows: skippedRows,
    },
    pairs,
  };
  writeFileSync(emitJson, JSON.stringify(json, null, 2));
  console.log(`JSON 已寫出：${emitJson}`);
  writeFileSync(emitSql, buildSql(pairs, new Date().toISOString().slice(0, 10)));
  console.log(`SQL 已寫出：${emitSql}`);

  if (!dryRun) {
    if (!SERVICE_ROLE_KEY) {
      throw new Error("--apply 需要 SUPABASE_SERVICE_ROLE_KEY（anon key 沒有寫入權限）");
    }
    console.log("寫入 game_relations（分批 upsert）…");
    const rows = pairs.map((p) => ({
      game_id: bySlug.get(p.aSlug).id,
      related_game_id: bySlug.get(p.bSlug).id,
      relation_type: "series",
      method: p.method,
      confidence: p.confidence,
      source: "link-series-games",
    }));
    const BATCH = 500;
    let done = 0;
    for (let i = 0; i < rows.length; i += BATCH) {
      await postgrestUpsert(
        "game_relations",
        rows.slice(i, i + BATCH),
        "game_id,related_game_id,relation_type"
      );
      done += Math.min(BATCH, rows.length - i);
      console.log(`  已寫入 ${done}/${rows.length}`);
    }
    console.log("寫入完成。");
  } else {
    console.log("dry-run：未寫入資料庫。確認無誤後用 --apply 寫入，或把 SQL 交給 shawn 在 SQL Editor 跑。");
  }
}

main().catch((e) => {
  console.error("失敗：", e.message);
  process.exit(1);
});
