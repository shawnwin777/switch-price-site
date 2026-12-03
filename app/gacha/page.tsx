import type { Metadata } from "next";
import { cookies } from "next/headers";
import GachaClient from "@/components/GachaClient";
import { ADULT_COOKIE_NAME, isShowAdultCookieValue } from "@/lib/adult-filter";

export const metadata: Metadata = {
  title: "今天玩什麼？｜Shawn Game Studio",
  description:
    "遊戲扭蛋：隨機推薦一款好遊戲。Switch、Steam、PS、Xbox、免費遊戲都可以抽，支援預算與折扣篩選。",
};

export default function GachaPage() {
  // 成人 opt-in（2026-12-04）：cookie sgs_show_adult=1 才抽色情遊戲，預設不抽。
  const showAdult = isShowAdultCookieValue(
    cookies().get(ADULT_COOKIE_NAME)?.value
  );
  return <GachaClient showAdult={showAdult} />;
}
