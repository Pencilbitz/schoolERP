import 'server-only';

import { cardCodesFor } from '@/features/exams/card-codes';
import { loadGroupColumnsForExam } from '@/features/exams/group-data';
import { barRowsFrom } from '@/features/templates/report-card-blocks';
import { renderTemplate, type RowGroups, pageSheet } from '@/features/templates/merge';
import { formatDate, fullName } from '@/lib/format';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { publicStorageUrl } from '@/lib/storage/public';
import { signOn } from '@/lib/storage/signed';
import { selectAll } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import { loadCardClaims, withClaims } from '@/features/templates/report-card-claims';
import { resolveCard } from '@/features/templates/report-card-resolve';
import { formatDays } from '@/features/attendance/status-types';
import type { PageSize } from '@/types/database';

/**
 * The report card.
 *
 * ── The arithmetic, and the one decision inside it ─────────────────────────
 * A paper the child did not sit is EXCLUDED from both sides of the percentage,
 * not counted as a zero. Counting it as zero would be the system deciding a
 * child failed a paper they never took — and a school that wants that decision
 * made can make it, by keying a zero instead of ticking absent.
 *
 * The card prints AB on the line and says at the foot how many papers the
 * percentage was computed over, so nobody has to guess why 4 subjects produced
 * a mark out of 300.
 *
 * Co-scholastic subjects (`subjects.is_graded = false`) are graded but kept out
 * of the total, which is what that column has meant since 0015.
 *
 * ── Why the totals, grade, rank and verdict come from the database ────────
 * `exam_results()` (0106) applies the school's rank scope, tie-break, pass mode
 * and grace policy. This file used to do its own arithmetic; it no longer does,
 * so a card, a rank list and a pass/fail summary cannot disagree about a child.
 * Ties still share a place — two children on 91.4% are both second, and the
 * next is fourth.
 *
 * ── Why nothing is stored ──────────────────────────────────────────────────
 * The marks are already frozen by the exam's lock (0071), so a stored copy
 * would protect nothing and could disagree with them. A report card is a
 * rendering, and reprinting one is not an event.
 */

export interface ReportLine {
  subject: string;
  max: number;
  obtained: number | null;
  absent: boolean;
  pass: number | null;
  graded: boolean;
  /**
   * The grade for THIS subject, on THIS subject's scale.
   *
   * `{{line_grade}}` resolved to an empty string from 0072 until 2026-08-20 —
   * the token was offered and never filled. It is the load-bearing column of a
   * grade-only card (§3.2), so a school switching to one would have printed a
   * blank column down the page.
   */
  grade: string | null;
  /**
   * A subject that is only ever graded, never marked out of a number.
   *
   * ── Why the line needs to say so ──────────────────────────────────────────
   * `graded: false` already means "does not move the total", and a
   * co-scholastic subject is both — but so is a marked subject the school has
   * excluded from the aggregate, and that one still has marks worth printing.
   * The two want different rows: this one leaves Max, Marks, % and Result
   * empty, because there is no number and a dash there reads as "nobody has
   * keyed it yet".
   */
  gradeOnly?: boolean;
  /**
   * The grade's own point value, where the subject's scale carries one — the
   * "Grade points" metric a mark table can switch on. Null on a scale that
   * grades without scoring, which is most co-scholastic ones.
   */
  gradePoint?: number | null;
  /** The best mark anyone in the class-section scored in THIS subject. */
  highestMark?: number | null;
  /**
   * What the subject is marked OUT OF, piece by piece — "Written 68/80",
   * "Internal 17/20".
   *
   * ── Why a card wants these and not just the total ─────────────────────────
   * Because the total is the thing a parent already knows and the split is the
   * thing that explains it. Every CBSE card prints the components, and this
   * model carried only `obtained` — so a school could set English up as two
   * columns on the build screen, key both, and print neither.
   *
   * In the school's own column order, top-level only: a split column's children
   * are rolled up into it by 0104, and printing both prints the same marks
   * twice under two headings.
   */
  components?: {
    name: string;
    max: number;
    obtained: number | null;
    grade: string | null;
    absent: boolean;
    /**
     * The rubrics under this component, each graded on its own (0368).
     *
     * A holistic card does not print one mark under "Listening"; it prints the
     * statements being judged — "Follows two-step instructions" — with a grade
     * against each. Addressed on a card as `$!s1_a1_b1` for the statement and
     * `$!gp1_es1_s1_a1_b1_gd` for what this child got.
     *
     * Empty on every marks card, which has no rubrics, so nothing about an
     * existing design changes.
     */
    rubrics?: { name: string; grade: string | null }[];
  }[];
  /**
   * The class-section's average percentage in THIS subject — 0349's graph
   * block prints it beside the child's own bar.
   *
   * Computed over the same marks this loader already has in hand, so it costs
   * no query; null where nobody in the class has a mark that can become a
   * percentage. The absent are not counted as nought, which is the rule every
   * average in this module follows.
   */
  classPercent?: number | null;
}

/** One term of the child's year, as the engine judged it. */
export interface TermProgress {
  name: string;
  /** The weighted roll-up of the term's assessments. Null while it is empty. */
  percent: number | null;
  grade: string | null;
  resultStatus: string | null;
  rank: number | null;
  rankOf: number;
  /** What the class-section averaged that term, for a bar to be read against. */
  classPercent: number | null;
}

export interface ReportCard {
  studentId: string;
  studentName: string;
  admissionNo: string | null;
  /** The child's photograph, for a card that prints one. Null is the norm. */
  photoUrl: string | null;
  rollNo: number | null;
  className: string | null;
  section: string | null;
  /**
   * The child's date of birth.
   *
   * Not decoration: a holistic card opens with "My birthday" against it, and
   * the ERP vocabulary this product adopted spells it `$!dateofbirth`. The
   * token resolved to nothing on every card because nothing loaded the column
   * — an alias with no value behind it, which prints blank exactly like a
   * misspelling does.
   */
  dob: string | null;
  lines: ReportLine[];
  /**
   * The term's combined columns for this child — 0346's groups.
   *
   * Optional, and absent on every card that does not ask for one: a loader
   * that never populates it leaves `{{line_group_N}}` resolving to an empty
   * string, which is the same rule a switched-off `show_marks` follows. So a
   * design carrying a combined column prints cleanly against a card built by
   * a path that knows nothing about groups.
   *
   * Keyed by SEQUENCE, because that is what the design's token names — see
   * `GROUP_COLUMNS`. The values are already scaled and rounded by
   * `exam_group_subject_lines`; nothing here re-does that arithmetic.
   */
  groupColumns: {
    seq: number;
    label: string;
    /** Subject name → the figure to print. Missing means nothing was keyed. */
    bySubject: Record<string, string>;
  }[] | null;
  /**
   * The child term by term, for a card that charts the year rather than one
   * assessment.
   *
   * Optional and absent unless the caller asks for it: it costs one RPC per
   * term per class-section, and most cards print an assessment and never look
   * back. `reportCardValues` turns it into the `term_` repeating group, so a
   * design that mentions none of those tokens is unaffected either way.
   */
  terms: TermProgress[] | null;
  /**
   * Every assessment of the year, per subject — the consolidated annual card.
   *
   * ── Why this is not `terms` ───────────────────────────────────────────────
   * `terms` is one figure per term: the child's weighted percentage, for a
   * chart. This is the MATRIX a school actually prints at the end of the year —
   * a row per subject, a column per assessment, so a parent reads English
   * across Unit Test I, the Half-Yearly and the Annual on one line. Neither
   * substitutes for the other, and only this one answers "how did Hindi go in
   * Term 1?" on a card printed in March.
   *
   * Loaded only when the design asks (`templateWantsAssessments`), because it
   * is one `exam_results` call per assessment and most cards report one.
   */
  assessments: {
    id: string;
    name: string;
    /** The term's own name, for the `$!gp<n>` heading cell. */
    termName: string;
    /** Where the term sits in the year — `gp<n>` in a Card Code. */
    termOrder: number;
    /** Where the assessment sits in its term — `es<n>`. */
    examOrder: number;
    /**
     * What a mark in this assessment is worth on the card — its "scaled" scale.
     *
     * ── Which of three `converts_to` this is, and why ─────────────────────
     * The schema carries three scales and they disagree: the Half-Yearly is
     * `exams.weightage` 60 and its assessment group `converts_to` 80. This is
     * the GROUP's, because the group scale is the one the report card actually
     * totals in — it is what the combined column prints — and a "scaled mark"
     * that did not add up to the column beside it would be indefensible on a
     * signed document.
     *
     * Where an assessment belongs to no group there is no card scale, so it
     * falls back to `weightage`, which is that assessment's own share of the
     * term.
     */
    scale: number | null;
    /** The child's total, grade and verdict in that assessment. */
    total: number | null;
    outOf: number | null;
    percent: number | null;
    grade: string | null;
    resultStatus: string | null;
    /** Subject name → what they scored in it, that assessment. */
    bySubject: Record<string, { obtained: string; grade: string; scaled: string }>;
  }[] | null;
  /**
   * The register, for a card that prints "Attendance 205 / 220".
   *
   * Absent unless the design asks — `templateWantsAttendance` — because it is a
   * round trip the great majority of cards do not need. The arithmetic is
   * `register-data.ts`'s, composed through 0361 rather than restated: a second
   * definition of "attendance percentage" is how a card and the register come
   * to disagree about the same child in the same week.
   */
  attendance?: {
    presentDays: number;
    absentDays: number;
    leaveDays: number;
    workingDays: number;
    /** attended / working, or null where nothing has been marked. */
    percent: number | null;
  };
  /**
   * What a subject came to across a whole TERM — the scholastic total.
   *
   * ── Why this cannot be added up on the card ─────────────────────────────
   * A CBSE card's Term I block is Periodic Test (10), Note Book (5), Subject
   * Enrichment (5) and Half-Yearly (80), and then a "Marks Obtained (100)"
   * column that is the four of them added up, with a grade beside it. The four
   * are separate assessments, so the total spans them — and the GRADE needs the
   * school's bands, which live with the grader in this loader and nowhere near
   * the code that writes Card Codes.
   *
   * Computed here for that reason, and printed as `$!gp1_s1_scho_om` and
   * `$!gp1_s1_scho_gd`. Empty on a card loaded without its terms.
   */
  termTotals?: {
    termOrder: number;
    subject: string;
    obtained: number | null;
    /** The sum of what each assessment is worth on the card — the 100. */
    outOf: number | null;
    percent: number | null;
    grade: string | null;
  }[];

  /**
   * The Grand Total row — a whole TERM, every subject added together.
   *
   * The bottom line of a CBSE scholastic block, and a different question from
   * `termTotals`: that one is a subject down a term, this one is a term across
   * the subjects. Printed as `$!gp1_scho_om` — the same `scho` word with no
   * subject in the code, because there is no subject it belongs to.
   */
  termGrandTotals?: {
    termOrder: number;
    obtained: number | null;
    outOf: number | null;
    percent: number | null;
    grade: string | null;
  }[];

  /** Marks obtained across graded subjects the child actually sat. */
  total: number;
  /** What those same papers were out of. */
  outOf: number;
  percent: number | null;
  grade: string | null;
  /** How many marks the grace policy gave, so the card can say so. */
  graceMarks: number;
  /** The school's own label — Pass, Fail, Compartment — from §3.5's config. */
  resultStatus: string | null;
  /**
   * The school's own commentary, by key (0367) — `thingsilike`, `myheight`.
   *
   * A holistic card is mostly this: a page of sentences a teacher writes about
   * one child, under headings the school chose. Printed as `$!cs_<key>`, the
   * prefix added when the values are built so a field named `grade` cannot
   * collide with the card's own `$!grade`.
   */
  comments: Record<string, string>;

