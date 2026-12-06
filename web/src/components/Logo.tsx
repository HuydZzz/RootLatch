import { useId } from "react";

/** The RootLatch mark, 76:100, in its gradient. */
export function Logo({ className, height = 26 }: { className?: string; height?: number }) {
  const id = useId();
  const gradient = `rl-grad-${id.replace(/[^a-zA-Z0-9-]/g, "")}`;
  return (
    <svg
      className={className}
      width={Math.round((height * 76) / 100)}
      height={height}
      viewBox="0 0 76 100"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="76" y2="100" gradientUnits="userSpaceOnUse">
          <stop stopColor="#EADBB8" />
          <stop offset="0.5" stopColor="#D9A44E" />
          <stop offset="1" stopColor="#4F6976" />
        </linearGradient>
      </defs>
      <path
        d="M0 0H48C55.4261 0 62.548 2.94999 67.799 8.20101C73.05 13.452 76 20.5739 76 28V52H48V28H0V0Z"
        fill={`url(#${gradient})`}
      />
      <path d="M28 52H48L76 80V100H56L28 72V52Z" fill={`url(#${gradient})`} />
      <path d="M0 72H28V100H0V72Z" fill={`url(#${gradient})`} />
    </svg>
  );
}
