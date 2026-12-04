"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ADULT_COOKIE_NAME } from "@/lib/adult-filter";

/** 列表頁共用的「顯示成人內容（18+）」勾選框。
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
  label = "顯示成人內容（18+）",
}: {
  /** 伺服器端從 cookie 讀到的初始狀態。 */
  showAdult: boolean;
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
