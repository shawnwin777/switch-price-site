"use client";

// 臨時測試頁（2026-12-05）：預告片內嵌能不能播。
// 2026-11-15 內嵌一直跳 error 153 才改外連；2026-12-04 CSP 已改成只放行
// YouTube 兩個網域。拿 Balatro（有 youtube_id）同時測兩個 embed 網域，
// 點縮圖才載入 iframe。測試完就刪掉這頁。

import { useState } from "react";

const VIDEO_ID = "2n9pkiuSZLU"; // 小丑牌 Balatro Launch Trailer

function Player({
  label,
  embedHost,
}: {
  label: string;
  embedHost: "www.youtube-nocookie.com" | "www.youtube.com";
}) {
  const [playing, setPlaying] = useState(false);
  return (
    <div style={{ marginBottom: 32 }}>
      <h2 style={{ fontSize: 18, marginBottom: 8 }}>{label}</h2>
      <div
        style={{
          position: "relative",
          width: "100%",
          maxWidth: 640,
          aspectRatio: "16 / 9",
          background: "#000",
          borderRadius: 12,
          overflow: "hidden",
        }}
      >
        {playing ? (
          <iframe
            src={`https://${embedHost}/embed/${VIDEO_ID}?autoplay=1&rel=0`}
            title={label}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            style={{ width: "100%", height: "100%", border: 0 }}
          />
        ) : (
          <button
            type="button"
            onClick={() => setPlaying(true)}
            style={{
              width: "100%",
              height: "100%",
              padding: 0,
              border: 0,
              cursor: "pointer",
              background: "transparent",
              position: "relative",
            }}
            aria-label={`播放：${label}`}
          >
            <img
              src={`https://i.ytimg.com/vi/${VIDEO_ID}/hqdefault.jpg`}
              alt="小丑牌 Balatro 官方預告片縮圖"
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
            <span
              style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#fff",
                fontSize: 20,
                textShadow: "0 1px 8px rgba(0,0,0,0.8)",
              }}
            >
              ▶ 點一下站內播放
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

export default function EmbedTestPage() {
  return (
    <main style={{ padding: 24, maxWidth: 720, margin: "0 auto" }}>
      <h1 style={{ fontSize: 22, marginBottom: 8 }}>預告片內嵌測試</h1>
      <p style={{ marginBottom: 24, lineHeight: 1.6 }}>
        小丑牌 Balatro 官方預告片。下面兩個播放器各點一次，看哪個能播、哪個跳錯。
        測試完這頁會刪掉。詳情頁：
        <a href="/games/balatro">/games/balatro</a>
      </p>
      <Player
        label="A：youtube-nocookie（Shorts lightbox 用的網域）"
        embedHost="www.youtube-nocookie.com"
      />
      <Player label="B：youtube.com（正式 embed 網域）" embedHost="www.youtube.com" />
    </main>
  );
}
