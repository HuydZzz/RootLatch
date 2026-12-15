"use client";

import { type CommitRecord, isAddress, lookup } from "@rootlatch/sdk";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { Button, ButtonLink, TextLink } from "@/components/Button";
import { Explain } from "@/components/Explain";
import { FoldCard } from "@/components/FoldCard";
import fieldStyles from "@/components/Field.module.css";
import { FundsNote } from "@/components/FundsNote";
import { InlineError } from "@/components/InlineError";
import { Links } from "@/components/Links";
import { Page } from "@/components/Page";
import { TxStatus } from "@/components/TxStatus";
import {
  type Estimate,
  cancelEstimate,
  depositEstimate,
  gasPrice,
  releaseEstimate,
  requestEstimate,
} from "@/lib/fees";
import {
  formatCountdown,
  formatDuration,
  formatGnot,
  formatGnotExact,
  formatMoment,
  mediumAddress,
  parseGnot,
} from "@/lib/format";
import { network, transactionUrl, vaultPageUrl } from "@/lib/network";
import { useNow } from "@/lib/now";
import { knowsCommit } from "@/lib/ownership";
import { useTransaction } from "@/lib/transaction";
import { NoVault, isAppAddress, readHolding as readFirstHolding } from "@/lib/vault";
import {
  DEFAULT_DELAY,
  DELAYS,
  type Holding,
  type Pending,
  cancelCall,
  depositCall,
  readHolding,
  releaseCall,
  requestCall,
} from "@/lib/vault2";
import { useWallet } from "@/lib/wallet";
import { WordsStep } from "../shared/WordsStep";
import stepStyles from "../shared/steps.module.css";
import styles from "./vault.module.css";

const TITLE = "Vault";
const ADDRESS_LENGTH = 40;

/** What the words say when they did not make the commit the vault would sit behind. */
const NOT_YOUR_COMMIT =
  "These words do not match this account's commit. If they are the words you protected it with, someone else made this commit with your wallet key: do not deposit, and move your funds to a new account.";

/** The fee estimate for one kind of transaction, once the gas price is known. */
function useEstimate(make: (price: Awaited<ReturnType<typeof gasPrice>>) => Estimate): Estimate | null {
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  useEffect(() => {
    let live = true;
    void gasPrice().then((price) => live && setEstimate(make(price)));
    return () => {
      live = false;
    };
  }, [make]);
  return estimate;
}

