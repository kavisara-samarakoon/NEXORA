import OrbitArt from "@/components/OrbitArt";
import type { Metadata } from "next";
import AccountBrand from "@/components/AccountBrand";
import scene from "@/components/AccountScene.module.css";
import AccountMail from "@/components/AccountMail";
import LoginForm from "@/components/LoginForm";
import { productReturnTo } from "@/lib/auth-form";
import { createPageMetadata } from "@/lib/metadata";
import styles from "@/components/AuthProduct.module.css";

export const metadata: Metadata = createPageMetadata({
  title: "Sign In",
  description: "Sign in to access your wishlist and preferences.",
  path: "/login",
  keywords: ["NEXORA login", "gaming account sign in"],
});

export default async function LoginPage({ searchParams }: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const returnTo = productReturnTo((await searchParams).returnTo);

  return (
    <div className={scene.scene}>
      <AccountBrand />
      <main className={`${scene.stage} ${styles.login} nx-page-reveal`} id="main-content" tabIndex={-1}>
        <div className={styles.eclipse}><OrbitArt variant="sun" /></div>
        <h1 className={scene.title}>Welcome <br /><span>back.</span></h1>
        <section className={styles.entry} aria-labelledby="login-title">
          <p className={scene.kicker}>Player access</p>
          <h2 id="login-title">Sign in to NEXORA</h2>
          <LoginForm returnTo={returnTo} />
          <AccountMail flow="recovery" />
        </section>
      </main>
    </div>
  );
}
