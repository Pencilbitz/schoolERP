/**
 * The catalog of permission-controlled pages.
 *
 * A single source of truth shared by the sidebar, the route guards and the
 * roles editor — exactly the role `permission_pages.dart` played in the
 * reference ERP. `key` is what lands in `role_permissions.page_key` and what
 * the database's `can_access()` checks, so these strings must not drift.
 */

export type PageKey =
  | 'dashboard'
  | 'admissions'
  | 'admission_fees'
  | 'admission_forms'
  | 'students'
  | 'student_letters'
  | 'student_leave'
  | 'staff'
  | 'leave_management'
  | 'payroll'
  | 'academics'
  | 'subjects'
  | 'timetable'
  | 'attendance'
  | 'health'
  | 'exams'
  | 'promotion'
  | 'communication'
  | 'communication_chat'
  | 'transport'
  | 'departments'
  | 'roles'
  | 'accounts'
  | 'fees'
  | 'audit_logs'
  | 'integrations'
  | 'subscription'
  | 'inventory'
  | 'library'
  | 'front_office'
  | 'discipline'
  // A flat sibling of `discipline`, never a subsection of it — see 0176 §6 and
  // the note on the module below. Added by 0602, once there was a screen.
  | 'discipline_counseling'
  | 'helpdesk'
  // Added by 0644. Every staff role holds view + edit from the start; see the
  // module below for what each tick means here.
  | 'tasks'
  | 'settings';

/**
 * The grants a role can hold on a page.
 *
 * `approve`, `export` and `print` are deliberately independent of `edit`: a
 * clerk who may correct an enquiry is not thereby allowed to sign off an
 * admission or pull the whole student database out as a spreadsheet. They map
 * to `role_permissions.can_*` and to the database's `can_do(page, action)`.
 */
export type PermissionAction = 'view' | 'edit' | 'approve' | 'export' | 'print';

export const PERMISSION_ACTIONS: readonly PermissionAction[] = [
  'view',
  'edit',
  'approve',
  'export',
  'print',
] as const;

export const ACTION_LABELS: Record<PermissionAction, string> = {
  view: 'View',
  edit: 'Edit',
  approve: 'Approve',
  export: 'Export',
  print: 'Print',
};

export interface PageDef {
  key: PageKey;
  label: string;
  description: string;
  /**
   * What ticking `edit` actually authorises here, said in the editor rather
   * than left to be guessed from the word "Edit".
   *
   * Set where the answer is a surprise — `promotion`'s edit rewrites a whole
   * session's enrolment, `accounts`' edit mints logins that can sign in — and
   * omitted where "may change a record on this screen" is the whole of it.
   * A line that only restates the column is a line people stop reading, which
   * is how the ones that matter get skipped too.
   */
  editMeans?: string;
}

export interface PermissionModule {
  /**
   * A stable slug, used as the module's address in the roles editor's rail and
   * nowhere else. Deliberately not the label: the rail remembers where you were
   * across a save, and a module renamed from "Fees" to "Fee counter" would drop
   * the reader back to the top of the list.
   */
  id: string;
  label: string;
  /**
   * One line under the module's name in the editor, answering "what does
   * granting anything in here let somebody do" before the rows are read.
   */
  summary: string;
  /**
   * The module's colour, as a hue through `@/lib/hue`. Same job it does in the
   * Approvals hub: a rail of fifteen identical grey rows is fifteen labels the
   * eye has to read, and the colour is what makes the one you were just in
   * findable again after a save.
   */
  hue: number;
  items: PageDef[];
}

