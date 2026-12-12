/**
 * The rungs of a school, in the order a school climbs them.
 *
 * Classes used to be created by typing a name into an empty box, which made
 * three things the school's problem rather than the software's:
 *
 *   * Spelling. "Class 1", "Grade 1", "I" and "1st" are the same rung, and a
 *     school that typed all four over three years has four classes that no
 *     report groups together.
 *   * Order. `sort_order` was a number to invent. Left at its default of 0 —
 *     which is what happens — every class sorts equal and the list falls back
 *     to alphabetical, where Class 10 comes before Class 2.
 *   * Stage. `class_type` ("Primary", "Middle") is the same answer for every
 *     school and was still being typed by hand, differently each time.
 *
 * So the picker asks which rung, and the rung answers all three. The name it
 * suggests stays editable, because what a school calls the rung is genuinely
 * its own business — this file decides the ORDER, not the vocabulary.
 *
 * Nothing here is persisted. A class row still carries only its name, its
 * stage and its sequence; the level is how those three were filled in, not a
 * fourth column. That keeps the catalogue free to grow — a school adding a
 * pre-nursery rung next year does not migrate anything.
 *
 * Client-safe: no `server-only`, no Supabase. The dialog is a client component.
 */

export type ClassStage =
  | 'Pre-primary'
  | 'Primary'
  | 'Middle'
  | 'Secondary'
  | 'Senior Secondary';

export interface ClassLevel {
  /** Stable key for the picker. Never written to the database. */
  value: string;
  /** The name suggested in the form, and the one most schools keep. */
  label: string;
  /** Filled into `class_type`. */
  stage: ClassStage;
  /**
   * Other spellings of the same rung.
   *
   * Used only to recognise a class that already exists — opening "Grade 4" for
   * editing should land the picker on the fourth rung rather than on "Custom",
   * or the sequence it offers would be wrong for a class it understood
   * perfectly well.
   */
  aliases?: string[];
}

/** The sentinel the picker uses for a rung this catalogue does not know. */
export const CUSTOM_LEVEL = '__custom__';

/**
 * One apart, not ten.
 *
 * Ten would leave room to insert a rung later without renumbering, and was the
 * first thing tried. It is wrong here: schools already have classes numbered
 * 1, 2, 3… from before this picker existed, and a new class arriving at 150 —
 * or worse, at 10, landing between Grade 7 and Grade 8 — sorts nowhere near
 * where it belongs. The sequence has to be comparable with the numbers already
 * in the table, and those count from one.
 *
 * Inserting a rung between two others therefore means renumbering, which is
 * what the editable box on the form is for.
 */
const STEP = 1;

const ROMAN: Record<number, string> = {
  1: 'I', 2: 'II', 3: 'III', 4: 'IV', 5: 'V', 6: 'VI',
  7: 'VII', 8: 'VIII', 9: 'IX', 10: 'X', 11: 'XI', 12: 'XII',
};

const numbered = (n: number, stage: ClassStage): ClassLevel => ({
  value: `class-${n}`,
  label: `Class ${n}`,
  stage,
  aliases: [`Grade ${n}`, `Std ${n}`, `Standard ${n}`, `${n}`, ROMAN[n] ?? ''].filter(Boolean),
});

export const CLASS_LEVELS: readonly ClassLevel[] = [
  {
    value: 'pre-nursery',
    label: 'Pre-Nursery',
    stage: 'Pre-primary',
    aliases: ['Play Group', 'Playgroup', 'Play School', 'Toddler'],
  },
  { value: 'nursery', label: 'Nursery', stage: 'Pre-primary', aliases: ['Pre-KG', 'PreKG'] },
  {
    value: 'lkg',
    label: 'LKG',
    stage: 'Pre-primary',
    aliases: ['Lower KG', 'Junior KG', 'Jr KG', 'KG 1', 'KG1', 'Prep'],
  },
  {
    value: 'ukg',
    label: 'UKG',
    stage: 'Pre-primary',
    aliases: ['Upper KG', 'Senior KG', 'Sr KG', 'KG 2', 'KG2'],
  },
  numbered(1, 'Primary'),
  numbered(2, 'Primary'),
  numbered(3, 'Primary'),
  numbered(4, 'Primary'),
  numbered(5, 'Primary'),
  numbered(6, 'Middle'),
  numbered(7, 'Middle'),
  numbered(8, 'Middle'),
  numbered(9, 'Secondary'),
  numbered(10, 'Secondary'),
  numbered(11, 'Senior Secondary'),
  numbered(12, 'Senior Secondary'),
];

/** Where the picker sits in the list, or -1. */
export function classLevelIndex(value: string): number {
  return CLASS_LEVELS.findIndex((level) => level.value === value);
}

export function classLevel(value: string): ClassLevel | null {
  return CLASS_LEVELS.find((level) => level.value === value) ?? null;
}

/**
 * The sequence a rung defaults to — its position in the list, ten apart.
 *
 * The form pre-fills this and the administrator may overwrite it. That is the
 * point: the default is right for the school that runs Nursery to Class 12 in
 * that order, and the box is there for the one that does not.
 */
export function classLevelSortOrder(value: string): number {
  const index = classLevelIndex(value);
  return index < 0 ? 0 : (index + 1) * STEP;
}

