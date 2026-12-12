import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';

import { CalendarOff, CalendarRange, ShieldCheck, Users } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { TableSkeleton } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { LeaveCalendarPanel } from '@/features/leave/config/calendar-panel';
import { LeaveCalendarsPanel } from '@/features/leave/config/calendars-panel';
import { LeaveConfigTabs } from '@/features/leave/config/config-tabs';
import { LeaveApprovalsPanel } from '@/features/leave/config/approvals-panel';
import { LeaveCompOffPanel } from '@/features/leave/config/comp-off-panel';
import { LeaveGrantsPanel } from '@/features/leave/config/grants-panel';
import {
  getApprovalLevels,
  getCompOffDepartments,
  getLeaveCalendar,
  getLeaveCalendars,
  getLeaveGrants,
  getLeaveRoster,
  type LeaveCalendarSummary,
} from '@/features/leave/config/queries';
import { LeaveRulesPanel } from '@/features/leave/config/rules-panel';
import {
  resolveLeaveConfigTab,
  LEAVE_CONFIG_DESCRIPTIONS,
  type LeaveConfigTab,
} from '@/features/leave/config/tabs';
import { LeaveTypesPanel } from '@/features/leave/config/types-panel';
import { getCurrentLeaveYear } from '@/features/leave/queries';
import { MONTH_NAMES, leaveYearLabel } from '@/features/leave/schema';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type {
  LeaveSettingsRow,
  LeaveTypeRow,
} from '@/types/database';

export const metadata: Metadata = { title: 'Leave setup' };

/** One value, or null. A repeated query parameter is a malformed link, not input. */
function one(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && first.length > 0 ? first : null;
}

/**
 * Leave setup, on one page with five tabs.
 *
 * It used to be a single scroll holding two cards and a settings block, which
 * covered exactly half the job: a school could describe its leave and never
 * hand it to anybody. Assignment was one button — "put everyone unassigned on
 * the default" — and there was no way at all to see which days a request would
 * actually be charged for.
 *
 * The tab lives in the URL rather than in client state, which is what makes
 * this a consolidation rather than a bundle: only the active tab's panel is
 * rendered, so only its queries run, and every tab is a link somebody can
 * bookmark. The roster query on Assign and the year's requests on Calendar are
 * the two expensive ones here, and neither runs to show a leave type.
 */
export default async function LeaveSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePage('leave_management');
  const params = await searchParams;

  const requested = one(params.tab);
  // `resolve`, not a guard: `?tab=policies` and `?tab=rules` are in bookmarks
  // and in this repo's own links, and both now live inside another tab.
  const tab: LeaveConfigTab = resolveLeaveConfigTab(requested);

  const editable = canEdit({ role: session.role, permissions: session.permissions }, 'leave_management');
  const supabase = await createClient();

  // The four figures the header states and the strip badges. All head counts,
  // so the whole summary costs less than one of the panels below.
  const [
    { data: settings },
    currentYear,
    staffCount,
    grantCount,
    typeCount,
  ] = await Promise.all([
    supabase.from('leave_settings').select('*').eq('school_id', session.schoolId).maybeSingle(),
    getCurrentLeaveYear(supabase, session.schoolId),
    supabase
      .from('staff')
      .select('*', { count: 'exact', head: true })
      .eq('school_id', session.schoolId)
      .eq('status', 'active'),
    // Open assignments only — a closed one is history, not coverage. Counted
    // rather than listed: a roll of a thousand would be truncated by PostgREST
    // and the tile would quietly under-report the school's own coverage.
    supabase
      .from('leave_grants')
      .select('scope', { count: 'exact' })
      .eq('school_id', session.schoolId)
      .eq('is_active', true),
    supabase
      .from('leave_types')
      .select('*', { count: 'exact', head: true })
      .eq('school_id', session.schoolId)
      .eq('is_active', true),
  ]);

  const staffTotal = staffCount.count ?? 0;
  const grantRows = (grantCount.data ?? []) as { scope: string }[];
  /*
   * Whether anybody is left out, answered the cheap way.
   *
   * A school-wide grant reaches everybody by definition, so its presence is the
   * whole answer. Without one, coverage depends on resolving every employee
   * against every department and personal grant — a real question, but not one
   * worth four round trips to put a number in a header tile.
   */
  const everybodyCovered = grantRows.some((row) => row.scope === 'school');
  const startMonth = (settings as LeaveSettingsRow | null)?.leave_year_start_month ?? 4;
  const startDay = (settings as LeaveSettingsRow | null)?.leave_year_start_day ?? 1;

  return (
    <>
      <PageHeader
        title="Leave setup"
        description={LEAVE_CONFIG_DESCRIPTIONS[tab]}
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Staff', href: '/settings/staff' },
          { label: 'Leave setup' },
        ]}
        actions={
          <Button asChild size="sm" variant="outline">
            <Link href="/staff/leave">
              <CalendarRange className="size-4" aria-hidden />
              Staff leave
            </Link>
          </Button>
        }
      />

      {/* What this school's leave setup currently amounts to. Four tiles
          rather than a paragraph: every one is a number somebody checks
          before changing anything. */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          index={0}
          label="Leave types"
          value={typeCount.count ?? 0}
          hint="In use"
          icon={CalendarOff}
          tone="primary"
        />
        <StatCard
          index={1}
          label="Grants"
          value={grantRows.length}
          hint="Leave given to somebody"
          icon={ShieldCheck}
          tone="info"
        />
        <StatCard
          index={2}
          label="Staff"
          value={staffTotal}
          hint={
            everybodyCovered
              ? 'A school-wide grant covers everybody'
              : 'No school-wide grant — check nobody is left out'
          }
          icon={Users}
          tone={everybodyCovered ? 'success' : 'warning'}
        />
        <StatCard
          index={3}
          label="Leave year"
          value={leaveYearLabel(currentYear, startMonth)}
          hint={`Opens ${startDay} ${MONTH_NAMES[startMonth - 1]}`}
          icon={CalendarRange}
          tone="neutral"
        />
      </div>

      <div className="mt-4">
        <Suspense fallback={null}>
          <LeaveConfigTabs
            active={tab}
            /*
             * The badge warns that nobody has been granted anything — the state
             * in which the whole module is inert. It used to count employees
             * with no policy; with grants, "no school-wide grant and no grants
             * at all" is the equivalent, and one nobody can miss.
             */
            counts={
              grantRows.length === 0 ? { assign: { value: 1, tone: 'warning' } } : undefined
            }
          />
        </Suspense>
      </div>

      {/* Keyed on the tab so React tears the old panel down rather than trying
          to reconcile a calendar grid into a table. */}
      <div className="mt-4">
        <Suspense key={tab} fallback={<TableSkeleton />}>
          <LeaveConfigTabPanel
            tab={tab}
            schoolId={session.schoolId}
            currentYear={currentYear}
            settings={(settings ?? null) as LeaveSettingsRow | null}
            canEdit={editable}
          />
        </Suspense>
      </div>
    </>
  );
}


