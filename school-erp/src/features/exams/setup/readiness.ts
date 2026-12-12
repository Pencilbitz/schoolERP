import type { ReadinessStep } from '@/components/shared/setup/readiness';

export { readinessGaps, readinessScore } from '@/components/shared/setup/readiness';

/**
 * "Is the examination module set up?", in the order a school answers it.
 *
 * ── Why this module needed a guide ────────────────────────────────────────
 * Because the work is spread across eleven screens and the order is not
 * guessable. A school's first week goes: a grading scale, then an assessment,
 * then its subjects, then its columns, then who may key, then a card design,
 * then the card mapped to classes, then marks, then remarks, then a release.
 * Miss any one and the failure arrives LATE and quiet — a card that prints
 * blanks, a teacher who cannot find their class, a result nobody can release
 * — weeks after the step that caused it.
 *
 * Every screen in the module can tell you what CAN be configured. None of
 * them could tell you what IS, or what to do next. That is what this answers,
 * in the same shape Fees, Admission, Students and Staff already answer it.
 *
 * ── Why these nine and not the fourteen screens ───────────────────────────
 * A step earns its place by being a thing that BLOCKS something later, or by
 * being the thing a school gets wrong. Combined columns, graphs and rank rules
 * are real and are not here: a school that never touches them has a working
 * examination year, so putting them on a checklist would be manufacturing
 * work. `required: false` marks the ones that are genuinely optional, and
 * their `todo` never counts as a gap.
 */
export type ExamSetupKey =
  | 'scale'
  | 'terms'
  | 'assessment'
  | 'subjects'
  | 'columns'
  | 'who'
  | 'design'
  | 'mapping'
  | 'marks';

export type ExamSetupStep = ReadinessStep<ExamSetupKey>;

export interface ExamReadinessInput {
  /** Active grading scales, and whether one is the fallback. */
  scales: number;
  hasDefaultScale: boolean;
  /** Terms in the open year. */
  terms: number;
  /** Assessments in the open year, and how many have left draft. */
  assessments: number;
  openAssessments: number;
  /** `exam_subject_maps` rows across the year — a subject examined in one. */
  subjectMaps: number;
  /** Maps that have at least one component, i.e. a column to key into. */
  mapsWithColumns: number;
  /** 0563 — has anybody SAID who keys and who signs, or is it the default? */
  approvalConfigured: boolean;
  /** Report card designs that carry any markup at all. */
  designs: number;
  designsWithHtml: number;
  /** Classes a design is mapped to. */
  mappedClasses: number;
  /** Rolls with at least one mark keyed. */
  markedSubjects: number;
}

/** `3 of 7` → the sentence under a row, written once. */
const some = (done: number, all: number, noun: string) =>
  `${done} of ${all} ${noun}${all === 1 ? '' : 's'}`;