/** What the vault holds for the connected account, what waits to leave it, and what can be done. */
export function VaultView() {
  const wallet = useWallet();
  const account = wallet.status === "connected" ? wallet.account : null;

  if (network.vault2 === "") {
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
              <ButtonLink variant="secondary" href="/vault/stop/">
                Stop a withdrawal
              </ButtonLink>
              <ButtonLink variant="secondary" href="/vault/ticket/">
                Stop ticket
              </ButtonLink>
            </>
          }
        >
          Connect a wallet to see what the vault holds for your account. Stopping a withdrawal takes only your 24 words, or
          a stop ticket.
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
          This account has no second key yet. The vault only keeps GNOT for accounts that have one.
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
    <Explain title="How the vault works">
      <p>
        GNOT here waits before it leaves. Your wallet key can ask for a withdrawal, which is paid only once the waiting period
        is over. Until then, your 24 words can stop it from any wallet, and they can also take the GNOT out at once.
      </p>
      <p>
        Only GNOT in this vault is covered. Nothing warns you of a request unless a stop ticket is loaded on the stop
        ticket page and that page stays open: it reads the vault every few seconds, rings when a withdrawal is asked for
        if alerts are on, and lets whoever is there stop it from any wallet, without your words.
      </p>
    </Explain>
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
  const wallet = useWallet();
  // undefined while reading; null when the account never deposited.
  const [holding, setHolding] = useState<Holding | null | undefined>(undefined);
  const [problem, setProblem] = useState<"no-vault" | "unreadable" | null>(null);
  const [first, setFirst] = useState(0);
  const ticket = useRef(0);
  const pending = holding?.pending ?? null;
  const now = useNow(pending !== null);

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
    setHolding(undefined);
    void read();
  }, [read]);

  // While a withdrawal waits, someone may release it or a stop may land: read again now and then.
  useEffect(() => {
    if (pending === null) return;
    const timer = setInterval(() => void read(), 15_000);
    return () => clearInterval(timer);
  }, [pending, read]);

  // The first vault shows only while it still holds something for the account.
  useEffect(() => {
    if (network.vault === "") return;
    let live = true;
    readFirstHolding(record.account).then(
      (found) => live && setFirst(found.balance),
      () => {
        // Nothing to show.
      },
    );
    return () => {
      live = false;
    };
  }, [record.account]);

  if (problem === "no-vault") {
    return (
      <Message
        {...(network.vault !== "" && {
          action: (
            <ButtonLink variant="secondary" href="/vault/first/">
              First vault
            </ButtonLink>
          ),
        })}
      >
        There is no vault on this network yet.
      </Message>
    );
  }
  if (problem === "unreadable" && holding === undefined) {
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

  const isAccount = wallet.status === "connected" && wallet.account !== null && wallet.account.address === record.account;
  const balance = holding?.balance ?? 0;

  let detail = "";
  if (holding === null) detail = "Nothing deposited yet.";
  else if (holding?.stopped) detail = "Stopped: only your 24 words can take GNOT out.";
  else if (holding !== undefined) detail = `Waiting period: ${formatDuration(holding.delay)}.`;

  return (
    <>
      <section className={`${styles.card} ${styles.held} rim`} aria-labelledby="in-the-vault">
        <div className={styles.head}>
          <h2 id="in-the-vault" className={styles.label}>
            In the vault
          </h2>
          {balance > 0 && (
            <ButtonLink variant="secondary" href="/vault/withdraw/">
              Withdraw now
            </ButtonLink>
          )}
        </div>
        <p className={styles.value}>{holding === undefined ? "…" : formatGnot(balance)}</p>
        {detail !== "" && <p className={styles.detail}>{detail}</p>}
      </section>

      {holding && pending !== null && (
        <PendingCard account={record.account} pending={pending} now={now} isAccount={isAccount} onChange={() => void read()} />
      )}

      {holding && !holding.stopped && pending === null && balance > 0 && (
        <RequestCard account={record.account} holding={holding} onRequested={() => void read()} />
      )}

      {holding !== undefined && !holding?.stopped && (
        <DepositCard record={record} holding={holding} onDeposited={() => void read()} />
      )}

      <Links>
        {holding && !holding.stopped && <TextLink href="/vault/stop/">Stop with your 24 words</TextLink>}
        {holding && !holding.stopped && <TextLink href="/vault/ticket/make/">Make a stop ticket</TextLink>}
        <TextLink href={vaultPageUrl(record.account)} external>
          Vault page
        </TextLink>
        {first > 0 && <TextLink href="/vault/first/">First vault: {formatGnot(first)}</TextLink>}
      </Links>
    </>
  );
}

