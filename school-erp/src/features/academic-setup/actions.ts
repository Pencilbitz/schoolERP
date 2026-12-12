'use server';

import { revalidatePath, updateTag } from 'next/cache';

import { createCrudActions } from '@/lib/actions/crud';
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
import { workingDaysCacheTag } from '@/features/academic-setup/portal-cache';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { selectAll } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import type { Weekday } from '@/types/database';
import {
  classSubjectOrderSchema,
  classSubjectSchema,
  holidaySchema,
  houseSchema,
  periodSchema,
  rollNumberSchema,
  subjectGroupSchema,
  subjectSchema,
  subjectWithClassesSchema,
  timetableEntrySchema,
  workingDaysSchema,
} from '@/features/academic-setup/schema';

/**
 * Phase 1 writes.
 *
 * The straightforward master-data screens go through `createCrudActions`, which
 * stamps `school_id` from the session and turns a unique violation into a
 * sentence. The timetable and roll numbers get hand-written actions because
 * their failure modes need explaining rather than reporting.
 */

const ACADEMIC_PATHS = ['/settings/houses'];
/* `/settings/class-subjects` is a redirect since the two screens merged; the
   mapping screen reads the same rows and is revalidated in its place. */
const SUBJECT_PATHS = ['/settings/subjects', '/academics/subject-teacher-mapping'];
const CALENDAR_PATHS = ['/settings/calendar', '/settings/timetable'];

/* -------------------------------------------------------------------------- */
/* Master data                                                                 */
/* -------------------------------------------------------------------------- */

/*
 * Terms are written by `term-actions.ts` since 0225: a term write also lands
 * rows in `term_classes` and enforces rules a CRUD factory has nowhere to put.
 * Streams and curricula were removed with the screens that edited them — a
 * 'use server' export is a live endpoint, so an unused one is not harmless.
 */

const houses = createCrudActions({
  table: 'houses',
  page: 'academics',
  schema: houseSchema,
  revalidate: ACADEMIC_PATHS,
  label: 'house',
});
export const createHouse = houses.create;
export const updateHouse = houses.update;
export const deleteHouse = houses.remove;

const subjects = createCrudActions({
  table: 'subjects',
  page: 'subjects',
  schema: subjectSchema,
  revalidate: SUBJECT_PATHS,
  label: 'subject',
});
export const createSubject = subjects.create;
export const updateSubject = subjects.update;
export const deleteSubject = subjects.remove;

const subjectGroups = createCrudActions({
  table: 'subject_groups',
  page: 'subjects',
  schema: subjectGroupSchema,
  revalidate: SUBJECT_PATHS,
  label: 'subject group',
});
export const createSubjectGroup = subjectGroups.create;
export const updateSubjectGroup = subjectGroups.update;
export const deleteSubjectGroup = subjectGroups.remove;

const classSubjects = createCrudActions({
  table: 'class_subjects',
  page: 'subjects',
  schema: classSubjectSchema,
  revalidate: SUBJECT_PATHS,
  label: 'class subject',
});
export const createClassSubject = classSubjects.create;
export const updateClassSubject = classSubjects.update;
export const deleteClassSubject = classSubjects.remove;

/* -------------------------------------------------------------------------- */
/* A subject and the classes that take it                                     */
/* -------------------------------------------------------------------------- */

/**
 * Creating a subject, and giving it to the classes that will study it.
 *
 * `createSubject` above is still the plain one and is still what the exam build
 * step calls — it asks for a subject in the middle of describing an assessment
 * and has its own class in hand. This is the Settings door, where the next
 * question after "what is it called" is always "who studies it", and where
 * answering it on a second screen is how a school ends up with a subject list
 * that no class teaches.
 *
 * The subject is written first and on its own. If the allocations then fail,
 * the school is told which half landed rather than losing the name they just
 * typed — a rolled-back subject would send them back to an empty dialog with
 * nothing to show for it, and there is no transaction to join here anyway.
 */
