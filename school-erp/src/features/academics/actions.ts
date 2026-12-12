'use server';

import { revalidatePath } from 'next/cache';

import { createCrudActions } from '@/lib/actions/crud';
import {
  describeError,
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import {
  addDays,
  addYears,
  differenceInCalendarDays,
  differenceInCalendarYears,
  format,
  isSameDay,
  isValid,
  parseISO,
} from 'date-fns';

import { createClient } from '@/lib/supabase/server';
import {
  academicSessionSchema,
  classSchema,
  classWithSectionsSchema,
  copySessionStructureSchema,
  sectionSchema,
  type AcademicSessionValues,
} from '@/features/academics/schema';
import {
  placeSession,
  type CarriedEdge,
  type SessionDates,
  type SessionSpan,
} from '@/features/academics/session-continuity';

const SESSION_PATHS = ['/settings/academic-sessions', '/settings/classes', '/dashboard'];
const STRUCTURE_PATHS = [...SESSION_PATHS, '/settings/classes', '/settings/houses'];
const CLASS_PATHS = ['/settings/classes', '/settings/admission-setup', '/dashboard'];

const sessionCrud = createCrudActions({
  table: 'academic_sessions',
  page: 'academics',
  schema: academicSessionSchema,
  revalidate: SESSION_PATHS,
  label: 'session',
});

const classCrud = createCrudActions({
  table: 'classes',
  page: 'academics',
  schema: classSchema,
  revalidate: CLASS_PATHS,
  label: 'class',
});

const sectionCrud = createCrudActions({
  table: 'sections',
  page: 'academics',
  schema: sectionSchema,
  revalidate: CLASS_PATHS,
  label: 'section',
});

type SessionPlan =
  | { refusal: ActionResult<never> }
  | { current: SessionSpan | null; carried: CarriedEdge[] };

/**
 * Check a session write against its siblings before it is made.
 *
 * The database refuses a duplicate name (`unique (school_id, name)`) and an
 * overlap (the gist exclusion from 0002), but a constraint violation arrives
 * as one sentence with no field attached, so the administrator is told "that
 * value already exists" without being told which session holds it. Looking
 * first buys the clashing session's name and a field to hang the message on;
 * the constraints stay as the backstop for the race between this read and the
 * write.
 *
 * A gap between years has no constraint behind it at all, so this read is the
 * only thing that keeps them joined: see `placeSession`. That is why a failed
 * lookup refuses the write here instead of letting it through unchecked.
 */
async function planSessionWrite(values: AcademicSessionValues, id?: string): Promise<SessionPlan> {
  const supabase = await createClient();
  // RLS scopes this to the caller's school, so no school filter is needed.
  const { data, error } = await supabase
    .from('academic_sessions')
    .select('id, name, start_date, end_date');

  if (error || !data) {
    return { refusal: await failed(error ?? 'No sessions returned', { action: 'planSessionWrite' }) };
  }

  const current = id ? (data.find((row) => row.id === id) ?? null) : null;

  const duplicate = data.find(
    (row) => row.id !== id && row.name.trim().toLowerCase() === values.name.toLowerCase(),
  );
  if (duplicate) {
    return {
      refusal: fail('Please correct the highlighted fields.', {
        name: [`${duplicate.name} already uses this name.`],
      }),
    };
  }

  const placement = placeSession(values, data, current);
  const fieldErrors = Object.fromEntries(
    Object.entries(placement.errors).map(([field, message]) => [field, [message]]),
  );
  if (Object.keys(fieldErrors).length > 0) {
    return { refusal: fail('Please correct the highlighted fields.', fieldErrors) };
  }

  return { current, carried: placement.carried };
}

export async function createAcademicSession(input: unknown) {
  const parsed = academicSessionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  await requirePage('academics', 'edit');
  const plan = await planSessionWrite(parsed.data);
  return 'refusal' in plan ? plan.refusal : sessionCrud.create(parsed.data);
}

export async function updateAcademicSession(id: string, input: unknown) {
  const parsed = academicSessionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  await requirePage('academics', 'edit');
  const plan = await planSessionWrite(parsed.data, id);
  if ('refusal' in plan) return plan.refusal;
  if (plan.carried.length === 0 || !plan.current) return sessionCrud.update(id, parsed.data);

  return moveSharedBoundary(id, parsed.data, plan.current, plan.carried);
}

/**
 * Save a session together with the neighbour edges its new dates carry.
 *
 * The overlap constraint is checked on every statement, so the order matters:
 * a neighbour that gives up days goes first, this session goes next, and a
 * neighbour that takes days goes last. No step overlaps anything; between steps
 * the worst state is a short gap. If a step fails, the steps before it are
 * undone in reverse so the years are left joined as they were.
 */
async function moveSharedBoundary(
  id: string,
  values: AcademicSessionValues,
  current: SessionSpan,
  carried: CarriedEdge[],
): Promise<ActionResult<null>> {
  const supabase = await createClient();
  const gives = (edge: CarriedEdge) =>
    edge.field === 'end_date' ? edge.to < edge.from : edge.to > edge.from;

  const write = async (rowId: string, patch: Partial<SessionDates>) => {
    const { error } = await supabase.from('academic_sessions').update(patch).eq('id', rowId);
    return error;
  };

  const undo: Array<() => Promise<unknown>> = [];
  const rollback = async () => {
    for (const step of undo.reverse()) await step();
  };

  for (const edge of carried.filter(gives)) {
    const error = await write(edge.id, { [edge.field]: edge.to });
    if (error) {
      await rollback();
      return failed(error, { action: 'updateAcademicSession' });
    }
    undo.push(() => write(edge.id, { [edge.field]: edge.from }));
  }

  const result = await sessionCrud.update(id, values);
  if (!result.ok) {
    await rollback();
    return result;
  }
  undo.push(() => write(id, { start_date: current.start_date, end_date: current.end_date }));

  for (const edge of carried.filter((edge) => !gives(edge))) {
    const error = await write(edge.id, { [edge.field]: edge.to });
    if (error) {
      await rollback();
      return failed(error, { action: 'updateAcademicSession' });
    }
    undo.push(() => write(edge.id, { [edge.field]: edge.from }));
  }

  return result;
}

/**
 * Make one session the active one. The database trigger deactivates the rest,
 * so this is a single write rather than a read-modify-write over every row.
 */
export async function activateSession(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('academics', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('academic_sessions')
      .update({ is_active: true })
      .eq('id', id);

    if (error) return failed(error, { action: 'activateSession' });

    for (const path of SESSION_PATHS) revalidatePath(path);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'activateSession' });
  }
}

