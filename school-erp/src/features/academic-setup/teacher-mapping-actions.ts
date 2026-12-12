'use server';

import { revalidatePath } from 'next/cache';

// Aliased: each of these files already has a local `failed` counter or
// list, and a module import of that name would be shadowed inside the very
// function that reports — `failed(error)` would call a number.
import {
  describeError,
  fail,
  failed as failedWith,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { getAcademicYear } from '@/lib/academic-year';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { CopyYearMappingReport } from '@/features/academic-setup/teacher-mapping-schema';
import {
  allocateSubjectsSchema,
  allocationTeachersSchema,
  classMappingSchema,
  copyYearMappingSchema,
  mappingImportSchema,
  sectionClassTeachersSchema,
  teacherMappingSchema,
  transferTeacherSchema,
} from '@/features/academic-setup/teacher-mapping-schema';

/**
 * Mapping teachers to subjects — the writes.
 *
 * ── Why this is not `createCrudActions` ───────────────────────────────────
 * Every save here is a SET for one owner: the teachers of an allocation, or the
 * allocations of a teacher. The screen is a picker, not a row editor, and a
 * create/update/delete triple would make the client work out which of the three
 * each change was — which is how a half-applied mapping happens.
 *
 * ── What a save is actually deciding ──────────────────────────────────────
 * Not a label. `class_subjects.staff_id` and now `class_subject_teachers` are
 * what `iam.scoped_sections()` and `iam.scoped_classes()` read to decide what a
 * teacher may open (0148). Adding somebody here is granting them sight of that
 * class's register and mark sheet; removing them takes it away. That is why it
 * sits behind the `subjects` page grant with edit, and why every change is
 * audited by name.
 *
 * ── Two scopes every write is held to ─────────────────────────────────────
 * THE SCHOOL. RLS narrows these tables to `active_school_id()`, and that is not
 * the same as narrowing the ids a write may NAME. A caller who may edit their
 * own school's `class_subject_teachers` may insert any `staff_id` that exists,
 * because the row's own `school_id` is copied off the allocation and passes the
 * policy either way — so a stale or hand-made id could put another tenant's
 * employee on this school's Physics, and `iam.scoped_sections()` would then open
 * this school's register to them. `assertStaffOfSchool` closes that: every
 * person named in a write is proved to be this school's active staff first.
 *
 * THE YEAR. The screen shows one academic year, and a write from it must land in
 * that year. A stale tab left open on 2026-27 while the switcher moved to
 * 2027-28 otherwise staffs the year nobody is looking at, silently and
 * plausibly. `assertClassesInYear` refuses by name instead.
 */

const PATHS = [
  '/academics/subject-teacher-mapping',
  '/settings/subjects',
  '/settings/timetable',
];

/* -------------------------------------------------------------------------- */
/* The two scopes, as three small guards                                      */
/* -------------------------------------------------------------------------- */

/** The school and the year every write on this screen is held to. */
async function mappingScope() {
  const session = await requirePage('subjects', 'edit');
  const year = await getAcademicYear();
  return { session, schoolId: session.schoolId, sessionId: year.selected?.id ?? null, year };
}

/**
 * Every person named in a write is this school's active staff, or the write is
 * refused.
 *
 * `status` is checked as well as the school: putting somebody who has left on
 * next term's Mathematics is a mistake a school makes by working from an old
 * spreadsheet, and the screen's own pickers cannot offer them.
 */
async function assertStaffOfSchool(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  ids: (string | null | undefined)[],
): Promise<string | null> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0) return null;

  const { data, error } = await supabase
    .from('staff')
    .select('id')
    .eq('school_id', schoolId)
    .eq('status', 'active')
    .in('id', wanted);
  if (error) return describeError(error);

  const known = new Set((data ?? []).map((row) => row.id));
  const missing = wanted.filter((id) => !known.has(id));
  return missing.length === 0
    ? null
    : missing.length === wanted.length
      ? 'That member of staff is not on this school\u2019s active staff list. Reload and try again.'
      : `${missing.length} of those people are not on this school\u2019s active staff list. Reload and try again.`;
}

/**
 * Every class named in a write belongs to this school AND to the year on screen.
 *
 * Returns the sentence to show, or null. `sessionId` null means the school has no
 * academic session at all, which is not a write anybody can complete.
 */
async function assertClassesInYear(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  sessionId: string | null,
  classIds: string[],
): Promise<string | null> {
  const wanted = [...new Set(classIds.filter(Boolean))];
  if (wanted.length === 0) return null;
  if (!sessionId) {
    return 'This school has no academic session, so there is no year to map into.';
  }

  const { data, error } = await supabase
    .from('classes')
    .select('id')
    .eq('school_id', schoolId)
    .eq('academic_session_id', sessionId)
    .in('id', wanted);
  if (error) return describeError(error);

  const known = new Set((data ?? []).map((row) => row.id));
  return wanted.every((id) => known.has(id))
    ? null
    : 'That class is not in the academic year you are looking at. Reload the screen and try again.';
}

/**
 * The allocations a write names, proved to be this school's and this year's.
 *
 * `classes!inner` is what makes the year filterable in one query — the join is
 * the year, because a class belongs to exactly one session. Allocations are
 * scoped through it rather than through their own `academic_session_id`, which is
 * nullable and has been seen to disagree with the class it points at.
 */
async function allocationsInScope(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  sessionId: string | null,
  ids: string[],
): Promise<{
  error: string | null;
  rows: { id: string; class_id: string; section_id: string | null; subject_id: string }[];
}> {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (wanted.length === 0) return { error: null, rows: [] };
  if (!sessionId) {
    return {
      error: 'This school has no academic session, so there is no year to map into.',
      rows: [],
    };
  }

  const { data, error } = await supabase
    .from('class_subjects')
    .select('id, class_id, section_id, subject_id, classes!inner(academic_session_id)')
    .eq('school_id', schoolId)
    .eq('classes.academic_session_id', sessionId)
    .in('id', wanted);
  if (error) return { error: describeError(error), rows: [] };

  const rows = (data ?? []).map((row) => ({
    id: row.id,
    class_id: row.class_id,
    section_id: row.section_id,
    subject_id: row.subject_id,
  }));

  if (rows.length !== wanted.length) {
    return {
      error:
        'One of those subject allocations is not in the academic year you are looking at, or has ' +
        'been removed. Reload the screen and try again.',
      rows: [],
    };
  }

  return { error: null, rows };
}

/**
 * The sections a write names, proved to belong to a class of this year.
 *
 * A section carries no year of its own — it hangs off a class — so this is the
 * same check as above taken one join further.
 */
