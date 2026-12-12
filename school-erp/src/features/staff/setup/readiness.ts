import {
  plural,
  type DesignSummary,
  type ReadinessStatus,
  type ReadinessStep as SharedReadinessStep,
} from '@/components/shared/setup/readiness';

export type { DesignSummary, ReadinessStatus };
export { readinessGaps, readinessScore } from '@/components/shared/setup/readiness';

/**
 * What "the staff module is set up" actually means, computed once.
 *
 * ── Why the staffroom needed this more than the roll did ───────────────────
 * A student record that is missing something shows it: the child is on a list,
 * in a class, and somebody notices. An employee record that is missing
 * something is invisible until the day it costs somebody money or a signature.
 * No department skips a level of the leave chain. No reporting head leaves an
 * approval chain starting nowhere — `staff.reporting_head_id` is what a policy
 * with `requires_reporting_head_approval` walks up, and until 0092's own screen
 * arrived the column was written one full-form save at a time. No leave policy
 * assignment means a teacher applying for leave has no balance to apply
 * against. Every one of those is silent, and the staff directory reports none
 * of them.
 *
 * So the eight decisions are listed, in the order a school makes them, each one
 * saying where this school actually stands. The vocabulary and the chrome are
 * the shared ones, so a tick means here exactly what it means on Admission and
 * Student setup.
 *
 * ── Why every step opens another screen ────────────────────────────────────
 * Unlike admission's switches and students' short lists, all eight of these are
 * full screens — a two-tab reporting workspace, a four-tab leave engine, two
 * document designers, a form builder. None of them shrinks into a card without
 * becoming a second editor writing the same rows a different way, so the guide
 * reports the state and opens the real thing. It says so, rather than promising
 * a save that never happens here.
 */

export type StaffSetupKey =
  | 'structure'
  | 'record'
  | 'reporting'
  | 'leave'
  | 'identity'
  | 'letters'
  | 'exits'
  | 'conduct';

/** One staff step. The shape is shared; the key union is ours. */
export type StaffReadinessStep = SharedReadinessStep<StaffSetupKey>;

export interface StaffReadinessInput {
  departmentCount: number;
  designationCount: number;
  groupCount: number;
  /** The establishment: `status <> 'inactive'`, which is who any of this is about. */
  activeStaff: number;
  missingDepartment: number;
  missingDesignation: number;
  missingEmployeeNo: number;
  /** Whether the staff form has been arranged at all, or is the shipped one. */
  layoutCustomised: boolean;
  customFieldCount: number;
  withReportingHead: number;
  leaveTypeCount: number;
  /** Rows in `leave_grants` — leave actually given to somebody. */
  leaveGrantCount: number;
  /** A school-wide grant reaches everybody, so its presence settles coverage. */
  leaveCoveredAll: boolean;
  /** Departments and people named by a narrower grant. */
  leaveNamedTargets: number;
  /** Configured approval levels, at any scope. */
  leaveChainCount: number;
  idCards: DesignSummary;
  letters: DesignSummary;
  /** How many people Settings → Approvals names for a resignation. */
  exitApproverCount: number;
  remarkCategoryCount: number;
}

/**
 * A staff printable's verdict.
 *
 * Neither kind is chosen by class — there is no such thing as a staff class.
 * `loadStaffIdCardTemplate` takes the first ACTIVE design whose html is not
 * blank, and a staff letter is picked by name at the moment it is issued. So
 * "drawn" is the whole test, and an empty design is the failure worth naming:
 * it is offered by the picker and skipped by the loader, which looks from the
 * outside like the print button doing nothing.
 */
function designStatus(summary: DesignSummary): ReadinessStatus {
  if (summary.total === 0) return 'todo';
  if (summary.drawn === 0) return 'attention';
  return 'done';
}

export function buildStaffReadiness(input: StaffReadinessInput): StaffReadinessStep[] {
  return [
    {
      key: 'structure',
      title: 'Name the departments and job titles',
      description:
        'The departments staff belong to, the designations they hold, and the named groups you send things to.',
      required: true,
      status: structureStatus(input),
      detail: structureDetail(input),
    },
    {
      key: 'record',
      title: 'Decide what a staff record asks',
      description:
        'Which fields the employee record shows, under which headings, and which of them are mandatory.',
      required: true,
      // No "unset": the form ships with fields, so a school that has never
      // opened this screen is asking the default questions, not none.
      status: input.layoutCustomised ? 'done' : 'attention',
      detail: input.layoutCustomised
        ? input.customFieldCount > 0
          ? `Arranged, with ${plural(input.customFieldCount, 'question')} of your own`
          : 'Arranged for this school'
        : 'Using the form exactly as shipped — check it asks what your school needs',
    },
    {
      key: 'reporting',
      title: 'Say who reports to whom',
      description:
        'The reporting head on each record. A leave request goes up this chain before it reaches anyone else.',
      required: false,
      status: reportingStatus(input),
      detail: reportingDetail(input),
    },
    {
      key: 'leave',
      title: 'Set up leave',
      description:
        'The kinds of leave, the policies that grant them, the approval chain, and who is on which policy.',
      required: false,
      status: leaveStatus(input),
      detail: leaveDetail(input),
    },
    {
      key: 'identity',
      title: 'Design the staff identity card',
      description: 'One card at 54×86mm, printed a department at a time.',
      required: false,
      status: designStatus(input.idCards),
      detail:
        input.idCards.total === 0
          ? 'No card design, so staff identity cards cannot be printed'
          : input.idCards.drawn === 0
            ? 'A card design exists but nothing is drawn on it — printing skips a blank design'
            : `${plural(input.idCards.drawn, 'card design')} ready`,
    },
    {
      key: 'letters',
      title: 'Design the staff letters',
      description:
        'Service and experience certificates, the acceptance of a resignation, and the relieving letter.',
      required: false,
      status: designStatus(input.letters),
      detail:
        input.letters.total === 0
          ? 'Nothing designed, so no certificate or letter can be issued to an employee'
          : input.letters.drawn === 0
            ? 'Letter designs exist but none has anything drawn on it'
            : `${plural(input.letters.drawn, 'letter design')} ready`,
    },
    {
      key: 'exits',
      title: 'Decide who agrees to a resignation',
      description:
        'Relieving a staff member removes them from the staff list, the timetable and the directory, so it needs an approval first.',
      required: false,
      /*
       * There is no switch to turn this off, unlike a student exit: a staff exit
       * always waits for a decision. What a school chooses is WHO — and with
       * nobody named, `approval_route` returns empty and anyone holding the
       * approve permission on staff may decide. That is the state worth flagging,
       * and the sentence says what actually happens rather than claiming
       * resignations are stuck.
       */
      status: input.exitApproverCount === 0 ? 'attention' : 'done',
      detail:
        input.exitApproverCount === 0
          ? 'Nobody is named — anyone with the approve permission on staff may relieve somebody'
          : `Resignations are routed to ${plural(input.exitApproverCount, 'named approver')}`,
    },
    {
      key: 'conduct',
      title: 'List what a remark can be about',
      description: 'The categories a note about an employee is filed under.',
      required: false,
      status: input.remarkCategoryCount > 0 ? 'done' : 'todo',
      detail:
        input.remarkCategoryCount > 0
          ? `${plural(input.remarkCategoryCount, 'category', 'categories')} to file a remark under`
          : 'No categories, so a remark cannot be filed under anything',
    },
  ];
}

