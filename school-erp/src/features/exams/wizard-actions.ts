'use server';

import { revalidatePath } from 'next/cache';

import {
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import {
  examWizardSchema,
  wizardGradeScaleSchema,
  wizardNewSubjectSchema,
} from '@/features/exams/wizard-schema';

/**
 * The exam wizard's three writes.
 *
 * Everything else the wizard does is reading — classes, the subjects a class
 * takes, the grading scales on offer. Only these three change anything, and all
 * are deliberately coarse: one builds the entire assessment, one adds a subject
 * to the school's list, one adds a grading scale to it. Fine-grained saves
 * belong to the setup screen, which edits an exam that already exists.
 *
 * The last two write MASTERS, not wizard rows. A subject typed in step 3 and a
 * scale drawn in step 2 are the school's own, available to the next assessment
 * and on the Settings screens — which is the whole reason they are worth the
 * detour, and the reason they are not part of the build payload.
 */

const PATHS = ['/exams', '/exams/masters', '/settings/exams'];

/* -------------------------------------------------------------------------- */
/* Building the assessment                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Create the exam, its subjects and their columns — all of it, or none.
 *
 * ── Why the whole tree goes to the database as one payload ────────────────
 * The obvious implementation inserts the exam, reads back its id, inserts the
 * subject maps, reads those back, then inserts the activities. Three round
 * trips, three transactions, and two places to stop half way — leaving an exam
 * whose subjects are missing their columns. The setup screen renders that
 * without complaint, so the school finds out when a teacher opens the entry
 * grid and there is nothing to key into.
 *
 * `exam_build_from_wizard` (0321) does the four levels in one transaction. It
 * is invoker-security, so the tenant policies still apply and the school is
 * read from the session rather than sent from here.
 */
export async function buildExamFromWizard(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    await requirePage('exams', 'edit');
    const parsed = examWizardSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const year = await getAcademicYear();
    if (!year.selected) return fail('Create an academic session first.');

    /**
     * The same allocation cannot be examined twice in one exam — the unique
     * index on (exam_id, class_subject_id) says so, and a 23505 raised from
     * inside the loop names neither the subject nor the class. Caught here,
     * where the duplicate can be described.
     */
    const seen = new Set<string>();
    for (const klass of parsed.data.classes) {
      for (const subject of klass.subjects) {
        if (seen.has(subject.class_subject_id)) {
          return fail('The same subject is listed twice in this assessment.');
        }
        seen.add(subject.class_subject_id);
      }
    }

    const supabase = await createClient();
    const { data, error } = await supabase.rpc('exam_build_from_wizard', {
      p_payload: {
        basics: { ...parsed.data.basics, academic_session_id: year.selected.id },
        classes: parsed.data.classes,
        remark_types: parsed.data.remark_types,
        open_for_marks: parsed.data.open_for_marks,
      },
    });

    if (error) {
      if (error.code === '23505') {
        return fail('An exam with that name already exists this session.', {
          name: ['Already used this session'],
        });
      }
      return failed(error, { action: 'buildExamFromWizard' });
    }

    const columns = parsed.data.classes.reduce(
      (total, klass) =>
        total + klass.subjects.reduce((sum, subject) => sum + subject.columns.length, 0),
      0,
    );

    await recordAudit({
      action: 'create',
      entityType: 'exam',
      entityId: data,
      summary: `${parsed.data.basics.name} built through the wizard — ${seen.size} subject${
        seen.size === 1 ? '' : 's'
      } across ${parsed.data.classes.length} class${
        parsed.data.classes.length === 1 ? '' : 'es'
      }, ${columns} column${columns === 1 ? '' : 's'}`,
    });

    for (const path of PATHS) revalidatePath(path);
    return ok({ id: data });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'buildExamFromWizard' });
  }
}

/* -------------------------------------------------------------------------- */
/* Adding a subject without leaving the wizard                                */
/* -------------------------------------------------------------------------- */

/**
 * Create a subject and allocate it to the class, from inside step 2.
 *
 * ── Why this writes the school's real subject list ────────────────────────
 * A school setting up an exam always finds one subject nobody had entered yet,
 * and the honest answer — "open Settings, add it, map it to the class, come
 * back" — loses the wizard's state and takes three screens. So the wizard adds
 * it here.
 *
 * What it must NOT do is keep a private copy. 0126 removed this module's
 * parallel subject master precisely so that a subject means the same thing on
 * a timetable, in an exam and on a report card. This writes `subjects` and
 * `class_subjects` — the same two rows the Subjects screen writes — which is
 * why the new subject turns up there afterwards.
 *
 * ── Why an existing subject is reused rather than refused ─────────────────
 * "Computer Science" typed here when it already exists school-wide is not a
 * mistake to reject; it means the class does not take it yet. The subject is
 * matched by name and only the allocation is created. Refusing would send
 * somebody to Settings to do exactly that, which is the trip this exists to
 * save.
 */