async function sectionsInScope(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  sessionId: string | null,
  ids: string[],
): Promise<{ error: string | null; rows: { id: string; class_id: string }[] }> {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (wanted.length === 0) return { error: null, rows: [] };
  if (!sessionId) {
    return {
      error: 'This school has no academic session, so there is no year to map into.',
      rows: [],
    };
  }

  const { data, error } = await supabase
    .from('sections')
    .select('id, class_id, classes!inner(academic_session_id)')
    .eq('school_id', schoolId)
    .eq('classes.academic_session_id', sessionId)
    .in('id', wanted);
  if (error) return { error: describeError(error), rows: [] };

  const rows = (data ?? []).map((row) => ({ id: row.id, class_id: row.class_id }));
  if (rows.length !== wanted.length) {
    return {
      error:
        'That section is not in the academic year you are looking at, or has been removed. ' +
        'Reload the screen and try again.',
      rows: [],
    };
  }

  return { error: null, rows };
}

/* -------------------------------------------------------------------------- */
/* Class-wise — a whole class in one save                                     */
/* -------------------------------------------------------------------------- */

export async function saveClassMapping(
  input: unknown,
): Promise<ActionResult<{ subjects: number; teachers: number }>> {
  try {
    const { session, schoolId, sessionId } = await mappingScope();
    const parsed = classMappingSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { class_id, section_id, rows } = parsed.data;

    /* ---- The two scopes, before anything is written --------------------- */
    const outOfYear = await assertClassesInYear(supabase, schoolId, sessionId, [class_id]);
    if (outOfYear) return fail(outOfYear);

    const stranger = await assertStaffOfSchool(supabase, schoolId, [
      parsed.data.class_teacher_id,
      parsed.data.assistant_class_teacher_id,
      ...rows.flatMap((row) => [row.primary_staff_id, ...row.assistant_staff_ids]),
    ]);
    if (stranger) return fail(stranger);

    /**
     * The allocations are re-read rather than trusted from the form.
     *
     * A stale tab can post a `class_subject_id` that has since been deleted, or
     * — the one that matters — one belonging to a different class entirely.
     * RLS would still accept it, because a user who may edit one allocation may
     * edit another. Narrowing to this class's own rows is what makes the class
     * picker mean something.
     */
    const { data: allocations, error: readError } = await supabase
      .from('class_subjects')
      .select('id')
      .eq('school_id', schoolId)
      .eq('class_id', class_id);
    if (readError) return failedWith(readError, { action: 'saveClassMapping' });

    const belongs = new Set((allocations ?? []).map((row) => row.id));
    const wanted = rows.filter((row) => belongs.has(row.class_subject_id));
    if (wanted.length !== rows.length) {
      return fail('The subject list changed while you were editing. Reload and try again.');
    }

    let teachers = 0;

    for (const row of wanted) {
      const result = await replaceTeachers(supabase, schoolId, row);
      if (result.error) return fail(result.error);
      teachers += result.count;
    }

    /* ---- The class teachers, where a school looks for them ---------------- */
    if (section_id) {
      // `.eq('class_id')` as well as the id: the form names both, and a section
      // of a different class is a stale tab rather than an instruction.
      const { error: sectionError } = await supabase
        .from('sections')
        .update({
          class_teacher_id: parsed.data.class_teacher_id,
          assistant_class_teacher_id: parsed.data.assistant_class_teacher_id,
        })
        .eq('school_id', schoolId)
        .eq('class_id', class_id)
        .eq('id', section_id);
      if (sectionError) return failedWith(sectionError, { action: 'saveClassMapping' });
    }

    await recordAudit({
      action: 'update',
      entityType: 'class_subject_teachers',
      entityId: class_id,
      summary: `Subject teachers set for ${wanted.length} subject(s) — ${teachers} teacher assignment(s)`,
    });

    void session;
    for (const path of PATHS) revalidatePath(path);
    return ok({ subjects: wanted.length, teachers });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'saveClassMapping' });
  }
}

/* -------------------------------------------------------------------------- */
/* Teacher-wise — one person, across every subject they take                  */
/* -------------------------------------------------------------------------- */

export async function saveTeacherMapping(
  input: unknown,
): Promise<ActionResult<{ added: number; removed: number }>> {
  try {
    const { schoolId, sessionId } = await mappingScope();
    const parsed = teacherMappingSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { staff_id, allocation_ids, assistant_of } = parsed.data;

    const stranger = await assertStaffOfSchool(supabase, schoolId, [staff_id]);
    if (stranger) return fail(stranger);

    // Guarded before the year is used as a filter value: PostgREST would reject
    // an empty string against a uuid column with a 22P02 nobody can act on.
    if (!sessionId) {
      return fail('This school has no academic session, so there is no year to map into.');
    }

    /**
     * Every allocation named is proved to be this year's before the diff runs.
     *
     * The set is what the screen showed, and the screen shows one year — so a
     * list that reaches here naming another year's allocation came from a stale
     * tab, and applying it would take this teacher off subjects the sender could
     * not see.
     */
    const scoped = await allocationsInScope(supabase, schoolId, sessionId, allocation_ids);
    if (scoped.error) return fail(scoped.error);

    /**
     * What they hold IN THIS YEAR, not everything they have ever held.
     *
     * Read through the year's classes for the same reason: an unscoped read
     * would treat last year's Mathematics as "dropped" because this year's list
     * does not mention it, and quietly rewrite a closed year's register.
     */
    const { data: existing, error: readError } = await supabase
      .from('class_subject_teachers')
      .select('id, class_subject_id, is_primary, class_subjects!inner(class_id, classes!inner(academic_session_id))')
      .eq('school_id', schoolId)
      .eq('staff_id', staff_id)
      .eq('class_subjects.classes.academic_session_id', sessionId)
      .returns<{ id: string; class_subject_id: string; is_primary: boolean }[]>();
    if (readError) return failedWith(readError, { action: 'saveTeacherMapping' });

    const had = new Map((existing ?? []).map((row) => [row.class_subject_id, row]));
    const wants = new Set(allocation_ids);

    const dropped = [...had.keys()].filter((id) => !wants.has(id));
    const gained = allocation_ids.filter((id) => !had.has(id));

    if (dropped.length > 0) {
      const { error } = await supabase
        .from('class_subject_teachers')
        .delete()
        .eq('school_id', schoolId)
        .eq('staff_id', staff_id)
        .in('class_subject_id', dropped);
      if (error) return failedWith(error, { action: 'saveTeacherMapping' });
    }

    if (gained.length > 0) {
      /**
       * A newly added teacher takes the primary slot only if it is empty.
       *
       * Assigning subjects to one teacher must not quietly demote another
       * teacher on the same subject — the two views of this screen would then
       * disagree depending on which one somebody used last.
       */
      const { data: taken } = await supabase
        .from('class_subject_teachers')
        .select('class_subject_id')
        .eq('school_id', schoolId)
        .in('class_subject_id', gained)
        .eq('is_primary', true);
      const hasPrimary = new Set((taken ?? []).map((row) => row.class_subject_id));

      // `school_id` is this school's, full stop — `allocationsInScope` has
      // already proved every one of these allocations belongs to it, so there is
      // nothing to look up and no id to copy from an unverified row.
      const { error } = await supabase.from('class_subject_teachers').insert(
        gained.map((id) => ({
          school_id: schoolId,
          class_subject_id: id,
          staff_id,
          is_primary: !hasPrimary.has(id) && !assistant_of.includes(id),
        })),
      );
      if (error) return failedWith(error, { action: 'saveTeacherMapping' });
    }

    await recordAudit({
      action: 'update',
      entityType: 'class_subject_teachers',
      entityId: staff_id,
      summary:
        `Teacher's subjects updated — ${gained.length} added, ${dropped.length} removed ` +
        `(${allocation_ids.length} in total)`,
    });

    for (const path of PATHS) revalidatePath(path);
    return ok({ added: gained.length, removed: dropped.length });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'saveTeacherMapping' });
  }
}

