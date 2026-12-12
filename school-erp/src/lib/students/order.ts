import { matchClassLevel, CLASS_LEVELS } from '@/features/academics/class-levels';

/**
 * One order for students, everywhere they are listed.
 *
 * ── Why this is a module and not five `.order('first_name')` calls ──────────
 * Every screen that showed a list of students picked its own order. Most sorted
 * by first name alone, a few by `class_name` then first name, one by admission
 * number. So the same child sat in a different row on the fee counter than on
 * the attendance register, and a clerk cross-checking two screens had to find
 * them twice. A roll has one order; this file is it.
 *
 * ── The order ───────────────────────────────────────────────────────────────
 *   1. Class, as the school climbs it — not alphabetically.
 *   2. Section, naturally ("B" before "C", "Section 2" before "Section 10").
 *   3. Roll number, when the class has been given one; blanks sort last.
 *   4. First name, then last name.
 *
 * ── Why class rank lives in TypeScript ──────────────────────────────────────
 * `students.class_name` is free text, so the database can only sort it as a
 * string — which puts Class 10 between Class 1 and Class 2, and "Nursery" after
 * "Class 12". The rung a name belongs to is already known: `class-levels.ts`
 * matches "Grade 4", "Std 4", "IV" and "4" to the same rung, and that catalogue
 * is what ranks a class here. A school that has numbered its own classes
 * overrides it — see {@link buildClassRanks}.
 *
 * ── The one thing this cannot do ────────────────────────────────────────────
 * A server-paginated list still asks PostgREST for a page, and PostgREST sorts
 * by `class_name` as text. So {@link applyStudentOrder} gets the page *stable
 * and close*, and {@link sortStudents} puts the rows that came back into true
 * order. Within one class — which is how these lists are actually filtered —
 * the two agree exactly. Across every class at once, page boundaries follow the
 * database's alphabetical class order. Fixing that properly needs a ranked
 * column in the table.
 *
 * Client-safe: no `server-only`, no Supabase import. The comparator is used by
 * client tables too.
 */

/** The columns the order reads. Every field optional: callers select subsets. */
export interface StudentOrderFields {
  class_name?: string | null;
  section?: string | null;
  roll_no?: number | null;
  first_name?: string | null;
  last_name?: string | null;
}

/** Where a class the catalogue does not recognise sorts: after every one it does. */
const UNRANKED = 10_000;

/** Natural, case-blind, accent-aware: "b" < "C", and "2" < "10". */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * The rung a class name sits on, 1-based, or {@link UNRANKED}.
 *
 * 1-based rather than 0-based so it is directly comparable with the numbers
 * `classLevelSortOrder()` writes into `classes.sort_order`, which is what lets
 * a school's own numbering and this catalogue share one scale.
 */
export function catalogueClassRank(name: string | null | undefined): number {
  if (!name) return UNRANKED;
  const level = matchClassLevel(name);
  if (!level) return UNRANKED;
  return CLASS_LEVELS.indexOf(level) + 1;
}

/**
 * Rank every class the school actually has.
 *
 * A school that has numbered its classes means it: `sort_order` is editable on
 * the class form precisely so a school running its own sequence can say so, and
 * that answer beats the catalogue's guess. A school that never touched it
 * leaves every row at the default 0, where the catalogue is the only signal
 * there is — so a table of all-zeroes is read as "unset" rather than "all equal".
 *
 * Mixed tables happen (one class added by hand after the picker existed). Such
 * a row falls back to its catalogue rank, which is on the same 1-based scale and
 * therefore lands it beside its neighbours rather than at the top.
 */
export function buildClassRanks(
  rows: readonly { name: string; sort_order?: number | null }[] | null | undefined,
): Map<string, number> {
  const ranks = new Map<string, number>();
  if (!rows?.length) return ranks;

  const schoolHasNumbered = rows.some((row) => (row.sort_order ?? 0) > 0);

  for (const row of rows) {
    if (!row.name) continue;
    const own = schoolHasNumbered ? (row.sort_order ?? 0) : 0;
    ranks.set(row.name, own > 0 ? own : catalogueClassRank(row.name));
  }
  return ranks;
}

function rankOf(name: string | null | undefined, ranks?: Map<string, number>): number {
  if (!name) return UNRANKED;
  return ranks?.get(name) ?? catalogueClassRank(name);
}

/**
 * The comparator. Pass the map from {@link buildClassRanks} when the caller has
 * already fetched `classes`; without it the catalogue alone ranks the class,
 * which is right for every school that has not renumbered.
 */
export function compareStudents(
  a: StudentOrderFields,
  b: StudentOrderFields,
  ranks?: Map<string, number>,
): number {
  const classRank = rankOf(a.class_name, ranks) - rankOf(b.class_name, ranks);
  if (classRank !== 0) return classRank;

  // Two classes the catalogue does not know — or two spellings of one rung —
  // still need a stable order between them.
  const className = collator.compare(a.class_name ?? '', b.class_name ?? '');
  if (className !== 0) return className;

  const section = collator.compare(a.section ?? '', b.section ?? '');
  if (section !== 0) return section;

  // A class that has had roll numbers generated orders by them; one that has
  // not leaves them all null and falls straight through to the name. A class
  // half-way through the process puts the numbered children first, which is the
  // order the register is in.
  const aRoll = a.roll_no ?? null;
  const bRoll = b.roll_no ?? null;
  if (aRoll !== bRoll) {
    if (aRoll === null) return 1;
    if (bRoll === null) return -1;
    return aRoll - bRoll;
  }

  const first = collator.compare(a.first_name ?? '', b.first_name ?? '');
  if (first !== 0) return first;
  return collator.compare(a.last_name ?? '', b.last_name ?? '');
}

/** {@link compareStudents} over a list. Returns a new array; the input is untouched. */
export function sortStudents<T extends StudentOrderFields>(
  rows: readonly T[],
  ranks?: Map<string, number>,
): T[] {
  return [...rows].sort((a, b) => compareStudents(a, b, ranks));
}

/**
 * The columns to `select()` for the order to work. Spread into a select list so
 * a caller cannot order by a field it forgot to fetch.
 */
export const STUDENT_ORDER_COLUMNS = 'class_name, section, roll_no, first_name, last_name';

/**
 * The shape of a PostgREST builder, narrowed to the one method used.
 *
 * Self-referential — `.order()` on a Supabase builder returns `this`, and
 * saying so is what lets the calls below chain and the caller keep its own
 * fully-typed query back rather than a widened one.
 */
interface Orderable<Self> {
  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): Self;
}

/**
 * The database's best approximation of {@link compareStudents}.
 *
 * Apply it to any students query — it makes an unpaginated list correct outright
 * (bar the alphabetical class caveat above) and a paginated one stable, which is
 * the part that matters: without a total order, two requests for "page 2" can
 * return different rows.
 */
export function applyStudentOrder<Q extends Orderable<Q>>(query: Q): Q {
  return query
    .order('class_name', { nullsFirst: false })
    .order('section', { nullsFirst: false })
    .order('roll_no', { nullsFirst: false })
    .order('first_name', { nullsFirst: false })
    .order('last_name', { nullsFirst: false });
}
