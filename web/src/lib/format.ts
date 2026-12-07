/** "g1jg8…qf5": the start and the end of an address. */
export function shortAddress(address: string, head = 5, tail = 3): string {
  if (address.length <= head + tail + 1) return address;
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}

/** "g1jg8mtu…dhfvsqf5": a longer cut, where there is room. */
export function mediumAddress(address: string): string {
  return shortAddress(address, 8, 8);
}

const UGNOT_PER_GNOT = 1_000_000;

/** "0.26 GNOT" from an amount in ugnot. */
export function formatGnot(ugnot: number | bigint): string {
  const value = Number(ugnot) / UGNOT_PER_GNOT;
  if (value > 0 && value < 0.01) return "< 0.01 GNOT";
  return `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} GNOT`;
}

/** "1.234567 GNOT": every digit of an amount in ugnot, where it has to be exact. */
export function formatGnotExact(ugnot: number): string {
  const whole = Math.floor(ugnot / UGNOT_PER_GNOT);
  const rest = ugnot % UGNOT_PER_GNOT;
  const fraction = rest === 0 ? "" : `.${String(rest).padStart(6, "0").replace(/0+$/, "")}`;
  return `${whole.toLocaleString("en-US")}${fraction} GNOT`;
}

/**
 * The amount in ugnot of what a person typed in GNOT, such as "2.5", or null
 * when it is not an amount above zero with at most six decimals.
 */
export function parseGnot(text: string): number | null {
  const match = /^(\d*)(?:\.(\d{0,6}))?$/.exec(text.trim());
  if (match === null || !/\d/.test(text)) return null;
  const ugnot = Number(match[1] || "0") * UGNOT_PER_GNOT + Number((match[2] ?? "").padEnd(6, "0"));
  return Number.isSafeInteger(ugnot) && ugnot > 0 ? ugnot : null;
}

/** "4 Dec 2026" from Unix seconds. */
export function formatDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "1,613,389". */
export function formatNumber(value: number): string {
  return value.toLocaleString("en-US");
}

/** "1 key", "61 keys". */
export function plural(count: number, one: string, many: string): string {
  return `${formatNumber(count)} ${count === 1 ? one : many}`;
}

const UNITS: readonly [number, string, string][] = [
  [24 * 60 * 60, "day", "days"],
  [60 * 60, "hour", "hours"],
  [60, "minute", "minutes"],
  [1, "second", "seconds"],
];

/** "2 minutes", "1 day 12 hours": a span of time in its two largest units. */
export function formatDuration(seconds: number): string {
  let rest = Math.max(0, Math.floor(seconds));
  const parts: string[] = [];
  for (const [size, one, many] of UNITS) {
    const count = Math.floor(rest / size);
    rest -= count * size;
    if (count > 0 && parts.length < 2) parts.push(plural(count, one, many));
  }
  return parts.length > 0 ? parts.join(" ") : "0 seconds";
}

/** "1:58", "2 h 05 min", "3 days 4 h": the time left before something, as a countdown shows it. */
export function formatCountdown(seconds: number): string {
  const left = Math.max(0, Math.ceil(seconds));
  if (left < 60 * 60) return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  if (left < 24 * 60 * 60) {
    return `${Math.floor(left / 3600)} h ${String(Math.floor((left % 3600) / 60)).padStart(2, "0")} min`;
  }
  return `${plural(Math.floor(left / 86400), "day", "days")} ${Math.floor((left % 86400) / 3600)} h`;
}

/** "7 Dec, 14:32": a moment, in the time zone of the person reading. */
export function formatMoment(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