export function buildExamReadiness(input: ExamReadinessInput): ExamSetupStep[] {
  return [
    {
      key: 'scale',
      title: 'Decide how marks become grades',
      description: 'The bands a mark is graded against, such as A1, B2, Pass or Distinction.',
      required: true,
      status:
        input.scales === 0 ? 'todo' : input.hasDefaultScale ? 'done' : 'attention',
      detail:
        input.scales === 0
          ? 'No scale yet. Every grade on every card comes from one of these.'
          : input.hasDefaultScale
            ? `${input.scales} scale${input.scales === 1 ? '' : 's'}, one of them the fallback.`
            : `${input.scales} scale${input.scales === 1 ? '' : 's'}, and none marked as the default — a subject that names no scale has nothing to fall back on.`,
    },
    {
      key: 'terms',
      title: 'Split the year into terms',
      description: 'Every assessment is filed under one, and the card prints them in order.',
      required: true,
      status: input.terms === 0 ? 'todo' : 'done',
      detail:
        input.terms === 0
          ? 'No terms. Nothing can be filed yet — these are made in Academic Structure.'
          : `${input.terms} term${input.terms === 1 ? '' : 's'} in this year.`,
    },
    {
      key: 'assessment',
      title: 'Create the assessments',
      description: 'The exams your school actually conducts, such as Unit Test 1, Half-Yearly and Annual.',
      required: true,
      status:
        input.assessments === 0
          ? 'todo'
          : input.openAssessments === 0
            ? 'attention'
            : 'done',
      detail:
        input.assessments === 0
          ? 'None yet.'
          : input.openAssessments === 0
            ? `${input.assessments} created, none open for marks. A draft refuses every keystroke.`
            : some(input.openAssessments, input.assessments, 'assessment') + ' open for marks.',
    },
    {
      key: 'subjects',
      title: 'Say which subjects each one examines',
      description: 'Set this for each class, so a subject a class does not study does not appear on its report card.',
      required: true,
      status: input.subjectMaps === 0 ? 'todo' : 'done',
      detail:
        input.subjectMaps === 0
          ? 'No subject is mapped to any assessment, so there is nothing to key.'
          : `${input.subjectMaps} subject${input.subjectMaps === 1 ? '' : 's'} mapped across the year.`,
    },
    {
      key: 'columns',
      title: 'Give each subject its columns',
      description: 'What the subject is marked out of, and the parts it is divided into, such as Written, Oral and Project.',
      required: true,
      status:
        input.subjectMaps === 0
          ? 'todo'
          : input.mapsWithColumns === 0
            ? 'todo'
            : input.mapsWithColumns < input.subjectMaps
              ? 'attention'
              : 'done',
      detail:
        input.subjectMaps === 0
          ? 'Map the subjects first.'
          : input.mapsWithColumns === 0
            ? 'No subject has columns yet, so every grid is empty.'
            : input.mapsWithColumns < input.subjectMaps
              ? `${some(input.mapsWithColumns, input.subjectMaps, 'subject')} ${input.mapsWithColumns === 1 ? 'has' : 'have'} columns. The rest cannot be keyed.`
              : 'Every mapped subject has at least one column.',
    },
    {
      key: 'who',
      title: 'Say who keys and who signs',
      description: 'Which teachers may enter marks, and whether a second person approves them.',
      /* A school that keys and saves with no approval step is a real school.
         Until somebody SAYS so, though, nobody knows which it is. */
      required: false,
      status: input.approvalConfigured ? 'done' : 'todo',
      detail: input.approvalConfigured
        ? 'Answered. Mark entry draws the buttons this school asked for.'
        : 'Not answered, so the default applies: anyone mapped to the class keys, and nobody signs.',
    },
    {
      key: 'design',
      title: 'Design the report card',
      description: 'The page a parent receives, using the school\'s own layout, headings and marks table.',
      required: true,
      status:
        input.designs === 0
          ? 'todo'
          : input.designsWithHtml === 0
            ? 'attention'
            : 'done',
      detail:
        input.designs === 0
          ? 'No design yet. A result with no card cannot be printed or released.'
          : input.designsWithHtml === 0
            ? `${input.designs} design${input.designs === 1 ? '' : 's'}, with nothing drawn on ${input.designs === 1 ? 'it' : 'them'} — every print would come out blank.`
            : `${some(input.designsWithHtml, input.designs, 'design')} ${input.designsWithHtml === 1 ? 'carries' : 'carry'} a layout.`,
    },
    {
      key: 'mapping',
      title: 'Map the card to classes',
      description: 'One design can serve ten classes and ten assessments, or a class can have its own.',
      required: true,
      status: input.mappedClasses === 0 ? 'todo' : 'done',
      detail:
        input.mappedClasses === 0
          ? 'No class has a card yet. A design nobody is mapped to prints for nobody.'
          : `${input.mappedClasses} class${input.mappedClasses === 1 ? '' : 'es'} mapped to a design.`,
    },
    {
      key: 'marks',
      title: 'Enter the marks',
      description: 'Enter them subject by subject, or upload one completed workbook. Then add remarks, then release.',
      required: false,
      status: input.markedSubjects === 0 ? 'todo' : 'done',
      detail:
        input.markedSubjects === 0
          ? 'Nothing keyed yet. Everything above is ready for it.'
          : input.markedSubjects === 1
            ? 'One subject roll has marks on it.'
            : `${input.markedSubjects} subject rolls have marks on them.`,
    },
  ];
}