export interface CopyStructureSummary {
  classes: number;
  sections: number;
  terms: number;
}

/**
 * Build the function that moves a term's dates into the new year.
 *
 * Copied verbatim, "Term 1 (Apr–Sep 2025)" would land inside the 2026-2027
 * session still carrying 2025 dates — a term outside its own session, which
 * every report that filters by date would then quietly miss.
 *
 * Two sessions that begin on the same day of the same month, which is nearly
 * all of them, are shifted by whole years: a term that ran 1 Apr – 30 Sep runs
 * 1 Apr – 30 Sep again. Shifting by elapsed days instead would have been a day
 * out either side of a leap year — 31 Mar becoming 1 Apr — and a term ending
 * one day into the next session is the kind of wrong nobody reads twice. Any
 * other pair falls back to the day count, which is the best available answer
 * when the two years do not line up.
 *
 * Null when either session is undated: there is nothing to shift by, and a
 * guessed date is worse than an empty one the school will fill in.
 */
function sessionShift(from: string | null, to: string | null): ((value: string) => string) | null {
  if (!from || !to) return null;

  const start = parseISO(from);
  const target = parseISO(to);
  if (!isValid(start) || !isValid(target)) return null;

  const years = differenceInCalendarYears(target, start);
  if (isSameDay(addYears(start, years), target)) {
    return (value) => format(addYears(parseISO(value), years), 'yyyy-MM-dd');
  }

  const days = differenceInCalendarDays(target, start);
  return (value) => format(addDays(parseISO(value), days), 'yyyy-MM-dd');
}

