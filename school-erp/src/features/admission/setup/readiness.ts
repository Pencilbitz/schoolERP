import type { AdmissionStage, AdmissionValidations } from '@/types/database';

import {
  plural,
  type ReadinessStatus,
  type ReadinessStep as SharedReadinessStep,
} from '@/components/shared/setup/readiness';
import { ADMISSION_STAGES } from '@/features/admission/constants';

export type { ReadinessStatus };
export { readinessGaps, readinessScore } from '@/components/shared/setup/readiness';

/**
 * What "admissions are set up" actually means, computed once.
 *
 * ── Why this is a module and not a hook on the workspace ────────────────────
 * Two things ask the same question and must never disagree: the checklist a
 * returning administrator reads at the top of Admission setup, and the guided
 * wizard a new school follows. Before this file the wizard would have had to
 * re-derive "is the age criteria done" from the same four columns, and the two
 * would have drifted the first time somebody changed what counts as done.
 *
 * So the answer is computed here, from the same server payload the workspace is
 * already given — no extra queries — and both surfaces render it.
 *
 * The status vocabulary, the score and the chrome that draws them are shared
 * with every other module that has a setup to walk — see
 * `components/shared/setup/readiness.ts`. What stays here is the only part that
 * is admission's own: which steps exist, and what makes each of them done.
 */

/** The tab a step belongs to. Kept in step with `TabKey` on the workspace. */
export type SetupTabKey =
  | 'steps'
  | 'scope'
  | 'age'
  | 'documents'
  | 'exam'
  | 'rules'
  | 'form';

/** One admission step. The shape is shared; the key union is ours. */
export type ReadinessStep = SharedReadinessStep<SetupTabKey>;

export interface ReadinessInput {
  hasSettingsRow: boolean;
  skipped: AdmissionStage[];
  validations: AdmissionValidations;
  /** Sessions flagged `admission_enabled`, by name. */
  openSessions: string[];
  /** Classes inside an open session with `admission_open` set. */
  openClasses: number;
  /** Every class offered on the age tab — the denominator for "all set". */
  ageClassCount: number;
  /** Of those, how many carry a saved range. */
  ageClassesSet: number;
  /** Whether the age check is actually being applied (`options.age_criteria`). */
  ageEnforced: boolean;
  documentCount: number;
  /** Distinct classes with at least one entrance-test paper. */
  examClassCount: number;
  examPaperCount: number;
  /** Classes priced for the session taking admissions. */
  feeClassCount: number;
  /** Whether a fee has been defined at all for that session. */
  feeDefined: boolean;
  portalEnabled: boolean;
  /** `portal_closes_on` has passed. */
  portalExpired: boolean;
}

/** The check keys the Rules tab switches, counted for the summary tile. */
export const VALIDATION_KEYS = [
  'require_fee',
  'require_documents',
  'require_marks',
  'require_custom_fields',
] as const;