export async function addSubjectFromWizard(
  input: unknown,
): Promise<ActionResult<{ classSubjectId: string; subjectId: string; reused: boolean }>> {
  try {
    const session = await requirePage('exams', 'edit');

    /**
     * Adding to the school's subject list is a Settings act, so it needs the
     * Settings permission too — the wizard is a convenient door to it, not a
     * way around it.
     */
    await requirePage('subjects', 'edit');

    const parsed = wizardNewSubjectSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const year = await getAcademicYear();
    if (!year.selected) return fail('Create an academic session first.');

    const supabase = await createClient();
    const name = parsed.data.name;

    const { data: existing } = await supabase
      .from('subjects')
      .select('id, name')
      .eq('school_id', session.schoolId)
      .ilike('name', name)
      .maybeSingle();

    let subjectId = existing?.id ?? null;
    const reused = subjectId !== null;

    if (!subjectId) {
      const { data: created, error } = await supabase
        .from('subjects')
        .insert({
          school_id: session.schoolId,
          name,
          code: parsed.data.code || null,
          subject_type: parsed.data.subject_type,
          /**
           * A co-scholastic or non-scholastic subject is graded but kept out
           * of the percentage — `is_graded` has meant exactly that since 0015,
           * and `importSubjects` seeds `counts_to_total` from it. Deriving it
           * from the type is what makes the next step default correctly
           * instead of quietly adding Art to the aggregate.
           *
           * The derivation is the FALLBACK now, not the rule. A caller that
           * asks the question — the build step does, off the same field list
           * Settings uses — has a real answer, and a school that wants a
           * language kept out of the aggregate can only say so by being asked.
           */
          is_graded:
            parsed.data.is_graded ??
            (parsed.data.subject_type !== 'co_scholastic' &&
              parsed.data.subject_type !== 'non_scholastic'),
          ...(parsed.data.is_active === undefined
            ? {}
            : { is_active: parsed.data.is_active }),
          ...(parsed.data.sort_order === undefined
            ? {}
            : { sort_order: parsed.data.sort_order }),
        })
        .select('id')
        .single();

      if (error) {
        return error.code === '23505'
          ? fail('A subject with that name or code already exists.', {
              name: ['Already in the subject list'],
            })
          : failed(error, { action: 'addSubjectFromWizard' });
      }
      subjectId = created.id;
    }

    /**
     * Already taught by this class? Then the allocation IS the answer.
     *
     * The section is matched rather than ignored: a whole-class allocation and
     * a section-specific one are different rows that mean different things, and
     * `.eq()` never matches a NULL — so a whole-class allocation has to be
     * looked for with `.is()` or the lookup misses it and inserts a duplicate.
     */
    const query = supabase
      .from('class_subjects')
      .select('id')
      .eq('class_id', parsed.data.class_id)
      .eq('subject_id', subjectId)
      .eq('academic_session_id', year.selected.id);

    const { data: allocation } = await (parsed.data.section_id
      ? query.eq('section_id', parsed.data.section_id)
      : query.is('section_id', null)
    ).maybeSingle();

    if (allocation) {
      return ok({ classSubjectId: allocation.id, subjectId, reused: true });
    }

    const { data: mapped, error: mapError } = await supabase
      .from('class_subjects')
      .insert({
        school_id: session.schoolId,
        academic_session_id: year.selected.id,
        class_id: parsed.data.class_id,
        subject_id: subjectId,
        section_id: parsed.data.section_id || null,
        is_elective: parsed.data.is_elective,
      })
      .select('id')
      .single();

    if (mapError) return failed(mapError, { action: 'addSubjectFromWizard' });

    await recordAudit({
      action: 'create',
      entityType: 'class_subject',
      entityId: mapped.id,
      summary: `${name} added to the class from the exam wizard`,
    });

    // The Subjects screens must show it immediately — that is the promise.
    revalidatePath('/settings/subjects');
    revalidatePath('/settings/class-subjects');
    for (const path of PATHS) revalidatePath(path);

    return ok({ classSubjectId: mapped.id, subjectId, reused });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'addSubjectFromWizard' });
  }
}

/* -------------------------------------------------------------------------- */
/* Drawing a grading scale without leaving the wizard                         */
/* -------------------------------------------------------------------------- */

