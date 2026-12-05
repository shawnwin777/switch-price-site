"use client";

import { useEffect, useRef, useState } from "react";
import { PLACEHOLDER_COVER } from "@/lib/data";

// 遊戲封面圖共用元件：載入失敗自動重試，都失敗才換 placeholder。
// 背景（2026-12-04，shawn 回報）：圖片有時載入不出來；舊做法是
// onError 直接換 placeholder，等於放棄一張本來重試就可能成功的圖。
// 重試方式：cache-busting 參數 ?sgs_retry=N（N 遞增）——PWA service
// worker 的 game-covers 是 CacheFirst、快取 key 含完整 URL（含 query），
// 換參數就等於 cache miss、強制走網路，壞掉的快取項目就繞過去了
// （類似手動 Ctrl+F5 硬重整）；瀏覽器 HTTP 快取同理。
// 最多重試 3 次（間隔 300ms），都失敗才換 placeholder；placeholder
// 本身失敗不再重試。src 換了就重設重試次數（詳情頁 carousel 切圖用）。

const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 300;

function withRetryParam(url: string, n: number): string {
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}sgs_retry=${n}`;
}

export default function CoverImage({
  src,
  alt,
  className,
  loading,
  onFinalError,
}: {
  src: string | null | undefined;
  alt: string;
  className?: string;
  loading?: "lazy" | "eager";
  /** 全部重試都失敗（已換成 placeholder）時呼叫；詳情頁用來顯示「圖片載入失敗」。 */
  onFinalError?: () => void;
}) {
  const baseSrc = src ?? PLACEHOLDER_COVER;
  const [currentSrc, setCurrentSrc] = useState(baseSrc);
  const retriesRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentSrcRef = useRef(currentSrc);
  currentSrcRef.current = currentSrc;
  const finalErrorRef = useRef(onFinalError);
  finalErrorRef.current = onFinalError;

  // src 換了（carousel 切圖、卡片換遊戲）：清掉待重試的 timer，
  // 重設重試次數與顯示的 URL。
  useEffect(() => {
    if (timerRef.current != null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    retriesRef.current = 0;
    setCurrentSrc(baseSrc);
  }, [baseSrc]);

  useEffect(() => {
    return () => {
      if (timerRef.current != null) clearTimeout(timerRef.current);
    };
  }, []);

  const handleError = () => {
    // 已經是 placeholder（或根本沒圖）：不再重試。
    if (currentSrcRef.current === PLACEHOLDER_COVER) return;
    if (retriesRef.current >= MAX_RETRIES) {
      setCurrentSrc(PLACEHOLDER_COVER);
      finalErrorRef.current?.();
      return;
    }
    retriesRef.current += 1;
    const attempt = retriesRef.current;
    timerRef.current = setTimeout(() => {
      setCurrentSrc(withRetryParam(baseSrc, attempt));
    }, RETRY_DELAY_MS);
  };

  // draggable={false}（2026-12-05）：<img> 預設可拖曳，mousedown 後
  // 指標只要移動幾個像素，瀏覽器就視為開始拖曳圖片、不發 click，
  // 包在外面的 <a> 收不到點擊——牆面卡片「第一次點圖片沒導覽、
  // 點標題才跳轉」就是這個原因（標題是文字、不能拖曳，所以總是正常）。
  // 關掉拖曳後，點圖片跟點標題一樣第一次就導覽。
  return (
    <img
      className={className}
      src={currentSrc}
      alt={alt}
      loading={loading}
      draggable={false}
      onError={handleError}
    />
  );
}
