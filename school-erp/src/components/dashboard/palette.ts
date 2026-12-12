/**
 * The one palette every dashboard chart draws from.
 *
 * ── Why the charts do not use `--chart-1..6` ──────────────────────────────────
 * The app's own chart tokens are brand-first (lilac), chosen to sit beside it.
 * They were never built as a *categorical* set: in their emerald-first days the
 * emerald and the grass green were one colour to a protanope, and three of the
 * six dropped under the chroma floor. The design tokens follow the brand, and a
 * brand colour is about identity, not data — and a
 * series nobody can tell from the series beside it is not a design decision.
 *
 * So the marks carry these hexes, and everything that is text — labels, values,
 * legends, axis ticks — wears the app's own text tokens. Colour identifies a
 * mark; it never has to be read.
 *
 * ── The surfaces these were validated against ────────────────────────────────
 * Contrast is only meaningful against the ground the chart actually renders on,
 * and a glass panel has no fixed ground. That is what `.glass-well` is for: a
 * chart always sits in a well, and the well composites to a known colour —
 * `#fdfcfd` light, `#120d13` dark (lilac wells; re-run 2026-12-12). Both runs of
 * `dataviz/scripts/validate_palette.js` pass against exactly those:
 *
 *   light  lightness band PASS · chroma PASS · CVD worst adjacent ΔE 9.1
 *          · normal-vision worst adjacent ΔE 19.6 · contrast WARN
 *   dark   lightness band PASS · chroma PASS · CVD worst adjacent ΔE 8.4
 *          · normal-vision worst adjacent ΔE 19.3 · contrast PASS
 *
 * The light-mode contrast WARN is not dismissable: aqua, yellow and magenta all
 * sit under 3:1 on a near-white ground. It obligates *relief* — every chart
 * below therefore ships visible labels or a table of the same numbers, so no
 * value is reachable only by matching a colour. That obligation is the reason
 * `ShareBar` labels its legend with values rather than just names.
 *
 * ── Theme switching ──────────────────────────────────────────────────────────
 * `light-dark()` rather than reading the theme in JavaScript. Both roots set
 * `color-scheme` (`:root` light, `.dark` dark), so the browser resolves the pair
 * itself — which means a chart rendered on the server is already the right
 * colour on first paint, with no flash and no client-side theme hook.
 */

/** A colour that has been stepped for each surface. Never one hex for both. */
export interface VizSlot {
  light: string;
  dark: string;
}

/** `light-dark()`, so the browser picks the step and the server needs no theme. */
export function vizColor(slot: VizSlot): string {
  return `light-dark(${slot.light}, ${slot.dark})`;
}

/**
 * Categorical — identity. Assigned in this fixed order and NEVER cycled: the
 * order is the CVD-safety mechanism, not a preference. A seventh series folds
 * into `OTHER_SLOT` rather than inventing a hue, because a generated seventh is
 * indistinguishable from one of these six under simulation.
 */
export const CATEGORICAL: readonly VizSlot[] = [
  { light: '#2a78d6', dark: '#3987e5' }, // 1 blue
  { light: '#eb6834', dark: '#d95926' }, // 2 orange
  { light: '#1baf7a', dark: '#199e70' }, // 3 aqua
  { light: '#eda100', dark: '#c98500' }, // 4 yellow
  { light: '#e87ba4', dark: '#d55181' }, // 5 magenta
  { light: '#008300', dark: '#008300' }, // 6 green
] as const;

/** Where the tail goes once the six slots are spent. Grey, so it reads as "rest". */
export const OTHER_SLOT: VizSlot = { light: '#8a8a86', dark: '#8a8a86' };

/**
 * De-emphasis — the context a highlighted mark stands out from, and the track
 * a sparkline draws its own history on. Near-zero chroma, so it can never be
 * mistaken for one of the six.
 */
export const DE_EMPHASIS: VizSlot = { light: '#9aa8a2', dark: '#6b7d75' };

/**
 * Ordinal — a single blue hue, monotone light→dark, for a scale that HAS an
 * order: the five admission stages, class-wise bands, tiers. Validated with
 * `--ordinal` in both modes (monotone PASS, ΔL gaps PASS, light-end contrast
 * 2.07:1 light / 2.21:1 dark, single hue PASS).
 *
 * Deliberately not the categorical set. Colouring ordered stages with six
 * unrelated hues throws away the one thing the reader needs — that stage four
 * comes after stage three.
 */
export const ORDINAL_5: readonly VizSlot[] = [
  { light: '#86b6ef', dark: '#cde2fb' },
  { light: '#5598e7', dark: '#9ec5f4' },
  { light: '#2a78d6', dark: '#6da7ec' },
  { light: '#1c5cab', dark: '#2a78d6' },
  { light: '#104281', dark: '#184f95' },
] as const;

/**
 * Picks `count` evenly spaced steps out of the ordinal ramp, so a three-band
 * scale keeps the ends of the ramp instead of using only its pale half.
 */
export function ordinalRamp(count: number): VizSlot[] {
  if (count <= 1) return [ORDINAL_5[2]];
  if (count >= ORDINAL_5.length) return [...ORDINAL_5];
  const last = ORDINAL_5.length - 1;
  return Array.from({ length: count }, (_, i) =>
    ORDINAL_5[Math.round((i * last) / (count - 1))],
  );
}

/**
 * The one hue a single-series chart uses. Slot 1, because a lone series is not
 * carrying identity against anything and the safe default is the darkest,
 * highest-contrast step available.
 */
export const SINGLE_SERIES: VizSlot = CATEGORICAL[0];

/**
 * Status — state, not identity. Reserved: none of these may ever stand in for
 * "series 4", and no categorical slot may stand in for a state. Each ships with
 * a label beside it, which is also what covers the two that sit under 3:1 on a
 * light ground.
 */
export const STATUS = {
  good: { light: '#0ca30c', dark: '#0ca30c' },
  warning: { light: '#fab219', dark: '#fab219' },
  serious: { light: '#ec835a', dark: '#ec835a' },
  critical: { light: '#d03b3b', dark: '#d03b3b' },
} as const satisfies Record<string, VizSlot>;

export type StatusRole = keyof typeof STATUS;

/**
 * Chart chrome comes from the APP's tokens rather than from the palette, so a
 * chart's grid and baseline are the same hairlines as the table beside it. Only
 * the data marks are palette-coloured.
 */
export const CHROME = {
  /** Hairline gridline — one step off the well, never dashed. */
  grid: 'color-mix(in oklab, var(--border) 85%, transparent)',
  /** The line a bar grows from, a shade firmer than the grid. */
  axis: 'var(--input)',
  /** The 2px gap and ring that separate touching marks. It is the well, not white. */
  well: 'var(--glass-well)',
} as const;
