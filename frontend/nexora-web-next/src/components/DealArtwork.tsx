"use client";

import { useState, type ReactNode } from "react";
import DiscoveryArtwork from "@/components/DiscoveryArtwork";
import styles from "@/components/DealsProduct.module.css";

export function safeDealArtworkUrl(value: string | null | undefined): string | null {
  if (typeof value !== "string" || !value.trim()) return null;

  const candidate = value.trim();
  try {
    const url = new URL(candidate);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const host = url.hostname.toLowerCase();
    if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

function PortraitImage({ src, title, fallback }: { src: string; title: string; fallback: ReactNode }) {
  const [layout, setLayout] = useState<"pending" | "portrait" | "framed" | "failed">("pending");

  function readArtwork(image: HTMLImageElement) {
    const { naturalWidth, naturalHeight } = image;
    if (naturalWidth === 0 || naturalHeight === 0) {
      setLayout("failed");
    } else {
      setLayout(naturalWidth / naturalHeight <= 0.85 ? "portrait" : "framed");
    }
  }

  if (layout === "failed") return fallback;

  // A response may have finished before React attaches its handlers.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={(image) => {
        if (image?.complete) readArtwork(image);
      }}
      src={src}
      alt={`${title} cover artwork`}
      className={styles.cardMediaImg}
      data-layout={layout}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onLoad={(event) => readArtwork(event.currentTarget)}
      onError={() => setLayout("failed")}
    />
  );
}

export default function DealArtwork({
  title,
  thumbUrl,
  variant = "card",
}: {
  title: string;
  thumbUrl?: string | null;
  variant?: "card" | "modal";
}) {
  const src = safeDealArtworkUrl(thumbUrl);
  const fallback = (
    <>
      <div className={styles.cardMediaArt} aria-hidden="true" />
      <span className={styles.artworkCaption}>Artwork unavailable</span>
    </>
  );

  if (variant === "modal") {
    return (
      <DiscoveryArtwork
        src={src}
        alt={`${title} cover artwork`}
        className={styles.modalMedia}
        imageClassName={styles.modalMediaImg}
        eager
        fallback={fallback}
      />
    );
  }

  return (
    <div className={styles.cardMedia}>
      {src ? <PortraitImage key={src} src={src} title={title} fallback={fallback} /> : fallback}
    </div>
  );
}