function PendingCard({
  account,
  pending,
  now,
  isAccount,
  onChange,
}: {
  account: string;
  pending: Pending;
  now: number;
  isAccount: boolean;
  onChange(): void;
}) {
  const { state, run, reset } = useTransaction();
  const releaseCost = useEstimate(releaseEstimate);
  const cancelCost = useEstimate(cancelEstimate);
  const left = pending.releaseAt - now;
  const due = left <= 0;

  const release = async () => {
    if (releaseCost === null) return;
    const ok = await run({
      cost: releaseCost.expected,
      async prepare() {
        return { call: releaseCall(account), fee: releaseCost.fee };
      },
      async confirm() {
        const after = await readHolding(account);
        return after !== null && after.pending === null;
      },
    });
    if (ok) onChange();
  };

  const cancel = async () => {
    if (cancelCost === null) return;
    const ok = await run({
      cost: cancelCost.expected,
      async prepare(payer) {
        if (payer.address !== account) throw new Error("Only the account itself can cancel. Select it in Adena.");
        return { call: cancelCall(), fee: cancelCost.fee };
      },
      async confirm() {
        const after = await readHolding(account);
        return after !== null && after.pending === null;
      },
    });
    if (ok) onChange();
  };

  return (
    <section className={`${styles.card} ${styles.pending} rim`} aria-labelledby="waiting">
      <h2 id="waiting" className={styles.label}>
        Withdrawal waiting
      </h2>
      <p className={styles.value}>{formatGnotExact(pending.amount)}</p>
      <p className={styles.detail}>
        To{" "}
        <span className={styles.address} title={pending.to}>
          {mediumAddress(pending.to)}
        </span>
      </p>
      <p className={styles.when}>
        {due
          ? "The waiting period is over: anyone can release it now. Until someone does, a stop still calls it off."
          : `It can be paid out from ${formatMoment(pending.releaseAt)}, in\u00a0${formatCountdown(left)}.`}
      </p>
      {!due && <p className={styles.warn}>Did you not ask for it? Stop it with your 24 words before then.</p>}
      {state.phase === "idle" ? (
        <div className={styles.messageAction}>
          {due ? (
            <>
              <Button onClick={() => void release()} disabled={releaseCost === null}>
                Release
              </Button>
              <ButtonLink variant="secondary" href="/vault/stop/">
                Stop it
              </ButtonLink>
            </>
          ) : (
            <ButtonLink href="/vault/stop/">Stop it</ButtonLink>
          )}
          {isAccount && (
            <Button variant="secondary" onClick={() => void cancel()} disabled={cancelCost === null}>
              Cancel
            </Button>
          )}
        </div>
      ) : (
        <div className={stepStyles.after24}>
          <TxStatus
            phase={state.phase}
            {...(state.reason !== undefined && { reason: state.reason })}
            href={state.hash ? transactionUrl(state.hash) : null}
            onRetry={reset}
          />
        </div>
      )}
    </section>
  );
}

