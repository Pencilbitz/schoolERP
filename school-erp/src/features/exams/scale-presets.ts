import type { ExamRoundMode, GradeScaleKind } from '@/types/database';

/**
 * The grading scales Indian schools actually print, as starting points.
 *
 * Presets rather than an empty table because "draw your grading scale" from
 * nothing is the step people abandon — and because the shapes are not a matter
 * of taste. A CBSE school prints A1 at 91 and passes at 33; the same letters on
 * a state board marksheet pass at 35; CISCE prints numbers where 1 is best and
 * 9 is a fail, which is the opposite direction to everything else. Getting one
 * of those boundaries wrong is a wrong grade on a real report card, so the
 * boundaries are written down here once rather than typed by each school.
 *
 * ── Why they live here and not in the screen that draws them ──────────────
 * Three screens offer them — the create-a-scale wizard, the band editor and the
 * exam wizard's step 2 — and two hand-kept copies of "the CBSE scale" is the
 * shape that grades 87% as B on one report card and B+ on another. One list,
 * every caller.
 *
 * ── Why a preset carries a board, a purpose and a stage ───────────────────
 * Twenty shapes in one flat grid is worse than five, because the person
 * choosing has to read all twenty to find out which three are even candidates.
 * The school already told us its boards (`schools.boards`, 0226) and knows
 * whether it is grading a paper or a co-scholastic activity, so the wizard asks
 * those two questions and shows the three or four shapes that can be right.
 *
 * ── The `.99` convention ──────────────────────────────────────────────────
 * A band's top is the next band's bottom minus 0.01, because `grade_for()` in
 * the database matches `percent >= min and percent <= max` and an overlap is
 * refused outright — 87 may not be both B1 and B2. The editor's gap check uses
 * the same 0.01, so a scale drawn this way reports neither a gap nor an
 * overlap.
 */

/** The exam system a shape belongs to. `schools.boards` maps onto this. */
export type ScaleSystem = 'cbse' | 'cisce' | 'state' | 'igcse' | 'ib' | 'nios' | 'nep';

/** What the scale is put against. Decides which shapes can possibly be right. */
export type ScalePurpose = 'scholastic' | 'co_scholastic' | 'division' | 'verdict';

/** Which classes a shape suits, in the Indian naming. */
export type ScaleStage = 'foundational' | 'primary' | 'middle' | 'secondary' | 'senior';

export const SCALE_SYSTEMS: readonly ScaleSystem[] = [
  'cbse',
  'cisce',
  'state',
  'igcse',
  'ib',
  'nios',
  'nep',
] as const;

export const SCALE_SYSTEM_LABELS: Record<ScaleSystem, string> = {
  cbse: 'CBSE',
  cisce: 'ICSE / ISC',
  state: 'State board',
  igcse: 'IGCSE',
  ib: 'IB',
  nios: 'NIOS',
  nep: 'NEP holistic',
};

export const SCALE_SYSTEM_HINTS: Record<ScaleSystem, string> = {
  cbse: 'A1 to E on a 10-point grade point, and a pass at 33%.',
  cisce: 'Numbers where 1 is best and 9 is a fail. ICSE passes at 33%, ISC at 35%.',
  state: 'Letters or divisions, and a pass at 35% in most states.',
  igcse: 'Cambridge — 9 to 1, or the older A* to G.',
  ib: 'Seven points in the Diploma, eight criterion levels in the MYP, descriptors in the PYP.',
  nios: 'Open schooling. The same A1 to E bands CBSE prints.',
  nep: 'The Holistic Progress Card — where a child has reached, not what they scored.',
};

export const SCALE_PURPOSES: readonly ScalePurpose[] = [
  'scholastic',
  'co_scholastic',
  'division',
  'verdict',
] as const;

export const SCALE_PURPOSE_LABELS: Record<ScalePurpose, string> = {
  scholastic: 'Subject marks',
  co_scholastic: 'Co-scholastic & activities',
  division: 'The whole result',
  verdict: 'Cleared or not',
};

