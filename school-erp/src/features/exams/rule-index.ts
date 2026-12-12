import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import type {
  Database,
  ExamPassFailConfigRow,
  ExamRankConfigRow,
} from '@/types/database';

/**
 * Every scope in the session, and what each one actually does.
 *
 * ── Why the screen loads all of them and not just the overrides ───────────
 * "Where do I change the pass mark for Grade 9" was answerable only by knowing
 * that Grade 9 had an override; a class following the school rule appeared
 * nowhere, so the screen that listed exceptions was no help at all to somebody
 * looking for a class. The table lists every class and every assessment, says
 * what each grades and passes by today, and marks the ones that state it
 * themselves — so the same list answers "where do I go" and "what is
 * different", which used to be two different questions with one answer between
 * them.
 *
 * ── Why the raw rows come back too ────────────────────────────────────────
 * A row here describes one scope in isolation, which is the wrong shape for
 * the question the cascade actually raises: "Grade 5 sitting the Half-Yearly —
 * which of the four scopes is each rule coming from?" Nothing could answer it,
 * because the answer is a function of a PAIR and every screen only ever held
 * one scope. `matrix` is the same rows this loader already reads, handed over
 * unsummarised so `rule-resolver.tsx` can run the resolution client-side for
 * any pair the reader picks — no round trip, and no second statement of the
 * order that could drift from this one.
 */
export interface ScopeRow {
  id: string;
  name: string;
  /** Rules stated at this scope itself. */
  ownRank: boolean;
  ownPass: boolean;
  ownScale: boolean;
  /** What it resolves to today. */
  scaleName: string | null;
  passMark: number | null;
  ranks: boolean;
  /*
    No `rounding` here. The overview table had a column for it and it printed
    the same figure down every row — rounding is the grading SCALE's since
    0574, so the scale column already decides it.
  */
  /** A line of detail under the name — the term an assessment sits in, and so on. */
  note: string | null;
}

/**
 * The rule rows themselves, keyed only by the scope columns that address them.
 *
 * Deliberately not narrowed: the resolver prints every field of whichever row
 * wins, so a column added to either config table reaches the screen by being
 * added to the panel that draws it, and not by being threaded through here.
 */
export interface RuleMatrix {
  rank: ExamRankConfigRow[];
  pass: ExamPassFailConfigRow[];
  scale: {
    term_id: string | null;
    class_id: string | null;
    exam_id: string | null;
    scale_id: string;
  }[];
  /** An assessment's term, because a scale falls through it — `null` if it has none. */
  examTerm: Record<string, string | null>;
  /** The scale a school with no rule at all grades against. */
  defaultScaleId: string | null;
  /** Names, so the resolver can say where an answer came from. */
  scaleName: Record<string, string>;
}

export interface ScopeIndex {
  classes: ScopeRow[];
  exams: ScopeRow[];
  terms: ScopeRow[];
  matrix: RuleMatrix;
}

const EMPTY_MATRIX: RuleMatrix = {
  rank: [],
  pass: [],
  scale: [],
  examTerm: {},
  defaultScaleId: null,
  scaleName: {},
};

