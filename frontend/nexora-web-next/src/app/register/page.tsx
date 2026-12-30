import PlayerIdentity from "@/components/PlayerIdentity";
import type { Metadata } from "next";
import AccountBrand from "@/components/AccountBrand";
import scene from "@/components/AccountScene.module.css";
import RegisterForm from "@/components/RegisterForm";
import { productReturnTo } from "@/lib/auth-form";
import { createPageMetadata } from "@/lib/metadata";
import styles from "@/components/AuthProduct.module.css";

export const metadata: Metadata = createPageMetadata({
  title: "Create Account",
  description: "Create a NEXORA account to access your wishlist and preferences.",
  path: "/register",
  keywords: ["NEXORA registration", "gaming account"],
});

export default async function RegisterPage({ searchParams }: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const returnTo = productReturnTo((await searchParams).returnTo);

  return (
    <div className={scene.scene}>
      <AccountBrand />
      <main className={`${scene.stage} ${styles.join} nx-page-reveal`} id="main-content" tabIndex={-1}>
        <PlayerIdentity>
          <section className={styles.enrollment} aria-labelledby="register-title">
            <p className={scene.kicker}>Player identity</p>
            <h1 id="register-title" className={scene.title}>Create your <span>account.</span></h1>
            <RegisterForm returnTo={returnTo} />
            <p className={styles.note}>Email verification and password recovery are currently unavailable.</p>
          </section>
        </PlayerIdentity>
      </main>
    </div>
  );
}
