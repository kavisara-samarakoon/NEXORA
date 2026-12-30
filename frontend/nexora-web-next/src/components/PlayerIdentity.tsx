"use client";

import { useState, type ReactNode } from "react";
import styles from "./AuthProduct.module.css";
import OrbitArt from "./OrbitArt";

export default function PlayerIdentity({ children }: { children: ReactNode }) {
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");

  return (
    <div className={styles.registration} onInput={(event) => {
      const field = event.target;
      if (!(field instanceof HTMLInputElement)) return;
      if (field.name === "displayName") setName(field.value.trim());
      if (field.name === "username") setHandle(field.value.trim());
    }} onReset={() => { setName(""); setHandle(""); }}>
      {children}
      <aside className={styles.preview} aria-label="Player profile preview">
        <div className={styles.portal}><OrbitArt variant="portal" /></div>
        <div className={styles.pass}>
          <div className={styles.passLabel}>Player profile <span>Preview</span></div>
          <div className={styles.identity}>
            <span aria-hidden="true">{Array.from(name || handle || "N")[0].toUpperCase()}</span>
            <div><strong>{name || "Your display name"}</strong><p>@{handle || "username"}</p></div>
          </div>
          <div className={styles.stripes} />
        </div>
      </aside>
    </div>
  );
}