export const SCALE_PURPOSE_HINTS: Record<ScalePurpose, string> = {
  scholastic:
    'A paper with a mark on it — the letter printed beside each subject on the report card.',
  co_scholastic:
    'Art, work education, health, conduct. Picked by the teacher from a list, never calculated.',
  division:
    'Distinction, First Division — the one word for the whole year. It is worked out from the total, not from a single paper.',
  verdict: 'Two bands at the pass mark, for a paper that is only ever cleared or not.',
};

export const SCALE_STAGES: readonly ScaleStage[] = [
  'foundational',
  'primary',
  'middle',
  'secondary',
  'senior',
] as const;

export const SCALE_STAGE_LABELS: Record<ScaleStage, string> = {
  foundational: 'Pre-primary & I–II',
  primary: 'III–V',
  middle: 'VI–VIII',
  secondary: 'IX–X',
  senior: 'XI–XII',
};

export interface PresetBand {
  grade: string;
  /** Empty on an ordinal preset, where a band covers no range. */
  from: string;
  to: string;
  point: string;
  remark: string;
  isPass: boolean;
}

export interface ScalePreset {
  key: string;
  label: string;
  hint: string;
  kind: GradeScaleKind;
  /** The boards this shape belongs to. `'any'` means it fits all of them. */
  systems: readonly ScaleSystem[] | 'any';
  purpose: ScalePurpose;
  /** The classes it suits. `'any'` means every stage. */
  stages: readonly ScaleStage[] | 'any';
  /**
   * The mark the lowest passing band starts at, or null where the shape has no
   * pass mark at all. What `retunePassMark` moves, and what the wizard states
   * out loud — it is the single most-varied number in Indian grading.
   */
  passMark: number | null;
  /**
   * What the board rounds a mark to before it is matched against these bands
   * (0573), or null to follow the school's result rule.
   *
   * Part of the shape and not an afterthought: CBSE prints a whole number, so
   * 90.6% is an A1 on a CBSE card and a B1 on a card that does not round. The
   * boundary and the rounding are one answer about one board, and offering the
   * boundaries without the rounding is offering half of it.
   *
   * Null on every ordinal shape — a list is picked from, so there is no
   * percentage to round, and `gradeScaleSchema` refuses the pair.
   */
  rounding: { mode: ExamRoundMode; decimals: number } | null;
  /** The real-world rule behind the shape, in one sentence. */
  note: string;
  bands: PresetBand[];
}

const band = (
  grade: string,
  from: string,
  to: string,
  point: string,
  remark: string,
  isPass = true,
): PresetBand => ({ grade, from, to, point, remark, isPass });

/** An ordinal band — a label in a list, covering no range of marks. */
const label = (grade: string, remark: string, isPass = true): PresetBand =>
  ({ grade, from: '', to: '', point: '', remark, isPass });

