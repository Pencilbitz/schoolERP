'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { applyScope, countInScope, type StudentScope } from '@/features/academic-setup/house-queries';

/**
 * Putting students into a house.
 *
 * ── Why these ask for the STUDENTS page, not academics ─────────────────────
 * A house is `academics` master data, and the screen these are called from is
 * reached with `academics`. But assigning nobody edits a house: it writes
 * `students.house_id`, and `students` has been under the `students` page key
 * since 0004. So `academics` alone would pass the check here and then be
 * refused by RLS — a silent no-op reported as success, because a PostgREST
 * update that matches no rows is not an error.
 *
 * Asking for `students` edit up front means the refusal arrives as a sentence
 * from the place that can explain it, and the button is hidden from anyone who
 * would only have hit the wall.
 */

const HOUSE_PATHS = ['/settings/houses', '/students'];

function refresh(houseId?: string) {
  for (const path of HOUSE_PATHS) revalidatePath(path);
  if (houseId) revalidatePath(`/settings/houses/${houseId}`);
}

/** The house a write is aimed at, confirmed to exist before anything moves. */
async function houseOrFail(houseId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from('houses').select('id, name').eq('id', houseId).maybeSingle();
  return data;
}

/**
 * Assign the students whose ids are given.
 *
 * The tick-and-assign path. Ids come from the browser, so nothing is trusted:
 * RLS confines the update to this school, and the `in` list is what the caller
 * ticked — a student id from another tenant simply matches no row.
 */
export async function assignStudentsToHouse(
  houseId: string,
  studentIds: string[],
): Promise<ActionResult<{ moved: number }>> {
  try {
    await requirePage('students', 'edit');

    if (studentIds.length === 0) return fail('Pick at least one student.');

    const house = await houseOrFail(houseId);
    if (!house) return fail('That house could not be found.');

    const supabase = await createClient();
    /*
     * `data.length` is honest HERE, and only here.
     *
     * PostgREST caps a returned representation at 1,000 rows silently, which is
     * why `assignScopeToHouse` below reports a counted number instead. This path
     * cannot reach that cap: `studentIds` is a hand-picked list sent in the
     * request, and a thousand UUIDs is a 37KB query string that the URL would
     * refuse long before the row limit came into it. The bulk path is the one
     * that moves a whole class, and it is the one that counts.
     */
    const { data, error } = await supabase
      .from('students')
      .update({ house_id: houseId })
      .in('id', studentIds)
      .select('id');

    if (error) return failed(error, { action: 'assignStudentsToHouse' });

    const moved = data?.length ?? 0;
    await recordAudit({
      action: 'update',
      entityType: 'students',
      entityId: houseId,
      entityLabel: house.name,
      summary: `Assigned ${moved} student(s) to ${house.name}`,
    });

    return ok({ moved });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'assignStudentsToHouse' });
  } finally {
    refresh(houseId);
  }
}

/**
 * Assign EVERY student matching the filter currently on screen.
 *
 * The "all of Grade 6" and "everyone not in a house yet" button. The browser
 * sends the filter rather than the ids, so the write covers rows the user never
 * paged to — which is the entire point, and also the reason the caller confirms
 * against a count first.
 *
 * The count is taken again HERE rather than trusted from the form. The number
 * the user agreed to came from a render that may be minutes old, and a student
 * admitted in between would otherwise be swept into a house by a dialog that
 * never mentioned them. If the two disagree the write is refused and the screen
 * is asked to look again.
 */
export async function assignScopeToHouse(
  houseId: string,
  scope: StudentScope,
  expected: number,
): Promise<ActionResult<{ moved: number }>> {
  try {
    await requirePage('students', 'edit');

    const house = await houseOrFail(houseId);
    if (!house) return fail('That house could not be found.');

    // Never let this stand in for "everything": an empty scope with `all`
    // membership is the whole school, and that is not a button anybody pressed
    // on purpose from a house page.
    const actual = await countInScope(scope);
    if (actual === 0) return fail('No students match that filter any more.');
    if (actual !== expected) {
      return fail(
        `The list changed — ${actual} students match now, not ${expected}. Refresh and try again.`,
      );
    }

    const supabase = await createClient();
    /*
     * `returning=minimal`, and the count comes from `countInScope` above.
     *
     * This used to report `data.length` from a `.select('id')` on the update.
     * The update lands in full either way, but PostgREST caps the rows it hands
     * back at 1,000 — so moving a school of three thousand into a house said
     * "1,000 student(s)" in the toast AND in the audit trail, which is the
     * record somebody would later rely on. `actual` is an exact count, and it
     * was verified equal to `expected` four lines ago, so it is the true number
     * of rows this statement touches.
     */
    const { error } = await applyScope(
      supabase.from('students').update({ house_id: houseId }),
      scope,
    );

    if (error) return failed(error, { action: 'assignScopeToHouse' });

    const moved = actual;
    await recordAudit({
      action: 'update',
      entityType: 'students',
      entityId: houseId,
      entityLabel: house.name,
      summary: `Assigned ${moved} student(s) to ${house.name} in bulk`,
    });

    return ok({ moved });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'assignScopeToHouse' });
  } finally {
    refresh(houseId);
  }
}

/** Take students out of whatever house they are in. */
export async function clearStudentsHouse(
  studentIds: string[],
  houseId?: string,
): Promise<ActionResult<{ moved: number }>> {
  try {
    await requirePage('students', 'edit');

    if (studentIds.length === 0) return fail('Pick at least one student.');

    const supabase = await createClient();
    // Bounded by the request's own id list — see `assignStudentsToHouse`.
    const { data, error } = await supabase
      .from('students')
      .update({ house_id: null })
      .in('id', studentIds)
      .select('id');

    if (error) return failed(error, { action: 'clearStudentsHouse' });

    const moved = data?.length ?? 0;
    await recordAudit({
      action: 'update',
      entityType: 'students',
      entityId: houseId ?? null,
      summary: `Removed ${moved} student(s) from their house`,
    });

    return ok({ moved });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'clearStudentsHouse' });
  } finally {
    refresh(houseId);
  }
}
