import {
  plural,
  type DesignSummary,
  type ReadinessStatus,
  type ReadinessStep as SharedReadinessStep,
} from '@/components/shared/setup/readiness';

export type { DesignSummary, ReadinessStatus };
export { readinessGaps, readinessScore } from '@/components/shared/setup/readiness';

/**
 * What "the student module is set up" actually means, computed once.
 *
 * ── Why a school needs this said out loud ──────────────────────────────────
 * Settings → Students was eight tiles. Eight tiles tell you what CAN be
 * configured and never whether anything IS, and every one of these eight is
 * invisible until the day it is wanted: nobody discovers that no identity card
 * has been designed until a parent asks for one, or that the leaving flow
 * routes to nobody until a child leaves. The tiles were also in the order they
 * happened to be written rather than the order a school answers them.
 *
 * So the same treatment admissions got: one list, in order, each row saying
 * where this school actually stands, and a guided walk through the same list
 * for somebody meeting it for the first time. The vocabulary and the chrome are
 * the shared ones (`components/shared/setup/*`), so a tick means here exactly
 * what it means on Admission setup.
 *
 * ── Why these seven and not the eight tiles ────────────────────────────────
 * Letters and the transfer certificate are one step because they are one
 * decision made in one screen's worth of thinking — "what do we hand a family
 * on paper" — and the TC is the one letter a child cannot enrol elsewhere
 * without. The report card is deliberately NOT a step: it is designed against
 * an exam's marks and belongs to whoever runs exams, so it is named under "Set
 * up elsewhere" rather than scored as a student gap the office cannot close.
 */

export type StudentSetupKey =
  | 'roll'
  | 'record'
  | 'documents'
  | 'identity'
  | 'letters'
  | 'exits'
  | 'conduct';

/** One student step. The shape is shared; the key union is ours. */
export type StudentReadinessStep = SharedReadinessStep<StudentSetupKey>;

export interface StudentReadinessInput {
  classCount: number;
  sectionCount: number;
  studentCount: number;
  /** Whether the student form has been arranged at all, or is the shipped one. */
  layoutCustomised: boolean;
  /** Extra questions this school added to the student record. */
  customFieldCount: number;
  documentCount: number;
  requiredDocumentCount: number;
  idCards: DesignSummary;
  letters: DesignSummary;
  transferCertificates: DesignSummary;
  exitApprovalRequired: boolean;
  /** How many people Settings → Approvals names for a student exit. */
  exitApproverCount: number;
  incidentTypeCount: number;
  activeIncidentTypeCount: number;
  escalationRuleCount: number;
  hasPrincipalReviewRole: boolean;
}

/**
 * A printable's verdict, in the one place all three kinds agree on it.
 *
 * `classMapped` says whether the kind is chosen by class — identity cards and
 * transfer certificates are, letters are picked by hand at the moment of
 * issuing — so the "designed but unreachable" case is only reported where it
 * is a real case. See `CHOSEN_BY_HAND` in features/templates/mapping-overlap.
 */
function designStatus(summary: DesignSummary, classMapped: boolean): ReadinessStatus {
  if (summary.total === 0) return 'todo';
  if (summary.drawn === 0) return 'attention';
  if (classMapped && summary.mapped === 0) return 'attention';
  return 'done';
}

