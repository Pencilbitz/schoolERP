'use client';

import { IdCard, KeyRound, SendHorizontal, ShieldCheck, UserRoundCheck, Users } from '@/components/icon-set';

import { StepPanel } from '@/components/shared/setup/step-panel';

import type { AccountsSetupKey } from './readiness';
import { readinessFor, type AccountsSetupData } from './setup-data';

/**
 * One step's card — the only place that says what an account step is made of.
 *
 * Every card here is a `StepPanel`: it states what this school has and opens
 * the screen that owns the decision. Nothing on this page saves. Neither desk
 * shrinks into a card without becoming a second thing that mints logins — and
 * an account minted two different ways is the one bug in this module nobody
 * can undo, because the password it issued has already gone out by SMS.
 */

/** The sentence above a step's card — what it decides, and why it is here. */
export const STEP_INTROS: Record<AccountsSetupKey, string> = {
  roles:
    'What a login is allowed to do, decided before any login exists. The role is copied onto the profile at the moment the account is minted, so getting this wrong first is a job you do again, one person at a time.',
  staff:
    'The staffroom’s accounts. One per employee, named after the employee number, minted with the role their record holds — which is why the record comes first.',
  portal:
    'What a family sees when they sign in. Fees, results, attendance, chat and forms are each a tick on the portal role, and the portal is what the school has said it may show, not everything the database holds.',
  directory:
    'Who the parents are. Derived from the roll rather than typed: the mobile number on a child’s record is what a family login is keyed on, so the directory is built from the children and then corrected by hand.',
  parents:
    'The families’ accounts. One per mobile number covering every child on it — a father, a mother and a guardian are three accounts onto the same children, and each of the three signs in as themselves.',
  delivery:
    'How a password reaches the family it belongs to. Nothing in this system can read a password back once it is issued, so this is not a convenience: it is the only moment the credential exists in readable form.',
};

