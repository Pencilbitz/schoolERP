/**
 * The colour a department is painted in, everywhere it appears.
 *
 * A staff list is forty rows of "<name> · <department> · <designation>", three
 * columns of prose that all look alike from a foot away. The department is the
 * thing people actually scan for — "who is in Science?" — and it is a word
 * buried in the middle of the row. Giving each department a colour turns that
 * scan into a glance: the eye groups the Science rows before it has read one.
 *
 * The colour is assigned by POSITION in the school's own department list, not
 * by hashing the name. Two reasons. A hash collides, and the two departments
 * that collide are the two the school looks at most; and a hash of a UUID is
 * not reproducible by anyone reading the code. Position gives the departments
 * a school created first the hues furthest apart, and a school that renames a
 * department keeps its colour.
 *
 * Colour is the supporting signal and never the only one — the department name
 * sits beside every dot, chip and avatar this file tints. That is the same
 * arrangement as `STAGE_TONES` in the academics module, and the reason a
 * colour-blind reader loses nothing here.
 */
export interface DepartmentTone {
  /** Full-height tick at the start of a row. */
  rail: string;
  /** The pill the department name sits in. */
  chip: string;
  /** A solid dot, for filter buttons and legends. */
  dot: string;
  /** Pale wash behind an avatar or a selected filter. */
  wash: string;
  /** Avatar circle: wash plus a matching ring and letterform. */
  avatar: string;
}

/**
 * Eight hues, spaced around the wheel rather than walked around it, so the
 * first two departments a school creates are not two blues. Held as Tailwind
 * scale colours rather than theme tokens on purpose: these are categorical
 * labels, not states, and borrowing `--success` for "Science" would make a
 * department read as an outcome.
 */
export const DEPARTMENT_TONES: DepartmentTone[] = [
  {
    rail: 'bg-sky-500',
    chip: 'bg-sky-50 text-sky-800 ring-sky-600/25 dark:bg-sky-950/50 dark:text-sky-200 dark:ring-sky-500/25',
    dot: 'bg-sky-500',
    wash: 'bg-sky-50/70 dark:bg-sky-950/30',
    avatar:
      'bg-sky-100 text-sky-800 ring-sky-600/20 dark:bg-sky-950/60 dark:text-sky-200 dark:ring-sky-500/25',
  },
  {
    rail: 'bg-emerald-500',
    chip: 'bg-emerald-50 text-emerald-800 ring-emerald-600/25 dark:bg-emerald-950/50 dark:text-emerald-200 dark:ring-emerald-500/25',
    dot: 'bg-emerald-500',
    wash: 'bg-emerald-50/70 dark:bg-emerald-950/30',
    avatar:
      'bg-emerald-100 text-emerald-800 ring-emerald-600/20 dark:bg-emerald-950/60 dark:text-emerald-200 dark:ring-emerald-500/25',
  },
  {
    rail: 'bg-violet-500',
    chip: 'bg-violet-50 text-violet-800 ring-violet-600/25 dark:bg-violet-950/50 dark:text-violet-200 dark:ring-violet-500/25',
    dot: 'bg-violet-500',
    wash: 'bg-violet-50/70 dark:bg-violet-950/30',
    avatar:
      'bg-violet-100 text-violet-800 ring-violet-600/20 dark:bg-violet-950/60 dark:text-violet-200 dark:ring-violet-500/25',
  },
  {
    rail: 'bg-amber-500',
    chip: 'bg-amber-50 text-amber-800 ring-amber-600/25 dark:bg-amber-950/50 dark:text-amber-200 dark:ring-amber-500/25',
    dot: 'bg-amber-500',
    wash: 'bg-amber-50/70 dark:bg-amber-950/30',
    avatar:
      'bg-amber-100 text-amber-900 ring-amber-600/20 dark:bg-amber-950/60 dark:text-amber-200 dark:ring-amber-500/25',
  },
  {
    rail: 'bg-rose-500',
    chip: 'bg-rose-50 text-rose-800 ring-rose-600/25 dark:bg-rose-950/50 dark:text-rose-200 dark:ring-rose-500/25',
    dot: 'bg-rose-500',
    wash: 'bg-rose-50/70 dark:bg-rose-950/30',
    avatar:
      'bg-rose-100 text-rose-800 ring-rose-600/20 dark:bg-rose-950/60 dark:text-rose-200 dark:ring-rose-500/25',
  },
  {
    rail: 'bg-cyan-500',
    chip: 'bg-cyan-50 text-cyan-800 ring-cyan-600/25 dark:bg-cyan-950/50 dark:text-cyan-200 dark:ring-cyan-500/25',
    dot: 'bg-cyan-500',
    wash: 'bg-cyan-50/70 dark:bg-cyan-950/30',
    avatar:
      'bg-cyan-100 text-cyan-800 ring-cyan-600/20 dark:bg-cyan-950/60 dark:text-cyan-200 dark:ring-cyan-500/25',
  },
  {
    rail: 'bg-fuchsia-500',
    chip: 'bg-fuchsia-50 text-fuchsia-800 ring-fuchsia-600/25 dark:bg-fuchsia-950/50 dark:text-fuchsia-200 dark:ring-fuchsia-500/25',
    dot: 'bg-fuchsia-500',
    wash: 'bg-fuchsia-50/70 dark:bg-fuchsia-950/30',
    avatar:
      'bg-fuchsia-100 text-fuchsia-800 ring-fuchsia-600/20 dark:bg-fuchsia-950/60 dark:text-fuchsia-200 dark:ring-fuchsia-500/25',
  },
  {
    rail: 'bg-lime-500',
    chip: 'bg-lime-50 text-lime-800 ring-lime-600/25 dark:bg-lime-950/50 dark:text-lime-200 dark:ring-lime-500/25',
    dot: 'bg-lime-500',
    wash: 'bg-lime-50/70 dark:bg-lime-950/30',
    avatar:
      'bg-lime-100 text-lime-900 ring-lime-600/20 dark:bg-lime-950/60 dark:text-lime-200 dark:ring-lime-500/25',
  },
];

/**
 * Somebody with no department yet. Deliberately colourless: an unfinished
 * record should not look like it belongs to a team, and the grey is the same
 * grey the "records with gaps" tile counts.
 */
export const NO_DEPARTMENT_TONE: DepartmentTone = {
  rail: 'bg-border',
  chip: 'bg-muted text-muted-foreground ring-border',
  dot: 'bg-muted-foreground/40',
  wash: 'bg-muted/40',
  avatar: 'bg-muted text-muted-foreground ring-border',
};

/**
 * Departments in the order the school lists them, mapped to their tone.
 *
 * The lookup is by id rather than name, so two departments a school named the
 * same thing still separate, and a rename doesn't reshuffle the page.
 */
export function departmentTones(departments: { id: string }[]): Map<string, DepartmentTone> {
  return new Map(
    departments.map((department, index) => [
      department.id,
      DEPARTMENT_TONES[index % DEPARTMENT_TONES.length],
    ]),
  );
}

/** The tone for one department id, including `null` and ids no longer listed. */
export function departmentTone(
  tones: Map<string, DepartmentTone>,
  departmentId: string | null | undefined,
): DepartmentTone {
  if (!departmentId) return NO_DEPARTMENT_TONE;
  return tones.get(departmentId) ?? NO_DEPARTMENT_TONE;
}