export const PERMISSION_MODULES: readonly PermissionModule[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    summary:
      'The landing screen and its counters — what the school looks like this morning.',
    hue: 265,
    items: [{ key: 'dashboard', label: 'Dashboard', description: 'School overview and counters' }],
  },
  {
    id: 'admissions',
    label: 'Admissions',
    summary:
      'Everything before a child is on the roll: the enquiry, the application fee, the printed form.',
    hue: 215,
    items: [
      { key: 'admissions', label: 'Enquiries & Pipeline', description: 'The four-stage admission pipeline' },
      { key: 'admission_fees', label: 'Fee Collection', description: 'Application fees and receipts' },
      { key: 'admission_forms', label: 'PDF Forms & Templates', description: 'Designer, templates and merge fields' },
    ],
  },
  {
    id: 'students',
    label: 'Students',
    summary:
      'The roll itself, and the documents an office issues about somebody on it.',
    hue: 150,
    items: [
      { key: 'students', label: 'Student List', description: 'Student records and profiles' },
      { key: 'student_letters', label: 'Student Letters', description: 'Generate TC, bonafide and other letters' },
      { key: 'student_leave', label: 'Student Leave', description: 'Leave requests decided by a class teacher, and HR oversight' },
    ],
  },
  {
    id: 'staff',
    label: 'Staff',
    summary:
      'Who works here, when they are away, and what they are paid.',
    hue: 75,
    items: [
      { key: 'staff', label: 'Staff Directory', description: 'Staff records and documents' },
      { key: 'leave_management', label: 'Leave Management', description: 'Leave balances, approvals and policy tracking' },
      // Separate from `staff` on purpose: an accountant runs payroll without
      // holding the employee record, and a head of department holds the record
      // without ever seeing anybody's salary.
      { key: 'payroll', label: 'Payroll', description: 'Salary structures, monthly runs, payslips, loans and advances' },
    ],
  },
  {
    id: 'academics',
    label: 'Academics',
    summary:
      'What is taught, when, to whom — and what the child was marked.',
    hue: 195,
    items: [
      { key: 'academics', label: 'Sessions & Classes', description: 'Academic years, classes, sections, houses and streams' },
      { key: 'subjects', label: 'Subjects', description: 'Subjects, groups and class-wise mapping' },
      { key: 'timetable', label: 'Timetable & Calendar', description: 'Periods, working days, holidays and the weekly grid' },
      { key: 'attendance', label: 'Attendance', description: 'Mark and review daily attendance' },
      /*
       * Examinations was in the `PageKey` union, in `RESOURCE_FOR_PAGE`, on the
       * sidebar and on twenty-five route guards — and in no module here, which
       * is the one list the roles editor reads. So the grant existed, the
       * routes checked it, and there was no way to give it to anybody: a school
       * could not hand its exam cell the exam module without an administrator
       * account. Added 2026-09-12; `ci:catalogue` now fails if a key goes
       * missing from this list again.
       */
      {
        key: 'exams',
        label: 'Examinations',
        description:
          'Exam terms and assessments, mark entry, result runs, report cards and the graphs over them',
        editMeans:
          'Entering and changing marks, and releasing a result run — a published card is what a family sees',
      },
      {
        key: 'health',
        label: 'Health & Medical',
        description: 'Confidential student health records and incidents',
        editMeans: "Writing in a child's medical record — an allergy, a medicine given, a nurse visit",
      },
      {
        key: 'promotion',
        label: 'Promotion',
        description: 'Move students into a new session',
        editMeans:
          "Rewriting a whole session's enrolment in one run. There is no undo — the previous year's rows stay, but who is in which class next year is decided here",
      },
    ],
  },
  {
    id: 'fees',
    label: 'Fees',
    summary:
      'What a family is charged and what they have paid. Collection, configuration and the reports over both.',
    hue: 45,
    items: [{ key: 'fees', label: 'Fee Configuration', description: 'Types, structures, concessions and fines' }],
  },
  {
    id: 'communication',
    label: 'Communication',
    summary:
      'What the school sends out, and the conversations it holds.',
    hue: 320,
    items: [
      { key: 'communication', label: 'Communication', description: 'Notices and push campaigns' },
      { key: 'communication_chat', label: 'Chat', description: 'Direct messages between staff, and between staff and guardians/students' },
    ],
  },
  {
    id: 'transport',
    label: 'Transport',
    summary:
      'The fleet, the routes it runs, and who rides on them.',
    hue: 25,
    items: [
      {
        key: 'transport',
        label: 'Transport',
        description: 'Vehicles, routes, stops and who rides',
      },
    ],
  },
  {
    id: 'access',
    label: 'Users & Access',
    summary:
      'The organisation chart, the roles on this screen, and the logins that hold them.',
    hue: 285,
    items: [
      { key: 'departments', label: 'Departments & Designations', description: 'Organisation master data' },
      {
        key: 'roles',
        label: 'Roles & Permissions',
        description: 'Define roles and page-level access',
        editMeans:
          'Changing what every other role in this school may do — including, if this role is your own, what you may do',
      },
      {
        key: 'accounts',
        label: 'User Accounts',
        description: 'Create staff logins in bulk',
        editMeans: 'Minting accounts that can sign in, and resetting the password on one',
      },
    ],
  },
  {
    id: 'governance',
    label: 'Governance',
    summary:
      'The trail of what was done, the credentials that reach outside, and what this school is paying for.',
    hue: 240,
    items: [
      { key: 'audit_logs', label: 'Audit & Activity', description: 'Change history, sign-in trail and devices' },
      {
        key: 'integrations',
        label: 'Integrations',
        description: 'Email, SMS, payment gateway credentials',
        editMeans:
          'Saving the credentials the school is billed against — an SMS gateway, an SMTP account, a live payment key',
      },
      { key: 'subscription', label: 'Subscription & Usage', description: 'Current plan, quotas and consumption' },
    ],
  },
  {
    id: 'inventory',
    label: 'Inventory',
    summary:
      'Stock, stores, purchases and what left the shelf.',
    hue: 100,
    items: [
      { key: 'inventory', label: 'Inventory', description: 'Stock masters, stores and opening stock' },
    ],
  },
  {
    id: 'library',
    label: 'Library',
    summary:
      'The catalogue, its members, and what is out on loan.',
    hue: 300,
    items: [
      { key: 'library', label: 'Library', description: 'Catalogue, members, circulation, fines and stock' },
    ],
  },
  {
    id: 'front_office',
    label: 'Front Office',
    summary:
      'The gate: who came in, who they asked for, and who is not welcome.',
    hue: 170,
    items: [
      {
        key: 'front_office',
        label: 'Front Office',
        description: 'Visitors, gate passes, enquiries and the blacklist',
      },
    ],
  },
  {
    id: 'discipline',
    label: 'Discipline',
    summary:
      'Incidents, the review that follows one, and the action taken — and, separately, the counselling that may come of it.',
    hue: 10,
    items: [
      {
        key: 'discipline',
        label: 'Discipline & Behaviour',
        description: 'Incidents, reviews, actions and reports',
      },
      /*
       * Two rows in one module, and the second one is NOT a narrower version of
       * the first.
       *
       * Migration 0176 §6 built counselling as its own resource on purpose —
       * "`discipline` and `discipline_counseling` are flat siblings" — so that
       * holding the row above can never read a session note. They sit together
       * here because that is where a reader looks for them, and because the
       * roles editor draws one column of switches per module; they are two
       * switches, and ticking the first grants nothing on the second.
       *
       * Spelled out in the description rather than left to the label, because
       * "Counselling" beside "Discipline & Behaviour" reads like a sub-tab of it,
       * which is the exact misreading that would get this ticked for a whole
       * staff room. The resource's own label in `iam.resources` says
       * "Counselling (Confidential)"; this says the same thing.
       */
      {
        key: 'discipline_counseling',
        label: 'Counselling (Confidential)',
        description:
          'Counselling cases, session notes and follow-ups. This is a SEPARATE grant from Discipline above. Somebody who may read an incident does not automatically read what a child told a counsellor. Tick this only for the people who conduct or oversee counselling',
        editMeans:
          'Write a case, a session note or a follow-up. The screens are read-only today, so nothing in the app uses it. But the row policies on all four counselling tables gate their writes on it, so it is a real grant and not a placeholder',
      },
    ],
  },
  {
    id: 'helpdesk',
    label: 'Help Desk',
    summary:
      'Requests and complaints, from whoever raised them — staff, a family, or the office taking a call.',
    hue: 200,
    items: [
      {
        key: 'helpdesk',
        label: 'Help Desk',
        description:
          'Tickets, queues, assignment and the desk\u2019s own dashboard. Families raise theirs in the parent portal',
        /*
         * Three grants, three different authorities — worth spelling out here
         * because `approve` on this module does not mean what it means anywhere
         * else in this list.
         *
         * `view` opens the desk and shows the tickets that are YOURS: raised by
         * you, assigned to you, or sitting in a queue you are named on. It is
         * deliberately not oversight — a class teacher needs it to report a broken
         * projector, and that must not hand them every HR complaint and fee
         * dispute in the building.
         *
         * `approve` is the oversight, and it is also what configures the desk.
         */
        editMeans:
          'Raising a ticket, replying, assigning it and moving its status. Approve is the separate one: it sees EVERY ticket in the school and configures the queues, statuses and response targets',
      },
    ],
  },
  {
    id: 'tasks',
    label: 'Tasks & Projects',
    summary:
      'Work staff hand to each other, the updates on it, and the projects that group it.',
    hue: 160,
    items: [
      {
        key: 'tasks',
        label: 'Tasks & Projects',
        description:
          'Assign tasks to colleagues, track their updates, and run projects with coordinators',
        /*
         * The help desk's reading of the three ticks (0549), for the same
         * reason: `view` must not be oversight. A teacher opens Tasks to see the
         * work given to her; that must not hand her every task in the building.
         *
         * `view` sees what you gave, what you were given, and every task of a
         * project you are on. `edit` hands work out. `approve` sees everything
         * and sets up the statuses and projects. 0644 ticks view + edit for
         * every staff role, so a staffroom can use it on day one.
         */
        editMeans:
          'Creating a task and assigning it to anybody on the staff. Approve is the separate one: it sees EVERY task in the school and sets up the statuses and projects',
      },
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    summary:
      'How this school is configured — the profile, the forms and every setup screen behind them.',
    hue: 340,
    items: [{ key: 'settings', label: 'Settings', description: 'School profile and form configuration' }],
  },
] as const;

