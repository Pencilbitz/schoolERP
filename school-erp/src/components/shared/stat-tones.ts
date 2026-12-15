/**
 * The gradient chip and corner glow each tone wears (VisionBitz, 2026-12-15):
 * light at the top-left, deep at the bottom-right, a white glyph and a drop
 * in the chip's own hue. Shared by the figure tiles, the page chip and the
 * dashboard's summary strip, and kept out of any `'use client'` module so a
 * server component can read it too.
 *
 * Primary is built from `--primary`, so a school that sets its own colour
 * gets its own chips.
 */
export const STAT_TONES = {
  primary: {
    chip: 'from-[color-mix(in_oklab,var(--primary),white_30%)] to-primary shadow-primary/30',
    glow: 'bg-primary/20',
  },
  success: { chip: 'from-emerald-400 to-emerald-600 shadow-emerald-600/30', glow: 'bg-emerald-400/20' },
  warning: { chip: 'from-amber-400 to-amber-600 shadow-amber-600/30', glow: 'bg-amber-400/25' },
  info: { chip: 'from-sky-400 to-sky-600 shadow-sky-600/30', glow: 'bg-sky-400/20' },
  destructive: { chip: 'from-rose-400 to-rose-600 shadow-rose-600/30', glow: 'bg-rose-400/20' },
  neutral: { chip: 'from-slate-400 to-slate-600 shadow-slate-600/30', glow: 'bg-slate-400/15' },
} as const;

export type StatTone = keyof typeof STAT_TONES;

/** A tone's gradient chip classes, for a chip drawn outside a tile. */
export function statChip(tone: StatTone): string {
  return STAT_TONES[tone].chip;
}