/* -------------------------------------------------------------------------- */
/* One allocation — the inline edit the grid makes                            */
/* -------------------------------------------------------------------------- */

/**
 * The teachers of ONE subject of one class, set to exactly this list.
 *
 * The grid's inline pickers used to call an `assignTeacher` / `removeTeacher`
 * pair that went behind this module's back: they asked only for `view` on the
 * subjects page, wrote nothing to the audit log, and made the primary teacher
 * by updating `class_subjects.staff_id` and letting the 0148 trigger work out
 * what that meant. Adding somebody to a subject grants them sight of that
 * class's register and mark sheet, so it goes through the same edit grant and
 * the same audit line as every other way of doing it.
 */
export async function setAllocationTeachers(
  input: unknown,
): Promise<ActionResult<{ teachers: number }>> {
  try {
    const { schoolId, sessionId } = await mappingScope();
    const parsed = allocationTeachersSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const scoped = await allocationsInScope(supabase, schoolId, sessionId, [
      parsed.data.class_subject_id,
    ]);
    if (scoped.error) return fail(scoped.error);

    const stranger = await assertStaffOfSchool(supabase, schoolId, [
      parsed.data.primary_staff_id,
      ...parsed.data.assistant_staff_ids,
    ]);
    if (stranger) return fail(stranger);

    const result = await replaceTeachers(supabase, schoolId, parsed.data);
    if (result.error) return fail(result.error);

    await recordAudit({
      action: 'update',
      entityType: 'class_subject_teachers',
      entityId: parsed.data.class_subject_id,
      summary: `Subject teachers set — ${result.count} teacher(s)`,
    });

    for (const path of PATHS) revalidatePath(path);
    return ok({ teachers: result.count });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'setAllocationTeachers' });
  }
}

/* -------------------------------------------------------------------------- */
/* The class teachers of one section                                          */
/* -------------------------------------------------------------------------- */

/**
 * Who takes 5A, set from wherever the school is looking at 5A.
 *
 * The mapping screens promised this in their legend — a blue dot labelled
 * "Class Teacher" — and then showed it nowhere and offered no way to set it,
 * which left the only route through the class setup screen. It is the same
 * grant as the subject mapping because it is the same kind of decision:
 * `iam.scoped_sections()` reads both class teacher columns, so naming somebody
 * here is what makes their register open.
 */
export async function setSectionClassTeachers(
  input: unknown,
): Promise<ActionResult<{ section_id: string }>> {
  try {
    const { schoolId, sessionId } = await mappingScope();
    const parsed = sectionClassTeachersSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const scoped = await sectionsInScope(supabase, schoolId, sessionId, [parsed.data.section_id]);
    if (scoped.error) return fail(scoped.error);

    const stranger = await assertStaffOfSchool(supabase, schoolId, [
      parsed.data.class_teacher_id,
      parsed.data.assistant_class_teacher_id,
    ]);
    if (stranger) return fail(stranger);

    const { error } = await supabase
      .from('sections')
      .update({
        class_teacher_id: parsed.data.class_teacher_id,
        assistant_class_teacher_id: parsed.data.assistant_class_teacher_id,
      })
      .eq('school_id', schoolId)
      .eq('id', parsed.data.section_id);
    if (error) return failedWith(error, { action: 'setSectionClassTeachers' });

    await recordAudit({
      action: 'update',
      entityType: 'sections',
      entityId: parsed.data.section_id,
      summary: parsed.data.class_teacher_id
        ? 'Class teacher set for the section'
        : 'Class teacher cleared for the section',
    });

    for (const path of PATHS) revalidatePath(path);
    return ok({ section_id: parsed.data.section_id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'setSectionClassTeachers' });
  }
}

/* -------------------------------------------------------------------------- */
/* Giving a class its subjects                                                */
/* -------------------------------------------------------------------------- */

/**
 * Allocate subjects to a class, so there is something to map a teacher onto.
 *
 * A school creates its subjects, opens this screen and finds it empty, because
 * nothing here reads `subjects` — it reads `class_subjects`, and a subject that
 * has not been given to a class has no row to carry a teacher. Sending them to
 * a different screen to add thirteen rows one at a time is how a setup stalls,
 * so the mapping screen makes the allocations itself.
 *
 * Existing allocations are read first and skipped rather than inserted and
 * caught: the unique indexes behind this are partial (one for whole-class rows,
 * one for section rows) and PostgREST cannot infer a partial index for an
 * upsert, so a plain insert of an existing pair would fail the whole batch.
 */