export const ALL_PAGE_KEYS: readonly PageKey[] = PERMISSION_MODULES.flatMap((m) =>
  m.items.map((i) => i.key),
);

export const PAGE_LABELS: Record<PageKey, string> = Object.fromEntries(
  PERMISSION_MODULES.flatMap((m) => m.items).map((i) => [i.key, i.label]),
) as Record<PageKey, string>;

/** The grants held on one page. Absent flags are false. */
export type PageGrants = {
  view: boolean;
  edit: boolean;
  approve?: boolean;
  export?: boolean;
  print?: boolean;
};

/** A role's grants, keyed by page. Missing key = no access. */
export type PermissionMap = Partial<Record<PageKey, PageGrants>>;

export interface AccessContext {
  role: string;
  permissions: PermissionMap;
  /**
   * Pages belonging to a module this school has switched off — see
   * `features/settings/modules.ts`.
   *
   * Set only on the context the app shell hands to its navigation surfaces, so
   * a module switched off on `/settings/localisation` disappears from the rail,
   * the dock, the header's grid and the settings index at once, rather than
   * from four lists that have to be kept in step.
   *
   * It is checked BEFORE the admin bypass below, because "hide this module" is
   * a statement about the school and not about the reader: an administrator who
   * still saw Transport after switching Transport off would reasonably conclude
   * the switch had not saved.
   *
   * Deliberately NOT a route guard. It hides destinations; it does not refuse
   * them. A pasted link to a switched-off module still opens — the data is
   * kept, not deleted, and locking people out of records they can still be sent
   * to is a different decision from tidying the menu.
   */
  hidden?: readonly PageKey[];
}

