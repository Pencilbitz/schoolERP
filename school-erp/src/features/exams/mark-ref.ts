/**
 * The mark reference — what an assessment's number is actually FOR.
 *
 * A mark is fetched by a key built out of three numbers and one letter, and
 * nothing else:
 *
 *     A1T1S1M
 *     │ │ │ └── the measure — what is being asked for
 *     │ │ └──── S, the subject's number within the assessment
 *     │ └────── T, the term's number within the academic year
 *     └──────── A, the assessment's number within the term
 *
 * The trunk `A1T1S1` names one subject of one assessment of one term. The
 * letter on the end says which figure of it is wanted: `A1T1S1M` is what the
 * paper was out of, `A1T1S1O` is what the child got, `A1T1S1W` is what that
 * contributes once the assessment's weightage is applied, and `A1T1S1G` is the
 * letter the scale turns it into.
 *
 * Two consequences follow, and both are rules the create screen now enforces
 * rather than rules a school discovers when a report card comes out empty:
 *
 *  1. The assessment's number cannot be blank. An unnumbered assessment has no
 *     trunk, so nothing can ask it for anything. `exams.sort_order` defaulted
 *     to nought and was offered as "leave it empty if you do not number them",
 *     which produced exactly that.
 *
 *  2. Two assessments in one term cannot share a number. They would compile to
 *     the same trunk, and the figure that came back would be whichever row the
 *     query happened to reach first — wrong silently, and differently each
 *     time. This used to be a warning under the box; it is an error now.
 *
 * The format lives here rather than being spelled inline anywhere it is shown,
 * so the preview a clerk reads while typing the number and the key a reader
 * later resolves can never drift apart.
 */

/**
 * The letter on the end, and what it asks for.
 *
 * Four measures, not one: a report card block wants the maximum beside the
 * obtained, a term total wants the weighted figure rather than the raw one,
 * and a grade column wants the letter. They share a trunk because they are
 * four questions about the same cell of the same mark sheet.
 */
export const MARK_REF_MEASURES = {
  M: 'Maximum mark',
  O: 'Obtained mark',
  W: 'Weightage mark',
  G: 'Grade',
} as const;

export type MarkRefMeasure = keyof typeof MARK_REF_MEASURES;

/** What each measure actually resolves to, said in the school's own words. */
export const MARK_REF_MEASURE_HINTS: Record<MarkRefMeasure, string> = {
  M: 'What the paper was out of',
  O: 'What the child scored',
  W: 'The scored mark after this assessment’s weightage',
  G: 'The letter the grading scale turns it into',
};

export const MARK_REF_MEASURE_ORDER: MarkRefMeasure[] = ['M', 'O', 'W', 'G'];

export type MarkRefSegment = {
  /** Which of the three numbers this is — used to colour and caption it. */
  of: 'assessment' | 'term' | 'subject';
  /** The single letter that introduces the number. */
  letter: string;
  /** The number itself. */
  value: string;
};

export type MarkRefInput = {
  /** `exams.sort_order` — the assessment's number within its term. */
  assessmentNo: number;
  /** `terms.sort_order` — the term's number within the academic year. */
  termNo: number;
  /** The subject's number within the assessment. */
  subjectNo: number;
};

/** The trunk broken into its parts, so a screen can style each one. */
export function markRefSegments(input: MarkRefInput): MarkRefSegment[] {
  return [
    { of: 'assessment', letter: 'A', value: String(input.assessmentNo) },
    { of: 'term', letter: 'T', value: String(input.termNo) },
    { of: 'subject', letter: 'S', value: String(input.subjectNo) },
  ];
}

/** The trunk alone — `A1T1S1`. One subject, one assessment, one term. */
export function markRefTrunk(input: MarkRefInput): string {
  return markRefSegments(input)
    .map((segment) => segment.letter + segment.value)
    .join('');
}

/** The whole key — `A1T1S1M`. */
export function markRefKey(input: MarkRefInput, measure: MarkRefMeasure): string {
  return markRefTrunk(input) + measure;
}
