import 'server-only';

import { loadPayrollDashboardAnalytics } from '@/features/payroll/dashboard-analytics';
import { loadTransportDashboardAnalytics } from '@/features/transport/dashboard-analytics';
import { can, type AccessContext } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';

import { cachedAggregate, type AggregateScope } from './aggregate-cache';
import type {
  AdmissionDashboard,
  AttendanceDashboard,
  CommunicationDashboard,
  DashboardStats,
  ExamsDashboard,
  FeesDashboard,
  InventoryDashboard,
  LibraryDashboard,
  StaffDashboard,
  StudentsDashboard,
} from '@/types/database';

import { loadRecentActivity, type ActivityEntry } from './activity';
import type { WidgetSource } from './catalogue';
import { loadHomeExtras, type HomeExtras } from './home-data';
import {
  loadAccountStatus,
  loadCelebrations,
  loadMyAttendance,
  type AccountStatus,
  type Celebrations,
  type MyAttendance,
} from './personal';
import type { PayrollDashboardAnalytics } from '@/features/payroll/dashboard-analytics';
import type { TransportDashboardAnalytics } from '@/features/transport/dashboard-analytics';

/**
 * The figures behind a personal board — and only the ones it asked for.
 *
 * ── Two filters, and both of them matter ───────────────────────────────────
 * A source is fired when the board NEEDS it and the reader MAY have it. Drop
 * either half and the page breaks in a different direction:
 *
 *   Without the need filter, this is fourteen round trips on every dashboard
 *   open for a reader whose board carries six panels. The catalogue is a menu,
 *   not a shopping list, and pricing a page by the menu is how a landing screen
 *   becomes the slowest thing in the application.
 *
 *   Without the grant filter, a class teacher's board loads `fees_dashboard`
 *   because somebody's cookie names a fee widget. RLS would return them
 *   nothing, so no figure leaks — but the query still goes out, and "the
 *   database refused it" is not the same as "we never asked". The rule the rest
 *   of this codebase already follows is: no grant, no query.
 *
 * ── Why they all go out together ───────────────────────────────────────────
 * One `Promise.all`, so the page waits for the slowest source rather than the
 * sum of them. Same discipline as `loadSchoolOverview`, and the reason the
 * dashboard survived having twelve modules' worth of panels put on offer.
 *
 * ── A null field means two different things ────────────────────────────────
 * Either the source was not asked for, or it was asked for and failed. Every
 * renderer treats both the same way, by drawing nothing — a panel that cannot
 * state a figure has no honest thing to put in the space where the figure goes.
 */

export interface BoardData {
  stats: DashboardStats | null;
  fees: FeesDashboard | null;
  attendance: AttendanceDashboard | null;
  admission: AdmissionDashboard | null;
  students: StudentsDashboard | null;
  staff: StaffDashboard | null;
  exams: ExamsDashboard | null;
  communication: CommunicationDashboard | null;
  library: LibraryDashboard | null;
  inventory: InventoryDashboard | null;
  transport: TransportDashboardAnalytics | null;
  payroll: PayrollDashboardAnalytics | null;
  extras: HomeExtras | null;
  activity: ActivityEntry[] | null;
  /** The reader's own register and leave. Keyed on them, not on the school. */
  mine: MyAttendance | null;
  celebrations: Celebrations | null;
  accounts: AccountStatus | null;
}

const EMPTY: BoardData = {
  stats: null,
  fees: null,
  attendance: null,
  admission: null,
  students: null,
  staff: null,
  exams: null,
  communication: null,
  library: null,
  inventory: null,
  transport: null,
  payroll: null,
  extras: null,
  activity: null,
  mine: null,
  celebrations: null,
  accounts: null,
};

/**
 * The grant each source answers to.
 *
 * `extras` is the exception and carries none: it is five small reads — the
 * calendar, the notice board, the counter's last receipts, this month's
 * certificate counts, a fleet headcount — each of which gates itself inside
 * `loadHomeExtras` on its own module. Gating the whole bundle on one key would
 * take the calendar away from somebody who may see it because they may not see
 * receipts.
 */
const SOURCE_GRANT: Partial<Record<WidgetSource, Parameters<typeof can>[1]>> = {
  stats: 'dashboard',
  fees: 'fees',
  attendance: 'attendance',
  admission: 'admissions',
  students: 'students',
  staff: 'staff',
  exams: 'exams',
  communication: 'communication',
  library: 'library',
  inventory: 'inventory',
  transport: 'transport',
  payroll: 'payroll',
  activity: 'audit_logs',
  // `mine` and `celebrations` carry no entry on purpose. A person's own
  // register is their own record — see `loadMyAttendance` — and the
  // celebrations loader gates itself per population, so one key here would take
  // the staff birthdays away from somebody who may see staff but not students.
  accounts: 'accounts',
};

