"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase-client";
import { cheapestPrice, isOnSale, isPriceOnSale, isVerifiedPrice, saleEndOf } from "@/lib/data";
import { COUNTRIES, DEFAULT_BLOCKED_CODES, demoLabel, eshopUrl, productTypeLabel } from "@/lib/countries";
import { formatRaw, formatTaipeiDate, formatTwd, isSaleEndingSoon, saleEndLabel, genreLabel, supportedLanguageLabels } from "@/lib/format";
import type { CommentItem, GameWithPrices, RelatedGameGroups } from "@/lib/types";
import CollectionButton from "./CollectionButton";
import PurchaseButton from "./PurchaseButton";
import LikeButton from "./LikeButton";
import CommentsSection from "./CommentsSection";
import RelatedGamesSection from "./RelatedGamesSection";
import CoverImage from "./CoverImage";
import CountrySettings from "./CountrySettings";

const BLOCKED_KEY = "spc-blocked-countries";

/** 人數範圍顯示（2026-12-04）：min＝max 顯示「1 人」，否則「1–4 人」；
 *  任一為空（未知）就不顯示。 */
function playerRange(
  min: number | null | undefined,
  max: number | null | undefined
): string | null {
  if (min == null || max == null) return null;
  return min === max ? `${min} 人` : `${min}–${max} 人`;
}