  /** §5.4's three remarks, current version each. */
  remarkSubject: string | null;
  /**
   * Every subject teacher's current remark about this child — one per subject.
   *
   * `remarkSubject` is the single-token spelling the card vocabulary has
   * (`$!ds_subject_remarks`), and it can only ever name one. This is the
   * whole set, so a design that wants a line per subject has something to
   * read. Absent on a card loaded before any were written.
   */
  subjectRemarks?: { subjectMapId: string | null; text: string }[];
  remarkClass: string | null;
  remarkPrincipal: string | null;
  /** Papers missed, so the foot of the card can say what the percentage covers. */
  absentCount: number;
  /** Failed at least one graded paper against its own pass mark. */
  failedSubjects: number;
  rank: number | null;
  rankOf: number;
}

/**
 * Which letter a percentage earns, on a given scale.
 *
 * Exported because the family portal renders the same card from the same bands
 * (0141) and must reach the same letter. Two implementations of "which band is
 * 78 percent in" agree right up until somebody edits one of them, and the
 * failure is a parent holding a printed B and a portal showing B+.
 */
export function makeGrader(
  scales: { id: string; is_default: boolean }[],
  bands: {
    scale_id: string;
    grade: string;
    /** Null on an ordinal band (0192) — it covers no range and grades nothing. */
    min_percent: number | string | null;
    max_percent: number | string | null;
  }[],
): (scaleId: string | null, value: number | null) => string | null {
  const defaultScaleId = scales.find((row) => row.is_default)?.id ?? null;

  const bandsByScale = new Map<string, { grade: string; min: number; max: number }[]>();
  for (const band of bands) {
    /**
     * 0192: an ordinal band (Excellent / Good / …) has no range. Skipping it
     * here mirrors `grade_for()`, where a null range simply never satisfies the
     * BETWEEN — so a school that adds a rating scale cannot start seeing
     * "Excellent" printed against a percentage. `Number(null)` is 0, which is
     * why this is a filter and not a coercion.
     */
    if (band.min_percent === null || band.max_percent === null) continue;
    const list = bandsByScale.get(band.scale_id) ?? [];
    list.push({
      grade: band.grade,
      min: Number(band.min_percent),
      max: Number(band.max_percent),
    });
    bandsByScale.set(band.scale_id, list);
  }

  return (scaleId, value) => {
    if (value === null) return null;
    const scale = bandsByScale.get(scaleId ?? defaultScaleId ?? '') ?? [];
    // Highest band first, so a value on a boundary resolves upward — the
    // direction a school defends to a parent (0071's reasoning).
    const band = [...scale]
      .sort((a, b) => b.min - a.min)
      .find((row) => value >= row.min && value <= row.max);
    return band?.grade ?? null;
  };
}

export interface ReportTemplate {
  id?: string;
  name: string;
  page_size: PageSize;
  html: string;
  term_id?: string | null;
  exam_id?: string | null;
  /** §3.2 and §5.3. All true unless a school has switched one off (0113). */
  show_marks?: boolean;
  show_grade?: boolean;
  show_rank?: boolean;
  show_result?: boolean;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * The template to print this card on — §5.1.
 *
 * ── Why the most specific one wins ────────────────────────────────────────
 * A Unit Test slip and a Final Term card are different documents, and a Grade 5
 * card is not a Grade 10 card. Those are three axes: the class mapping that
 * `document_template_classes` has carried since 0007, and the term and
 * assessment columns 0108 added. A template that names the assessment beats one
 * that names only the term, which beats one that names neither — so a school
 * designs one card and overrides the two occasions that differ, rather than
 * maintaining a template per class per exam.
 *
 * Passing nothing keeps 0072's behaviour: the first active template with a
 * design in it.
 */
export async function loadReportTemplate(
  examId?: string,
  classId?: string,
): Promise<ReportTemplate | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('document_templates')
    .select('id, name, page_size, html, term_id, exam_id, show_marks, show_grade, show_rank, show_result')
    .eq('kind', 'report_card')
    .eq('is_active', true)
    .order('name');

  /**
   * The rule itself lives in `report-card-resolve`, so the mapping screen can
   * run it over every assessment at once and show what will print BEFORE
   * anybody publishes. Two copies of this scoring would be two answers.
   */
  const designed = data ?? [];
  if (designed.length === 0) return null;
  if (!examId) return designed.filter((row) => row.html.trim().length > 0)[0] ?? null;

  const [{ data: exam }, { data: mappings }, claims] = await Promise.all([
    supabase.from('exams').select('term_id').eq('id', examId).maybeSingle(),
    supabase
      .from('document_template_classes')
      .select('template_id, class_id')
      .in('template_id', designed.map((row) => row.id)),
    // 0575: the terms and assessments each design serves. Read HERE rather
    // than left to the scalar columns, so a design naming three assessments
    // prints for all three and not only the one the scalar mirrors.
    loadCardClaims(supabase, designed.map((row) => row.id)),
  ]);

  const classesOfTemplate = new Map<string, Set<string>>();
  for (const row of mappings ?? []) {
    const bucket = classesOfTemplate.get(row.template_id) ?? new Set<string>();
    bucket.add(row.class_id);
    classesOfTemplate.set(row.template_id, bucket);
  }

  return resolveCard(withClaims(designed, claims), {
    examId,
    examTermId: exam?.term_id ?? null,
    classId,
    classesOfTemplate,
  }).card;
}

/**
 * Every card for one exam and one class-section, in one pass.
 *
 * Built for the whole group rather than per student because rank needs the
 * group anyway, and a class of forty printed one at a time is forty round
 * trips for the same rows.
 */
/**
 * A 1×1 transparent PNG, for an `<img>` a school has not filled in yet.
 *
 * `src=""` renders the browser's broken-image icon; this renders nothing and
 * leaves the ruled frame the design drew. Used by the photo box and by every
 * `image` commentary field (0367). A data: URI survives `sanitizeTemplateHtml`
 * — `img` allows the data scheme — and is substituted after sanitisation in any
 * case.
 */
const BLANK_PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