/** Admins bypass the per-page matrix, matching the reference ERP's behaviour. */
export function isAdminRole(role: string): boolean {
  return role === 'admin' || role === 'super_admin';
}

/**
 * The single gate. Mirrors the database's `can_do()` exactly — if these two ever
 * disagree, the database wins and the user sees an empty screen instead of a
 * clean redirect, so they must be kept in step.
 *
 * Every action other than `view` additionally requires `view`: you cannot export
 * a page you are not allowed to open.
 */
export function can(ctx: AccessContext, page: PageKey, action: PermissionAction = 'view'): boolean {
  // Before the admin bypass, and before the matrix: see `AccessContext.hidden`.
  if (ctx.hidden?.includes(page)) return false;

  if (isAdminRole(ctx.role)) return true;

  const grants = ctx.permissions[page];
  if (grants?.view !== true) return false;

  switch (action) {
    case 'view':
      return true;
    case 'edit':
      return grants.edit === true;
    case 'approve':
      return grants.approve === true;
    case 'export':
      return grants.export === true;
    case 'print':
      return grants.print === true;
    default:
      return false;
  }
}

export function canView(ctx: AccessContext, page: PageKey): boolean {
  return can(ctx, page, 'view');
}

export function canEdit(ctx: AccessContext, page: PageKey): boolean {
  return can(ctx, page, 'edit');
}

export function canApprove(ctx: AccessContext, page: PageKey): boolean {
  return can(ctx, page, 'approve');
}

export function canExport(ctx: AccessContext, page: PageKey): boolean {
  return can(ctx, page, 'export');
}

export function canPrint(ctx: AccessContext, page: PageKey): boolean {
  return can(ctx, page, 'print');
}