export async function allocateSubjects(
  input: unknown,
): Promise<ActionResult<{ created: number; skipped: number }>> {
  try {
    const { schoolId, sessionId } = await mappingScope();
    const parsed = allocateSubjectsSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { class_id, section_ids, subject_ids, is_elective, weekly_periods } = parsed.data;

    /**
     * The class is re-read for its year, to prove it is this school's, and to
     * prove it is the year on screen.
     *
     * The last of those is what stops a stale tab: the class carries its own
     * session, so an allocation made from the wrong tab would have been stamped
     * correctly and filed in a year the sender was not looking at — a perfectly
     * consistent row in the wrong place, which is the hardest kind to notice.
     */
    const { data: cls, error: classError } = await supabase
      .from('classes')
      .select('id, academic_session_id')
      .eq('school_id', schoolId)
      .eq('id', class_id)
      .maybeSingle();
    if (classError) return failedWith(classError, { action: 'allocateSubjects' });
    if (!cls) return fail('That class no longer exists.');
    if (!sessionId || cls.academic_session_id !== sessionId) {
      return fail(
        'That class is not in the academic year you are looking at. Reload the screen and try again.',
      );
    }

    /* The subjects are this school's — a subject id is as forgeable as any. */
    const { data: ownSubjects } = await supabase
      .from('subjects')
      .select('id')
      .eq('school_id', schoolId)
      .in('id', subject_ids);
    if ((ownSubjects ?? []).length !== new Set(subject_ids).size) {
      return fail('One of those subjects is not on this school\u2019s subject list.');
    }

    /* Sections are checked against the class, not trusted from the form: a
       stale tab could otherwise allocate 6A's Physics onto a section of 7. */
    if (section_ids.length > 0) {
      const { data: owned } = await supabase
        .from('sections')
        .select('id')
        .eq('school_id', schoolId)
        .eq('class_id', class_id)
        .in('id', section_ids);
      const ownedIds = new Set((owned ?? []).map((row) => row.id));
      if (section_ids.some((id) => !ownedIds.has(id))) {
        return fail('One of those sections does not belong to that class. Reload and try again.');
      }
    }

    const { data: existing, error: readError } = await supabase
      .from('class_subjects')
      .select('subject_id, section_id, sort_order')
      .eq('school_id', schoolId)
      .eq('class_id', class_id);
    if (readError) return failedWith(readError, { action: 'allocateSubjects' });

    const taken = new Set((existing ?? []).map((row) => `${row.subject_id}:${row.section_id ?? ''}`));
    const targets = section_ids.length > 0 ? section_ids : [null];

    /**
     * Where each new line lands in the class's printed order.
     *
     * `sort_order` is what the mark sheet lists subjects in and what fills the
     * report card's numbered subject slots, so a row inserted at 0 does not
     * merely look untidy — it silently moves Art above English on every card
     * the class prints. New rows go on the END of whatever that target already
     * holds, per section, and the school reorders them where it can see them.
     */
    const tail = new Map<string, number>();
    for (const row of existing ?? []) {
      const key = row.section_id ?? '';
      tail.set(key, Math.max(tail.get(key) ?? 0, row.sort_order));
    }

    const wanted: {
      school_id: string;
      academic_session_id: string | null;
      class_id: string;
      section_id: string | null;
      subject_id: string;
      is_elective: boolean;
      weekly_periods: number;
      sort_order: number;
    }[] = [];

    for (const subject_id of subject_ids) {
      for (const section_id of targets) {
        if (taken.has(`${subject_id}:${section_id ?? ''}`)) continue;
        const key = section_id ?? '';
        const next = (tail.get(key) ?? 0) + 1;
        tail.set(key, next);
        wanted.push({
          school_id: schoolId,
          academic_session_id: cls.academic_session_id,
          class_id,
          section_id,
          subject_id,
          is_elective,
          weekly_periods,
          sort_order: next,
        });
      }
    }

    const skipped = subject_ids.length * targets.length - wanted.length;

    if (wanted.length > 0) {
      const { error } = await supabase.from('class_subjects').insert(wanted);
      if (error) return failedWith(error, { action: 'allocateSubjects' });

      await recordAudit({
        action: 'create',
        entityType: 'class_subjects',
        entityId: class_id,
        summary: `${wanted.length} subject allocation(s) added to the class`,
      });
    }

    for (const path of PATHS) revalidatePath(path);
    return ok({ created: wanted.length, skipped });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'allocateSubjects' });
  }
}

/* -------------------------------------------------------------------------- */
/* A spreadsheet of mappings                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Apply a file a school filled in — the way a school with forty classes staffs
 * them.
 *
 * The browser has already matched every name to an id against the same lists
 * this screen is drawn from, and shown the person which rows it could not
 * match. None of that is trusted here. Every allocation is re-read and checked
 * to be the class, section and subject the row claims, and every staff id is
 * checked to be a member of this school's staff — a resolved id from a stale
 * tab is otherwise a perfectly well-formed way to grant somebody sight of a
 * class they have nothing to do with.
 *
 * Rows are applied one at a time and counted rather than wrapped in one
 * transaction: PostgREST has no transaction to join, and a school that fixes
 * three bad rows out of four hundred would rather keep the three hundred and
 * ninety-seven than have the file refused whole.
 */
export async function importSubjectTeacherMapping(
  input: unknown,
): Promise<
  ActionResult<{
    mapped: number;
    created: number;
    classTeachers: number;
    failed: { line: number; message: string }[];
  }>
