import { getSentinelStatus } from "@/lib/api";
import type { Metadata } from "next";
import CinematicTopNav from "@/components/CinematicTopNav";
import SentinelExperience from "@/components/SentinelExperience";
import { createPageMetadata } from "@/lib/metadata";
import scene from "@/components/AccountScene.module.css";

export const metadata: Metadata = createPageMetadata({
  title: "NEXORA Sentinel",
  description: "Explore game offers, wishlist prices and account safety with Sentinel.",
  path: "/sentinel",
  keywords: ["NEXORA", "NEXORA Sentinel"],
});

export default async function SentinelPage() {
  const status = await getSentinelStatus();
  return (
    <div className={scene.scene}>
      <CinematicTopNav className={scene.header} />
      <main className={`${scene.stage} nx-page-reveal`} id="main-content" tabIndex={-1}>
        <SentinelExperience provider={status ? [status.aiStatus, status.geminiApi].join(" · ") : "Provider status unavailable"} />
      </main>
    </div>
  );
}