export const SCALE_PRESETS: ScalePreset[] = [
  /* ---------------------------------------------------------------- CBSE -- */
  {
    key: 'cbse',
    label: 'CBSE 8-point (A1–E)',
    hint: 'A1 at 91 down to E, on a 10-point grade point. The scholastic scale most schools print.',
    kind: 'percent',
    systems: ['cbse', 'nios'],
    purpose: 'scholastic',
    stages: ['secondary', 'senior'],
    passMark: 33,
    rounding: { mode: 'half_up', decimals: 0 },
    note: 'CBSE passes at 33% of the subject total, with theory and practical taken together. So D is the lowest band a child can pass on.',
    bands: [
      band('A1', '91', '100', '10', 'Outstanding'),
      band('A2', '81', '90.99', '9', 'Excellent'),
      band('B1', '71', '80.99', '8', 'Very good'),
      band('B2', '61', '70.99', '7', 'Good'),
      band('C1', '51', '60.99', '6', 'Fair'),
      band('C2', '41', '50.99', '5', 'Satisfactory'),
      band('D', '33', '40.99', '4', 'Needs work'),
      band('E', '0', '32.99', '0', 'Unsatisfactory', false),
    ],
  },
  {
    key: 'cbse-primary',
    label: 'CBSE 5-point (I–VIII)',
    hint: 'A to E on twenty-point bands, and nothing printed as a fail.',
    kind: 'percent',
    systems: ['cbse', 'nios'],
    purpose: 'scholastic',
    stages: ['foundational', 'primary', 'middle'],
    // No band here is a fail, so there is no pass boundary to move. Stated as
    // null rather than 31 so the wizard's pass-mark control is honestly
    // disabled instead of offering a change it cannot make.
    passMark: null,
    rounding: { mode: 'half_up', decimals: 0 },
    note: 'Classes up to VIII are not ordinarily detained, so every band here is printed as a pass. Tick the bottom one off if your school holds children back at V or VIII.',
    bands: [
      band('A', '91', '100', '5', 'Outstanding'),
      band('B', '71', '90.99', '4', 'Very good'),
      band('C', '51', '70.99', '3', 'Good'),
      band('D', '31', '50.99', '2', 'Needs work'),
      band('E', '0', '30.99', '1', 'Needs much more work'),
    ],
  },
  {
    key: 'cbse-coscholastic',
    label: 'CBSE co-scholastic (A–C)',
    hint: 'Three grades, picked by the teacher. Work education, art, health and physical education.',
    kind: 'ordinal',
    systems: ['cbse', 'nios'],
    purpose: 'co_scholastic',
    stages: ['secondary', 'senior'],
    passMark: null,
    rounding: null,
    note: 'CBSE grades the co-scholastic areas of IX and X on a 3-point scale, and it does not fail anyone on them. So no band here is a fail.',
    bands: [
      label('A', 'Consistently strong'),
      label('B', 'Takes part willingly'),
      label('C', 'Needs encouragement'),
    ],
  },
  {
    key: 'cbse-coscholastic-five',
    label: 'Co-scholastic 5-point (A–E)',
    hint: 'Five grades for activities and conduct in the primary and middle years.',
    kind: 'ordinal',
    systems: ['cbse', 'state', 'nios'],
    purpose: 'co_scholastic',
    stages: ['foundational', 'primary', 'middle'],
    passMark: null,
    rounding: null,
    note: 'The same five letters the scholastic card carries, so a parent reads one alphabet down the page.',
    bands: [
      label('A', 'Outstanding'),
      label('B', 'Very good'),
      label('C', 'Good'),
      label('D', 'Needs work'),
      label('E', 'Needs much more work'),
    ],
  },

  /* --------------------------------------------------------------- CISCE -- */
  {
    key: 'cisce-icse',
    label: 'ICSE grades 1–9 (Class X)',
    hint: 'Numbers, best first: 1 and 2 are Very good, 3 to 5 Credit, 6 and 7 Pass, 8 and 9 a fail.',
    kind: 'percent',
    systems: ['cisce'],
    purpose: 'scholastic',
    stages: ['secondary'],
    passMark: 33,
    rounding: { mode: 'half_up', decimals: 2 },
    note: 'CISCE numbers its grades the opposite way to everyone else, so 1 is the best mark and 9 the worst. ICSE passes at 33%.',
    bands: [
      band('1', '90', '100', '', 'Very good'),
      band('2', '80', '89.99', '', 'Very good'),
      band('3', '70', '79.99', '', 'Credit'),
      band('4', '60', '69.99', '', 'Credit'),
      band('5', '50', '59.99', '', 'Credit'),
      band('6', '40', '49.99', '', 'Pass'),
      band('7', '33', '39.99', '', 'Pass'),
      band('8', '21', '32.99', '', 'Fail', false),
      band('9', '0', '20.99', '', 'Fail', false),
    ],
  },
  {
    key: 'cisce-isc',
    label: 'ISC grades 1–9 (Class XII)',
    hint: 'The ICSE shape with the pass moved to 35%, which is where ISC puts it.',
    kind: 'percent',
    systems: ['cisce'],
    purpose: 'scholastic',
    stages: ['senior'],
    passMark: 35,
    rounding: { mode: 'half_up', decimals: 2 },
    note: 'ISC passes at 35% while ICSE passes at 33%. This is the one boundary that differs between a CISCE school\'s two halves.',
    bands: [
      band('1', '90', '100', '', 'Very good'),
      band('2', '80', '89.99', '', 'Very good'),
      band('3', '70', '79.99', '', 'Credit'),
      band('4', '60', '69.99', '', 'Credit'),
      band('5', '50', '59.99', '', 'Credit'),
      band('6', '40', '49.99', '', 'Pass'),
      band('7', '35', '39.99', '', 'Pass'),
      band('8', '20', '34.99', '', 'Fail', false),
      band('9', '0', '19.99', '', 'Fail', false),
    ],
  },

  /* --------------------------------------------------------- State boards -- */
  {
    key: 'state-letters',
    label: 'State board letters (O–E)',
    hint: 'O at 91 down to E, with the pass at 35% most states use.',
    kind: 'percent',
    systems: ['state'],
    purpose: 'scholastic',
    stages: ['middle', 'secondary', 'senior'],
    passMark: 35,
    rounding: { mode: 'half_up', decimals: 0 },
    note: 'Most state boards pass at 35% rather than CBSE’s 33%, which moves the bottom two boundaries and nothing else.',
    bands: [
      band('O', '91', '100', '10', 'Outstanding'),
      band('A+', '81', '90.99', '9', 'Excellent'),
      band('A', '71', '80.99', '8', 'Very good'),
      band('B+', '61', '70.99', '7', 'Good'),
      band('B', '51', '60.99', '6', 'Above average'),
      band('C', '41', '50.99', '5', 'Average'),
      band('D', '35', '40.99', '4', 'Needs work'),
      band('E', '0', '34.99', '0', 'Unsatisfactory', false),
    ],
  },
  {
    key: 'state-division',
    label: 'Divisions (Distinction–Fail)',
    hint: 'Distinction at 75, First at 60, Second at 50, Third at the pass mark. The classic marksheet class.',
    kind: 'percent',
    systems: ['state', 'nios'],
    purpose: 'division',
    stages: ['secondary', 'senior'],
    passMark: 35,
    rounding: { mode: 'half_up', decimals: 0 },
    note: 'A division describes the overall total, not a single paper. So set this against the assessment or the class, not against a subject.',
    bands: [
      band('Distinction', '75', '100', '', 'Seventy-five and above'),
      band('First Division', '60', '74.99', '', 'Sixty and above'),
      band('Second Division', '50', '59.99', '', 'Fifty and above'),
      band('Third Division', '35', '49.99', '', 'Cleared'),
      band('Fail', '0', '34.99', '', 'Not cleared', false),
    ],
  },
  {
    key: 'state-maharashtra',
    label: 'Maharashtra classes',
    hint: 'Distinction, First, Higher Second, Second and Pass, which is the SSC and HSC wording.',
    kind: 'percent',
    systems: ['state'],
    purpose: 'division',
    stages: ['secondary', 'senior'],
    passMark: 35,
    rounding: { mode: 'half_up', decimals: 0 },
    note: 'Maharashtra splits the second class in two at 55%, which is the one band no other state prints.',
    bands: [
      band('Distinction', '75', '100', '', 'Seventy-five and above'),
      band('First Class', '60', '74.99', '', 'Sixty and above'),
      band('Higher Second', '55', '59.99', '', 'Fifty-five and above'),
      band('Second Class', '45', '54.99', '', 'Forty-five and above'),
      band('Pass Class', '35', '44.99', '', 'Cleared'),
      band('Fail', '0', '34.99', '', 'Not cleared', false),
    ],
  },

  /* --------------------------------------------------------------- IGCSE -- */
  {
    key: 'igcse-nine',
    label: 'IGCSE 9–1',
    hint: 'Nine at the top, U ungraded at the bottom. A 4 is the standard pass.',
    kind: 'percent',
    systems: ['igcse'],
    purpose: 'scholastic',
    stages: ['secondary'],
    passMark: 40,
    rounding: { mode: 'none', decimals: 2 },
    note: 'Cambridge calls a 4 the standard pass and a 5 a strong pass, and U is not a grade at all. The percentages are each school\'s own cut-off, because Cambridge sets its boundaries for each series.',
    bands: [
      band('9', '90', '100', '9', 'Exceptional'),
      band('8', '80', '89.99', '8', 'Excellent'),
      band('7', '70', '79.99', '7', 'Very good'),
      band('6', '60', '69.99', '6', 'Good'),
      band('5', '50', '59.99', '5', 'Strong pass'),
      band('4', '40', '49.99', '4', 'Standard pass'),
      band('3', '30', '39.99', '3', 'Below standard', false),
      band('2', '20', '29.99', '2', 'Well below standard', false),
      band('1', '10', '19.99', '1', 'Minimal', false),
      band('U', '0', '9.99', '0', 'Ungraded', false),
    ],
  },
  {
    key: 'igcse-letters',
    label: 'IGCSE A*–G',
    hint: 'The older Cambridge letters. E is the lowest pass grade, U is ungraded.',
    kind: 'percent',
    systems: ['igcse'],
    purpose: 'scholastic',
    stages: ['secondary', 'senior'],
    passMark: 40,
    rounding: { mode: 'none', decimals: 2 },
    note: 'Cambridge awards A* down to G, and most Indian schools treat a C as the pass that matters. Move the ticks if your school uses a different cut-off.',
    bands: [
      band('A*', '90', '100', '', 'Exceptional'),
      band('A', '80', '89.99', '', 'Excellent'),
      band('B', '70', '79.99', '', 'Very good'),
      band('C', '60', '69.99', '', 'Good'),
      band('D', '50', '59.99', '', 'Satisfactory'),
      band('E', '40', '49.99', '', 'Lowest pass grade'),
      band('F', '30', '39.99', '', 'Below the pass grade', false),
      band('G', '20', '29.99', '', 'Below the pass grade', false),
      band('U', '0', '19.99', '', 'Ungraded', false),
    ],
  },

  /* ------------------------------------------------------------------ IB -- */
  {
    key: 'ib-dp',
    label: 'IB Diploma 7–1',
    hint: 'Seven points, Excellent to Very poor. A 4 is the pass.',
    kind: 'percent',
    systems: ['ib'],
    purpose: 'scholastic',
    stages: ['senior'],
    passMark: 50,
    rounding: { mode: 'none', decimals: 2 },
    note: 'The Diploma’s seven points are given against criteria, not a percentage. So these cuts are the school’s own translation of them.',
    bands: [
      band('7', '85', '100', '7', 'Excellent'),
      band('6', '75', '84.99', '6', 'Very good'),
      band('5', '65', '74.99', '5', 'Good'),
      band('4', '50', '64.99', '4', 'Satisfactory'),
      band('3', '35', '49.99', '3', 'Mediocre', false),
      band('2', '20', '34.99', '2', 'Poor', false),
      band('1', '0', '19.99', '1', 'Very poor', false),
    ],
  },
  {
    key: 'ib-myp',
    label: 'IB MYP 8–1',
    hint: 'The eight criterion levels, cut where the MYP grade boundaries fall.',
    kind: 'percent',
    systems: ['ib'],
    purpose: 'scholastic',
    stages: ['middle', 'secondary'],
    passMark: 35,
    rounding: { mode: 'none', decimals: 2 },
    note: 'The MYP converts a criterion total out of 32 into a level, and these percentages are those boundaries. The MYP does not fail a child, so the ticks only decide what the report card calls each level.',
    bands: [
      band('8', '88', '100', '8', 'Excellent'),
      band('7', '75', '87.99', '7', 'Very good'),
      band('6', '60', '74.99', '6', 'Good'),
      band('5', '47', '59.99', '5', 'Satisfactory'),
      band('4', '35', '46.99', '4', 'Adequate'),
      band('3', '19', '34.99', '3', 'Limited', false),
      band('2', '10', '18.99', '2', 'Very limited', false),
      band('1', '0', '9.99', '1', 'Minimal', false),
    ],
  },
  {
    key: 'ib-pyp',
    label: 'IB PYP descriptors',
    hint: 'Exceeding to Beginning, chosen by the teacher. No marks, no fail.',
    kind: 'ordinal',
    systems: ['ib', 'nep'],
    purpose: 'scholastic',
    stages: ['foundational', 'primary'],
    passMark: null,
    rounding: null,
    note: 'The PYP reports where a child stands against an expectation. That is a sentence, not a number. So no band carries a range, and none of them is a fail.',
    bands: [
      label('Exceeding', 'Beyond the expectation'),
      label('Meeting', 'At the expectation'),
      label('Approaching', 'Nearly at the expectation'),
      label('Beginning', 'Starting out'),
    ],
  },

  /* ------------------------------------------------------- NEP / holistic -- */
  {
    key: 'nep-four',
    label: 'NEP holistic (4 levels)',
    hint: 'Advanced, Proficient, Progressing, Beginner. The Holistic Progress Card wording.',
    kind: 'ordinal',
    systems: ['nep', 'cbse', 'state'],
    purpose: 'scholastic',
    stages: ['foundational', 'primary', 'middle'],
    passMark: null,
    rounding: null,
    note: 'NEP 2020’s Holistic Progress Card says where a child has reached. It does not rank them against the class, so nothing here is a fail.',
    bands: [
      label('Advanced', 'Beyond the expected level'),
      label('Proficient', 'At the expected level'),
      label('Progressing', 'Moving towards it'),
      label('Beginner', 'Beginning to get there'),
    ],
  },
  {
    key: 'nep-three',
    label: 'Foundational (3 levels)',
    hint: 'Proficient, Progressing, Beginner. The shortest holistic list.',
    kind: 'ordinal',
    systems: ['nep', 'state', 'cbse'],
    purpose: 'scholastic',
    stages: ['foundational'],
    passMark: null,
    rounding: null,
    note: 'Three levels is what one teacher who knows the child can fill in honestly on a foundational-stage card, across a dozen competencies.',
    bands: [
      label('Proficient', 'At the expected level'),
      label('Progressing', 'Moving towards it'),
      label('Beginner', 'Beginning to get there'),
    ],
  },

  /* ----------------------------------------------------- Board-independent -- */
  {
    key: 'five',
    label: 'Five grades (A–E)',
    hint: 'A to E on twenty-point bands. Simple, and enough for a school’s own tests.',
    kind: 'percent',
    systems: 'any',
    purpose: 'scholastic',
    stages: 'any',
    passMark: 33,
    rounding: { mode: 'half_up', decimals: 2 },
    note: 'This is not any board\'s scale, and that is deliberate. A unit test or a weekly paper does not need the board\'s eight bands.',
    bands: [
      band('A', '81', '100', '5', 'Excellent'),
      band('B', '61', '80.99', '4', 'Very good'),
      band('C', '41', '60.99', '3', 'Good'),
      band('D', '33', '40.99', '2', 'Needs work'),
      band('E', '0', '32.99', '1', 'Unsatisfactory', false),
    ],
  },
  {
    key: 'passfail',
    label: 'Pass or fail',
    hint: 'Two bands at the pass mark. For a paper that is only ever cleared or not.',
    kind: 'percent',
    systems: 'any',
    purpose: 'verdict',
    stages: 'any',
    passMark: 33,
    rounding: null,
    note: 'A practical, a viva or a swimming test, where the school records that it was cleared and prints no letter.',
    bands: [
      band('Pass', '33', '100', '', 'Cleared'),
      band('Fail', '0', '32.99', '', 'Not cleared', false),
    ],
  },
  {
    key: 'rating',
    label: 'Five-point rating',
    hint: 'Excellent down to Needs improvement, chosen by a teacher and never calculated.',
    kind: 'ordinal',
    systems: 'any',
    purpose: 'co_scholastic',
    stages: 'any',
    passMark: null,
    rounding: null,
    note: 'The list a teacher picks from for anything with no mark behind it: a project, a value, a habit.',
    bands: [
      label('Excellent', ''),
      label('Very good', ''),
      label('Good', ''),
      label('Developing', ''),
      label('Needs improvement', '', false),
    ],
  },
  {
    key: 'threepoint',
    label: 'Three-point rating',
    hint: 'Good, Fair, Needs work. The shortest list a remark column can carry.',
    kind: 'ordinal',
    systems: 'any',
    purpose: 'co_scholastic',
    stages: 'any',
    passMark: null,
    rounding: null,
    note: 'Three choices is what a teacher filling in forty children against six activities will actually read.',
    bands: [label('Good', ''), label('Fair', ''), label('Needs work', '', false)],
  },
];