export async function createSubjectWithClasses(
  input: unknown,
): Promise<ActionResult<{ id: string; allocated: number }>> {
  const parsed = subjectWithClassesSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const { class_ids, ...subject } = parsed.data;

  try {
    const session = await requirePage('subjects', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('subjects')
      .insert({ ...subject, school_id: session.schoolId })
      .select('id')
      .single();

    if (error) {
      return refusal(error,
        error.code === '23505'
          ? 'A subject with that name or code already exists.'
          : describeError(error),
        { action: 'createSubjectWithClasses' },
      );
    }
    if (!data) return fail('The subject could not be created.');

    const allocation = await allocateSubjectToClasses(supabase, session.schoolId, data.id, class_ids);
    if (!allocation.ok) {
      return fail(
        `${subject.name} was created, but it could not be given to those classes: ${allocation.error}`,
      );
    }

    await recordAudit({
      action: 'create',
      entityType: 'subjects',
      entityId: data.id,
      entityLabel: subject.name,
      summary:
        allocation.data.added > 0
          ? `${subject.name} added and allocated to ${allocation.data.added} class(es)`
          : `${subject.name} added`,
    });

    for (const path of SUBJECT_PATHS) revalidatePath(path);
    return ok({ id: data.id, allocated: allocation.data.added });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createSubjectWithClasses' });
  }
}

/**
 * The same dialog, reopened on a subject that exists.
 *
 * Ticking a class adds an allocation. UNTICKING one deletes it — and the
 * foreign keys behind `class_subjects` are `on delete cascade`, so that delete
 * takes every mark ever entered for the subject in that class with it, without
 * a word. So an unticked class carrying marks is refused by name instead:
 * a school that genuinely wants the subject gone from Grade VI can say so on
 * the mapping tab, one row at a time, where the count is in front of them.
 */
export async function updateSubjectWithClasses(
  id: string,
  input: unknown,
): Promise<ActionResult<{ added: number; removed: number }>> {
  const parsed = subjectWithClassesSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const { class_ids, ...subject } = parsed.data;

  try {
    const session = await requirePage('subjects', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('subjects').update(subject).eq('id', id);
    if (error) {
      return refusal(error,
        error.code === '23505'
          ? 'A subject with that name or code already exists.'
          : describeError(error),
        { action: 'updateSubjectWithClasses' },
      );
    }

    /* Only whole-class rows are touched. A section-specific allocation was made
       deliberately, on the mapping tab, so that 6A and 6B could be staffed
       apart — a tick list that cannot express the distinction must not be the
       thing that silently collapses it. */
    const { data: current, error: readError } = await supabase
      .from('class_subjects')
      .select('id, class_id')
      .eq('subject_id', id)
      .is('section_id', null);
    if (readError) return failedWithContext(readError, 'updateSubjectWithClasses');

    const wanted = new Set(class_ids);
    const held = new Map((current ?? []).map((row) => [row.class_id, row.id]));

    const doomed = [...held.entries()].filter(([classId]) => !wanted.has(classId));
    let removed = 0;

    if (doomed.length > 0) {
      const blocked = await allocationsInUse(
        supabase,
        doomed.map(([, allocationId]) => allocationId),
      );
      if (!blocked.ok) return fail(blocked.error);

      const safe = doomed.filter(([, allocationId]) => !blocked.data.has(allocationId));

      if (safe.length < doomed.length) {
        return fail(
          `${doomed.length - safe.length} of those classes already have marks for ${subject.name}. ` +
            'Remove the subject from those classes on the Class mapping tab, where the count is shown.',
        );
      }

      const { error: deleteError } = await supabase
        .from('class_subjects')
        .delete()
        .in(
          'id',
          safe.map(([, allocationId]) => allocationId),
        );
      if (deleteError) return failedWithContext(deleteError, 'updateSubjectWithClasses');
      removed = safe.length;
    }

    const allocation = await allocateSubjectToClasses(
      supabase,
      session.schoolId,
      id,
      class_ids.filter((classId) => !held.has(classId)),
    );
    if (!allocation.ok) return fail(allocation.error);

    await recordAudit({
      action: 'update',
      entityType: 'subjects',
      entityId: id,
      entityLabel: subject.name,
      summary: `${subject.name} saved — ${allocation.data.added} class(es) added, ${removed} removed`,
    });

    for (const path of SUBJECT_PATHS) revalidatePath(path);
    return ok({ added: allocation.data.added, removed });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateSubjectWithClasses' });
  }
}

/**
 * The order one class prints its subjects in.
 *
 * `sort_order` is not decoration: it is the order the mark sheet lists them in
 * and the order the report card's subject slots are filled from, so "English
 * before Hindi before Maths" is a decision a school makes once and expects to
 * see everywhere. The rows are re-read against the class before anything is
 * written, for the same reason `saveClassMapping` does it — a stale tab can
 * post an id that belongs to a different class, and RLS would accept it.
 */
export async function reorderClassSubjects(
  input: unknown,
): Promise<ActionResult<{ saved: number }>> {
  const parsed = classSubjectOrderSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const { class_id, ordered_ids } = parsed.data;

  try {
    await requirePage('subjects', 'edit');
    const supabase = await createClient();

    const { data: allocations, error: readError } = await supabase
      .from('class_subjects')
      .select('id')
      .eq('class_id', class_id);
    if (readError) return failedWithContext(readError, 'reorderClassSubjects');

    const belongs = new Set((allocations ?? []).map((row) => row.id));
    if (ordered_ids.some((allocationId) => !belongs.has(allocationId))) {
      return fail('The subject list changed while you were reordering. Reload and try again.');
    }

    /* One statement per row. PostgREST has no "update these ids to these
       different values" and an upsert would have to carry every NOT NULL
       column of a row this screen never asked about — which is how a reorder
       quietly resets somebody's pass marks. */
    for (const [index, allocationId] of ordered_ids.entries()) {
      const { error } = await supabase
        .from('class_subjects')
        .update({ sort_order: index + 1 })
        .eq('id', allocationId);
      if (error) return failedWithContext(error, 'reorderClassSubjects');
    }

    await recordAudit({
      action: 'update',
      entityType: 'class_subjects',
      entityId: class_id,
      summary: `Subject order set for ${ordered_ids.length} subject(s)`,
    });

    for (const path of SUBJECT_PATHS) revalidatePath(path);
    return ok({ saved: ordered_ids.length });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reorderClassSubjects' });
  }
}

/**
 * Taking a subject off a class — with the marks counted first.
 *
 * `deleteClassSubject` above is the CRUD factory's plain delete and still
 * serves anything that already calls it. This one exists because the cascade
 * is silent: `exam_marks`, `exam_subject_maps` and `student_subjects` all point
 * here `on delete cascade`, so one click on a tidy-up can take a term's marks
 * with it. Counted, named, and refused.
 */
export async function removeClassSubject(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('subjects', 'edit');
    const supabase = await createClient();

    const blocked = await allocationsInUse(supabase, [id]);
    if (!blocked.ok) return fail(blocked.error);

    const reason = blocked.data.get(id);
    if (reason) return fail(reason);

    const { error } = await supabase.from('class_subjects').delete().eq('id', id);
    if (error) return failedWithContext(error, 'removeClassSubject');

    await recordAudit({
      action: 'delete',
      entityType: 'class_subjects',
      entityId: id,
      summary: 'Subject removed from a class',
    });

    for (const path of SUBJECT_PATHS) revalidatePath(path);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'removeClassSubject' });
  }
}

