/**
 * Whether the device is worked by touch alone: a phone or a tablet, where
 * Adena, an extension of desktop browsers, cannot be installed. In the
 * browser only.
 */
export function isTouchDevice(): boolean {
  return window.matchMedia("(hover: none) and (pointer: coarse)").matches;
}