/* -------------------------------------------------------------------------- */
/* Looking a preset up                                                        */
/* -------------------------------------------------------------------------- */

export const presetByKey = (key: string): ScalePreset | null =>
  SCALE_PRESETS.find((preset) => preset.key === key) ?? null;

/** Kept for the callers that only ever asked this one question. */
export const presetsOfKind = (kind: GradeScaleKind) =>
  SCALE_PRESETS.filter((preset) => preset.kind === kind);

const reaches = <T,>(list: readonly T[] | 'any', value: T | null) =>
  list === 'any' || value === null || list.includes(value);

/**
 * The shapes that can be right, given what the school has said so far.
 *
 * A board-independent preset ("Five grades", "Pass or fail") always qualifies:
 * a CBSE school still sets weekly tests, and refusing to offer it a simple
 * five-band scale because it named a board would be the filter working against
 * the person using it.
 */
export function presetsFor(filter: {
  kind?: GradeScaleKind | null;
  system?: ScaleSystem | null;
  purpose?: ScalePurpose | null;
  stage?: ScaleStage | null;
}): ScalePreset[] {
  const matched = SCALE_PRESETS.filter(
    (preset) =>
      (!filter.kind || preset.kind === filter.kind) &&
      (!filter.purpose || preset.purpose === filter.purpose) &&
      reaches(preset.systems, filter.system ?? null) &&
      reaches(preset.stages, filter.stage ?? null),
  );

  /*
    The board's own shapes first, then the board-independent ones. A CBSE
    school looking for a scholastic scale should read "CBSE 8-point" before
    "Five grades", whatever order the catalogue happens to be written in.
  */
  if (!filter.system) return matched;
  return [
    ...matched.filter((preset) => preset.systems !== 'any'),
    ...matched.filter((preset) => preset.systems === 'any'),
  ];
}

