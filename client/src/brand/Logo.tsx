import { BRAND } from "./brand";

/**
 * The mark is a road seen from above: it climbs, swings through a bend, and there is the rider,
 * the one bright point on it. Read as letters, it is the "r" and the dot of the "i" in the name.
 */
export function Mark({ size = 40 }: { size?: LogoSize }) {
  return (
    <svg class="mark" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <path d="M30 86 V52 a22 22 0 0 1 22 -22 h6" fill="none" stroke="currentColor" stroke-width="15" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="80" cy="30" r="9" class="mark-rider" />
    </svg>
  );
}

/** The mark's height: a number of pixels, or a CSS length such as "2.75em" to grow with the text around it. */
export type LogoSize = number | string;

/** The mark with the name beside it. */
export function Logo({ size = 40 }: { size?: LogoSize }) {
  return (
    <span class="logo" role="img" aria-label={BRAND.name}>
      <Mark size={size} />
      <span class="logo-name" style={{ fontSize: typeof size === "number" ? `${size * 0.66}px` : `calc(${size} * 0.66)` }} aria-hidden="true">
        {BRAND.name}
      </span>
    </span>
  );
}
