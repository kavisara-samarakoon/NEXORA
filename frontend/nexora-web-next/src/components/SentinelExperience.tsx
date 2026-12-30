"use client";

import Link from "next/link";
import { useState } from "react";
import { getLiveDeals, getLiveGiveaways } from "@/lib/api";
import AccountIcon from "./AccountIcon";
import OrbitArt from "./OrbitArt";
import SentinelChat from "./SentinelChat";
import scene from "./AccountScene.module.css";
import styles from "./SentinelProduct.module.css";

function feedLabel(state: string, refreshed: string | null) {
  const time = refreshed && Number.isFinite(Date.parse(refreshed))
    ? " · " + new Date(refreshed).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  return feedState(state) + time;
}

function feedState(state: string) {
  if (state === "live") return "Updated";
  if (state === "cached") return "Cached";
  if (state === "stale") return "Expired";
  return "Unavailable";
}

export default function SentinelExperience({ provider }: { provider: string }) {
  const [feeds, setFeeds] = useState<{ deals: string; giveaways: string } | null>(null);
  const [updating, setUpdating] = useState(false);

  async function refreshFeeds() {
    if (updating) return;
    setUpdating(true);
    try {
      const [deals, giveaways] = await Promise.all([getLiveDeals({ pageSize: 12 }), getLiveGiveaways()]);
      setFeeds({ deals: feedLabel(deals.cacheState, deals.lastRefreshedAtUtc), giveaways: feedLabel(giveaways.cacheState, giveaways.lastRefreshedAtUtc) });
    } finally {
      setUpdating(false);
    }
  }

  return (
    <div className={styles.workspace}>
      <header className={styles.heading}>
        <div className={styles.orb}><OrbitArt variant="signal" /></div>
        <div>
          <p className={scene.kicker}>Game intelligence</p>
          <h1 className={scene.title}>Sentinel<span>.</span></h1>
          <p className={styles.provider}>{provider}</p>
        </div>
      </header>
      <div className={styles.console}><SentinelChat /></div>
      <aside className={styles.sources} aria-label="Discovery sources">
        <div className={styles.feeds} aria-live="polite">
          <Link href="/deals">CheapShark <span>{feeds?.deals ?? "Deals"} ↗</span></Link>
          <Link href="/giveaways">GamerPower <span>{feeds?.giveaways ?? "Giveaways"} ↗</span></Link>
        </div>
        <button type="button" className={scene.control} onClick={refreshFeeds} disabled={updating}>
          <AccountIcon name="refresh" />{updating ? "Refreshing…" : "Refresh feeds"}
        </button>
        <small>Refresh to check both feeds. Sentinel uses fresh cached offers only. Times are local.</small>
      </aside>
    </div>
  );
}
