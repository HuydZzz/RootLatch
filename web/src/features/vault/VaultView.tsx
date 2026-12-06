"use client";

import type { CommitRecord } from "@rootlatch/sdk";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { Button, ButtonLink, TextLink } from "@/components/Button";
import fieldStyles from "@/components/Field.module.css";
import { FundsNote } from "@/components/FundsNote";
import { InlineError } from "@/components/InlineError";
import { Page } from "@/components/Page";
import { TxStatus } from "@/components/TxStatus";
import { type Estimate, depositEstimate, gasPrice } from "@/lib/fees";
import { formatGnot, parseGnot, plural } from "@/lib/format";
import { network, transactionUrl, vaultPageUrl } from "@/lib/network";
import { useTransaction } from "@/lib/transaction";
import { type Holding, NoVault, depositCall, readHolding } from "@/lib/vault";
import { useWallet } from "@/lib/wallet";
import stepStyles from "../shared/steps.module.css";
import styles from "./vault.module.css";

const TITLE = "Vault";

/** What the vault holds for the connected account, and a deposit from it. */
export function VaultView() {
  const wallet = useWallet();
  const account = wallet.status === "connected" ? wallet.account : null;

  if (network.vault === "") {
    return (
      <Page title={TITLE}>
        <Message>There is no vault on this network.</Message>
      </Page>
    );
  }

  // Nothing to say until the wallet answers: no card that is gone a moment later.
  if (wallet.status === "checking") return <Page title={TITLE}>{null}</Page>;

  if (account === null) {
    return (
      <Page title={TITLE}>
        <Intro />
        <Message
          action={
            <>
              <Button onClick={() => void wallet.connect()}>Connect wallet</Button>
              <ButtonLink variant="secondary" href="/vault/withdraw/">
                Withdraw
              </ButtonLink>
            </>
          }
        >
          Connect a wallet to see what the vault holds for your account.
        </Message>
      </Page>
    );
  }

  const record = wallet.record;
  if (record === undefined) {
    return (
      <Page title={TITLE}>
        {wallet.readFailed && (
          <Message
            action={
              <Button variant="secondary" onClick={() => void wallet.refresh()}>
                Try again
              </Button>
            }
          >
            This account could not be read from the registry.
          </Message>
        )}
      </Page>
    );
  }

  if (record === null) {
    return (
      <Page title={TITLE}>
        <Intro />
        <Message action={<ButtonLink href="/protect/">Protect my account</ButtonLink>}>
          This account is not protected yet. The vault only keeps GNOT for protected accounts.
        </Message>
      </Page>
    );
  }

  return (
    <Page title={TITLE}>
      <Intro />
      <Holdings record={record} />
    </Page>
  );
}

