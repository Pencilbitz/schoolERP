import 'server-only';

import { loadExamSession } from '@/features/exams/session-tree';
import {
  resolveCard,
  type CardCandidate,
  type CardReason,
} from '@/features/templates/report-card-resolve';
import { createClient } from '@/lib/supabase/server';
import { loadCardClaims } from '@/features/templates/report-card-claims';
import type { MappableCard } from '@/features/templates/report-card-builder';
import type { PageSize } from '@/types/database';

/**
 * What every assessment of the year will actually print, and on which design.
 *
 * ── Why the whole matrix is computed at once ──────────────────────────────
 * A school maps report cards on three axes — the class, the term and the
 * assessment (0108's §5.1) — and the result of those three is one card per
 * assessment per class, decided by a scoring nobody can see. Until now the only
 * way to learn the answer was to publish and look at what came out.
 *
 * So this runs the real rule (`resolveCard`, the same function the print path
 * calls) over every assessment × class in the session, from ONE read of the
 * templates and ONE read of their class mappings. The screen above it is then
 * a statement of fact rather than a guess: this assessment, this class, this
 * card, and this is why.
 */

export interface MappingCard {
  id: string;
  name: string;
  /** Null means it serves every assessment; an id means it is pinned to one. */
  examId: string | null;
  termId: string | null;
  /**
   * Every term / assessment it serves (0575). Empty means every one; the
   * scalars above are the mirror of the first member, kept for readers that
   * predate the sets. The dialogs seed from THESE.
   */
  termIds: string[];
  examIds: string[];
  isActive: boolean;
  /** A card with no HTML prints nothing and is never a candidate. */
  hasDesign: boolean;
  /**
   * The markup itself, so the designs tab can draw the card rather than name it.
   *
   * Twelve report cards are twelve rows of near-identical text in a table —
   * which is the reason this screen was a table and the reason the table did
   * not help. `TemplateThumb` renders this through the same merge the preview
   * and the print path use, so the picture cannot go stale.
   */
  html: string;
  /** Which sheet it prints on — the thumbnail needs the aspect ratio. */
  pageSize: PageSize;
  /** Null means hand-authored markup — the block designer cannot open it. */
  isBlockBuilt: boolean;
  classIds: string[];
  /**
   * The template row itself, for the dialog that edits this card's classes.
   *
   * The mapping screen was read-only: it told a school which card each
   * assessment prints and gave them no way to change it, so adding or removing
   * a class meant going back to the gallery and finding the same card there.
   */
  row: MappableCard;
  /** Resolved for the list — a card's claim is unreadable as a row of uuids. */
  classNames: string[];
  termName: string | null;
  examName: string | null;
  /** The sets, named — what the Mapping tab prints beside the level. */
  termNames: string[];
  examNames: string[];
  /** How many assessment-class pairs actually resolve to this card today. */
  inUse: number;
}

export interface MappingCell {
  classId: string;
  className: string;
  cardId: string | null;
  cardName: string | null;
  reason: CardReason;
  /**
   * How many other designed cards could have served this class on this
   * assessment and lost.
   *
   * `resolveCard` has always returned it and this screen has always thrown it
   * away — so a school looking at a cell saw which card wins and nothing at all
   * about the ones competing with it. That is the whole of "I cannot work out
   * why my design will not print": the answer was computed and discarded one
   * line before it reached the page.
   */
  runnersUp: number;
}

export interface MappingRow {
  examId: string;
  examName: string;
  examCode: string | null;
  termName: string;
  status: string;
  /** The card pinned to this assessment, if it has one of its own. */
  pinnedCardId: string | null;
  cells: MappingCell[];
  /** How many of its classes would print nothing today. */
  gaps: number;
}

/** A term, and what is sat under it — the two levels a card can be drawn at. */
export interface MappingTerm {
  id: string;
  name: string;
  isActive: boolean;
  /** True when a card already covers the whole term (term_id set, exam_id null). */
  hasTermCard: boolean;
  assessments: { id: string; name: string; hasOwnCard: boolean }[];
}

export interface ReportCardMapping {
  ready: boolean;
  sessionName: string;
  rows: MappingRow[];
  cards: MappingCard[];
  terms: MappingTerm[];
  classes: { id: string; name: string }[];
  /** Assessments that examine no class yet — they cannot be resolved at all. */
  unmappedAssessments: { id: string; name: string }[];
}

const EMPTY: ReportCardMapping = {
  ready: false,
  sessionName: '',
  rows: [],
  cards: [],
  terms: [],
  classes: [],
  unmappedAssessments: [],
};