/* ---- The two helpers the four above share -------------------------------- */

type SubjectWriter = Awaited<ReturnType<typeof createClient>>;

/**
 * Give one subject to a list of classes, whole-class, appended to each class's
 * existing order.
 *
 * Existing rows are read and skipped rather than inserted and caught: the
 * unique indexes on `class_subjects` are partial (one for whole-class rows, one
 * for section rows) and PostgREST cannot infer a partial index for an upsert,
 * so a single already-allocated pair would fail the whole batch.
 */
async function allocateSubjectToClasses(
  supabase: SubjectWriter,
  schoolId: string,
  subjectId: string,
  classIds: string[],
): Promise<ActionResult<{ added: number }>> {
  if (classIds.length === 0) return ok({ added: 0 });

  const { data: classes, error: classError } = await supabase
    .from('classes')
    .select('id, academic_session_id')
    .in('id', classIds);
  if (classError) return failedWithContext(classError, 'allocateSubjectToClasses');

  const { data: existing, error: readError } = await supabase
    .from('class_subjects')
    .select('id, class_id, subject_id, sort_order')
    .in('class_id', classIds);
  if (readError) return failedWithContext(readError, 'allocateSubjectToClasses');

  /* Where the new line lands in each class: after everything already there, so
     a subject added in October does not jump to the top of the mark sheet. */
  const tail = new Map<string, number>();
  const taken = new Set<string>();
  for (const row of existing ?? []) {
    tail.set(row.class_id, Math.max(tail.get(row.class_id) ?? 0, row.sort_order));
    if (row.subject_id === subjectId) taken.add(row.class_id);
  }

  const wanted = (classes ?? [])
    .filter((cls) => !taken.has(cls.id))
    .map((cls) => ({
      school_id: schoolId,
      academic_session_id: cls.academic_session_id,
      class_id: cls.id,
      section_id: null,
      subject_id: subjectId,
      sort_order: (tail.get(cls.id) ?? 0) + 1,
    }));

  if (wanted.length === 0) return ok({ added: 0 });

  const { error } = await supabase.from('class_subjects').insert(wanted);
  if (error) return failedWithContext(error, 'allocateSubjectToClasses');

  return ok({ added: wanted.length });
}