function Intro() {
  return (
    <p className={styles.intro}>
      GNOT in the vault can only be taken out with the account&apos;s 24 words, from any wallet. The account&apos;s
      own key cannot do it, so a stolen key cannot empty the vault.
    </p>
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

function Holdings({ record }: { record: CommitRecord }) {
  const [holding, setHolding] = useState<Holding | null>(null);
  const [problem, setProblem] = useState<"no-vault" | "unreadable" | null>(null);
  const ticket = useRef(0);

  const read = useCallback(async () => {
    const mine = ++ticket.current;
    try {
      const found = await readHolding(record.account);
      if (mine !== ticket.current) return;
      setHolding(found);
      setProblem(null);
    } catch (cause) {
      if (mine === ticket.current) setProblem(cause instanceof NoVault ? "no-vault" : "unreadable");
    }
  }, [record.account]);

  useEffect(() => {
    setHolding(null);
    void read();
  }, [read]);

  if (problem === "no-vault") return <Message>There is no vault on this network yet.</Message>;
  if (problem === "unreadable" && holding === null) {
    return (
      <Message
        action={
          <Button variant="secondary" onClick={() => void read()}>
            Try again
          </Button>
        }
      >
        The vault could not be read.
      </Message>
    );
  }

  return (
    <>
      <section className={`${styles.card} ${styles.held} rim`} aria-labelledby="in-the-vault">
        <div className={styles.head}>
          <h2 id="in-the-vault" className={styles.label}>
            In the vault
          </h2>
          {holding !== null && holding.balance > 0 && (
            <ButtonLink variant="secondary" href="/vault/withdraw/">
              Withdraw
            </ButtonLink>
          )}
        </div>
        <p className={styles.value}>{holding === null ? "…" : formatGnot(holding.balance)}</p>
        {holding !== null && (
          <p className={styles.detail}>{plural(holding.nonce, "withdrawal", "withdrawals")} so far</p>
        )}
      </section>

      <Deposit account={record.account} onDeposited={() => void read()} />

      <div className={styles.links}>
        <TextLink href={vaultPageUrl(record.account)} external>
          Vault page
        </TextLink>
      </div>
    </>
  );
}

function Deposit({ account, onDeposited }: { account: string; onDeposited(): void }) {
  const wallet = useWallet();
  const { state, run, reset } = useTransaction();
  const inputId = useId();
  const errorId = useId();
  const [text, setText] = useState("");
  const [estimate, setEstimate] = useState<Estimate | null>(null);

  useEffect(() => {
    let live = true;
    void gasPrice().then((price) => live && setEstimate(depositEstimate(price)));
    return () => {
      live = false;
    };
  }, []);

  const amount = parseGnot(text);
  const error = text.trim() !== "" && amount === null ? "Write an amount in GNOT, such as 2.5." : null;

  const send = async () => {
    if (amount === null || estimate === null) return;
    let before: number | null = null;
    const ok = await run({
      cost: amount + estimate.expected,
      async prepare(payer) {
        if (payer.address !== account) throw new Error("Only the account itself can deposit. Select it in Adena.");
        before = (await readHolding(account)).balance;
        return { call: depositCall(amount), fee: estimate.fee };
      },
      async confirm() {
        return before !== null && (await readHolding(account)).balance >= before + amount;
      },
    });
    if (ok) {
      setText("");
      onDeposited();
    }
  };

  return (
    <section className={`${styles.card} ${styles.deposit} rim`} aria-labelledby="deposit">
      <h2 id="deposit" className={styles.label}>
        Deposit
      </h2>
      <form
        className={styles.depositForm}
        onSubmit={(event) => {
          event.preventDefault();
          if (state.phase === "idle") void send();
        }}
      >
        <label className={fieldStyles.label} htmlFor={inputId}>
          Amount in GNOT
        </label>
        <input
          id={inputId}
          className={`${fieldStyles.input} ${fieldStyles.mono} ${error !== null ? fieldStyles.invalid : ""}`}
          value={text}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error !== null || undefined}
          aria-describedby={error !== null ? errorId : undefined}
          onChange={(event) => {
            setText(event.target.value);
            // A new amount is a new deposit: what the last one showed goes.
            if (state.phase === "done" || state.phase === "failed") reset();
          }}
        />
        {error !== null && (
          <div className={fieldStyles.error}>
            <InlineError id={errorId}>{error}</InlineError>
          </div>
        )}
        <p className={stepStyles.note}>
          {estimate !== null ? `It costs about ${formatGnot(estimate.expected)} on top of the amount. ` : ""}Only this account can
          deposit.
        </p>
        <FundsNote need={amount !== null && estimate !== null ? amount + estimate.expected : null} />
        <div className={stepStyles.after24}>
          {state.phase === "idle" ? (
            <Button type="submit" disabled={amount === null || estimate === null || wallet.status === "checking"}>
              Deposit
            </Button>
          ) : (
            <TxStatus
              phase={state.phase}
              {...(state.reason !== undefined && { reason: state.reason })}
              href={state.hash ? transactionUrl(state.hash) : null}
              onRetry={() => {
                reset();
                void send();
              }}
            />
          )}
        </div>
      </form>
    </section>
  );
}
