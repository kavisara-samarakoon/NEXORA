import type { Metadata } from "next";
import CinematicTopNav from "@/components/CinematicTopNav";
import SecurityCenter from "@/components/SecurityCenter";
import { createPageMetadata } from "@/lib/metadata";
import scene from "@/components/AccountScene.module.css";

export const metadata: Metadata = createPageMetadata({
  title: "Account Security",
  description: "Review recent sign-ins, session renewals and active sessions for your account.",
  path: "/security",
  keywords: ["NEXORA", "Account Security"],
});

export default function SecurityPage() {
  return (
    <div className={scene.scene}>
      <CinematicTopNav className={scene.header} />
      <main className={`${scene.stage} nx-page-reveal`} id="main-content" tabIndex={-1}>
        <SecurityCenter />
      </main>
    </div>
  );
}
