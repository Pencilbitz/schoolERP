import type { PassFailConfigInput, RankConfigInput } from '@/features/exams/masters-schema';
import type { ScaleStage, ScaleSystem } from '@/features/exams/scale-presets';

/**
 * How Indian boards judge a result, as starting points.
 *
 * ── Why these are written down ────────────────────────────────────────────
 * The pass rule is six numbers and three words, and every one of them differs
 * by board: CBSE and ICSE pass at 33%, ISC at 35% with a 40% aggregate, most
 * state boards at 35%, and a great many schools hold their own papers to 40%.
 * CBSE prints a whole number where a school's own card often prints two
 * decimals, and rounding decides whether 89.5% is an A. CBSE places a candidate
 * failing one subject in compartment and calls a plain fail an Essential
 * Repeat; a primary card fails nobody at all.
 *
 * None of that is derivable from the form. It was being typed in from memory,
 * nine fields at a time, by somebody who had the board's circular open in
 * another window — and a wrong pass mark is a child failed who passed.
 *
 * ── What a preset deliberately does NOT claim ─────────────────────────────
 * Grace marks. Every board moderates, and none of them publishes "five marks
 * across one subject" as a standing allowance — that is a school's own rule, so
 * presets leave it at zero and the school adds its own. The one preset that
 * sets grace says in its note that it is a school convention and not a board's.
 *
 * Where a board's real rule cannot be expressed by these fields — CISCE passes
 * a candidate on English plus three best subjects — the note says so rather
 * than the preset pretending. A head teacher who knows the rule cannot be
 * helped by a screen that is confidently wrong about it.
 *
 * `scale-presets.ts` is the same idea for the grading bands, and shares the
 * `ScaleSystem` and `ScaleStage` vocabulary so one board answer narrows both.
 */

export interface ResultRulePreset {
  key: string;
  label: string;
  /** One line, in the terms the decision is made in. */
  hint: string;
  systems: readonly ScaleSystem[] | 'any';
  stages: readonly ScaleStage[] | 'any';
  /** The real-world rule, including what it cannot express. */
  note: string;
  /** Every field of the pass rule, so applying one leaves nothing half-set. */
  pass: PassFailConfigInput;
}

/** Defaults every preset starts from, so a field is never accidentally omitted. */
const base: PassFailConfigInput = {
  mode: 'each_subject',
  min_subject_percent: 33,
  min_aggregate_percent: 33,
  grace_max_marks: 0,
  grace_max_subjects: 0,
  compartment_max_subjects: 0,
  label_pass: 'Pass',
  label_fail: 'Fail',
  label_compartment: 'Compartment',
};

const rule = (over: Partial<PassFailConfigInput>): PassFailConfigInput => ({ ...base, ...over });

