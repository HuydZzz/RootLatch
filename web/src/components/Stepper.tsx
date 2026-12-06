import { Fragment } from "react";
import { Icon } from "./icons";
import styles from "./Stepper.module.css";

/** The steps of a flow, with the one the person is on. Steps before it are done. */
export function Stepper({ steps, current }: { steps: readonly string[]; current: number }) {
  return (
    <ol className={styles.stepper} aria-label="Steps">
      {steps.map((label, index) => {
        const state = index < current ? "done" : index === current ? "current" : "upcoming";
        return (
          <Fragment key={label}>
            {index > 0 && <li className={styles.line} aria-hidden="true" />}
            <li className={`${styles.step} ${styles[state]}`} aria-current={state === "current" ? "step" : undefined}>
              <span className={styles.circle}>
                {state === "done" ? <Icon name="check" size={14} /> : index + 1}
              </span>
              <span className={styles.label}>
                {label}
                {state === "done" && <span className="visually-hidden"> (done)</span>}
              </span>
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}
