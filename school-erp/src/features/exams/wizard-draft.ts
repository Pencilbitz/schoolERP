import type { ExamEntryMode } from '@/features/exams/masters-schema';

/**
 * The wizard's draft — what the school has described so far, before any of it
 * is written.
 *
 * Kept in one plain module so the arithmetic the wizard shows back ("out of
 * 100", "these columns add to 90, not 100") is ordinary functions rather than
 * something computed inside JSX. Every school-facing number in this feature is
 * wrong in a way somebody signs, so it is worth being able to read the sums in
 * one place.
 */

/** A subject a class is timetabled to take — the pool step 2 picks from. */
export interface Allocation {
  /** `class_subjects.id`, which is what an exam actually maps (0126). */
  id: string;
  classId: string;
  sectionId: string | null;
  sectionName: string | null;
  name: string;
  code: string | null;
  /** §9's three headings, from the subject's own type. */
  group: 'scholastic' | 'co_scholastic' | 'non_scholastic';
  isElective: boolean;
  sortOrder: number;
}

export interface DraftColumn {
  /** Client-only. The row has no database id until the build lands. */
  key: string;
  name: string;
  /**
   * What this column is out of.
   *
   * DERIVED, and not editable, once the column has `parts`: 0194's
   * `exam_sync_parent_max` sets a parent's `max_marks` to the sum of its
   * components' `coalesce(converts_to, max_marks)` on every write. A screen
   * that let somebody type a different number here would show a figure the
   * database overwrites the moment it is saved.
   */
  maxMarks: string;
  minPassMarks: string;
  /** Blank means the mark counts as itself. */
  convertsTo: string;
  entryMode: ExamEntryMode;
  gradeScaleId: string;
  calcIncluded: boolean;
  /**
   * The components this column is split into — 0194's `parent_id`, the other
   * way up.
   *
   * Empty is the ordinary case: the column is a leaf, marks are keyed into it.
   * Non-empty makes it a heading — Theory out of 80 made of Paper 1 and Paper
   * 2 — and 0194 refuses a mark on a parent that has components, because the
   * mark is the sum of theirs.
   */
  parts: DraftColumn[];
}

export interface DraftSubject {
  /** The allocation id — unique within the exam, so it doubles as the key. */
  allocationId: string;
  countsToTotal: boolean;
  entryMode: ExamEntryMode;
  gradeScaleId: string;
  passMarks: string;
  columns: DraftColumn[];
}

/** One class's slice of the draft, keyed by class id in the wizard's state. */
export type DraftByClass = Record<string, DraftSubject[]>;

/* -------------------------------------------------------------------------- */
/* Building rows                                                              */
/* -------------------------------------------------------------------------- */

let counter = 0;
/** Client-side ids only. Never sent — the database mints the real ones. */
export const newKey = () => `c${(counter += 1)}`;

export function blankColumn(name: string, maxMarks = '100'): DraftColumn {
  return {
    key: newKey(),
    name,
    maxMarks,
    minPassMarks: '',
    convertsTo: '',
    entryMode: 'marks',
    gradeScaleId: '',
    calcIncluded: true,
    parts: [],
  };
}

/**
 * How deep a column may be split, counted in activities.
 *
 * The database decides this, not the screen: 0194's `guard_exam_activity_parent`
 * refuses a fourth level with "Components may be nested three deep at most — an
 * activity, its components, and their papers. Deeper than that is a report card
 * nobody can read." The table hides the Split button at the bottom level rather
 * than offering an act that ends in that exception.
 */
export const MAX_COLUMN_DEPTH = 3;

/** Every column of a subject, parents and components alike, depth-first. */
export function eachColumn(
  columns: DraftColumn[],
  visit: (column: DraftColumn, depth: number, parent: DraftColumn | null) => void,
  depth = 1,
  parent: DraftColumn | null = null,
): void {
  for (const column of columns) {
    visit(column, depth, parent);
    if (column.parts.length > 0) eachColumn(column.parts, visit, depth + 1, column);
  }
}

/**
 * What the school said in steps 1 and 2, carried down to every subject.
 *
 * ── Why a default rather than a per-subject answer ────────────────────────
 * A school that grades does not grade one subject; it grades. Asking the same
 * question once per subject per class is the same answer typed forty times,
 * and the fortieth is the one that gets it wrong — which shows up as one
 * subject on one report card carrying a number where the rest carry letters.
 *
 * So it is answered once and applied here, and step 4 can still overrule it
 * for the one subject that really is different.
 */