export const RESULT_RULE_PRESETS: ResultRulePreset[] = [
  /*
    One entry for IX to XII, and not two.

    It was two — "CBSE IX–X" and "CBSE XI–XII" — and every number in them was
    identical, because CBSE passes both halves at 33% per subject and
    compartments one subject in both. They differed in the fail LABEL alone, so
    a school that picked the senior rule and typed CBSE's own wording into it
    was then told by the panel that it was on the secondary rule. Two shapes a
    matcher cannot tell apart are one shape with a note.
  */
  {
    key: 'cbse-secondary',
    label: 'CBSE IX–XII',
    hint: '33% in every subject, one subject in compartment, whole numbers on the card.',
    systems: ['cbse', 'nios'],
    stages: ['secondary', 'senior'],
    note: 'CBSE passes at 33% of the subject total, with theory and practical counted together. A candidate who fails one subject goes to compartment. The 33% is for each subject, and CBSE states no total requirement at all. Essential Repeat is the wording CBSE itself prints. Change it to Fail if that reads better on your senior card.',
    pass: rule({
      mode: 'each_subject',
      min_subject_percent: 33,
      compartment_max_subjects: 1,
      label_fail: 'Essential Repeat',
    }),
  },
  {
    key: 'cbse-primary',
    label: 'CBSE I–VIII',
    hint: 'No student is detained, so the result reads as support rather than a fail.',
    systems: ['cbse', 'state', 'nios', 'nep'],
    stages: ['foundational', 'primary', 'middle'],
    note: 'No class up to VIII is normally detained, so the words matter more than the number. A card that says “Needs support” tells a parent what to do. “Fail” tells them nothing they can act on. Set the pass mark to 0 if the card must never show a shortfall at all.',
    pass: rule({
      mode: 'each_subject',
      min_subject_percent: 33,
      label_pass: 'Promoted',
      label_fail: 'Needs support',
      label_compartment: 'Needs support',
    }),
  },
  {
    key: 'icse',
    label: 'ICSE (Class X)',
    hint: '33% in each subject and a 35% aggregate, which is the closest these fields allow.',
    systems: ['cisce'],
    stages: ['secondary'],
    note: 'The CISCE rule is a pass in English plus the three best other subjects with a 35% total. No single setting on this screen can say that, because the NUMBER of subjects is part of the rule. This is the closest it can get, so a school issuing its own ICSE-style card should check the borderline candidates by hand.',
    pass: rule({
      mode: 'both',
      min_subject_percent: 33,
      min_aggregate_percent: 35,
    }),
  },
  {
    key: 'isc',
    label: 'ISC (Class XII)',
    hint: '35% per subject and a 40% aggregate. Both move up from ICSE.',
    systems: ['cisce'],
    stages: ['senior'],
    note: 'ISC passes at 35% in each of four subjects including English, with a 40% aggregate. This is the one place where a CISCE school\'s two halves genuinely differ, which is why this is a separate starting point.',
    pass: rule({
      mode: 'both',
      min_subject_percent: 35,
      min_aggregate_percent: 40,
    }),
  },
  {
    key: 'state',
    label: 'State board',
    hint: '35% in every subject. What most states state.',
    systems: ['state'],
    stages: ['middle', 'secondary', 'senior'],
    note: 'Most state boards pass at 35% rather than CBSE\'s 33%, and print a division beside the result, such as Distinction, First or Second. The division comes from the grading scale, not from here. See the Divisions shape under Grading scales.',
    pass: rule({
      mode: 'each_subject',
      min_subject_percent: 35,
    }),
  },
  {
    key: 'igcse',
    label: 'IGCSE / Cambridge',
    hint: 'A grade 4 or a C, which is the standard pass, with Ungraded below it.',
    systems: ['igcse'],
    stages: ['secondary', 'senior'],
    note: 'Cambridge awards a grade rather than passing or failing a candidate, and U means ungraded. 40% is where a 4, and the legacy E, sits on most schools\' own cut-off. Cambridge sets its real boundaries for each series, so an internal card is always an approximation.',
    pass: rule({
      mode: 'each_subject',
      min_subject_percent: 40,
      label_pass: 'Awarded',
      label_fail: 'Ungraded',
    }),
  },
  {
    key: 'ib',
    label: 'IB Diploma',
    hint: 'A 4 is the pass, which this product reads as 50%.',
    systems: ['ib'],
    stages: ['senior'],
    note: 'The Diploma is awarded on points across subjects and on the core, not on a percentage in each subject. The 50% here only mirrors where a grade 4 falls on the school\'s own translation. This screen does not calculate the Diploma result itself.',
    pass: rule({
      mode: 'each_subject',
      min_subject_percent: 50,
      label_pass: 'Awarded',
      label_fail: 'Not awarded',
    }),
  },
  {
    key: 'internal-40',
    label: 'The school’s own papers',
    hint: '40% in each subject, to two decimals. This is not a board rule, but a common school rule.',
    systems: 'any',
    stages: 'any',
    note: 'A unit test or a weekly paper is the school’s own, and plenty of schools hold their own papers to a higher mark than the board holds the final one. Two decimals rather than whole numbers, because an internal mark is a measurement and not a certificate.',
    pass: rule({
      mode: 'each_subject',
      min_subject_percent: 40,
    }),
  },
  {
    key: 'aggregate-only',
    label: 'Promotion on the aggregate',
    hint: 'One subject may be weak if the total carries it. 40% overall.',
    systems: 'any',
    stages: 'any',
    note: 'For a promotion decision rather than a board result. The child is judged on what they scored across the whole year, so one bad paper does not detain them. No board states its result this way, but a great many schools decide promotion this way.',
    pass: rule({
      mode: 'aggregate',
      min_aggregate_percent: 40,
    }),
  },
  {
    key: 'grace-five',
    label: '33% with five marks of grace',
    hint: 'Carries a child who is a few marks short in one subject.',
    systems: 'any',
    stages: 'any',
    note: 'A school convention, and NOT a board’s. Boards moderate a whole paper instead of publishing a standing allowance. Five marks go to the subject closest to passing, the shortfall is closed fully or not at all, and the marks on the sheet are never rewritten.',
    pass: rule({
      mode: 'each_subject',
      min_subject_percent: 33,
      grace_max_marks: 5,
      grace_max_subjects: 1,
    }),
  },
];

