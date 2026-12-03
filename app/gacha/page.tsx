import type { Metadata } from "next";
import GachaClient from "@/components/GachaClient";

export const metadata: Metadata = {
  title: "今天玩什麼？｜Shawn Game Studio",
  description:
    "遊戲扭蛋：隨機推薦一款好遊戲。Switch、Steam、PS、Xbox、免費遊戲都可以抽，支援預算與折扣篩選。",
};

export default function GachaPage() {
  return <GachaClient />;
}
