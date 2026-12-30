import type { Metadata } from "next";
import Link from "next/link";
import CinematicTopNav from "@/components/CinematicTopNav";
import WishlistExplorer from "@/components/WishlistExplorer";
import { getWishlist } from "@/lib/api";
import { createPageMetadata } from "@/lib/metadata";
import styles from "@/components/WishlistProduct.module.css";

export const metadata: Metadata = createPageMetadata({
  title: "Wishlist",
  description: "Organize wanted games, target prices, tracked stores, and local price alerts with NEXORA Wishlist.",
  path: "/wishlist",
  keywords: ["gaming wishlist", "game price alerts", "game price tracker", "wanted games"],
});

export default async function WishlistPage() {
  const { wishlistItems, source } = await getWishlist();

  return (
    <div className={styles.scene}>
      <CinematicTopNav className={styles.productHeader} />

      <main className={styles.stage} id="main-content" tabIndex={-1}>
        <WishlistExplorer wishlistItems={wishlistItems} source={source} />
        <footer className={styles.footer}><Link className={styles.control} href="/sentinel">Open NEXORA Sentinel</Link></footer>
      </main>
    </div>
  );
}