function RequestCard({ account, holding, onRequested }: { account: string; holding: Holding; onRequested(): void }) {
  const wallet = useWallet();
  const { state, run, reset } = useTransaction();
  const estimate = useEstimate(requestEstimate);
  const amountId = useId();
  const toId = useId();
  const [amountText, setAmountText] = useState("");
  const [to, setTo] = useState("");
  const [toBlurred, setToBlurred] = useState(false);

  const amount = parseGnot(amountText);
  const target = to.trim().toLowerCase();
  const targetValid = isAddress(target);

  let amountError: string | null = null;
  if (amountText.trim() !== "" && amount === null) amountError = "Write an amount in GNOT, such as 2.5.";
  else if (amount !== null && amount > holding.balance) amountError = `The vault holds ${formatGnotExact(holding.balance)} for this account.`;
  let toError: string | null = null;
  if (target !== "" && !targetValid && (toBlurred || target.length >= ADDRESS_LENGTH)) toError = "This is not a valid address.";
  else if (targetValid && isAppAddress(target)) toError = "This is a vault's or the registry's own address. GNOT sent there could never come out.";

  const ready = amount !== null && amountError === null && targetValid && toError === null && estimate !== null;

  const send = async () => {
    if (!ready || amount === null || estimate === null) return;
    const ok = await run({
      cost: estimate.expected,
      async prepare(payer) {
        if (payer.address !== account) throw new Error("Only the account itself can ask for a withdrawal. Select it in Adena.");
        const fresh = await readHolding(account);
        if (fresh === null || fresh.balance < amount) throw new Error("The vault holds less than that for this account.");
        if (fresh.stopped) throw new Error("Your 24 words stopped this vault. Only they can take GNOT out now.");
        if (fresh.pending !== null) throw new Error("A withdrawal is already waiting. Cancel it, or let it be released, first.");
        return { call: requestCall(amount, target), fee: estimate.fee };
      },
      async confirm() {
        const after = await readHolding(account);
        return after?.pending?.amount === amount && after.pending.to === target;
      },
    });
    if (ok) {
      setAmountText("");
      setTo("");
      reset();
      onRequested();
    }
  };

  return (
    <FoldCard className={`${styles.card} ${styles.deposit} rim`} title="Request a withdrawal" titleClassName={styles.label} folds>
      <form
        className={styles.depositForm}
        onSubmit={(event) => {
          event.preventDefault();
          if (state.phase === "idle") void send();
        }}
      >
        <label className={fieldStyles.label} htmlFor={amountId}>
          Amount in GNOT
        </label>
        <input
          id={amountId}
          className={`${fieldStyles.input} ${fieldStyles.mono} ${amountError !== null ? fieldStyles.invalid : ""}`}
          value={amountText}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={amountError !== null || undefined}
          onChange={(event) => {
            setAmountText(event.target.value);
            if (state.phase === "failed") reset();
          }}
        />
        {amountError !== null && (
          <div className={fieldStyles.error}>
            <InlineError>{amountError}</InlineError>
          </div>
        )}

        <label className={`${fieldStyles.label} ${styles.nextField}`} htmlFor={toId}>
          Send to
        </label>
        <input
          id={toId}
          className={`${fieldStyles.input} ${fieldStyles.mono} ${toError !== null ? fieldStyles.invalid : ""}`}
          value={to}
          placeholder="g1…"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={toError !== null || undefined}
          onChange={(event) => {
            setTo(event.target.value);
            setToBlurred(false);
            if (state.phase === "failed") reset();
          }}
          onBlur={() => setToBlurred(true)}
        />
        {toError !== null && (
          <div className={fieldStyles.error}>
            <InlineError>{toError}</InlineError>
          </div>
        )}

        <p className={stepStyles.note}>
          Paid {formatDuration(holding.delay)} after you ask. Until then, your 24 words can stop it.
          {estimate !== null ? ` It costs about ${formatGnot(estimate.expected)}.` : ""}
        </p>
        <FundsNote need={estimate !== null ? estimate.expected : null} />
        <div className={stepStyles.after24}>
          {state.phase === "idle" ? (
            <Button type="submit" disabled={!ready || wallet.status === "checking"}>
              Request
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
    </FoldCard>
  );
}

function DepositCard({
  record,
  holding,
  onDeposited,
}: {
  record: CommitRecord;
  holding: Holding | null;
  onDeposited(): void;
}) {
  // null until this device has looked; storage is not read on the server.
  const [known, setKnown] = useState<boolean | null>(null);
  useEffect(() => setKnown(knowsCommit(record)), [record]);

  // The words checked here lead to the form they open the way to, not to a folded card.
  const [checked, setChecked] = useState(false);

  const folds = holding !== null && (holding.balance > 0 || holding.pending !== null);
  if (known === null) return null;
  if (!known) {
    return (
      <OwnerCheck
        record={record}
        folds={folds}
        onChecked={() => {
          setChecked(true);
          setKnown(true);
        }}
      />
    );
  }
  return <DepositForm account={record.account} holding={holding} folds={folds && !checked} onDeposited={onDeposited} />;
}

/** Before the first deposit from a device: the words show the commit is the owner's. */
function OwnerCheck({ record, folds, onChecked }: { record: CommitRecord; folds: boolean; onChecked(): void }) {
  const [open, setOpen] = useState(false);
  return (
    <FoldCard className={`${styles.card} ${styles.deposit} rim`} title="Deposit" titleClassName={styles.label} folds={folds}>
      <p className={styles.checkText}>
        Before you deposit from this device, show with your 24 words that this account&apos;s commit is yours. Someone who
        held your wallet key before you protected it could have made it, and would then take the GNOT.
      </p>
      <div className={stepStyles.after24}>
        {open ? (
          <WordsStep record={record} action="Check" mismatch={NOT_YOUR_COMMIT} onContinue={onChecked} />
        ) : (
          <Button onClick={() => setOpen(true)}>Check my 24 words</Button>
        )}
      </div>
    </FoldCard>
  );
}

/** Under an hour, a withdrawal can be paid before its owner looks at this page. */
const SHORT_DELAY = 60 * 60;

function DepositForm({
  account,
  holding,
  folds,
  onDeposited,
}: {
  account: string;
  holding: Holding | null;
  folds: boolean;
  onDeposited(): void;
}) {
  const wallet = useWallet();
  const { state, run, reset } = useTransaction();
  const estimate = useEstimate(depositEstimate);
  const amountId = useId();
  const delayId = useId();
  const errorId = useId();
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<number | null>(null);
  // The last deposit sent, which may still land: pressing again must not send a second one.
  const attempt = useRef<{ amount: number; before: number } | null>(null);
  const [landed, setLanded] = useState(false);

  // The first deposit sets the waiting period. A later one keeps it or
  // lengthens it, as the vault does: nothing can shorten it.
  const current = holding?.delay ?? null;
  const options =
    current === null
      ? DELAYS
      : [...DELAYS.filter((option) => option.seconds > current), { seconds: current, label: `${formatDuration(current)}, as now` }];
  const delay = current === null ? (chosen ?? DEFAULT_DELAY) : Math.max(chosen ?? current, current);
  const amount = parseGnot(text);
  const error = text.trim() !== "" && amount === null ? "Write an amount in GNOT, such as 2.5." : null;

  const send = async () => {
    if (amount === null || estimate === null) return;
    // A deposit sent before may have gone through while the page waited for it.
    const last = attempt.current;
    if (last !== null && last.amount === amount) {
      const balance = (await readHolding(account).catch(() => null))?.balance;
      if (balance !== undefined && balance >= last.before + amount) {
        attempt.current = null;
        setText("");
        setLanded(true);
        onDeposited();
        return;
      }
    }
    const ok = await run({
      cost: amount + estimate.expected,
      async prepare(payer) {
        if (payer.address !== account) throw new Error("Only the account itself can deposit. Select it in Adena.");
        // The commit may have changed since the page was read: it must still be one this device knows.
        const fresh = await lookup(network.rpc, network.registry, account);
        if (fresh === null || !knowsCommit(fresh)) {
          // Read the account again, so the words are checked against its new commit.
          void wallet.refresh();
          throw new Error("The commit of this account changed. Check your 24 words again.");
        }
        if (attempt.current === null || attempt.current.amount !== amount) {
          attempt.current = { amount, before: (await readHolding(account))?.balance ?? 0 };
        }
        return { call: depositCall(amount, delay), fee: estimate.fee };
      },
      async confirm() {
        const sent = attempt.current;
        const after = await readHolding(account);
        return sent !== null && after !== null && after.balance >= sent.before + amount;
      },
    });
    if (ok) {
      attempt.current = null;
      setText("");
      onDeposited();
    }
  };

  return (
    <FoldCard className={`${styles.card} ${styles.deposit} rim`} title="Deposit" titleClassName={styles.label} folds={folds}>
      <form
        className={styles.depositForm}
        onSubmit={(event) => {
          event.preventDefault();
          if (state.phase === "idle") void send();
        }}
      >
        <label className={fieldStyles.label} htmlFor={amountId}>
          Amount in GNOT
        </label>
        <input
          id={amountId}
          className={`${fieldStyles.input} ${fieldStyles.mono} ${error !== null ? fieldStyles.invalid : ""}`}
          value={text}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error !== null || undefined}
          aria-describedby={error !== null ? errorId : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setLanded(false);
            // A new amount is a new deposit: what the last one showed goes.
            if (state.phase === "done" || state.phase === "failed") reset();
          }}
        />
        {error !== null && (
          <div className={fieldStyles.error}>
            <InlineError id={errorId}>{error}</InlineError>
          </div>
        )}
        {network.mainnet && (
          <p className={styles.fieldWarn}>Start with a small amount: an independent audit is next on the roadmap.</p>
        )}

        <label className={`${fieldStyles.label} ${styles.nextField}`} htmlFor={delayId}>
          Waiting period
        </label>
        <select
          id={delayId}
          className={`${fieldStyles.input} ${styles.select}`}
          value={delay}
          onChange={(event) => setChosen(Number(event.target.value))}
        >
          {options.map((option) => (
            <option key={option.seconds} value={option.seconds}>
              {option.label}
            </option>
          ))}
        </select>
        {delay < SHORT_DELAY && (
          <p className={styles.fieldWarn}>Under an hour, a withdrawal your wallet key asks for can be paid before you look.</p>
        )}

        <p className={stepStyles.note}>
          {current === null
            ? "Every withdrawal your wallet key asks for will wait this long. It can never be shortened. "
            : delay > current
              ? `From this deposit on, withdrawals your wallet key asks for wait ${formatDuration(delay)}. It can never be shortened. `
              : `The waiting period stays ${formatDuration(current)}. `}
          {estimate !== null ? `It costs about ${formatGnot(estimate.expected)} on top of the amount. ` : ""}Only this account
          can deposit.
        </p>
        {landed && <p className={stepStyles.note}>The deposit you sent before went through.</p>}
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
    </FoldCard>
  );
}
