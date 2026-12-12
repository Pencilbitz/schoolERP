import {
  plural,
  type ReadinessStatus,
  type ReadinessStep as SharedReadinessStep,
} from '@/components/shared/setup/readiness';

export type { ReadinessStatus };
export { readinessGaps, readinessScore } from '@/components/shared/setup/readiness';

/**
 * What "this school can sign in" actually means, computed once.
 *
 * ── Why account activation needed a guide at all ───────────────────────────
 * Every other module's setup fails loudly: an unpriced fee head bills nothing,
 * an undesigned certificate refuses to print. This one fails at the door, to
 * somebody who cannot tell you about it. A staff login minted against no role
 * opens a dashboard that refuses every page. A parent login with no child
 * linked opens a portal with nothing in it. A batch of four hundred credentials
 * "sent" through a channel this school never configured leaves four hundred
 * skipped rows in the log and an office that believes the families were told.
 * All three look finished from the desk that made them, and the person who
 * finds out is a parent at a login screen at nine at night.
 *
 * So the six decisions are listed in the order a school makes them — roles
 * before logins, because the role is copied onto the profile at the moment the
 * account is minted and changing it afterwards is a second job; the directory
 * before the parent logins, because the login is keyed on the mobile number
 * that the directory derives from the roll.
 *
 * The vocabulary and the chrome are the shared ones, so a tick means here what
 * it means on Admission, Student and Staff setup.
 */

export type AccountsSetupKey =
  | 'roles'
  | 'staff'
  | 'portal'
  | 'directory'
  | 'parents'
  | 'delivery';

/** One accounts step. The shape is shared; the key union is ours. */
export type AccountsReadinessStep = SharedReadinessStep<AccountsSetupKey>;

/** Which channels this school can actually send credentials on. */
export interface ChannelSummary {
  sms: boolean;
  email: boolean;
  whatsapp: boolean;
}

export interface AccountsReadinessInput {
  /** Roles a staff login can be minted against. */
  staffRoleCount: number;
  /** Roles a parent login can be minted against — the portal vocabulary. */
  parentRoleCount: number;
  /** Roles of either scope with not one page ticked. */
  rolesWithoutGrants: number;

  /** The establishment: `status = 'active'`, which is who a login is for. */
  activeStaff: number;
  staffWithLogin: number;
  /** Staff holding no role — the login that opens a dashboard refusing itself. */
  staffWithoutRole: number;

  /** Children on this year's roll, which is what the directory is derived from. */
  activeStudents: number;
  /** Of those, how many nobody is listed as the parent of. */
  studentsWithoutGuardian: number;

  guardianCount: number;
  guardiansWithLogin: number;
  /** Logins onto an empty portal. */
  guardiansWithoutChild: number;
  /** Logins holding no portal role, so nothing decides what they may open. */
  loginsWithoutPortalRole: number;
  /** Guardians whose credentials have been sent at least once. */
  credentialsSent: number;
  /** Guardians with an email address — the second delivery channel. */
  guardiansWithEmail: number;

  channels: ChannelSummary;
}

export function buildAccountsReadiness(input: AccountsReadinessInput): AccountsReadinessStep[] {
  return [
    {
      key: 'roles',
      title: 'Decide what each role may do',
      description:
        'The roles a login is created with, and the pages each role may open. Staff and parents are ticked against two different page lists.',
      required: true,
      status: rolesStatus(input),
      detail: rolesDetail(input),
    },
    {
      key: 'staff',
      title: 'Create the staff logins',
      description:
        'One account for each employee, named after the employee number, created with the role on that record.',
      required: true,
      status: staffStatus(input),
      detail: staffDetail(input),
    },
    {
      key: 'portal',
      title: 'Decide what a parent may see',
      description:
        'The portal role every family login is given, covering fees, results, attendance, chat and the forms they may fill in.',
      required: false,
      status: portalStatus(input),
      detail: portalDetail(input),
    },
    {
      key: 'directory',
      title: 'Build the parent directory',
      description:
        'Fathers, mothers and guardians taken from the student records, each linked to their own children.',
      required: true,
      status: directoryStatus(input),
      detail: directoryDetail(input),
    },
    {
      key: 'parents',
      title: 'Create the parent logins',
      description:
        'One account for each mobile number, covering every child registered with it. A father, a mother and a guardian are three separate accounts for the same children.',
      required: false,
      status: parentsStatus(input),
      detail: parentsDetail(input),
    },
    {
      key: 'delivery',
      title: 'Send the credentials out',
      description:
        'How a password reaches the family it belongs to. Nothing here can read one back, so every resend issues a new one.',
      required: false,
      status: deliveryStatus(input),
      detail: deliveryDetail(input),
    },
  ];
}

/* -------------------------------------------------------------------------- */

/**
 * A role with no page ticked is the failure this step exists to catch.
 *
 * It is a row on the roles screen like any other, it is offered by every picker
 * that mints an account, and everybody minted against it signs in successfully
 * onto a dashboard that refuses every page they open. Counting roles calls that
 * configured.
 */
function rolesStatus(input: AccountsReadinessInput): ReadinessStatus {
  if (input.staffRoleCount === 0) return 'todo';
  if (input.rolesWithoutGrants > 0) return 'attention';
  if (input.parentRoleCount === 0) return 'attention';
  return 'done';
}

function rolesDetail(input: AccountsReadinessInput): string {
  if (input.staffRoleCount === 0) {
    return 'No staff role exists, so a login has nothing to be minted against';
  }
  if (input.rolesWithoutGrants > 0) {
    return `${plural(input.rolesWithoutGrants, 'role')} with no page ticked — anybody holding one signs in and is refused everywhere`;
  }
  if (input.parentRoleCount === 0) {
    return `${plural(input.staffRoleCount, 'staff role')} and no portal role, so a family login has nothing to hold`;
  }
  return `${plural(input.staffRoleCount, 'staff role')} and ${plural(input.parentRoleCount, 'portal role')}, all with pages ticked`;
}

