import 'server-only';

import { loadCardClaims, withClaims } from '@/features/templates/report-card-claims';
import { resolveCard, type CardCandidate } from '@/features/templates/report-card-resolve';
import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';

/**
 * The real class-sections a card can be previewed with LIVE marks.
 *
 * ── One filter, and it is not the mapping ─────────────────────────────────
 * Only the assessment's state is a filter: entry must be CLOSED (`locked` or
 * `published`). An exam still open has marks a teacher may change that
 * afternoon, and `printReportCards` refuses to issue cards from one — so a
 * preview drawn from figures the printer would not print is a preview that can
 * disagree with the card.
 *
 * ── Why the mapping labels rather than filters ─────────────────────────────
 * It filtered, at first: `resolveCard` decides which design actually prints for
 * an assessment and class, and offering only those pairs seemed like the
 * truthful thing to do. It is a dead end. A card that currently wins nowhere —
 * a brand new design, a card being prepared for next term, a card that loses a
 * tie to another one — could then be previewed against no real data at all,
 * which is exactly the card whose author most needs to see it filled in. The
 * "ZZ Full Keyword Card" on DEMO is the case in hand: mapped to a class, ties
 * with the LKG card at the same score, loses on name order, and so previewed as
 * an empty grid of headings.
 *
 * So every closed assessment is offered, and each one SAYS whether this design
 * is the one that would print there and which design prints instead. The
 * designer keeps the real marks; nobody is misled about what the office issues.
 *
 * The section is part of the target because rank is: `exam_results` is asked
 * for a class-section, so a card previewed across the whole class could show a
 * different position from the one the office prints.
 */

export interface CardPreviewTarget {
  /** `examId|classId|sectionId` — what the picker round-trips. */
  key: string;
  examId: string;
  examName: string;
  classId: string;
  className: string;
  sectionId: string | null;
  sectionName: string;
  /** Is THIS design the one the office would issue for that pair? */
  printsHere: boolean;
  /**
   * The design that prints there instead — for the picker to name.
   *
   * Null when nothing would print at all, which is its own answer: a school
   * looking at that row has a mapping gap, not a competing card.
   */
  printedBy: string | null;
}

export async function cardPreviewTargets(templateId: string): Promise<CardPreviewTarget[]> {
  const year = await getAcademicYear();
  if (!year.selected) return [];

  const supabase = await createClient();

  const { data: exams } = await supabase
    .from('exams')
    .select('id, name, term_id, status')
    .eq('academic_session_id', year.selected.id)
    .in('status', ['locked', 'published'])
    .order('starts_on', { nullsFirst: false })
    .order('name');

  const closed = exams ?? [];
  if (closed.length === 0) return [];

  const [{ data: maps }, { data: classes }, { data: templates }] = await Promise.all([
    supabase
      .from('exam_subject_maps')
      .select('exam_id, class_id')
      .in('exam_id', closed.map((row) => row.id)),
    supabase
      .from('classes')
      .select('id, name')
      .eq('academic_session_id', year.selected.id)
      .order('sort_order'),
    supabase
      .from('document_templates')
      .select('id, name, html, term_id, exam_id')
      .eq('kind', 'report_card')
      .eq('is_active', true)
      .order('name'),
  ]);

  const classIds = new Set((classes ?? []).map((row) => row.id));
  const className = new Map((classes ?? []).map((row) => [row.id, row.name]));

  /**
   * The candidates, with one substitution.
   *
   * `resolveCard` drops a template whose HTML is blank — nothing can print from
   * an empty design, so it must never win. But a card being designed for the
   * FIRST time is exactly that, and dropping it here would empty this picker at
   * the one moment a school most wants to see real marks on their new layout.
   * So the card being designed is treated as designed; every other one is
   * judged on what it actually holds.
   */
  const candidates: CardCandidate[] = (templates ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    html: row.id === templateId && !row.html.trim() ? '<!-- being designed -->' : row.html,
    term_id: row.term_id,
    exam_id: row.exam_id,
  }));

  if (!candidates.some((row) => row.id === templateId)) return [];

  const [{ data: mappings }, claims] = await Promise.all([
    supabase
      .from('document_template_classes')
      .select('template_id, class_id')
      .in('template_id', candidates.map((row) => row.id)),
    // 0575: a design may name several assessments, and this picker has to
    // offer every pair it would really print for.
    loadCardClaims(supabase, candidates.map((row) => row.id)),
  ]);

  const scored = withClaims(candidates, claims);

  const classesOfTemplate = new Map<string, Set<string>>();
  for (const row of mappings ?? []) {
    const bucket = classesOfTemplate.get(row.template_id) ?? new Set<string>();
    bucket.add(row.class_id);
    classesOfTemplate.set(row.template_id, bucket);
  }

  // Distinct (exam, class) pairs that are genuinely examined in something.
  const pairs: { examId: string; classId: string }[] = [];
  const seen = new Set<string>();
  for (const row of maps ?? []) {
    const key = `${row.exam_id}|${row.class_id}`;
    if (seen.has(key) || !classIds.has(row.class_id)) continue;
    seen.add(key);
    pairs.push({ examId: row.exam_id, classId: row.class_id });
  }

  const termOfExam = new Map(closed.map((row) => [row.id, row.term_id]));
  const examName = new Map(closed.map((row) => [row.id, row.name]));

  /* Who prints there — kept beside the pair rather than used to drop it. */
  const resolved = pairs.map((pair) => {
    const winner = resolveCard(scored, {
      examId: pair.examId,
      examTermId: termOfExam.get(pair.examId) ?? null,
      classId: pair.classId,
      classesOfTemplate,
    }).card;

    return {
      ...pair,
      printsHere: winner?.id === templateId,
      printedBy: !winner || winner.id === templateId ? null : winner.name,
    };
  });

  if (resolved.length === 0) return [];

  /**
   * Sections, per class. A school that does not divide its classes has none,
   * and the whole class is then the one target — `null` is what every print
   * path already passes in that case.
   */
  const { data: sections } = await supabase
    .from('sections')
    .select('id, name, class_id')
    .in('class_id', [...new Set(resolved.map((pair) => pair.classId))])
    .order('name');

  const sectionsOfClass = new Map<string, { id: string; name: string }[]>();
  for (const row of sections ?? []) {
    const bucket = sectionsOfClass.get(row.class_id) ?? [];
    bucket.push({ id: row.id, name: row.name });
    sectionsOfClass.set(row.class_id, bucket);
  }

  const targets: CardPreviewTarget[] = [];
  for (const pair of resolved) {
    const within = sectionsOfClass.get(pair.classId) ?? [];
    const slots: { id: string | null; name: string }[] =
      within.length > 0 ? within : [{ id: null, name: '' }];

    for (const section of slots) {
      targets.push({
        key: `${pair.examId}|${pair.classId}|${section.id ?? ''}`,
        examId: pair.examId,
        examName: examName.get(pair.examId) ?? 'Assessment',
        classId: pair.classId,
        className: className.get(pair.classId) ?? 'Class',
        sectionId: section.id,
        sectionName: section.name,
        printsHere: pair.printsHere,
        printedBy: pair.printedBy,
      });
    }
  }

  /*
    The ones this design actually prints for first — a designer opening the
    picker should meet their own card's occasions before anybody else's.
  */
  targets.sort(
    (a, b) =>
      Number(b.printsHere) - Number(a.printsHere) ||
      a.className.localeCompare(b.className) ||
      a.sectionName.localeCompare(b.sectionName) ||
      a.examName.localeCompare(b.examName),
  );

  return targets;
}