/**
 * The exam systems a board name implies.
 *
 * `schools.boards` is a free-text set with a catalogue behind it
 * (`features/school/boards.ts`), so a school may have typed something the
 * catalogue has never seen. An unrecognised name yields nothing rather than a
 * guess — the wizard then offers every system, which is the honest answer.
 */
export function systemsForBoard(board: string): ScaleSystem[] {
  const name = board.trim().toLowerCase().replace(/[^a-z]/g, '');
  if (name.includes('cbse') || name.includes('centralboard')) return ['cbse'];
  if (name.includes('icse') || name.includes('isc') || name.includes('cisce')) return ['cisce'];
  if (name.includes('igcse') || name.includes('cambridge')) return ['igcse'];
  // After IGCSE: "IGCSE" contains "ib" nowhere, but "IB" alone must not match
  // a state board called "Bihar Board" either — so it is an exact-ish test.
  if (name === 'ib' || name.startsWith('ibpyp') || name.startsWith('ibmyp') || name.startsWith('ibdp'))
    return ['ib'];
  if (name.includes('internationalbaccalaureate')) return ['ib'];
  if (name.includes('nios') || name.includes('openschooling')) return ['nios'];
  if (name.includes('state') || name.includes('board')) return ['state'];
  return [];
}

/** Every system the school's boards imply, deduplicated and in catalogue order. */
export function systemsForSchool(boards: readonly string[]): ScaleSystem[] {
  const found = new Set(boards.flatMap((board) => systemsForBoard(board)));
  return SCALE_SYSTEMS.filter((system) => found.has(system));
}

