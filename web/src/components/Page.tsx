import type { ReactNode } from "react";
import styles from "./Page.module.css";
import { Stepper } from "./Stepper";

interface PageProps {
  title: string;
  /** The steps of the flow and the index of the current one, if the page is a flow. */
  steps?: { labels: readonly string[]; current: number };
  /** Forms are 640 pixels wide, overviews 880. */
  width?: "form" | "wide";
  children: ReactNode;
}

export function Page({ title, steps, width = "form", children }: PageProps) {
  return (
    <div className={`${styles.page} ${width === "wide" ? styles.wide : ""}`}>
      <h1 className={styles.title}>{title}</h1>
      {steps !== undefined && (
        <div className={styles.steps}>
          <Stepper steps={steps.labels} current={steps.current} />
        </div>
      )}
      <div className={steps !== undefined ? styles.bodyAfterSteps : styles.body}>{children}</div>
    </div>
  );
}
