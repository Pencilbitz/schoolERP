'use server';

import { revalidatePath } from 'next/cache';

import {
  describeError,
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  refusal,
  type ActionResult,
} from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { termSchema, type TermValues } from '@/features/academic-setup/term-schema';
import { formatDate } from '@/lib/format';

const TERM_PATHS = ['/settings/terms', '/examinations'];

/**
 * Terms are written by hand rather than through `createCrudActions` because
 * two of the three things a term write has to do are not a row insert: the
 * class list lands in a second table, and the rules worth enforcing are the
 * ones the database cannot state.
 */

/* -------------------------------------------------------------------------- */
/* Validation                                                                  */
/* -------------------------------------------------------------------------- */

interface SiblingTerm {
  id: string;
  name: string;
  code: string | null;
  start_date: string | null;
  end_date: string | null;
  classes: string[];
}

/**
 * The rules a term has to satisfy against everything already in its session.
 *
 * Three of them, and the third is the reason this is not a unique index:
 *
 *   1. The name is taken. The database says so too; saying it here names the
 *      term that holds it.
 *   2. The code is taken, same story.
 *   3. Two terms overlap in time AND share a class. Overlap alone is NOT an
 *      error — a school running three primary terms and two senior semesters
 *      has them overlapping by design, and that is exactly what the class list
 *      exists to express. It is only a mistake when the same child would be in
 *      two reporting periods at once, which is what "share a class" means.
 *
 * Returns the failure to hand back, or null when the term is fine.
 */
function findTermClash(
  values: TermValues,
  siblings: SiblingTerm[],
  classNames: Map<string, string>,
): ActionResult<never> | null {
  const named = values.name.trim().toLowerCase();
  const duplicate = siblings.find((row) => row.name.trim().toLowerCase() === named);
  if (duplicate) {
    return fail('Please correct the highlighted fields.', {
      name: [`${duplicate.name} already uses this name in this session.`],
    });
  }

  if (values.code) {
    const sameCode = siblings.find((row) => row.code?.toUpperCase() === values.code);
    if (sameCode) {
      return fail('Please correct the highlighted fields.', {
        code: [`${sameCode.name} already uses the code ${values.code}.`],
      });
    }
  }

  const { start_date: start, end_date: end } = values;
  if (!start || !end) return null;

  for (const other of siblings) {
    if (!other.start_date || !other.end_date) continue;
    if (other.start_date > end || start > other.end_date) continue;

    // An empty list is every class, so it collides with everything.
    const shared =
      values.class_ids.length === 0 || other.classes.length === 0
        ? null
        : values.class_ids.find((id) => other.classes.includes(id));

    if (shared === undefined) continue;

    const where = shared ? ` Both cover ${classNames.get(shared) ?? 'the same class'}.` : '';
    const clash = [
      `Overlaps ${other.name} (${formatDate(other.start_date)} – ${formatDate(other.end_date)}).${where}`,
    ];
    return fail('Please correct the highlighted fields.', { start_date: clash, end_date: clash });
  }

  return null;
}

