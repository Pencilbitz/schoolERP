import {
  BadgeCheck,
  BookOpenCheck,
  Bus,
  ClipboardList,
  GraduationCap,
  IndianRupee,
  Library,
  Megaphone,
  MessageSquare,
  Package,
  Receipt,
  Send,
  UserPlus,
  Users,
  Wallet,
} from '@/components/icons';
import type { AppIcon } from '@/components/icon-set';

import type { QuickAction } from '@/components/dashboard/quick-actions';
import { can, type AccessContext, type PageKey, type PermissionAction } from '@/lib/auth/permissions';

/**
 * The two kinds of shortcut a personal dashboard carries.
 *
 * ── Paths: where you go ────────────────────────────────────────────────────
 * One per module dashboard the reader may actually open. This is the answer to
 * "what else is there" for somebody whose board is six panels: the board says
 * how the school is doing, and the paths say which desks they are allowed to
 * walk up to. A reader with four grants sees four paths, not twelve with eight
 * of them refusing — which is the distinction the sidebar already makes and the
 * dashboard never did.
 *
 * Gated on VIEW, because opening a dashboard to read it is what view means.
 *
 * ── Actions: what you start ────────────────────────────────────────────────
 * The handful of operations a school does many times a day, where two extra
 * clicks are paid over and over. Gated on EDIT: offering "Collect fee" to
 * somebody who may only read the fee module is a button that exists to refuse
 * them.
 *
 * Both lists are capped. A wall of twenty shortcuts is a second navigation
 * menu with worse labels, and the sidebar is already a better one.
 */

export interface DashboardPath {
  label: string;
  /** What is behind the door, in the words somebody would use to look for it. */
  blurb: string;
  href: string;
  page: PageKey;
  icon: AppIcon;
  /** The token the tile is toned with — the module's own colour elsewhere. */
  tone: string;
}

/**
 * Every module dashboard, in the order the school's day runs in.
 *
 * The hrefs are the module DASHBOARDS rather than the module indexes, because
 * that is what a shortcut off a dashboard should land on: a reader who wanted
 * the working screen has the sidebar, and one who came from a board of figures
 * is nearly always after more figures.
 */
export const DASHBOARD_PATHS: readonly DashboardPath[] = [
  {
    label: 'Attendance',
    blurb: 'Registers, trends and the absentee lists',
    href: '/attendance/dashboard',
    page: 'attendance',
    icon: ClipboardList,
    tone: 'var(--info)',
  },
  {
    label: 'Fee Counter',
    blurb: 'Collection, dues and the day’s receipts',
    href: '/fees',
    page: 'fees',
    icon: IndianRupee,
    tone: 'var(--success)',
  },
  {
    label: 'Students',
    blurb: 'The students, how they are spread, and the gaps',
    href: '/students/dashboard',
    page: 'students',
    icon: Users,
    tone: 'var(--primary)',
  },
  {
    label: 'Staff Room',
    blurb: 'The staff body and today’s register',
    href: '/staff/dashboard',
    page: 'staff',
    icon: BadgeCheck,
    tone: 'var(--warning)',
  },
  {
    label: 'Admission',
    blurb: 'The pipeline, seats and follow-ups',
    href: '/admission/dashboard',
    page: 'admissions',
    icon: BookOpenCheck,
    tone: 'var(--info)',
  },
  {
    label: 'Examinations',
    blurb: 'Marks, averages and report cards',
    href: '/exams/dashboard',
    page: 'exams',
    icon: GraduationCap,
    tone: 'var(--warning)',
  },
  {
    label: 'Messages',
    blurb: 'What was sent, and what arrived',
    href: '/communication/dashboard',
    page: 'communication',
    icon: Megaphone,
    tone: 'var(--destructive)',
  },
  {
    label: 'Chat Room',
    blurb: 'Conversations with parents and staff',
    href: '/chat',
    page: 'communication_chat',
    icon: MessageSquare,
    tone: 'var(--info)',
  },
  {
    label: 'Transport',
    blurb: 'The fleet, its routes and its costs',
    href: '/transport/dashboard',
    page: 'transport',
    icon: Bus,
    tone: 'var(--warning)',
  },
  {
    label: 'Library',
    blurb: 'Circulation, overdue books and fines',
    href: '/library/dashboard',
    page: 'library',
    icon: Library,
    tone: 'var(--info)',
  },
  {
    label: 'Inventory',
    blurb: 'Stock, its value and what has run out',
    href: '/inventory/dashboard',
    page: 'inventory',
    icon: Package,
    tone: 'var(--primary)',
  },
  {
    label: 'Payroll',
    blurb: 'Runs, components and what they cost',
    href: '/payroll/dashboard',
    page: 'payroll',
    icon: Wallet,
    tone: 'var(--success)',
  },
] as const;

/** The module dashboards this reader may open, in the order above. */
export function pathsFor(ctx: AccessContext): DashboardPath[] {
  return DASHBOARD_PATHS.filter((path) => can(ctx, path.page));
}

/* -------------------------------------------------------------------------- */
/* What somebody opens the page to START                                       */
/* -------------------------------------------------------------------------- */

interface GatedAction extends QuickAction {
  page: PageKey;
  action: PermissionAction;
}

const QUICK_ACTIONS: readonly GatedAction[] = [
  {
    label: 'Collect fee',
    href: '/fees/collect',
    icon: IndianRupee,
    tone: 'var(--success)',
    page: 'fees',
    action: 'edit',
  },
  {
    label: 'Mark register',
    href: '/attendance',
    icon: ClipboardList,
    tone: 'var(--primary)',
    page: 'attendance',
    action: 'edit',
  },
  {
    label: 'New enquiry',
    href: '/admission/new',
    icon: BookOpenCheck,
    tone: 'var(--info)',
    page: 'admissions',
    action: 'edit',
  },
  {
    label: 'Add student',
    href: '/students/new',
    icon: UserPlus,
    tone: 'var(--primary)',
    page: 'students',
    action: 'edit',
  },
  {
    label: 'Send notice',
    href: '/communication/compose',
    icon: Send,
    tone: 'var(--destructive)',
    page: 'communication',
    action: 'edit',
  },
  {
    label: 'Add staff',
    href: '/staff/new',
    icon: BadgeCheck,
    tone: 'var(--warning)',
    page: 'staff',
    action: 'edit',
  },
  {
    label: 'Fee dues',
    href: '/fees/dues',
    icon: Receipt,
    tone: 'var(--warning)',
    page: 'fees',
    action: 'view',
  },
] as const;

/**
 * Six is the point at which a shortcut grid stops being a shortcut and starts
 * being a second navigation menu.
 */
const ACTION_LIMIT = 6;

export function actionsFor(ctx: AccessContext): QuickAction[] {
  return QUICK_ACTIONS.filter((entry) => can(ctx, entry.page, entry.action))
    .slice(0, ACTION_LIMIT)
    .map(({ label, href, icon, tone }) => ({ label, href, icon, tone }));
}
