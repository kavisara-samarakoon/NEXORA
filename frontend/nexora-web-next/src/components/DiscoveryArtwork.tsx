"use client";

import { useState } from "react";

// Key the image state to the validated source. A failed source stays failed
// until the feed supplies a different URL.
function ArtworkImage({ src, alt, className, fallback, eager }: {
  src: string;
  alt: string;
  className: string;
  fallback: React.ReactNode;
  eager: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return fallback;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} className={className} loading={eager ? "eager" : "lazy"}
    decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}

export default function DiscoveryArtwork({ src, alt, className, imageClassName, fallback, eager = false }: {
  src: string | null;
  alt: string;
  className: string;
  imageClassName: string;
  fallback: React.ReactNode;
  eager?: boolean;
}) {
  return (
    <div className={className}>
      {src ? <ArtworkImage key={src} src={src} alt={alt} className={imageClassName}
        fallback={fallback} eager={eager} /> : fallback}
    </div>
  );
}
