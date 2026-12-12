import 'server-only';

import {
  loadGradeKey,
  loadReportCards,
  loadReportTemplate,
  reportCardValues,
  templateWantsTerms,
  templateWantsAssessments,
  templateWantsAttendance,
  reportCardsHtml,
} from '@/features/exams/report-card-print';
import { parseGeneralSettings } from '@/features/fees/fee-policy';
import { createClient } from '@/lib/supabase/server';
import { inFeeYear } from '@/features/fees/year-scope';

/**
 * Building one run's cards — the "generate" half of 0339's workflow.
 *
 * ── Why this is its own module and not part of the action ─────────────────
 * `printReportCards` in `actions.ts` already assembles exactly this document
 * for the print window, and the run's PDF must be the SAME document — a school
 * that prints a card and then downloads it and gets two different sheets has
 * no idea which one it released. So the assembly is written once here and both
 * paths compose it, rather than the run growing a second, drifting copy of the
 * template context.
 *
 * ── Why it returns a reason instead of throwing ───────────────────────────
 * Every way this fails is a sentence the office can act on: close entry, design
 * a card, key some marks. A thrown error would arrive at the screen as "the
 * results could not be prepared", which is true and useless. The run's `error`
 * column holds whatever comes back, and the list prints it on the row.
 */

export interface BuiltCards {
  html: string;
  title: string;
  /** Children with at least one mark — what is actually in the file. */
  count: number;
  /** Children on the roll, so a partial build is visible as partial. */
  roll: number;
  /** The design that was fetched, stamped on the run and the publication. */
  templateId: string | null;
}

export type BuildOutcome =
  | { ok: true; cards: BuiltCards }
  | { ok: false; reason: string };

export async function buildRunCards(input: {
  examId: string;
  classId: string;
  sectionId: string | null;
}): Promise<BuildOutcome> {
  const supabase = await createClient();

  const { data: exam } = await supabase
    .from('exams')
    .select('id, name, status, academic_session_id')
    .eq('id', input.examId)
    .maybeSingle();

  if (!exam) return { ok: false, reason: 'That assessment no longer exists.' };

  /**
   * The same gate the print path applies, and for the same reason: a card built
   * from an assessment still open hands a parent a number a teacher may change
   * that afternoon. It matters more here, because this file is KEPT — a stale
   * PDF sitting in the bucket is a document the school can send by accident
   * long after the mark behind it was corrected.
   */
  if (exam.status === 'draft' || exam.status === 'open') {
    return {
      ok: false,
      reason:
        // Says WHERE, because the control is not on this screen: it is the
        // Lock button beside the assessment on the Examinations list, and a
        // bursar told only to "close entry" has three screens to search.
        'Marks are still being entered. Close entry on this assessment first — ' +
        'that is the Lock button beside it on the Examinations list.',
    };
  }

  // Resolved before anything is computed, so a school with no design is told in
  // one sentence rather than after a class has been aggregated.
  const template = await loadReportTemplate(input.examId, input.classId);
  if (!template) {
    return {
      ok: false,
      reason:
        'No report card design resolves for this class. Map one to the assessment before building.',
    };
  }

  const [{ data: school }, { data: academicSession }, { data: settings }, { count: roll }] =
    await Promise.all([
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
      rollCount(input.classId, input.sectionId),
    ]);

  const cards = await loadReportCards(exam.id, input.classId, input.sectionId, {
    withTerms: templateWantsTerms(template.html),
    withAssessments: templateWantsAssessments(template.html),
    withAttendance: templateWantsAttendance(template.html),
  });

  /**
   * A child with no marks at all has nothing to report, and an empty card over
   * the school's name says they scored nothing — which is a different and
   * worse claim. They are left out of the file and counted in `roll`, so the
   * row can say "38 of 41" rather than quietly presenting 38 as the class.
   */
  const printable = cards.filter((card) => card.lines.length > 0);
  if (printable.length === 0) {
    return {
      ok: false,
      reason: 'No marks have been entered for this class in this assessment, so there is nothing to build.',
    };
  }

  const general = parseGeneralSettings(settings?.options);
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

  // The term's combined columns arrive on the card already — `loadReportCards`
  // loads them for every path, so this one cannot be the one that forgets.
  const rendered = printable.map((card) => reportCardValues(card, context));
  const built = reportCardsHtml(
    rendered,
    template,
    `${exam.name} — ${printable.length} report card${printable.length === 1 ? '' : 's'}`,
  );

  return {
    ok: true,
    cards: {
      html: built.html,
      title: built.title,
      count: built.count,
      roll: roll ?? printable.length,
      // Optional on `ReportTemplate` because a starter design is resolved in
      // memory and has no row. Empty means "let the resolver pick again at
      // release", which is what a school with one card wants anyway.
      templateId: template.id ?? null,
    },
  };
}

/** How many active children this run covers, counted without fetching them. */
async function rollCount(classId: string, sectionId: string | null) {
  const supabase = await createClient();
  let query = supabase
    .from('students')
    .select('id', { count: 'exact', head: true })
    .eq('class_id', classId)
    .eq('status', 'active');
  if (sectionId) query = query.eq('section_id', sectionId);
  return query;
}
