import { canView, type AccessContext } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';

import { cachedAggregate, type AggregateScope } from './aggregate-cache';
import type {
  AdmissionDashboard,
  AttendanceDashboard,
  CommunicationDashboard,
  DashboardStats,
  ExamsDashboard,
  FeesDashboard,
  StaffDashboard,
  StudentsDashboard,
} from '@/types/database';

/**
 * What the school dashboard knows beyond `dashboard_stats()`.
 *
 * ── Why it borrows the modules' own RPCs ────────────────────────────────────
 * `dashboard_stats()` answers five counts and a status split. That was enough
 * when this page was a signpost, and it is not enough now that it has to answer
 * "how is the school doing" without sending the reader to nine other screens
 * first. The figures it lacks — collection month by month, the present rate over
 * the last thirty marked days, seat pressure, this month's email allowance — all
 * exist already, computed by the dashboards that specialise in them.
 *
 * So this reads those, rather than growing a sixth aggregate that would compute
 * the same sums a slightly different way and then disagree with them. A month
 * total on this page and the same month on `/fees` come from one function, which
 * is the only way they stay equal.
 *
 * ── The cost, and what bounds it ────────────────────────────────────────────
 * This is the landing page for every signed-in person, so the queries behind it
 * are not free in the way a module dashboard's are — nobody opens `/library`
 * by accident. Two things keep it honest: every RPC is fired only when the
 * caller may see the module it describes (a class teacher without Fees costs
 * the database nothing for a fees panel they will never be shown), and they all
 * go out together rather than in sequence, so the page waits for the slowest
 * rather than the sum.
 *
 * A null field therefore means one of two different things — the module is not
 * visible to this reader, or its RPC failed — and the page treats both the same
 * way, by omitting the panel rather than drawing an empty one.
 */
export interface SchoolOverview {
  stats: DashboardStats | null;
  fees: FeesDashboard | null;
  attendance: AttendanceDashboard | null;
  admission: AdmissionDashboard | null;
  students: StudentsDashboard | null;
  staff: StaffDashboard | null;
  exams: ExamsDashboard | null;
  communication: CommunicationDashboard | null;
}

/**
 * Everything the school dashboard draws, for the year the sidebar is pointed at.
 *
 * `sessionId` is threaded into every RPC that takes one, so switching to a
 * closed year moves the whole page rather than leaving the fee trend describing
 * 2024-25 beside a roll count for 2026-27. Two take no session: an email allowance
 * is a calendar month rather than an academic year, and a staff body belongs to
 * the school rather than to the year it is being looked at from.
 */
export async function loadSchoolOverview(
  ctx: AccessContext,
  sessionId: string | null,
  /**
   * Who is reading, and where they are standing. The same aggregates the board
   * caches — see `aggregate-cache.ts`, including why the key cannot be the
   * school alone.
   */
  scope: AggregateScope,
): Promise<SchoolOverview> {
  const supabase = await createClient();
  const cached = <T>(name: string, load: () => PromiseLike<{ data: T | null; error?: unknown }>) =>
    cachedAggregate<T>(name, scope, load);

  // `Promise.resolve({ data: null })` rather than a conditional array: the
  // destructuring below stays positional, so adding a module here cannot
  // silently shift another module's result onto the wrong field.
  const none = <T>() => Promise.resolve({ data: null as T | null });

  const [stats, fees, attendance, admission, students, staff, exams, communication] =
    await Promise.all([
      cached<DashboardStats>('dashboard_stats', () =>
        supabase.rpc('dashboard_stats', { p_session_id: sessionId }),
      ),
      canView(ctx, 'fees')
        ? cached<FeesDashboard>('fees_dashboard', () =>
            supabase.rpc('fees_dashboard', { p_session_id: sessionId }),
          )
        : none<FeesDashboard>(),
      canView(ctx, 'attendance')
        ? cached<AttendanceDashboard>('attendance_dashboard', () =>
            supabase.rpc('attendance_dashboard', { p_session_id: sessionId }),
          )
        : none<AttendanceDashboard>(),
      canView(ctx, 'admissions')
        ? cached<AdmissionDashboard>('admission_dashboard', () =>
            supabase.rpc('admission_dashboard', { p_session_id: sessionId }),
          )
        : none<AdmissionDashboard>(),
      canView(ctx, 'students')
        ? cached<StudentsDashboard>('students_dashboard', () =>
            supabase.rpc('students_dashboard', { p_session_id: sessionId }),
          )
        : none<StudentsDashboard>(),
      canView(ctx, 'staff')
        ? cached<StaffDashboard>('staff_dashboard', () => supabase.rpc('staff_dashboard'))
        : none<StaffDashboard>(),
      canView(ctx, 'exams')
        ? cached<ExamsDashboard>('exams_dashboard', () =>
            supabase.rpc('exams_dashboard', { p_session_id: sessionId }),
          )
        : none<ExamsDashboard>(),
      canView(ctx, 'communication')
        ? cached<CommunicationDashboard>('communication_dashboard', () =>
            supabase.rpc('communication_dashboard'),
          )
        : none<CommunicationDashboard>(),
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
  };
}

/* -------------------------------------------------------------------------- */
/* Derivations every panel would otherwise repeat                              */
/* -------------------------------------------------------------------------- */

/**
 * The present rate of a day's register, as a percentage, or null when there is
 * nothing to divide by.
 *
 * Late children are present — they are in the building — and a holiday is not a
 * denominator, so both corrections happen here rather than in each caller. Get
 * either one wrong and a school that marked a holiday reads as 0% attendance.
 */
export function presentRate(
  counts: Partial<Record<string, number>>,
  /**
   * The day's present rows as DAYS — a half-day status counting half (0630).
   * Pass `todayPresentDays(...)` where the RPC sent one; without it the rows
   * are counted whole, which is right on any day with no half days.
   */
  presentDays?: number,
): number | null {
  const marked = Object.values(counts).reduce<number>((sum, n) => sum + (n ?? 0), 0);
  const reckonable = marked - (counts.holiday ?? 0);
  if (reckonable <= 0) return null;
  return ((presentDays ?? (counts.present ?? 0) + (counts.late ?? 0)) / reckonable) * 100;
}

/** How many rows a status split accounts for, holidays included. */
export function markedTotal(counts: Partial<Record<string, number>>): number {
  return Object.values(counts).reduce<number>((sum, n) => sum + (n ?? 0), 0);
}

/**
 * The closed months of a monthly series — everything but the one still filling
 * up. A sparkline that ends on a half-finished month draws a cliff every time,
 * and a delta measured against it says the school has collapsed on the 2nd.
 */
export function closedMonths(points: { label: string; value: number }[]): number[] {
  return points.slice(0, -1).map((point) => point.value);
}

/**
 * This month against the last closed one, as the percentage change a
 * `MetricTile` delta wants. Null when there is no closed month to compare with,
 * or when the comparison would be a division by zero.
 */
export function monthOnMonth(points: { label: string; value: number }[]): number | null {
  if (points.length < 2) return null;
  const current = points.at(-1)?.value ?? 0;
  const previous = points.at(-2)?.value ?? 0;
  if (previous <= 0) return null;
  return ((current - previous) / previous) * 100;
}