export async function loadReportCardMapping(): Promise<ReportCardMapping> {
  const session = await loadExamSession();
  if (!session.ready) return EMPTY;

  const supabase = await createClient();
  const [{ data: templates }, { data: mappings }, claims] = await Promise.all([
    supabase
      .from('document_templates')
      /* The extra columns are what `CardMappingDialog` seeds from — the same
         dialog the gallery opens, reused here rather than a second one that
         writes the same mapping and drifts from it. */
      .select(
        'id, school_id, kind, name, html, page_size, stage, term_id, exam_id, is_active, design_blocks, show_marks, show_grade, show_rank, show_result',
      )
      .eq('kind', 'report_card')
      .order('name'),
    supabase.from('document_template_classes').select('template_id, class_id'),
    // 0575. Every report card's terms and assessments, so the board scores
    // them the way the printer will.
    loadCardClaims(supabase),
  ]);

  const rows = templates ?? [];

  const classesOfTemplate = new Map<string, Set<string>>();
  for (const row of mappings ?? []) {
    const bucket = classesOfTemplate.get(row.template_id) ?? new Set<string>();
    bucket.add(row.class_id);
    classesOfTemplate.set(row.template_id, bucket);
  }

  const classNameById = new Map(session.classes.map((row) => [row.id, row.name]));
  const examNameById = new Map(session.exams.map((row) => [row.id, row.name]));
  const termNameById = new Map(session.terms.map((row) => [row.id, row.name]));

  const cards: MappingCard[] = rows.map((row) => {
    const classIds = [...(classesOfTemplate.get(row.id) ?? [])];
    const termIds = claims.termsOf.get(row.id) ?? [];
    const examIds = claims.examsOf.get(row.id) ?? [];
    return {
      id: row.id,
      name: row.name,
      examId: row.exam_id,
      termId: row.term_id,
      termIds,
      examIds,
      termNames: termIds.map((id) => termNameById.get(id) ?? 'a term'),
      examNames: examIds.map((id) => examNameById.get(id) ?? 'an assessment'),
      isActive: row.is_active,
      hasDesign: row.html.trim().length > 0,
      html: row.html,
      pageSize: row.page_size as PageSize,
      isBlockBuilt: Array.isArray(row.design_blocks),
      classIds,
      classNames: classIds.map((id) => classNameById.get(id) ?? 'Class'),
      /* Carried whole so the mapping screen can open the gallery's own dialog
         on it — see `MappingCard.row`. */
      row,
      termName: row.term_id ? (termNameById.get(row.term_id) ?? null) : null,
      examName: row.exam_id ? (examNameById.get(row.exam_id) ?? null) : null,
      inUse: 0,
    };
  });

  /**
   * Only the active, designed cards are candidates — the same filter the print
   * path applies. An inactive card still appears in the gallery below, because
   * "why is my card not being used?" is a question this screen must answer, and
   * "it is switched off" is the answer more often than anything else.
   */
  const candidates: CardCandidate[] = rows
    .filter((row) => row.is_active)
    .map((row) => ({
      id: row.id,
      name: row.name,
      html: row.html,
      term_id: row.term_id,
      exam_id: row.exam_id,
      // 0575. Empty means every, so the board scores a design exactly as the
      // printer will — the whole reason the rule is a shared function.
      termIds: claims.termsOf.get(row.id) ?? [],
      examIds: claims.examsOf.get(row.id) ?? [],
    }));

  const className = new Map(session.classes.map((row) => [row.id, row.name]));
  const termById = new Map(session.terms.map((row) => [row.id, row]));

  const mappingRows: MappingRow[] = [];
  const unmapped: { id: string; name: string }[] = [];

  for (const exam of session.exams) {
    if (exam.classIds.length === 0) {
      unmapped.push({ id: exam.id, name: exam.name });
      continue;
    }

    const examTermId = termById.get(exam.termId)?.id ?? null;
    const cells: MappingCell[] = exam.classIds.map((classId) => {
      const resolved = resolveCard(candidates, {
        examId: exam.id,
        examTermId,
        classId,
        classesOfTemplate,
      });
      return {
        classId,
        className: className.get(classId) ?? 'Class',
        cardId: resolved.card?.id ?? null,
        cardName: resolved.card?.name ?? null,
        reason: resolved.reason,
        runnersUp: resolved.runnersUp,
      };
    });

    mappingRows.push({
      examId: exam.id,
      examName: exam.name,
      examCode: exam.code,
      termName: exam.termName,
      status: exam.status,
      pinnedCardId: cards.find((card) => card.examId === exam.id)?.id ?? null,
      cells,
      gaps: cells.filter((cell) => cell.cardId === null).length,
    });
  }

  /* What each card actually wins today — counted from the matrix just built,
     because "mapped to Grade 6" and "printing for Grade 6" are different facts
     and only the second one matters when a school asks what a card is for. */
  for (const row of mappingRows) {
    for (const cell of row.cells) {
      if (!cell.cardId) continue;
      const card = cards.find((entry) => entry.id === cell.cardId);
      if (card) card.inUse += 1;
    }
  }

  /**
   * The two levels, laid out for the mapping dialog: each term, whether it
   * already carries a term-wide card, and the assessments sat under it with
   * whether each already has one of its own. Both flags exist so the dialog can
   * grey out what would be skipped rather than reporting it afterwards.
   */
  const pinnedExams = new Set(cards.filter((card) => card.examId).map((card) => card.examId));
  const termCards = new Set(
    cards.filter((card) => card.termId && !card.examId).map((card) => card.termId),
  );

  const terms: MappingTerm[] = session.terms.map((term) => ({
    id: term.id,
    name: term.name,
    isActive: term.isActive,
    hasTermCard: termCards.has(term.id),
    assessments: session.exams
      .filter((exam) => exam.termId === term.id)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map((exam) => ({
        id: exam.id,
        name: exam.name,
        hasOwnCard: pinnedExams.has(exam.id),
      })),
  }));

  return {
    ready: true,
    sessionName: session.sessionName,
    rows: mappingRows,
    cards,
    terms,
    classes: session.classes.map((row) => ({ id: row.id, name: row.name })),
    unmappedAssessments: unmapped,
  };
}