/**
 * Create a named grading scale and its bands, from inside step 2.
 *
 * ── Why this is not `saveGradeScale` ──────────────────────────────────────
 * That action REPLACES the bands of a scale it is handed, and falls back to the
 * school's default when handed nothing. Called from a wizard with no scale in
 * hand it would therefore overwrite the school's existing default scale — every
 * report card already printed against it silently re-graded — which is the
 * opposite of "save this one for next time".
 *
 * So this only ever creates. There is no id to pass in and no path here that
 * touches a scale that already exists, apart from standing down the previous
 * default when this one is asked to take over.
 *
 * ── Why the bands are written after the scale rather than with it ─────────
 * 0192 put a shape guard on `grade_bands` that reads `scale_kind` off the
 * parent row on every insert. The parent has to exist, and exist with the right
 * kind, before a band can be checked against it — so the two writes are
 * ordered, and a failure on the second leaves an empty scale rather than a
 * mis-shaped one. An empty scale is visible and re-editable on the settings
 * screen; a scale full of bands that disagree with its kind is neither.
 */
export async function createGradeScaleFromWizard(
  input: unknown,
): Promise<ActionResult<{ id: string; name: string; bands: number }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = wizardGradeScaleSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const ordinal = parsed.data.scale_kind === 'ordinal';

    /**
     * A percentage scale is ordered by its ranges; a list scale is ordered the
     * way the school typed it, because "Excellent, Good, Needs work" is a
     * sequence somebody chose and there is no number to sort it by (0192).
     */
    const sorted = ordinal
      ? [...parsed.data.bands]
      : [...parsed.data.bands].sort((a, b) => (b.min_percent ?? 0) - (a.min_percent ?? 0));

    // Refused rather than saved and explained later: a scale that grades 87% as
    // both B and B+ produces two different report cards for one child depending
    // on which screen printed it.
    if (!ordinal) {
      for (let index = 1; index < sorted.length; index += 1) {
        if ((sorted[index].max_percent ?? 0) >= (sorted[index - 1].min_percent ?? 0)) {
          return fail(
            `${sorted[index].grade} and ${sorted[index - 1].grade} overlap. A percentage must fall in exactly one band.`,
          );
        }
      }
    }

    const supabase = await createClient();

    /**
     * Stand the old default down FIRST.
     *
     * `uq_grade_scales_one_default` is a partial unique index, so inserting a
     * second default is a 23505 — and the error names an index, not a scale.
     * Clearing it first turns the race into an ordinary update and means the
     * only way to end with no default at all is for the insert below to fail,
     * which rolls nothing back but leaves the school exactly one click from
     * fixing it on the settings screen.
     */
    if (parsed.data.make_default) {
      const { error: standDown } = await supabase
        .from('grade_scales')
        .update({ is_default: false })
        .eq('school_id', session.schoolId)
        .eq('is_default', true);
      if (standDown) return failed(standDown, { action: 'createGradeScaleFromWizard' });
    }

    const { data: scale, error: scaleError } = await supabase
      .from('grade_scales')
      .insert({
        school_id: session.schoolId,
        name: parsed.data.name,
        description: parsed.data.description || null,
        scale_kind: parsed.data.scale_kind,
        is_default: parsed.data.make_default,
        is_active: true,
      })
      .select('id, name')
      .single();

    if (scaleError) {
      return scaleError.code === '23505'
        ? fail('A grading scale with that name already exists.', {
            name: ['Already used — pick another name'],
          })
        : failed(scaleError, { action: 'createGradeScaleFromWizard' });
    }

    const { error: bandError } = await supabase.from('grade_bands').insert(
      sorted.map((band, index) => ({
        school_id: session.schoolId,
        scale_id: scale.id,
        grade: band.grade,
        min_percent: band.min_percent,
        max_percent: band.max_percent,
        grade_point: band.grade_point ?? null,
        remark: band.remark || null,
        is_pass: band.is_pass,
        description: band.description || null,
        color: band.color || null,
        sort_order: index,
      })),
    );
    if (bandError) return failed(bandError, { action: 'createGradeScaleFromWizard' });

    await recordAudit({
      action: 'create',
      entityType: 'grade_scale',
      entityId: scale.id,
      summary: `${scale.name} drawn in the exam wizard — ${sorted.length} band${
        sorted.length === 1 ? '' : 's'
      }${parsed.data.make_default ? ', made the school default' : ''}`,
    });

    // It is a master now, so the screens that list masters must say so.
    revalidatePath('/settings/exams');
    for (const path of PATHS) revalidatePath(path);

    return ok({ id: scale.id, name: scale.name, bands: sorted.length });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createGradeScaleFromWizard' });
  }
}
