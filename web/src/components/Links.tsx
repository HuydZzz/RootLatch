import type { ReactNode } from "react";
import styles from "./Links.module.css";

/** The ways on from a page, at its foot: links on one line, or rows to press on phones. */
export function Links({ children }: { children: ReactNode }) {
  return <div className={`${styles.links} rim`}>{children}</div>;
}
