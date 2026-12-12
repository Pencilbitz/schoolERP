import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import type { RuleScaleOption } from '@/features/exams/grade-scale-rule-panel';
import {
  systemsForBoard,
  systemsForSchool,
  type ScaleSystem,
} from '@/features/exams/scale-presets';
import { schoolBoards } from '@/features/school/boards';
import type { Database, GradeScaleKind } from '@/types/database';

/**
 * What every scope page needs to draw the grading-scale panel: the scales to
 * choose from, the rule written at this scope, and the scale the scope
 * actually resolves to today.
 *
 * ── Why the resolution is repeated here ───────────────────────────────────
 * `exam_grade_scale()` in the database is the authority — it is what the
 * results engine calls, and no screen may disagree with it — but a page cannot
 * ask it about a scope that has no assessment (a term, or a class before any
 * exam exists). So the same four-step order is spelled out over the rules this
 * loader already has in hand: assessment, class, term, school, and finally the
 * scale marked `is_default`. One order, stated twice, in the two places that
 * genuinely cannot share code.
 */
export interface ScaleRuleView {
  scales: RuleScaleOption[];
  /** The rule written at exactly this scope, if there is one. */
  ruleScaleId: string | null;
  /** What the scope grades against today, wherever that came from. */
  effectiveScaleId: string | null;
  /**
   * What it WOULD grade against with its own rule removed — which is what the
   * "follow the rule above" card has to describe. Reading `effectiveScaleId`
   * there says "today that is X" about the very rule the button would delete.
   */
  inheritedScaleId: string | null;
}

export async function loadScaleRules(
  supabase: SupabaseClient<Database>,
  scope: { termId?: string | null; classId?: string | null; examId?: string | null },
): Promise<ScaleRuleView> {
  const [{ data: scaleRows }, { data: bands }, { data: rules }] = await Promise.all([
    supabase
      .from('grade_scales')
      .select('id, name, scale_kind, is_default, round_mode, round_decimals')
      .eq('is_active', true)
      .order('is_default', { ascending: false })
      .order('sort_order')
      .order('name'),
    supabase
      .from('grade_bands')
      .select('scale_id, grade, min_percent, max_percent, is_pass, color, sort_order')
      .order('sort_order')
      .order('min_percent', { ascending: false, nullsFirst: false }),
    supabase.from('exam_grade_scale_rules').select('term_id, class_id, exam_id, scale_id'),
  ]);

  const scales: RuleScaleOption[] = (scaleRows ?? []).map((scale) => ({
    id: scale.id,
    name: scale.name,
    kind: scale.scale_kind as GradeScaleKind,
    isDefault: scale.is_default,
    roundMode: scale.round_mode,
    roundDecimals: scale.round_decimals,
    bands: (bands ?? [])
      .filter((band) => band.scale_id === scale.id)
      .map((band) => ({
        grade: band.grade,
        minPercent: band.min_percent,
        maxPercent: band.max_percent,
        isPass: band.is_pass,
        color: band.color,
      })),
  }));

  const at = (
    match: (row: { term_id: string | null; class_id: string | null; exam_id: string | null }) => boolean,
  ) => (rules ?? []).find(match)?.scale_id ?? null;

  const examRule = scope.examId ? at((row) => row.exam_id === scope.examId) : null;
  const classRule = scope.classId ? at((row) => row.class_id === scope.classId) : null;
  const termRule = scope.termId ? at((row) => row.term_id === scope.termId) : null;
  const schoolRule = at((row) => !row.term_id && !row.class_id && !row.exam_id);

  const ruleScaleId = scope.examId
    ? examRule
    : scope.classId
      ? classRule
      : scope.termId
        ? termRule
        : schoolRule;

  const defaultScaleId = scales.find((scale) => scale.isDefault)?.id ?? null;

  const effectiveScaleId =
    examRule ?? classRule ?? termRule ?? schoolRule ?? defaultScaleId ?? null;

  /*
    The same order with this scope's own rule taken out. An assessment falls
    back through the class and the term; a class through the term and the
    school; a term and the school through the default scale.
  */
  const inheritedScaleId = scope.examId
    ? (classRule ?? termRule ?? schoolRule ?? defaultScaleId)
    : scope.classId
      ? (termRule ?? schoolRule ?? defaultScaleId)
      : scope.termId
        ? (schoolRule ?? defaultScaleId)
        : defaultScaleId;

  return { scales, ruleScaleId, effectiveScaleId, inheritedScaleId };
}

/** Every scope that names a scale — for the "who does it differently" board. */
export async function loadScaleRuleScopes(supabase: SupabaseClient<Database>) {
  const { data } = await supabase
    .from('exam_grade_scale_rules')
    .select('term_id, class_id, exam_id, scale_id');
  return data ?? [];
}

/**
 * Which exam system a rule screen is being read in.
 *
 * ── Why a scope can answer this differently from the school ───────────────
 * 0226 let a school follow more than one board and let a CLASS name its own
 * (`classes.board`, where null means "whatever the school's is"). A school
 * running a CBSE wing and an IGCSE wing has two pass marks and two sets of
 * grading bands, and the one that should be offered first on Grade 10's rule
 * page is Grade 10's — not whichever board happens to be first in the school's
 * list.
 *
 * Only decides what is offered FIRST. Every starting point stays available:
 * see `rulePresetsFor`.
 */
export async function loadExamSystem(
  supabase: SupabaseClient<Database>,
  scope: { classId?: string | null } = {},
): Promise<ScaleSystem | null> {
  const [{ data: school }, { data: klass }] = await Promise.all([
    supabase.from('schools').select('board, boards').limit(1).maybeSingle(),
    scope.classId
      ? supabase.from('classes').select('board').eq('id', scope.classId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  // The class's own board wins where it names one, and is ignored where the
  // catalogue has never heard of it — a typo must not silence the school's.
  const own = klass?.board ? systemsForBoard(klass.board) : [];
  if (own.length > 0) return own[0];

  return systemsForSchool(school ? schoolBoards(school) : [])[0] ?? null;
}

