import 'server-only';

import { notFound } from 'next/navigation';

import { loadExamSystem } from '@/features/exams/grade-scale-rules';
import type { PolicyScopeView } from '@/features/exams/results-policy';
import type { ScaleRounding } from '@/features/exams/results-policy';
import { loadScopeIndex, type ScopeRow } from '@/features/exams/rule-index';
import type { ScaleSystem } from '@/features/exams/scale-presets';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { ExamPassFailConfigRow, ExamRankConfigRow } from '@/types/database';

/**
 * Everything the Rank page and the Pass page load — one loader, because the
 * two pages differ only in which panel they put the rows in front of.
 *
 * ── The scope contract ─────────────────────────────────────────────────────
 * `?class=<id>` edits one class's rule, `?exam=<id>` one assessment's, and
 * neither means the school's own row — the common rule every scope follows
 * until it states otherwise. The rows loaded here are exactly the rows the
 * database resolvers coalesce (`exam_rank_config`, `exam_passfail_config`,
 * 0106), so what the page calls "follows the school rule" is what the engine
 * will actually do.
 */
export interface RulePageData {
  scope: PolicyScopeView;
  scopeName: string;
  rank: ExamRankConfigRow | null;
  passFail: ExamPassFailConfigRow | null;
  schoolRank: ExamRankConfigRow | null;
  schoolPass: ExamPassFailConfigRow | null;
  subjects: { value: string; label: string }[];
  classes: { id: string; name: string }[];
  exams: { id: string; name: string; termName: string | null }[];
  /** Every scope stating its OWN rank / pass rule, for the overrides strip. */
  overrides: {
    rank: (ScopeRow & { kind: 'class' | 'exam' })[];
    pass: (ScopeRow & { kind: 'class' | 'exam' })[];
  };
  system: ScaleSystem | null;
  /**
   * The rounding the engine will actually apply at this scope — the resolved
   * grading scale's own, or the engine default. The previews judge with it,
   * so a boundary child cannot pass on screen and fail on the card.
   */
  rounding: ScaleRounding;
  canEdit: boolean;
}

export async function loadRulePage(params: {
  classId: string | null;
  examId: string | null;
}): Promise<RulePageData> {
  const session = await requirePage('exams');
  const supabase = await createClient();
  const { classId, examId } = params;

  /*
    One scope at a time: an exam param wins over a class param rather than
    combining, because a rule row scoped to BOTH (0106 allows it) is a corner
    no screen offers — the register never writes one, and offering the pair
    here would create rows the overview table cannot explain.
  */
  const rankQuery = supabase.from('exam_rank_configs').select('*');
  const passQuery = supabase.from('exam_passfail_configs').select('*');

  const [
    { data: rank },
    { data: passFail },
    { data: schoolRank },
    { data: schoolPass },
    { data: subjects },
  ] = await Promise.all([
    examId
      ? rankQuery.eq('exam_id', examId).is('class_id', null).maybeSingle()
      : classId
        ? rankQuery.eq('class_id', classId).is('exam_id', null).maybeSingle()
        : rankQuery.is('class_id', null).is('exam_id', null).maybeSingle(),
    examId
      ? passQuery.eq('exam_id', examId).is('class_id', null).maybeSingle()
      : classId
        ? passQuery.eq('class_id', classId).is('exam_id', null).maybeSingle()
        : passQuery.is('class_id', null).is('exam_id', null).maybeSingle(),
    supabase
      .from('exam_rank_configs')
      .select('*')
      .is('class_id', null)
      .is('exam_id', null)
      .maybeSingle(),
    supabase
      .from('exam_passfail_configs')
      .select('*')
      .is('class_id', null)
      .is('exam_id', null)
      .maybeSingle(),
    supabase.from('subjects').select('id, name').eq('is_active', true).order('name'),
  ]);

  const year = await getAcademicYear();
  const [index, canEdit, system] = await Promise.all([
    loadScopeIndex(supabase, year.selected?.id ?? null),
    canEditNow(session, 'exams'),
    // The class's own board where one is named (0226); the school's otherwise.
    loadExamSystem(supabase, classId ? { classId } : {}),
  ]);

  /*
    The scale the engine will grade this scope with, asked of the SAME resolver
    the engine uses (`exam_grade_scale`), so the previews cannot round by a
    different rule than the card. Any failure — the helper not being callable,
    no scale, no rounding stated — falls to the engine default, which is also
    what the engine itself does.
  */
  let rounding: ScaleRounding = { round_mode: 'half_up', round_decimals: 2 };
  try {
    const { data: scaleId } = await supabase.rpc('exam_grade_scale', {
      p_exam_id: examId,
      p_class_id: classId,
    });
    if (scaleId) {
      const { data: scale } = await supabase
        .from('grade_scales')
        .select('round_mode, round_decimals')
        .eq('id', scaleId)
        .maybeSingle();
      if (scale?.round_mode) {
        rounding = {
          round_mode: scale.round_mode,
          /* 0574's rule: the decimals are only the scale's where the MODE is
             the scale's too — the pair is one answer, never half-inherited. */
          round_decimals: scale.round_decimals ?? 2,
        };
      }
    }
  } catch {
    /* the default stands */
  }

  const klass = classId ? index.classes.find((row) => row.id === classId) : null;
  const exam = examId ? index.exams.find((row) => row.id === examId) : null;
  // A stale link — last year's class, a deleted assessment — is a miss, not
  // a quiet fall-through to editing the school rule under the wrong heading.
  if (classId && !klass) notFound();
  if (examId && !exam) notFound();

  const scope: PolicyScopeView = exam
    ? { examId, label: exam.name, inheritsFrom: 'the class and school rules' }
    : klass
      ? { classId, label: klass.name, inheritsFrom: 'the school rule' }
      : { label: 'this school', inheritsFrom: 'the product defaults' };

  const termName = new Map(index.terms.map((row) => [row.id, row.name]));

  return {
    scope,
    scopeName: exam?.name ?? klass?.name ?? 'The whole school',
    // The scope's OWN row in every case — for the school scope, the school row
    // IS its own row, so no fallback arithmetic belongs here. What a scope
    // inherits is the panels' business, seeded from schoolRank/schoolPass.
    rank: rank ?? null,
    passFail: passFail ?? null,
    schoolRank,
    schoolPass,
    subjects: (subjects ?? []).map((row) => ({ value: row.id, label: row.name })),
    classes: index.classes.map((row) => ({ id: row.id, name: row.name })),
    exams: index.exams.map((row) => ({
      id: row.id,
      name: row.name,
      termName: termName.get(index.matrix.examTerm[row.id] ?? '') ?? null,
    })),
    overrides: {
      rank: [
        ...index.classes.map((row) => ({ ...row, kind: 'class' as const })),
        ...index.exams.map((row) => ({ ...row, kind: 'exam' as const })),
      ].filter((row) => row.ownRank),
      pass: [
        ...index.classes.map((row) => ({ ...row, kind: 'class' as const })),
        ...index.exams.map((row) => ({ ...row, kind: 'exam' as const })),
      ].filter((row) => row.ownPass),
    },
    system,
    rounding,
    canEdit,
  };
}