> {
  try {
    const { session, schoolId, sessionId } = await mappingScope();
    const parsed = mappingImportSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { rows, create_missing } = parsed.data;
    const failed: { line: number; message: string }[] = [];

    /**
     * The year, once, for the whole file.
     *
     * A file is prepared from a download of ONE year and applied to the year on
     * screen; letting a row name a class of any year is how a school ends up
     * having staffed 2027-28 from a spreadsheet they thought was this year's.
     * The classes of the selected year are read once and every row checked
     * against them, rather than a query per line.
     */
    const { data: yearClasses, error: yearError } = sessionId
      ? await supabase
          .from('classes')
          .select('id, academic_session_id')
          .eq('school_id', schoolId)
          .eq('academic_session_id', sessionId)
      : { data: [], error: null };
    if (yearError) return failedWith(yearError, { action: 'importSubjectTeacherMapping' });
    if (!sessionId || (yearClasses ?? []).length === 0) {
      return fail(
        'There are no classes in the academic year you are looking at, so there is nothing to import into.',
      );
    }
    const classOfYear = new Map((yearClasses ?? []).map((row) => [row.id, row]));

    /* ---- Everything the file names, re-read under this school's RLS -------- */
    const allocationIds = rows
      .map((row) => row.class_subject_id)
      .filter((id): id is string => Boolean(id));

    const { data: allocations } = allocationIds.length
      ? await supabase
          .from('class_subjects')
          .select('id, class_id, section_id, subject_id')
          .eq('school_id', schoolId)
          .in('id', allocationIds)
      : { data: [] };
    const allocationById = new Map((allocations ?? []).map((row) => [row.id, row]));

    const staffIds = new Set<string>();
    for (const row of rows) {
      if (row.teachers?.primary_staff_id) staffIds.add(row.teachers.primary_staff_id);
      for (const id of row.teachers?.assistant_staff_ids ?? []) staffIds.add(id);
      if (row.class_teachers?.class_teacher_id) staffIds.add(row.class_teachers.class_teacher_id);
      if (row.class_teachers?.assistant_class_teacher_id) {
        staffIds.add(row.class_teachers.assistant_class_teacher_id);
      }
    }
    const { data: staffRows } = staffIds.size
      ? await supabase
          .from('staff')
          .select('id')
          .eq('school_id', schoolId)
          .eq('status', 'active')
          .in('id', [...staffIds])
      : { data: [] };
    const knownStaff = new Set((staffRows ?? []).map((row) => row.id));

    /* ---- The rows -------------------------------------------------------- */
    let mapped = 0;
    let created = 0;
    const sectionsSeen = new Set<string>();
    let classTeachers = 0;

    for (const row of rows) {
      const names = [
        row.teachers?.primary_staff_id,
        ...(row.teachers?.assistant_staff_ids ?? []),
        row.class_teachers?.class_teacher_id,
        row.class_teachers?.assistant_class_teacher_id,
      ].filter((id): id is string => Boolean(id));

      if (names.some((id) => !knownStaff.has(id))) {
        failed.push({
          line: row.line,
          message: 'A teacher on this row is not on this school\'s active staff',
        });
        continue;
      }

      if (!classOfYear.has(row.class_id)) {
        failed.push({
          line: row.line,
          message: 'That class is not in the academic year you are looking at',
        });
        continue;
      }

      /* -- The class teachers, once per section however often it appears ---- */
      if (row.class_teachers && row.section_id && !sectionsSeen.has(row.section_id)) {
        sectionsSeen.add(row.section_id);
        const { error } = await supabase
          .from('sections')
          .update({
            class_teacher_id: row.class_teachers.class_teacher_id,
            assistant_class_teacher_id: row.class_teachers.assistant_class_teacher_id,
          })
          .eq('school_id', schoolId)
          .eq('id', row.section_id)
          .eq('class_id', row.class_id);
        if (error) failed.push({ line: row.line, message: describeError(error) });
        else classTeachers += 1;
      }

      if (!row.teachers) continue;

      /* -- The allocation, proved to be the one the row describes ----------- */
      let allocationId = row.class_subject_id;
      if (allocationId) {
        const allocation = allocationById.get(allocationId);
        if (
          !allocation ||
          allocation.class_id !== row.class_id ||
          allocation.subject_id !== row.subject_id ||
          (allocation.section_id ?? null) !== (row.section_id ?? null)
        ) {
          failed.push({
            line: row.line,
            message: 'The subject list changed while the file was being prepared',
          });
          continue;
        }
      } else {
        if (!create_missing) {
          failed.push({ line: row.line, message: 'That class does not have that subject yet' });
          continue;
        }
        // The class came out of `classOfYear`, so its session is this year's by
        // construction — there is nothing left to re-read.
        const cls = classOfYear.get(row.class_id)!;
        const { data: fresh, error: insertError } = await supabase
          .from('class_subjects')
          .insert({
            school_id: schoolId,
            academic_session_id: cls.academic_session_id,
            class_id: row.class_id,
            section_id: row.section_id,
            subject_id: row.subject_id,
          })
          .select('id')
          .single();
        if (insertError || !fresh) {
          failed.push({ line: row.line, message: describeError(insertError) });
          continue;
        }
        allocationId = fresh.id;
        created += 1;
      }

      const result = await replaceTeachers(supabase, schoolId, {
        class_subject_id: allocationId,
        primary_staff_id: row.teachers.primary_staff_id,
        assistant_staff_ids: row.teachers.assistant_staff_ids,
      });
      if (result.error) failed.push({ line: row.line, message: result.error });
      else mapped += 1;
    }

    await recordAudit({
      action: 'update',
      entityType: 'class_subject_teachers',
      entityId: session.schoolId,
      summary:
        `Subject teachers imported — ${mapped} subject(s) mapped, ${created} allocation(s) created, ` +
        `${classTeachers} class teacher(s) set, ${failed.length} row(s) refused`,
    });

    for (const path of PATHS) revalidatePath(path);
    return ok({ mapped, created, classTeachers, failed });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'importSubjectTeacherMapping' });
  }
}

/* -------------------------------------------------------------------------- */
/* Handing one person's work to another                                       */
/* -------------------------------------------------------------------------- */

/**
 * Move what one teacher holds onto a colleague — or onto nobody.
 *
 * The role is preserved rather than chosen: the person taking over leads what
 * the person leaving led and assists on what they assisted on. See
 * `transferTeacherSchema` for why that is not a setting.
 *
 * Each allocation is rewritten through `replaceTeachers`, so the unique index on
 * one primary per allocation still decides the outcome and a botched attempt
 * fails rather than half-applies. The loop is sequential for the same reason it
 * is in the import: PostgREST has no transaction to join, and a school that hits
 * a refusal on the sixth of nine subjects would rather keep the five.
 */
export async function transferTeacherAssignments(
  input: unknown,
): Promise<
  ActionResult<{
    subjects: number;
    sections: number;
    failed: { label: string; message: string }[];
  }>
