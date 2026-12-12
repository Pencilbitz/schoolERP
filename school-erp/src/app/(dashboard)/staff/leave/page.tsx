import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';

import { Settings2, ShieldCheck } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { TableSkeleton } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { getLeaveDocumentsFor } from '@/features/leave/attachments';
import { LeaveApplyTab } from '@/features/leave/panels/apply-panel';
import {
  LeaveBalancesPanel,
  MyLeaveBalancesPanel,
} from '@/features/leave/panels/balances-panel';
import { LeaveOverviewPanel } from '@/features/leave/panels/overview-panel';
import { getLeaveOverview, getMyStaff, getMyStaffId } from '@/features/leave/queries';
import {
  isLeaveTab,
  LEAVE_TAB_DESCRIPTIONS,
  OWN_LEAVE_TABS,
  type LeaveTab,
} from '@/features/leave/tabs';
import { LeaveWorkspaceTabs } from '@/features/leave/workspace-tabs';
import { canApprove, canEdit, canView } from '@/lib/auth/permissions';
import { requireTenant } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Leave management' };

/** One value, or null. A repeated query parameter is a malformed link, not input. */
function one(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && first.length > 0 ? first : null;
}

/**
 * Staff leave, on one page.
 *
 * It used to be three separate routes with three sidebar entries — an overview,
 * an apply form and a balance ledger — which is three addresses for one
 * question a person asks in a single sitting: how much have I got, what is
 * outstanding, and can I book the 14th. Applying meant leaving the screen that
 * told you whether you could afford to.
 *
 * The tab lives in the URL rather than in client state, which is what makes
 * this a consolidation rather than a bundle: only the active tab's panel is
 * rendered, so only its queries run, and every tab is still a link somebody can
 * bookmark or paste into an email — the pattern `/health` established.
 *
 * Approvals stay a separate route on purpose. Deciding somebody else's leave is
 * a different job done by a different person, and folding a queue into the
 * screen where you manage your own leave is how an approval gets clicked by
 * accident.
 *
 * ── Why this page does not sit behind `leave_management` ─────────────────────
 * Because two different jobs are on it, and only one of them is the module.
 * `requirePage('leave_management')` used to guard the whole route, and that key
 * is the one HR holds to ADMINISTER leave — `starting_role_grants()` (0482)
 * does not give it to a Teacher, so every school created from the template shut
 * its entire staffroom out of applying for their own leave. The refusal even
 * read "you do not have access to leave management", which is true of the
 * module and beside the point for somebody's own absence.
 *
 * So the tenant session is the only thing required to open the page, and the
 * key decides WHAT IS ON IT. Applying and reading your own balance are yours;
 * the staffroom's overview, the whole school's ledger and the setup screen stay
 * behind the grant. That is the division 0584 made in the database —
 * `submit_leave_request` dropped the page check while `leave_requests_select`
 * and `staff_leave_balances_select` kept it — and this is the page catching up
 * with it.
 *
 * The approval queue is the third kind, and it used to be filed with the
 * module's: it belongs to whoever the CHAIN names, which 0262 lets be a
 * reporting head or a department head holding no HR key at all. See the note
 * over `awaitingMe` below.
 */
