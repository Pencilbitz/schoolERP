import type { RuleMatrix } from '@/features/exams/rule-index';
import type { ExamPassFailConfigRow, ExamRankConfigRow } from '@/types/database';

/**
 * The cascade, in the browser — the same order the engine resolves in.
 *
 * ── Why this exists at all ────────────────────────────────────────────────
 * Four scopes state four rules and the most specific wins, which is easy to
 * describe and impossible to read off a settings screen: every page shows ONE
 * scope, and the question a school actually asks is about a PAIR. "Grade 5
 * sitting the Half-Yearly — what pass mark, whose scale, rounded how?" had no
 * answer anywhere in the product short of opening three pages and applying the
 * order in your head, which is exactly the sort of thing people get wrong
 * quietly and then print on a report card.
 *
 * ── Why it is safe to restate the order here ──────────────────────────────
 * It is not safe in general, and this file is written against the SQL rather
 * than against a memory of it:
 *
 *   `exam_rank_config` / `exam_passfail_config` (0106) —
 *       where (exam_id = $1 or exam_id is null)
 *         and (class_id = $2 or class_id is null)
 *       order by (exam_id is not null) desc, (class_id is not null) desc
 *
 *   `exam_grade_scale` (0338) — assessment, then class, then the assessment's
 *       term, then the school row, then the scale marked `is_default`.
 *
 * The engine stays the authority: nothing here is written back, and every
 * figure this produces is labelled with the scope it came from so a reader can
 * open that scope and check. `grade-scale-rules.ts` already restates the scale
 * order for the same unavoidable reason, and says so.
 */

/** Which scope an answer came from — in the order they beat one another. */
export type RuleOrigin = 'pair' | 'assessment' | 'class' | 'term' | 'school' | 'default' | 'none';

export const ORIGIN_LABELS: Record<RuleOrigin, string> = {
  pair: 'this assessment, for this class',
  assessment: 'the assessment',
  class: 'the class',
  term: 'the term',
  school: 'the school rule',
  default: 'the default scale',
  none: 'the product defaults',
};

export interface Resolved<T> {
  /** The row in force, or null when nothing has ever been written. */
  row: T | null;
  origin: RuleOrigin;
}

/**
 * What the engine uses when no row exists anywhere — the `coalesce` list at the
 * top of `exam_results_all`, stated once so the screen and the engine cannot
 * disagree about an unconfigured school.
 */
export const RANK_FALLBACK = {
  enabled: true,
  scope: 'class',
  exclude_co_scholastic: true,
  tie_break_subject_id: null,
  subject_rank: false,
  marks_source: 'obtained',
  measure: 'percent',
  include_failed: true,
  passed_first: false,
  skip_ranks: true,
} as const;

export const PASS_FALLBACK = {
  mode: 'each_subject',
  min_subject_percent: 33,
  min_aggregate_percent: 33,
  grace_max_marks: 0,
  grace_max_subjects: 0,
  compartment_max_subjects: 0,
  label_pass: 'Pass',
  label_fail: 'Fail',
  label_compartment: 'Compartment',
} as const;

/**
 * One pass over the config rows, in the order the SQL's `order by` produces.
 *
 * Both scope columns nullable means four shapes can match, and the pair row —
 * one assessment for one class — wins outright. No screen writes one today,
 * but the table permits it and the engine honours it, so a resolver that
 * pretended it could not exist would be wrong exactly when it mattered.
 */
function resolveScoped<T extends { exam_id: string | null; class_id: string | null }>(
  rows: T[],
  examId: string | null,
  classId: string | null,
): Resolved<T> {
  const at = (exam: string | null, klass: string | null) =>
    rows.find((row) => (row.exam_id ?? null) === exam && (row.class_id ?? null) === klass) ?? null;

  if (examId && classId) {
    const pair = at(examId, classId);
    if (pair) return { row: pair, origin: 'pair' };
  }
  if (examId) {
    const exam = at(examId, null);
    if (exam) return { row: exam, origin: 'assessment' };
  }
  if (classId) {
    const klass = at(null, classId);
    if (klass) return { row: klass, origin: 'class' };
  }
  const school = at(null, null);
  if (school) return { row: school, origin: 'school' };
  return { row: null, origin: 'none' };
}

export function resolveRank(
  matrix: RuleMatrix,
  examId: string | null,
  classId: string | null,
): Resolved<ExamRankConfigRow> {
  return resolveScoped(matrix.rank, examId, classId);
}

export function resolvePass(
  matrix: RuleMatrix,
  examId: string | null,
  classId: string | null,
): Resolved<ExamPassFailConfigRow> {
  return resolveScoped(matrix.pass, examId, classId);
}

export interface ResolvedScale {
  scaleId: string | null;
  scaleName: string | null;
  origin: RuleOrigin;
}

/**
 * `exam_grade_scale(exam, class)` — assessment, class, the assessment's term,
 * the school row, then whichever scale carries `is_default`.
 *
 * The term is not a parameter for the same reason the SQL refuses one: it is a
 * property of the assessment, and a caller passing both invites the pair that
 * disagree. Asking about a class with no assessment chosen therefore skips the
 * term step, which is what the class genuinely resolves to across a session
 * whose assessments sit in different terms.
 */