/**
 * Copy one session's structure into another.
 *
 * Once per session, and only while it is still empty. A session that already
 * has classes has been worked on — sections renamed, capacities set, students
 * admitted against them — and a second copy on top of that cannot tell the
 * difference between a class the school deleted on purpose and one it never
 * had, so it would quietly restore the first and duplicate nothing else. The
 * empty check is what makes this operation safe to offer without an undo.
 *
 * Two things deliberately do not travel. `admission_open` starts closed —
 * opening next year's admissions is a decision, not an inheritance — and
 * section class-teacher assignments are dropped, because a teacher's sight of
 * a section is a live permission and last year's staffing should not silently
 * grant it for a year that has not started.
 */
export async function copySessionStructure(
  input: unknown,
): Promise<ActionResult<CopyStructureSummary>> {
  const parsed = copySessionStructureSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const { source_session_id: sourceId, target_session_id: targetId } = parsed.data;

  try {
    const session = await requirePage('academics', 'edit');
    const supabase = await createClient();
    const summary: CopyStructureSummary = { classes: 0, sections: 0, terms: 0 };

    // RLS scopes this: a session id from another school simply does not resolve.
    const { data: bothSessions, error: sessionError } = await supabase
      .from('academic_sessions')
      .select('id, name, start_date')
      .in('id', [sourceId, targetId]);
    if (sessionError) return failed(sessionError, { action: 'copySessionStructure' });

    const source = bothSessions?.find((row) => row.id === sourceId);
    const target = bothSessions?.find((row) => row.id === targetId);
    if (!source || !target) return fail('That session could not be found.');

    const [sourceClasses, targetClasses] = await Promise.all([
      supabase
        .from('classes')
        .select('id, name, class_type, total_capacity, sort_order, stream_id')
        .eq('academic_session_id', sourceId)
        .order('sort_order')
        .order('name'),
      supabase.from('classes').select('id').eq('academic_session_id', targetId),
    ]);
    if (sourceClasses.error) return failed(sourceClasses.error, { action: 'copySessionStructure' });
    if (targetClasses.error) return failed(targetClasses.error, { action: 'copySessionStructure' });

    if ((sourceClasses.data ?? []).length === 0) {
      return fail(`${source.name} has no classes to copy.`);
    }

    const held = (targetClasses.data ?? []).length;
    if (held > 0) {
      return fail(
        `${target.name} already has ${held} ${held === 1 ? 'class' : 'classes'}. ` +
          'A session can only be copied into while it is empty.',
      );
    }

    const classIdByName = new Map<string, string>();

    {
      const { data: inserted, error } = await supabase
        .from('classes')
        .insert(
          (sourceClasses.data ?? []).map((row) => ({
            school_id: session.schoolId,
            academic_session_id: targetId,
            name: row.name,
            class_type: row.class_type,
            total_capacity: row.total_capacity,
            stream_id: row.stream_id,
            sort_order: row.sort_order,
            admission_open: false,
          })),
        )
        .select('id, name');
      if (error) return failed(error, { action: 'held' });

      summary.classes = inserted?.length ?? 0;
      for (const row of inserted ?? []) classIdByName.set(row.name, row.id);
    }

    if (parsed.data.include_sections) {
      const nameBySourceClass = new Map((sourceClasses.data ?? []).map((row) => [row.id, row.name]));

      // The classes were empty a moment ago, so every section read here is new
      // on the other side — the only thing to resolve is which class it lands
      // under, and the name is what carries that across the two sessions.
      const { data: sourceSections, error } = await supabase
        .from('sections')
        .select('class_id, name, capacity, sort_order')
        .in('class_id', [...nameBySourceClass.keys()]);
      if (error) return failed(error, { action: 'held' });

      const rows = (sourceSections ?? []).flatMap((row) => {
        const classId = classIdByName.get(nameBySourceClass.get(row.class_id) ?? '');
        if (!classId) return [];
        return [
          {
            school_id: session.schoolId,
            class_id: classId,
            name: row.name,
            capacity: row.capacity,
            sort_order: row.sort_order,
          },
        ];
      });

      if (rows.length > 0) {
        const { error: insertError } = await supabase.from('sections').insert(rows);
        if (insertError) return failed(insertError, { action: 'rows' });
        summary.sections = rows.length;
      }
    }

    if (parsed.data.include_terms) {
      const [sourceTerms, targetTerms] = await Promise.all([
        supabase
          .from('terms')
          .select('name, start_date, end_date, sort_order, weightage')
          .eq('academic_session_id', sourceId),
        supabase.from('terms').select('name').eq('academic_session_id', targetId),
      ]);
      if (sourceTerms.error) return failed(sourceTerms.error, { action: 'rows' });
      if (targetTerms.error) return failed(targetTerms.error, { action: 'rows' });

      const shift = sessionShift(source.start_date, target.start_date);

      // Terms are checked by name even so: a school can have added them to the
      // new session from Academic Structure without creating a single class.
      const named = new Set((targetTerms.data ?? []).map((row) => row.name));
      const rows = (sourceTerms.data ?? [])
        .filter((row) => !named.has(row.name))
        .map((row) => ({
          school_id: session.schoolId,
          academic_session_id: targetId,
          name: row.name,
          start_date: shift && row.start_date ? shift(row.start_date) : null,
          end_date: shift && row.end_date ? shift(row.end_date) : null,
          sort_order: row.sort_order,
          weightage: row.weightage,
        }));

      if (rows.length > 0) {
        const { error } = await supabase.from('terms').insert(rows);
        if (error) return failed(error, { action: 'rows' });
        summary.terms = rows.length;
      }
    }

    for (const path of STRUCTURE_PATHS) revalidatePath(path);
    return ok(summary);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'rows' });
  }
}

