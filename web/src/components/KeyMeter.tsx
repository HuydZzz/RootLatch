import styles from "./KeyMeter.module.css";

/** With this many one-time keys left or fewer, it is time to renew them. */
export const FEW_KEYS = 8;

/**
 * The one-time keys as a row of segments, those spent first. It repeats the
 * line next to it for the eye only. Past 64 keys, a segment stands for several.
 */
export function KeyMeter({ used, total }: { used: number; total: number }) {
  const count = Math.min(total, 64);
  const spent = used === 0 ? 0 : Math.max(1, Math.round((used / total) * count));
  return (
    <div className={`${styles.meter} ${total - used <= FEW_KEYS ? styles.few : ""}`} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className={`${styles.segment} ${i < spent ? styles.spent : ""}`} />
      ))}
    </div>
  );
}
