'use server';

import { revalidatePath } from 'next/cache';

import {
  examSchema,
  examStatusSchema,
  gradeScaleSchema,
  saveMarksSchema,
} from '@/features/exams/schema';
import {
  loadGradeKey,
  loadReportCards,
  loadReportTemplate,
  reportCardsHtml,
  reportCardValues,
  templateWantsTerms,
  templateWantsAssessments,
  templateWantsAttendance,
} from '@/features/exams/report-card-print';
import { parseGeneralSettings } from '@/features/fees/fee-policy';
import {
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { getAcademicYear, readOnlyMessage } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';
import { inFeeYear } from '@/features/fees/year-scope';

/* -------------------------------------------------------------------------- */
/* The exam                                                                   */
/* -------------------------------------------------------------------------- */

export async function saveExam(
  input: unknown,
  examId?: string,
): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = examSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const year = await getAcademicYear();
    if (!year.selected) return fail('Create an academic session first.');

    const supabase = await createClient();
    const values = {
      name: parsed.data.name,
      code: parsed.data.code || null,
      starts_on: parsed.data.starts_on || null,
      ends_on: parsed.data.ends_on || null,
      weightage: parsed.data.weightage,
      /* Spread rather than assigned, because "the form did not ask" and "the
         form asked and the answer is none" are different writes here. A term
         omitted is filled by the trigger; a term written as null fails the
         not-null constraint 0104 added. */
      ...(parsed.data.term_id ? { term_id: parsed.data.term_id } : {}),
      ...(parsed.data.assessment_type ? { assessment_type: parsed.data.assessment_type } : {}),
    };

    if (examId) {
      const { error } = await supabase.from('exams').update(values).eq('id', examId);
      if (error) return failed(error, { action: 'saveExam' });
      revalidatePath('/exams');
      return ok({ id: examId });
    }

    const { data, error } = await supabase
      .from('exams')
      .insert({
        ...values,
        school_id: session.schoolId,
        academic_session_id: year.selected.id,
        created_by: session.userId,
      })
      .select('id')
      .single();

    if (error) {
      if (error.code === '23505') return fail('An exam with that name already exists this session.');
      return failed(error, { action: 'saveExam' });
    }

    revalidatePath('/exams');
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveExam' });
  }
}

/**
 * Move an exam between draft, open, locked and published.
 *
 * Locking and publishing need `approve`, not `edit`: a teacher who enters marks
 * is not thereby entitled to declare them final or to release them to parents.
 * Re-opening a locked exam is the same grant, because it is the act that lets
 * a checked number move again.
 */
export async function setExamStatus(input: unknown): Promise<ActionResult<{ status: string }>> {
  try {
    /*
      ── Why `view` and not `edit` ──────────────────────────────────────────
      This function's own heading says "Locking and publishing need `approve`,
      not `edit`", and then demanded `edit` before reading a word of the
      payload. Every transition it accepts — draft→open, open→locked,
      locked→published and the two re-opens — is caught by the `approve` test
      below, so `edit` was never the gate for any of them; it was an extra one
      nobody meant.

      It was not harmless. `/exams` draws the stage button and the re-open menu
      item on `canApprove` alone, which is what this function documents, so an
      examination officer configured the way the product describes — view and
      approve, no edit — was shown every stage control on the list and refused
      by every one of them. The same shape as 0560, one screen along.
    */
    const session = await requirePage('exams');
    const parsed = examStatusSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const closing = parsed.data.status === 'locked' || parsed.data.status === 'published';
    const { canApprove } = await import('@/lib/auth/permissions');
    const mayApprove = canApprove(
      { role: session.role, permissions: session.permissions },
      'exams',
    );

    // Re-opening is as consequential as locking: it lets checked marks move.
    if ((closing || parsed.data.status === 'open') && !mayApprove) {
      return fail('You do not have permission to open, lock or publish an exam.');
    }

    /*
      ── The year lock, said here because `requirePage` no longer says it ─────
      `requirePage` consults `isYearLockedPage` ONLY when the mode is `edit`
      (auth/session.ts), and `exams` is in that set so that "a report card
      already sent home cannot be quietly re-keyed from a session nobody is
      teaching any more". Dropping to `view` above to stop refusing approvers
      therefore took the historical-year check out with it — and `canApprove`
      is a pure matrix read, so every stage button renders on a past year and
      would have SUCCEEDED. Restored explicitly, the way every other action
      that needs it does.
    */
    const year = await getAcademicYear();
    if (year.isHistorical) return fail(readOnlyMessage(year));

    const supabase = await createClient();
    const { data, error } = await supabase
      .from('exams')
      .update({
        status: parsed.data.status,
        published_on:
          parsed.data.status === 'published' ? new Date().toISOString().slice(0, 10) : null,
      })
      .eq('id', parsed.data.id)
      .select('id, status')
      .maybeSingle();

    if (error) return failed(error, { action: 'setExamStatus' });
    if (!data) return fail('That exam no longer exists.');

    revalidatePath('/exams');
    revalidatePath(`/exams/${data.id}`);
    return ok({ status: data.status });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'setExamStatus' });
  }
}