export default async function StaffLeavePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireTenant();
  const params = await searchParams;

  const ctx = { role: session.role, permissions: session.permissions };
  const canManage = canView(ctx, 'leave_management');
  const editable = canEdit(ctx, 'leave_management');
  const canDecide = editable || canApprove(ctx, 'leave_management');

  // Without the module key there is no Staff Leave tab to land on, so the
  // applicant's own form is the default — and a bookmarked `?tab=overview`
  // falls to it rather than rendering a heading over nothing.
  const available: readonly LeaveTab[] | null = canManage ? null : OWN_LEAVE_TABS;
  const requested = one(params.tab);
  const asked: LeaveTab = isLeaveTab(requested) ? requested : 'overview';
  const tab: LeaveTab = !available ? asked : available.includes(asked) ? asked : 'apply';

  const supabase = await createClient();

  // Each tab pays only for itself: the overview's six counts are not run to
  // render a form, and the staff lookup the balance ledger sorts by is not run
  // at all on the other two. Both of these are the module's own reads, so
  // neither is attempted without the key — they would come back empty anyway,
  // and an empty overview reads as "nobody is on leave" rather than as a
  // refusal.
  const [me, overview] = await Promise.all([
    canManage && tab === 'balances'
      ? getMyStaff(supabase, session.schoolId, session.userId)
      : Promise.resolve(null),
    canManage && tab === 'overview'
      ? getLeaveOverview(supabase, session.schoolId)
      : Promise.resolve(null),
  ]);

  // The papers on the listed requests, for each one's details dialog — one
  // query for both lists, not one per row opened.
  const overviewDocuments = overview
    ? Object.fromEntries(
        await getLeaveDocumentsFor(
          [...new Set([...overview.recent, ...overview.outToday].map((row) => row.id))],
          'staff',
        ),
      )
    : {};

  /**
   * Is the chain WAITING on this login, grant or no grant?
   *
   * The Approvals button used to be drawn on `canDecide` alone — the
   * `leave_management` grant — and that hid the queue from the one person it
   * was waiting on. A level whose strategy is `reporting_head`, `department_head`
   * or a named `staff` approver (0262) routes a request to somebody who holds no
   * HR key at all: `starting_role_grants()` gives the Teacher role no
   * `leave_management` row, so on a school built from the template the request
   * sat pending with its decider shown no way in. The approvals route itself has
   * stopped refusing them; a route nothing links to is still unreachable.
   *
   * Asked only when the grant is absent, so HR pays nothing for it: two cheap
   * reads, and a count rather than the rows — this decides whether to draw a
   * link, not what is behind it. `getMyStaffId` is 0583's definer because
   * `staff_select` wants the `staff` key, which this person does not hold
   * either. `head: true` fetches no rows at all.
   *
   * It counts every open step naming them, not only the ones at the level the
   * request has reached, which is why the label stays "Approvals" here instead
   * of promising a number: the queue itself filters down to what is actionable.
   */
  const myStaffId = canDecide ? null : await getMyStaffId(supabase);
  const awaitingMe = myStaffId
    ? ((
        await supabase
          .from('leave_request_approvals')
          .select('leave_request_id', { count: 'exact', head: true })
          .eq('school_id', session.schoolId)
          .eq('approver_id', myStaffId)
          .eq('status', 'pending')
      ).count ?? 0)
    : 0;
  const hasQueue = canDecide || awaitingMe > 0;

  return (
    <>
      <PageHeader
        title="Staff Leave"
        description={LEAVE_TAB_DESCRIPTIONS[tab]}
        breadcrumbs={[{ label: 'Staff Room', href: '/staff' }, { label: 'Staff Leave' }]}
        actions={
          <>
            {editable && (
              <Button asChild size="sm" variant="ghost">
                <Link href="/settings/leave">
                  <Settings2 className="size-4" aria-hidden />
                  Leave setup
                </Link>
              </Button>
            )}
            {hasQueue && (
              <Button asChild size="sm" variant="outline">
                <Link href="/staff/leave/approvals">
                  <ShieldCheck className="size-4" aria-hidden />
                  {overview && overview.pending > 0
                    ? `Decide ${overview.pending} waiting`
                    : 'Approvals'}
                </Link>
              </Button>
            )}
          </>
        }
      />

      <Suspense fallback={null}>
        <LeaveWorkspaceTabs active={tab} available={available} />
      </Suspense>

      {/* Keyed on the tab so React tears the old panel down rather than trying
          to reconcile a stat grid into a form. */}
      <div className="mt-4">
        <Suspense key={tab} fallback={<TableSkeleton />}>
          {tab === 'overview' && overview && (
            <LeaveOverviewPanel
              overview={overview}
              canDecide={canDecide}
              documents={overviewDocuments}
            />
          )}

          {tab === 'apply' && (
            <LeaveApplyTab schoolId={session.schoolId} userId={session.userId} />
          )}

          {/* Two different panels, not one with a flag: the ledger view reads
              `vw_staff_leave_balances`, which answers for the whole school, so
              a login without the key gets the definer-backed own-only panel
              instead. See `MyLeaveBalancesPanel`. */}
          {tab === 'balances' &&
            (canManage ? (
              <LeaveBalancesPanel
                schoolId={session.schoolId}
                myStaffId={me?.id ?? null}
                canEdit={editable}
              />
            ) : (
              <MyLeaveBalancesPanel />
            ))}
        </Suspense>
      </div>
    </>
  );
}

export const dynamic = 'force-dynamic';