/**
 * Date arithmetic that cannot drift.
 *
 * Built and read entirely in UTC. A `new Date('2026-04-01')` read back through
 * local getters is 31 March under IST, which would open every suggested leave
 * year a day early — the same trap `toISOString()` sets from the other side.
 */
function isoShift(iso: string, { years = 0, days = 0 }: { years?: number; days?: number }): string {
  const [y, m, d] = iso.split('-').map(Number);
  const shifted = new Date(Date.UTC(y + years, m - 1, d + days));
  return [
    shifted.getUTCFullYear(),
    String(shifted.getUTCMonth() + 1).padStart(2, '0'),
    String(shifted.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

/**
 * What the "create leave year" dialog opens on.
 *
 * The day after the last year already created, so the periods butt up against
 * each other without overlapping — which is what 0510's trigger refuses and
 * what a school setting up next year means anyway. With nothing created yet it
 * falls back to the school's own start rule, so an April-to-March school only
 * has to confirm the dates it already told us about under Year & Rules.
 */
function suggestPeriod(
  calendars: LeaveCalendarSummary[],
  settings: LeaveSettingsRow | null,
  currentYear: number,
): { starts_on: string; ends_on: string } {
  const lastClose = calendars.reduce<string | null>(
    (latest, row) => (latest === null || row.endsOn > latest ? row.endsOn : latest),
    null,
  );

  const startsOn =
    lastClose !== null
      ? isoShift(lastClose, { days: 1 })
      : [
          currentYear,
          String(settings?.leave_year_start_month ?? 4).padStart(2, '0'),
          String(settings?.leave_year_start_day ?? 1).padStart(2, '0'),
        ].join('-');

  return { starts_on: startsOn, ends_on: isoShift(startsOn, { years: 1, days: -1 }) };
}

/**
 * The active tab's data and its panel.
 *
 * Split out of the page so the Suspense boundary above actually has something
 * to wait on: awaited in the page body, the queries would block the header and
 * the tab strip too, and the reader would sit on a blank screen while the
 * calendar's year of requests came back.
 */
async function LeaveConfigTabPanel({
  tab,
  schoolId,
  currentYear,
  settings,
  canEdit: editable,
}: {
  tab: LeaveConfigTab;
  schoolId: string;
  currentYear: number;
  settings: LeaveSettingsRow | null;
  canEdit: boolean;
}) {
  const supabase = await createClient();

  if (tab === 'calendar') {
    // The periods and the day grid together: the list states which years exist,
    // the grid below shows what the current one actually looks like as days.
    const [calendars, calendar, { data: calendarTypes }] = await Promise.all([
      getLeaveCalendars(supabase, schoolId),
      getLeaveCalendar(supabase, schoolId, currentYear),
      // The list the "counted as unpaid" picker offers.
      supabase
        .from('leave_types')
        .select('id, name, is_paid')
        .eq('school_id', schoolId)
        .eq('is_active', true)
        .order('sort_order'),
    ]);

    return (
      <div className="space-y-4">
        <LeaveCalendarsPanel
          calendars={calendars}
          suggested={suggestPeriod(calendars, settings, currentYear)}
          canEdit={editable}
        />
        <LeaveCalendarPanel calendar={calendar} />
        {/* The sandwich rule, the notifications, and the start month a new
            calendar is pre-filled from. Beside the years they describe rather
            than on a tab of their own — all three are set once and left. */}
        <LeaveRulesPanel
          settings={settings}
          types={(calendarTypes ?? []).map((row) => ({
            id: row.id,
            name: row.name,
            isPaid: row.is_paid,
          }))}
          currentYear={currentYear}
          canEdit={editable}
        />
      </div>
    );
  }

  if (tab === 'compoff') {
    const [compOffDepartments, { data: compOffTypes }] = await Promise.all([
      getCompOffDepartments(supabase, schoolId),
      supabase
        .from('leave_types')
        .select('id, name')
        .eq('school_id', schoolId)
        .eq('is_active', true)
        .order('sort_order'),
    ]);

    return (
      <LeaveCompOffPanel
        departments={compOffDepartments}
        types={compOffTypes ?? []}
        compOffTypeId={(settings as LeaveSettingsRow | null)?.comp_off_leave_type_id ?? null}
        canEdit={editable}
      />
    );
  }

  if (tab === 'approvals') {
    const [approvalLevels, { data: chainDepartments }, { data: chainStaff }, { data: chainRoles }] =
      await Promise.all([
        getApprovalLevels(supabase, schoolId),
        supabase.from('departments').select('id, name').eq('school_id', schoolId).order('name'),
        supabase
          .from('staff')
          .select('id, first_name, last_name, employee_no')
          .eq('school_id', schoolId)
          .eq('status', 'active')
          .order('first_name'),
        supabase.from('roles').select('id, name').eq('school_id', schoolId).order('name'),
      ]);

    return (
      <LeaveApprovalsPanel
        levels={approvalLevels}
        departments={chainDepartments ?? []}
        staff={(chainStaff ?? []).map((row) => ({
          id: row.id,
          name: fullName(row.first_name, row.last_name),
          employeeNo: row.employee_no,
        }))}
        roles={chainRoles ?? []}
        canEdit={editable}
      />
    );
  }

  if (tab === 'assign') {
    const [grants, { data: types }, { data: departments }, { data: staffRows }, calendars] =
      await Promise.all([
        getLeaveGrants(supabase, schoolId),
        supabase
          .from('leave_types')
          .select('*')
          .eq('school_id', schoolId)
          .order('sort_order')
          .order('name'),
        supabase.from('departments').select('id, name').eq('school_id', schoolId).order('name'),
        supabase
          .from('staff')
          .select('id, first_name, last_name, employee_no, department_id')
          .eq('school_id', schoolId)
          .eq('status', 'active')
          .order('first_name'),
        getLeaveCalendars(supabase, schoolId),
      ]);

    // The roster resolves against the current leave year — the one the plan
    // list opens on — so both halves of the screen describe the same period.
    const roster = await getLeaveRoster(
      supabase,
      schoolId,
      calendars.find((row) => row.isCurrent)?.id ?? calendars[0]?.id ?? null,
    );

    return (
      <LeaveGrantsPanel
        grants={grants}
        types={(types ?? []) as LeaveTypeRow[]}
        departments={departments ?? []}
        staff={(staffRows ?? []).map((row) => ({
          id: row.id,
          name: fullName(row.first_name, row.last_name),
          employeeNo: row.employee_no,
          departmentId: row.department_id,
        }))}
        calendars={calendars}
        roster={roster}
        canEdit={editable}
      />
    );
  }

  const [{ data: types }, grants] = await Promise.all([
    supabase
      .from('leave_types')
      .select('*')
      .eq('school_id', schoolId)
      .order('sort_order')
      .order('name'),
    getLeaveGrants(supabase, schoolId),
  ]);

  return (
    <LeaveTypesPanel
      types={(types ?? []) as LeaveTypeRow[]}
      grants={grants}
      canEdit={editable}
    />
  );
}

export const dynamic = 'force-dynamic';