/**
 * Which of these allocations cannot be deleted, and the sentence saying why.
 *
 * Three tables cascade off `class_subjects`. Marks are the one that matters —
 * they are irreplaceable — and an elective enrolment is the one a school will
 * not think of, so both are counted and the message names the number rather
 * than saying "in use".
 */
async function allocationsInUse(
  supabase: SubjectWriter,
  ids: string[],
): Promise<ActionResult<Map<string, string>>> {
  const reasons = new Map<string, string>();
  if (ids.length === 0) return ok(reasons);

  /*
   * Every marked allocation, not the first thousand.
   *
   * This set is what refuses to unassign a subject somebody has already keyed
   * marks against. One row per child per subject, so a class of three hundred
   * crosses the ceiling inside one assessment — and the allocations whose rows
   * did not arrive read as unused, which turns a refusal into a deletion.
   */
  let marks: { class_subject_id: string | null }[];
  try {
    marks = await selectAll<{ class_subject_id: string | null }>(
      () => supabase.from('exam_marks').select('class_subject_id').in('class_subject_id', ids),
      { label: 'exam_marks/allocations-in-use' },
    );
  } catch (error) {
    return failedWithContext(error, 'allocationsInUse');
  }

  const { data: enrolled, error: enrolError } = await supabase
    .from('student_subjects')
    .select('class_subject_id')
    .in('class_subject_id', ids)
    .is('ends_on', null);
  if (enrolError) return failedWithContext(enrolError, 'allocationsInUse');

  /* `class_subject_id` is `not null` in the database and nullable in the
     generated type, so the guard is a formality — but a mark whose allocation
     is unknown must not be counted against an arbitrary one. */
  const markCount = new Map<string, number>();
  for (const row of marks ?? []) {
    if (!row.class_subject_id) continue;
    markCount.set(row.class_subject_id, (markCount.get(row.class_subject_id) ?? 0) + 1);
  }

  const enrolCount = new Map<string, number>();
  for (const row of enrolled ?? []) {
    enrolCount.set(row.class_subject_id, (enrolCount.get(row.class_subject_id) ?? 0) + 1);
  }

  for (const id of ids) {
    const entered = markCount.get(id) ?? 0;
    const takers = enrolCount.get(id) ?? 0;
    if (entered > 0) {
      reasons.set(
        id,
        `${entered} mark${entered === 1 ? ' has' : 's have'} been entered against this subject for the class. ` +
          'Removing it would delete them. Switch the subject off instead.',
      );
    } else if (takers > 0) {
      reasons.set(
        id,
        `${takers} student${takers === 1 ? ' is' : 's are'} enrolled on this subject. ` +
          'End their enrolments on Optional Subjects first.',
      );
    }
  }

  return ok(reasons);
}