/**
 * Classes are created in the year the school is actually in.
 *
 * The screen keeps a session picker so a past year can be read, and the copy
 * that fills next year is a separate, deliberate operation (`copySessionStructure`)
 * that carries the whole shape across at once. What is left — typing a single
 * new class into a year the school is not in — is a mistake every time: it is
 * invisible on every screen scoped to the active session, and it surfaces
 * later as a class with no students, no timetable and no fee structure.
 *
 * The dialog only ever offers the active session, but a server action is a
 * public endpoint and `academic_session_id` arrives in the form body, so the
 * rule is stated where it can be enforced. Same shape as the guard in
 * `term-actions`, and for the same reason.
 *
 * Edits are not covered: renaming or recapacitating a class of a closed year
 * is repair work, and it never creates a row that should not exist.
 */
async function requireActiveSession(sessionId: unknown): Promise<ActionResult<never> | null> {
  if (typeof sessionId !== 'string' || sessionId === '') return null; // the schema will say so

  const supabase = await createClient();
  const { data: session } = await supabase
    .from('academic_sessions')
    .select('name, is_active')
    .eq('id', sessionId)
    .maybeSingle();

  // Plain messages rather than field errors: `academic_session_id` is not a
  // field on this form — the dialog fills it in — so an error hung on it would
  // be set on a control nobody can see, and the toast would read "correct the
  // highlighted fields" with nothing highlighted.
  if (!session) return fail('That academic session could not be found.');
  if (!session.is_active) {
    return fail(
      `${session.name} is not the active academic session, so a class cannot be added to it.`,
    );
  }
  return null;
}