/** Terms live inside their session, and a date outside it belongs to no term. */
function outsideSession(
  values: TermValues,
  session: { name: string; start_date: string | null; end_date: string | null },
): ActionResult<never> | null {
  const bounds = (
    [
      ['start_date', values.start_date],
      ['end_date', values.end_date],
    ] as const
  ).filter(([, value]) => value !== null);

  for (const [field, value] of bounds) {
    if (session.start_date && value! < session.start_date) {
      return fail('Please correct the highlighted fields.', {
        [field]: [`${session.name} begins on ${formatDate(session.start_date)}.`],
      });
    }
    if (session.end_date && value! > session.end_date) {
      return fail('Please correct the highlighted fields.', {
        [field]: [`${session.name} ends on ${formatDate(session.end_date)}.`],
      });
    }
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                      */
/* -------------------------------------------------------------------------- */

async function check(values: TermValues, excludeId?: string) {
  const supabase = await createClient();

  const [{ data: session }, { data: terms }, { data: classes }] = await Promise.all([
    supabase
      .from('academic_sessions')
      .select('name, start_date, end_date, is_active')
      .eq('id', values.academic_session_id)
      .maybeSingle(),
    supabase
      .from('terms')
      .select('id, name, code, start_date, end_date')
      .eq('academic_session_id', values.academic_session_id),
    supabase.from('classes').select('id, name').eq('academic_session_id', values.academic_session_id),
  ]);

  if (!session) return fail('That academic session could not be found.');

  /**
   * Terms belong to the year the school is in.
   *
   * The screen offers no other year to pick, but a server action is a public
   * endpoint and `academic_session_id` arrives in the form body — so the rule
   * is stated where it can actually be enforced rather than only where it is
   * displayed. It covers edits as well as creations: a term of a closed year is
   * history, and history that can still be rewritten is not history.
   */
  if (!session.is_active) {
    return fail('Please correct the highlighted fields.', {
      academic_session_id: [`${session.name} is not the active academic session.`],
    });
  }

  const others = (terms ?? []).filter((row) => row.id !== excludeId);
  const { data: mappings } = others.length
    ? await supabase
        .from('term_classes')
        .select('term_id, class_id')
        .in('term_id', others.map((row) => row.id))
    : { data: [] };

  const byTerm = new Map<string, string[]>();
  for (const row of mappings ?? []) {
    byTerm.set(row.term_id, [...(byTerm.get(row.term_id) ?? []), row.class_id]);
  }

  const classNames = new Map((classes ?? []).map((row) => [row.id, row.name]));

  // A class from another session cannot be mapped — the database refuses it,
  // and refusing it here says which one rather than quoting a constraint.
  const stray = values.class_ids.find((id) => !classNames.has(id));
  if (stray) {
    return fail('Please correct the highlighted fields.', {
      class_ids: ['One of the classes does not belong to this session.'],
    });
  }

  return (
    outsideSession(values, session) ??
    findTermClash(
      values,
      others.map((row) => ({ ...row, classes: byTerm.get(row.id) ?? [] })),
      classNames,
    )
  );
}

/** Replace a term's class list with exactly `classIds`. */
async function syncClasses(
  termId: string,
  schoolId: string,
  sessionId: string,
  classIds: string[],
): Promise<string | null> {
  const supabase = await createClient();

  const { data: current, error } = await supabase
    .from('term_classes')
    .select('id, class_id')
    .eq('term_id', termId);
  if (error) return describeError(error);

  const held = new Set((current ?? []).map((row) => row.class_id));
  const wanted = new Set(classIds);

  const gone = (current ?? []).filter((row) => !wanted.has(row.class_id)).map((row) => row.id);
  if (gone.length > 0) {
    const { error: removeError } = await supabase.from('term_classes').delete().in('id', gone);
    if (removeError) return describeError(removeError);
  }

  const added = classIds.filter((id) => !held.has(id));
  if (added.length > 0) {
    const { error: addError } = await supabase.from('term_classes').insert(
      added.map((classId) => ({
        school_id: schoolId,
        term_id: termId,
        class_id: classId,
        academic_session_id: sessionId,
      })),
    );
    if (addError) return describeError(addError);
  }

  return null;
}

function refresh() {
  for (const path of TERM_PATHS) revalidatePath(path);
}

export async function createTerm(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = termSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('academics', 'edit');
    const clash = await check(parsed.data);
    if (clash) return clash;

    const supabase = await createClient();
    const { class_ids: classIds, ...row } = parsed.data;

    const { data, error } = await supabase
      .from('terms')
      .insert({ ...row, school_id: session.schoolId })
      .select('id')
      .single();
    if (error) return failed(error, { action: 'createTerm' });
    if (!data) return fail('The term could not be created.');

    const mapped = await syncClasses(
      data.id,
      session.schoolId,
      parsed.data.academic_session_id,
      classIds,
    );
    if (mapped) return fail(mapped);

    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createTerm' });
  } finally {
    refresh();
  }
}

export async function updateTerm(id: string, input: unknown): Promise<ActionResult<null>> {
  const parsed = termSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('academics', 'edit');
    const clash = await check(parsed.data, id);
    if (clash) return clash;

    const supabase = await createClient();
    const { class_ids: classIds, ...row } = parsed.data;

    const { error } = await supabase.from('terms').update(row).eq('id', id);
    if (error) return failed(error, { action: 'updateTerm' });

    const mapped = await syncClasses(id, session.schoolId, parsed.data.academic_session_id, classIds);
    if (mapped) return fail(mapped);

    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateTerm' });
  } finally {
    refresh();
  }
}

export async function deleteTerm(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('academics', 'edit');
    const supabase = await createClient();

    // `term_classes` cascades; anything else pointing at a term (exams, results)
    // is refused by its own foreign key, which is the message worth showing.
    const { error } = await supabase.from('terms').delete().eq('id', id);
    if (error) {
      return refusal(error,
        error.code === '23503'
          ? 'This term is used by exams or results and cannot be deleted.'
          : describeError(error),
        { action: 'deleteTerm' },
      );
    }

    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'deleteTerm' });
  } finally {
    refresh();
  }
}

/** Take a term out of this year's result without losing its history. */
export async function setTermActive(id: string, active: boolean): Promise<ActionResult<null>> {
  try {
    await requirePage('academics', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('terms').update({ is_active: active }).eq('id', id);
    if (error) return failed(error, { action: 'setTermActive' });

    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'setTermActive' });
  } finally {
    refresh();
  }
}