/** `failed` with the action name already attached — used eight times above. */
async function failedWithContext(error: unknown, action: string): Promise<ActionResult<never>> {
  return failed(error, { action });
}

const periods = createCrudActions({
  table: 'periods',
  page: 'timetable',
  schema: periodSchema,
  revalidate: CALENDAR_PATHS,
  label: 'period',
});

/**
 * Wraps the generated create/update so the exclusion constraint reads as
 * English. `23P01` here can only mean one thing: the new period overlaps one
 * that already exists.
 */
export async function createPeriod(input: unknown) {
  return explainOverlap(await periods.create(input));
}
export async function updatePeriod(id: string, input: unknown) {
  return explainOverlap(await periods.update(id, input));
}
export const deletePeriod = periods.remove;

function explainOverlap<T>(result: ActionResult<T>): ActionResult<T> {
  if (!result.ok && /overlap/i.test(result.error)) {
    return fail('That time range overlaps an existing period. Adjust the start or end time.');
  }
  return result;
}

const holidays = createCrudActions({
  table: 'holidays',
  page: 'timetable',
  schema: holidaySchema,
  revalidate: CALENDAR_PATHS,
  label: 'holiday',
});
export const createHoliday = holidays.create;
export const updateHoliday = holidays.update;
export const deleteHoliday = holidays.remove;

/* -------------------------------------------------------------------------- */
/* Working days                                                                */
/* -------------------------------------------------------------------------- */

/** The whole week is written at once — a partial pattern is not meaningful. */
export async function saveWorkingDays(input: unknown): Promise<ActionResult<null>> {
  const parsed = workingDaysSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('timetable', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('working_days').upsert(
      parsed.data.days.map((day) => ({
        school_id: session.schoolId,
        weekday: day.weekday as 0 | 1 | 2 | 3 | 4 | 5 | 6,
        is_working: day.is_working,
        is_half_day: day.is_half_day,
      })),
      { onConflict: 'school_id,weekday' },
    );

    if (error) return failed(error, { action: 'saveWorkingDays' });

    await recordAudit({
      action: 'update',
      entityType: 'working_days',
      entityLabel: 'Working week',
      summary: `Working days: ${parsed.data.days
        .filter((d) => d.is_working)
        .map((d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.weekday])
        .join(', ')}`,
    });

    for (const path of CALENDAR_PATHS) revalidatePath(path);
    /**
     * And the school's cached copy of the week.
     *
     * The portal home screen works out "next school day" from this, and reads
     * it from the Data Cache — one entry per school, shared across instances,
     * with an hour's TTL because a working week changes about once a year. A
     * school that moved to a six-day week would otherwise see its own timetable
     * screen update and every family's home screen keep saying the old thing
     * for up to an hour. `updateTag` rather than `revalidateTag` so the person
     * who just saved sees their own change — see the note in
     * `features/calendar/actions.ts`.
     */
    updateTag(workingDaysCacheTag(session.schoolId));
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveWorkingDays' });
  }
}

