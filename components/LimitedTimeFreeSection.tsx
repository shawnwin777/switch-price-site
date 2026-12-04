"use client";

import { useState } from "react";
import Link from "next/link";
import { formatRaw, saleEndLabel } from "@/lib/format";
import { PLACEHOLDER_COVER } from "@/lib/data";
import CoverImage from "./CoverImage";

/** 限時免費區塊（/switch-price 牆頂，2026-12-04 shawn 決定）：
 *  標題列點一下可收起／展開（預設展開，跟 /gacha 的 Shorts 輪播
 *  同一套做法）；沒有資料時整個區塊不渲染（不要留空殼）。
 *  小卡片橫向滑動：封面（16:9 小圖）、標題、原價→免費、免費截止日；
 *  點卡片進遊戲詳情頁。限時免費的遊戲不會太多，不做大圖輪播。 */

/** 伺服器端傳來的精簡卡片資料（只含顯示需要的欄位）。 */
export interface LimitedTimeFreeCardItem {
  slug: string;
  title: string;
  coverUrl: string;
  /** 免費那筆價格列的原價（當地幣別）。 */
  regularRaw: number;
  currency: string | null;
  /** 免費那筆價格列的國家名。 */
  countryName: string;
  /** 免費截止日（ISO）。 */
  saleEnd: string;
}

export default function LimitedTimeFreeSection({
  items,
}: {
  items: LimitedTimeFreeCardItem[];
}) {
  const [open, setOpen] = useState(true);

  if (items.length === 0) return null;

  return (
    <section className="ltf-section" aria-label="限時免費">
      <button
        type="button"
        className="ltf-header"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="ltf-track"
      >
        <span className="ltf-title">
          <span className="ltf-icon" aria-hidden="true">
            ⏰
          </span>
          限時免費
          <span className="ltf-badge">{items.length} 款</span>
        </span>
        <span className="ltf-chevron" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
      </button>

      {open && (
        <div
          id="ltf-track"
          className="ltf-track"
          role="list"
          aria-label="限時免費遊戲列表"
        >
          {items.map((it) => (
            <Link
              key={it.slug}
              href={`/games/${it.slug}`}
              role="listitem"
              className="ltf-card"
              aria-label={`${it.title}：限時免費至 ${saleEndLabel(it.saleEnd)}`}
            >
              <span className="ltf-thumb">
                <CoverImage
                  src={it.coverUrl || PLACEHOLDER_COVER}
                  alt={it.title}
                  loading="lazy"
                />
              </span>
              <span className="ltf-card-title">{it.title}</span>
              <span className="ltf-card-price">
                <s>{formatRaw(it.regularRaw, it.currency)}</s>{" "}
                <b className="ltf-free">免費</b>
              </span>
              <span className="ltf-card-end">
                免費至：{saleEndLabel(it.saleEnd)} · {it.countryName}
              </span>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
