import type { CSSProperties } from 'react';

/**
 * One hue in, three surfaces out — the colour system the coloured screens share.
 *
 * Written for the Approvals hub and now also worn by Roles & permissions, which
 * has the same shape and the same problem: a rail of areas on one screen is a
 * consolidation only if the reader can tell at a glance which one they are in.
 * It lives in `lib` rather than beside one of them so the second screen wears
 * the first one's colours rather than a second set that drifts from them.
 *
 * ── Why a module and not three helpers on the chrome ──────────────────────
 * Because both sides of the boundary paint. The header is a server component
 * and the cards under it are client ones, and a function cannot cross that
 * line: passing `ink` down as a prop fails at render with "Functions cannot be
 * passed directly to Client Components". A plain module with no runtime
 * directive is imported by each side for itself, so the crown on a card and the
 * crown on the header are the same three lines of arithmetic rather than two
 * copies that drift.
 *
 * ── Why oklch and not a Tailwind colour ───────────────────────────────────
 * The same reason `.nav-chip` gives: lightness in oklch is perceptual, so 0.62
 * is the same brightness at 62° as it is at 300°. That is what stops the gold
 * tab reading as "selected" beside the violet one — the eye takes the brightest
 * thing in a row as the chosen one, and hand-picked hex families get this
 * wrong every time, especially on the yellows.
 *
 * One figure serves both themes because these are paint on a card, not text on
 * it: a mid-lightness accent holds against a white ground and a near-black one
 * alike. Anything that has to be READ stays on a semantic token.
 */

/** Ink at a hue, at the one lightness the whole hub uses. */
export function ink(hue: number, alpha = 1): string {
  return `oklch(0.62 0.145 ${hue} / ${alpha})`;
}

/** The 2–3px strip a card wears instead of a coloured border. */
export function crown(hue: number): CSSProperties {
  return {
    backgroundImage: `linear-gradient(to right, ${ink(hue)}, ${ink(hue, 0.55)}, ${ink(hue, 0.05)})`,
  };
}

/** A head band's tint. Faint on purpose: it is a ground, not a highlight. */
export function wash(hue: number): CSSProperties {
  return {
    backgroundImage: `linear-gradient(to bottom right, ${ink(hue, 0.1)}, transparent 62%)`,
  };
}

/** The `--nav-h` knob `.nav-chip` derives its tile from. */
export function chip(hue: number): CSSProperties {
  return { '--nav-h': hue } as CSSProperties;
}