> {
  try {
    const { schoolId, sessionId } = await mappingScope();
    const parsed = transferTeacherSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { from_staff_id, to_staff_id, allocation_ids, section_ids } = parsed.data;

    const stranger = await assertStaffOfSchool(supabase, schoolId, [from_staff_id, to_staff_id]);
    if (stranger) return fail(stranger);

    const scopedAllocations = await allocationsInScope(
      supabase,
      schoolId,
      sessionId,
      allocation_ids,
    );
    if (scopedAllocations.error) return fail(scopedAllocations.error);

    const scopedSections = await sectionsInScope(supabase, schoolId, sessionId, section_ids);
    if (scopedSections.error) return fail(scopedSections.error);

    const failed: { label: string; message: string }[] = [];

    /* ---- The subjects ---------------------------------------------------- */
    let subjects = 0;

    if (allocation_ids.length > 0) {
      /**
       * Read every teacher of every allocation being moved, in one query.
       *
       * Not just the outgoing person's rows: `replaceTeachers` sets the WHOLE
       * list for an allocation, so the colleagues who stay on it have to be sent
       * back unchanged or the handover would quietly clear them.
       */
      const { data: links, error: linkError } = await supabase
        .from('class_subject_teachers')
        .select('class_subject_id, staff_id, is_primary')
        .eq('school_id', schoolId)
        .in('class_subject_id', allocation_ids);
      if (linkError) return failedWith(linkError, { action: 'transferTeacherAssignments' });

      const byAllocation = new Map<string, { staff_id: string; is_primary: boolean }[]>();
      for (const link of links ?? []) {
        const list = byAllocation.get(link.class_subject_id);
        if (list) list.push(link);
        else byAllocation.set(link.class_subject_id, [link]);
      }

      /* Subject names, only so a refusal can name the row a person recognises. */
      const { data: named } = await supabase
        .from('class_subjects')
        .select('id, classes!inner(name), subjects!inner(name)')
        .eq('school_id', schoolId)
        .in('id', allocation_ids)
        .returns<{ id: string; classes: { name: string }; subjects: { name: string } }[]>();
      const labelOf = new Map(
        (named ?? []).map((row) => [row.id, `${row.classes.name} ${row.subjects.name}`]),
      );

      for (const allocationId of allocation_ids) {
        const held = byAllocation.get(allocationId) ?? [];
        const leaving = held.find((link) => link.staff_id === from_staff_id);
        // Already moved, by somebody else or by a second press of this button.
        if (!leaving) continue;

        const others = held.filter(
          (link) => link.staff_id !== from_staff_id && link.staff_id !== to_staff_id,
        );

        let primary = others.find((link) => link.is_primary)?.staff_id ?? null;
        const assistants = others.filter((link) => !link.is_primary).map((link) => link.staff_id);

        if (to_staff_id) {
          // The incoming person may already be on this row in the other role;
          // taking over the leaver's role replaces whatever they held.
          if (leaving.is_primary) primary = to_staff_id;
          else if (!assistants.includes(to_staff_id)) assistants.push(to_staff_id);
        }

        const result = await replaceTeachers(supabase, schoolId, {
          class_subject_id: allocationId,
          primary_staff_id: primary,
          assistant_staff_ids: assistants,
        });
        if (result.error) {
          failed.push({ label: labelOf.get(allocationId) ?? 'A subject', message: result.error });
        } else {
          subjects += 1;
        }
      }
    }

    /* ---- The class-teacher titles --------------------------------------- */
    let sections = 0;

    if (section_ids.length > 0) {
      const { data: rows, error: sectionError } = await supabase
        .from('sections')
        .select('id, name, class_teacher_id, assistant_class_teacher_id, classes!inner(name)')
        .eq('school_id', schoolId)
        .in('id', section_ids)
        .returns<
          {
            id: string;
            name: string;
            class_teacher_id: string | null;
            assistant_class_teacher_id: string | null;
            classes: { name: string };
          }[]
        >();
      if (sectionError) return failedWith(sectionError, { action: 'transferTeacherAssignments' });

      for (const section of rows ?? []) {
        const label = `${section.classes.name} ${section.name}`;
        const isFirst = section.class_teacher_id === from_staff_id;
        const isSecond = section.assistant_class_teacher_id === from_staff_id;
        if (!isFirst && !isSecond) continue;

        let first = section.class_teacher_id;
        let second = section.assistant_class_teacher_id;

        if (isFirst) first = to_staff_id;
        if (isSecond) second = to_staff_id;

        /**
         * One person cannot hold both titles, and a deputy for nobody is not a
         * state a section is allowed to be in — the schema refuses both, so they
         * are resolved here rather than sent to be rejected.
         */
        if (first && first === second) second = null;
        if (!first) second = null;

        const { error } = await supabase
          .from('sections')
          .update({ class_teacher_id: first, assistant_class_teacher_id: second })
          .eq('school_id', schoolId)
          .eq('id', section.id);
        if (error) failed.push({ label, message: describeError(error) });
        else sections += 1;
      }
    }

    await recordAudit({
      action: 'update',
      entityType: 'class_subject_teachers',
      entityId: from_staff_id,
      summary: to_staff_id
        ? `Teaching handed over — ${subjects} subject(s) and ${sections} class-teacher title(s) moved`
        : `Teacher taken off ${subjects} subject(s) and ${sections} class-teacher title(s)`,
    });

    for (const path of PATHS) revalidatePath(path);
    return ok({ subjects, sections, failed });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'transferTeacherAssignments' });
  }
}

/* -------------------------------------------------------------------------- */
/* The rollover                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Copy another year's subject allocations, and optionally its staffing, into the
 * year on screen.
 *
 * Nothing is overwritten. An allocation the target already has is counted as
 * skipped and left alone — including its teachers — and a section that already
 * has a class teacher keeps them. A copy is a way to fill in a blank year, and a
 * school that has already started this year's mapping by hand must be able to
 * press it without losing that work.
 *
 * Reads are batched by year and writes by kind: one insert for every allocation,
 * one for every teacher link, and one update per section that needs one. A
 * per-row loop would be simpler and would not finish — `service_role` and
 * PostgREST both cut a statement off at eight seconds, and a senior school
 * copying fourteen classes is several hundred rows.
 */