export interface DraftDefaults {
  /** How a scholastic subject is keyed. Step 1's "marks or grade". */
  method: ExamEntryMode;
  /** The scale a graded subject reads. Step 2's answer; '' means the school default. */
  gradeScaleId: string;
}

export const DEFAULT_DEFAULTS: DraftDefaults = { method: 'marks', gradeScaleId: '' };

/**
 * A subject as it arrives in step 4, before anybody has touched it.
 *
 * It starts as ONE column called Total, because that is the shape most subjects
 * keep and a school that wants it should not have to do anything. Splitting is
 * the deliberate act; being whole is the default.
 *
 * A co-scholastic subject defaults out of the aggregate and to a grade, which
 * is what its type has meant since 0015 — and 0192 refuses the other
 * combination outright, so defaulting it wrongly would mean every such subject
 * shows a validation error the moment it appears. That holds whatever step 1
 * said: "we grade everything" is a statement about the scholastic subjects,
 * and a school that marks its papers still does not mark Discipline.
 */
export function draftFor(
  allocation: Allocation,
  defaults: DraftDefaults = DEFAULT_DEFAULTS,
): DraftSubject {
  const scholastic = allocation.group === 'scholastic';
  const mode: ExamEntryMode = scholastic ? defaults.method : 'grade';
  return {
    allocationId: allocation.id,
    /**
     * 0192's CHECK decides this, not the subject type alone. A grade carries
     * no number, so a school that chose grade-only in step 1 gets subjects
     * that sit out of the aggregate — the alternative is forty rows that each
     * show a validation error on a screen nobody has reached yet.
     */
    countsToTotal: scholastic && (mode === 'marks' || mode === 'marks_and_grade'),
    entryMode: mode,
    gradeScaleId: mode === 'marks' ? '' : defaults.gradeScaleId,
    passMarks: '',
    /**
     * A hundred even for a grade-only subject. `exam_activities.max_marks` is
     * NOT NULL and CHECKed above nought whatever the entry mode is — a grade
     * scale still has to know what band a mark would have fallen in — so a
     * blank here is a row the database refuses, discovered at the end of the
     * wizard rather than in the box that caused it.
     */
    columns: [
      {
        ...blankColumn('Total', '100'),
        /**
         * The column matches the subject it is the whole of.
         *
         * A one-column subject IS its column — the entry grid keys the column,
         * not the subject — so a subject set to grade whose single column still
         * said marks would ask the teacher for a number and then print a letter
         * nobody chose. The two only diverge once somebody splits the subject.
         */
        entryMode: mode,
        gradeScaleId: mode === 'marks' ? '' : defaults.gradeScaleId,
        /**
         * `exam_activities_graded_not_included`, obeyed at the source.
         *
         * The CHECK is `entry_mode in ('marks','marks_and_grade') or not
         * calc_included` — a grade carries no number, so a column keyed as one
         * has nothing to add in. `blankColumn` defaults the flag on, which is
         * right for the marks columns it usually makes and wrong for every
         * grade-only subject: adding a co-scholastic subject and pressing Save
         * wrote the subjects above it, then failed on this row with a 23514
         * naming a constraint. Half the class's structure landed and the screen
         * still said "unsaved changes".
         */
        calcIncluded: mode === 'marks' || mode === 'marks_and_grade',
      },
    ],
  };
}

/**
 * Whether a column may be added into its subject's total.
 *
 * One place, because three call sites need the same answer: the column a new
 * subject starts with, the columns rewritten when a subject's entry mode
 * changes, and the check that turns the CHECK into a sentence.
 */
export function canCountTowardsTotal(mode: ExamEntryMode): boolean {
  return mode === 'marks' || mode === 'marks_and_grade';
}

/* -------------------------------------------------------------------------- */
/* The arithmetic the wizard shows back                                       */
/* -------------------------------------------------------------------------- */

