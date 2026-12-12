'use server';

import { z } from 'zod';

import {
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import {
  loadGradeKey,
  loadReportCards,
  reportCardValues,
} from '@/features/exams/report-card-print';
import { parseGeneralSettings } from '@/features/fees/fee-policy';
import type { RowGroups } from '@/features/templates/merge';
import { can } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { inFeeYear } from '@/features/fees/year-scope';

/**
 * Previewing a report card design against a REAL class.
 *
 * ── Why the generic sample is not enough ──────────────────────────────────
 * The designer's default preview lists English, Mathematics, Environmental
 * Awareness and so on. It proves the row repeats, and that is all it proves.
 * The questions a school is actually answering at this screen are:
 *
 *   * do MY subject names fit the first column, or does "Second Language —
 *     Hindi" wrap onto two lines and push the card over the page?
 *   * are there eleven rows or five?
 *   * is this subject out of 50 while the rest are out of 100?
 *
 * None of those can be answered by a sample list, and all of them are decided
 * by the school's own setup. So the preview can be pointed at a real class of a
 * real assessment and draw the rows from what that class is genuinely examined
 * in — same names, same count, same maxima.
 *
 * ── Why the MARKS are still invented ──────────────────────────────────────
 * Deliberately. Putting a real child's real marks on a design surface would
 * mean a screen full of one identifiable student's results, shown to whoever
 * edits templates, for a layout decision that does not need them. The numbers
 * are illustrative; everything that affects the LAYOUT is real.
 */

const previewSchema = z.object({
  exam_id: z.uuid(),
  class_id: z.uuid(),
});

export interface PreviewSample {
  lines: Record<string, string>[];
  /** Overrides for the document-wide tokens, so the head reads truthfully. */
  values: Record<string, string>;
}

export async function loadReportCardPreview(
  input: unknown,
): Promise<ActionResult<PreviewSample>> {
  try {
    // The template grant, not the exam one: this is a designer's tool, and it
    // reveals nothing about a child — only what the class is examined in.
    await requirePage('admission_forms');

    const parsed = previewSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const { data: exam } = await supabase
      .from('exams')
      .select('id, name')
      .eq('id', parsed.data.exam_id)
      .maybeSingle();

    if (!exam) return fail('That assessment no longer exists.');

    const { data: maps } = await supabase
      .from('exam_subject_maps')
      .select('id, class_subject_id, counts_to_total, entry_mode, sort_order')
      .eq('exam_id', parsed.data.exam_id)
      .eq('class_id', parsed.data.class_id)
      .order('sort_order');

    const mapRows = maps ?? [];
    if (mapRows.length === 0) {
      return fail('That class is not examined in any subject in this assessment yet.');
    }

    const [{ data: allocations }, { data: activities }, { data: klass }] = await Promise.all([
      supabase
        .from('class_subjects')
        .select('id, subject_id')
        .in('id', mapRows.map((row) => row.class_subject_id)),
      supabase
        .from('exam_activities')
        .select('subject_map_id, max_marks, converts_to, calc_included, entry_mode')
        .in('subject_map_id', mapRows.map((row) => row.id)),
      supabase.from('classes').select('name').eq('id', parsed.data.class_id).maybeSingle(),
    ]);

    const subjectIds = (allocations ?? []).map((row) => row.subject_id);
    const { data: subjects } = subjectIds.length
      ? await supabase.from('subjects').select('id, name').in('id', subjectIds)
      : { data: [] };

    const nameOfSubject = new Map((subjects ?? []).map((row) => [row.id, row.name]));
    const subjectOfAllocation = new Map(
      (allocations ?? []).map((row) => [row.id, row.subject_id]),
    );

    /**
     * What each subject is out of — the same arithmetic the wizard shows.
     *
     * A converted column contributes what it CONVERTS TO, not what it is
     * written out of: a paper out of 40 that counts as 100 puts 100 here. That
     * is the number the card prints in its Max column, so a preview that used
     * the raw maximum would size the column against a figure the card never
     * shows.
     */
    const outOf = new Map<string, number>();
    for (const activity of activities ?? []) {
      if (!activity.calc_included) continue;
      if (activity.entry_mode === 'grade' || activity.entry_mode === 'rating') continue;
      const part = Number(activity.converts_to ?? activity.max_marks) || 0;
      outOf.set(activity.subject_map_id, (outOf.get(activity.subject_map_id) ?? 0) + part);
    }

    /**
     * Illustrative marks — a fixed pattern rather than random ones.
     *
     * Fixed so the preview does not reshuffle every keystroke while somebody is
     * dragging a column about, and so two people looking at the same design see
     * the same thing. The fourth subject is absent on purpose: `AB` in a marks
     * column and a dash in the grade is the case that breaks a narrow layout,
     * and it is invisible in a preview where every child sat every paper.
     */
    const share = [0.88, 0.74, 0.91, null, 0.86, 0.79, 0.93, 0.71, 0.84, 0.9, 0.77];

    let total = 0;
    let totalOutOf = 0;

    const lines = mapRows.map((row, index) => {
      const subjectId = subjectOfAllocation.get(row.class_subject_id);
      const name = (subjectId && nameOfSubject.get(subjectId)) || 'Subject';
      const max = outOf.get(row.id) ?? 0;

      const graded = row.entry_mode === 'grade' || row.entry_mode === 'rating';
      const fraction = share[index % share.length];
      const absent = fraction === null && !graded;
      const obtained = absent || graded ? null : Math.round(max * (fraction ?? 0.8));

      if (!absent && !graded && row.counts_to_total && obtained !== null) {
        total += obtained;
        totalOutOf += max;
      }

      const percent = obtained !== null && max > 0 ? (obtained / max) * 100 : null;
      const gradeFor = (value: number | null) =>
        value === null ? '—' : value >= 91 ? 'A1' : value >= 81 ? 'A2' : value >= 71 ? 'B1' : 'B2';

      return {
        line_no: String(index + 1),
        line_subject: name,
        line_max: graded ? '' : String(max),
        line_marks: absent ? 'AB' : graded ? '' : String(obtained),
        line_percent: percent === null ? '' : `${percent.toFixed(1)}%`,
        line_grade: graded ? 'A' : gradeFor(percent),
        line_result: absent ? 'Absent' : 'Pass',
        /*
          0349's bar. Illustrative like everything else here, and the class
          average is deliberately a few points under the child's own so the
          preview shows two figures rather than one repeated — a designer
          checking the column widths needs to see what "78.4%" does to them.
        */
        line_bar: percent === null ? '0' : String(Math.round(percent)),
        line_bar_rest: percent === null ? '100' : String(100 - Math.round(percent)),
        line_class_percent: percent === null ? '' : `${Math.max(0, percent - 6).toFixed(1)}%`,
      };
    });

    const overall = totalOutOf > 0 ? (total / totalOutOf) * 100 : null;

    return ok({
      lines,
      values: {
        // The head reads truthfully even though the marks are illustrative:
        // these are the strings a school checks the WIDTH of.
        exam_name: exam.name,
        class: klass?.name ?? '',
        total_marks: String(total),
        total_max: String(totalOutOf),
        exam_percentage: overall === null ? '—' : `${overall.toFixed(2)}%`,
        percentage: overall === null ? '—' : `${overall.toFixed(2)}%`,
        subjects_counted: String(lines.filter((line) => line.line_marks !== 'AB').length),
        absent_count: String(lines.filter((line) => line.line_marks === 'AB').length),
      },
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'gradeFor' });
  }
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * The LIVE preview — a real child, a real closed assessment, real arithmetic.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Everything above this line is the design-time sample: real subject names,
 * invented marks. It answers "does my layout fit". It cannot answer the other
 * half of the question a school has at this screen — "is the card RIGHT" — and
 * that one is not a layout question at all:
 *
 *   * does the total add up the way this school totals?
 *   * does the percentage exclude the paper the child did not sit?
 *   * does the grade come out of MY grading scale, on MY rounding rule?
 *   * does rank read second, and does the next child read fourth?
 *   * does the co-scholastic subject stay out of the aggregate?
 *
 * None of those can be checked against invented numbers, and every one of them
 * is a thing a school discovers after issuing forty wrong cards.
 *
 * So this loads the card through `loadReportCards` + `reportCardValues` — the
 * SAME two functions the print path, the result run, the notification and the
 * parent portal call. Not a preview-shaped copy of them: if this screen and the
 * printed card can disagree, the preview is worse than none.
 *
 * ── Why the real thing is acceptable here, when the sample above is not ──────
 * The sample exists because a LAYOUT decision does not need a child's results.
 * A correctness decision does — there is no other way to see the arithmetic —
 * and this one is gated on the `exams` grant on top of the template grant, so
 * it shows a designer nothing they could not already open in the marks screen.
 */

const liveSchema = z.object({
  template_id: z.uuid(),
  exam_id: z.uuid(),
  class_id: z.uuid(),
  section_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  /** Empty picks the first child on the roll who has any marks at all. */
  student_id: z.union([z.uuid(), z.literal('')]).optional(),
});

export interface LiveCardPreview {
  /** The class-section's roll, so the picker can be filled from one call. */
  roll: { id: string; name: string; rollNo: string; hasMarks: boolean }[];
  studentId: string;
  studentName: string;
  /** What the printer would substitute — values, rows and repeating groups. */
  values: Record<string, string>;
  lines: Record<string, string>[];
  groups: RowGroups;
}

export async function loadLiveCardPreview(
  input: unknown,
): Promise<ActionResult<LiveCardPreview>> {
  try {
    const session = await requirePage('admission_forms');

    /*
      The second grant, and the reason this is not simply the sample with real
      numbers in it: these are one identifiable child's results. Somebody who
      may edit templates but may not see marks does not acquire them by opening
      a designer.
    */
    if (!can({ role: session.role, permissions: session.permissions }, 'exams')) {
      return fail(
        'Previewing with real marks needs access to Exams. The sample preview is available to everyone.',
      );
    }

    const parsed = liveSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const sectionId = parsed.data.section_id || null;

    const [{ data: exam }, { data: template }] = await Promise.all([
      supabase
        .from('exams')
        .select('id, name, status, academic_session_id')
        .eq('id', parsed.data.exam_id)
        .maybeSingle(),
      supabase
        .from('document_templates')
        .select('id, show_marks, show_grade, show_rank, show_result')
        .eq('id', parsed.data.template_id)
        .maybeSingle(),
    ]);

    if (!exam) return fail('That assessment no longer exists.');
    if (!template) return fail('That report card no longer exists.');

    /*
      The printer's own refusal, repeated rather than relaxed. A preview built
      from an open exam would show figures `printReportCards` declines to issue,
      and a designer comparing the two would be told the card is broken.
    */
    if (exam.status === 'draft' || exam.status === 'open') {
      return fail('Marks are still being entered in that assessment. Close entry to preview it.');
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

    /*
      Every optional load is ON, unconditionally.

      The print paths gate these on `templateWants…(html)` because a term chart
      costs an RPC per term and most cards never mention one. This one cannot:
      the design it is previewing is the UNSAVED text in the editor, which the
      server has not seen. Gating on the saved HTML would mean a designer who
      has just typed `{{term_1_percent}}` sees the column ruled, headed and
      empty — the exact failure this module has already had twice — and reads it
      as the token being wrong.
    */
    const cards = await loadReportCards(exam.id, parsed.data.class_id, sectionId, {
      withTerms: true,
      withAssessments: true,
      withAttendance: true,
    });

    if (cards.length === 0) {
      return fail('No students are enrolled in that class-section.');
    }

    const roll = cards.map((card) => ({
      id: card.studentId,
      name: card.studentName,
      rollNo: card.rollNo === null ? '' : String(card.rollNo),
      hasMarks: card.lines.length > 0,
    }));

    /*
      A child with no marks has nothing to show, so the default lands on one who
      has some — but the others stay ON the roll and can still be picked. An
      empty card is a legitimate thing to want to look at: it is what the parent
      of an unmarked child receives, and a design that falls apart without rows
      should fall apart here rather than at the counter.
    */
    const chosen =
      cards.find((card) => card.studentId === parsed.data.student_id) ??
      cards.find((card) => card.lines.length > 0) ??
      cards[0];

    const general = parseGeneralSettings(settings?.options);

    const merged = reportCardValues(chosen, {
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
      // §3.2 / §5.3 — the switches belong to the design being previewed, so a
      // grade-only card previews grade-only.
      showMarks: template.show_marks ?? true,
      showGrade: template.show_grade ?? true,
      showRank: template.show_rank ?? true,
      showResult: template.show_result ?? true,
    });

    return ok({
      roll,
      studentId: chosen.studentId,
      studentName: chosen.studentName,
      values: merged.values,
      lines: merged.lines,
      groups: merged.groups,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'loadLiveCardPreview' });
  }
}
