import type { FeeColour } from '@/types/database';

/**
 * The palette a category or a head is painted in.
 *
 * Colour is doing real work on these screens, not decoration. A fee grid is
 * twenty tiles whose names are "DAY SCHOOL FEE" and "DAY BOARDING FEE" — two
 * careful readings apart — and the eye finds the orange one long before it
 * finishes reading either. It is the same argument as the module tones in the
 * sidebar: a colour that stays put is recognised, and a wall of grey is not.
 *
 * Held as tokens rather than hex, so the tiles follow the theme instead of
 * fighting it, and a school that rebrands does not end up with six hard-coded
 * blues nobody can find.
 */
export const FEE_TILE: Record<FeeColour, string> = {
  sky: 'bg-sky-400 text-sky-950',
  amber: 'bg-amber-400 text-amber-950',
  lime: 'bg-lime-500 text-lime-950',
  emerald: 'bg-emerald-500 text-emerald-950',
  rose: 'bg-rose-400 text-rose-950',
  violet: 'bg-violet-400 text-violet-950',
};

/**
 * The same colours as a strip down the left edge of a card.
 *
 * A tile used to be a 140px block of this colour with the code in a ring on it,
 * which found the orange one across a grid of twenty and also made the fee
 * screens look like a different product from the rest of the ERP. A rail keeps
 * the finding and loses the poster: full strength, so it survives a glance from
 * a distance where the chip beside the name has blurred into the text.
 */
export const FEE_RAIL: Record<FeeColour, string> = {
  sky: 'bg-sky-400 dark:bg-sky-500',
  amber: 'bg-amber-400 dark:bg-amber-500',
  lime: 'bg-lime-500 dark:bg-lime-600',
  emerald: 'bg-emerald-500 dark:bg-emerald-600',
  rose: 'bg-rose-400 dark:bg-rose-500',
  violet: 'bg-violet-400 dark:bg-violet-500',
};

/** The same colours as a swatch, for the picker. */
export const FEE_SWATCH: Record<FeeColour, string> = {
  sky: 'bg-sky-400',
  amber: 'bg-amber-400',
  lime: 'bg-lime-500',
  emerald: 'bg-emerald-500',
  rose: 'bg-rose-400',
  violet: 'bg-violet-400',
};

export const FEE_COLOUR_NAMES: Record<FeeColour, string> = {
  sky: 'Sky',
  amber: 'Amber',
  lime: 'Lime',
  emerald: 'Emerald',
  rose: 'Rose',
  violet: 'Violet',
};

/**
 * The two letters in the circle. Prefers the code the school gave — that is the
 * one they will recognise on a receipt — and falls back to initials so a
 * category created without one is still distinguishable rather than blank.
 */
export function tileInitials(code: string | null, name: string): string {
  const trimmed = code?.trim();
  if (trimmed) return trimmed.slice(0, 2).toUpperCase();

  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '—';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/**
 * The colour a category is painted in when nobody picked one.
 *
 * The swatch grid is gone from the category editor. Which of six hues "RTE" is
 * has no right answer, and the picker was the loudest control in a form whose
 * real questions are the name and which classes it reaches — six coloured
 * circles pull the eye past a required field to a decision that changes
 * nothing. The colour still has a job on the grid, so it is derived from the
 * name rather than asked for.
 *
 * Deterministic, and hashed rather than taken from the name's length: length
 * would paint "General", "RTE Quota" and "Staff Ward" from a two-value palette
 * and hand the grid back the wall of sameness the colour exists to break.
 */
export function autoFeeColour(seed: string): FeeColour {
  const palette = Object.keys(FEE_TILE) as FeeColour[];

  let hash = 0;
  for (const character of seed.trim().toLowerCase()) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return palette[hash % palette.length];
}

/**
 * The same colours at a whisper, for a card's head band.
 *
 * The rail and the chip are what find a card across a grid; they are also the
 * full-strength colour, and a card whose whole head is painted in it is the
 * poster the rail exists to have replaced. This is the third weight: a wash
 * faint enough to read black text on, which ties the head band to the rail
 * without adding a second loud thing to look at.
 *
 * `globals.css` reserves depth — glass, blur, elevation — for the dashboards,
 * so a work screen gets its richness from colour and edge instead. A wash is
 * that vocabulary, in this module's own palette rather than a hue number.
 */
export const FEE_WASH: Record<FeeColour, string> = {
  sky: 'bg-gradient-to-br from-sky-100 via-sky-50 to-transparent dark:from-sky-500/25 dark:via-sky-500/10',
  amber: 'bg-gradient-to-br from-amber-100 via-amber-50 to-transparent dark:from-amber-500/25 dark:via-amber-500/10',
  lime: 'bg-gradient-to-br from-lime-100 via-lime-50 to-transparent dark:from-lime-500/25 dark:via-lime-500/10',
  emerald: 'bg-gradient-to-br from-emerald-100 via-emerald-50 to-transparent dark:from-emerald-500/25 dark:via-emerald-500/10',
  rose: 'bg-gradient-to-br from-rose-100 via-rose-50 to-transparent dark:from-rose-500/25 dark:via-rose-500/10',
  violet: 'bg-gradient-to-br from-violet-100 via-violet-50 to-transparent dark:from-violet-500/25 dark:via-violet-500/10',
};

/**
 * The colour a card is actually painted in.
 *
 * `autoFeeColour` runs when a record is CREATED, so every category written
 * since the swatch grid was removed carries a hue derived from its name. Every
 * category written before it carries `sky` — the column's database default —
 * and a school that set its categories up in 2024 therefore opens this screen
 * to a grid of identical blue cards, which is precisely the wall of sameness
 * the palette exists to break.
 *
 * So the stored colour wins unless it is that untouched default, in which case
 * it is derived from the name instead. This is idempotent for a row created the
 * new way: `autoFeeColour` is deterministic, so a category it genuinely painted
 * sky re-derives to sky and nothing moves.
 *
 * Nothing is written back. A display fallback cannot be wrong about a record
 * the way a migration that guessed at six thousand rows can.
 */
export function displayFeeColour(stored: FeeColour | null | undefined, name: string): FeeColour {
  if (!isDerivedFeeColour(stored)) return stored as FeeColour;
  return autoFeeColour(name);
}

/**
 * Whether the hue on screen came from the NAME rather than from the record.
 *
 * Exported so a screen can caption the colour honestly. The category editor
 * prints the hue it is about to use, and "saved on the record" under a colour
 * `displayFeeColour` had just derived is a sentence that is simply false —
 * which on a settings screen is worse than printing nothing.
 */
export function isDerivedFeeColour(stored: FeeColour | null | undefined): boolean {
  return !stored || stored === 'sky';
}
