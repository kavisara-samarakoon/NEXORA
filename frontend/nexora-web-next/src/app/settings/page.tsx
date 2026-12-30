import type { Metadata } from "next";
import CinematicTopNav from "@/components/CinematicTopNav";
import SettingsCenter from "@/components/SettingsCenter";
import { createPageMetadata } from "@/lib/metadata";
import scene from "@/components/AccountScene.module.css";

export const metadata: Metadata = createPageMetadata({
  title: "Settings",
  description: "Edit your profile, save notification choices and customize this browser.",
  path: "/settings",
  keywords: ["NEXORA", "Settings"],
});

export default function SettingsPage() {
  return (
    <div className={scene.scene}>
      <CinematicTopNav className={scene.header} />
      <main className={`${scene.stage} nx-page-reveal`} id="main-content" tabIndex={-1}>
        <SettingsCenter />
      </main>
    </div>
  );
}