function staffStatus(input: AccountsReadinessInput): ReadinessStatus {
  if (input.activeStaff === 0) return 'todo';
  if (input.staffWithLogin === 0) return 'todo';
  if (input.staffWithoutRole > 0) return 'attention';
  return input.staffWithLogin < input.activeStaff ? 'attention' : 'done';
}

function staffDetail(input: AccountsReadinessInput): string {
  if (input.activeStaff === 0) return 'Nobody on the staff yet';
  if (input.staffWithLogin === 0) {
    return `None of the ${plural(input.activeStaff, 'employee')} can sign in yet`;
  }
  if (input.staffWithoutRole > 0) {
    return `${input.staffWithLogin} of ${input.activeStaff} can sign in — ${plural(input.staffWithoutRole, 'record')} with no role at all, and a login minted from one is refused every page`;
  }
  const without = input.activeStaff - input.staffWithLogin;
  return without === 0
    ? `All ${plural(input.activeStaff, 'employee')} can sign in`
    : `${input.staffWithLogin} of ${input.activeStaff} can sign in — ${plural(without, 'employee')} without an account`;
}

function portalStatus(input: AccountsReadinessInput): ReadinessStatus {
  if (input.parentRoleCount === 0) return 'todo';
  if (input.loginsWithoutPortalRole > 0) return 'attention';
  return 'done';
}

function portalDetail(input: AccountsReadinessInput): string {
  if (input.parentRoleCount === 0) {
    return 'No portal role, so nothing decides what a family login may open';
  }
  if (input.loginsWithoutPortalRole > 0) {
    return `${plural(input.loginsWithoutPortalRole, 'family login')} holding no portal role`;
  }
  return `${plural(input.parentRoleCount, 'portal role')} — every family login holds one`;
}

function directoryStatus(input: AccountsReadinessInput): ReadinessStatus {
  if (input.guardianCount === 0) return 'todo';
  if (input.guardiansWithoutChild > 0) return 'attention';
  if (input.studentsWithoutGuardian > 0) return 'attention';
  return 'done';
}

function directoryDetail(input: AccountsReadinessInput): string {
  if (input.guardianCount === 0) {
    return input.activeStudents === 0
      ? 'Nobody on the roll to derive parents from yet'
      : `No parents on file — “Build from roll” derives them from the ${plural(input.activeStudents, 'child', 'children')} enrolled`;
  }
  const holes: string[] = [];
  if (input.guardiansWithoutChild > 0) {
    holes.push(`${input.guardiansWithoutChild} linked to no child`);
  }
  if (input.studentsWithoutGuardian > 0) {
    holes.push(`${input.studentsWithoutGuardian} on the roll with no parent on file`);
  }
  return holes.length > 0
    ? `${plural(input.guardianCount, 'parent')} — ${holes.join(', ')}`
    : `${plural(input.guardianCount, 'parent')}, every one linked to a child and every child claimed`;
}

function parentsStatus(input: AccountsReadinessInput): ReadinessStatus {
  if (input.guardianCount === 0) return 'todo';
  if (input.guardiansWithLogin === 0) return 'todo';
  return input.guardiansWithLogin < input.guardianCount ? 'attention' : 'done';
}

function parentsDetail(input: AccountsReadinessInput): string {
  if (input.guardianCount === 0) return 'No parents on file to give an account to';
  if (input.guardiansWithLogin === 0) {
    return `None of the ${plural(input.guardianCount, 'parent')} can sign in yet`;
  }
  const without = input.guardianCount - input.guardiansWithLogin;
  return without === 0
    ? `All ${plural(input.guardianCount, 'parent')} can sign in`
    : `${input.guardiansWithLogin} of ${input.guardianCount} can sign in — ${plural(without, 'parent')} without an account`;
}

/**
 * A channel this school cannot send on is the state worth interrupting about.
 *
 * `configuredChannels` already answers by the rule the sender actually sends
 * by — a school row wins, the shared platform account is the fallback, and the
 * fallback only counts when the school has stated the identity it cannot
 * supply. So "no channel" here means a Send that will produce nothing but
 * skipped rows, which is the failure that looks exactly like success.
 */
function deliveryStatus(input: AccountsReadinessInput): ReadinessStatus {
  const live = input.channels.sms || input.channels.email || input.channels.whatsapp;
  if (!live) return input.guardiansWithLogin === 0 ? 'todo' : 'attention';
  if (input.guardiansWithLogin === 0) return 'todo';
  return input.credentialsSent < input.guardiansWithLogin ? 'attention' : 'done';
}

function deliveryDetail(input: AccountsReadinessInput): string {
  const live = [
    input.channels.sms ? 'SMS' : null,
    input.channels.email ? 'email' : null,
    input.channels.whatsapp ? 'WhatsApp' : null,
  ].filter((name): name is string => Boolean(name));

  if (live.length === 0) {
    return 'No channel is live, so sending a password produces nothing but a skipped row in the log';
  }
  if (input.guardiansWithLogin === 0) {
    return `${live.join(' and ')} ready — no family login has been created to send yet`;
  }
  const unsent = input.guardiansWithLogin - input.credentialsSent;
  return unsent > 0
    ? `${live.join(' and ')} live — ${plural(unsent, 'family', 'families')} with an account they have never been told about`
    : `${live.join(' and ')} live, and every family login has been sent out`;
}