export async function copyMappingFromYear(
  input: unknown,
): Promise<ActionResult<CopyYearMappingReport>> {
  try {
    const { schoolId, sessionId, year } = await mappingScope();
    const parsed = copyYearMappingSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const { from_session_id, include_teachers, include_class_teachers, dry_run } = parsed.data;

    if (!sessionId) {
      return fail('This school has no academic session, so there is no year to copy into.');
    }
    if (from_session_id === sessionId) {
      return fail(`${year.selected?.name ?? 'That year'} is the year you are looking at.`);
    }

    const supabase = await createClient();

    /* ---- Both years' classes and sections, in one round ------------------ */
    const [classRows, sectionRows] = await Promise.all([
      supabase
        .from('classes')
        .select('id, name, academic_session_id')
        .eq('school_id', schoolId)
        .in('academic_session_id', [from_session_id, sessionId]),
      supabase
        .from('sections')
        .select('id, class_id, name, class_teacher_id, assistant_class_teacher_id, classes!inner(academic_session_id)')
        .eq('school_id', schoolId)
        .in('classes.academic_session_id', [from_session_id, sessionId])
        .returns<
          {
            id: string;
            class_id: string;
            name: string;
            class_teacher_id: string | null;
            assistant_class_teacher_id: string | null;
            classes: { academic_session_id: string | null };
          }[]
        >(),
    ]);
    if (classRows.error) return failedWith(classRows.error, { action: 'copyMappingFromYear' });
    if (sectionRows.error) return failedWith(sectionRows.error, { action: 'copyMappingFromYear' });

    const key = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

    const sourceClasses = (classRows.data ?? []).filter(
      (row) => row.academic_session_id === from_session_id,
    );
    const targetClasses = (classRows.data ?? []).filter(
      (row) => row.academic_session_id === sessionId,
    );

    if (sourceClasses.length === 0) {
      return fail('That year has no classes, so there is nothing to copy from.');
    }
    if (targetClasses.length === 0) {
      return fail(
        'The year you are looking at has no classes yet. Create them first and the copy has ' +
          'somewhere to land.',
      );
    }

    const targetClassByName = new Map(targetClasses.map((row) => [key(row.name), row]));

    /** Source class id → target class id, for the classes both years have. */
    const classPair = new Map<string, string>();
    const unmatchedClasses: string[] = [];
    for (const row of sourceClasses) {
      const match = targetClassByName.get(key(row.name));
      if (match) classPair.set(row.id, match.id);
      else unmatchedClasses.push(row.name);
    }

    const sourceNames = new Set(sourceClasses.map((row) => key(row.name)));
    const extraClasses = targetClasses
      .filter((row) => !sourceNames.has(key(row.name)))
      .map((row) => row.name);

    /* ---- Sections, matched by name inside a matched class ---------------- */
    const sectionsOf = (classId: string) =>
      (sectionRows.data ?? []).filter((row) => row.class_id === classId);

    /** Source section id → target section id. */
    const sectionPair = new Map<string, string>();
    for (const [sourceClassId, targetClassId] of classPair) {
      const targets = new Map(sectionsOf(targetClassId).map((row) => [key(row.name), row]));
      for (const source of sectionsOf(sourceClassId)) {
        const match = targets.get(key(source.name));
        if (match) sectionPair.set(source.id, match.id);
      }
    }

    /* ---- Both years' allocations ---------------------------------------- */
    const sourceClassIds = [...classPair.keys()];
    const targetClassIds = [...new Set(classPair.values())];

    const [sourceAllocations, targetAllocations] = await Promise.all([
      supabase
        .from('class_subjects')
        .select('id, class_id, section_id, subject_id, is_elective, weekly_periods, sort_order, max_marks, pass_marks')
        .eq('school_id', schoolId)
        .in('class_id', sourceClassIds.length ? sourceClassIds : ['00000000-0000-0000-0000-000000000000'])
        .order('sort_order'),
      supabase
        .from('class_subjects')
        .select('id, class_id, section_id, subject_id, sort_order')
        .eq('school_id', schoolId)
        .in('class_id', targetClassIds.length ? targetClassIds : ['00000000-0000-0000-0000-000000000000']),
    ]);
    if (sourceAllocations.error) {
      return failedWith(sourceAllocations.error, { action: 'copyMappingFromYear' });
    }
    if (targetAllocations.error) {
      return failedWith(targetAllocations.error, { action: 'copyMappingFromYear' });
    }

    const targetKey = (classId: string, sectionId: string | null, subjectId: string) =>
      `${classId}:${sectionId ?? ''}:${subjectId}`;

    const existing = new Map(
      (targetAllocations.data ?? []).map((row) => [
        targetKey(row.class_id, row.section_id, row.subject_id),
        row.id,
      ]),
    );

    /** Where new rows land in each target's printed order — after what is there. */
    const tail = new Map<string, number>();
    for (const row of targetAllocations.data ?? []) {
      const bucket = `${row.class_id}:${row.section_id ?? ''}`;
      tail.set(bucket, Math.max(tail.get(bucket) ?? 0, row.sort_order));
    }

    const wanted: {
      school_id: string;
      academic_session_id: string;
      class_id: string;
      section_id: string | null;
      subject_id: string;
      is_elective: boolean;
      weekly_periods: number;
      max_marks: number;
      pass_marks: number;
      sort_order: number;
    }[] = [];

    /** Source allocation id → the key its copy will have in the target year. */
    const copyKeyOf = new Map<string, string>();
    let skippedAllocations = 0;
    /** "Grade 6 B" — a source section the target year has not been split into. */
    const missingSections = new Set<string>();

    const sectionById = new Map((sectionRows.data ?? []).map((row) => [row.id, row]));
    const classNameById = new Map((classRows.data ?? []).map((row) => [row.id, row.name]));

    for (const row of sourceAllocations.data ?? []) {
      const targetClassId = classPair.get(row.class_id);
      if (!targetClassId) continue;

      /**
       * A section allocation needs its section to exist in the new year.
       *
       * Unmatched sections are skipped rather than folded into a whole-class row:
       * "6C does Physics with Mr Iyer" must not become "every section of 6 does
       * Physics with Mr Iyer" because the new year has no 6C yet.
       */
      let targetSectionId: string | null = null;
      if (row.section_id) {
        targetSectionId = sectionPair.get(row.section_id) ?? null;
        if (!targetSectionId) {
          const source = sectionById.get(row.section_id);
          missingSections.add(
            `${classNameById.get(row.class_id) ?? 'Class'} ${source?.name ?? '?'}`.trim(),
          );
          continue;
        }
      }

      const composite = targetKey(targetClassId, targetSectionId, row.subject_id);
      copyKeyOf.set(row.id, composite);

      if (existing.has(composite)) {
        skippedAllocations += 1;
        continue;
      }
      // The same source pair twice would be two inserts colliding on the partial
      // unique index and failing the whole batch.
      if (wanted.some((candidate) => targetKey(candidate.class_id, candidate.section_id, candidate.subject_id) === composite)) {
        continue;
      }

      const bucket = `${targetClassId}:${targetSectionId ?? ''}`;
      const next = (tail.get(bucket) ?? 0) + 1;
      tail.set(bucket, next);

      wanted.push({
        school_id: schoolId,
        academic_session_id: sessionId,
        class_id: targetClassId,
        section_id: targetSectionId,
        subject_id: row.subject_id,
        is_elective: row.is_elective,
        weekly_periods: row.weekly_periods,
        max_marks: row.max_marks,
        pass_marks: row.pass_marks,
        sort_order: next,
      });
    }

    /* ---- Who taught them ------------------------------------------------ */
    const sourceAllocationIds = (sourceAllocations.data ?? [])
      .filter((row) => copyKeyOf.has(row.id))
      .map((row) => row.id);

    const goneStaff = new Set<string>();
    let plannedLinks: { staff_id: string; is_primary: boolean; composite: string }[] = [];

    if (include_teachers && sourceAllocationIds.length > 0) {
      const [links, active] = await Promise.all([
        supabase
          .from('class_subject_teachers')
          .select('class_subject_id, staff_id, is_primary')
          .eq('school_id', schoolId)
          .in('class_subject_id', sourceAllocationIds),
        supabase
          .from('staff')
          .select('id, first_name, last_name')
          .eq('school_id', schoolId)
          .eq('status', 'active'),
      ]);
      if (links.error) return failedWith(links.error, { action: 'copyMappingFromYear' });

      const activeById = new Map(
        (active.data ?? []).map((row) => [row.id, `${row.first_name} ${row.last_name ?? ''}`.trim()]),
      );

      /* Names of people who have left, so the report can say who to re-staff. */
      const { data: everyone } = await supabase
        .from('staff')
        .select('id, first_name, last_name')
        .eq('school_id', schoolId);
      const nameById = new Map(
        (everyone ?? []).map((row) => [row.id, `${row.first_name} ${row.last_name ?? ''}`.trim()]),
      );

      for (const link of links.data ?? []) {
        const composite = copyKeyOf.get(link.class_subject_id);
        if (!composite) continue;
        // An allocation the target already had keeps the teachers it already has.
        if (existing.has(composite)) continue;
        if (!activeById.has(link.staff_id)) {
          goneStaff.add(nameById.get(link.staff_id) ?? 'A former member of staff');
          continue;
        }
        plannedLinks.push({ staff_id: link.staff_id, is_primary: link.is_primary, composite });
      }

      /**
       * One primary per allocation, decided here rather than by the index.
       *
       * The source year cannot hold two, but a copy of two source rows can land
       * on one target row when two source sections merged into one — and a second
       * `is_primary` insert would fail the whole batch rather than that row.
       */
      const claimed = new Set<string>();
      plannedLinks = plannedLinks.map((link) => {
        if (!link.is_primary) return link;
        if (claimed.has(link.composite)) return { ...link, is_primary: false };
        claimed.add(link.composite);
        return link;
      });

      // The same person twice on one allocation collides on its unique index.
      const seen = new Set<string>();
      plannedLinks = plannedLinks.filter((link) => {
        const id = `${link.composite}:${link.staff_id}`;
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });
    }

    /* ---- The class teachers --------------------------------------------- */
    const sectionUpdates: {
      id: string;
      class_teacher_id: string | null;
      assistant_class_teacher_id: string | null;
    }[] = [];
    let skippedClassTeachers = 0;

    if (include_class_teachers) {
      const sectionById = new Map((sectionRows.data ?? []).map((row) => [row.id, row]));
      const { data: active } = await supabase
        .from('staff')
        .select('id')
        .eq('school_id', schoolId)
        .eq('status', 'active');
      const activeIds = new Set((active ?? []).map((row) => row.id));

      for (const [sourceSectionId, targetSectionId] of sectionPair) {
        const source = sectionById.get(sourceSectionId);
        const target = sectionById.get(targetSectionId);
        if (!source || !target || !source.class_teacher_id) continue;
        if (target.class_teacher_id) {
          skippedClassTeachers += 1;
          continue;
        }
        if (!activeIds.has(source.class_teacher_id)) continue;

        const second =
          source.assistant_class_teacher_id && activeIds.has(source.assistant_class_teacher_id)
            ? source.assistant_class_teacher_id
            : null;

        sectionUpdates.push({
          id: targetSectionId,
          class_teacher_id: source.class_teacher_id,
          assistant_class_teacher_id: second === source.class_teacher_id ? null : second,
        });
      }
    }

    const report: CopyYearMappingReport = {
      preview: dry_run,
      matchedClasses: classPair.size,
      unmatchedClasses,
      extraClasses,
      allocations: wanted.length,
      skippedAllocations,
      missingSections: [...missingSections].sort(),
      teacherLinks: plannedLinks.length,
      goneStaff: [...goneStaff].sort(),
      classTeachers: sectionUpdates.length,
      skippedClassTeachers,
    };

    if (dry_run) return ok(report);

    if (wanted.length === 0 && plannedLinks.length === 0 && sectionUpdates.length === 0) {
      return fail(
        classPair.size === 0
          ? 'No class in that year has a class of the same name in this one, so there is nothing to copy.'
          : missingSections.size > 0
            ? `Everything copyable is already here. ${missingSections.size} allocation(s) belong to ` +
              `sections this year does not have yet — create them and try again.`
            : 'Everything in that year is already in this one. Nothing to copy.',
      );
    }

    /* ---- Write ---------------------------------------------------------- */
    if (wanted.length > 0) {
      const { data: inserted, error } = await supabase
        .from('class_subjects')
        .insert(wanted)
        .select('id, class_id, section_id, subject_id');
      if (error) return failedWith(error, { action: 'copyMappingFromYear' });

      for (const row of inserted ?? []) {
        existing.set(targetKey(row.class_id, row.section_id, row.subject_id), row.id);
      }
    }

    if (plannedLinks.length > 0) {
      const rows = plannedLinks
        .map((link) => {
          const allocationId = existing.get(link.composite);
          return allocationId
            ? {
                school_id: schoolId,
                class_subject_id: allocationId,
                staff_id: link.staff_id,
                is_primary: link.is_primary,
              }
            : null;
        })
        .filter((row): row is NonNullable<typeof row> => row !== null);

      if (rows.length > 0) {
        const { error } = await supabase.from('class_subject_teachers').insert(rows);
        if (error) return failedWith(error, { action: 'copyMappingFromYear' });
      }
      report.teacherLinks = rows.length;
    }

    for (const update of sectionUpdates) {
      const { error } = await supabase
        .from('sections')
        .update({
          class_teacher_id: update.class_teacher_id,
          assistant_class_teacher_id: update.assistant_class_teacher_id,
        })
        .eq('school_id', schoolId)
        .eq('id', update.id);
      if (error) return failedWith(error, { action: 'copyMappingFromYear' });
    }

    await recordAudit({
      action: 'create',
      entityType: 'class_subjects',
      entityId: sessionId,
      summary:
        `Mapping copied from another academic year — ${report.allocations} allocation(s), ` +
        `${report.teacherLinks} teacher assignment(s), ${report.classTeachers} class teacher(s) ` +
        `across ${report.matchedClasses} matched class(es)`,
    });

    for (const path of PATHS) revalidatePath(path);
    return ok(report);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'copyMappingFromYear' });
  }
}