/* -------------------------------------------------------------------------- */
/* Marks                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Save a whole class's marks for one subject.
 *
 * ── Why the max is read here and written onto every row ────────────────────
 * `class_subjects.max_marks` is what the paper is out of TODAY. Copying it onto
 * each mark at entry is what stops a change next year rewriting this year's
 * report cards — see 0071. It is read once for the class rather than per
 * student, because forty rows of one subject are all out of the same total.
 *
 * ── Why an empty box is not a zero ─────────────────────────────────────────
 * A blank is "not keyed in yet", which is most of a register most of the time.
 * Saving it as 0 would fail every child whose subject the teacher has not
 * reached. Blanks are skipped; clearing a mark that was already saved deletes
 * that row instead.
 */
export async function saveMarks(
  input: unknown,
): Promise<ActionResult<{ saved: number; cleared: number }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = saveMarksSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const { data: exam } = await supabase
      .from('exams')
      .select('id, status')
      .eq('id', parsed.data.exam_id)
      .maybeSingle();

    if (!exam) return fail('That exam no longer exists.');
    if (exam.status === 'draft') {
      return fail('This exam has not been opened for marks entry yet.');
    }
    // The database refuses this too; saying it here turns a constraint message
    // into a sentence the teacher can act on.
    if (exam.status === 'locked' || exam.status === 'published') {
      return fail(`Marks are ${exam.status} and cannot be changed. Re-open the exam first.`);
    }

    const { data: subject } = await supabase
      .from('class_subjects')
      .select('id, class_id, section_id, max_marks, pass_marks')
      .eq('id', parsed.data.class_subject_id)
      .maybeSingle();

    /**
     * Nothing came back — and there are two very different reasons why.
     *
     * `class_subjects` is gated on the `subjects` key, not on `exams`. A
     * teacher holding `exams` edit but not `subjects` view reads NOTHING here,
     * and RLS reports that as an empty result rather than as a refusal. Until
     * 0482 no seeded role held `subjects` at all, so this was the common case
     * and every teacher met it.
     *
     * Saying "that subject is no longer allocated" to somebody who simply may
     * not look sends the school to re-map subjects that were never unmapped —
     * a description of the timetable, for a problem with the role. So the
     * grant is checked before the data is blamed.
     */
    if (!subject) {
      if (!can({ role: session.role, permissions: session.permissions }, 'subjects')) {
        return fail(
          'You do not have permission to see which subjects this class takes, so marks cannot ' +
            'be saved. Ask an administrator to give your role the Subjects screen (view is enough).',
        );
      }
      return fail('That subject is no longer allocated to this class.');
    }

    const keyed = parsed.data.rows.filter((row) => row.is_absent || row.marks !== null);
    const blank = parsed.data.rows.filter((row) => !row.is_absent && row.marks === null);

    const over = keyed.find(
      (row) => row.marks !== null && row.marks > Number(subject.max_marks),
    );
    if (over) {
      return fail(
        `A mark of ${over.marks} is above the ${subject.max_marks} this paper is out of.`,
      );
    }

    if (keyed.length > 0) {
      const { error } = await supabase.from('exam_marks').upsert(
        keyed.map((row) => ({
          school_id: session.schoolId,
          exam_id: parsed.data.exam_id,
          student_id: row.student_id,
          class_subject_id: parsed.data.class_subject_id,
          class_id: subject.class_id,
          section_id: subject.section_id,
          max_marks: Number(subject.max_marks),
          pass_marks: subject.pass_marks === null ? null : Number(subject.pass_marks),
          marks_obtained: row.is_absent ? null : row.marks,
          is_absent: row.is_absent,
          entered_by: session.userId,
        })),
        { onConflict: 'exam_id,student_id,class_subject_id' },
      );

      if (error) return failed(error, { action: 'saveMarks' });
    }

    // A box cleared on screen is a mark withdrawn, not a zero.
    let cleared = 0;
    if (blank.length > 0) {
      const { data: removed, error } = await supabase
        .from('exam_marks')
        .delete()
        .eq('exam_id', parsed.data.exam_id)
        .eq('class_subject_id', parsed.data.class_subject_id)
        .in(
          'student_id',
          blank.map((row) => row.student_id),
        )
        .select('id');

      if (error) return failed(error, { action: 'saveMarks' });
      cleared = removed?.length ?? 0;
    }

    revalidatePath(`/exams/${parsed.data.exam_id}`);
    return ok({ saved: keyed.length, cleared });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveMarks' });
  }
}