/* -------------------------------------------------------------------------- */
/* Rank conventions                                                           */
/* -------------------------------------------------------------------------- */

export interface RankRulePreset {
  key: string;
  label: string;
  hint: string;
  note: string;
  rank: RankConfigInput;
}

const rankBase: RankConfigInput = {
  enabled: true,
  scope: 'class',
  exclude_co_scholastic: true,
  tie_break_subject_id: '',
  subject_rank: false,
  marks_source: 'obtained',
  measure: 'percent',
  include_failed: true,
  passed_first: false,
  skip_ranks: true,
};

/**
 * How schools publish a place.
 *
 * No Indian board publishes a rank — CBSE stopped declaring merit lists in
 * 2017 and NEP 2020 argues against ranking children at all — so unlike the
 * pass rule there is no board answer to look up. These are the four shapes
 * schools actually ask for, and the first of them is "do not publish one",
 * which is a real and increasingly common answer rather than a disabled state.
 */
export const RANK_RULE_PRESETS: RankRulePreset[] = [
  {
    key: 'none',
    label: 'Do not publish a rank',
    hint: 'No place is computed, so no card can print one.',
    note: 'No board declares a rank, and NEP 2020 argues against ranking children against each other at all. A school that reports progress rather than position should choose this option, and nothing else on this panel then matters.',
    rank: { ...rankBase, enabled: false },
  },
  {
    key: 'class',
    label: 'A place in the class',
    hint: '1st, 2nd, 2nd, 4th across the whole class, counting every student.',
    note: 'What most schools follow. The whole class is put in one order. Co-scholastic subjects are left out, so an art grade does not change an academic position. If two children share second place, the next child gets fourth. This is what a board prints when it prints a rank at all.',
    rank: { ...rankBase, scope: 'class', skip_ranks: true, include_failed: true },
  },
  {
    key: 'section',
    label: 'A place in the section',
    hint: 'Each section ranked on its own, so 10-A and 10-B both have a first.',
    note: 'For a class split into sections taught by different teachers. One order across two hundred children means little to a parent, but a section of forty means something.',
    rank: { ...rankBase, scope: 'section' },
  },
  {
    key: 'scaled',
    label: 'Fair across unequal papers',
    hint: 'Every subject brought to a common hundred before the order is taken.',
    note: 'Use this where the subjects are not marked out of the same total. On obtained marks, a 100-mark paper moves the order twice as far as a 50-mark one, so the child who is strong in the big subject comes out ahead. On scaled marks every subject counts equally, which favours the all-rounder.',
    rank: { ...rankBase, marks_source: 'scaled', measure: 'percent' },
  },
  {
    key: 'passed-only',
    label: 'Only the children who passed',
    hint: 'A child who did not pass gets no place, and is out of the denominator.',
    note: 'Keeps a place meaningful where several children did not clear the paper. “3 of 28” then counts the 28 who could be ranked, not the whole class. A child in compartment is not a pass here, so they lose their place too.',
    rank: { ...rankBase, include_failed: false, passed_first: false },
  },
];

