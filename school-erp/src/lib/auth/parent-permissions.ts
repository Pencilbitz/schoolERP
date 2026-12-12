/**
 * The catalog of permission-controlled PORTAL pages.
 *
 * The parent half of `@/lib/auth/permissions`. Same table underneath —
 * `role_permissions.page_key` is text and `can_access()` reads it directly — and
 * deliberately a different vocabulary: a school decides what the dashboard shows
 * a clerk and what the portal shows a family as two separate questions, and a
 * roles editor that mixed them would offer forty checkboxes that grant nothing.
 *
 * ── Why these keys have no `iam.resources` node ────────────────────────────
 * The IAM model (migrations 0017-0032) describes the staff application. Minting
 * eleven resource nodes for the portal would enter them into G5's contract
 * matrix, where there is no legacy grant to compare them against, and into the
 * scope machinery, where "assigned" and "department" mean nothing to a parent.
 * `can_access()` answers correctly for a key the IAM tree has never heard of,
 * and the RLS clauses that consume these keys (0133 §5) sit AHEAD of the engine
 * switch — so they read the same before and after the IAM cutover.
 *
 * Keep these strings in step with `ensure_parent_role()` — migration 0133 for
 * the original set, 0217 for `parent_library`, 0308 for `parent_forms`, 0549
 * for `parent_helpdesk`, 0568 for `parent_messages` and 0624 for
 * `parent_conduct`. They are what lands in the database.
 */

import type { RoleScope } from '@/types/database';

export type ParentPageKey =
  | 'parent_children'
  | 'parent_profile'
  | 'parent_attendance'
  | 'parent_results'
  | 'parent_fees'
  | 'parent_leave'
  | 'parent_notices'
  | 'parent_calendar'
  | 'parent_chat'
  | 'parent_helpdesk'
  | 'parent_transport'
  | 'parent_documents'
  | 'parent_library'
  | 'parent_forms'
  | 'parent_messages'
  | 'parent_conduct';

/**
 * The actions a portal page can carry.
 *
 * Three, not the dashboard's five. `approve` and `export` are authorities a
 * school delegates to its own staff; a parent neither signs anything off nor
 * pulls a database out as a spreadsheet, and offering the boxes would suggest
 * otherwise.
 */
export type ParentAction = 'view' | 'edit' | 'print';

export const PARENT_ACTION_LABELS: Record<ParentAction, string> = {
  view: 'View',
  edit: 'Submit',
  print: 'Download',
};

export interface ParentPageDef {
  key: ParentPageKey;
  label: string;
  description: string;
  /** Which of the three columns this page actually uses. */
  actions: readonly ParentAction[];
  /** What ticking `edit` means here, said in the editor rather than guessed. */
  editMeans?: string;
}

export interface ParentPermissionModule {
  /** The module's address in the roles editor's rail. See `PermissionModule.id`. */
  id: string;
  label: string;
  /** One line under the module's name in the editor. See `PermissionModule.summary`. */
  summary: string;
  /** The module's colour, as a hue through `@/lib/hue`. */
  hue: number;
  items: ParentPageDef[];
}

