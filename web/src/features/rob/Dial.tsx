"use client";

import { type CSSProperties, type ReactNode, useEffect, useRef } from "react";
import { LivePicture } from "../landing/LivePicture";
import type { Entry } from "./robbery";
import type { Chapter } from "./story";
import styles from "./rob.module.css";

interface DialProps {
  /** What the ring of ticks shows: the chain arriving, or where the robbery stands. */
  state: "idle" | "fetching" | "starting" | "failed" | Chapter;
  /** The share of the ticks lit, from where to where, clockwise from the top: 0 to 1. */
  lit: [number, number];
  /** The last move: the dial shakes its head at one the vault refused. */
  last: Entry | null;
  children: ReactNode;
}

/** A ring of 120 ticks, one for each second of the wait. */
function Ticks() {
  return (
    <svg className={styles.ticks} viewBox="0 0 480 480" fill="none" aria-hidden="true" focusable="false">
      <circle cx="240" cy="240" r="232" pathLength="1200" stroke="currentColor" strokeWidth="8" strokeDasharray="1.6 8.4" />
    </svg>
  );
}

/** The vault: a ring of glass with the coins' light in it, inside the dial that counts the wait down. */
export function Dial({ state, lit: [from, to], last, children }: DialProps) {
  const dial = useRef<HTMLDivElement>(null);
  const refused = last !== null && last.refusal !== null ? last.id : 0;

  useEffect(() => {
    if (refused === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ease = "cubic-bezier(0.22, 1, 0.36, 1)";
    dial.current?.animate(
      [0, 6, -6, 4, 0].map((x, at) => ({ transform: `translateX(${x}px)`, offset: [0, 0.2857, 0.5714, 0.7857, 1][at], easing: ease })),
      { duration: 280 },
    );
  }, [refused]);

  return (
    <div ref={dial} className={styles.dial} data-state={state}>
      <div className={styles.glass} aria-hidden="true">
        <LivePicture
          className={`${styles.ring}`}
          still="/images/landing/hero-glass-ring.webp"
          video="/videos/landing/hero-glass-ring.mp4"
          width={1536}
          height={1024}
          eager
          stillOnTouch
        />
        <span className={styles.hole} />
      </div>
      <Ticks />
      <span className={styles.lit} style={{ "--from": from, "--to": to } as CSSProperties} aria-hidden="true">
        <Ticks />
      </span>
      {refused !== 0 && (
        <span key={refused} className={styles.flash} aria-hidden="true">
          <Ticks />
        </span>
      )}
      <div className={styles.face}>{children}</div>
    </div>
  );
}
