import CinematicTopNav from "@/components/CinematicTopNav";
import GiveawayFeedLoading from "@/components/GiveawayFeedLoading";
import GiveawayGalleryHeading from "@/components/GiveawayGalleryHeading";
import styles from "@/components/GiveawaysProduct.module.css";

export default function Loading() {
  return (
    <div className={styles.scene}>
      <CinematicTopNav className={styles.productHeader} />
      <main className={styles.stage} id="main-content" tabIndex={-1}>
        <GiveawayGalleryHeading />
        <GiveawayFeedLoading />
      </main>
    </div>
  );
}
