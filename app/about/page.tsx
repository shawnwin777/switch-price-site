import SiteUpdates from "@/components/SiteUpdates";
import SocialLinks from "@/components/SocialLinks";

export const metadata = {
  title: "關於我｜Shawn Game Studio",
  description:
    "SHAWN GAME STUDIO 是個人經營的非官方遊戲比價站：Switch 跨區比價、PC 與家機特價、NSO 會員跨區比價與歷史低價。",
};

/** 關於我（2026-11-26 從 /home 的展開面板拉出來獨立成頁）：
 *  首頁選單「關於我」現在是連到這頁的連結，滑過去照樣有預覽，
 *  點了直接進這頁，不會再展開面板跳到封面。 */
export default function AboutPage() {
  return (
    <div className="narrow">
      <h1>👤 關於我</h1>
      <p>
        SHAWN GAME STUDIO
        是個人經營的非官方遊戲比價站：Switch 跨區比價、PC
        與家機特價、NSO 會員跨區比價與歷史低價，價格取自 Nintendo、Sony、
        Microsoft、Valve、Epic 各官方商店的公開資料，僅供參考，實際價格以商店頁面為準。
        本站與任天堂、索尼、微軟、Valve、Epic、EA、Ubisoft、Fanatical、GamerPower、GOG
        沒有任何關聯。
      </p>

      <h2>聯絡我</h2>
      <SocialLinks />

      <h2>支持本站</h2>
      <p>你的贊助，是我繼續抓價格的燃料。</p>
      <p>
        <a
          href="https://shawn-game-studio.bobaboba.me"
          target="_blank"
          rel="noopener noreferrer"
          className="home-about-donate-btn"
        >
          <img
            src="https://s3.ap-southeast-1.amazonaws.com/media.anyonelab.com/images/boba/boba-embed-icon.png"
            alt=""
            aria-hidden="true"
            className="home-about-donate-icon"
          />
          請我喝珍奶！
        </a>
      </p>

      <h2 id="updates">🛠️ 更新資訊</h2>
      <p>網站工作日誌：從開站到現在做過的大更新，都記在這裡。</p>
      <SiteUpdates limit={5} />
      <p>
        <a href="/updates">查看完整工作日誌 →</a>
      </p>
    </div>
  );
}
