"use client";

import { useEffect, useState } from "react";
import type { ShortsVideo } from "@/lib/youtube-shorts";

/** YT Shorts 輪播（/gacha 標題正下方，2026-12-04 shawn 決定）：
 *  標題列點一下可收起／展開（預設展開），收起時只留標題列；
 *  橫向滑動卡片（直式 9:16，縮圖 i.ytimg.com、標題、日期）；
 *  手機一次 2 張半、桌機 6–7 張（見 app/globals.css .shorts-card）；
 *  點卡片在站內 lightbox 播 YouTube 影片，不跳離本站。
 *  videos 為空時整個區塊不渲染（RSS 抓不到就安靜隱藏）。 */

function formatTaipeiDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("zh-Hant-TW", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Taipei",
  }).format(d);
}

export default function ShortsCarousel({ videos }: { videos: ShortsVideo[] }) {
  const [open, setOpen] = useState(true);
  const [playing, setPlaying] = useState<ShortsVideo | null>(null);

  // lightbox 開著時按 Esc 關閉。
  useEffect(() => {
    if (!playing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPlaying(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playing]);

  if (videos.length === 0) return null;

  return (
    <section className="shorts-section" aria-label="最新 Shorts">
      <button
        type="button"
        className="shorts-header"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="shorts-track"
      >
        <span className="shorts-title">
          <span className="shorts-play" aria-hidden="true">
            ▶
          </span>
          最新 Shorts
          <span className="shorts-badge">每天自動更新</span>
        </span>
        <span className="shorts-chevron" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
      </button>

      {open && (
        <div
          id="shorts-track"
          className="shorts-track"
          role="list"
          aria-label="最新 Shorts 列表"
        >
          {videos.map((v) => (
            <button
              key={v.id}
              type="button"
              role="listitem"
              className={
                v.isPreviousWeekly
                  ? "shorts-card shorts-card-weekly-prev"
                  : v.isWeekly
                    ? "shorts-card shorts-card-weekly"
                    : "shorts-card"
              }
              onClick={() => setPlaying(v)}
              aria-label={`播放：${v.title}`}
            >
              {v.isWeekly && (
                <span
                  className={
                    v.isPreviousWeekly
                      ? "shorts-card-weekly-prev-badge"
                      : "shorts-card-weekly-badge"
                  }
                >
                  {v.isPreviousWeekly ? "上週快報" : "本週快報"}
                </span>
              )}
              <span className="shorts-thumb">
                <img
                  src={`https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`}
                  alt={v.title}
                  loading="lazy"
                />
                <span className="shorts-card-play" aria-hidden="true">
                  ▶
                </span>
              </span>
              <span className="shorts-card-title">{v.title}</span>
              <span className="shorts-card-date">
                {formatTaipeiDate(v.published)}
              </span>
            </button>
          ))}
        </div>
      )}

      {playing && (
        <div
          className="shorts-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={playing.title}
          onClick={() => setPlaying(null)}
        >
          <div
            className={
              playing.isWeekly
                ? "shorts-lightbox-frame shorts-lightbox-frame-wide"
                : "shorts-lightbox-frame"
            }
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="shorts-lightbox-close"
              onClick={() => setPlaying(null)}
              aria-label="關閉影片"
            >
              ✕
            </button>
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${playing.id}?autoplay=1&rel=0`}
              title={playing.title}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
            />
            <p className="shorts-lightbox-title">{playing.title}</p>
          </div>
        </div>
      )}
    </section>
  );
}