export async function loadBoardData(
  ctx: AccessContext,
  sessionId: string | null,
  needed: Set<WidgetSource>,
  /** The signed-in profile, for the panels that are about the reader. */
  profileId: string,
  /**
   * The school this SESSION is standing in — 0343, so not necessarily the
   * profile's own column. Part of the aggregate cache's key; see the note in
   * `aggregate-cache.ts` on why it cannot be inferred from `profileId`.
   */
  schoolId: string,
): Promise<BoardData> {
  /** Asked for by the board, and allowed for the reader. */
  const wants = (source: WidgetSource) => {
    if (!needed.has(source)) return false;
    const grant = SOURCE_GRANT[source];
    return grant ? can(ctx, grant) : true;
  };

  if (needed.size === 0) return EMPTY;

  const supabase = await createClient();
  const none = <T>() => Promise.resolve({ data: null as T | null });

  /*
   * The nine module aggregates are the board's whole cost — 3.3s of database
   * time for one view — and they are the same answer for a minute at a time.
   * `cached` is a per-reader memory in front of exactly those; everything else
   * below (the reader's own register, the activity feed, the opt-in transport
   * and payroll loaders) reads through as it always did.
   */
  const scope: AggregateScope = { schoolId, profileId, sessionId };
  const cached = <T>(name: string, load: () => PromiseLike<{ data: T | null; error?: unknown }>) =>
    cachedAggregate<T>(name, scope, load);

  /*
   * Positional, and the array below must stay in step with the destructuring.
   * A conditional array — pushing only the wanted queries — would be shorter
   * and would put one module's result on another module's field the first time
   * somebody inserted a source in the middle.
   */
  const [
    stats,
    fees,
    attendance,
    admission,
    students,
    staff,
    exams,
    communication,
    library,
    inventory,
    transport,
    payroll,
    extras,
    activity,
    mine,
    celebrations,
    accounts,
  ] = await Promise.all([
    wants('stats')
      ? cached<DashboardStats>('dashboard_stats', () =>
          supabase.rpc('dashboard_stats', { p_session_id: sessionId }),
        )
      : none<DashboardStats>(),
    wants('fees')
      ? cached<FeesDashboard>('fees_dashboard', () =>
          supabase.rpc('fees_dashboard', { p_session_id: sessionId }),
        )
      : none<FeesDashboard>(),
    wants('attendance')
      ? cached<AttendanceDashboard>('attendance_dashboard', () =>
          supabase.rpc('attendance_dashboard', { p_session_id: sessionId }),
        )
      : none<AttendanceDashboard>(),
    wants('admission')
      ? cached<AdmissionDashboard>('admission_dashboard', () =>
          supabase.rpc('admission_dashboard', { p_session_id: sessionId }),
        )
      : none<AdmissionDashboard>(),
    wants('students')
      ? cached<StudentsDashboard>('students_dashboard', () =>
          supabase.rpc('students_dashboard', { p_session_id: sessionId }),
        )
      : none<StudentsDashboard>(),
    // No session argument: a staff body belongs to the school rather than to
    // the academic year it is being looked at from.
    wants('staff')
      ? cached<StaffDashboard>('staff_dashboard', () => supabase.rpc('staff_dashboard'))
      : none<StaffDashboard>(),
    wants('exams')
      ? cached<ExamsDashboard>('exams_dashboard', () =>
          supabase.rpc('exams_dashboard', { p_session_id: sessionId }),
        )
      : none<ExamsDashboard>(),
    // Nor here: an email allowance is a calendar month.
    wants('communication')
      ? cached<CommunicationDashboard>('communication_dashboard', () =>
          supabase.rpc('communication_dashboard'),
        )
      : none<CommunicationDashboard>(),
    wants('library')
      ? cached<LibraryDashboard>('library_dashboard', () => supabase.rpc('library_dashboard'))
      : none<LibraryDashboard>(),
    wants('inventory')
      ? cached<InventoryDashboard>('inventory_dashboard', () =>
          supabase.rpc('inventory_dashboard'),
        )
      : none<InventoryDashboard>(),
    /*
     * Transport and payroll are not single RPCs — each is a loader that fans
     * out into a dozen reads of its own. That is exactly why they are opt-in
     * widgets rather than starters: a reader who wants route load on their
     * board pays for it knowingly, and one who does not never sees the cost.
     */
    wants('transport')
      ? loadTransportDashboardAnalytics().then((data) => ({ data }))
      : none<TransportDashboardAnalytics>(),
    wants('payroll')
      ? loadPayrollDashboardAnalytics().then((data) => ({ data }))
      : none<PayrollDashboardAnalytics>(),
    wants('extras')
      ? loadHomeExtras(ctx, sessionId).then((data) => ({ data }))
      : none<HomeExtras>(),
    wants('activity') ? loadRecentActivity().then((data) => ({ data })) : none<ActivityEntry[]>(),
    wants('mine') ? loadMyAttendance(profileId).then((data) => ({ data })) : none<MyAttendance>(),
    wants('celebrations')
      ? loadCelebrations(ctx).then((data) => ({ data }))
      : none<Celebrations>(),
    wants('accounts') ? loadAccountStatus(ctx).then((data) => ({ data })) : none<AccountStatus>(),
  ]);

  return {
    stats: (stats.data ?? null) as DashboardStats | null,
    fees: (fees.data ?? null) as FeesDashboard | null,
    attendance: (attendance.data ?? null) as AttendanceDashboard | null,
    admission: (admission.data ?? null) as AdmissionDashboard | null,
    students: (students.data ?? null) as StudentsDashboard | null,
    staff: (staff.data ?? null) as StaffDashboard | null,
    exams: (exams.data ?? null) as ExamsDashboard | null,
    communication: (communication.data ?? null) as CommunicationDashboard | null,
    library: (library.data ?? null) as LibraryDashboard | null,
    inventory: (inventory.data ?? null) as InventoryDashboard | null,
    transport: (transport.data ?? null) as TransportDashboardAnalytics | null,
    payroll: (payroll.data ?? null) as PayrollDashboardAnalytics | null,
    extras: (extras.data ?? null) as HomeExtras | null,
    activity: (activity.data ?? null) as ActivityEntry[] | null,
    mine: (mine.data ?? null) as MyAttendance | null,
    celebrations: (celebrations.data ?? null) as Celebrations | null,
    accounts: (accounts.data ?? null) as AccountStatus | null,
  };
}
