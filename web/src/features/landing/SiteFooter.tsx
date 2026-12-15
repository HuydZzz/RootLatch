import { TextLink } from "@/components/Button";
import { Logo } from "@/components/Logo";
import { network, registryPageUrl } from "@/lib/network";
import { attributionUrl, repositoryUrl } from "@/lib/site";
import styles from "./landing.module.css";

/** The foot of the pages outside the app: where RootLatch runs, its links and its name. */
export function SiteFooter() {
  return (
    <footer className={`${styles.card} ${styles.footer}`} data-glare>
      <div className={styles.art} aria-hidden="true">
        <span className={`${styles.glow} ${styles.footerTeal}`} />
        <span className={`${styles.glow} ${styles.footerAmber}`} />
        <span className={styles.glare} />
      </div>
      <div className={styles.footerTop}>
        <div className={styles.footerNotes}>
          <p>Runs on the {network.name}</p>
          <p>An independent project, not affiliated with Gno.land.</p>
        </div>
        <nav className={styles.footerLinks} aria-label="Project">
          <TextLink href={attributionUrl} external>
            Built on Gno.land
          </TextLink>
          {repositoryUrl !== "" && (
            <TextLink href={repositoryUrl} external>
              GitHub
            </TextLink>
          )}
          <TextLink href={registryPageUrl()} external>
            Contract
          </TextLink>
        </nav>
      </div>
      <div className={styles.lockup} aria-hidden="true">
        <Logo className={styles.lockupMark} height={194} />
        <span className={styles.wordmark}>RootLatch</span>
      </div>
    </footer>
  );
}
