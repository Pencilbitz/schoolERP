'use client';

import {
  BadgeCheck,
  CalendarOff,
  ClipboardList,
  IdCard,
  List,
  LogOut,
  Mail,
  Network,
} from '@/components/icon-set';

import { StepPanel } from '@/components/shared/setup/step-panel';

import type { StaffSetupKey } from './readiness';
import { readinessFor, type StaffSetupData } from './setup-data';

/**
 * One step's card — the only place that says what a staff step is made of.
 *
 * The workspace at Settings → Staff and the guided walk both render this and
 * nothing else, so a step that changes changes on both the same day. That is
 * the whole reason it is a component rather than a `switch` inside each screen.
 *
 * Every card here is a `StepPanel`: it states what this school has and opens
 * the screen that owns the decision. Nothing on this page saves — see the note
 * on `readiness.ts` for why none of the eight shrinks into a card without
 * becoming a second editor writing the same rows a different way.
 */

/** The sentence above a step's card — what it decides, and why it is here. */
export const STEP_INTROS: Record<StaffSetupKey, string> = {
  structure:
    'How the staffroom is divided. A department is not decoration: leave approval climbs it, letters print the job title, and a record filed under neither is a record several other screens quietly skip.',
  record:
    'What the employee record asks. A field you need but never made mandatory is the one that turns up empty on the day somebody wants a salary certificate.',
  reporting:
    'Who signs off whose leave, before it reaches anybody else. This is one column on the staff record, and it is the column a leave policy walks up first.',
  leave: 'The kinds of leave, who is entitled to how much of each, who approves it, and which employees are on which policy. Nobody has a balance until they are on one.',
  identity: 'The card an employee carries. Printing takes the first design with something drawn on it, a department at a time.',
  letters:
    'What an employee is handed on paper. A service certificate while they are here, and the acceptance and relieving letters when they go.',
  exits:
    'Being relieved takes somebody off the staff, off the timetable and out of the directory. Who agrees to that is a decision, not a default.',
  conduct: 'What a note about an employee can be filed under. Nothing here writes a remark; it decides what the remark form offers.',
};

