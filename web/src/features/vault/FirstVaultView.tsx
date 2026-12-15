"use client";

import { type ReactNode, useEffect, useState } from "react";
import { Button, ButtonLink, TextLink } from "@/components/Button";
import { Links } from "@/components/Links";
import { Page } from "@/components/Page";
import { formatGnot } from "@/lib/format";
import { network, vaultPageUrl } from "@/lib/network";
import { NoVault, readHolding } from "@/lib/vault";
import { useWallet } from "@/lib/wallet";
import styles from "./vault.module.css";

const TITLE = "First vault";

/** What is left in the first vault for the connected account. The app takes deposits only on the Vault page. */
export function FirstVaultView() {
  const wallet = useWallet();
  const account = wallet.status === "connected" && wallet.account !== null ? wallet.account.address : null;
  // undefined while reading.
  const [balance, setBalance] = useState<number | undefined>(undefined);
  const [problem, setProblem] = useState<"no-vault" | "unreadable" | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (account === null || network.vault === "") return;
    let live = true;
    setBalance(undefined);
    setProblem(null);
    readHolding(account).then(
      (found) => live && setBalance(found.balance),
      (cause) => live && setProblem(cause instanceof NoVault ? "no-vault" : "unreadable"),
    );
    return () => {
      live = false;
    };
  }, [account, attempt]);

  if (network.vault === "" || problem === "no-vault") {
    return (
      <Page title={TITLE}>
        <Message>There is no first vault on this network.</Message>
      </Page>
    );
  }

  if (wallet.status === "checking") return <Page title={TITLE}>{null}</Page>;

  return (
    <Page title={TITLE}>
      <p className={styles.intro}>
        The app takes deposits only on the Vault page. What is left in the first vault comes out with your 24 words,
        from any wallet.
      </p>
      {account === null ? (
        <Message
          action={
            <>
              <Button onClick={() => void wallet.connect()}>Connect wallet</Button>
              <ButtonLink variant="secondary" href="/vault/first/withdraw/">
                Withdraw
              </ButtonLink>
            </>
          }
        >
          Connect a wallet to see what the first vault holds for your account.
        </Message>
      ) : problem === "unreadable" ? (
        <Message
          action={
            <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          }
        >
          The first vault could not be read.
        </Message>
      ) : (
        <>
          <section className={`${styles.card} ${styles.held} rim`} aria-labelledby="in-the-first-vault">
            <div className={styles.head}>
              <h2 id="in-the-first-vault" className={styles.label}>
                In the first vault
              </h2>
              {balance !== undefined && balance > 0 && (
                <ButtonLink variant="secondary" href="/vault/first/withdraw/">
                  Withdraw
                </ButtonLink>
              )}
            </div>
            <p className={styles.value}>{balance === undefined ? "…" : formatGnot(balance)}</p>
            {balance === 0 && <p className={styles.detail}>Nothing is left here.</p>}
          </section>
          <Links>
            <TextLink href="/vault/">Vault</TextLink>
            <TextLink href={vaultPageUrl(account, network.vault)} external>
              First vault page
            </TextLink>
          </Links>
        </>
      )}
    </Page>
  );
}

function Message({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className={`${styles.card} ${styles.message} rim`}>
      <p className={styles.messageText}>{children}</p>
      {action !== undefined && <div className={styles.messageAction}>{action}</div>}
    </div>
  );
}