export function resolveScale(
  matrix: RuleMatrix,
  examId: string | null,
  classId: string | null,
): ResolvedScale {
  const named = (scaleId: string | null, origin: RuleOrigin): ResolvedScale => ({
    scaleId,
    scaleName: scaleId ? (matrix.scaleName[scaleId] ?? null) : null,
    origin,
  });

  const byExam = examId
    ? (matrix.scale.find((row) => row.exam_id === examId)?.scale_id ?? null)
    : null;
  if (byExam) return named(byExam, 'assessment');

  const byClass = classId
    ? (matrix.scale.find((row) => row.class_id === classId)?.scale_id ?? null)
    : null;
  if (byClass) return named(byClass, 'class');

  const termId = examId ? (matrix.examTerm[examId] ?? null) : null;
  const byTerm = termId
    ? (matrix.scale.find((row) => row.term_id === termId)?.scale_id ?? null)
    : null;
  if (byTerm) return named(byTerm, 'term');

  const bySchool =
    matrix.scale.find((row) => !row.term_id && !row.class_id && !row.exam_id)?.scale_id ?? null;
  if (bySchool) return named(bySchool, 'school');

  return named(matrix.defaultScaleId, matrix.defaultScaleId ? 'default' : 'none');
}

/* -------------------------------------------------------------------------- */
/* The arithmetic the screens preview                                         */
/* -------------------------------------------------------------------------- */

/** `public.round_result_percent()` — a ceiling and a floor, not a "round half". */
export function roundPercent(value: number, mode: string, decimals: number): number {
  if (mode === 'none') return Number(value.toFixed(2));
  const factor = 10 ** decimals;
  if (mode === 'up') return Number((Math.ceil(value * factor) / factor).toFixed(decimals));
  if (mode === 'down') return Number((Math.floor(value * factor) / factor).toFixed(decimals));
  return Number((Math.round(value * factor) / factor).toFixed(decimals));
}

export interface PreviewSubject {
  name: string;
  marks: number;
  outOf: number;
}

export interface PreviewPass {
  /** Marks handed to the subjects closest to passing, in the engine's order. */
  grace: number[];
  graceTotal: number;
  subjectsFailed: number;
  total: number;
  outOf: number;
  percent: number;
  status: 'pass' | 'fail' | 'compartment';
}

export interface PassRuleView {
  mode: string;
  min_subject_percent: number;
  min_aggregate_percent: number;
  grace_max_marks: number;
  grace_max_subjects: number;
  compartment_max_subjects: number;
  /**
   * The ROUNDING is the grading scale's, not the pass rule's (0573/0574).
   * Optional so a raw config row can still be judged; absent means the
   * engine's default, half up to two places.
   */
  round_mode?: string | null;
  round_decimals?: number | null;
}

/**
 * One child judged by a pass rule, exactly as `exam_results_all` judges them.
 *
 * ── The two things that are easy to get wrong ─────────────────────────────
 * Grace is not spread: a subject short by no more than `grace_max_marks` has
 * its shortfall closed ENTIRELY, and the closest-to-passing go first, up to
 * `grace_max_subjects` of them. And the percentage that decides the aggregate
 * is the ROUNDED one — which is why a rounding rule can turn a fail into a
 * pass, and why the two previews on this screen read the same function.
 */
export function judge(subjects: PreviewSubject[], rule: PassRuleView): PreviewPass {
  const shortfalls = subjects.map((subject) => {
    const needs = (subject.outOf * rule.min_subject_percent) / 100;
    return Math.max(0, needs - subject.marks);
  });

  // The engine orders the eligible shortfalls ascending and closes the first N.
  const eligible = shortfalls
    .map((shortfall, index) => ({ index, shortfall }))
    .filter((entry) => entry.shortfall > 0 && entry.shortfall <= rule.grace_max_marks)
    .sort((a, b) => a.shortfall - b.shortfall)
    .slice(0, rule.grace_max_subjects);

  const grace = shortfalls.map(() => 0);
  for (const entry of eligible) grace[entry.index] = entry.shortfall;

  const graceTotal = grace.reduce((sum, value) => sum + value, 0);
  const subjectsFailed = shortfalls.filter(
    (shortfall, index) => shortfall - grace[index] > 0,
  ).length;

  const total = subjects.reduce((sum, subject, index) => sum + subject.marks + grace[index], 0);
  const outOf = subjects.reduce((sum, subject) => sum + subject.outOf, 0);
  const percent =
    outOf > 0
      ? roundPercent((total * 100) / outOf, rule.round_mode ?? 'half_up', rule.round_decimals ?? 2)
      : 0;

  const failsSubjects = rule.mode !== 'aggregate' && subjectsFailed > 0;
  const failsAggregate = rule.mode !== 'each_subject' && percent < rule.min_aggregate_percent;

  let status: PreviewPass['status'] = 'pass';
  if (failsSubjects || failsAggregate) {
    status =
      rule.compartment_max_subjects > 0 &&
      subjectsFailed > 0 &&
      subjectsFailed <= rule.compartment_max_subjects &&
      percent >= rule.min_aggregate_percent
        ? 'compartment'
        : 'fail';
  }

  return { grace, graceTotal, subjectsFailed, total, outOf, percent, status };
}