/* -------------------------------------------------------------------------- */

/**
 * Make the teachers of one allocation exactly what was asked for.
 *
 * Delete-then-insert rather than a diff: the set is small, the statement is
 * obvious, and a diff would have to reason about the primary flag moving
 * between two people — which is the case that gets it wrong. The unique index
 * on one primary per allocation means a botched attempt fails rather than
 * half-applies.
 */
async function replaceTeachers(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  row: {
    class_subject_id: string;
    primary_staff_id: string | null;
    assistant_staff_ids: string[];
  },
): Promise<{ error: string | null; count: number }> {
  /**
   * `schoolId` is passed in rather than read off the allocation.
   *
   * It used to be copied from `class_subjects.school_id` of whatever row the id
   * happened to name, which made the new `class_subject_teachers` row consistent
   * with itself and said nothing about whose school it was. The callers all prove
   * the allocation is this school's and this year's first, and the column is then
   * stated from the caller's own session.
   */
  const { data: allocation } = await supabase
    .from('class_subjects')
    .select('id')
    .eq('school_id', schoolId)
    .eq('id', row.class_subject_id)
    .maybeSingle();
  if (!allocation) {
    return { error: 'That subject allocation no longer exists.', count: 0 };
  }

  const { error: clearError } = await supabase
    .from('class_subject_teachers')
    .delete()
    .eq('school_id', schoolId)
    .eq('class_subject_id', row.class_subject_id);
  if (clearError) return { error: describeError(clearError), count: 0 };

  const wanted = [
    ...(row.primary_staff_id
      ? [{ staff_id: row.primary_staff_id, is_primary: true }]
      : []),
    ...row.assistant_staff_ids.map((id) => ({ staff_id: id, is_primary: false })),
  ];

  if (wanted.length === 0) {
    // Nobody teaches it yet. The delete above already said so, and the mirror
    // trigger has cleared `class_subjects.staff_id` to match.
    return { error: null, count: 0 };
  }

  const { error: insertError } = await supabase.from('class_subject_teachers').insert(
    wanted.map((person) => ({
      school_id: schoolId,
      class_subject_id: row.class_subject_id,
      staff_id: person.staff_id,
      is_primary: person.is_primary,
    })),
  );
  if (insertError) return { error: describeError(insertError), count: 0 };

  return { error: null, count: wanted.length };
}
