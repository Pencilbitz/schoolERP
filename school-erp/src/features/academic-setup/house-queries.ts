import 'server-only';

import { likeOperand } from '@/lib/db/filter-text';
import { selectAllBuilt } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import type { HouseRow } from '@/types/database';

import { applyStudentOrder } from '@/lib/students/order';
/**
 * Reading the students a house can be filled from.
 *
 * Kept out of both the page and the actions file because BOTH need the same
 * query and they must not drift: the screen shows "412 students match", and the
 * bulk button then says "assign all 412". If those two built their filter
 * separately, the number on the button would eventually stop describing the
 * rows the button actually writes to — and nobody would find out until a house
 * had students in it that were never on screen.
 */

/** Which students a house screen is currently looking at. */
export interface StudentScope {
  /** The year from the sidebar. Null means every year, which is not offered. */
  sessionId: string | null;
  /** A class NAME, matching `students.class_name`. Empty means every class. */
  className: string;
  /** Free text over name, admission number and guardian. */
  search: string;
  /**
   * `all` — everyone in scope, whatever house they are in.
   * `unassigned` — nobody's house yet. The useful set when filling a new house.
   * `member` — already in THIS house. The set you remove from.
   */
  membership: 'all' | 'unassigned' | 'member';
  /** The house the screen belongs to; only read when `membership` is `member`. */
  houseId: string;
}

/** The columns a row in the assignment list needs, and no more. */
export const STUDENT_COLUMNS =
  'id, first_name, last_name, admission_no, class_name, section, roll_no, house_id';

export interface AssignableStudent {
  id: string;
  first_name: string;
  last_name: string | null;
  admission_no: string | null;
  class_name: string | null;
  section: string | null;
  roll_no: number | null;
  house_id: string | null;
}

/**
 * The one place the scope becomes a query.
 *
 * Typed loosely on purpose: PostgREST's builder changes type with every
 * `.eq()`, and threading that through a helper buys nothing a caller can use.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function applyScope<T extends { eq: any; or: any; is: any }>(query: T, scope: StudentScope): T {
  let next = query.eq('status', 'active');

  if (scope.sessionId) next = next.eq('academic_session_id', scope.sessionId);
  if (scope.className) next = next.eq('class_name', scope.className);

  if (scope.membership === 'unassigned') next = next.is('house_id', null);
  if (scope.membership === 'member') next = next.eq('house_id', scope.houseId);

  // Two characters is the floor the student list uses; a one-letter `ilike`
  // matches most of the school and costs a sequential scan to say so.
  const term = scope.search.trim();
  const like = likeOperand(term);
  if (term.length >= 2) {
    next = next.or(
      [
        `first_name.ilike.${like}`,
        `last_name.ilike.${like}`,
        `admission_no.ilike.${like}`,
        `guardian_name.ilike.${like}`,
      ].join(','),
    );
  }

  return next as T;
}

/** One page of students matching the scope, with the total the pager needs. */
export async function listAssignableStudents(
  scope: StudentScope,
  page: number,
  size: number,
): Promise<{ students: AssignableStudent[]; total: number }> {
  const supabase = await createClient();

  const from = (page - 1) * size;
  const { data, count } = await applyStudentOrder(
    applyScope(supabase.from('students').select(STUDENT_COLUMNS, { count: 'exact' }), scope),
  ).range(from, from + size - 1);

  return { students: (data ?? []) as AssignableStudent[], total: count ?? 0 };
}

/** How many students match a scope, without fetching any of them. */
export async function countInScope(scope: StudentScope): Promise<number> {
  const supabase = await createClient();
  const { count } = await applyScope(
    supabase.from('students').select('id', { count: 'exact', head: true }),
    scope,
  );
  return count ?? 0;
}

/**
 * How many students each house holds in the given year.
 *
 * One query for every house rather than one per house: the list screen draws a
 * count on every card, and a school with eight houses would otherwise open the
 * page with eight round trips to say eight numbers.
 */
export async function countByHouse(sessionId: string | null): Promise<Map<string, number>> {
  const supabase = await createClient();

  let query = supabase.from('students').select('house_id').eq('status', 'active').not('house_id', 'is', null);
  if (sessionId) query = query.eq('academic_session_id', sessionId);

  /*
   * Paged, because this is a tally and a tally cannot be allowed to arrive
   * short. PostgREST stops at 1,000 rows without saying so, so a school of
   * three thousand had eight house cards summing to a thousand — eight numbers
   * that were each plausible and all wrong, on a screen whose entire job is to
   * report them.
   *
   * Still one read, not one per house, which is what the note above is about.
   * If the row count ever makes the round trips show up in a profile, the fix
   * is a `group by` in the database, not a count per card.
   */
  const rows = await selectAllBuilt<{ house_id: string | null }>(query, {
    label: 'countByHouse',
  });

  const tally = new Map<string, number>();
  for (const row of rows) {
    if (!row.house_id) continue;
    tally.set(row.house_id, (tally.get(row.house_id) ?? 0) + 1);
  }
  return tally;
}

/** A house's members grouped by class — the "who is actually in here" answer. */
export async function membersByClass(
  houseId: string,
  sessionId: string | null,
): Promise<{ className: string; count: number }[]> {
  const supabase = await createClient();

  let query = supabase
    .from('students')
    .select('class_name')
    .eq('status', 'active')
    .eq('house_id', houseId);
  if (sessionId) query = query.eq('academic_session_id', sessionId);

  // A tally again — see `countByHouse`. A school with two houses puts half its
  // roster behind this one read.
  const rows = await selectAllBuilt<{ class_name: string | null }>(query, {
    label: 'membersByClass',
  });

  const tally = new Map<string, number>();
  for (const row of rows) {
    const name = row.class_name ?? 'No class';
    tally.set(name, (tally.get(name) ?? 0) + 1);
  }
  return [...tally.entries()]
    .map(([className, count]) => ({ className, count }))
    .sort((a, b) => a.className.localeCompare(b.className, undefined, { numeric: true }));
}

/** Every house, with the member count for the year the sidebar is showing. */
export async function listHousesWithCounts(
  sessionId: string | null,
): Promise<{ houses: HouseRow[]; counts: Map<string, number> }> {
  const supabase = await createClient();
  const [{ data }, counts] = await Promise.all([
    supabase.from('houses').select('*').order('sort_order').order('name'),
    countByHouse(sessionId),
  ]);
  return { houses: (data ?? []) as HouseRow[], counts };
}