/** Case- and punctuation-blind, so "Jr. KG", "jr kg" and "JR-KG" all match. */
function normalise(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Which rung an existing class name is, or null when it is one of a school's
 * own invention ("Bridge Year", "Foundation B").
 */
export function matchClassLevel(name: string): ClassLevel | null {
  const wanted = normalise(name);
  if (!wanted) return null;

  return (
    CLASS_LEVELS.find(
      (level) =>
        normalise(level.label) === wanted ||
        (level.aliases ?? []).some((alias) => normalise(alias) === wanted),
    ) ?? null
  );
}

/**
 * The stage colours — one tone per stage, and the same tone wherever the stage
 * appears: the rail down the left of a class in the list, the dot in the
 * picker, the chip beside the name and the wash behind the detail header.
 *
 * Five stages, five hues already in the palette. The senior end takes the red
 * only as a *subtle* wash, never as an alert: it is the top of the school, not
 * a problem with it.
 */
/**
 * The five stages, in five colours that are theirs.
 *
 * ── Why these are not the status tokens any more ───────────────────────────
 * They used to be: Pre-primary wore `warning`, Senior Secondary wore
 * `destructive`, and the rest took `success`, `info` and `primary`. Two things
 * were wrong with that.
 *
 * The first is meaning. Those tokens are reserved — they say good, careful,
 * wrong — and a stage is none of those. A page of Senior Secondary children
 * painted in the same red the app uses for a failed save reads as a list of
 * problems, and Pre-primary in amber reads as a warning about four-year-olds.
 * Nothing about being in Class XII is a fault condition.
 *
 * The second is that it did not work. `success` is grass and `primary` is the
 * brand emerald, 21° apart: as chips beside a label they were just about
 * distinguishable, and as the pale washes behind a grid of student cards
 * Primary and Secondary were the same colour. A roll of two hundred children
 * came out as one green blur, which is the opposite of what colouring them by
 * stage is for.
 *
 * ── How these five were chosen ─────────────────────────────────────────────
 * Not by eye. They are amber-600, emerald-500, sky-600, violet-600 and
 * pink-600, checked with a palette validator over EVERY pair rather than
 * neighbouring ones — a grid puts any two stages side by side — for lightness
 * band, chroma, separation under deuteranopia/protanopia/tritanopia, separation
 * under normal vision, and contrast against the page. Light mode passes all
 * five checks; the amber/emerald pair that failed protanopia in the obvious
 * arrangement is why the greens moved and the reds went pink.
 *
 * Dark mode is its own selection from the same ramps rather than an automatic
 * flip, because the dark surface admits a narrower lightness band: emerald-500
 * sits just above it, so the Primary rail steps to green-600 there. Its worst
 * pair separates at ΔE 6.1, which is only acceptable because of the next
 * paragraph.
 *
 * ── Why the colour is never the only signal ────────────────────────────────
 * Every surface that uses these also prints the stage or the class in words —
 * the card names its stage under the photograph, the chip carries the class
 * name, the classes screen labels its rows. So hue is a grouping aid that lets
 * a mixed page be scanned in bands, and the word is what actually identifies
 * the stage. Nothing here is carried by colour alone.
 */
export const STAGE_TONES: Record<
  ClassStage,
  { chip: string; rail: string; dot: string; wash: string }
> = {
  'Pre-primary': {
    chip: 'bg-amber-50 text-amber-800 ring-amber-600/25 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-500/25',
    rail: 'bg-amber-600',
    dot: 'bg-amber-600',
    wash: 'bg-amber-50/70 dark:bg-amber-950/30',
  },
  Primary: {
    chip: 'bg-emerald-50 text-emerald-800 ring-emerald-600/25 dark:bg-emerald-950/40 dark:text-emerald-200 dark:ring-emerald-500/25',
    rail: 'bg-emerald-500 dark:bg-green-600',
    dot: 'bg-emerald-500 dark:bg-green-600',
    wash: 'bg-emerald-50/70 dark:bg-emerald-950/30',
  },
  Middle: {
    chip: 'bg-sky-50 text-sky-800 ring-sky-600/25 dark:bg-sky-950/40 dark:text-sky-200 dark:ring-sky-500/25',
    rail: 'bg-sky-600',
    dot: 'bg-sky-600',
    wash: 'bg-sky-50/70 dark:bg-sky-950/30',
  },
  Secondary: {
    chip: 'bg-violet-50 text-violet-800 ring-violet-600/25 dark:bg-violet-950/40 dark:text-violet-200 dark:ring-violet-500/25',
    rail: 'bg-violet-600',
    dot: 'bg-violet-600',
    wash: 'bg-violet-50/70 dark:bg-violet-950/30',
  },
  'Senior Secondary': {
    chip: 'bg-pink-50 text-pink-800 ring-pink-600/25 dark:bg-pink-950/40 dark:text-pink-200 dark:ring-pink-500/25',
    rail: 'bg-pink-600',
    dot: 'bg-pink-600',
    wash: 'bg-pink-50/70 dark:bg-pink-950/30',
  },
};

/**
 * The tone for whatever is in `class_type`, including the values a school
 * typed itself before this catalogue existed. Unknown stages read as neutral
 * rather than borrowing a colour that would claim a rung they are not on.
 */
export function stageTone(classType: string | null | undefined) {
  const stage = (Object.keys(STAGE_TONES) as ClassStage[]).find(
    (key) => normalise(key) === normalise(classType ?? ''),
  );
  return (
    (stage && STAGE_TONES[stage]) || {
      chip: 'bg-muted text-muted-foreground ring-border',
      rail: 'bg-border',
      dot: 'bg-muted-foreground/40',
      wash: 'bg-muted/50',
    }
  );
}
