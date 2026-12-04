"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ADULT_COOKIE_NAME, ADULT_TOGGLE_LABEL } from "@/lib/adult-filter";

/** 列表頁共用的「顯示成人內容（需登入）」勾選框。
 *
 *  2026-12-04（shawn 的決定）：成人內容改成「登入才能看」——必須同時
 *  已登入＋已勾選才顯示色情遊戲。未登入時不顯示勾選框，改顯示登入提示
 *  （點了去 /login）；已登入時勾選框才出現。isLoggedIn 由伺服器端
 *  （lib/adult-auth.ts 的 getAdultState）判斷後以 prop 傳進來，
 *  client 不自己驗登入狀態。文案（2026-12-04 shawn 指定）：
 *  「顯示成人內容（需登入）」，18+ 不用特別顯示。
 *
 *  狀態存在 cookie（`sgs_show_adult=1`，一年有效）——伺服器端列表
 *  是 Server Component，localStorage 讀不到，必須用 cookie 才能
 *  在伺服器端就過濾。勾選後 router.refresh()，讓 Server Component
 *  用新的 cookie 值重查；不勾選時刪掉 cookie。
 *
 *  注意：/gacha 不用這個元件——扭蛋是 Client Component 自己打 API，
 *  勾選框寫在 GachaClient 裡（直接帶 adult 參數，不用整頁重整）。 */
export default function AdultToggle({
  showAdult,
  isLoggedIn,
  label = ADULT_TOGGLE_LABEL,
}: {
  /** 伺服器端從 cookie＋登入狀態讀到的初始狀態。 */
  showAdult: boolean;
  /** 是否已登入。未登入時不顯示勾選框，改顯示登入提示。 */
  isLoggedIn: boolean;
  label?: string;
}) {
  const router = useRouter();
  const [checked, setChecked] = useState(showAdult);

  function onChange(next: boolean) {
    setChecked(next);
    if (next) {
      document.cookie = `${ADULT_COOKIE_NAME}=1; path=/; max-age=31536000; SameSite=Lax`;
    } else {
      document.cookie = `${ADULT_COOKIE_NAME}=; path=/; max-age=0; SameSite=Lax`;
    }
    router.refresh();
  }

  if (!isLoggedIn) {
    return <a href="/login">登入後可顯示成人內容</a>;
  }

  return (
    <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}
