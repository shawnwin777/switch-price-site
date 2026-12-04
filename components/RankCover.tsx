"use client";

import CoverImage from "./CoverImage";

// 排行榜封面圖（Client Component）：<img onError> 是事件處理器，
// 不能寫在 Server Component（app/ranking/page.tsx）裡，否則有收藏的遊戲
// 一出現就會整頁 server-side exception。抽出來是唯一需要互動的部分。
// 封面載入失敗時由 CoverImage 自動重試（cache-busting 繞過壞快取），
// 都失敗才換 placeholder。
export default function RankCover({
  src,
  alt,
}: {
  src: string;
  alt: string;
}) {
  return (
    <CoverImage
      className="rank-cover"
      src={src}
      alt={alt}
      loading="lazy"
    />
  );
}
