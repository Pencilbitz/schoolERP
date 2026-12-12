'use server';

import { fail, failed, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { canEditNow, requirePage } from '@/lib/auth/session';
import type { ExamCardMapping } from '@/features/exams/exam-card-mapping-schema';
import { loadReportCardMapping } from '@/features/templates/report-card-mapping';

/**
 * What ONE assessment will print, for the dialog the row menu opens.
 *
 * ── Why this is fetched on demand and not loaded with the list ────────────
 * The answer needs every report card, every card's class mapping and the
 * scoring run over the assessment's classes. Loading that with the list would
 * put two more reads and a matrix on every visit to /exams for a dialog most
 * visits never open. So the list stays as it was and this runs when somebody
 * asks the question.
 *
 * ── Why it reuses `loadReportCardMapping` whole ───────────────────────────
 * That loader already runs the real rule (`resolveCard`, the same function the
 * print path calls) over the session, from one read of the templates and one of
 * their class mappings. Filtering its answer to one assessment costs nothing
 * and guarantees the dialog, the mapping board and the printer give the same
 * answer. A second, narrower query here would be a third place for the scoring
 * to drift.
 *
 * Gated on `exams` and not on `admission_forms`: anybody who can see the list
 * may read what it is about to print. CHANGING a card is the design grant, and
 * `canDesign` says whether this reader holds it — the writes themselves
 * (`attachReportCardToExam`, `updateTemplate`) re-check it regardless, so this
 * flag only decides whether a button is offered or a sentence is shown.
 */
export async function loadExamCardMapping(
  examId: string,
): Promise<ActionResult<ExamCardMapping>> {
  try {
    const session = await requirePage('exams');
    const mapping = await loadReportCardMapping();

    if (!mapping.ready) return fail('This school has no academic session yet.');

    const row = mapping.rows.find((entry) => entry.examId === examId);
    const unmapped = mapping.unmappedAssessments.find((entry) => entry.id === examId);

    if (!row && !unmapped) return fail('That assessment no longer exists.');

    const examNameById = new Map(mapping.rows.map((entry) => [entry.examId, entry.examName]));

    return ok<ExamCardMapping>({
      examId,
      examName: row?.examName ?? unmapped?.name ?? 'This assessment',
      termName: row?.termName ?? '',
      pinnedCardId: row?.pinnedCardId ?? null,
      /* An assessment examining no class at all cannot be resolved — there is
         no class to score against — so it comes back with no cells rather than
         with a row of nulls, and the dialog says what to do about it. */
      cells: row?.cells ?? [],
      gaps: row?.gaps ?? 0,
      choices: mapping.cards.map((card) => ({
        id: card.id,
        name: card.name,
        examId: card.examId,
        pinnedTo: card.examName,
        termName: card.termName,
        isActive: card.isActive,
        hasDesign: card.hasDesign,
        classIds: card.classIds,
        classNames: card.classNames,
        inUse: card.inUse,
        row: card.row,
      })),
      classes: mapping.classes,
      terms: mapping.terms.map((term) => ({
        value: term.id,
        label: term.isActive ? term.name : `${term.name} · closed`,
      })),
      exams: [...examNameById].map(([id, name]) => ({ value: id, label: name })),
      canDesign: await canEditNow(session, 'admission_forms'),
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'loadExamCardMapping' });
  }
}