export interface RankRuleView {
  enabled: boolean;
  scope: string;
  measure: string;
  marks_source: string;
  include_failed: boolean;
  passed_first: boolean;
  skip_ranks: boolean;
}

export interface RankCandidate {
  name: string;
  percent: number;
  marks: number;
  scaled: number;
  passed: boolean;
}

export interface RankedCandidate extends RankCandidate {
  place: number | null;
  /** Why no place, when there is none. */
  withheld: 'failed' | null;
}

/**
 * The rank window of `exam_results_all`, over a handful of made-up children.
 *
 * ── Why a row with no place still sits in the order ───────────────────────
 * `rank()` counts every row the window sees, so a child who is not entitled to
 * a place still CONSUMES one — which is the whole reason eligibility is the
 * first sort key in the SQL rather than a `where`. A preview that filtered the
 * failed children out would show 1-2-3 where the engine prints 1-2-4, and the
 * setting being previewed is precisely the one that makes the difference.
 */
export function rankAll(
  candidates: RankCandidate[],
  rule: RankRuleView,
): { rows: RankedCandidate[]; rankedOf: number } {
  const eligible = (row: RankCandidate) => rule.include_failed || row.passed;

  const figure = (row: RankCandidate) =>
    rule.marks_source === 'scaled'
      ? row.scaled
      : rule.measure === 'marks'
        ? row.marks
        : row.percent;

  const ordered = [...candidates].sort((a, b) => {
    const byEligible = Number(!eligible(a)) - Number(!eligible(b));
    if (byEligible) return byEligible;
    if (rule.passed_first) {
      const byPassed = Number(!a.passed) - Number(!b.passed);
      if (byPassed) return byPassed;
    }
    const byFigure = figure(b) - figure(a);
    if (byFigure) return byFigure;
    return a.name.localeCompare(b.name);
  });

  const rankedOf = candidates.filter(eligible).length;

  let lastKey: string | null = null;
  let lastPlace = 0;
  let dense = 0;

  const rows = ordered.map((row, index): RankedCandidate => {
    if (!rule.enabled || rule.scope === 'subject' || !eligible(row)) {
      return { ...row, place: null, withheld: eligible(row) ? null : 'failed' };
    }

    // The window's own tie key: everything the order compares before the name.
    const key = `${rule.passed_first ? Number(row.passed) : ''}:${figure(row)}`;
    if (key !== lastKey) {
      lastKey = key;
      dense += 1;
      lastPlace = index + 1;
    }

    return { ...row, place: rule.skip_ranks ? lastPlace : dense, withheld: null };
  });

  return { rows, rankedOf };
}

/* -------------------------------------------------------------------------- */
/* The class the previews are drawn on                                        */
/* -------------------------------------------------------------------------- */

/**
 * Six children, built to separate the settings rather than to look plausible.
 *
 * ── Why a made-up class ───────────────────────────────────────────────────
 * The rules are written BEFORE the paper is sat — that is the whole point of a
 * settings screen — so a preview drawn from real marks is blank exactly when
 * somebody is deciding, and says nothing about grace in a school where
 * everybody passed. These six are chosen so that every switch on the screen
 * visibly moves something:
 *
 *   Ishaan  tops on obtained marks — his two hundred-mark papers carry him.
 *   Diya    tops on scaled marks — even across five papers, weaker in the 100s.
 *           The two of them swap first and second when "Ranked from" changes.
 *   Kavya   tie exactly, on every measure, so the shared place is always
 *   Vihaan  visible and "skip the shared place" is never a dead switch.
 *   Sara    two marks short in Maths — carried the moment grace is allowed.
 *   Rohan   nineteen short — never carried, so "rank children who did not
 *           pass" always has somebody to act on.
 *
 * The papers are deliberately unequal (two out of 100, three out of 50): a
 * roll where every subject is out of the same marks cannot show the difference
 * between obtained and scaled at all, which is the one pair of settings a
 * school most often picks by guessing.
 */
export const SAMPLE_SUBJECTS = ['English', 'Maths', 'Science', 'Social', 'Hindi'] as const;

export const SAMPLE_OUT_OF = [100, 100, 50, 50, 50] as const;

export const SAMPLE_ROLL: { name: string; marks: number[] }[] = [
  { name: 'Ishaan', marks: [96, 94, 30, 33, 35] },
  { name: 'Diya', marks: [71, 68, 48, 47, 49] },
  { name: 'Kavya', marks: [55, 58, 30, 29, 31] },
  { name: 'Vihaan', marks: [58, 55, 30, 29, 31] },
  { name: 'Sara', marks: [45, 31, 25, 24, 27] },
  { name: 'Rohan', marks: [40, 14, 26, 28, 30] },
];