export function StaffSetupStep({ step, data }: { step: StaffSetupKey; data: StaffSetupData }) {
  const { canEdit } = data;
  // The same eight verdicts the checklist and the rail read, so a panel can
  // never disagree with the row that opened it.
  const status = Object.fromEntries(
    readinessFor(data).map((entry) => [entry.key, entry.status]),
  ) as Record<StaffSetupKey, ReturnType<typeof readinessFor>[number]['status']>;

  switch (step) {
    case 'structure':
      return (
        <StepPanel
          icon={Network}
          title="Departments, job titles and groups"
          description="The departments staff belong to, the designations they hold, and the named sets you send things to."
          tone="info"
          status={status.structure}
          canEdit={canEdit}
          facts={[
            {
              label: 'Departments',
              value: data.departmentCount === 0 ? 'None yet' : String(data.departmentCount),
              warn: data.departmentCount === 0,
            },
            {
              label: 'Job titles',
              value: data.designationCount === 0 ? 'None yet' : String(data.designationCount),
              warn: data.designationCount === 0,
            },
            {
              label: 'Records not filed',
              value:
                data.missingDepartment === 0 && data.missingDesignation === 0
                  ? 'None'
                  : `${data.missingDepartment} without a department, ${data.missingDesignation} without a title`,
              warn: data.missingDepartment > 0 || data.missingDesignation > 0,
            },
          ]}
          href="/settings/departments"
          linkLabel="Open Departments & designations"
          secondary={[
            { href: '/settings/staff-group', label: `Staff groups (${data.groupCount})` },
            { href: '/staff', label: 'Staff Room' },
          ]}
          note="An employee with no department is skipped by anything that works department by department. That includes the identity card run and the bulk reporting-manager assignment."
        />
      );

    case 'record':
      return (
        <StepPanel
          icon={ClipboardList}
          title="The staff record form"
          description="Which fields appear, under which headings, in what order, and which of them are mandatory."
          tone="primary"
          status={status.record}
          canEdit={canEdit}
          facts={[
            {
              label: 'Arrangement',
              value: data.layoutCustomised ? 'Arranged for this school' : 'As shipped',
              warn: !data.layoutCustomised,
            },
            {
              label: 'Your own questions',
              value: data.customFieldCount === 0 ? 'None added' : String(data.customFieldCount),
            },
            {
              label: 'Without an employee number',
              value:
                data.missingEmployeeNo === 0 ? 'None' : `${data.missingEmployeeNo} of ${data.activeStaff}`,
              warn: data.missingEmployeeNo > 0,
            },
          ]}
          href="/settings/form-fields/staff"
          linkLabel="Arrange the staff form"
          secondary={[
            { href: '/settings/custom-fields', label: 'Custom fields' },
            { href: '/settings/numbering', label: 'Employee numbering' },
          ]}
          note="An employee number is what a payslip and a bank file quote. It is issued from Document numbering, so a staffroom full of blanks is usually a series no one switched on rather than a form no one filled in."
        />
      );

    case 'reporting':
      return (
        <StepPanel
          icon={BadgeCheck}
          title="Reporting managers"
          description="The reporting head on each record. You can set it for a department at a time, for a ticked list, or for one person."
          tone="info"
          status={status.reporting}
          canEdit={canEdit}
          facts={[
            { label: 'On the staff', value: String(data.activeStaff) },
            {
              label: 'Report to somebody',
              value: `${data.withReportingHead} of ${data.activeStaff}`,
              warn: data.withReportingHead === 0,
            },
            {
              label: 'Without a head',
              value: String(Math.max(0, data.activeStaff - data.withReportingHead)),
              warn: data.activeStaff > 0 && data.withReportingHead < data.activeStaff / 2,
            },
          ]}
          href="/settings/staff-reporting-manager"
          linkLabel="Open Reporting managers"
          secondary={[{ href: '/settings/leave?tab=policies', label: 'Approval chains' }]}
          note="Full coverage is not the aim, because the head of the school reports to no one. What matters is that everyone whose leave policy needs a reporting head has one, otherwise the approval chain has no starting point."
        />
      );

    case 'leave':
      return (
        <StepPanel
          icon={CalendarOff}
          title="Leave setup"
          description="Leave types and their rules, the policies that grant them, the approval chain, and who is on which policy."
          tone="primary"
          status={status.leave}
          canEdit={canEdit}
          facts={[
            {
              label: 'Leave types',
              value: data.leaveTypeCount === 0 ? 'None' : String(data.leaveTypeCount),
              warn: data.leaveTypeCount === 0,
            },
            {
              label: 'Granted',
              value: data.leaveGrantCount === 0 ? 'Nothing' : String(data.leaveGrantCount),
              warn: data.leaveGrantCount === 0,
            },
            {
              label: 'Reaches',
              value: data.leaveCoveredAll
                ? 'Everybody'
                : data.leaveNamedTargets === 0
                  ? 'Nobody'
                  : `${data.leaveNamedTargets} department(s)/person(s)`,
              warn: !data.leaveCoveredAll && data.leaveNamedTargets === 0,
            },
            {
              label: 'Approval levels',
              /*
               * Not warned on when zero. 0516's resolver falls back to the
               * applicant's reporting head, so an unconfigured chain routes
               * correctly — flagging it would cry wolf about a state that works.
               */
              value: data.leaveChainCount === 0 ? 'Reporting head' : String(data.leaveChainCount),
              warn: false,
            },
          ]}
          href="/settings/leave"
          linkLabel="Open Leave setup"
          secondary={[
            { href: '/settings/leave?tab=assignments', label: 'Who is on which policy' },
            { href: '/staff/leave/approvals', label: 'Leave approvals' },
          ]}
          note="An employee on no policy has no balance to apply against, and a policy with an empty chain is one every request on it waits at. Neither is visible on the list of policies."
        />
      );

    case 'identity':
      return (
        <StepPanel
          icon={IdCard}
          title="Staff identity card"
          description="One card at 54 by 86mm. When you print, a full sheet of cards is produced, one department at a time."
          tone="info"
          status={status.identity}
          canEdit={canEdit}
          facts={[
            {
              label: 'Card designs',
              value: data.idCards.total === 0 ? 'None' : String(data.idCards.total),
              warn: data.idCards.total === 0,
            },
            {
              label: 'With something drawn',
              value: `${data.idCards.drawn} of ${data.idCards.total}`,
              warn: data.idCards.total > 0 && data.idCards.drawn === 0,
            },
          ]}
          href="/settings/staff-id-card"
          linkLabel="Open the card designer"
          secondary={[{ href: '/staff/id-cards', label: 'Print cards' }]}
          note="Printing uses the first active design that has content. A blank design is not skipped to reach a working one behind it. It is offered by the picker and then prints nothing, so an empty design counts as a gap here."
        />
      );

    case 'letters':
      return (
        <StepPanel
          icon={Mail}
          title="Staff letters"
          description="Service and experience certificates, the acceptance of a resignation, and the relieving letter."
          tone="warning"
          status={status.letters}
          canEdit={canEdit}
          facts={[
            {
              label: 'Letter designs',
              value: data.letters.total === 0 ? 'None' : String(data.letters.total),
              warn: data.letters.total === 0,
            },
            {
              label: 'With something drawn',
              value: `${data.letters.drawn} of ${data.letters.total}`,
              warn: data.letters.total > 0 && data.letters.drawn === 0,
            },
          ]}
          href="/settings/staff-letters"
          linkLabel="Open letter designs"
          secondary={[{ href: '/staff/letters', label: 'Issue a letter' }]}
          note="All four are the same kind of design, chosen by name when you issue one. They need no mapping, and a school can add its own alongside the four it starts with."
        />
      );

    case 'exits':
      return (
        <StepPanel
          icon={LogOut}
          title="Who agrees to a resignation"
          description="A staff exit always waits for a decision. What a school chooses is whose decision it is."
          tone="warning"
          status={status.exits}
          canEdit={canEdit}
          facts={[
            {
              label: 'Named approvers',
              value:
                data.exitApprovers.length === 0
                  ? 'Nobody named'
                  : data.exitApprovers.join(', '),
              warn: data.exitApprovers.length === 0,
            },
          ]}
          href="/settings/approvals#staff_exit"
          linkLabel="Name who approves"
          secondary={[
            { href: '/staff/exits', label: 'Exits & relieving' },
            { href: '/settings/staff-letters', label: 'Relieving letter design' },
          ]}
          note="With no one named, anyone holding the approve permission on staff may relieve a staff member, which is how it worked before this screen existed. Naming one person does not remove the permission, it only narrows who the decision may come from."
        />
      );

    case 'conduct':
      return (
        <StepPanel
          icon={List}
          title="Remark categories"
          description="What a note about an employee is filed under, such as conduct, punctuality, and anything else your school records."
          tone="success"
          status={status.conduct}
          canEdit={canEdit}
          facts={[
            {
              label: 'Categories',
              value:
                data.remarkCategoryCount === 0 ? 'None' : String(data.remarkCategoryCount),
              warn: data.remarkCategoryCount === 0,
            },
          ]}
          href="/settings/staff-remark"
          linkLabel="Open Remark categories"
          secondary={[{ href: '/staff/remarks', label: 'Staff remarks' }]}
          note="Four are seeded when a school is created. Retiring one keeps it on the remarks already filed under it."
        />
      );
  }
}

/** The icon each step wears on the workspace's tabs. */
export const STEP_ICONS: Record<StaffSetupKey, typeof Network> = {
  structure: Network,
  record: ClipboardList,
  reporting: BadgeCheck,
  leave: CalendarOff,
  identity: IdCard,
  letters: Mail,
  exits: LogOut,
  conduct: List,
};
