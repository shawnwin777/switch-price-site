"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { cheapestPrice, isOnSale, isPriceOnSale, saleEndOf, PLACEHOLDER_COVER } from "@/lib/data";
import { demoLabel, productTypeLabel } from "@/lib/countries";
import { formatTwd, isSaleEndingSoon, saleEndLabel, cardPlayersLabel, genreLabel } from "@/lib/format";
import type { GameWithPrices } from "@/lib/types";
import CollectionButton from "./CollectionButton";
import CoverImage from "./CoverImage";

export default function GameCard({
  game,
  visibleCountries,
}: {
  game: GameWithPrices;
  visibleCountries: Set<string>;
}) {
  const visiblePrices = game.prices.filter((p) =>
    visibleCountries.has(p.country)
  );
  const cheapest = cheapestPrice(visiblePrices);
  const onSale = isOnSale(visiblePrices);
  const saleEnd = saleEndOf(visiblePrices);
  const saleEndingSoon = saleEnd ? isSaleEndingSoon(saleEnd) : false;
  // 最便宜那筆價的折扣只在特價還沒結束時顯示；已過期的折扣
  // （特價至：已結束）不再掛 -% ，卡片改按一般價呈現。
  // 價格數字本身是 DB 最後抓到的價，下次價格輪抓才會更新為原價
  // （DB 沒有存原價的台幣換算值，卡片算不出真正的一般價）。
  const cheapestDiscount =
    cheapest && isPriceOnSale(cheapest) ? cheapest.discount_pct : null;
  const cheapestIsHistLow = cheapest?.is_historical_low ?? false;

  // 標籤區（2026-12-06）：人數＋類型＋繁中也放進來，一張卡最多六顆、超過不加
  // （卡片寬度固定，太多會擠亂）。優先順序：平台＞類型＞人數＞繁中＞商品類型＞
  // 歷史低價＞特價中＞試玩（試玩最不重要，滿六顆時先捨棄）。
  // 類型只取第一個、太長截斷（見 lib/format.ts genreLabel）；人數一顆
  // 就好（優先單機，見 cardPlayersLabel）。繁中只看 has_chinese_trad，
  // 只有簡中的不加（使用者只說了繁中）。沒資料的標籤直接不出現。
  const playersBadge = cardPlayersLabel(game);
  const genreBadge = genreLabel(game.genre);
  const badges: ReactNode[] = [
    <span key="platform" className="badge badge-platform">{game.platform ?? "Switch"}</span>,
    genreBadge ? (
      <span key="genre" className="badge badge-gray">{genreBadge}</span>
    ) : null,
    playersBadge ? (
      <span key="players" className="badge badge-gray">{playersBadge}</span>
    ) : null,
    game.has_chinese_trad ? (
      <span key="trad" className="badge badge-lang">繁中</span>
    ) : null,
    <span key="type" className="badge badge-gray">
      {productTypeLabel(game.product_type)}
    </span>,
    cheapestIsHistLow ? (
      <span key="histlow" className="badge badge-histlow">歷史低價</span>
    ) : null,
    onSale ? (
      <span key="sale" className="badge badge-sale">特價中</span>
    ) : null,
    game.has_demo != null && game.has_demo > 0 ? (
      <span key="demo" className="badge badge-gray">{demoLabel(game.has_demo)}</span>
    ) : null,
  ].filter(Boolean);
  const shownBadges = badges.slice(0, 6);

  // 整張卡片只有一個連結（封面＋內文全包，見下方）：之前圖片與標題
  // 是兩個獨立的 <Link>，第一下點圖片容易沒反應——除了 <img> 原生
  // 可拖曳會吃掉 click（見 CoverImage），.game-card:hover 上移 2px
  // 也會讓 mousedown／mouseup 落在不同的連結外。整卡單一連結後，
  // 點卡片任何位置都在同一個 <a> 內，點一次就導覽（跟 DealCard
  // 同一套做法）。收藏是 <button>、不能塞進 <a>，所以 foot 留在連結外面。
  return (
    <article className="game-card">
      <Link href={`/games/${game.slug}`} className="game-card-link">
        <CoverImage
          className="game-card-cover"
          src={game.cover_url ?? PLACEHOLDER_COVER}
          alt={game.title_zh}
          loading="lazy"
        />
        <div className="game-card-body">
          <h3 className="game-card-title">{game.title_zh}</h3>
        {game.title_en && game.title_en !== game.title_zh && !/^\d{14}$/.test(game.title_en) && <div className="game-card-en">{game.title_en}</div>}
        <div className="game-card-badges">
          {shownBadges}
        </div>
        {(game.product_type === "dlc" || game.product_type === "bundle" || game.name_source === "titledb") && (
          <div className="muted">
            名稱來源：TitleDB 候選名（非官方譯名）
          </div>
        )}
        <div className="game-card-price">
          {cheapest ? (
            <>
              <div className="price-label">
                最低價 · {cheapest.country_name ?? cheapest.country}
                {cheapestDiscount ? `（-${cheapestDiscount}%）` : ""}
              </div>
              <div className="price-value">
                {formatTwd(cheapest.price_twd)}{" "}
                <small>
                  {cheapest.currency} {cheapest.effective_raw}
                </small>
              </div>
              {game.historical_low_twd != null && (
                <div className="muted">
                  歷史低價：{formatTwd(game.historical_low_twd)}
                </div>
              )}
              {saleEnd && (
                <div className={saleEndingSoon ? "sale-urgent" : "muted"}>
                  特價至：{saleEndLabel(saleEnd)}
                  {saleEndingSoon && (
                    <span
                      className="sale-urgent-icon"
                      role="img"
                      aria-label="特價即將結束"
                    >
                      ⚠
                    </span>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="muted">可見國家尚無價格</div>
          )}
        </div>
        </div>
      </Link>
      <div className="game-card-foot">
        <span className="muted">
          👍 {game.likes_count} · ♥ {game.collections_count} 人收藏
        </span>
        <CollectionButton
          gameId={game.id}
          initialCollected={game.collected_by_me}
        />
      </div>
    </article>
  );
}