export async function loadReportCards(
  examId: string,
  classId: string,
  sectionId: string | null,
  options?: {
    /**
     * Also read the whole year, term by term. Off by default — it is one RPC
     * per term and no assessment card needs it. Callers turn it on when the
     * template they are about to fill actually mentions a `{{term_…}}` token,
     * which `templateWantsTerms()` answers.
     */
    withTerms?: boolean;
    /**
     * Also read every OTHER assessment of the year, per subject — the
     * consolidated card's matrix. Off by default: one `exam_results` call per
     * assessment, and a card reporting a single paper needs none of it.
     */
    withAssessments?: boolean;
    /** Also read the register — one grouped call for the whole class-section. */
    withAttendance?: boolean;
  },
): Promise<ReportCard[]> {
  const supabase = await createClient();

  let roll = supabase
    .from('students')
    .select('id, first_name, last_name, admission_no, roll_no, class_name, section, photo_url, dob')
    .eq('class_id', classId)
    .eq('status', 'active');
  if (sectionId) roll = roll.eq('section_id', sectionId);

  const [{ data: students }, marks, { data: allocations }, { data: subjects }] =
    await Promise.all([
      roll.order('roll_no', { nullsFirst: false }).order('first_name'),
      /*
       * Every mark for the class, not the first thousand.
       *
       * One row per child PER SUBJECT: a class of three hundred with six
       * subjects is eighteen hundred rows inside a single exam. Truncated, the
       * children whose rows did not arrive get a report card printed with their
       * subjects BLANK — and a card is a document handed to a family, so the
       * fault leaves the building before anybody sees it.
       */
      selectAll<{
        student_id: string;
        class_subject_id: string | null;
        subject_map_id: string | null;
        max_marks: number;
        pass_marks: number | null;
        marks_obtained: number | null;
        is_absent: boolean;
        grade: string | null;
      }>(
        () =>
          supabase
            .from('exam_marks')
            .select(
              'student_id, class_subject_id, subject_map_id, max_marks, pass_marks, marks_obtained, is_absent, grade',
            )
            .eq('exam_id', examId)
            .eq('class_id', classId),
        { label: 'exam_marks/report-cards' },
      ),
      supabase.from('class_subjects').select('id, subject_id, sort_order').eq('class_id', classId),
      supabase.from('subjects').select('id, name, is_graded'),
    ]);

  const subjectById = new Map((subjects ?? []).map((row) => [row.id, row]));
  const allocationById = new Map((allocations ?? []).map((row) => [row.id, row]));

  /**
   * ── Why a mark's subject is resolved two ways ─────────────────────────────
   * 0105 gave `exam_marks` a second lineage. A mark keyed as one whole paper
   * still points at a `class_subjects` allocation; a mark the engine totalled
   * from activities points at the 0104 mapping instead, and has no allocation
   * at all. Resolving only the first would print an empty report card for every
   * school that set its subjects up with activities — which is the way the
   * handover document expects them to.
   *
   * Co-scholastic subjects are marked ungraded so they print without moving the
   * percentage, which is what `counts_to_total` says on the mapping.
   */
  /**
   * Every subject this assessment maps for the class — not only the ones a mark
   * points at.
   *
   * ── Why the list cannot be derived from the marks ─────────────────────────
   * `exam_recalc_subject` returns early for a `grade` or `rating` map (0192: a
   * graded subject's mark is somebody's opinion, not that function's), so a
   * co-scholastic subject NEVER produces an `exam_marks` row. Reading the maps
   * off the marks therefore could not see Art & Craft, Physical Education or
   * Music at all, and the card printed six subjects for a class that teaches
   * nine — silently, with the totals still correct, which is what made it hard
   * to notice. Their grades live in `exam_activity_marks.grade` and are picked
   * up below.
   */
  const { data: maps } = await supabase
    .from('exam_subject_maps')
    .select('id, class_subject_id, sort_order, counts_to_total, grade_scale_id, entry_mode')
    .eq('exam_id', examId)
    .eq('class_id', classId);

  /**
   * Both lineages reach the same subject list now (0126): a mapped mark through
   * its `class_subjects` allocation, a manual one through its own. So the name
   * on a report card is the name on the timetable, which is the whole point of
   * having removed the second list.
   */
  const mappedAllocationIds = [...new Set((maps ?? []).map((row) => row.class_subject_id))];
  const { data: mappedAllocations } = mappedAllocationIds.length
    ? await supabase
        .from('class_subjects')
        .select('id, subject_id, sort_order')
        .in('id', mappedAllocationIds)
    : { data: [] };

  for (const row of mappedAllocations ?? []) allocationById.set(row.id, row);

  const mapById = new Map((maps ?? []).map((row) => [row.id, row]));

  /**
   * The co-scholastic rows: one grade per child per grade-only subject.
   *
   * A grade-only subject is one column ("Grade") by the way the builder makes
   * one, so the grade on the component IS the subject's grade and there is
   * nothing to total. Where a school has given it several, the last component
   * in serial order wins — the same rule the entry grid shows, and the
   * alternative (concatenating them) prints a cell no scale recognises.
   */
  const gradeOnlyMaps = (maps ?? []).filter(
    (row) => row.entry_mode === 'grade' || row.entry_mode === 'rating',
  );

  /**
   * The COMPONENTS a subject is marked out of — "Written 80", "Internal 20".
   *
   * ── Why the card could not print them until now ───────────────────────────
   * `exam_marks` is the subject TOTAL, and every line on this card came from
   * it. So a school that set English up as Written 80 + Internal 20 — which is
   * what the build screen produces, and what every CBSE card prints — could
   * show "85" and had no way to show the 68 and the 17 it is made of. The
   * marks existed the whole time, one table away, with nothing reading them.
   *
   * Both reads are for the whole class-section at once. Per student they would
   * be a round trip per child per subject, which is the shape `group-data.ts`
   * had to be rescued from.
   */
  const mapIds = (maps ?? []).map((row) => row.id);

  const [{ data: activities }, activityMarks, { data: rubrics },
    { data: rubricGradeRows }] = mapIds.length
    ? await Promise.all([
        supabase
          .from('exam_activities')
          .select('id, subject_map_id, name, serial_no, max_marks, parent_id')
          .in('subject_map_id', mapIds)
          /* Top level only. A split column's children are marked and rolled up
             into it by 0104, so printing both would print the same marks twice
             under two headings. */
          .is('parent_id', null)
          .order('serial_no'),
        /*
         * One row per child PER ACTIVITY — the sharpest multiplication in this
         * schema. A class of three hundred with fifteen activities is four and
         * a half thousand rows, of which a thousand would arrive; the grid
         * prints blank for every child after the cut.
         */
        selectAll<{
          student_id: string;
          activity_id: string;
          // NOT NULL in the schema, and used as a Map key below.
          subject_map_id: string;
          marks_obtained: number | null;
          grade: string | null;
          presence: string;
        }>(
          () =>
            supabase
              .from('exam_activity_marks')
              .select('student_id, activity_id, subject_map_id, marks_obtained, grade, presence')
              .eq('exam_id', examId)
              .in('subject_map_id', mapIds),
          { label: 'exam_activity_marks/report-cards' },
        ),
        /*
          The rubrics under those components, and what each child got (0368).
          A holistic card's subject page is almost entirely this. Read in the
          same round as the components rather than per subject, which on a card
          carrying ten activities of ten statements would be a hundred queries
          per child.
        */
        supabase
          .from('exam_rubrics')
          .select('id, activity_id, name, serial_no')
          .order('serial_no'),
        supabase
          .from('exam_rubric_grades')
          .select('student_id, rubric_id, grade')
          .eq('exam_id', examId),
      ])
    : [{ data: [] }, [], { data: [] }, { data: [] }];

  /** map id → its components, in the order the school put them. */
  type Component = { id: string; name: string; serial_no: number; max_marks: number };
  const componentsOfMap = new Map<string, Component[]>();
  for (const row of activities ?? []) {
    const bucket = componentsOfMap.get(row.subject_map_id) ?? [];
    bucket.push(row);
    componentsOfMap.set(row.subject_map_id, bucket);
  }

  const serialOf = new Map((activities ?? []).map((row) => [row.id, row.serial_no]));

  /** activity id → its rubrics, in the order the school put them. */
  const rubricsOfActivity = new Map<string, { id: string; name: string }[]>();
  for (const row of rubrics ?? []) {
    const bucket = rubricsOfActivity.get(row.activity_id) ?? [];
    bucket.push({ id: row.id, name: row.name });
    rubricsOfActivity.set(row.activity_id, bucket);
  }

  /** student id → rubric id → the grade keyed against it. */
  const rubricGrades = new Map<string, Map<string, string | null>>();
  for (const row of rubricGradeRows ?? []) {
    const forStudent = rubricGrades.get(row.student_id) ?? new Map();
    forStudent.set(row.rubric_id, row.grade);
    rubricGrades.set(row.student_id, forStudent);
  }

  /** student id → activity id → what was keyed against it. */
  const componentMarks = new Map<
    string,
    Map<string, { marks: number | null; grade: string | null; presence: string }>
  >();
  for (const row of activityMarks ?? []) {
    const forStudent = componentMarks.get(row.student_id) ?? new Map();
    forStudent.set(row.activity_id, {
      marks: row.marks_obtained === null ? null : Number(row.marks_obtained),
      grade: row.grade,
      presence: row.presence,
    });
    componentMarks.set(row.student_id, forStudent);
  }

  /**
   * student id → map id → the grade that prints for a grade-only subject.
   *
   * Built from the same rows rather than a second read. The LAST component in
   * serial order wins where a school has given the subject several — the rule
   * the entry grid shows, and the alternative (concatenating them) prints a
   * cell no scale recognises.
   */
  const gradeOnlyIds = new Set(gradeOnlyMaps.map((row) => row.id));
  const gradeByStudent = new Map<string, Map<string, { grade: string | null; absent: boolean }>>();

  for (const row of activityMarks ?? []) {
    if (!gradeOnlyIds.has(row.subject_map_id)) continue;

    const forStudent = gradeByStudent.get(row.student_id) ?? new Map();
    const held = forStudent.get(row.subject_map_id) as
      | { grade: string | null; absent: boolean; at: number }
      | undefined;
    const at = serialOf.get(row.activity_id) ?? 0;
    if (held && held.at > at) continue;

    forStudent.set(row.subject_map_id, {
      grade: row.grade,
      absent: row.presence !== 'present',
      at,
    });
    gradeByStudent.set(row.student_id, forStudent);
  }

  /**
   * Bands, grouped by the scale they belong to.
   *
   * A subject names its own scale (0104); a co-scholastic A–D and a nine-point
   * scholastic scale overlap by design, so resolving a subject's grade against
   * the wrong one is not a rounding difference — it is a different letter.
   * Loaded once for the group rather than one RPC per line.
   */
  const [{ data: allScales }, { data: allBands }] = await Promise.all([
    supabase.from('grade_scales').select('id, is_default'),
    supabase.from('grade_bands').select('scale_id, grade, min_percent, max_percent, grade_point'),
  ]);

  const gradeOn = makeGrader(allScales ?? [], allBands ?? []);

  /*
    Grade → point, for the "Grade points" metric. Keyed by grade LETTER within a
    scale: a school running a nine-point scholastic scale and a five-band
    co-scholastic one has two different "A"s, and collapsing them would print
    the wrong number against half the card.
  */
  const pointOf = new Map<string, number>();
  for (const band of allBands ?? []) {
    if (band.grade_point === null || band.grade_point === undefined) continue;
    pointOf.set(`${band.scale_id}:${band.grade}`, Number(band.grade_point));
  }

  type MarkRow = NonNullable<typeof marks>[number];

  const describeMark = (mark: MarkRow) => {
    const map = mark.subject_map_id ? mapById.get(mark.subject_map_id) : undefined;
    const allocationId = map?.class_subject_id ?? mark.class_subject_id;
    const allocation = allocationId ? allocationById.get(allocationId) : undefined;
    const subject = allocation ? subjectById.get(allocation.subject_id) : undefined;

    return {
      name: subject?.name ?? 'Subject',
      sort: map?.sort_order ?? allocation?.sort_order ?? 0,
      // The mapping may override what the subject says; without one, the
      // subject's own `is_graded` decides, as it has since 0015.
      graded: map?.counts_to_total ?? subject?.is_graded ?? true,
      scaleId: map?.grade_scale_id ?? null,
    };
  };

  const byStudent = new Map<string, typeof marks>();
  for (const mark of marks ?? []) {
    byStudent.set(mark.student_id, [...(byStudent.get(mark.student_id) ?? []), mark]);
  }

  /**
   * The class's average percentage in each subject, keyed by subject name.
   *
   * Every child's card carries the same figure, so it is computed once for the
   * group rather than per card. Keyed by NAME because that is what a line
   * already carries and what the graph block prints beside — two allocations of
   * the same subject in one class-section would be one bar, which is what a
   * reader would expect of a chart headed "English".
   */
  const classTotals = new Map<string, { sum: number; n: number }>();
  for (const mark of marks ?? []) {
    if (mark.is_absent || mark.marks_obtained === null) continue;
    const max = Number(mark.max_marks);
    if (max <= 0) continue;
    const name = describeMark(mark).name;
    const bucket = classTotals.get(name) ?? { sum: 0, n: 0 };
    bucket.sum += (Number(mark.marks_obtained) / max) * 100;
    bucket.n += 1;
    classTotals.set(name, bucket);
  }

  /*
    The best mark in the class for each subject — the "Highest mark" metric.
    Computed over the same rows `classTotals` walks, so it costs no query, and
    an absentee is not a candidate for the highest anything.
  */
  const classBest = new Map<string, number>();
  for (const mark of marks ?? []) {
    if (mark.is_absent || mark.marks_obtained === null) continue;
    const name = describeMark(mark).name;
    const value = Number(mark.marks_obtained);
    if (!classBest.has(name) || value > classBest.get(name)!) classBest.set(name, value);
  }

  const classAverage = (subject: string): number | null => {
    const bucket = classTotals.get(subject);
    return bucket && bucket.n > 0 ? bucket.sum / bucket.n : null;
  };

  /**
   * The co-scholastic subjects, named and placed once for the whole group.
   *
   * Outside the students loop because a map's name and place have nothing to do
   * with the child: resolving them per student was 120 lookups for a class of
   * forty with three graded subjects, where three will do.
   */
  const gradedSubjects = gradeOnlyMaps.map((map) => {
    const allocation = allocationById.get(map.class_subject_id);
    const subject = allocation ? subjectById.get(allocation.subject_id) : undefined;
    return {
      mapId: map.id,
      name: subject?.name ?? 'Subject',
      sort: map.sort_order ?? allocation?.sort_order ?? 0,
    };
  });

  /* `photo_url` is a storage path since 0394 and the bucket is private. Signed
     for the whole class in one call — a card is rendered by handing HTML to
     headless Chrome, which fetches images with no cookies, so a signed link is
     the only kind that resolves inside the PDF. */
  const cards: ReportCard[] = (await signOn('student-docs', students ?? [], 'photo_url')).map(
    (student) => {
    /* Not pre-sorted: the merge below sorts marked and graded lines together on
       the same key, so sorting here would only be doing it twice. */
    const mine = byStudent.get(student.id) ?? [];

    const marked: { at: number; line: ReportLine }[] = mine.map((mark) => {
      const described = describeMark(mark);
      const max = Number(mark.max_marks);
      const obtained = mark.marks_obtained === null ? null : Number(mark.marks_obtained);
      const linePercent =
        mark.is_absent || obtained === null || max <= 0 ? null : (obtained / max) * 100;

      return {
        at: described.sort,
        line: {
          subject: described.name,
          max,
          obtained,
          absent: mark.is_absent,
          pass: mark.pass_marks === null ? null : Number(mark.pass_marks),
          graded: described.graded,
          /**
           * A grade a person chose wins over one worked out from a percentage
           * (0192). It is the only grade a grade-only subject has, and on a
           * marks-and-grade subject it is a deliberate override — recomputing
           * it here would silently undo the teacher's correction on the printed
           * card while the screen still showed theirs.
           */
          grade: mark.grade ?? gradeOn(described.scaleId, linePercent),
          gradePoint: (() => {
            const letter = mark.grade ?? gradeOn(described.scaleId, linePercent);
            if (!letter || !described.scaleId) return null;
            return pointOf.get(`${described.scaleId}:${letter}`) ?? null;
          })(),
          highestMark: classBest.get(described.name) ?? null,
          classPercent: classAverage(described.name),
          /* The pieces this total is made of. Empty where the subject was keyed
             as one whole paper — it genuinely has none. */
          components: (mark.subject_map_id ? (componentsOfMap.get(mark.subject_map_id) ?? []) : [])
            .map((component) => {
              const keyed = componentMarks.get(student.id)?.get(component.id);
              /* The statements judged under this component, with this child's
                 grade against each. Absent on a marks card, which has none. */
              const statements = rubricsOfActivity.get(component.id);
              return {
                rubrics: statements?.map((rubric) => ({
                  name: rubric.name,
                  grade: rubricGrades.get(student.id)?.get(rubric.id) ?? null,
                })),
                name: component.name,
                max: Number(component.max_marks),
                obtained: keyed?.marks ?? null,
                grade: keyed?.grade ?? null,
                absent: keyed ? keyed.presence !== 'present' : false,
              };
            }),
        },
      };
    });

    /**
     * The co-scholastic rows, folded in at their own place in the subject
     * order rather than appended — the builder gives them the last sort orders
     * already, so this is where the school put them.
     *
     * A child with no grade keyed still gets a row: the subject IS on the
     * timetable, and a card that drops it says the school does not teach it.
     */
    const gradeLines: { at: number; line: ReportLine }[] = gradedSubjects.map((described) => {
      const keyed = gradeByStudent.get(student.id)?.get(described.mapId);

      return {
        at: described.sort,
        line: {
          subject: described.name,
          max: 0,
          obtained: null,
          absent: keyed?.absent ?? false,
          pass: null,
          graded: false,
          gradeOnly: true,
          grade: keyed?.grade ?? null,
          classPercent: null,
        },
      };
    });

    const lines: ReportLine[] = [...marked, ...gradeLines]
      .sort((a, b) => a.at - b.at)
      .map((row) => row.line);

    // Only graded subjects the child actually sat.
    const counted = lines.filter((line) => line.graded && !line.absent && line.obtained !== null);
    const total = counted.reduce((sum, line) => sum + (line.obtained ?? 0), 0);
    const outOf = counted.reduce((sum, line) => sum + line.max, 0);

    return {
      studentId: student.id,
      studentName: fullName(student.first_name, student.last_name),
      admissionNo: student.admission_no,
      photoUrl: student.photo_url ?? null,
      rollNo: student.roll_no,
      className: student.class_name,
      section: student.section,
      dob: student.dob,
      lines,
      total,
      outOf,
      percent: outOf > 0 ? (total / outOf) * 100 : null,
      grade: null,
      absentCount: lines.filter((line) => line.absent).length,
      failedSubjects: lines.filter(
        (line) => line.graded && line.pass !== null && line.obtained !== null && line.obtained < line.pass,
      ).length,
      graceMarks: 0,
      resultStatus: null,
      remarkSubject: null,
      subjectRemarks: [],
      comments: {},
      remarkClass: null,
      remarkPrincipal: null,
      rank: null,
      rankOf: 0,
      /*
        Nothing loaded yet. The `withTerms` / `withAssessments` blocks below
        replace these with `[]` before filling them, so a card that reaches the
        end still holding `null` was genuinely never asked for that block —
        which is the distinction `?:` could not make, and the one that let two
        callers print a ruled, headed, empty column for months.
      */
      terms: null,
      assessments: null,
      groupColumns: null,
    };
  });

  /* ---- The totals, the grade, the place and the verdict ------------------ */

  /**
   * ── Why this is not computed here ─────────────────────────────────────────
   * It used to be: the percentage, the grade from the bands, and a rank walked
   * over the section. Then 0106 gave the same job to `exam_results()`, because
   * the rank list, the pass/fail summary and the progress report all need the
   * identical answer and five implementations of "what did this child get"
   * eventually hand a family two documents that disagree.
   *
   * The per-subject lines above stay local — they are a rendering of rows this
   * function has already read, not a judgement — but every number the school
   * would have to defend now comes from one place, with the school's own rank
   * scope, tie-break, pass mode and grace policy already applied.
   */
  const { data: results } = await supabase.rpc('exam_results', {
    p_exam_id: examId,
    p_class_id: classId,
    p_section_id: sectionId,
  });

  const resultFor = new Map((results ?? []).map((row) => [row.student_id, row]));

  for (const card of cards) {
    const result = resultFor.get(card.studentId);
    if (!result) continue;

    card.total = Number(result.total);
    card.outOf = Number(result.out_of);
    card.percent = result.percent === null ? null : Number(result.percent);
    card.grade = result.grade;
    card.graceMarks = Number(result.grace_marks);
    card.resultStatus = result.result_status;
    card.failedSubjects = result.subjects_failed;
    card.rank = result.rank;
    card.rankOf = result.rank_of;
  }

  /* ---- Remarks, current version each — §5.4 ------------------------------ */

  const { data: remarks } = cards.length
    ? await supabase
        .from('exam_remarks')
        /* `subject_map_id` as well: a subject teacher's remark is about ONE
           subject, and the collapse below used to throw that away. */
        .select('student_id, remark_type, subject_map_id, text, version')
        .eq('exam_id', examId)
        .in('student_id', cards.map((card) => card.studentId))
        .order('version', { ascending: false })
    : { data: [] };

  // Ordered by version descending, so the first of each kind is the current
  // one and everything after it is the history the table exists to keep.
  /**
   * The de-dupe key carries the SUBJECT.
   *
   * ── What it used to lose ──────────────────────────────────────────────────
   * The key was `student:type`, so of N subject teachers' remarks about one
   * child exactly one survived — and which one was decided by the
   * version-descending sort, that is, by whichever teacher had revised their
   * sentence most often. Six teachers write about a child; five of them
   * vanish; the entry screen that asked each of them which subject they were
   * writing about shows all six still there.
   *
   * Every current version survives now. `remarkSubject` still carries ONE, for
   * the single `$!ds_subject_remarks` token the card vocabulary has — but it
   * is no longer a silent coin toss, and `subjectRemarks` holds the rest so a
   * design can print them per subject.
   */
  const seen = new Set<string>();
  for (const remark of remarks ?? []) {
    const key = `${remark.student_id}:${remark.remark_type}:${remark.subject_map_id ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const card = cards.find((row) => row.studentId === remark.student_id);
    if (!card) continue;
    if (remark.remark_type === 'subject_teacher') {
      card.subjectRemarks = [
        ...(card.subjectRemarks ?? []),
        { subjectMapId: remark.subject_map_id, text: remark.text },
      ];
      /* The first one met is the highest version of the first subject the
         sort reached; kept for the single-token spelling, which cannot say
         which subject it means either way. */
      card.remarkSubject ??= remark.text;
    }
    else if (remark.remark_type === 'class_teacher') card.remarkClass = remark.text;
    else if (remark.remark_type === 'principal') card.remarkPrincipal = remark.text;
    /*
      Anything else is one of the school's OWN commentary kinds (0367) — a
      holistic card is mostly these. Kept under its own key rather than folded
      into the three named ones, and printed as `$!cs_<key>`.

      No check against `report_card_comment_fields` here: a field the school has
      since retired still has sentences teachers wrote under it, and a card
      designed while it existed should still print them. The definitions table
      decides what can be ENTERED, not what may be read back.
    */
    else card.comments[remark.remark_type] = remark.text;
  }

  /**
   * Every `image` commentary field declared, whether or not a picture was
   * filed — 0367's fourth type, which had nowhere to be filled until the
   * remarks screen grew a board for it.
   *
   * ── Why a pixel and not an empty string ───────────────────────────────────
   * An image field is substituted into `<img src="$!cs_myfamily">`, and a token
   * with no value resolves to empty. `src=""` is not an empty frame — it is the
   * browser's broken-image icon, printed on every card of every child whose
   * teacher has not uploaded one yet, which is most of them for most of the
   * year. `student_photo` learned this and solves it the same way: a 1×1
   * transparent PNG leaves a ruled frame the school can paste into.
   *
   * DECLARED rather than defaulted at substitution time, because the card
   * builder reads `card.comments` and has no way to know which keys are
   * pictures. It is one query for the whole batch.
   *
   * Retired fields are deliberately not declared: a design still carrying a
   * token for one the school has withdrawn should print what was written under
   * it (the loop above already does) and nothing where nothing was.
   */
  const { data: imageFields } = cards.length
    ? await supabase
        .from('report_card_comment_fields')
        .select('field_key')
        .eq('field_type', 'image')
        .eq('is_active', true)
    : { data: [] };

  for (const field of imageFields ?? []) {
    for (const card of cards) {
      if (!card.comments[field.field_key]) card.comments[field.field_key] = BLANK_PIXEL;
    }
  }

  /* ---- The year, term by term — only when a card asks for it ------------- */

  if (options?.withTerms && cards.length > 0) {
    /*
      The terms of the session this assessment sits in, not of the year the
      clock says: a card printed in April for last year's annual exam must
      chart last year's terms, and the exam is the only thing on this page that
      knows which those are.
    */
    const { data: exam } = await supabase
      .from('exams')
      .select('academic_session_id')
      .eq('id', examId)
      .maybeSingle();

    const { data: terms } = exam
      ? await supabase
          .from('terms')
          .select('id, name')
          .eq('academic_session_id', exam.academic_session_id)
          .eq('is_active', true)
          .order('sort_order')
          .order('name')
      : { data: [] as { id: string; name: string }[] };

    /*
      `exam_term_results` is the engine the term column of every report and the
      parent portal already read. Computing the roll-up here instead would give
      a card that disagrees with the report beside it about the same child, and
      the weighting rules (0134's, and what an assessment worth nothing means)
      would then exist in two places.
    */
    const perTerm = await Promise.all(
      (terms ?? []).map(async (term) => ({
        term,
        rows: (
          await supabase.rpc('exam_term_results', {
            p_term_id: term.id,
            p_class_id: classId,
            p_section_id: sectionId,
          })
        ).data ?? [],
      })),
    );

    for (const card of cards) card.terms = [];

    for (const { term, rows } of perTerm) {
      const figures = rows
        .map((row) => (row.percent === null ? null : Number(row.percent)))
        .filter((value): value is number => value !== null);
      const classPercent = figures.length
        ? figures.reduce((sum, value) => sum + value, 0) / figures.length
        : null;

      const byStudentId = new Map(rows.map((row) => [row.student_id, row]));

      for (const card of cards) {
        const row = byStudentId.get(card.studentId);
        card.terms!.push({
          name: term.name,
          percent: row?.percent === null || row?.percent === undefined ? null : Number(row.percent),
          grade: row?.grade ?? null,
          resultStatus: row?.result_status ?? null,
          rank: row?.rank ?? null,
          rankOf: Number(row?.rank_of ?? 0),
          classPercent,
        });
      }
    }
  }

  /* ---- Every assessment of the year, per subject ------------------------- */

  /**
   * The consolidated card's matrix.
   *
   * ── Why `exam_results` per assessment and not a sum here ──────────────────
   * The per-assessment TOTAL a school prints is the one its own policy
   * produced — grace applied, the school's pass rule, its rounding. Summing
   * the lines in TypeScript would give a figure that agrees with the official
   * one until a child receives grace marks, and then quietly does not, on the
   * one document that puts both next to each other. So each assessment is
   * asked the same question the card's own totals are asked.
   *
   * One call per assessment for the whole class-section, in parallel — not per
   * child. Eight is the ceiling: a year with more assessments than that on one
   * card is a spreadsheet, and the design can only name so many columns.
   */
  if (options?.withAssessments && cards.length > 0) {
    const { data: exam } = await supabase
      .from('exams')
      .select('academic_session_id')
      .eq('id', examId)
      .maybeSingle();

    const [{ data: everyExam }, { data: sessionTerms }] = exam
      ? await Promise.all([
          supabase
            .from('exams')
            .select('id, name, term_id, sort_order, starts_on, weightage')
            .eq('academic_session_id', exam.academic_session_id),
          supabase
            .from('terms')
            .select('id, name, sort_order')
            .eq('academic_session_id', exam.academic_session_id),
        ])
      : [
          {
            data: [] as {
              id: string;
              name: string;
              term_id: string;
              sort_order: number;
              starts_on: string | null;
              weightage: number | null;
            }[],
          },
          { data: [] },
        ];

    /*
      Ordered here rather than by the database.

      `exams.sort_order` is a place WITHIN a term — Unit Test I is 1 in Term I
      and Unit Test III is 1 in Term II — so the year only reads correctly if
      the TERM sorts first. PostgREST cannot order a parent row by a column on
      an embedded one (it orders the embedded rows), so asking for
      `terms(sort_order)` silently left the columns interleaved: Unit Test I,
      Unit Test III, Unit Test II. Two flat reads and a comparison here.
    */
    const termOrder = new Map((sessionTerms ?? []).map((row) => [row.id, row.sort_order]));
    const termName = new Map((sessionTerms ?? []).map((row) => [row.id, row.name]));
    const siblings = [...(everyExam ?? [])].sort(
      (a, b) =>
        (termOrder.get(a.term_id) ?? 0) - (termOrder.get(b.term_id) ?? 0) ||
        (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
        (a.starts_on ?? '').localeCompare(b.starts_on ?? '') ||
        a.name.localeCompare(b.name),
    );

    /* Only the ones this class actually sat. An assessment mapped to other
       classes would print a ruled, empty column down the card. */
    const { data: mapped } = siblings.length
      ? await supabase
          .from('exam_subject_maps')
          .select('exam_id')
          .eq('class_id', classId)
          .in(
            'exam_id',
            siblings.map((row) => row.id),
          )
      : { data: [] };

    /*
      The scale each assessment's marks are expressed on when "scaled" is asked
      for. One read of the membership and one of the groups — not per exam.
    */
    /* Two flat reads and a map, not an embed: `exam_assessment_groups` declares
       no relationship to its members in the generated contract, so the embedded
       form does not typecheck — the same reason `dashboard-analytics` reads its
       pair separately. */
    const { data: memberships } = siblings.length
      ? await supabase
          .from('exam_assessment_group_members')
          .select('exam_id, group_id')
          .in(
            'exam_id',
            siblings.map((row) => row.id),
          )
      : { data: [] };

    const { data: groupScales } = (memberships ?? []).length
      ? await supabase
          .from('exam_assessment_groups')
          .select('id, converts_to, is_active')
          .in('id', [...new Set((memberships ?? []).map((row) => row.group_id))])
      : { data: [] };

    const convertsTo = new Map(
      (groupScales ?? [])
        .filter((row) => row.is_active)
        .map((row) => [row.id, Number(row.converts_to)]),
    );

    const scaleOf = new Map<string, number>();
    for (const row of memberships ?? []) {
      const scale = convertsTo.get(row.group_id);
      if (scale !== undefined) scaleOf.set(row.exam_id, scale);
    }
    /* No group — the assessment's own share of the term is the only scale it
       has. */
    for (const sibling of siblings) {
      if (!scaleOf.has(sibling.id) && sibling.weightage != null) {
        scaleOf.set(sibling.id, Number(sibling.weightage));
      }
    }

    const sat = new Set((mapped ?? []).map((row) => row.exam_id));
    /* Eight columns is the ceiling — a card naming more is a spreadsheet, and
       the token list only goes that far. */
    const wanted = siblings.filter((row) => sat.has(row.id)).slice(0, ASSESSMENT_SLOTS);

    /*
      Three flat reads for the WHOLE matrix, not a card load per assessment.

      Calling `loadReportCards` per sibling would be about eight round trips
      each — forty to print one consolidated card — and all it wants from them
      is a subject name, a mark and a grade. The subject is resolved the same
      way it is everywhere else: through the map when the mark carries one,
      through the allocation when it does not.
    */
    const wantedIds = wanted.map((row) => row.id);

    const [
      matrixMarks,
      { data: matrixMaps },
      { data: classAllocations },
      matrixGrades,
    ] = wantedIds.length
        ? await Promise.all([
            /*
             * Every mark across every assessment in the matrix — students ×
             * subjects × ASSESSMENTS, the largest read on any card path. The
             * year-at-a-glance card is exactly the one where truncation is
             * invisible: a column simply comes back empty and reads as "not
             * taken".
             */
            selectAll<{
              student_id: string;
              exam_id: string;
              subject_map_id: string | null;
              class_subject_id: string | null;
              marks_obtained: number | null;
              is_absent: boolean;
              grade: string | null;
              max_marks: number;
            }>(
              () =>
                supabase
                  .from('exam_marks')
                  .select(
                    'student_id, exam_id, subject_map_id, class_subject_id, marks_obtained, is_absent, grade, max_marks',
                  )
                  .in('exam_id', wantedIds)
                  .eq('class_id', classId),
              { label: 'exam_marks/report-card-matrix' },
            ),
            supabase
              .from('exam_subject_maps')
              .select('id, class_subject_id, grade_scale_id, entry_mode')
              .in('exam_id', wantedIds),
            supabase.from('class_subjects').select('id, subject_id').eq('class_id', classId),
            /*
              And the co-scholastic grades. A `grade`/`rating` subject never has
              an `exam_marks` row — 0192 — so Art & Craft, Physical Education
              and Music came back blank in every column of the matrix, on a card
              whose whole point is the year at a glance. Same union the card's
              own lines already do, applied across the assessments.
            */
            selectAll<{
              student_id: string;
              exam_id: string;
              subject_map_id: string;
              grade: string | null;
              presence: string;
            }>(
              () =>
                supabase
                  .from('exam_activity_marks')
                  .select('student_id, exam_id, subject_map_id, grade, presence')
                  .in('exam_id', wantedIds)
                  .eq('class_id', classId),
              { label: 'exam_activity_marks/report-card-matrix' },
            ),
          ])
        : [[], { data: [] }, { data: [] }, []];

    const allocationOfMatrixMap = new Map(
      (matrixMaps ?? []).map((row) => [row.id, row.class_subject_id]),
    );
    const scaleOfMatrixMap = new Map(
      (matrixMaps ?? []).map((row) => [row.id, row.grade_scale_id]),
    );
    const subjectOfAllocation = new Map(
      (classAllocations ?? []).map((row) => [row.id, subjectById.get(row.subject_id)?.name ?? '']),
    );

    /** exam id → student id → subject name → what printed. */
    const matrix = new Map<
      string,
      Map<string, Record<string, { obtained: string; grade: string; scaled: string }>>
    >();

    for (const mark of matrixMarks ?? []) {
      const allocation =
        mark.class_subject_id ??
        (mark.subject_map_id ? allocationOfMatrixMap.get(mark.subject_map_id) : null);
      const subject = allocation ? subjectOfAllocation.get(allocation) : null;
      if (!subject) continue;

      const forExam = matrix.get(mark.exam_id) ?? new Map();
      const forStudent = forExam.get(mark.student_id) ?? {};
      /* The three figures and their rules — `assessmentCell`, which the
         family's own card reads through as well so the two cannot drift. */
      forStudent[subject] = assessmentCell(
        {
          obtained: mark.marks_obtained === null ? null : Number(mark.marks_obtained),
          outOf: Number(mark.max_marks),
          absent: mark.is_absent,
          grade: mark.grade,
          scaleId: mark.subject_map_id
            ? (scaleOfMatrixMap.get(mark.subject_map_id) ?? null)
            : null,
          cardScale: scaleOf.get(mark.exam_id) ?? null,
        },
        gradeOn,
      );
      forExam.set(mark.student_id, forStudent);
      matrix.set(mark.exam_id, forExam);
    }

    const gradeOnlyIn = new Set(
      (matrixMaps ?? [])
        .filter((row) => row.entry_mode === 'grade' || row.entry_mode === 'rating')
        .map((row) => row.id),
    );

    for (const row of matrixGrades ?? []) {
      if (!gradeOnlyIn.has(row.subject_map_id)) continue;

      const allocation = allocationOfMatrixMap.get(row.subject_map_id);
      const subject = allocation ? subjectOfAllocation.get(allocation) : null;
      if (!subject) continue;

      const forExam = matrix.get(row.exam_id) ?? new Map();
      const forStudent = forExam.get(row.student_id) ?? {};
      /* No number to print — the grade IS the answer, as it is on the card's
         own co-scholastic lines. */
      /* A graded subject has no number, so it has nothing to scale either. */
      forStudent[subject] = {
        obtained: '',
        grade: row.presence === 'present' ? (row.grade ?? '') : 'AB',
        scaled: '',
      };
      forExam.set(row.student_id, forStudent);
      matrix.set(row.exam_id, forExam);
    }

    const perExam = await Promise.all(
      wanted.map(async (sibling) => ({
        sibling,
        results:
          (
            await supabase.rpc('exam_results', {
              p_exam_id: sibling.id,
              p_class_id: classId,
              p_section_id: sectionId,
            })
          ).data ?? [],
      })),
    );

    for (const card of cards) card.assessments = [];

    for (const { sibling, results } of perExam) {
      const figures = new Map(results.map((row) => [row.student_id, row]));

      for (const card of cards) {
        const row = figures.get(card.studentId);

        card.assessments!.push({
          id: sibling.id,
          name: sibling.name,
          scale: scaleOf.get(sibling.id) ?? null,
          termName: termName.get(sibling.term_id) ?? '',
          termOrder: termOrder.get(sibling.term_id) ?? 0,
          examOrder: sibling.sort_order ?? 0,
          /* Nought out of nought is not a result — it is an assessment nobody
             has sat yet, and a card printed in December must leave the Term 3
             column empty rather than reporting a zero against every child. */
          total: !row || row.out_of === null || Number(row.out_of) <= 0 ? null : Number(row.total),
          outOf: !row || row.out_of === null || Number(row.out_of) <= 0 ? null : Number(row.out_of),
          percent: row?.percent === undefined || row.percent === null ? null : Number(row.percent),
          grade: row?.grade ?? null,
          resultStatus: row?.result_status ?? null,
          bySubject: matrix.get(sibling.id)?.get(card.studentId) ?? {},
        });
      }
    }

    /* The scholastic totals and the Grand Total row — shared with the portal,
       which builds its card from its own doors and must reach the same
       figures. See `attachTermTotals`. */
    attachTermTotals(cards, gradeOn);
  }

  /* ---- The register ------------------------------------------------------ */

  if (options?.withAttendance && cards.length > 0) {
    /*
      Bounded by the SESSION, not by all time: a card for 2026-27 must not count
      the year before, and a child who repeats a class would otherwise carry
      two years of register into one figure.
    */
    const { data: examRow } = await supabase
      .from('exams')
      .select('academic_session_id')
      .eq('id', examId)
      .maybeSingle();

    const { data: session } = examRow
      ? await supabase
          .from('academic_sessions')
          .select('start_date, end_date')
          .eq('id', examRow.academic_session_id)
          .maybeSingle()
      : { data: null };

    const { data: register } = await supabase.rpc('exam_card_attendance', {
      p_class_id: classId,
      p_section_id: sectionId,
      p_from: session?.start_date ?? null,
      p_to: session?.end_date ?? null,
    });

    const byStudent = new Map((register ?? []).map((row) => [row.student_id, row]));

    for (const card of cards) {
      const row = byStudent.get(card.studentId);
      const working = Number(row?.working_days ?? 0);
      const present = Number(row?.present_days ?? 0);

      card.attendance = {
        presentDays: present,
        absentDays: Number(row?.absent_days ?? 0),
        leaveDays: Number(row?.leave_days ?? 0),
        workingDays: working,
        /* Null, not nought, where nothing has been marked — a class whose
           register has not been kept has no percentage, and printing 0% says
           every child was absent all year. */
        percent: working > 0 ? (present / working) * 100 : null,
      };
    }
  }

  /* ---- The term's combined columns — 0346's assessment groups ------------ */

  /**
   * ── Why this is loaded HERE and not by each caller ────────────────────────
   * It was the caller's job, and the result was that two of the five paths that
   * build a card never asked: the result run's PDF — the only copy a family is
   * handed — and the family's own print both drew the combined columns ruled,
   * headed and empty. `reportCardValues` cannot tell an absent list from a term
   * with no groups, so both render as a design decision rather than a fault,
   * and nobody finds out.
   *
   * `group-data.ts` says it exists so there is "one place that knows it". That
   * centralised the HOW and left the WHETHER with five callers. This moves the
   * whether as well, so a new print path gets the columns by existing.
   *
   * Unconditional, unlike `withTerms`: since 0357 this is one round trip per
   * GROUP for the whole roll — two or three for a school that uses them, and a
   * single cheap read for a school that does not.
   */
  if (cards.length > 0) {
    const columns = await loadGroupColumnsForExam(
      examId,
      cards.map((card) => card.studentId),
    );
    for (const card of cards) card.groupColumns = columns.get(card.studentId) ?? [];
  }

  return cards;
}

/**
 * The scholastic totals, from the assessments already on the card.
 *
 * ── Why this is a function and not where it was written ───────────────────
 * It lived inside `loadReportCards`, which is the one path a family's own card
 * cannot use: the engines behind that loader ask `can_access('exams')`, which a
 * guardian never holds (0567). So the portal assembles its card from its own
 * doors — and the Term I block of a CBSE card is this arithmetic, which is the
 * school's POLICY rather than a sum: which assessments belong to the term, what
 * each is worth on the card, and the grade the school's own bands give it.
 *
 * A second copy in the portal would disagree with the counter's card about one
 * term for one child, and the only person who would ever find out is the parent
 * checking the bottom line with a pencil.
 */
export function attachTermTotals(
  cards: ReportCard[],
  gradeOn: (scaleId: string | null, value: number | null) => string | null,
): void {
  /*
    The scholastic total, per subject per term.

    Added up from the assessments just attached rather than read back: they
    are the only place that knows which term each one belongs to and what it
    is worth on the card. The SCALED mark is what is summed — that is the
    figure the column headings are written in (`Half-Yearly (80)`, not the
    paper's own 100), and a total that did not add up to the columns beside it
    would be indefensible on a signed card.

    `gradeOn(null, …)` takes the school's default scale, which is what a
    term's scholastic band is judged on; a per-subject scale would be the
    scale for ONE assessment of it.
  */
  for (const card of cards) {
    const totals = new Map<string, { obtained: number; outOf: number; seen: boolean }>();

    for (const assessment of card.assessments ?? []) {
      for (const [subject, scored] of Object.entries(assessment.bySubject)) {
        const key = `${assessment.termOrder}\u0000${subject}`;
        const bucket = totals.get(key) ?? { obtained: 0, outOf: 0, seen: false };

        const mark = Number(scored.scaled === '' ? scored.obtained : scored.scaled);
        if (Number.isFinite(mark)) {
          bucket.obtained += mark;
          bucket.seen = true;
        }
        if (assessment.scale !== null) bucket.outOf += assessment.scale;

        totals.set(key, bucket);
      }
    }

    card.termTotals = [...totals.entries()].map(([key, bucket]) => {
      const [order, subject] = key.split('\u0000');
      const outOf = bucket.outOf > 0 ? bucket.outOf : null;
      /* Nothing keyed is not nought — a term nobody has sat yet leaves the
         column empty rather than reporting a zero against every child. */
      const obtained = bucket.seen ? bucket.obtained : null;
      const percent = obtained !== null && outOf ? (obtained / outOf) * 100 : null;

      return {
        termOrder: Number(order),
        subject,
        obtained,
        outOf,
        percent,
        grade: gradeOn(null, percent),
      };
    });

    /*
      And the Grand Total, by adding those up per term.

      Built from `termTotals` rather than from the assessments a second time,
      so the bottom line of the block is arithmetically the columns above it
      — which is the one thing a parent checks with a pencil.
    */
    const grand = new Map<number, { obtained: number; outOf: number; seen: boolean }>();
    for (const row of card.termTotals) {
      const bucket = grand.get(row.termOrder) ?? { obtained: 0, outOf: 0, seen: false };
      if (row.obtained !== null) {
        bucket.obtained += row.obtained;
        bucket.seen = true;
      }
      if (row.outOf !== null) bucket.outOf += row.outOf;
      grand.set(row.termOrder, bucket);
    }

    card.termGrandTotals = [...grand.entries()].map(([termOrder, bucket]) => {
      const outOf = bucket.outOf > 0 ? bucket.outOf : null;
      const obtained = bucket.seen ? bucket.obtained : null;
      const percent = obtained !== null && outOf ? (obtained / outOf) * 100 : null;
      return { termOrder, obtained, outOf, percent, grade: gradeOn(null, percent) };
    });
  }
}

/**
 * Whether a design actually charts the year.
 *
 * Asked of the TEMPLATE before the cards are loaded, so the extra RPC per term
 * is paid only by the schools whose card prints one. A plain string test rather
 * than a parse: the tokens are literal in the HTML by the time anything prints,
 * and `unansweredTokens` already treats them that way.
 */
export function templateWantsTerms(html: string | null | undefined): boolean {
  /*
    Both spellings. Designs are written in Card Codes now, and a detector that
    only saw braces would answer "no terms wanted" for every one of them — so
    the year would not be read, and `$!gp1_s1_scho_om` would print blank on a
    card that asks for nothing else. The whole failure would be invisible: no
    error, no warning, just an empty column.
  */
  return /\{\{\s*term_|\$!\{?term_/i.test(html ?? '');
}

/**
 * Whether a design prints the year's assessments side by side.
 *
 * Asked of the TEMPLATE before the cards are loaded, exactly as
 * `templateWantsTerms` is, so the extra `exam_results` call per assessment is
 * paid only by the consolidated cards that print one. Matches both the
 * per-subject columns (`{{line_exam_1}}`) and the per-assessment totals
 * (`{{exam_1_total}}`), because a design may carry either.
 */
export function templateWantsAssessments(html: string | null | undefined): boolean {
  /*
    `{{line_exam_1}}`, `{{exam_1_total}}` — and every Card Code that names an
    assessment by position, which is how a card brought across from the other
    ERP writes the whole of its mark table: `$!gp1_es1_s1_om`.
  */
  /*
    The scholastic totals belong HERE and not with the terms, which is where
    they were first put. `card.assessments` — the rows every term total is added
    up from — is filled inside the `withAssessments` block; under
    `withTerms` alone it is never initialised, so `$!gp1_s1_scho_om` would have
    printed blank on a card that asked for nothing else. Found by reading which
    block actually fills the array rather than which one sounds right.
  */
  return /\{\{\s*(line_exam_|exam_\d)|\$!\{?(line_exam_|exam_\d|gp\d+_es\d+|gp\d+_s\d+_scho|gp\d+_scho)/i.test(
    html ?? '',
  );
}

/** Whether a design prints the register. Same gating as the two above. */
export function templateWantsAttendance(html: string | null | undefined): boolean {
  /* `$!atd_pd` is the Card Code spelling of `{{attendance_present_days}}`. */
  return /\{\{\s*attendance_|\$!\{?(attendance_|atd_)/i.test(html ?? '');
}

/**
 * The grading legend, as one line of text.
 *
 * ── Why text and not a table ──────────────────────────────────────────────
 * `renderTemplate` HTML-escapes every merge value, deliberately — a token whose
 * value can contain markup is a way to smuggle markup into a document. So
 * `{{grade_key}}` is "A1 91–100 · A2 81–90 · …", which drops into whatever box
 * the designer draws for it. A school that wants the legend as a bordered table
 * draws the table in the design and puts the bands in its cells; what it cannot
 * do is have the renderer build one, and that is the right trade.
 */
export async function loadGradeKey(): Promise<string> {
  const supabase = await createClient();

  const { data: scale } = await supabase
    .from('grade_scales')
    .select('id')
    .eq('is_default', true)
    .maybeSingle();

  if (!scale) return '';

  const { data: bands } = await supabase
    .from('grade_bands')
    .select('grade, min_percent, max_percent, remark')
    .eq('scale_id', scale.id)
    .order('min_percent', { ascending: false });

  return (bands ?? [])
    .map((band) => {
      const range = `${Number(band.min_percent)}–${Number(band.max_percent)}`;
      return band.remark ? `${band.grade} ${range} (${band.remark})` : `${band.grade} ${range}`;
    })
    .join(' · ');
}

/**
 * A figure as a card prints it — whole numbers plain, halves to two places.
 *
 * Module scope rather than a closure inside `reportCardValues`, because
 * `componentCells` formats the same figures and a second copy is how two parts
 * of one card start disagreeing about whether 17 is "17" or "17.00".
 */
const number = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2));

/**
 * One cell of the year matrix — what a child scored in one subject in one
 * assessment, as the card prints it.
 *
 * ── Why this is not written where it is used ──────────────────────────────
 * Three figures, each with a rule that is easy to get subtly wrong and
 * impossible to notice: an absentee prints `AB` and not a nought, a grade
 * somebody TYPED beats one worked out from the percentage (0192), and the
 * SCALED mark is the result expressed on the scale the card totals in — `85/100`
 * in an assessment whose group converts to 80 prints 68, which is the figure
 * the combined column beside it shows.
 *
 * `loadReportCards` built these inline, and the family's own card (0567) has to
 * reach the same three figures from a different source. Two copies would agree
 * until one of them was corrected.
 *
 * A subject out of nothing is co-scholastic: the grade IS the answer, so there
 * is no mark and nothing to scale.
 */
export function assessmentCell(
  mark: {
    obtained: number | null;
    outOf: number;
    absent: boolean;
    /** A grade a person chose. Null means "work it out from the percentage". */
    grade: string | null;
    /** The subject's own scale in this assessment. */
    scaleId: string | null;
    /** What a mark here is worth on the card. Null where the assessment has no scale. */
    cardScale: number | null;
  },
  gradeOn: (scaleId: string | null, value: number | null) => string | null,
): { obtained: string; grade: string; scaled: string } {
  const { obtained, outOf, absent, cardScale } = mark;
  const percent = absent || obtained === null || outOf <= 0 ? null : (obtained / outOf) * 100;

  const scaled =
    absent || obtained === null || outOf <= 0 || cardScale === null
      ? ''
      : number(Math.round(((obtained / outOf) * cardScale + Number.EPSILON) * 100) / 100);

  return {
    obtained: absent ? 'AB' : obtained === null || outOf <= 0 ? '' : number(obtained),
    grade: mark.grade ?? gradeOn(mark.scaleId, percent) ?? '',
    scaled,
  };
}

/** How many assessment columns a consolidated card may name. */
export const ASSESSMENT_SLOTS = 8;

/**
 * One line's figures across the year, as `line_exam_N_*` cells.
 *
 * An assessment this subject was not part of resolves to an empty string, not
 * a dash: the subject genuinely was not examined then, which is a different
 * statement from "not keyed yet".
 */
function assessmentCells(
  line: ReportLine,
  assessments: ReportCard['assessments'],
): Record<string, string> {
  const cells: Record<string, string> = {};

  for (let slot = 1; slot <= ASSESSMENT_SLOTS; slot += 1) {
    const at = assessments?.[slot - 1];
    const scored = at?.bySubject[line.subject];

    cells[`line_exam_${slot}`] = scored?.obtained ?? '';
    cells[`line_exam_${slot}_grade`] = scored?.grade ?? '';
    cells[`line_exam_${slot}_marks`] = cells[`line_exam_${slot}`];
  }

  return cells;
}

/** How many component columns a design may name. */
export const COMPONENT_SLOTS = 6;

/**
 * One line's components, as `line_col_N_*` cells.
 *
 * Keyed by POSITION for the same reason `line_group_N` is: a design cannot name
 * "Internal Assessment", because the next school calls it something else — but
 * every school's second column is its second column.
 *
 * A position the subject does not have resolves to an empty string rather than
 * an em dash. The dash means "nothing keyed yet", which is true of a blank
 * Written mark and false of a subject that simply has no third column.
 */
function componentCells(line: ReportLine): Record<string, string> {
  const cells: Record<string, string> = {};

  for (let slot = 1; slot <= COMPONENT_SLOTS; slot += 1) {
    const component = line.components?.[slot - 1];

    cells[`line_col_${slot}_name`] = component?.name ?? '';
    cells[`line_col_${slot}_max`] = component ? number(component.max) : '';
    cells[`line_col_${slot}`] = !component
      ? ''
      : component.absent
        ? 'AB'
        : component.obtained === null
          ? '—'
          : number(component.obtained);
    cells[`line_col_${slot}_grade`] = component?.grade ?? '';
    // The explicit spelling of the same cell — see the note on the slots.
    cells[`line_col_${slot}_marks`] = cells[`line_col_${slot}`];
  }

  return cells;
}

/** One card's merge values and its per-subject lines. */
export function reportCardValues(
  card: ReportCard,
  context: {
    schoolName: string;
    schoolAddress: string;
    schoolPhone: string;
    /**
     * The rest of the letterhead.
     *
     * Optional, and NOT because they are unimportant — because this context is
     * built in four places and an optional field is the difference between a
     * path that has not been updated yet printing a blank crest and failing to
     * compile. Every caller supplies them; the `?` is the safety net, not the
     * intent.
     */
    schoolEmail?: string;
    schoolBoard?: string;
    schoolLogo?: string;
    schoolWebsite?: string;
    examName: string;
    /**
     * Which assessment this card is FOR.
     *
     * A consolidated card holds every assessment of the year; its marks,
     * rubrics and remarks are one assessment's. Optional so no caller breaks,
     * but every one supplies it — without it the scoped rubric codes can only
     * be written on a single-assessment card.
     */
    examId?: string;
    sessionName: string;
    signatoryName: string;
    signatoryRole: string;
    /** The legend from `loadGradeKey`. Empty when the school has drawn none. */
    gradeKey?: string;
    /** §3.2 / §5.3's switches, from the template being printed on (0113). */
    showMarks?: boolean;
    showGrade?: boolean;
    showRank?: boolean;
    showResult?: boolean;
  },
): {
  values: Record<string, string>;
  lines: Record<string, string>[];
  /** Further repeating groups — `term`, when the card was loaded with them. */
  groups: RowGroups;
} {
  /**
   * ── §3.2 and §5.3, applied here rather than in the design ─────────────────
   * A switched-off token resolves to an empty string, so the layout is
   * untouched and the switch is reversible. A school moving a class to
   * grade-only mid-year flips one switch; moving it back flips it again, and
   * the table that was working is never edited.
   *
   * Absent survives `show_marks` being off, because "AB" is not a mark — it is
   * the reason there isn't one, and a card that silently omits it tells a
   * parent their child simply has no grade in that subject.
   */
  const showMarks = context.showMarks ?? true;
  const showGrade = context.showGrade ?? true;
  const showRank = context.showRank ?? true;
  const showResult = context.showResult ?? true;

  /*
   * The combined columns, indexed once rather than searched per line. A card
   * with no groups gives an empty map and every `{{line_group_N}}` resolves to
   * '' below, which is exactly what an unused column should print.
   */
  const groupBySeq = new Map(
    (card.groupColumns ?? []).map((column) => [column.seq, column.bySubject]),
  );

  const lineValues = card.lines.map((line, index) => {
    const percent =
      line.absent || line.obtained === null ? null : (line.obtained / line.max) * 100;

    /*
     * Matched by subject NAME, which is what the group's own arithmetic groups
     * by: the two assessments behind a combined column are different
     * `exam_subject_maps` rows, so an id would match neither.
     *
     * A subject with no figure prints an em dash rather than a blank, for the
     * same reason `line_marks` does: blank reads as "this column does not
     * apply to this subject", and a dash reads as "nothing has been keyed" —
     * and in a term still being marked, the second is the true one.
     */
    const groupCells: Record<string, string> = {};
    for (const seq of [1, 2, 3, 4]) {
      const bySubject = groupBySeq.get(seq);
      groupCells[`line_group_${seq}`] = !bySubject
        ? ''
        : !showMarks
          ? ''
          : (bySubject[line.subject] ?? '—');
    }

    return {
      ...groupCells,
      line_no: String(index + 1),
      line_subject: line.subject,
      /*
        A grade-only subject leaves every number column empty rather than
        printing a dash. The dash means "nothing keyed yet", which is a true
        and useful thing to say about a marked subject and a false one about
        Art & Craft, where the grade beside it IS the answer.
      */
      line_max: line.gradeOnly || !showMarks ? '' : number(line.max),
      // AB rather than a nought: the child did not sit this paper.
      line_marks: line.gradeOnly
        ? ''
        : line.absent
          ? 'AB'
          : !showMarks
            ? ''
            : line.obtained === null
              ? '—'
              : number(line.obtained),
      line_percent:
        line.gradeOnly || !showMarks || percent === null ? '' : `${percent.toFixed(1)}%`,
      /**
       * The bar, as two widths that add to a hundred — 0349's graph block.
       *
       * Whole numbers: they land in a `width="…%"` attribute, and a print
       * engine given `76.4%` on a fixed-layout table rounds it anyway. A
       * subject with no mark gets a nought-width bar and a full-width
       * remainder, so the row still rules a line where the bar would be
       * instead of collapsing.
       *
       * Follows `show_marks` for the same reason `line_percent` does: a
       * grade-only card is grade-only, and a bar IS a percentage drawn.
       */
      line_bar: !showMarks || percent === null ? '0' : String(Math.round(percent)),
      line_bar_rest:
        !showMarks || percent === null ? '100' : String(100 - Math.round(percent)),
      line_class_percent:
        !showMarks || line.classPercent === null || line.classPercent === undefined
          ? ''
          : `${line.classPercent.toFixed(1)}%`,
      line_grade: showGrade ? (line.grade ?? '—') : '',
      line_result: line.gradeOnly
        ? ''
        : line.absent
          ? 'Absent'
          : line.pass === null || line.obtained === null
            ? ''
            : line.obtained >= line.pass
              ? 'Pass'
              : 'Fail',
      /*
        The subject's own components, by POSITION — the same argument
        `line_group_N` is keyed on. A design cannot name "Internal Assessment"
        because the next school calls it something else, but every school's
        second column is its second column.

        Six because a subject marked in more than six pieces is a spreadsheet.
        A position the subject does not have resolves to an empty string, so a
        card designed for three columns prints cleanly for a subject with two.
      */
      ...componentCells(line),
      /*
        The same subject across the year — `{{line_exam_2}}` is what this
        child scored in the second assessment. Keyed by POSITION, like every
        other repeating column on this card, because a design cannot name an
        assessment that has not been created yet.
      */
      ...assessmentCells(line, card.assessments),
    };
  });

  /*
    The year, as its own repeating group. Same shape and same rules as a
    subject line — the bar is two whole numbers, and a term with nothing keyed
    in it yet prints a ruled row with an empty bar rather than vanishing, which
    is what a card charting three terms in December has to do.
  */
  const terms = (card.terms ?? []).map((term) => ({
    term_name: term.name,
    term_percent: !showMarks || term.percent === null ? '' : `${term.percent.toFixed(1)}%`,
    term_grade: showGrade ? (term.grade ?? '—') : '',
    term_result: showResult ? (term.resultStatus ?? '') : '',
    term_rank: !showRank || term.rank === null ? '' : String(term.rank),
    term_rank_of: showRank && term.rankOf > 0 ? String(term.rankOf) : '',
    term_class_percent:
      !showMarks || term.classPercent === null ? '' : `${term.classPercent.toFixed(1)}%`,
    term_bar: !showMarks || term.percent === null ? '0' : String(Math.round(term.percent)),
    term_bar_rest:
      !showMarks || term.percent === null ? '100' : String(100 - Math.round(term.percent)),
  }));

  const bars = barRowsFrom(lineValues);

  /**
   * Every subject AGAIN, this time addressable one at a time.
   *
   * ── Why, when there is already a repeating row ────────────────────────────
   * `{{line_subject}}` repeats one `<tr>` over every subject, which is what
   * makes a card work for a class with six subjects and a class with nine
   * without being redesigned. The cost is that the design cannot say anything
   * about a PARTICULAR subject: it cannot put Hindi third, shade it, or head it
   * "Second Language — Hindi" when the timetable calls it "Hindi". Every row is
   * the same row.
   *
   * These tokens are the other half of that trade. A design that wants control
   * writes its own rows and places `{{subject_3_marks}}` where it wants the
   * figure, with its own label and its own colour beside it. A design that
   * wants a table that grows keeps using the repeating row. Both work in the
   * same card, because this is just more entries in the flat value map —
   * `renderTemplate`'s final pass resolves them anywhere in the document,
   * including inside a block-built card.
   *
   * ── Why a fixed ceiling and why empty rather than absent ──────────────────
   * `renderTemplate` leaves an UNKNOWN token in place on purpose, so a designer
   * can see which placeholder did not resolve. That is right for a typo and
   * wrong here: a school designing for nine subjects and printing a class that
   * teaches six would print `{{subject_7_name}}` down the page. So every slot
   * up to the ceiling is declared, and the unused ones resolve to an empty
   * string — the same rule a switched-off `show_marks` follows.
   *
   * Twenty because a class teaching more than twenty examined subjects is not
   * a case any board sets, and the map costs one string per slot.
   */
  const SUBJECT_SLOTS = 20;
  const indexed: Record<string, string> = { subject_count: String(card.lines.length) };

  /*
    The component HEADINGS, once for the whole card — `{{col_1_name}}` is
    "Written". Taken from the first subject that has any, because a table head
    is written once above rows that repeat, and every scholastic subject in an
    assessment is built to the same shape by the build screen. A subject with a
    different split still prints its own names through `line_col_N_name`.
  */
  /*
    The assessment columns' own headings and totals — `{{exam_1_name}}` heads
    the column, `{{exam_1_total}}` foots it. Declared for every slot so a card
    designed for three assessments prints cleanly in a year that has run two.
  */
  for (let slot = 1; slot <= ASSESSMENT_SLOTS; slot += 1) {
    const at = card.assessments?.[slot - 1];

    indexed[`exam_${slot}_name`] = at?.name ?? '';
    indexed[`exam_${slot}_total`] = !showMarks || at?.total == null ? '' : number(at.total);
    indexed[`exam_${slot}_out_of`] = !showMarks || at?.outOf == null ? '' : number(at.outOf);
    /* Both spellings. The document-wide figure has been `exam_percentage`
       since 0108, so a per-assessment `exam_1_percent` that did NOT also answer
       to `_percentage` is a trap laid for the one person who guesses right. */
    const asPercent = !showMarks || at?.percent == null ? '' : `${at.percent.toFixed(2)}%`;
    indexed[`exam_${slot}_percent`] = asPercent;
    indexed[`exam_${slot}_percentage`] = asPercent;
    indexed[`exam_${slot}_grade`] = showGrade ? (at?.grade ?? '') : '';
    indexed[`exam_${slot}_result`] = showResult ? (at?.resultStatus ?? '') : '';
  }

  /*
    The register. Empty strings rather than noughts where the card was built
    without it, so a design that mentions attendance against a path that did
    not load it prints blanks — the rule every optional group on this card
    follows — instead of telling a parent their child attended no days.
  */
  const register = card.attendance;
  // A half day counts half since 0630, so this can be 19.5 — printed with one
  // decimal at most, and exactly as before when there are no half days.
  indexed.attendance_present_days = register ? formatDays(register.presentDays) : '';
  indexed.attendance_absent_days = register ? String(register.absentDays) : '';
  indexed.attendance_leave_days = register ? String(register.leaveDays) : '';
  indexed.attendance_working_days = register ? String(register.workingDays) : '';
  indexed.attendance_percentage =
    register?.percent == null ? '' : `${register.percent.toFixed(1)}%`;

  const heads = card.lines.find((line) => (line.components?.length ?? 0) > 0);
  for (let col = 1; col <= COMPONENT_SLOTS; col += 1) {
    const component = heads?.components?.[col - 1];
    indexed[`col_${col}_name`] = component?.name ?? '';
    indexed[`col_${col}_max`] = component ? number(component.max) : '';
  }

  for (let slot = 1; slot <= SUBJECT_SLOTS; slot += 1) {
    const cells: Record<string, string> | undefined = lineValues[slot - 1];
    const at = (token: string) => cells?.[token] ?? '';

    indexed[`subject_${slot}_name`] = at('line_subject');
    indexed[`subject_${slot}_max`] = at('line_max');
    indexed[`subject_${slot}_marks`] = at('line_marks');
    indexed[`subject_${slot}_percent`] = at('line_percent');
    indexed[`subject_${slot}_percentage`] = at('line_percent');
    indexed[`subject_${slot}_grade`] = at('line_grade');
    indexed[`subject_${slot}_result`] = at('line_result');
    indexed[`subject_${slot}_class_percent`] = at('line_class_percent');
    // The bar, for a design drawing its own chart row by row.
    indexed[`subject_${slot}_bar`] = cells ? at('line_bar') : '0';
    indexed[`subject_${slot}_bar_rest`] = cells ? at('line_bar_rest') : '100';
    // And the term's combined columns for that subject — 0346's groups.
    for (const seq of [1, 2, 3, 4]) {
      indexed[`subject_${slot}_group_${seq}`] = at(`line_group_${seq}`);
    }
    /* And its components — `{{subject_2_col_1}}` is Mathematics' Written mark.
       This is the level a holistic card is built on: subject, then the pieces
       it is made of, each placeable and labellable on its own. */
    for (const col of [1, 2, 3, 4, 5, 6]) {
      indexed[`subject_${slot}_col_${col}`] = at(`line_col_${col}`);
      indexed[`subject_${slot}_col_${col}_name`] = at(`line_col_${col}_name`);
      indexed[`subject_${slot}_col_${col}_max`] = at(`line_col_${col}_max`);
      indexed[`subject_${slot}_col_${col}_grade`] = at(`line_col_${col}_grade`);
      /* `_marks` as well as the bare name. The bare one reads well in a table
         cell and the explicit one is what somebody guesses, and a vocabulary
         you have to remember the exceptions to is not a vocabulary. */
      indexed[`subject_${slot}_col_${col}_marks`] = at(`line_col_${col}`);
    }
  }

  /*
    The `$!` Card Codes, generated from the same context — see `card-codes.ts`
    for why the positions mean what they mean. They go into the SAME map, so a
    template may mix both spellings and neither can disagree with the other.

    Last, so a Card Code never shadows a document value that shares its name.
  */
  const codes = cardCodesFor(card, {
    examId: context.examId,
    assessments: (card.assessments ?? []).map((one) => ({
      id: one.id,
      name: one.name,
      scale: one.scale,
      termName: one.termName,
      termOrder: one.termOrder,
      examOrder: one.examOrder,
    })),
  }).values;

  /*
    The school's own commentary, as `cs_<key>` (0367).

    Prefixed HERE rather than stored prefixed, so a school naming a field
    `grade` gets `$!cs_grade` and the card's own `$!grade` is untouched — two
    vocabularies that can never collide however the school names things.

    Spread into `values` BEFORE the card's own keys below, so a commentary field
    can never shadow one: `cs_` makes that impossible today, and keeping the
    order right means it stays impossible if the prefix ever changes.
  */
  const commentary: Record<string, string> = {};
  for (const [key, text] of Object.entries(card.comments ?? {})) {
    commentary[`cs_${key}`] = text;
  }

  return {
    lines: lineValues,
    /*
      ALWAYS declared, even empty. A design that charts the year, filled by a
      path that did not load one, must lose those rows the way an empty line
      list loses the marks table's — a row ruled across the card with
      `{{term_name}}` still in it is what "not declared" would print instead.
    */
    groups: { term: terms, bar: bars },
    values: {
      ...commentary,
      ...codes,
      ...indexed,
      school_name: context.schoolName,
      school_address: context.schoolAddress,
      school_phone: context.schoolPhone,
      /* Empty string rather than undefined: every optional value on this card
         prints blank when it is not there, and `undefined` would leave the raw
         token on the page instead. */
      school_email: context.schoolEmail ?? '',
      school_board: context.schoolBoard ?? '',
      // Every producer passes `schools.logo_url` raw — a storage path — so it
      // is addressed once, here, for the cookie-less PDF renderer.
      school_logo: publicStorageUrl('logos', context.schoolLogo) ?? '',
      school_website: context.schoolWebsite ?? '',
      exam_name: context.examName,
      academic_year: context.sessionName,

      student_name: card.studentName,
      admission_no: card.admissionNo ?? '',
      /**
       * The child's photograph, or a transparent pixel.
       *
       * NOT an empty string: the block designer's photo box is an `<img>` in a
       * ruled frame, and `src=""` renders the browser's broken-image icon on
       * every card of every child with no photo on file — which is most of them
       * in most schools. A 1×1 transparent PNG leaves the frame empty and
       * printable, which is what a school pastes a photo into.
       *
       * A data: URI survives `sanitizeTemplateHtml` (img allows the data
       * scheme) and is substituted after sanitisation in any case.
       */
      student_photo: card.photoUrl ?? BLANK_PIXEL,
      roll_no: card.rollNo === null ? '' : String(card.rollNo),
      /* Formatted the way every other printed date on every other document in
         this product is, so one child's birthday does not read differently on
         the card and on the bonafide. */
      dob: card.dob ? formatDate(card.dob) : '',
      class: card.className ?? '',
      section: card.section ?? '',

      total_marks: showMarks ? number(card.total) : '',
      total_max: showMarks ? number(card.outOf) : '',
      // The percentage is a mark, and a grade-only card is grade-only.
      percentage: !showMarks ? '' : card.percent === null ? '—' : `${card.percent.toFixed(2)}%`,
      grade: showGrade ? (card.grade ?? '—') : '',
      // The palette offers `exam_grade` and `exam_percentage` because `grade`
      // and `percentage` were already spoken for on other documents (0108).
      // Both names resolve here, so a template designed before that keeps
      // working.
      exam_grade: showGrade ? (card.grade ?? '—') : '',
      exam_percentage: !showMarks
        ? ''
        : card.percent === null
          ? '—'
          : `${card.percent.toFixed(2)}%`,
      rank: !showRank ? '' : card.rank === null ? '—' : String(card.rank),
      rank_of: showRank ? String(card.rankOf) : '',
      grade_key: context.gradeKey ?? '',
      grace_marks: card.graceMarks > 0 ? number(card.graceMarks) : '',
      remark_subject: card.remarkSubject ?? '',
      remark_class: card.remarkClass ?? '',
      remark_principal: card.remarkPrincipal ?? '',
      subjects_counted: String(
        card.lines.filter((line) => line.graded && !line.absent && line.obtained !== null).length,
      ),
      absent_count: String(card.absentCount),
      /**
       * The school's own word for it. This used to be a hard-coded
       * "Passed"/"Needs improvement", chosen here — which meant a school whose
       * policy says "Compartment" could not print that word, and a report card
       * could disagree with the pass/fail summary about the same child. 0106
       * moved the judgement into `exam_results` and §3.5's labels with it.
       */
      result: !showResult
        ? ''
        : (card.resultStatus ?? (card.percent === null ? 'Not assessed' : '')),
      date: formatDate(new Date().toISOString().slice(0, 10)),
      signatory_name: context.signatoryName,
      signatory_role: context.signatoryRole,
    },
  };
}

/** Cards for a group, one document with a page break between each. */
export function reportCardsHtml(
  cards: { values: Record<string, string>; lines: Record<string, string>[]; groups?: RowGroups }[],
  template: ReportTemplate,
  title: string,
): { html: string; title: string; count: number } {
  const clean = sanitizeTemplateHtml(template.html);
  const sheet = pageSheet(template.page_size);

  const body = cards
    .map(
      (card, index) =>
        `<div class="card"${index < cards.length - 1 ? ' style="page-break-after:always"' : ''}>` +
        renderTemplate(clean, card.values, card.lines, card.groups) +
        '</div>',
    )
    .join('\n');

  const css = `
    @page { size: ${sheet.width} ${sheet.minHeight}; margin: 12mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font: 12px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; }
    .card { break-after: page; }
    .card:last-child { break-after: auto; }
  `;

  return {
    title,
    count: cards.length,
    html: [
      '<!doctype html><html><head><meta charset="utf-8">',
      `<title>${escapeHtml(title)}</title>`,
      `<style>${css}</style>`,
      '</head><body>',
      body,
      '<script>window.addEventListener("load",function(){window.print();});</script>',
      '</body></html>',
    ].join('\n'),
  };
}
