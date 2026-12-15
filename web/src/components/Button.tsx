import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import styles from "./Button.module.css";
import { Icon, type IconName } from "./icons";

type Variant = "primary" | "secondary";

interface CommonProps {
  variant?: Variant;
  /** Stretches the button to the width of its container. */
  block?: boolean;
  /** An icon after the label, such as arrow-up-right for a link that leaves. */
  trailingIcon?: IconName;
  children: ReactNode;
}

function classes(variant: Variant, block: boolean | undefined, extra?: string): string {
  return [styles.button, styles[variant], block ? styles.block : "", extra ?? ""].filter(Boolean).join(" ");
}

export function Button({
  variant = "primary",
  block,
  trailingIcon,
  children,
  className,
  type = "button",
  ...rest
}: CommonProps & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type={type} className={classes(variant, block, className)} {...rest}>
      <span>{children}</span>
      {trailingIcon !== undefined && <Icon name={trailingIcon} size={16} className={styles.icon} />}
    </button>
  );
}

/** A link in the accent color, such as "Public page ↗". External links open in a new tab, with an arrow. */
export function TextLink({
  href,
  external,
  className,
  children,
}: {
  href: string;
  external?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const classes = ["press", styles.link, className ?? ""].filter(Boolean).join(" ");
  if (external) {
    return (
      <a className={classes} href={href} target="_blank" rel="noreferrer noopener">
        <span className={styles.linkText}>{children}</span>
        <Icon name="arrow-up-right" size={16} className={styles.icon} />
      </a>
    );
  }
  return (
    <Link className={classes} href={href}>
      <span className={styles.linkText}>{children}</span>
    </Link>
  );
}

/** A link that looks like a button. External links open in a new tab. */
export function ButtonLink({
  variant = "primary",
  block,
  trailingIcon,
  children,
  href,
  external,
  className,
}: CommonProps & { href: string; external?: boolean; className?: string }) {
  const content = (
    <>
      <span>{children}</span>
      {trailingIcon !== undefined && <Icon name={trailingIcon} size={16} className={styles.icon} />}
    </>
  );
  if (external) {
    return (
      <a className={classes(variant, block, className)} href={href} target="_blank" rel="noreferrer noopener">
        {content}
      </a>
    );
  }
  return (
    <Link className={classes(variant, block, className)} href={href}>
      {content}
    </Link>
  );
}
