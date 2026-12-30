import styles from "@/components/GiveawaysProduct.module.css";

export default function GiveawayGalleryHeading() {
  return (
    <header className={styles.routeHero}>
      <p className={styles.eyebrow}>
        <span className={styles.eyebrowLine} aria-hidden="true" />
        Game community rewards
      </p>
      <h1 id="giveaways-title" className={styles.title}>Game <span>Giveaways</span></h1>
      <p className={styles.lede}>Discover free games, DLC and limited-time rewards.</p>
    </header>
  );
}
