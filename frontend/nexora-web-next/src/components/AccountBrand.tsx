import Link from "next/link";
import Image from "next/image";
import styles from "./AuthProduct.module.css";

export default function AccountBrand() {
  return (
    <header className={styles.brand}>
      <Link href="/" aria-label="NEXORA home">
        <Image src="/brand/nexora-logo.png" alt="" width={44} height={44} priority />
        NEXORA
      </Link>
      <Link href="/">Back to home <span aria-hidden="true">↗</span></Link>
    </header>
  );
}