/* -------------------------------------------------------------------------- */
/* Moving the pass mark                                                       */
/* -------------------------------------------------------------------------- */

/**
 * The same shape with its pass mark moved.
 *
 * Why this exists: the pass mark is the single most-varied number in Indian
 * grading — 33 at CBSE and ICSE, 35 at ISC and most state boards, 40 at a few
 * states and at a great many schools' own internal rules — and it is the one
 * boundary a school is certain about before it has thought about anything else.
 * Offering "the CBSE scale" and making them re-type two cells to pass at 35 is
 * the shape that produces a scale passing at 33 in a school that does not.
 *
 * Only the boundary between the lowest passing band and the highest failing one
 * moves. Every other cut is the board's and is left alone. A shape with no
 * failing band (the holistic lists, the co-scholastic grades) has no pass mark
 * to move and comes back untouched.
 */
export function retunePassMark(bands: PresetBand[], passMark: number): PresetBand[] {
  const lowestPass = [...bands]
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.isPass && row.from !== '')
    .sort((a, b) => Number(a.row.from) - Number(b.row.from))[0];

  const highestFail = [...bands]
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => !row.isPass && row.from !== '')
    .sort((a, b) => Number(b.row.to) - Number(a.row.to))[0];

  if (!lowestPass || !highestFail) return bands;

  /*
    Refused rather than clamped, at BOTH ends.

    Too high and the pass mark swallows the lowest passing band whole: moving
    CBSE's pass to 50 would leave D running 50–40.99. Too low and it swallows
    the highest failing one: the IB Diploma's 4 starts at 50 and its 3 at 35, so
    a 33% pass mark would leave grade 3 running 35–32.99 — a band written
    backwards, which the checker then reports as three separate faults.

    A school that wants the IB's 3 to count as a pass is not moving a boundary,
    it is re-deciding which grades pass — so the honest answer is to leave the
    board's cuts alone and let them tick grade 3. A scale with a band written
    backwards in it is worse than a scale that still says 50.
  */
  const window = passWindow(bands);
  if (!window || passMark < window.low || passMark > window.high) return bands;

  return bands.map((row, index) => {
    if (index === lowestPass.index) return { ...row, from: String(passMark) };
    if (index === highestFail.index) {
      return { ...row, to: String(Number((passMark - 0.01).toFixed(2))) };
    }
    return row;
  });
}