/* -------------------------------------------------------------------------- */
/* The grade scale                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Replace the whole scale.
 *
 * A grade scale is only meaningful whole: saving 90–100 A before deleting the
 * old 85–100 A+ would leave a percentage sitting in two bands at once, and
 * `grade_for` would answer with whichever the index reached first.
 */
/**
 * ── Why this takes a scale id ──────────────────────────────────────────────
 * 0104 turned the school's single set of bands into one scale among several.
 * The id is optional so every existing caller keeps meaning "the school's
 * default scale", which is what it meant when there was only one — but the
 * delete below MUST be keyed on the scale rather than the school, or saving the
 * co-scholastic scale would silently wipe the scholastic one.
 */
export async function saveGradeScale(
  input: unknown,
  scaleId?: string,
): Promise<ActionResult<{ bands: number }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = gradeScaleSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const ordinal = parsed.data.scale_kind === 'ordinal';

    /**
     * A percentage scale is ordered by its ranges; an ordinal one is ordered
     * the way the school typed it, because "Excellent, Good, Needs work" is a
     * sequence somebody chose and there is no number to sort it by (0192).
     */
    const sorted = ordinal
      ? [...parsed.data.bands]
      : [...parsed.data.bands].sort((a, b) => (b.min_percent ?? 0) - (a.min_percent ?? 0));

    // Overlaps are refused rather than saved and explained later: a scale that
    // grades 87% as both B and B+ produces two different report cards for one
    // child depending on which screen printed it. An ordinal scale has no
    // ranges to overlap.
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

    // Resolve the target scale before touching anything. A school whose bands
    // predate scales has a "Default Scale" from 0104's backfill; a school with
    // no bands at all has nothing yet, so one is made here.
    let targetScale = scaleId ?? null;
    if (!targetScale) {
      const { data: existing } = await supabase
        .from('grade_scales')
        .select('id')
        .eq('school_id', session.schoolId)
        .eq('is_default', true)
        .maybeSingle();
      targetScale = existing?.id ?? null;
    }
    if (!targetScale) {
      const { data: made, error: makeError } = await supabase
        .from('grade_scales')
        .insert({
          school_id: session.schoolId,
          name: 'Default Scale',
          scale_kind: parsed.data.scale_kind,
          is_default: true,
        })
        .select('id')
        .single();
      if (makeError) return failed(makeError, { action: 'saveGradeScale' });
      targetScale = made.id;
    }

    /**
     * The kind is written BEFORE the bands, because 0192's shape guard reads it
     * off the scale on every band insert. Saving a scale being converted from
     * percentage to list in the other order would have every new band checked
     * against the kind it is being converted away from.
     */
    const { error: kindError } = await supabase
      .from('grade_scales')
      .update({
        scale_kind: parsed.data.scale_kind,
        /*
          0573. Written in the same statement as the kind, and for the same
          reason it rides on this payload at all: rounding decides which band a
          mark lands in, so the boundaries and the rule that moves marks across
          them are saved as one act. Null restores "follow the result rule".

          The decimals are dropped with the mode rather than kept, so a scale
          handed back to the result rule cannot leave a stale half of its own
          answer behind for the CHECK constraint to trip over later.
        */
        round_mode: parsed.data.round_mode,
        round_decimals: parsed.data.round_mode === null ? null : parsed.data.round_decimals,
      })
      .eq('id', targetScale);
    if (kindError) return failed(kindError, { action: 'saveGradeScale' });

    const { error: cleared } = await supabase
      .from('grade_bands')
      .delete()
      .eq('scale_id', targetScale);
    if (cleared) return failed(cleared, { action: 'saveGradeScale' });

    if (sorted.length > 0) {
      const { error } = await supabase.from('grade_bands').insert(
        sorted.map((band, index) => ({
          school_id: session.schoolId,
          scale_id: targetScale,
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
      if (error) return failed(error, { action: 'saveGradeScale' });
    }

    // Both screens that read a scale's rounding: its own page, and the result
    // rules page whose rounding panel is now the fallback this may override.
    revalidatePath('/settings/exams');
    revalidatePath('/exams/masters');
    return ok({ bands: sorted.length });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveGradeScale' });
  }
}

/* -------------------------------------------------------------------------- */
/* Report cards                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Print report cards for one exam and one class-section.
 *
 * ── Why a published exam is required ───────────────────────────────────────
 * A report card is the school telling a family a result. Printing one from an
 * exam still open for entry hands out a number a teacher may change that
 * afternoon, and the parent has the paper. So the exam must be at least locked
 * — its marks frozen — and a published exam is the ordinary case.
 *
 * ── Why the whole section is loaded even for one card ──────────────────────
 * Rank has no meaning without the population it is a rank within. Printing one
 * child still needs the section's marks to say they came fourth, so the loader
 * builds the group and the caller takes the slice it wants.
 */
export async function printReportCards(input: {
  examId: string;
  classId: string;
  sectionId?: string | null;
  studentIds?: string[];
}): Promise<ActionResult<{ html: string; title: string; count: number }>> {
  try {
    const session = await requirePage('exams', 'print');
    const supabase = await createClient();

    const { data: exam } = await supabase
      .from('exams')
      .select('id, name, status, academic_session_id')
      .eq('id', input.examId)
      .maybeSingle();

    if (!exam) return fail('That exam no longer exists.');
    if (exam.status === 'draft' || exam.status === 'open') {
      return fail(
        'Marks are still being entered. Close entry on this exam before issuing report cards.',
      );
    }

    // Resolved before anything is computed: a school with no design should be
    // told in one sentence rather than after a class has been aggregated.
    const template = await loadReportTemplate(input.examId, input.classId);
    if (!template) {
      return fail(
        'No report card has been designed yet. Design one under Settings → Report Card.',
      );
    }

    const [{ data: school }, { data: academicSession }, { data: settings }] = await Promise.all([
      supabase
        .from('schools')
        .select('name, address, phone, email, board, logo_url, website')
        .limit(1)
        .maybeSingle(),
      supabase
        .from('academic_sessions')
        .select('name')
        .eq('id', exam.academic_session_id)
        .maybeSingle(),
      inFeeYear(supabase.from('fee_settings').select('options'), exam.academic_session_id).maybeSingle(),
    ]);

    const general = parseGeneralSettings(settings?.options);

    const all = await loadReportCards(exam.id, input.classId, input.sectionId ?? null, {
      // Only the schools whose card charts the year pay for reading it.
      withTerms: templateWantsTerms(template.html),
    withAssessments: templateWantsAssessments(template.html),
      withAttendance: templateWantsAttendance(template.html),
    });
    const wanted =
      input.studentIds && input.studentIds.length > 0
        ? all.filter((card) => input.studentIds!.includes(card.studentId))
        : all;

    // A child with no marks at all has nothing to report. Printing an empty
    // card over the school's name says they scored nothing, which is different.
    const printable = wanted.filter((card) => card.lines.length > 0);
    if (printable.length === 0) {
      return fail('No marks have been entered for this class in this exam.');
    }

    const context = {
      schoolName: school?.name ?? 'School',
      schoolAddress: school?.address ?? '',
      schoolPhone: school?.phone ?? '',
      schoolEmail: school?.email ?? '',
      schoolBoard: school?.board ?? '',
      schoolLogo: school?.logo_url ?? '',
      schoolWebsite: school?.website ?? '',
      examName: exam.name,
      examId: exam.id,
      sessionName: academicSession?.name ?? '',
      signatoryName: general.signatory_name,
      signatoryRole: general.signatory_role,
      gradeKey: await loadGradeKey(),
      // §3.2 / §5.3 — what this particular design chooses to show.
      showMarks: template.show_marks ?? true,
      showGrade: template.show_grade ?? true,
      showRank: template.show_rank ?? true,
      showResult: template.show_result ?? true,
    };

    /*
     * The term's combined columns — 0346's groups — arrive on the card:
     * `loadReportCards` loads them for every path that builds one, because
     * leaving it to the caller meant two of the five did not and printed the
     * columns ruled and empty.
     */
    const rendered = printable.map((card) => reportCardValues(card, context));
    const title =
      printable.length === 1
        ? `${exam.name} — ${printable[0].studentName}`
        : `${exam.name} — ${printable.length} report cards`;

    void session;
    return ok(reportCardsHtml(rendered, template, title));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'printReportCards' });
  }
}
