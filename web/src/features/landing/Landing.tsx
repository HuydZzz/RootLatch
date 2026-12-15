import Image from "next/image";
import Link from "next/link";
import { type CSSProperties, Fragment } from "react";
import { Button, ButtonLink, TextLink } from "@/components/Button";
import { Icon, type IconName } from "@/components/icons";
import { Logo } from "@/components/Logo";
import { StatusChip } from "@/components/StatusChip";
import { Summary } from "@/components/Summary";
import { TxStatus } from "@/components/TxStatus";
import { network, registryPageUrl } from "@/lib/network";
import { attributionUrl, docsExternal, docsUrl, repositoryUrl } from "@/lib/site";
import { Faq, type FaqItem } from "./Faq";
import { LandingMotion } from "./LandingMotion";
import { LivePicture } from "./LivePicture";
import styles from "./landing.module.css";

const HERO_TITLE = "Keep one leaked wallet key from moving the funds that matter.";

/** The account of the product picture, protected on Onyx, shortened as the app shortens it. */
const SAMPLE_ACCOUNT = "g1nzr…t2k";

/** The cost is what Protect asks for 64 keys at Onyx prices: fee and deposit. */
const SAMPLE_SUMMARY = [
  { label: "Account", value: SAMPLE_ACCOUNT },
  { label: "One-time keys", value: "64" },
  { label: "Cost", value: "0.49 GNOT" },
];

/** A withdrawal the wallet key asked for, waiting in the vault, as the third step shows it. */
const SAMPLE_WAITING = [
  { label: "Withdrawal waiting", value: "250 GNOT" },
  { label: "To", value: "g1d59…ypg" },
  { label: "Paid out in", value: "23 h 59 min" },
];

/** The 24 words of the first step's picture, numbered across the rows. */
const SAMPLE_WORDS = [
  "abandon", "amount", "light", "orbit",
  "expire", "adjust", "cable", "salad",
  "arch", "gather", "drama", "tiger",
  "absurd", "math", "erode", "voyage",
  "bid", "rhythm", "album", "witness",
  "range", "attend", "joke", "youth",
];

const CHECKS = [
  "Two hash functions, SHA-256 and Keccak-256, must both agree.",
  "Your words never leave your device.",
  "The contract has no owner. Nobody can change its rules.",
];

const LIMITS: { icon: IconName; text: string; meter?: boolean }[] = [
  { icon: "key", text: "Recover binds a new key to your account, ready for the day Gno.land can use it." },
  { icon: "refresh", text: "Each one-time key signs once. When they run low, Renew makes 64 fresh ones.", meter: true },
  { icon: "alert", text: "Your 24 words are the second key. Keep them safe, apart from your seed phrase." },
  { icon: "shield", text: "Keep the funds that matter in the vault, or in any realm that asks for the second key." },
];

