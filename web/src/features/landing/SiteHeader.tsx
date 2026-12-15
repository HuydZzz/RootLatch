import Link from "next/link";
import { ButtonLink, TextLink } from "@/components/Button";
import { Logo } from "@/components/Logo";
import { docsExternal, docsUrl } from "@/lib/site";
import styles from "./landing.module.css";

/** The top bar of the pages outside the app: the brand, the docs and the way into the app. */
export function SiteHeader() {
  return (
    <header className={styles.header}>
      <nav className={`${styles.nav} rim`} aria-label="Main">
        <Link href="/" className={`${styles.brand} press`} aria-label="RootLatch, home">
          <Logo />
          <span className={styles.brandName}>RootLatch</span>
        </Link>
        <div className={styles.navLinks}>
          <TextLink href={docsUrl} external={docsExternal}>
            Docs
          </TextLink>
          <ButtonLink href="/account/">Open app</ButtonLink>
        </div>
      </nav>
    </header>
  );
}