export async function loadScopeIndex(
  supabase: SupabaseClient<Database>,
  sessionId: string | null,
): Promise<ScopeIndex> {
  if (!sessionId) return { classes: [], exams: [], terms: [], matrix: EMPTY_MATRIX };

  const [
    { data: classes },
    { data: exams },
    { data: terms },
    { data: rankRows },
    { data: passRows },
    { data: scaleRules },
    { data: scales },
  ] = await Promise.all([
    supabase
      .from('classes')
      .select('id, name')
      .eq('academic_session_id', sessionId)
      .order('sort_order')
      .order('name'),
    supabase
      .from('exams')
      .select('id, name, term_id, status')
      .eq('academic_session_id', sessionId)
      .order('starts_on', { nullsFirst: false })
      .order('name'),
    supabase
      .from('terms')
      .select('id, name')
      .eq('academic_session_id', sessionId)
      .order('sort_order')
      .order('name'),
    // `*` rather than the handful of columns the table needs: the resolver
    // prints the winning row in full, and a narrowed select is how a rule
    // added to the schema silently stops being shown.
    supabase.from('exam_rank_configs').select('*'),
    supabase.from('exam_passfail_configs').select('*'),
    supabase.from('exam_grade_scale_rules').select('term_id, class_id, exam_id, scale_id'),
    supabase.from('grade_scales').select('id, name, is_default'),
  ]);

  const scaleName = new Map((scales ?? []).map((row) => [row.id, row.name]));
  const defaultScale = (scales ?? []).find((row) => row.is_default) ?? null;

  const rankAt = (examId: string | null, classId: string | null) =>
    (rankRows ?? []).find(
      (row) => (row.exam_id ?? null) === examId && (row.class_id ?? null) === classId,
    ) ?? null;
  const passAt = (examId: string | null, classId: string | null) =>
    (passRows ?? []).find(
      (row) => (row.exam_id ?? null) === examId && (row.class_id ?? null) === classId,
    ) ?? null;
  const scaleAt = (key: 'term_id' | 'class_id' | 'exam_id', id: string | null) =>
    (scaleRules ?? []).find((row) => (row[key] ?? null) === id) ?? null;

  const schoolRank = rankAt(null, null);
  const schoolPass = passAt(null, null);
  const schoolScale =
    (scaleRules ?? []).find((row) => !row.term_id && !row.class_id && !row.exam_id) ?? null;

  const termName = new Map((terms ?? []).map((row) => [row.id, row.name]));
  const examsInTerm = new Map<string, number>();
  for (const exam of exams ?? []) {
    if (!exam.term_id) continue;
    examsInTerm.set(exam.term_id, (examsInTerm.get(exam.term_id) ?? 0) + 1);
  }

  const describe = (
    id: string,
    name: string,
    own: {
      rank: ReturnType<typeof rankAt>;
      pass: ReturnType<typeof passAt>;
      scale: { scale_id: string } | null;
    },
    inheritedScaleId: string | null,
    note: string | null,
  ): ScopeRow => {
    const rank = own.rank ?? schoolRank;
    const pass = own.pass ?? schoolPass;
    const resolvedScale =
      own.scale?.scale_id ?? inheritedScaleId ?? schoolScale?.scale_id ?? defaultScale?.id ?? null;

    return {
      id,
      name,
      ownRank: Boolean(own.rank),
      ownPass: Boolean(own.pass),
      ownScale: Boolean(own.scale),
      scaleName: resolvedScale ? (scaleName.get(resolvedScale) ?? null) : null,
      // The figure a person is actually looking for: the aggregate when that is
      // what decides, the per-subject mark otherwise.
      passMark: pass
        ? Number(pass.mode === 'aggregate' ? pass.min_aggregate_percent : pass.min_subject_percent)
        : 33,
      ranks: rank ? rank.enabled : true,
      note,
    };
  };

  return {
    classes: (classes ?? []).map((row) =>
      describe(
        row.id,
        row.name,
        { rank: rankAt(null, row.id), pass: passAt(null, row.id), scale: scaleAt('class_id', row.id) },
        null,
        null,
      ),
    ),
    exams: (exams ?? []).map((row) =>
      describe(
        row.id,
        row.name,
        { rank: rankAt(row.id, null), pass: passAt(row.id, null), scale: scaleAt('exam_id', row.id) },
        // An assessment with no scale of its own falls through its term before
        // it reaches the school — the same order `exam_grade_scale()` uses.
        row.term_id ? (scaleAt('term_id', row.term_id)?.scale_id ?? null) : null,
        [row.term_id ? termName.get(row.term_id) : 'No term', row.status]
          .filter(Boolean)
          .join(' · '),
      ),
    ),
    terms: (terms ?? []).map((row) => {
      const held = examsInTerm.get(row.id) ?? 0;
      return {
        id: row.id,
        name: row.name,
        ownRank: false,
        ownPass: false,
        ownScale: Boolean(scaleAt('term_id', row.id)),
        scaleName: (() => {
          const resolved =
            scaleAt('term_id', row.id)?.scale_id ?? schoolScale?.scale_id ?? defaultScale?.id ?? null;
          return resolved ? (scaleName.get(resolved) ?? null) : null;
        })(),
        passMark: null,
        ranks: true,
        note: held === 1 ? '1 assessment' : `${held} assessments`,
      };
    }),
    matrix: {
      rank: rankRows ?? [],
      pass: passRows ?? [],
      scale: scaleRules ?? [],
      examTerm: Object.fromEntries((exams ?? []).map((row) => [row.id, row.term_id ?? null])),
      defaultScaleId: defaultScale?.id ?? null,
      scaleName: Object.fromEntries(scaleName),
    },
  };
}
