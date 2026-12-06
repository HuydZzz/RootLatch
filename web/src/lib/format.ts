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