export function AccountsSetupStep({
  step,
  data,
}: {
  step: AccountsSetupKey;
  data: AccountsSetupData;
}) {
  const { canEdit } = data;
  // The same six verdicts the rail reads, so a panel can never disagree with
  // the row that opened it.
  const status = Object.fromEntries(
    readinessFor(data).map((entry) => [entry.key, entry.status]),
  ) as Record<AccountsSetupKey, ReturnType<typeof readinessFor>[number]['status']>;

  const staffWithout = Math.max(0, data.activeStaff - data.staffWithLogin);
  const parentsWithout = Math.max(0, data.guardianCount - data.guardiansWithLogin);
  const unsent = Math.max(0, data.guardiansWithLogin - data.credentialsSent);
  const liveChannels = [
    data.channels.sms ? 'SMS' : null,
    data.channels.email ? 'Email' : null,
    data.channels.whatsapp ? 'WhatsApp' : null,
  ].filter((name): name is string => Boolean(name));

  switch (step) {
    case 'roles':
      return (
        <StepPanel
          icon={ShieldCheck}
          title="Roles, and what each one may open"
          description="Staff roles are set against the dashboard pages, and portal roles are set against the parent portal pages. Both are managed on this one screen."
          tone="warning"
          status={status.roles}
          canEdit={canEdit}
          facts={[
            {
              label: 'Staff roles',
              value: data.staffRoleCount === 0 ? 'None yet' : String(data.staffRoleCount),
              warn: data.staffRoleCount === 0,
            },
            {
              label: 'Portal roles',
              value: data.parentRoleCount === 0 ? 'None yet' : String(data.parentRoleCount),
              warn: data.parentRoleCount === 0,
            },
            {
              label: 'With nothing ticked',
              value: data.rolesWithoutGrants === 0 ? 'None' : String(data.rolesWithoutGrants),
              warn: data.rolesWithoutGrants > 0,
            },
          ]}
          href="/settings/roles"
          linkLabel="Open Roles & permissions"
          secondary={[{ href: '/settings/role-assignment', label: 'Who holds which role' }]}
          note="A role with no page ticked is not an empty row. Everyone created with it signs in perfectly well, onto a dashboard that refuses every page they open. That looks like a broken account rather than an unfinished role."
        />
      );

    case 'staff':
      return (
        <StepPanel
          icon={IdCard}
          title="Staff logins"
          description="Select the employees who need an account, choose what the username is made from, and create them in one run."
          tone="primary"
          status={status.staff}
          canEdit={canEdit}
          facts={[
            { label: 'On the staff', value: String(data.activeStaff) },
            {
              label: 'Can sign in',
              value: `${data.staffWithLogin} of ${data.activeStaff}`,
              warn: staffWithout > 0,
            },
            {
              label: 'Holding no role',
              value: data.staffWithoutRole === 0 ? 'None' : String(data.staffWithoutRole),
              warn: data.staffWithoutRole > 0,
            },
          ]}
          href="/settings/accounts"
          linkLabel="Open the staff desk"
          secondary={[{ href: '/staff', label: 'Staff Room' }]}
          note="The role on the staff record is copied onto the profile as the account is created. Fix a missing role on the record first, because changing it afterwards is a separate job, done one person at a time."
        />
      );

    case 'portal':
      return (
        <StepPanel
          icon={UserRoundCheck}
          title="The portal role"
          description="One role, held by every family login, which decides the parent portal pages a family may open."
          tone="info"
          status={status.portal}
          canEdit={canEdit}
          facts={[
            {
              label: 'Portal roles',
              value: data.parentRoleCount === 0 ? 'None yet' : String(data.parentRoleCount),
              warn: data.parentRoleCount === 0,
            },
            {
              label: 'Logins holding one',
              value: `${data.guardiansWithLogin - data.loginsWithoutPortalRole} of ${data.guardiansWithLogin}`,
              warn: data.loginsWithoutPortalRole > 0,
            },
          ]}
          href="/settings/roles"
          linkLabel="Tick the portal pages"
          secondary={[{ href: '/settings/chat-settings', label: 'Who may start a chat' }]}
          note="The portal and the student portal are two doors onto the same family, and both ask this role. A page switched off here is switched off at both."
        />
      );

    case 'directory':
      return (
        <StepPanel
          icon={Users}
          title="The parent directory"
          description="Build from roll reads the guardian details from every child's record. It creates one parent account for each mobile number, already linked to their children."
          tone="info"
          status={status.directory}
          canEdit={canEdit}
          facts={[
            {
              label: 'Parents on file',
              value: data.guardianCount === 0 ? 'None yet' : String(data.guardianCount),
              warn: data.guardianCount === 0,
            },
            {
              label: 'Linked to no child',
              value: data.guardiansWithoutChild === 0 ? 'None' : String(data.guardiansWithoutChild),
              warn: data.guardiansWithoutChild > 0,
            },
            {
              label: 'Children with no parent',
              value:
                data.studentsWithoutGuardian === 0
                  ? 'None'
                  : `${data.studentsWithoutGuardian} of ${data.activeStudents}`,
              warn: data.studentsWithoutGuardian > 0,
            },
          ]}
          href="/settings/accounts?tab=parents"
          linkLabel="Open the parent desk"
          secondary={[{ href: '/students', label: 'Student roll' }]}
          note="A parent linked to no child gets a login to an empty portal, with no fees, no results and no attendance, and nothing in the app explains why. Link the child before the account is created."
        />
      );

    case 'parents':
      return (
        <StepPanel
          icon={KeyRound}
          title="Family logins"
          description="Create accounts one at a time or hundreds at a time. The run is processed in batches, and the accounts already created are kept even if a later batch fails."
          tone="primary"
          status={status.parents}
          canEdit={canEdit}
          facts={[
            { label: 'Parents on file', value: String(data.guardianCount) },
            {
              label: 'Can sign in',
              value: `${data.guardiansWithLogin} of ${data.guardianCount}`,
              warn: parentsWithout > 0,
            },
            {
              label: 'Reachable by email',
              value: `${data.guardiansWithEmail} of ${data.guardianCount}`,
            },
          ]}
          href="/settings/accounts?tab=parents"
          linkLabel="Create the family logins"
          note="The results panel that appears after a run is the only readable copy of the passwords it issued, so download it before leaving the screen. A resend cannot repeat a password, it issues a new one."
        />
      );

    case 'delivery':
      return (
        <StepPanel
          icon={SendHorizontal}
          title="Sending login details"
          description="SMS, WhatsApp and email. The channel is chosen by the same rule the sender uses: your school's own gateway if it has one, or the platform's account if it does not."
          tone="warning"
          status={status.delivery}
          canEdit={canEdit}
          facts={[
            {
              label: 'Live channels',
              value: liveChannels.length === 0 ? 'None' : liveChannels.join(' · '),
              warn: liveChannels.length === 0,
            },
            {
              label: 'Login details sent',
              value: `${data.credentialsSent} of ${data.guardiansWithLogin}`,
              warn: unsent > 0,
            },
            {
              label: 'Reachable by email',
              value: `${data.guardiansWithEmail} of ${data.guardianCount}`,
            },
          ]}
          href="/settings/communication"
          linkLabel="Open Communication settings"
          secondary={[
            { href: '/settings/school-profile', label: 'Sender name & address' },
            { href: '/settings/accounts?tab=parents', label: 'Send from the parent desk' },
          ]}
          note="A shared gateway can send for any school, but it cannot say who the message is from. Until this school sets its own sender ID and email address on the school profile, a send on the platform's account is refused and recorded as skipped."
        />
      );
  }
}
