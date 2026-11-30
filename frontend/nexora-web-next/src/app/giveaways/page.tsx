import type { Metadata } from "next";
import { Suspense } from "react";
import GiveawayFeedLoading from "@/components/GiveawayFeedLoading";
import GiveawayGalleryHeading from "@/components/GiveawayGalleryHeading";
import CinematicTopNav from "@/components/CinematicTopNav";
import GiveawaysExplorer from "@/components/GiveawaysExplorer";
import { getGiveaways, getLiveGiveaways } from "@/lib/api";
import { createPageMetadata } from "@/lib/metadata";
import styles from "@/components/GiveawaysProduct.module.css";

export const metadata: Metadata = createPageMetadata({
  title: "Giveaway Intelligence",
  description:
    "Browse live free game giveaways, eligibility instructions, claim windows, and verified claim destinations with NEXORA Giveaway Intelligence.",
  path: "/giveaways",
  keywords: ["free games", "game giveaways", "Epic Games giveaways", "Steam giveaways", "GamerPower"],
});

async function GiveawayFeed() {
  const [{ giveaways, source }, liveCatalog] = await Promise.all([
    getGiveaways(),
    getLiveGiveaways(),
  ]);

  return <GiveawaysExplorer giveaways={giveaways} source={source} initialLiveCatalog={liveCatalog} />;
}

export default function GiveawaysPage() {
  return (
    <div className={styles.scene}>
      <CinematicTopNav className={styles.productHeader} />
      <main className={styles.stage} id="main-content" tabIndex={-1}>
        <GiveawayGalleryHeading />
        <Suspense fallback={<GiveawayFeedLoading />}>
          <GiveawayFeed />
        </Suspense>
      </main>
    </div>
  );
}