/* -------------------------------------------------------------------------- */

/**
 * Departments are the one step where "there are rows" is the wrong test.
 *
 * A school can name six departments and leave half the staffroom in none of
 * them, and a row-count calls that done — while every one of those records
 * skips a level of the leave chain and prints a blank line on a letter. So the
 * unfilled records are what decides this, exactly as unset age ranges decide
 * admission's age step.
 */
function structureStatus(input: StaffReadinessInput): ReadinessStatus {
  if (input.departmentCount === 0) return 'todo';
  if (input.designationCount === 0) return 'attention';
  if (input.missingDepartment > 0 || input.missingDesignation > 0) return 'attention';
  return 'done';
}

function structureDetail(input: StaffReadinessInput): string {
  if (input.departmentCount === 0) {
    return 'No department exists, so nobody can be filed under one';
  }
  if (input.designationCount === 0) {
    return `${plural(input.departmentCount, 'department')} and no job titles`;
  }
  const holes: string[] = [];
  if (input.missingDepartment > 0) holes.push(`${input.missingDepartment} without a department`);
  if (input.missingDesignation > 0) holes.push(`${input.missingDesignation} without a job title`);
  if (holes.length > 0) {
    return `${plural(input.departmentCount, 'department')}, ${plural(input.designationCount, 'job title')} — ${holes.join(', ')}`;
  }
  return `${plural(input.departmentCount, 'department')}, ${plural(input.designationCount, 'job title')}, every record filed`;
}

function reportingStatus(input: StaffReadinessInput): ReadinessStatus {
  if (input.activeStaff === 0) return 'todo';
  if (input.withReportingHead === 0) return 'todo';
  // The head of the school reports to nobody, so full coverage is not the test:
  // a handful without one is a structure, and most without one is a gap.
  return input.withReportingHead < input.activeStaff / 2 ? 'attention' : 'done';
}

function reportingDetail(input: StaffReadinessInput): string {
  if (input.activeStaff === 0) return 'Nobody on the staff yet';
  if (input.withReportingHead === 0) {
    return 'Nobody has a reporting head, so any approval chain that asks for one starts nowhere';
  }
  const without = input.activeStaff - input.withReportingHead;
  return without === 0
    ? `All ${plural(input.activeStaff, 'employee')} report to somebody`
    : `${input.withReportingHead} of ${input.activeStaff} report to somebody — ${plural(without, 'record')} without a head`;
}

function leaveStatus(input: StaffReadinessInput): ReadinessStatus {
  if (input.leaveTypeCount === 0) return 'todo';
  // Types with nothing granted: the module is inert, nobody can apply.
  if (input.leaveGrantCount === 0) return 'attention';
  /*
   * Nobody reached. A school-wide grant settles it; otherwise somebody has to
   * have been named. `leaveChainCount` is deliberately NOT a condition —
   * 0516's resolver falls back to the reporting head, so an unconfigured chain
   * routes correctly rather than approving on arrival.
   */
  if (input.activeStaff > 0 && !input.leaveCoveredAll && input.leaveNamedTargets === 0) {
    return 'attention';
  }
  return 'done';
}

function leaveDetail(input: StaffReadinessInput): string {
  if (input.leaveTypeCount === 0) {
    return 'No leave types, so nobody can apply for anything';
  }
  if (input.leaveGrantCount === 0) {
    return `${plural(input.leaveTypeCount, 'leave type')} and nothing granted to anybody`;
  }
  if (!input.leaveCoveredAll && input.leaveNamedTargets === 0) {
    return `${plural(input.leaveGrantCount, 'grant')} that reach nobody — no school-wide grant and nobody named`;
  }
  if (!input.leaveCoveredAll) {
    return `${plural(input.leaveTypeCount, 'leave type')} granted to ${plural(input.leaveNamedTargets, 'department or person')} — no school-wide grant, so check nobody is left out`;
  }
  return `${plural(input.leaveTypeCount, 'leave type')} across ${plural(input.leaveGrantCount, 'grant')}, everybody covered`;
}