const num = (value: string): number | null => {
  if (value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * What one column contributes to its subject.
 *
 * The conversion is the point: a paper out of 40 that `converts_to` 100 puts
 * 100 into the subject total, not 40. Getting this backwards is the single
 * easiest way to publish a whole school's report cards out of the wrong
 * denominator, which is why it is one named function rather than an expression
 * repeated at each call site.
 */
/**
 * What a column is out of, once its components are taken into account.
 *
 * ── Why this sums every part and not only the counted ones ────────────────
 * Because that is what the database does. `exam_sync_parent_max` sums
 * `coalesce(converts_to, max_marks)` over ALL children with no `calc_included`
 * filter — an informational paper still widens the denominator its parent is
 * out of; what `calc_included` decides is whether the SCORE picks it up
 * (`exam_activity_score` filters there, and only there). Filtering here as well
 * would show one denominator on the screen and store another.
 */
export function columnMax(column: DraftColumn): number | null {
  if (column.parts.length === 0) return num(column.maxMarks);

  let total = 0;
  for (const part of column.parts) {
    const converted = num(part.convertsTo);
    const own = converted !== null ? converted : columnMax(part);
    if (own === null) return null;
    total += own;
  }
  return total;
}

/**
 * What one column contributes to its subject.
 *
 * The conversion is the point: a paper out of 40 that `converts_to` 100 puts
 * 100 into the subject total, not 40. Getting this backwards is the single
 * easiest way to publish a whole school's report cards out of the wrong
 * denominator, which is why it is one named function rather than an expression
 * repeated at each call site.
 *
 * A split column answers the same way — its conversion first, and its derived
 * maximum otherwise — because to the level above it, it is just a column.
 */
export function columnContribution(column: DraftColumn): number | null {
  if (!column.calcIncluded) return 0;
  if (column.entryMode === 'grade' || column.entryMode === 'rating') return 0;
  const converted = num(column.convertsTo);
  if (converted !== null) return converted;
  return columnMax(column);
}

/** What the subject is out of — the denominator its percentage will use. */
export function subjectTotal(subject: DraftSubject): number | null {
  let total = 0;
  for (const column of subject.columns) {
    const part = columnContribution(column);
    if (part === null) return null;
    total += part;
  }
  return total;
}

/** What the whole class's report card is out of. Excluded subjects sit out. */
export function classTotal(subjects: DraftSubject[]): number | null {
  let total = 0;
  for (const subject of subjects) {
    if (!subject.countsToTotal) continue;
    const part = subjectTotal(subject);
    if (part === null) return null;
    total += part;
  }
  return total;
}

/* -------------------------------------------------------------------------- */
/* What is still wrong                                                        */
/* -------------------------------------------------------------------------- */

export interface DraftProblem {
  allocationId: string;
  field: 'name' | 'max' | 'min' | 'convert' | 'total' | 'columns';
  message: string;
}

/**
 * Everything the database would refuse, found before it is asked.
 *
 * These are not extra rules — each one restates a CHECK constraint that already
 * exists (0104's positive maximum, its pass-within-max, 0192's numeric-modes-
 * only aggregate). Restating them here is what turns "23514 on
 * exam_activities_pass_within_max" into a sentence next to the box that is
 * wrong, on a screen where the person can still fix it before anything is
 * written.
 */
export function draftProblems(
  subjects: DraftSubject[],
  nameOf: (allocationId: string) => string,
): DraftProblem[] {
  const problems: DraftProblem[] = [];

  for (const subject of subjects) {
    const label = nameOf(subject.allocationId);

    if (subject.columns.length === 0) {
      problems.push({
        allocationId: subject.allocationId,
        field: 'columns',
        message: `${label} has no columns to enter marks into.`,
      });
      continue;
    }

    /**
     * Headings are checked among their SIBLINGS, not across the subject.
     *
     * "Paper 1" under Theory and "Paper 1" under Practical are two different
     * boxes on the grid, each read under its own heading, and a school that
     * splits two components the same way will name them the same way. What is
     * genuinely unkeyable is two boxes with one name in one list — which is
     * exactly what a per-level check catches.
     */
    const checkLevel = (columns: DraftColumn[], depth: number, path: string) => {
      const seen = new Set<string>();

      for (const column of columns) {
        const name = column.name.trim();
        const where = path ? `${path} · ${name || 'a part'}` : name || 'a column';

        if (name === '') {
          problems.push({
            allocationId: subject.allocationId,
            field: 'name',
            message: path
              ? `A part of ${path} in ${label} has no heading.`
              : `A column in ${label} has no heading.`,
          });
        } else if (seen.has(name.toLowerCase())) {
          // Not a database rule — `serial_no` is what is unique — but two
          // columns called "Written" produce a mark sheet nobody can key.
          problems.push({
            allocationId: subject.allocationId,
            field: 'name',
            message: path
              ? `${label} · ${path} has two parts called “${name}”.`
              : `${label} has two columns called “${name}”.`,
          });
        }
        seen.add(name.toLowerCase());

        const split = column.parts.length > 0;
        const max = columnMax(column);
        const min = num(column.minPassMarks);
        const converted = num(column.convertsTo);

        /**
         * Every column needs a maximum, INCLUDING a grade-only one — 0104 made
         * `max_marks` NOT NULL with a `> 0` CHECK and did not exempt the grade
         * modes 0192 added later. A split column's maximum is the sum of its
         * parts, so what this catches there is parts that add to nothing.
         */
        if (max === null || max <= 0) {
          problems.push({
            allocationId: subject.allocationId,
            field: 'max',
            message: split
              ? `${label} · ${where} is split into parts that add to nothing.`
              : `${label} · ${where} needs a maximum above nought.`,
          });
        }
        if (min !== null && max !== null && min > max) {
          problems.push({
            allocationId: subject.allocationId,
            field: 'min',
            message: `${label} · ${where} passes at ${min}, above its maximum of ${max}.`,
          });
        }
        if (converted !== null && converted <= 0) {
          problems.push({
            allocationId: subject.allocationId,
            field: 'convert',
            message: `${label} · ${where} converts to ${converted}, which is not a mark.`,
          });
        }

        /*
         * `exam_activities_graded_not_included` in words. A grade carries no
         * number, so a column keyed as one cannot be added into a total — and
         * the database refuses the row rather than the save, which meant the
         * subjects written before it stayed written.
         */
        if (column.calcIncluded && !canCountTowardsTotal(column.entryMode)) {
          problems.push({
            allocationId: subject.allocationId,
            field: 'columns',
            message: `${label} · ${where} is keyed as a ${column.entryMode === 'rating' ? 'rating' : 'grade'}, so it cannot be added into the total. Untick “added in”.`,
          });
        }

        /*
         * 0194's depth guard, said before it is hit. The table hides the Split
         * button at the bottom level, so reaching this means a draft that was
         * loaded from somewhere else — and the exception it would otherwise
         * raise names a table, not a subject.
         */
        if (split && depth >= MAX_COLUMN_DEPTH) {
          problems.push({
            allocationId: subject.allocationId,
            field: 'columns',
            message: `${label} · ${where} is split ${depth + 1} levels deep, and ${MAX_COLUMN_DEPTH} is the most a report card can carry.`,
          });
          continue;
        }

        if (split) checkLevel(column.parts, depth + 1, where);
      }
    };

    checkLevel(subject.columns, 1, '');

    /**
     * 0192's CHECK, in words. A grade carries no number, so a subject keyed as
     * one has nothing for the aggregate to add — the database refuses the
     * combination, and it refuses it at the end of a long form.
     */
    if (
      subject.countsToTotal &&
      subject.entryMode !== 'marks' &&
      subject.entryMode !== 'marks_and_grade'
    ) {
      problems.push({
        allocationId: subject.allocationId,
        field: 'total',
        message: `${label} is keyed as a grade, so it cannot count towards the total.`,
      });
    }
  }

  return problems;
}

/* -------------------------------------------------------------------------- */
/* Copying one class's answer to the others                                   */
/* -------------------------------------------------------------------------- */

/**
 * One class's structure, applied to every other class picked.
 *
 * ── Why this exists ───────────────────────────────────────────────────────
 * Classes at a level are examined identically. Half yearly for 6A, 6B and 6C is
 * one decision the school made once, and typing it three times is three chances
 * to write 80 where the others say 100 — a difference nobody sees until three
 * report cards come out of the same exam with different denominators.
 *
 * ── Why subjects are matched by NAME and not by id ────────────────────────
 * A `class_subjects` row belongs to exactly one class (0126), so class 6B's
 * Mathematics is a DIFFERENT id from class 6A's. There is no id in common to
 * copy across; the only thing the two rows share is the subject they point at,
 * and its name is what the school is actually saying is the same. Copying ids
 * would either fail every match or, worse, map 6A's allocation under 6B — which
 * 0321's build function refuses, at the end, in a sentence about a payload.
 *
 * ── What the target class KEEPS ───────────────────────────────────────────
 * Its own subjects. A subject the source class does not take is left exactly as
 * it was rather than deleted: "copy this" is not "make these identical", and a
 * class with one extra language should not lose it to a button labelled copy.
 * A subject BOTH take is overwritten, because that is the request.
 */
export function copyStructureAcross(
  draft: DraftByClass,
  fromClassId: string,
  toClassIds: string[],
  available: (classId: string) => Allocation[],
  nameOf: (allocationId: string) => string,
): DraftByClass {
  const source = draft[fromClassId] ?? [];
  if (source.length === 0) return draft;

  /** The source's answers, keyed by the only thing two classes share. */
  const byName = new Map<string, DraftSubject>();
  for (const subject of source) {
    byName.set(nameOf(subject.allocationId).trim().toLowerCase(), subject);
  }

  const next: DraftByClass = { ...draft };

  for (const classId of toClassIds) {
    if (classId === fromClassId) continue;

    const existing = next[classId] ?? [];
    const already = new Set(existing.map((subject) => subject.allocationId));
    const copied: DraftSubject[] = [];

    /**
     * Walk the SOURCE's order, not the target's.
     *
     * The order subjects sit in is part of what is being copied — it is the
     * order they print in on the card — so a class that receives the copy
     * receives the sequence too. Anything the target has that the source does
     * not is appended afterwards, keeping its own relative order.
     */
    for (const subject of source) {
      const wanted = nameOf(subject.allocationId).trim().toLowerCase();
      const match = available(classId).find(
        (allocation) => allocation.name.trim().toLowerCase() === wanted,
      );
      if (!match) continue;

      copied.push({
        ...subject,
        allocationId: match.id,
        // Columns are re-keyed: `key` is React's identity for the row, and two
        // classes sharing one key makes the second table's inputs steal the
        // first's cursor the moment both are rendered.
        columns: subject.columns.map((column) => ({ ...column, key: newKey() })),
      });
      already.delete(match.id);
    }

    const kept = existing.filter((subject) => already.has(subject.allocationId));
    next[classId] = [...copied, ...kept];
  }

  return next;
}

/**
 * What a copy would actually do, in the words the button needs before it runs.
 *
 * A button that says "copy to 4 classes" and silently matches two of them is
 * the shape that gets trusted and should not be. This counts the subjects that
 * WILL land and the ones that cannot, so the screen can say so first.
 */
export function copyPreview(
  draft: DraftByClass,
  fromClassId: string,
  toClassIds: string[],
  available: (classId: string) => Allocation[],
  nameOf: (allocationId: string) => string,
): { classes: number; copied: number; missing: string[] } {
  const source = draft[fromClassId] ?? [];
  const missing = new Set<string>();
  let copied = 0;
  let classes = 0;

  for (const classId of toClassIds) {
    if (classId === fromClassId) continue;
    classes += 1;
    const pool = available(classId);
    for (const subject of source) {
      const wanted = nameOf(subject.allocationId).trim().toLowerCase();
      if (pool.some((allocation) => allocation.name.trim().toLowerCase() === wanted)) copied += 1;
      else missing.add(nameOf(subject.allocationId));
    }
  }

  return { classes, copied, missing: [...missing] };
}

/* -------------------------------------------------------------------------- */
/* Turning the draft into what the action takes                               */
/* -------------------------------------------------------------------------- */

/**
 * The draft, as `examWizardSchema` expects it.
 *
 * Every numeric field crosses as the STRING the box holds, empty for blank.
 * The schema's `optionalNumber` preprocess is built for exactly that and folds
 * `''` to null before coercion ever sees it — sending `Number('')` from here
 * would arrive as a nought, which is a real mark and a very quiet bug.
 */
export function toPayload(draft: DraftByClass, classOrder: string[]) {
  return classOrder
    .filter((classId) => (draft[classId] ?? []).length > 0)
    .map((classId) => ({
      class_id: classId,
      subjects: (draft[classId] ?? []).map((subject) => ({
        class_subject_id: subject.allocationId,
        counts_to_total: subject.countsToTotal,
        entry_mode: subject.entryMode,
        grade_scale_id: subject.gradeScaleId,
        pass_marks: subject.passMarks,
        columns: subject.columns.map((column) => ({
          name: column.name.trim(),
          max_marks: column.maxMarks,
          min_pass_marks: column.minPassMarks,
          converts_to: column.convertsTo,
          entry_mode: column.entryMode,
          grade_scale_id: column.gradeScaleId,
          calc_included: column.calcIncluded,
        })),
      })),
    }));
}