export function buildReadiness(input: ReadinessInput): ReadinessStep[] {
  const stepsInUse = ADMISSION_STAGES.length - input.skipped.length;
  const evaluationSkipped = input.skipped.includes('evaluation');
  const checksOn = VALIDATION_KEYS.filter((key) => Boolean(input.validations[key])).length;
  const sessionName = input.openSessions[0] ?? null;

  const steps: ReadinessStep[] = [
    {
      key: 'steps',
      title: 'Choose the steps you run',
      description: 'How an admission travels from the first phone call to a student record.',
      required: true,
      // There is no "unset" here: the column defaults to the full pipeline, so a
      // school that has never opened this screen is running four steps, not
      // zero. Saying `todo` would be describing the screen, not the school.
      status: input.hasSettingsRow ? 'done' : 'attention',
      detail: input.hasSettingsRow
        ? `${stepsInUse} of ${ADMISSION_STAGES.length} steps in use` +
          (input.skipped.length ? ` — ${plural(input.skipped.length, 'step')} skipped` : '')
        : `Running the default ${ADMISSION_STAGES.length} steps — confirm this is how your school works`,
    },
    {
      key: 'scope',
      title: 'Open a session and its classes',
      description: 'Which academic year you are admitting into, and which classes have seats.',
      required: true,
      status: !sessionName ? 'todo' : input.openClasses === 0 ? 'attention' : 'done',
      detail: !sessionName
        ? 'No session is accepting admissions, so nothing can be applied for'
        : input.openClasses === 0
          ? `${sessionName} is open but no class in it is`
          : `${plural(input.openClasses, 'class', 'classes')} open in ${sessionName}`,
    },
    {
      key: 'age',
      title: 'Set the age criteria',
      description: 'The youngest and oldest a child may be for each class.',
      required: false,
      status: ageStatus(input),
      detail: ageDetail(input),
    },
    {
      key: 'documents',
      title: 'List the documents to collect',
      description: 'What an applicant submits at the counter, set for each class.',
      required: false,
      status: input.documentCount > 0 ? 'done' : 'todo',
      detail:
        input.documentCount > 0
          ? `${plural(input.documentCount, 'document')} on the checklist`
          : 'No checklist, so nothing is chased at the counter',
    },
    {
      key: 'exam',
      title: 'Set up the entrance exam',
      description: 'The papers each class takes, and the marks a candidate needs to pass.',
      required: false,
      status: evaluationSkipped
        ? 'off'
        : input.examPaperCount > 0
          ? 'done'
          : 'todo',
      detail: evaluationSkipped
        ? 'The entrance exam step is skipped, so no test is run'
        : input.examPaperCount > 0
          ? `${plural(input.examPaperCount, 'paper')} across ${plural(input.examClassCount, 'class', 'classes')}`
          : 'The entrance exam step is in use but no class has papers',
    },
    {
      key: 'rules',
      title: 'Decide what holds a record back',
      description: 'The checks applied every time a record is moved to the next step.',
      required: false,
      status: checksOn > 0 ? 'done' : 'off',
      detail:
        checksOn > 0
          ? `${checksOn} of ${VALIDATION_KEYS.length} checks on`
          : 'Nothing is held back automatically — the person at the desk decides',
    },
    {
      key: 'form',
      title: 'Publish the online form',
      description: 'The form on your website parents fill in themselves, and the link you share.',
      required: false,
      status: !input.portalEnabled
        ? 'off'
        : !sessionName || input.portalExpired
          ? 'attention'
          : 'done',
      detail: !input.portalEnabled
        ? 'Off — applications are taken at the counter only'
        : input.portalExpired
          ? 'Switched on, but the last date to apply has passed'
          : !sessionName
            ? 'Switched on, but no session is accepting admissions'
            : `Live — applications file into ${sessionName}`,
    },
  ];

  return steps;
}

/**
 * Age is the one step where "there are rows" is the wrong test.
 *
 * A school can save ranges for three of twelve classes and a row-count check
 * calls that done; the nine unset classes then admit anybody. And ranges saved
 * while the check is switched off are stored and ignored — which reads as done
 * on every screen and turns nobody away.
 */
function ageStatus(input: ReadinessInput): ReadinessStatus {
  if (input.ageClassesSet === 0) return input.ageEnforced ? 'attention' : 'todo';
  if (!input.ageEnforced) return 'attention';
  return input.ageClassesSet < input.ageClassCount ? 'attention' : 'done';
}

function ageDetail(input: ReadinessInput): string {
  if (input.ageClassCount === 0) return 'No classes to set ranges against yet';
  if (input.ageClassesSet === 0) {
    return input.ageEnforced
      ? 'The age check is on but no class has a range, so nothing is checked'
      : 'No ranges set — any age is accepted for any class';
  }
  if (!input.ageEnforced) {
    return `${plural(input.ageClassesSet, 'class', 'classes')} have ranges, but the check is switched off`;
  }
  const missing = input.ageClassCount - input.ageClassesSet;
  return missing > 0
    ? `${plural(missing, 'class', 'classes')} still without a range`
    : `All ${plural(input.ageClassCount, 'class', 'classes')} have a range`;
}
