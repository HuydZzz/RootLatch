"use client";

import { useState } from "react";
import { ADENA_INSTALL_URL } from "@/lib/adena";
import { isTouchDevice } from "@/lib/device";
import { network } from "@/lib/network";
import { useWallet } from "@/lib/wallet";
import { Button, ButtonLink } from "./Button";
import { InlineError } from "./InlineError";
import { Modal } from "./Modal";
import styles from "./WalletModals.module.css";

/** What the wallet is missing: Adena itself, or the right network. */
export function WalletModals() {
  const wallet = useWallet();
  const [switching, setSwitching] = useState(false);

  // It opens on a press, never on the server: the device can be asked.
  if (wallet.modal === "adena" && isTouchDevice()) {
    return (
      <Modal icon="wallet" title="Connect on a computer" onClose={wallet.closeModal}>
        <p className={styles.text}>
          RootLatch works with Adena, a wallet for desktop browsers. Here you can look up any account without one.
        </p>
        {/* A page of its own, read afresh: Look up takes the address from its link as it opens. */}
        <Button block onClick={() => window.location.assign(`/lookup/?address=${network.demoAccount}`)}>
          See a protected account
        </Button>
      </Modal>
    );
  }

  if (wallet.modal === "adena") {
    return (
      <Modal icon="wallet" title="Adena is needed" onClose={wallet.closeModal}>
        <ButtonLink block href={ADENA_INSTALL_URL} external trailingIcon="arrow-up-right">
          Install Adena
        </ButtonLink>
      </Modal>
    );
  }

  if (wallet.modal === "network") {
    return (
      <Modal icon="globe" title="Wrong network" onClose={wallet.closeModal}>
        <Button
          block
          disabled={switching}
          onClick={async () => {
            setSwitching(true);
            await wallet.switchNetwork();
            setSwitching(false);
          }}
        >
          {`Switch to ${network.name}`}
        </Button>
        {wallet.error !== null && <InlineError spaced>{wallet.error}</InlineError>}
      </Modal>
    );
  }

  return null;
}
