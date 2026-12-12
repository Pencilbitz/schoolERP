import {
  buildAccountsReadiness,
  type AccountsReadinessInput,
  type AccountsReadinessStep,
  type ChannelSummary,
} from './readiness';

/**
 * Everything the account screens are built from, as one value.
 *
 * The guided walk on its own route and the desks at Settings → Account
 * activation are handed the same object, so the two can never show a school two
 * different states of itself. Same arrangement as admission's, students' and
 * staff's.
 */

export interface AccountsSetupData {
  staffRoleCount: number;
  parentRoleCount: number;
  rolesWithoutGrants: number;

  activeStaff: number;
  staffWithLogin: number;
  staffWithoutRole: number;

  activeStudents: number;
  studentsWithoutGuardian: number;

  guardianCount: number;
  guardiansWithLogin: number;
  guardiansWithoutChild: number;
  loginsWithoutPortalRole: number;
  credentialsSent: number;
  guardiansWithEmail: number;

  channels: ChannelSummary;

  canEdit: boolean;
}

/**
 * Where this school stands, derived from the payload alone.
 *
 * Pure, so the rail on the guide and any list rendered elsewhere are the same
 * six answers — computed twice, never disagreeing.
 */
export function readinessFor(data: AccountsSetupData): AccountsReadinessStep[] {
  const input: AccountsReadinessInput = {
    staffRoleCount: data.staffRoleCount,
    parentRoleCount: data.parentRoleCount,
    rolesWithoutGrants: data.rolesWithoutGrants,
    activeStaff: data.activeStaff,
    staffWithLogin: data.staffWithLogin,
    staffWithoutRole: data.staffWithoutRole,
    activeStudents: data.activeStudents,
    studentsWithoutGuardian: data.studentsWithoutGuardian,
    guardianCount: data.guardianCount,
    guardiansWithLogin: data.guardiansWithLogin,
    guardiansWithoutChild: data.guardiansWithoutChild,
    loginsWithoutPortalRole: data.loginsWithoutPortalRole,
    credentialsSent: data.credentialsSent,
    guardiansWithEmail: data.guardiansWithEmail,
    channels: data.channels,
  };

  return buildAccountsReadiness(input);
}
