import { BRAND } from "./brand";

/**
 * The mark is a caldera drawn the way a map draws it: contour lines, open on one side where the
 * crater wall has collapsed, with the cone inside. Read as a letter, it is a C.
 */
export function Mark({ size = 40 }: { size?: number }) {
  return (
    <svg class="mark" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <path d="M83.9 26.3 A41 41 0 1 0 83.9 73.7" fill="none" stroke="currentColor" stroke-width="9" stroke-linecap="round" />
      <path d="M70.4 33.4 A24 24 0 1 0 70.4 66.6" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" opacity="0.72" />
      <circle cx="58" cy="50" r="8.5" class="mark-cone" />
    </svg>
  );
}

/** The mark with the name beside it. */
export function Logo({ size = 40 }: { size?: number }) {
  return (
    <span class="logo" role="img" aria-label={BRAND.name}>
      <Mark size={size} />
      <span class="logo-name" style={{ fontSize: `${size * 0.62}px` }} aria-hidden="true">
        {BRAND.name}
      </span>
    </span>
  );
}