const FAQ: FaqItem[] = [
  {
    question: "What could expose my wallet key?",
    answer:
      "Phishing, malware or a copied seed phrase, at any time. A quantum computer, or a classical attack on the curve found with AI, could one day work a key out from its public key. Either way, a withdrawal from the vault waits for the period you chose, and your 24 words can stop it.",
  },
  {
    question: "Why not wait for a freeze or a recovery fork?",
    answer:
      "Both come after a leak. GovDAO can freeze an account whose key leaked, and a recovery fork could let owners re-key by proving they know their seed phrase, but by then the funds may be gone. A realm that asks for the second key holds them before that point, including after leaks that never lead to a freeze.",
  },
  {
    question: "Do I need this if my wallet uses a seed phrase?",
    answer:
      "Yes, for the funds that matter. Anyone who copies your seed phrase can sign as you. The 24 words are a separate secret, so a thief with your seed phrase can only ask for a withdrawal from the vault, and your words can stop it while it waits.",
  },
  {
    question: "Is this my wallet's seed phrase?",
    answer:
      "No. The 24 words are a secret of their own, made on your device. Keep them apart from your seed phrase, so that one leak cannot give away both.",
  },
  {
    question: "What if I lose my words?",
    answer:
      "Your wallet keeps working as before. In the vault, a withdrawal your wallet asks for is still paid once the wait is over, unless you used the words to stop your wallet key. The second key itself cannot be replaced, so keep the 24 words somewhere safe.",
  },
  {
    question: "Who can see my one-time keys?",
    answer:
      "Nobody, until you use one. The chain keeps only their fingerprints, nothing secret. A key you use is shown on chain once and can never be used again.",
  },
  {
    question: "What does it cost?",
    answer:
      "One transaction from your wallet, paid in GNOT: a small network fee, plus a deposit for the data your registration keeps on chain. The deposit stays locked with that data. The app shows the total before you sign.",
  },
  {
    question: "Which chains does RootLatch work on?",
    answer:
      "Gno.land. The protocol under RootLatch needs only SHA-256 and Keccak-256 and depends on no chain, so other chains could run the same registry from its specification and test vectors. RootLatch itself runs on Gno.land.",
  },
  {
    question: "Is RootLatch made by Gno.land?",
    answer: `No. RootLatch is an independent project. It implements the Quantum Recovery Commit from the advisory quantum roadmap in the gno.land LAWS, and its example vault holds withdrawals for a waiting period, of the kind the LAWS describe for safety wrapper contracts. It runs on the ${network.name}.`,
  },
];