/**
 * Whether a shape HAS a pass boundary to move.
 *
 * `passMark` says where the boundary is; this says whether there is one. A
 * shape with no failing band in it — the primary grades, the holistic levels,
 * the co-scholastic letters — has nothing to move, and a control offered for it
 * would be a button that does nothing when pressed.
 */
export const retunable = (bands: readonly PresetBand[]): boolean =>
  bands.some((row) => row.isPass && row.from !== '') &&
  bands.some((row) => !row.isPass && row.from !== '');

/**
 * Where a shape's pass mark may be moved to, or null where it may not move.
 *
 * The boundary lives strictly inside the highest failing band and the lowest
 * passing one, because either end of that window is a band with no range left
 * in it. Stated out loud on the wizard so the control can say "between 31 and
 * 41 on this shape" rather than silently ignoring a tap.
 */
export function passWindow(
  bands: readonly PresetBand[],
): { low: number; high: number } | null {
  if (!retunable(bands)) return null;

  const ranged = bands.filter((row) => row.from !== '');
  const lowestPass = ranged
    .filter((row) => row.isPass)
    .reduce((low, row) => (Number(row.from) < Number(low.from) ? row : low));
  const highestFail = ranged
    .filter((row) => !row.isPass)
    .reduce((high, row) => (Number(row.to) > Number(high.to) ? row : high));

  // 0.01 inside the failing band's own bottom, so it keeps at least that much.
  const low = Number((Number(highestFail.from) + 0.01).toFixed(2));
  const high = Number(lowestPass.to);
  return low <= high ? { low, high } : null;
}

/**
 * Where a shape's pass actually starts — read off the bands rather than off the
 * `passMark` field, so a shape whose boundary has just been moved (or whose
 * move was refused) reports what it will really print.
 */
export function passBoundary(bands: readonly PresetBand[]): number | null {
  if (!retunable(bands)) return null;
  return Math.min(
    ...bands.filter((row) => row.isPass && row.from !== '').map((row) => Number(row.from)),
  );
}

/** The pass marks worth offering as one tap, in the order schools pick them. */
export const COMMON_PASS_MARKS = [33, 35, 40, 50] as const;
