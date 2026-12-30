import styles from "@/components/GiveawaysProduct.module.css";

export default function GiveawayFeedLoading() {
  return (
    <>
      <div className={styles.loadingToolbar}>
        <p className={styles.resultsCount} role="status">Checking GamerPower availability…</p>
      </div>
      <div className={styles.grid} aria-hidden="true">
        {[0, 1, 2, 3].map((index) => <div className={styles.loadingArt} key={index} />)}
      </div>
    </>
  );
}