export const PARENT_PERMISSION_MODULES: readonly ParentPermissionModule[] = [
  {
    id: 'child',
    label: 'The child',
    summary:
      'Who this login is a parent of, and what the school holds about them.',
    hue: 150,
    items: [
      {
        key: 'parent_children',
        label: 'Children',
        description: 'The list of children this login is linked to, and the switcher',
        actions: ['view'],
      },
      {
        key: 'parent_profile',
        label: 'Profile',
        description: 'Class, section, roll number, admission number and contact details',
        actions: ['view'],
      },
      {
        key: 'parent_documents',
        label: 'Documents',
        description: 'Which documents the school still needs, and copies the family sends in',
        actions: ['view', 'edit', 'print'],
        /*
         * A school decides this one, and both halves of it matter.
         *
         * Uploading is not the same as handing the paper over — the office has
         * not seen the original, so a copy a family sends arrives as "Copy
         * received" and only a clerk can mark it "Received". A school that
         * wants the originals presented at the window and nothing else leaves
         * this unticked and the portal offers no upload at all.
         *
         * Download is separate because a school may be glad to accept copies
         * and still not want its own scans handed back out — a transfer
         * certificate the office holds is a document a family can be given a
         * copy of by asking, which is a different decision from letting the
         * portal serve it on tap.
         */
        editMeans: 'Send the school a copy of a document (it still arrives as a copy, not the original)',
      },
    ],
  },
  {
    id: 'daily',
    label: 'Day to day',
    summary:
      'The parts of a school day a family follows from home.',
    hue: 195,
    items: [
      {
        key: 'parent_attendance',
        label: 'Attendance',
        description: "The child's own register, day by day and month by month",
        actions: ['view'],
      },
      {
        key: 'parent_leave',
        label: 'Leave',
        description: 'Leave requests, and applying on the child’s behalf',
        actions: ['view', 'edit'],
        editMeans: 'Apply for leave and withdraw a pending request',
      },
      {
        key: 'parent_transport',
        label: 'Transport',
        description: 'Route, stop and pick-up direction if the child rides the bus',
        actions: ['view'],
      },
    ],
  },
  {
    id: 'academics',
    label: 'Academics & money',
    summary:
      'What the child was marked, what the family owes, and what is out on loan.',
    hue: 45,
    items: [
      {
        key: 'parent_results',
        label: 'Results',
        description: 'Marks and remarks — only for exams the school has published',
        actions: ['view', 'print'],
      },
      {
        key: 'parent_fees',
        label: 'Fees',
        description: 'Challans raised and receipts issued against this child',
        actions: ['view', 'print'],
      },
      {
        key: 'parent_library',
        label: 'Library',
        description:
          "The child's borrowed books, due dates, reservations, fines and reading history — plus digital resources shared with the class",
        actions: ['view'],
      },
    ],
  },
  {
    id: 'school',
    label: 'From the school',
    summary:
      'What the school sends this family, and how they answer back.',
    hue: 320,
    items: [
      {
        key: 'parent_notices',
        label: 'Notices',
        description: 'The notice board the school publishes to families',
        actions: ['view'],
      },
      {
        key: 'parent_conduct',
        label: 'Conduct',
        description:
          'Discipline incidents the school has chosen to share with this family, and the action it took — ticked by the school on the incident itself, one at a time',
        actions: ['view'],
        /*
         * No `edit`, and the page is empty until a school says otherwise.
         *
         * Two gates stand in front of every row here and they answer different
         * questions. This grant decides whether the FAMILY may open the page at
         * all — a school that would rather discuss conduct face to face unticks
         * it and the app icon disappears. `visible_to_parents` on the incident
         * decides, per occurrence, whether there is anything on it. Ticking
         * this one publishes nothing by itself, which is why it ships on
         * (0624): the decision that matters is made by the person filing the
         * incident, and making a school find this checkbox first would only
         * mean their first few shared incidents went nowhere.
         */
      },
      {
        key: 'parent_forms',
        label: 'Forms',
        description:
          'Questionnaires and consent forms the school asks families to fill in, with file uploads',
        actions: ['view', 'edit'],
        editMeans: 'Answer a form, attach files and send it back',
      },
      {
        key: 'parent_messages',
        label: 'Messages',
        description:
          'The delivery record of every SMS, email, WhatsApp and app notification the school sent this family. This includes the ones that did not go',
        actions: ['view'],
        /*
         * No `edit`, and there is nothing to add one for. This page is history:
         * every row on it is a message the school already chose to send, and
         * history is read rather than written.
         *
         * A school CAN untick it, which is why it is a key at all rather than
         * an ungoverned page — a school that would rather field "did you text
         * me?" at the window than show a family a column of failed sends is
         * making a choice this product should let it make. The default is on
         * (0568): a parent re-reading their own mail needs no permission from
         * anybody.
         */
      },
      {
        key: 'parent_helpdesk',
        label: 'Help Desk',
        description:
          'Raising a request or a complaint with the school, and following what the office did about it',
        actions: ['view', 'edit'],
        /*
         * Untick `edit` and the page still WORKS — it shows the requests the
         * family has already raised and lets them answer a question the office
         * asked. What goes is the form that opens a new one.
         *
         * That is a real choice for a school that wants requests made at the
         * window or over the phone, which is why the two halves are separate. A
         * page that could be read and not replied to would be the wrong split:
         * a thread a family cannot finish is worse than no thread.
         */
        editMeans: 'Raise a new request, and attach a photograph or a document to it',
      },
      {
        key: 'parent_calendar',
        label: 'Calendar',
        description: 'Holidays and the working-day calendar',
        actions: ['view'],
      },
      {
        key: 'parent_chat',
        label: 'Chat',
        description: 'Messaging the class teacher and the office',
        actions: ['view', 'edit'],
        editMeans: 'Start a conversation and send messages',
      },
    ],
  },
] as const;

export const ALL_PARENT_PAGE_KEYS: readonly ParentPageKey[] = PARENT_PERMISSION_MODULES.flatMap(
  (module) => module.items.map((item) => item.key),
);

export const PARENT_PAGE_LABELS: Record<ParentPageKey, string> = Object.fromEntries(
  PARENT_PERMISSION_MODULES.flatMap((module) => module.items).map((item) => [item.key, item.label]),
) as Record<ParentPageKey, string>;

export const PARENT_PAGE_DEFS: Record<ParentPageKey, ParentPageDef> = Object.fromEntries(
  PARENT_PERMISSION_MODULES.flatMap((module) => module.items).map((item) => [item.key, item]),
) as Record<ParentPageKey, ParentPageDef>;

/** A role's portal grants, keyed by page. A missing key means no access. */
export type ParentGrants = { view: boolean; edit?: boolean; print?: boolean };
export type ParentPermissionMap = Partial<Record<ParentPageKey, ParentGrants>>;

export interface ParentAccessContext {
  /** The coarse `profiles.role`. Administrators previewing the portal see all of it. */
  role: string;
  permissions: ParentPermissionMap;
}

/**
 * The single portal gate. Mirrors `can_access()` in Postgres, which is what the
 * RLS clauses in 0133 §5 call — if these two disagree the database wins and the
 * family sees an empty page instead of a hidden link, so they are kept in step.
 *
 * Every action other than `view` additionally requires `view`, exactly as the
 * staff `can()` does: you cannot submit on a page you may not open.
 */
export function parentCan(
  ctx: ParentAccessContext,
  page: ParentPageKey,
  action: ParentAction = 'view',
): boolean {
  // An administrator opening /parent is previewing what a family sees. Matching
  // `is_school_admin()` in the database keeps the preview honest: if the
  // database would hand them the row, the page must be willing to draw it.
  if (ctx.role === 'admin' || ctx.role === 'super_admin') return true;

  const grants = ctx.permissions[page];
  if (grants?.view !== true) return false;

  switch (action) {
    case 'view':
      return true;
    case 'edit':
      return grants.edit === true;
    case 'print':
      return grants.print === true;
    default:
      return false;
  }
}

/** Narrow an arbitrary page key to a portal one — for reading rows back. */
export function isParentPageKey(key: string): key is ParentPageKey {
  return (ALL_PARENT_PAGE_KEYS as readonly string[]).includes(key);
}

export const ROLE_SCOPE_LABELS: Record<RoleScope, string> = {
  staff: 'Staff',
  parent: 'Parent',
};