export default function GameDetailClient({
  game,
  initialComments,
  collectedByMe,
  purchasedByMe,
  related,
}: {
  game: GameWithPrices;
  initialComments: CommentItem[];
  collectedByMe: boolean;
  purchasedByMe: boolean;
  related: RelatedGameGroups;
}) {
  const router = useRouter();
  const [blocked, setBlocked] = useState<string[]>(DEFAULT_BLOCKED_CODES);
  const [blockedLoaded, setBlockedLoaded] = useState(false);
  const [isCollected, setIsCollected] = useState(collectedByMe);
  const [isPurchased, setIsPurchased] = useState(purchasedByMe);
  // 收藏數（樂觀更新用）：初始為伺服器給的數字，收藏／取消時 ±1。
  const [collectionsCount, setCollectionsCount] = useState(
    game.collections_count
  );
  // 收藏狀態的最新值（ref）：CollectionButton 的回呼可能拿到舊閉包，
  // 用 ref 擋重複更新（伺服器確認值＝樂觀值時不重複加減數字）。
  const collectedRef = useRef(isCollected);
  // 使用者已點過收藏：掛載時的資料庫回查（較晚回來）不得蓋掉使用者的操作。
  const userToggledCollectRef = useRef(false);
  const handleCollectedChange = useCallback((next: boolean) => {
    userToggledCollectRef.current = true;
    if (collectedRef.current === next) return;
    collectedRef.current = next;
    setIsCollected(next);
    setCollectionsCount((c) => c + (next ? 1 : -1));
  }, []);

  // 返回上一頁；沒有上一頁紀錄（例如直接開連結進來）時導向 /home。
  function goBack() {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
    } else {
      router.push("/home");
    }
  }

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(BLOCKED_KEY);
      if (raw) {
        const list = JSON.parse(raw) as string[];
        if (Array.isArray(list)) setBlocked(list);
      }
    } catch {
      // 忽略
    }
    setBlockedLoaded(true);
  }, []);

  useEffect(() => {
    if (!blockedLoaded) return;
    try {
      window.localStorage.setItem(BLOCKED_KEY, JSON.stringify(blocked));
    } catch {
      // 忽略
    }
  }, [blocked, blockedLoaded]);

  // 登入後從卡片收藏了這款遊戲，回到詳細頁時也要同步提醒狀態。
  useEffect(() => {
    const db = createSupabaseBrowserClient();
    db.auth.getUser().then(async ({ data }) => {
      if (!data.user) return;
      const { data: row } = await db
        .from("collections")
        .select("id")
        .eq("game_id", game.id)
        .eq("user_id", data.user.id)
        .maybeSingle();
      // 使用者還沒點過收藏時才用資料庫結果同步；點過了就以使用者的操作為準
      // （這次查詢可能在使用者點收藏之前就發出，回來時已過期）。
      if (!userToggledCollectRef.current) {
        const next = Boolean(row);
        collectedRef.current = next;
        setIsCollected(next);
      }
      const { data: purchaseRow } = await db
        .from("user_purchases")
        .select("id")
        .eq("game_id", game.id)
        .eq("user_id", data.user.id)
        .maybeSingle();
      setIsPurchased(Boolean(purchaseRow));
    });
  }, [game.id]);

  const visibleCountries = useMemo(() => {
    const blockedSet = new Set(blocked);
    return new Set(
      COUNTRIES.filter((c) => !blockedSet.has(c.code)).map((c) => c.code)
    );
  }, [blocked]);

  const visiblePrices = useMemo(
    () =>
      game.prices
        .filter((p) => visibleCountries.has(p.country))
        // 未確認價格排最後面，組內再依台幣價由低到高。
        .sort(
          (a, b) =>
            Number(isVerifiedPrice(b)) - Number(isVerifiedPrice(a)) ||
            (a.price_twd ?? Infinity) - (b.price_twd ?? Infinity)
        ),
    [game.prices, visibleCountries]
  );

  const cheapest = cheapestPrice(visiblePrices);
  const twPrice = game.prices.find((p) => p.country === "TW");
  const onSale = isOnSale(game.prices);
  const saleEnd = saleEndOf(game.prices);
  const hiddenCount = game.prices.length - visiblePrices.length;

  // 人數三段（2026-12-04）：有資料才顯示，未知就不顯示。
  const playersLocal = playerRange(
    game.players_local_min,
    game.players_local_max
  );
  const playersSystem = playerRange(
    game.players_system_min,
    game.players_system_max
  );
  const playersOnline = playerRange(
    game.players_online_min,
    game.players_online_max
  );

  // 類型小標籤（2026-12-06）：只顯示第一個、太長截斷（見 genreLabel）。
  const genreBadge = genreLabel(game.genre);

  // 支援語言（2026-12-06）：繁／簡放最前面，其餘照原始順序、去重；
  // 全部沒有回 []（下面整行不顯示）。
  const supportedLangs = supportedLanguageLabels(
    game.languages,
    game.has_chinese_trad,
    game.has_chinese_simp
  );

  // 比台版省多少：台版有價時才算；台版無價則不顯示。
  const savings =
    twPrice?.price_twd != null && cheapest?.price_twd != null
      ? twPrice.price_twd - cheapest.price_twd
      : null;

  // 畫廊（2026-11-26）：封面＋影片（youtube_id）＋截圖（games.screenshots），
  // 封面就是第 0 張，跟著一起輪播。輪播放在封面那個位置（detail-head 左邊），
  // 大小跟封面一樣；點圖片或放大鈕才進全螢幕 viewer。
  // 影片站內播放（2026-12-05）：點縮圖載入 youtube-nocookie iframe；
  // 2026-11-15 內嵌曾一直跳 error 153 才改外連，2026-12-04 CSP 已放行
  // YouTube、2026-12-05 用 Balatro 實測能播，才改回來。
  type GallerySlide =
    | { kind: "cover"; url: string }
    | { kind: "video"; youtubeId: string }
    | { kind: "image"; url: string };

  const slides: GallerySlide[] = useMemo(() => {
    const list: GallerySlide[] = [];
    list.push({
      kind: "cover",
      url: (game.cover_url ?? "/covers/placeholder.svg").trim() || "/covers/placeholder.svg",
    });
    if (game.youtube_id) {
      list.push({ kind: "video", youtubeId: game.youtube_id });
    }
    const shots = Array.isArray(game.screenshots) ? game.screenshots : [];
    for (const url of shots) {
      if (typeof url === "string" && url.trim() !== "") {
        list.push({ kind: "image", url: url.trim() });
      }
    }
    return list;
  }, [game.cover_url, game.youtube_id, game.screenshots]);

  const screenshotCount = slides.filter((s) => s.kind === "image").length;
  // 截圖編號：封面佔第 0 張、影片（若有）佔第 1 張，截圖從之後開始。
  const screenshotNo = (i: number) => i - (game.youtube_id ? 1 : 0);

  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [touchStartX, setTouchStartX] = useState<number | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const viewerOpen = viewerIndex !== null;
  const currentSlide = viewerIndex != null ? slides[viewerIndex] : null;

  // 頁內輪播（2026-11-26）：截圖直接在詳細頁上看，不用點一下就跳全螢幕。
  // 電腦按左右箭頭、手機左右滑動切換；點圖片或放大鈕才進全螢幕 viewer。
  const [carouselIndex, setCarouselIndex] = useState(0);
  const [carouselTouchX, setCarouselTouchX] = useState<number | null>(null);
  const [carouselImgFailed, setCarouselImgFailed] = useState(false);

  // 影片站內播放（2026-12-05）：點縮圖才載入 iframe。
  const [carouselVideoPlaying, setCarouselVideoPlaying] = useState(false);
  const [viewerVideoPlaying, setViewerVideoPlaying] = useState(false);

  // 切換投影片／開關 viewer 時停掉影片（iframe 卸載即停播）。
  useEffect(() => {
    setCarouselVideoPlaying(false);
    setViewerVideoPlaying(false);
  }, [carouselIndex, viewerIndex]);
  const carouselSlide = slides[carouselIndex] ?? null;
  const carouselPrev = () =>
    setCarouselIndex((i) => (i - 1 + slides.length) % slides.length);
  const carouselNext = () =>
    setCarouselIndex((i) => (i + 1) % slides.length);
  const openViewerAt = (i: number) => setViewerIndex(i);
  useEffect(() => {
    setCarouselImgFailed(false);
  }, [carouselIndex]);

  const closeViewer = () => setViewerIndex(null);
  const showPrev = () =>
    setViewerIndex((i) =>
      i == null ? i : (i - 1 + slides.length) % slides.length
    );
  const showNext = () =>
    setViewerIndex((i) => (i == null ? i : (i + 1) % slides.length));

  // 切換圖片時重設載入失敗狀態。
  useEffect(() => {
    setImgFailed(false);
  }, [viewerIndex]);

  // viewer 開著時：鍵盤左右鍵切換、ESC 關閉、鎖住背景捲動。
  useEffect(() => {
    if (!viewerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeViewer();
      else if (e.key === "ArrowLeft") showPrev();
      else if (e.key === "ArrowRight") showNext();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
    // showPrev/showNext 只依賴 slides.length，viewer 開關期間不變。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewerOpen]);

  return (
    <>
      <button type="button" className="btn back-btn" onClick={goBack}>
        ← 返回
      </button>
      <div className="detail-head">
        {/* 封面位置的輪播（2026-11-26）：大小跟封面一樣，封面是第 0 張，
         * 後面是影片＋截圖。電腦按左右箭頭、手機左右滑動切換；
         * 點圖片或放大鈕才進全螢幕。影片不內嵌，連 YouTube 新分頁。 */}
        <div
          className="cover-carousel"
          tabIndex={0}
          role="region"
          aria-roledescription="輪播"
          aria-label={`封面、影片與截圖，第 ${carouselIndex + 1} / ${slides.length} 張`}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") carouselPrev();
            else if (e.key === "ArrowRight") carouselNext();
          }}
          onTouchStart={(e) =>
            setCarouselTouchX(e.touches[0]?.clientX ?? null)
          }
          onTouchEnd={(e) => {
            if (carouselTouchX == null) return;
            const dx =
              (e.changedTouches[0]?.clientX ?? carouselTouchX) -
              carouselTouchX;
            if (dx > 50) carouselPrev();
            else if (dx < -50) carouselNext();
            setCarouselTouchX(null);
          }}
        >
          {carouselSlide && carouselSlide.kind === "video" ? (
            <div className="cover-carousel-video">
              {carouselVideoPlaying ? (
                <iframe
                  className="cover-carousel-video-frame"
                  src={`https://www.youtube-nocookie.com/embed/${carouselSlide.youtubeId}?autoplay=1&rel=0`}
                  title="官方介紹影片"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowFullScreen
                />
              ) : (
                <button
                  type="button"
                  className="cover-carousel-video-btn"
                  onClick={() => setCarouselVideoPlaying(true)}
                  aria-label="站內播放官方介紹影片"
                >
                  <img
                    className="cover-carousel-video-thumb"
                    src={`https://i.ytimg.com/vi/${carouselSlide.youtubeId}/hqdefault.jpg`}
                    alt="官方介紹影片縮圖"
                  />
                  <span className="cover-carousel-play">▶ 站內播放</span>
                </button>
              )}
            </div>
          ) : carouselSlide && !carouselImgFailed ? (
            <button
              type="button"
              className="cover-carousel-img-btn"
              onClick={() => openViewerAt(carouselIndex)}
              title="點一下放大看"
              aria-label={
                carouselSlide.kind === "cover"
                  ? "放大看封面"
                  : `放大看截圖 ${screenshotNo(carouselIndex)}`
              }
            >
              <CoverImage
                className="cover-carousel-img"
                src={carouselSlide.url}
                alt={
                  carouselSlide.kind === "cover"
                    ? game.title_zh
                    : `截圖 ${screenshotNo(carouselIndex)}`
                }
                onFinalError={() => setCarouselImgFailed(true)}
              />
            </button>
          ) : (
            <p className="cover-carousel-error">圖片載入失敗</p>
          )}
          {slides.length > 1 && (
            <>
              <button
                type="button"
                className="cover-carousel-nav cover-carousel-nav-prev"
                onClick={carouselPrev}
                aria-label="上一張"
              >
                ‹
              </button>
              <button
                type="button"
                className="cover-carousel-nav cover-carousel-nav-next"
                onClick={carouselNext}
                aria-label="下一張"
              >
                ›
              </button>
            </>
          )}
          <button
            type="button"
            className="cover-carousel-zoom"
            onClick={() => openViewerAt(carouselIndex)}
            title="放大看"
            aria-label="放大看"
          >
            ⤢
          </button>
          <span className="cover-carousel-counter">
            {carouselIndex + 1} / {slides.length}
          </span>
          {/* 手機版小提示（2026-11-26）：手機沒有左右箭頭，提醒可以滑動看圖；
           * 電腦版有箭頭，不用寫。 */}
          <span className="cover-carousel-swipe-hint">滑動查看圖片</span>
        </div>
        <div className="detail-info">
          <h1>{game.title_zh}</h1>
          {/* 三種語言標題（2026-12-04 合併 v3）：大標題中文、副標題日文、
           * 小標題英文；缺的語言跳過，與大標題相同的也不重複顯示。 */}
          {game.title_ja && game.title_ja !== game.title_zh && (
            <p className="muted">{game.title_ja}</p>
          )}
          {game.title_en &&
            game.title_en !== game.title_zh &&
            game.title_en !== game.title_ja && (
              <p className="muted">{game.title_en}</p>
            )}
          {(game.product_type === "dlc" || game.product_type === "bundle" || game.name_source === "titledb") && (
            <p className="muted">名稱來源：TitleDB 候選名（非官方譯名）</p>
          )}
          <div className="game-card-badges">
            <span className="badge badge-platform">{game.platform ?? "Switch"}</span>
            {genreBadge && <span className="badge badge-gray">{genreBadge}</span>}
            <span className="badge badge-gray">
              {productTypeLabel(game.product_type)}
            </span>
            {game.publisher && (
              <span className="badge badge-gray">{game.publisher}</span>
            )}
            {game.has_demo != null && game.has_demo > 0 && (
              <span className="badge badge-gray">{demoLabel(game.has_demo)}</span>
            )}
            {/* 人數／語言（2026-12-04）：有資料才顯示，未知就不顯示。 */}
            {playersLocal && (
              <span className="badge badge-gray">單機 {playersLocal}</span>
            )}
            {playersSystem && (
              <span className="badge badge-gray">鄰近主機 {playersSystem}</span>
            )}
            {playersOnline && (
              <span className="badge badge-gray">線上 {playersOnline}</span>
            )}
            {game.has_chinese_trad && (
              <span className="badge badge-gray">繁體中文</span>
            )}
            {game.has_chinese_simp && (
              <span className="badge badge-gray">簡體中文</span>
            )}
            {game.is_manual && <span className="badge badge-gray">玩家手動新增</span>}
          </div>
          {cheapest && (
            <p>
              最低價：{" "}
              <b style={{ color: "var(--cyan)", fontSize: 22 }}>
                {formatTwd(cheapest.price_twd)}
              </b>{" "}
              （{cheapest.country_name ?? cheapest.country}）
              {cheapest.is_historical_low && (
                <span className="badge badge-histlow"> 歷史低價</span>
              )}
              {onSale && <span className="badge badge-sale"> 特價中</span>}
            </p>
          )}
          {game.historical_low_twd != null && (
            <p className="muted">
              歷史低價：{formatTwd(game.historical_low_twd)}
              {cheapest?.is_historical_low ? "（目前就是歷史低價）" : ""}
            </p>
          )}
          {savings != null && savings > 0 && cheapest && (
            <p>
              比台版省{" "}
              <b style={{ color: "var(--green)" }}>{formatTwd(savings)}</b>
              {twPrice?.price_twd
                ? `（台版 ${formatTwd(twPrice.price_twd)}，省 ${Math.round(
                    (savings / twPrice.price_twd) * 100
                  )}%）`
                : ""}
            </p>
          )}
          {saleEnd && (
            <p className={isSaleEndingSoon(saleEnd) ? "sale-urgent" : "muted"}>
              特價結束：{saleEndLabel(saleEnd)}
              {isSaleEndingSoon(saleEnd) && (
                <span
                  className="sale-urgent-icon"
                  role="img"
                  aria-label="特價即將結束"
                >
                  ⚠
                </span>
              )}
            </p>
          )}
          {/* 支援語言（2026-12-06）：一行文字，繁／簡體中文特別標記
           *  （加粗＋青色）；沒資料整行不顯示。 */}
          {supportedLangs.length > 0 && (
            <p>
              支援語言：{" "}
              {supportedLangs.map((l, i) => (
                <span key={l.label}>
                  {i > 0 ? "、" : ""}
                  {l.isChinese ? (
                    <b style={{ color: "var(--cyan)" }}>{l.label}</b>
                  ) : (
                    l.label
                  )}
                </span>
              ))}
            </p>
          )}
          <div className="detail-actions">
            <LikeButton
              gameId={game.id}
              initialLiked={game.liked_by_me}
              initialCount={game.likes_count}
            />
            <CollectionButton
              gameId={game.id}
              initialCollected={isCollected}
              collected={isCollected}
              onCollectedChange={handleCollectedChange}
            />
            <PurchaseButton
              gameId={game.id}
              initialPurchased={isPurchased}
            />
            <span className="muted">
              ♥ {collectionsCount} 人收藏
            </span>
          </div>
        </div>
      </div>

      {isCollected && onSale && cheapest && (
        <div className="sale-banner" role="alert">
          <h2>🔥 你收藏的這款遊戲正在特價！</h2>
          <p>
            最低 {formatTwd(cheapest.price_twd)}（
            {cheapest.country_name ?? cheapest.country}
            {cheapest.discount_pct ? `，-${cheapest.discount_pct}%` : ""}）
            {cheapest.sale_end && `，${saleEndLabel(cheapest.sale_end)}`}。
            別錯過！
          </p>
        </div>
      )}

      <CommentsSection gameId={game.id} initialComments={initialComments} />

      <RelatedGamesSection groups={related} />

      <h2>💰 各區價格（依台幣由低到高）</h2>
      <CountrySettings blocked={blocked} onChange={setBlocked} />
      {hiddenCount > 0 && (
        <p className="muted">
          已隱藏 {hiddenCount} 個被封鎖國家的價格（在上方國家設定中恢復）。
        </p>
      )}
      {visiblePrices.length === 0 ? (
        <div className="empty">可見國家尚無價格。</div>
      ) : (
        <div className="price-table-wrap">
          <table className="price-table">
            <thead>
              <tr>
                <th>國家</th>
                <th className="num">當地售價</th>
                <th className="num">台幣約</th>
                <th>折扣</th>
                <th>特價結束</th>
                <th>更新於</th>
                <th>eShop</th>
              </tr>
            </thead>
            <tbody>
              {visiblePrices.map((p) => {
                const isCheapest = cheapest && p.id === cheapest.id;
                return (
                  <tr key={p.id} className={isCheapest ? "cheapest-row" : ""}>
                    <td>
                      {p.country_name ?? p.country}（{p.country}）
                      {isCheapest && (
                        <span className="badge badge-cheapest"> 最便宜</span>
                      )}
                      {isVerifiedPrice(p) && p.is_historical_low && (
                        <span className="badge badge-histlow"> 歷史低價</span>
                      )}
                    </td>
                    <td className="num">
                      {formatRaw(p.effective_raw, p.currency)}
                      {p.regular_raw != null &&
                        p.effective_raw != null &&
                        p.regular_raw !== p.effective_raw && (
                          <div className="muted">
                            <s>{formatRaw(p.regular_raw, p.currency)}</s>
                          </div>
                        )}
                    </td>
                    <td className="num">
                      <b>{formatTwd(p.price_twd)}</b>
                    </td>
                    <td>
                      {isPriceOnSale(p) && p.discount_pct ? (
                        <span className="badge badge-sale">
                          -{p.discount_pct}%
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>{p.sale_end ? saleEndLabel(p.sale_end) : "—"}</td>
                    <td>{formatTaipeiDate(p.updated_at)}</td>
                    <td>
                      <a
                        href={eshopUrl(p.country)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        前往 eShop ↗
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {viewerOpen && currentSlide && (
        <div
          className="gallery-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="影片與截圖"
          onClick={closeViewer}
        >
          <div className="gallery-topbar">
            <span className="gallery-counter">
              {(viewerIndex ?? 0) + 1} / {slides.length}
            </span>
            <button
              type="button"
              className="gallery-close"
              onClick={closeViewer}
              aria-label="關閉"
            >
              ✕
            </button>
          </div>
          <div
            className="gallery-stage"
            onClick={(e) => e.stopPropagation()}
            onTouchStart={(e) =>
              setTouchStartX(e.touches[0]?.clientX ?? null)
            }
            onTouchEnd={(e) => {
              if (touchStartX == null) return;
              const dx =
                (e.changedTouches[0]?.clientX ?? touchStartX) - touchStartX;
              if (dx > 50) showPrev();
              else if (dx < -50) showNext();
              setTouchStartX(null);
            }}
          >
            {currentSlide.kind === "video" ? (
              <div className="gallery-video">
                {viewerVideoPlaying ? (
                  <iframe
                    className="gallery-video-frame"
                    src={`https://www.youtube-nocookie.com/embed/${currentSlide.youtubeId}?autoplay=1&rel=0`}
                    title="官方介紹影片"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    allowFullScreen
                  />
                ) : (
                  <button
                    type="button"
                    className="gallery-video-btn"
                    onClick={() => setViewerVideoPlaying(true)}
                    aria-label="站內播放官方介紹影片"
                  >
                    <img
                      className="gallery-video-thumb"
                      src={`https://i.ytimg.com/vi/${currentSlide.youtubeId}/hqdefault.jpg`}
                      alt="官方介紹影片縮圖"
                    />
                    <span className="gallery-play-btn">
                      ▶ 站內播放官方介紹影片
                    </span>
                  </button>
                )}
                <a
                  className="muted"
                  href={`https://www.youtube.com/watch?v=${currentSlide.youtubeId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  在 YouTube 觀看
                </a>
              </div>
            ) : imgFailed ? (
              <p className="gallery-error">圖片載入失敗</p>
            ) : (
              <CoverImage
                className="gallery-img"
                src={currentSlide.url}
                alt={
                  currentSlide.kind === "cover"
                    ? game.title_zh
                    : `截圖 ${screenshotNo(viewerIndex ?? 0)}`
                }
                onFinalError={() => setImgFailed(true)}
              />
            )}
            {slides.length > 1 && (
              <>
                <button
                  type="button"
                  className="gallery-nav gallery-nav-prev"
                  onClick={showPrev}
                  aria-label="上一張"
                >
                  ‹
                </button>
                <button
                  type="button"
                  className="gallery-nav gallery-nav-next"
                  onClick={showNext}
                  aria-label="下一張"
                >
                  ›
                </button>
              </>
            )}
          </div>
          <p className="gallery-caption">
            {currentSlide.kind === "video"
              ? "官方介紹影片"
              : currentSlide.kind === "cover"
                ? "封面"
                : `截圖 ${screenshotNo(viewerIndex ?? 0)} / ${screenshotCount}`}
          </p>
        </div>
      )}
    </>
  );
}