export function buildStudentReadiness(input: StudentReadinessInput): StudentReadinessStep[] {
  return [
    {
      key: 'roll',
      title: 'Open the classes children are enrolled into',
      description:
        'A student record has to name a class and a section. Until both exist there is nowhere to put a child.',
      required: true,
      status:
        input.classCount === 0 ? 'todo' : input.sectionCount === 0 ? 'attention' : 'done',
      detail:
        input.classCount === 0
          ? 'No class exists yet, so nobody can be enrolled'
          : input.sectionCount === 0
            ? `${plural(input.classCount, 'class', 'classes')}, none of them divided into sections`
            : `${plural(input.classCount, 'class', 'classes')} and ${plural(input.sectionCount, 'section')}` +
              (input.studentCount > 0
                ? ` — ${plural(input.studentCount, 'child', 'children')} on the roll`
                : ' — nobody enrolled yet'),
    },
    {
      key: 'record',
      title: 'Decide what a student record asks',
      description:
        'Which fields the record shows, under which headings, in what order, and which of them are mandatory.',
      required: true,
      /*
       * There is no "unset" here: the form ships with fields, so a school that
       * has never opened this screen is asking the default questions, not none.
       * `todo` would be describing the screen rather than the school — the same
       * reasoning admissions applies to its steps list.
       */
      status: input.layoutCustomised ? 'done' : 'attention',
      detail: input.layoutCustomised
        ? input.customFieldCount > 0
          ? `Arranged, with ${plural(input.customFieldCount, 'question')} of your own`
          : 'Arranged for this school'
        : 'Using the form exactly as shipped — check it asks what your school needs',
    },
    {
      key: 'documents',
      title: 'List the paperwork a file must hold',
      description:
        'What an enrolled child\'s file is expected to contain, set for each class. This is separate from the admission checklist.',
      required: false,
      status: input.documentCount > 0 ? 'done' : 'todo',
      detail:
        input.documentCount > 0
          ? `${plural(input.documentCount, 'document')} on the checklist` +
            (input.requiredDocumentCount > 0
              ? `, ${input.requiredDocumentCount} of them required`
              : ', none of them required')
          : 'No checklist, so nothing is chased once a child is on the roll',
    },
    {
      key: 'identity',
      title: 'Design the identity card',
      description: 'One card at 54×86mm, mapped class-wise. Printing lays a sheet of them.',
      required: false,
      status: designStatus(input.idCards, true),
      detail: designDetail(input.idCards, {
        none: 'No card design, so identity cards cannot be printed',
        blank: 'A card design exists but nothing is drawn on it — printing refuses an empty design',
        unmapped: 'A card is drawn but mapped to no class, so no child’s card can be chosen',
        noun: 'card design',
      }),
    },
    {
      key: 'letters',
      title: 'Design the letters and the transfer certificate',
      description:
        'The bonafide and other letters you hand a family, and the certificate a child cannot enrol elsewhere without.',
      required: false,
      status: lettersStatus(input),
      detail: lettersDetail(input),
    },
    {
      key: 'exits',
      title: 'Decide how a child leaves',
      description:
        'Whether an exit waits for a second pair of hands before the certificate can be issued, and whose hands.',
      required: false,
      /*
       * Approval on with nobody named is not a blocked school — `approval_route`
       * returns an empty array and `guard_exit_decider` then skips the "must be
       * the named approver" check entirely (0087). So it is `attention` and the
       * sentence says what actually happens, rather than claiming exits are
       * stuck.
       */
      status: !input.exitApprovalRequired
        ? 'done'
        : input.exitApproverCount === 0
          ? 'attention'
          : 'done',
      detail: !input.exitApprovalRequired
        ? 'An exit is approved as it is raised, by whoever raises it'
        : input.exitApproverCount === 0
          ? 'Exits wait for approval, but nobody is named — anyone with the grant may approve'
          : `Exits are routed to ${plural(input.exitApproverCount, 'named approver')}`,
    },
    {
      key: 'conduct',
      title: 'Set up how conduct is handled',
      description:
        'The categories an incident is filed under, and the point at which repeated incidents stop being the class teacher\'s responsibility and go up for review.',
      required: false,
      status: conductStatus(input),
      detail: conductDetail(input),
    },
  ];
}

/* -------------------------------------------------------------------------- */

function designDetail(
  summary: DesignSummary,
  copy: { none: string; blank: string; unmapped: string; noun: string },
): string {
  if (summary.total === 0) return copy.none;
  if (summary.drawn === 0) return copy.blank;
  if (summary.mapped === 0) return copy.unmapped;
  return `${plural(summary.drawn, copy.noun)} drawn, ${summary.mapped} mapped to a class`;
}

/**
 * Letters and the transfer certificate, scored together.
 *
 * The TC carries the weight: a school with ten bonafide letters and no TC
 * cannot let a child leave with the one document the next school will ask for,
 * so a missing TC is `attention` rather than the `todo` a missing letter is.
 */
function lettersStatus(input: StudentReadinessInput): ReadinessStatus {
  const tc = designStatus(input.transferCertificates, true);
  const letters = designStatus(input.letters, false);
  if (tc === 'todo' && letters === 'todo') return 'todo';
  if (tc !== 'done' || letters !== 'done') return 'attention';
  return 'done';
}

function lettersDetail(input: StudentReadinessInput): string {
  const { letters, transferCertificates: tc } = input;
  if (letters.total === 0 && tc.total === 0) {
    return 'Nothing designed, so no letter or certificate can be issued';
  }
  const parts: string[] = [];
  parts.push(
    letters.drawn > 0
      ? `${plural(letters.drawn, 'letter design')}`
      : letters.total > 0
        ? 'letter designs exist but none is drawn on'
        : 'no letter design',
  );
  parts.push(
    tc.drawn === 0
      ? tc.total > 0
        ? 'a transfer certificate that is still blank'
        : 'no transfer certificate'
      : tc.mapped === 0
        ? 'a transfer certificate mapped to no class'
        : 'a transfer certificate ready',
  );
  return `${parts[0]}, ${parts[1]}`;
}

function conductStatus(input: StudentReadinessInput): ReadinessStatus {
  if (input.activeIncidentTypeCount === 0) return 'todo';
  if (input.escalationRuleCount > 0 && !input.hasPrincipalReviewRole) return 'attention';
  return 'done';
}

function conductDetail(input: StudentReadinessInput): string {
  if (input.activeIncidentTypeCount === 0) {
    return input.incidentTypeCount > 0
      ? 'Every incident type is retired, so the report form has nothing to choose from'
      : 'No incident types, so an incident cannot be filed under anything';
  }
  if (input.escalationRuleCount === 0) {
    return `${plural(input.activeIncidentTypeCount, 'incident type')} — nothing escalates on its own`;
  }
  if (!input.hasPrincipalReviewRole) {
    return `${plural(input.escalationRuleCount, 'escalation rule')}, but no role is named to review what they raise`;
  }
  return `${plural(input.activeIncidentTypeCount, 'incident type')} and ${plural(input.escalationRuleCount, 'escalation rule')}`;
}