/* -------------------------------------------------------------------------- */
/* Timetable                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Write one cell of the grid.
 *
 * Two unique indexes can reject this, and they mean very different things to
 * the person editing, so each gets its own message. Clearing both subject and
 * teacher removes the entry rather than leaving an empty row behind.
 */
export async function saveTimetableEntry(input: unknown): Promise<ActionResult<null>> {
  const parsed = timetableEntrySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const values = parsed.data;

  try {
    const session = await requirePage('timetable', 'edit');
    const supabase = await createClient();

    if (!values.subject_id && !values.staff_id) {
      const { error } = await supabase
        .from('timetable_entries')
        .delete()
        .eq('section_id', values.section_id)
        .eq('weekday', values.weekday as Weekday)
        .eq('period_id', values.period_id);

      if (error) return failed(error, { action: 'saveTimetableEntry' });
      revalidatePath('/settings/timetable');
      return ok(null);
    }

    const { error } = await supabase.from('timetable_entries').upsert(
      {
        school_id: session.schoolId,
        academic_session_id: values.academic_session_id ?? null,
        class_id: values.class_id,
        section_id: values.section_id,
        weekday: values.weekday as 0 | 1 | 2 | 3 | 4 | 5 | 6,
        period_id: values.period_id,
        subject_id: values.subject_id,
        staff_id: values.staff_id,
        room: values.room,
      },
      { onConflict: 'section_id,weekday,period_id' },
    );

    if (error) {
      if ((error as { code?: string }).code === '23505') {
        // The section slot is handled by onConflict, so a duplicate here can
        // only be the teacher index.
        return fail(
          'That teacher is already timetabled elsewhere in this period. Pick a different teacher or period.',
        );
      }
      return failed(error, { action: 'saveTimetableEntry' });
    }

    revalidatePath('/settings/timetable');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveTimetableEntry' });
  }
}

export async function clearTimetableDay(
  sectionId: string,
  weekday: number,
): Promise<ActionResult<null>> {
  try {
    await requirePage('timetable', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('timetable_entries')
      .delete()
      .eq('section_id', sectionId)
      .eq('weekday', weekday as Weekday);

    if (error) return failed(error, { action: 'clearTimetableDay' });

    revalidatePath('/settings/timetable');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'clearTimetableDay' });
  }
}

/* -------------------------------------------------------------------------- */
/* Roll numbers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Renumber a class-section from 1.
 *
 * Destructive to any hand-assigned numbers in that section, which is why the
 * UI puts it behind a confirmation.
 *
 * The caller says which year. It used to look up the active session itself,
 * which was wrong from the screen that calls this: Classes & sections has its
 * own picker and opens on the sidebar's year, so a school setting up next year
 * would have renumbered the year currently running. See `rollNumberSchema`.
 */
export async function generateRollNumbers(input: unknown): Promise<ActionResult<number>> {
  const parsed = rollNumberSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('students', 'edit');
    const supabase = await createClient();

    let sessionId = parsed.data.academic_session_id || null;
    if (!sessionId) {
      const { data: activeSession } = await supabase
        .from('academic_sessions')
        .select('id')
        .eq('is_active', true)
        .maybeSingle();
      sessionId = activeSession?.id ?? null;
    }

    const { data, error } = await supabase.rpc('generate_roll_numbers', {
      p_class_name: parsed.data.class_name,
      p_section: parsed.data.section,
      p_session_id: sessionId,
      p_order: parsed.data.order,
    });

    if (error) return failed(error, { action: 'generateRollNumbers' });

    await recordAudit({
      action: 'update',
      entityType: 'students',
      entityLabel: `${parsed.data.class_name} ${parsed.data.section}`,
      summary: `Roll numbers regenerated by ${parsed.data.order} for ${data ?? 0} students`,
    });

    revalidatePath('/students');
    return ok(data ?? 0);
  } catch (error) {
    return failed(error, { action: 'generateRollNumbers' });
  }
}