/** The landing page: what RootLatch is for, how it works, and how to make the most of it. */
export function Landing() {
  return (
    <div className={styles.page}>
      <LandingMotion />
      <span className={`${styles.glow} ${styles.glowHero}`} aria-hidden="true" />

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

      <main>
        <section className={styles.hero} aria-labelledby="hero-title">
          {/* Word by word, to rise one after another; read whole, from its label. */}
          <h1 id="hero-title" className={styles.heroTitle} aria-label={HERO_TITLE}>
            {HERO_TITLE.split(" ").map((word, index, words) => (
              <Fragment key={index}>
                <span className={styles.titleWord} style={{ "--i": index } as CSSProperties} aria-hidden="true">
                  {word}
                </span>
                {index < words.length - 1 && " "}
              </Fragment>
            ))}
          </h1>
          <div className={styles.heroRow}>
            <p className={styles.heroLead}>
              Register 64 one-time keys built only from <span className={styles.term}>SHA-256</span> and{" "}
              <span className={styles.term}>Keccak-256</span>. A realm that holds your funds can require one before they
              leave, or hold a withdrawal long enough for your 24 words to stop it.
            </p>
            <div className={styles.heroActions}>
              <div className={styles.heroButtons}>
                <ButtonLink href="/protect/">Protect my account</ButtonLink>
                <ButtonLink href="/lookup/" variant="secondary" className={styles.broad}>
                  Check an address
                </ButtonLink>
                {/* Phones have no wallet to connect: what an account looks like comes second there. */}
                <ButtonLink
                  href={`/lookup/?address=${network.demoAccount}`}
                  variant="secondary"
                  className={styles.narrow}
                >
                  See a protected account
                </ButtonLink>
              </div>
              <p className={styles.heroNote}>
                {network.other === null ? (
                  "Runs on Gno.land, and any realm can opt in."
                ) : (
                  <>
                    Runs on the {network.name}.{" "}
                    <a className={`${styles.heroNoteLink} press`} href={network.other.site}>
                      {network.other.label}
                    </a>
                  </>
                )}
              </p>
              <p className={`${styles.heroNote} ${styles.broad}`}>
                No wallet?{" "}
                <Link className={`${styles.heroNoteLink} press`} href={`/lookup/?address=${network.demoAccount}`}>
                  See a protected account
                </Link>
              </p>
            </div>
          </div>
        </section>

        <div className={styles.showcaseWrap}>
          <span className={`${styles.glow} ${styles.glowShowcase}`} aria-hidden="true" />
          <figure className={styles.showcase} data-depth>
            <div className={styles.art} aria-hidden="true">
              <span className={`${styles.glow} ${styles.showcaseTeal}`} />
              <span className={`${styles.glow} ${styles.showcaseAmber}`} />
              <LivePicture
                className={`${styles.picture} ${styles.ring}`}
                still="/images/landing/hero-glass-ring.webp"
                video="/videos/landing/hero-glass-ring.mp4"
                width={1536}
                height={1024}
                eager
              />
            </div>
            <div className={`${styles.device} rim`}>
              <picture>
                {/* The app as a phone shows it: an account anyone can look up, without a wallet. */}
                <source
                  media="(max-width: 719px)"
                  srcSet="/images/product/protected-account-phone@2x.webp"
                  width={780}
                  height={1688}
                />
                <Image
                  className={styles.screen}
                  src="/images/product/my-account-protected@2x.webp"
                  alt="An account in RootLatch, on the Gno.land testnet: the second key is registered, a new key is bound and almost all of its 64 one-time keys are left."
                  width={2880}
                  height={2048}
                  loading="eager"
                  fetchPriority="high"
                />
              </picture>
            </div>
            <div className={styles.floats} inert aria-hidden="true">
              <div className={`${styles.chip} rim`}>
                <span className={styles.chipAddress}>{SAMPLE_ACCOUNT}</span>
                <StatusChip status="protected" />
              </div>
              <div className={`${styles.protectedCard} rim`}>
                <span className={styles.protectedBadge}>
                  <span className="t-success-check" data-state="in">
                    <Icon name="check" size={28} />
                  </span>
                </span>
                <span className={styles.protectedText}>
                  <span className={styles.protectedTitle}>Second key registered</span>
                  <span className={styles.protectedDetail}>64 one-time keys are registered for {SAMPLE_ACCOUNT}.</span>
                </span>
              </div>
              <div className={styles.doneCard}>
                <TxStatus phase="done" href="#" />
              </div>
            </div>
          </figure>
        </div>

        <section className={styles.problem} aria-label="Why a second key">
          <article className={`${styles.card} ${styles.keyCard}`} data-glare>
            <div className={styles.art} aria-hidden="true">
              <LivePicture
                className={`${styles.picture} ${styles.keyPicture}`}
                still="/images/landing/glass-key.webp"
                video="/videos/landing/glass-key.mp4"
                width={1536}
                height={1024}
              />
              <span className={styles.keyFade} />
              <Glare />
            </div>
            <h2 className={`${styles.cardTitle} ${styles.keyTitle}`}>
              Anyone who gets your wallet key can sign as you.
            </h2>
            <p className={`${styles.cardText} ${styles.keyText}`}>
              Phishing, malware or a copied seed phrase can hand it over. Later, a quantum computer or an attack found with
              AI could work it out from your public key. Either way, the chain accepts the thief&apos;s signature as yours.
            </p>
          </article>

          <article className={`${styles.card} ${styles.onlyCard}`}>
            <span className={styles.onlyBadge} aria-hidden="true">
              <Icon name="key" size={24} />
            </span>
            <div>
              <h2 className={styles.cardTitle}>And that one key moves everything you hold.</h2>
              <p className={`${styles.cardText} ${styles.onlyText}`}>
                The chain accepts whatever it signs. A freeze or a recovery fork can only follow a leak, and by then the
                funds may be gone.
              </p>
            </div>
          </article>

          <div className={`${styles.card} ${styles.ringsCard}`} aria-hidden="true" data-glare>
            <div className={styles.art}>
              <LivePicture
                className={`${styles.picture} ${styles.ringsPicture}`}
                still="/images/landing/interlocking-rings.webp"
                video="/videos/landing/interlocking-rings.mp4"
                width={1024}
                height={1024}
              />
              <Glare />
            </div>
          </div>

          <article className={`${styles.card} ${styles.registerCard}`} data-glare>
            <div className={styles.art} aria-hidden="true">
              <Glare />
            </div>
            <div className={styles.registerCopy}>
              <h2 className={`${styles.cardTitle} ${styles.registerTitle}`}>
                So let the realms that hold your funds ask for a second key.
              </h2>
              <p className={`${styles.cardText} ${styles.registerText}`}>
                RootLatch registers 64 one-time keys built only from <span className={styles.term}>SHA-256</span> and{" "}
                <span className={styles.term}>Keccak-256</span>. A realm can require one before it releases funds. The
                chain keeps two fingerprints of them, nothing secret.
              </p>
            </div>
            <div className={styles.registerFigure} inert aria-hidden="true">
              <Summary rows={SAMPLE_SUMMARY} />
              <Button>Register</Button>
            </div>
          </article>
        </section>

        <section className={styles.section} aria-labelledby="how-title">
          <span className={`${styles.glow} ${styles.glowHow}`} aria-hidden="true" />
          <h2 id="how-title" className={`${styles.sectionTitle} ${styles.howTitle}`}>
            Setting up the second key takes 24 words and one transaction.
          </h2>
          <ol className={styles.steps}>
            <li className={styles.step} data-glare>
              <div className={styles.art} aria-hidden="true">
                <span className={`${styles.glow} ${styles.stepGlow1}`} />
                <Glare />
              </div>
              <div className={styles.stepFigure} inert aria-hidden="true">
                <div className={`${styles.words} rim`}>
                  <div className={styles.wordGrid}>
                    {SAMPLE_WORDS.map((word, index) => (
                      <span key={word} className={styles.word}>
                        <span className={styles.wordNumber}>{index + 1}</span>
                        {word}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
              <span className={styles.stepNumber} aria-hidden="true">
                1
              </span>
              <h3 className={styles.stepTitle}>Write down 24 words, kept apart from your seed phrase.</h3>
            </li>
            <li className={styles.step} data-glare>
              <div className={styles.art} aria-hidden="true">
                <span className={`${styles.glow} ${styles.stepGlow2}`} />
                <Glare />
              </div>
              <div className={`${styles.stepFigure} ${styles.stack}`} inert aria-hidden="true">
                <Summary rows={SAMPLE_SUMMARY} />
                <TxStatus phase="sending" />
              </div>
              <span className={styles.stepNumber} aria-hidden="true">
                2
              </span>
              <h3 className={styles.stepTitle}>Register them with one transaction from your wallet.</h3>
            </li>
            <li className={styles.step} data-glare>
              <div className={styles.art} aria-hidden="true">
                <span className={`${styles.glow} ${styles.stepGlow3}`} />
                <Glare />
              </div>
              <div className={`${styles.stepFigure} ${styles.stack}`} inert aria-hidden="true">
                <Summary rows={SAMPLE_WAITING} />
                <Button>Stop it</Button>
              </div>
              <span className={styles.stepNumber} aria-hidden="true">
                3
              </span>
              <h3 className={styles.stepTitle}>From then on, a withdrawal from the vault waits, and your 24 words can stop it.</h3>
            </li>
          </ol>
        </section>

        <section className={styles.security} aria-labelledby="security-title">
          <span className={`${styles.glow} ${styles.glowSecurity}`} aria-hidden="true" />
          <div className={`${styles.card} ${styles.ribbonsCard}`} aria-hidden="true" data-glare>
            <div className={styles.art}>
              <LivePicture
                className={`${styles.picture} ${styles.ribbonsPicture}`}
                still="/images/landing/twin-ribbons.webp"
                video="/videos/landing/twin-ribbons.mp4"
                width={1024}
                height={1536}
              />
              <Glare />
            </div>
          </div>
          <div className={`${styles.card} ${styles.securityCard}`} data-glare>
            <div className={styles.art} aria-hidden="true">
              <span className={`${styles.glow} ${styles.securityGlow}`} />
              <Glare />
            </div>
            <h2 id="security-title" className={`${styles.sectionTitle} ${styles.securityTitle}`}>
              Only your 24 words can sign with the second key.
            </h2>
            <ul className={styles.checks}>
              {CHECKS.map((check) => (
                <li key={check} className={styles.check}>
                  <span className={styles.checkBadge} aria-hidden="true">
                    <Icon name="check" size={20} />
                  </span>
                  <span>{whole(check)}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className={styles.section} aria-labelledby="limits-title">
          <h2 id="limits-title" className={`${styles.sectionTitle} ${styles.limitsTitle}`}>
            Make the most of the second key.
          </h2>
          <ul className={styles.limits}>
            {LIMITS.map((limit, index) => (
              <li key={limit.icon} className={`${styles.card} ${styles.limit}`} data-glare>
                <div className={styles.art} aria-hidden="true">
                  <span className={`${styles.glow} ${styles[`limitGlow${index + 1}`]}`} />
                  <Glare />
                </div>
                <span className={styles.limitBadge} aria-hidden="true">
                  <Icon name={limit.icon} size={20} />
                </span>
                <p className={styles.limitText}>{limit.text}</p>
                {limit.meter && <Meter />}
              </li>
            ))}
          </ul>
        </section>

        <section className={`${styles.section} ${styles.faq}`} aria-labelledby="faq-title">
          <span className={`${styles.glow} ${styles.glowFaq}`} aria-hidden="true" />
          <h2 id="faq-title" className={`${styles.sectionTitle} ${styles.faqTitle}`}>
            A few answers before you start.
          </h2>
          <Faq items={FAQ} />
        </section>

        <section className={`${styles.card} ${styles.cta}`} aria-labelledby="cta-title" data-glare>
          <div className={styles.art} aria-hidden="true">
            <span className={`${styles.glow} ${styles.ctaGlow}`} />
            <LivePicture
              className={`${styles.picture} ${styles.knotPicture}`}
              still="/images/landing/glass-knot.webp"
              video="/videos/landing/glass-knot.mp4"
              width={1024}
              height={1024}
            />
            <Glare />
          </div>
          <h2 id="cta-title" className={`${styles.sectionTitle} ${styles.ctaTitle}`}>
            One leaked key should not be enough.
          </h2>
          <div className={styles.ctaAction}>
            <ButtonLink href="/protect/">Protect my account</ButtonLink>
          </div>
        </section>
      </main>

      <footer className={`${styles.card} ${styles.footer}`} data-glare>
        <div className={styles.art} aria-hidden="true">
          <span className={`${styles.glow} ${styles.footerTeal}`} />
          <span className={`${styles.glow} ${styles.footerAmber}`} />
          <Glare />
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
    </div>
  );
}

/** The text, with the names of the hash functions never broken at their hyphen. */
function whole(text: string) {
  return text.split(/(SHA-256|Keccak-256)/).map((part, index) =>
    index % 2 === 1 ? (
      <span key={index} className={styles.term}>
        {part}
      </span>
    ) : (
      part
    ),
  );
}

/** The light that follows the pointer over a card marked data-glare, its art's last piece. */
function Glare() {
  return <span className={styles.glare} />;
}

/** 58 of the 64 one-time keys used, as on My account: the six left in amber. */
function Meter() {
  const total = 64;
  const used = 58;
  return (
    <div className={styles.meterBlock} aria-hidden="true">
      <span className={styles.meterLabel}>
        {used} of {total} used
      </span>
      <span className={styles.meter}>
        {Array.from({ length: total }, (_, index) => (
          <span key={index} className={`${styles.segment} ${index < used ? styles.spent : ""}`} />
        ))}
      </span>
    </div>
  );
}