/** The school's affiliations, in its own spelling — see `resolveClassBoard`. */
async function configuredBoards(schoolId: string): Promise<string[]> {
  const supabase = await createClient();
  const { data: school } = await supabase
    .from('schools')
    .select('boards, board')
    .eq('id', schoolId)
    .maybeSingle();

  // The legacy scalar is folded in for a school whose row predates 0226's
  // backfill: it has exactly one affiliation and it is not in the array yet.
  const all = [...(school?.boards ?? []), ...(school?.board ? [school.board] : [])];
  const seen = new Set<string>();
  return all.filter((name) => {
    const key = name?.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Which board a class is filed under, decided against the school's own set.
 *
 * ── A class needs a board ──────────────────────────────────────────────────
 * Classes are created board by board, so a school with no affiliation recorded
 * has nothing to create them under. Refusing here rather than silently filing
 * them as untagged is the point: an untagged class shows up on the "Not
 * assigned" tab, outside every wing, and gets noticed a year later when a
 * report comes out without it. The fix takes thirty seconds on School profile
 * and this says so by name.
 *
 * ── Why one board is not a question ────────────────────────────────────────
 * A school with a single affiliation is never asked. The form does not show the
 * field and this fills it in, because "which board?" with one possible answer
 * is a press, not a decision — and leaving it null would put every class of a
 * single-board school on the unassigned tab.
 *
 * ── Why the school's spelling wins ─────────────────────────────────────────
 * Matched case-insensitively and returned as the SCHOOL wrote it, so a payload
 * saying "cbse" lands as "CBSE" and joins that tab rather than opening a second
 * one beside it.
 *
 * `creating` is the difference between a rule and a trap: a school that removed
 * its last board must still be able to edit and delete the classes it already
 * has, so the "configure one first" refusal binds only on the way in.
 */
async function resolveClassBoard(
  schoolId: string,
  board: string | null,
  creating: boolean,
): Promise<{ ok: true; board: string | null } | { ok: false; error: string }> {
  const configured = await configuredBoards(schoolId);

  if (configured.length === 0) {
    if (!creating) return { ok: true, board: null };
    return {
      ok: false,
      error:
        'No board is configured for this school yet, and classes are created under a board. ' +
        'Add at least one in Settings → School profile, then come back.',
    };
  }

  if (!board) {
    if (configured.length === 1) return { ok: true, board: configured[0] };
    if (!creating) return { ok: true, board: null };
    return {
      ok: false,
      error: `Pick which board this class runs under — ${configured.join(', ')}.`,
    };
  }

  const match = configured.find((name) => name.toLowerCase() === board.toLowerCase());
  if (!match) {
    return {
      ok: false,
      error: `${board} is not one of your school's boards. Add it in Settings → School profile first.`,
    };
  }
  return { ok: true, board: match };
}

/**
 * The one database error this form can provoke by ordinary use.
 *
 * `unique (academic_session_id, name)` is what stops two classes in a year
 * sharing a name — students, fee structures and the timetable all carry their
 * class as that text, so two "Class 1"s would silently merge. The dialog says
 * so on the field before submitting, but it is reading its own list: a second
 * tab, another member of staff, or a rename racing an insert all arrive here
 * instead, and "duplicate key value violates unique constraint" is not a
 * sentence anybody can act on.
 *
 * Returned as a field error so it lands on the name box, exactly where the
 * client-side check would have put it.
 */
function duplicateClassName(
  error: { code?: string } | null,
  name: string,
): ActionResult<never> | null {
  if (error?.code !== '23505') return null;
  const message = `Another class this year is already called \u201c${name}\u201d. Give this one a name of its own.`;
  return fail(message, { name: [message] });
}

/**
 * A class and its sections, saved from one form.
 *
 * Written by hand rather than through `createCrudActions` because it lands in
 * two tables, and because the interesting failures are the ones a generic CRUD
 * factory has no vocabulary for:
 *
 *   * A create whose sections do not insert leaves a class the screen then
 *     shows as split when it is not. PostgREST has no transaction to wrap the
 *     pair in, so the class is deleted again — the row is seconds old and
 *     nothing can reference it yet, which is the only case where undoing an
 *     insert by deleting it is honest.
 *   * An edit that drops a row from the list is a section being removed, and a
 *     section with children in it may not be removed by a form that never said
 *     it was deleting anything. That one is refused by name.
 *
 * Rows are matched by id, so renaming A to Alpha stays a rename.
 */
export async function saveClassWithSections(
  id: string | null,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = classWithSectionsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const { sections, ...values } = parsed.data;

  /*
    A class with no capacity of its own takes the one its sections add up to.

    Every section now carries its seats, so the total is not a guess — and the
    alternative is a class seating 100 that reads "no capacity" on the strength
    tiles, the admission demand report and the class list, all of which ask
    `classes.total_capacity` and draw nothing when it is null. A capacity the
    school DID type is left exactly as typed; the schema has already refused it
    if the sections disagree with it.
  */
  if (values.total_capacity == null && sections.length > 0) {
    values.total_capacity = sections.reduce((sum, section) => sum + section.capacity, 0);
  }

  try {
    const session = await requirePage('academics', 'edit');
    const supabase = await createClient();

    const board = await resolveClassBoard(session.schoolId, values.board, id === null);
    if (!board.ok) return fail(board.error);
    values.board = board.board;

    if (id === null) {
      const denial = await requireActiveSession(values.academic_session_id);
      if (denial) return denial;

      const { data: created, error } = await supabase
        .from('classes')
        .insert({ ...values, school_id: session.schoolId })
        .select('id')
        .single();

      if (error) {
        return (
          duplicateClassName(error, values.name) ??
          failed(error, { action: 'saveClassWithSections' })
        );
      }
      if (!created) return fail('The class could not be created.');

      if (sections.length > 0) {
        const { error: sectionError } = await supabase
          .from('sections')
          .insert(sections.map((section, index) => sectionRow(section, created.id, session.schoolId, index)));

        if (sectionError) {
          await supabase.from('classes').delete().eq('id', created.id);
          return fail(
            `${values.name} was not created: its sections could not be saved. ` +
              describeError(sectionError),
          );
        }
      }

      return ok({ id: created.id });
    }

    // The name and year as they stand BEFORE this save: students carry their
    // class and section as names, so a section about to be removed has to be
    // looked up under the name the students were enrolled against, not the one
    // the form may be renaming it to.
    const { data: current } = await supabase
      .from('classes')
      .select('name, academic_session_id')
      .eq('id', id)
      .maybeSingle();

    if (!current) return fail('That class could not be found.');

    const { error: updateError } = await supabase.from('classes').update(values).eq('id', id);
    if (updateError) {
      return (
        duplicateClassName(updateError, values.name) ??
        failed(updateError, { action: 'saveClassWithSections' })
      );
    }

    const { data: held, error: readError } = await supabase
      .from('sections')
      .select('id, name')
      .eq('class_id', id);
    if (readError) return failed(readError, { action: 'saveClassWithSections' });

    const kept = new Set(sections.map((section) => section.id).filter(Boolean));
    const gone = (held ?? []).filter((row) => !kept.has(row.id));

    if (gone.length > 0) {
      const { data: enrolled } = await supabase
        .from('students')
        .select('section')
        .eq('academic_session_id', current.academic_session_id)
        .eq('class_name', current.name)
        .eq('status', 'active')
        .in('section', gone.map((row) => row.name));

      const occupied = [...new Set((enrolled ?? []).map((row) => row.section))].filter(Boolean);
      if (occupied.length > 0) {
        return fail(
          `The class was saved, but ${occupied.map((name) => `section ${name}`).join(' and ')} ` +
            `still ${occupied.length === 1 ? 'has' : 'have'} students in ${occupied.length === 1 ? 'it' : 'them'}. ` +
            'Move them first, then remove the section.',
        );
      }

      const { error: deleteError } = await supabase
        .from('sections')
        .delete()
        .in('id', gone.map((row) => row.id));
      if (deleteError) return failed(deleteError, { action: 'gone' });
    }

    for (const [index, section] of sections.entries()) {
      const row = sectionRow(section, id, session.schoolId, index);
      const { error: writeError } = section.id
        ? await supabase
            .from('sections')
            .update({ name: row.name, capacity: row.capacity, sort_order: row.sort_order })
            .eq('id', section.id)
        : await supabase.from('sections').insert(row);

      if (writeError) {
        return fail(`Section ${section.name} could not be saved. ${describeError(writeError)}`);
      }
    }

    return ok({ id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'gone' });
  } finally {
    for (const path of CLASS_PATHS) revalidatePath(path);
  }
}

/**
 * Ten apart, like the classes themselves — a section inserted between A and B
 * later needs a number to go at. The order is the order of the rows on the
 * form, which is the order the person arranged them in.
 */
function sectionRow(
  section: { name: string; capacity: number | null },
  classId: string,
  schoolId: string,
  index: number,
) {
  return {
    school_id: schoolId,
    class_id: classId,
    name: section.name,
    capacity: section.capacity,
    sort_order: (index + 1) * 10,
  };
}

export async function deleteClassRecord(id: string) {
  return classCrud.remove(id);
}

export async function createSection(input: unknown) {
  return sectionCrud.create(input);
}

export async function updateSection(id: string, input: unknown) {
  return sectionCrud.update(id, input);
}

export async function deleteSection(id: string) {
  return sectionCrud.remove(id);
}

/** Open or close a class for admissions (drives the admission setup screen). */
export async function setClassAdmissionOpen(
  id: string,
  open: boolean,
): Promise<ActionResult<null>> {
  try {
    await requirePage('academics', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('classes').update({ admission_open: open }).eq('id', id);
    if (error) return failed(error, { action: 'setClassAdmissionOpen' });

    revalidatePath('/settings/admission-setup');
    revalidatePath('/settings/classes');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'setClassAdmissionOpen' });
  }
}

/**
 * Open or close a whole group of classes at once.
 *
 * The admission screen's group switches — a session, a board — used to be the
 * only thing missing, so opening a twelve-class wing was twelve presses, twelve
 * server actions and twelve `router.refresh()`es, each one re-rendering the list
 * under the finger doing the pressing. One statement and one revalidate.
 *
 * An empty list is a no-op rather than an error: it is what "open every class
 * on this board" means for a board with no classes yet, and the screen should
 * not have to special-case a button it is about to disable anyway.
 */
export async function setClassesAdmissionOpen(
  ids: string[],
  open: boolean,
): Promise<ActionResult<{ updated: number }>> {
  if (ids.length === 0) return ok({ updated: 0 });

  try {
    await requirePage('academics', 'edit');
    const supabase = await createClient();

    // `select` so the count is what the database actually wrote, not what was
    // asked for: RLS narrows this to the caller's own school, and a caller
    // sending another tenant's ids should be told nothing happened.
    const { data, error } = await supabase
      .from('classes')
      .update({ admission_open: open })
      .in('id', ids)
      .select('id');

    if (error) return failed(error, { action: 'setClassesAdmissionOpen' });

    revalidatePath('/settings/admission-setup');
    revalidatePath('/settings/classes');
    return ok({ updated: data?.length ?? 0 });
  } catch (error) {
    return failed(error, { action: 'setClassesAdmissionOpen' });
  }
}

/** Flag a session as accepting admissions. */
export async function setSessionAdmissionEnabled(
  id: string,
  enabled: boolean,
): Promise<ActionResult<null>> {
  try {
    await requirePage('academics', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('academic_sessions')
      .update({ admission_enabled: enabled })
      .eq('id', id);
    if (error) return failed(error, { action: 'setSessionAdmissionEnabled' });

    revalidatePath('/settings/admission-setup');
    revalidatePath('/settings/academic-sessions');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'setSessionAdmissionEnabled' });
  }
}
