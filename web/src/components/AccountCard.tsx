import type { CommitRecord } from "@rootlatch/sdk";
import { keysLeft } from "@rootlatch/sdk";
import { plural, shortAddress } from "@/lib/format";
import styles from "./AccountCard.module.css";
import { StatusChip } from "./StatusChip";

/** One line about an account found in the registry. */
export function AccountCard({ record }: { record: CommitRecord }) {
  const left = keysLeft(record);
  return (
    <div className={`${styles.card} rim`}>
      <span className={styles.address} title={record.account}>
        {shortAddress(record.account)}
      </span>
      <StatusChip status="protected" />
      <span className={styles.keys}>{left === 0 ? "No keys left" : `${plural(left, "key", "keys")} left`}</span>
    </div>
  );
}
