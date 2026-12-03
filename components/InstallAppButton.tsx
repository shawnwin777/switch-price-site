"use client";

import { useCallback, useEffect, useState } from "react";

/** PWA 安裝共用邏輯（2026-12-04 shawn 決定）：首頁選單「安裝 App」那格
 *  跟手機版右上角的安裝小方框共用同一套。
 *  beforeinstallprompt 事件先存起來，點了再呼叫 prompt() 跳系統安裝提示；
 *  裝好後（standalone 或 appinstalled 事件）隱藏入口。
 *  iOS 沒有 beforeinstallprompt，點了顯示「分享 → 加入主畫面」的操作教學；
 *  還沒有 prompt 可用時也顯示提示，不要讓按鈕點了沒反應。 */

/** PWA 安裝提示事件（非標準 API，TS DOM lib 沒有，自己宣告）。 */
interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
  prompt(): Promise<void>;
}

/** iOS（iPhone／iPad）沒有 beforeinstallprompt，要改教使用者
 *  用 Safari「分享 → 加入主畫面」安裝。iPadOS 13+ 的 UA 謊稱是 Mac，
 *  用 maxTouchPoints 補認。 */
export function isIosDevice(): boolean {
  if (typeof window === "undefined") return false;
  if (/iPad|iPhone|iPod/.test(window.navigator.userAgent)) return true;
  return (
    window.navigator.platform === "MacIntel" &&
    window.navigator.maxTouchPoints > 1
  );
}

/** 已經裝成 App 在用（獨立顯示模式）：入口就不用再顯示。 */
function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  if (window.matchMedia("(display-mode: standalone)").matches) return true;
  return (
    (window.navigator as Navigator & { standalone?: boolean }).standalone ===
    true
  );
}

export function useInstallApp() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [showHint, setShowHint] = useState(false);

  useEffect(() => {
    if (isStandalone()) {
      setInstalled(true);
      return;
    }
    const onBeforeInstall = (e: Event) => {
      // 攔下瀏覽器預設的安裝橫幅，等使用者點安裝入口再跳提示。
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstalled(true);
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  /** 點安裝入口：有系統提示就跳提示（接受＝裝好，入口隱藏）；
   *  沒有就開／關操作提示，永遠有反應。 */
  const install = useCallback(async () => {
    if (deferredPrompt) {
      setShowHint(false);
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") setInstalled(true);
      setDeferredPrompt(null);
      return;
    }
    setShowHint((v) => !v);
  }, [deferredPrompt]);

  const dismissHint = useCallback(() => setShowHint(false), []);

  return { installed, canPrompt: deferredPrompt !== null, showHint, install, dismissHint };
}

/** 安裝操作提示的共用內文（iOS 教分享→加入主畫面；其他瀏覽器教用 Chrome）。
 *  外層樣式由呼叫端決定（首頁用 .home-install-hint，導覽列用
 *  .nav-install-hint）；onClose 有傳才顯示右上角 ✕。 */
export function InstallHint({
  className,
  onClose,
}: {
  className?: string;
  onClose?: () => void;
}) {
  return (
    <div className={className} role="status">
      {onClose && (
        <button
          type="button"
          className="install-hint-close"
          onClick={onClose}
          aria-label="關閉提示"
        >
          ✕
        </button>
      )}
      {isIosDevice() ? (
        <>
          <p className="home-install-hint-title">iPhone／iPad 安裝方式</p>
          <p>
            1. 在 Safari 下方點「分享」按鈕
            <br />
            2. 往下滑，點「加入主畫面」
            <br />
            3. 按右上角「新增」就完成了
          </p>
        </>
      ) : (
        <p>
          目前的瀏覽器沒有跳出安裝提示。請用 Chrome（電腦或
          Android）開啟本站再試一次，或點網址列右側的安裝圖示。
        </p>
      )}
    </div>
  );
}
