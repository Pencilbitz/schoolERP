import type { NavTone } from '@/lib/navigation';
import type { ParentPageKey } from '@/lib/auth/parent-permissions';

/**
 * The portal's destinations, in the order a parent reads them.
 *
 * A PLAIN module — no `'use client'` — because both the server layout (which
 * decides which entries the caller may see) and the client launcher (which draws
 * them) import it. A constant defined inside the `'use client'` file and
 * imported by the server would read as `undefined` at runtime, with no error
 * anywhere: Next replaces a client module with a reference proxy, and only its
 * components survive the crossing.
 *
 * ── Same shape as `NavItem`, one field apart ───────────────────────────────
 * `page` is a `ParentPageKey` rather than a `PageKey`, because the portal is
 * ticked against its own vocabulary (0133). Everything else — `tone`,
 * `animation`, `exact` — is deliberately identical to the staff nav so the rail
 * can render both with the same tiles. The parent portal is the same
 * application seen from a different chair; it should not look like a different
 * product — though it now ARRANGES those tiles as a phone's app icons rather
 * than as a rail, because a family navigates once a week and a clerk forty
 * times a day.
 *
 * `icon` is a NAME, not a component. `ParentApps` resolves it against its own map.
 * Handing the server component the icon itself and passing it down is the other
 * half of the same boundary, and it fails loudly instead of silently — the page
 * still answers 200 and the launcher is simply absent from the output.
 */
export interface ParentNavItem {
  key: ParentPageKey;
  href: string;
  label: string;
  /** Resolved against the map in `parent-apps.tsx`. */
  icon: string;
  exact: boolean;
  tone: NavTone;
  /** One line, carried as the app icon's `title`. */
  hint: string;
}

export const PARENT_NAV: readonly ParentNavItem[] = [
  {
    key: 'parent_children',
    href: '/parent',
    label: 'Home',
    icon: 'home',
    exact: true,
    tone: 'primary',
    hint: 'See your child’s school updates.',
  },
  {
    key: 'parent_attendance',
    href: '/parent/attendance',
    label: 'Attendance',
    icon: 'attendance',
    exact: false,
    tone: 'success',
    hint: 'See if your child came to school.',
  },
  {
    key: 'parent_results',
    href: '/parent/results',
    label: 'Results',
    icon: 'results',
    exact: false,
    tone: 'info',
    hint: 'See marks and report cards.',
  },
  {
    /*
     * Rides the Results grant (0628): the timetable is the front half of the
     * story Results finishes, and a school that keeps exams off the portal has
     * decided that for both.
     */
    key: 'parent_results',
    href: '/parent/exams',
    label: 'Exam timetable',
    icon: 'exams',
    exact: false,
    tone: 'primary',
    hint: 'Check your child’s exam dates.',
  },
  {
    key: 'parent_fees',
    href: '/parent/fees',
    label: 'Fees',
    icon: 'fees',
    exact: false,
    tone: 'warning',
    hint: 'See what to pay and find receipts.',
  },
  {
    key: 'parent_library',
    href: '/parent/library',
    label: 'Library',
    icon: 'library',
    exact: false,
    tone: 'info',
    hint: 'Borrowed books, due dates and fines',
  },
  {
    key: 'parent_leave',
    href: '/parent/leave',
    label: 'Leave',
    icon: 'leave',
    exact: false,
    tone: 'destructive',
    hint: 'Ask for leave and check the reply.',
  },
  {
    key: 'parent_notices',
    href: '/parent/notices',
    label: 'Notices',
    icon: 'notices',
    exact: false,
    tone: 'primary',
    hint: 'Read updates from your school.',
  },
  {
    key: 'parent_conduct',
    href: '/parent/conduct',
    label: 'Conduct',
    icon: 'conduct',
    exact: false,
    tone: 'destructive',
    hint: 'What the school has shared about behaviour',
  },
  {
    key: 'parent_messages',
    href: '/parent/messages',
    label: 'Messages',
    icon: 'messages',
    exact: false,
    tone: 'info',
    hint: 'Every SMS, email and alert the school sent you',
  },
  {
    key: 'parent_forms',
    href: '/parent/forms',
    label: 'Forms',
    icon: 'forms',
    exact: false,
    tone: 'warning',
    hint: 'Questions the school has asked you',
  },
  {
    key: 'parent_calendar',
    href: '/parent/calendar',
    label: 'Calendar',
    icon: 'calendar',
    exact: false,
    tone: 'info',
    hint: 'Holidays and events',
  },
  {
    key: 'parent_transport',
    href: '/parent/transport',
    label: 'Transport',
    icon: 'transport',
    exact: false,
    tone: 'success',
    hint: 'Route, stop and times',
  },
  {
    key: 'parent_documents',
    href: '/parent/documents',
    label: 'Documents',
    icon: 'documents',
    exact: false,
    tone: 'neutral',
    hint: 'What the school still needs',
  },
  {
    key: 'parent_chat',
    href: '/parent/chat',
    label: 'Chat',
    icon: 'chat',
    exact: false,
    tone: 'primary',
    hint: 'Message the teacher or the office',
  },
  {
    key: 'parent_helpdesk',
    href: '/parent/helpdesk',
    label: 'Help Desk',
    icon: 'helpdesk',
    exact: false,
    tone: 'warning',
    hint: 'Ask the school something, and see the answer',
  },
  {
    key: 'parent_profile',
    href: '/parent/profile',
    label: 'Profile',
    icon: 'profile',
    exact: false,
    tone: 'neutral',
    hint: 'What the school holds on file',
  },
] as const;
