"use client";

import { useState } from "react";
import { ADENA_INSTALL_URL } from "@/lib/adena";
import { network } from "@/lib/network";
import { useWallet } from "@/lib/wallet";
import { Button, ButtonLink } from "./Button";
import { InlineError } from "./InlineError";
import { Modal } from "./Modal";

/** What the wallet is missing: Adena itself, or the right network. */
export function WalletModals() {
  const wallet = useWallet();
  const [switching, setSwitching] = useState(false);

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