/* -------------------------------------------------------------------------- */
/* Narrowing                                                                  */
/* -------------------------------------------------------------------------- */

const reaches = <T,>(list: readonly T[] | 'any', value: T | null) =>
  list === 'any' || value === null || list.includes(value);

/**
 * The starting points that can be right for a board and a stage.
 *
 * The board-independent ones always qualify, for the reason `presetsFor` gives
 * in `scale-presets.ts`: a CBSE school still sets its own weekly papers, and
 * hiding "the school's own papers" because it named a board would be the filter
 * working against the person using it. The board's own come first.
 */
export function rulePresetsFor(filter: {
  system?: ScaleSystem | null;
  stage?: ScaleStage | null;
}): ResultRulePreset[] {
  const matched = RESULT_RULE_PRESETS.filter(
    (preset) =>
      reaches(preset.systems, filter.system ?? null) &&
      reaches(preset.stages, filter.stage ?? null),
  );
  if (!filter.system) return matched;
  return [
    ...matched.filter((preset) => preset.systems !== 'any'),
    ...matched.filter((preset) => preset.systems === 'any'),
  ];
}

export const rulePresetByKey = (key: string): ResultRulePreset | null =>
  RESULT_RULE_PRESETS.find((preset) => preset.key === key) ?? null;

export const rankPresetByKey = (key: string): RankRulePreset | null =>
  RANK_RULE_PRESETS.find((preset) => preset.key === key) ?? null;

/**
 * Which preset a rule as it stands matches, if any.
 *
 * Compared on the fields a preset actually sets rather than on the whole row,
 * so a school that took the CBSE rule and then added its own grace marks is
 * still shown as "CBSE IX–X, changed" instead of silently matching nothing. The
 * labels are part of it: "Essential Repeat" versus "Fail" is the difference
 * between a CBSE card and a generic one.
 */
export function matchRulePreset(values: PassFailConfigInput): ResultRulePreset | null {
  const same = (a: PassFailConfigInput, b: PassFailConfigInput) =>
    a.mode === b.mode &&
    Number(a.min_subject_percent) === Number(b.min_subject_percent) &&
    Number(a.min_aggregate_percent) === Number(b.min_aggregate_percent) &&
    Number(a.grace_max_marks) === Number(b.grace_max_marks) &&
    Number(a.compartment_max_subjects) === Number(b.compartment_max_subjects) &&
    /* Rounding is the grading scale's business now (0573/0574), so it is no
       longer part of what makes two pass rules the same rule. */
    a.label_pass === b.label_pass &&
    a.label_fail === b.label_fail;

  return RESULT_RULE_PRESETS.find((preset) => same(preset.pass, values)) ?? null;
}

/** The same question for the rank rule. */
export function matchRankPreset(values: RankConfigInput): RankRulePreset | null {
  // A disabled rule matches "do not publish" whatever else is set, because
  // nothing else on the panel has any effect once it is off.
  if (values.enabled === false) return rankPresetByKey('none');

  return (
    RANK_RULE_PRESETS.find(
      (preset) =>
        preset.rank.enabled !== false &&
        preset.rank.scope === values.scope &&
        preset.rank.marks_source === values.marks_source &&
        preset.rank.measure === values.measure &&
        preset.rank.include_failed === values.include_failed &&
        preset.rank.passed_first === values.passed_first &&
        preset.rank.skip_ranks === values.skip_ranks &&
        preset.rank.exclude_co_scholastic === values.exclude_co_scholastic,
    ) ?? null
  );
}
