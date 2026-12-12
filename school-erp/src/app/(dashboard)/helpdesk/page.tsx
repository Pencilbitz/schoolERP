import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';

import { Plus } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { TableSkeleton } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { getDeskSummary } from '@/features/helpdesk/analytics';
import { DeskDashboard } from '@/features/helpdesk/components/desk-dashboard';
import { DeskTabs } from '@/features/helpdesk/components/desk-tabs';
import { TicketFilters } from '@/features/helpdesk/components/ticket-filters';
import { TicketList } from '@/features/helpdesk/components/ticket-list';
import {
  getAllCategories,
  getAssignableStaff,
  getDepartments,
  getQueues,
  getTicketStatuses,
  getTickets,
  type TicketFilters as Filters,
} from '@/features/helpdesk/queries';
import { deskTabDescription, isDeskTab, type DeskTab } from '@/features/helpdesk/tabs';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Help Desk' };

/** One value, or null. A repeated query parameter is a malformed link, not input. */
function one(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && first.length > 0 ? first : null;
}

/**
 * The whole staff desk, on one page.
 *
 * Six tabs, all in the URL, and only the active one's rows are ever queried — so
 * a clerk who lives in Unassigned is not paying for the dashboard's 5,000-row scan
 * on every visit, and every tab is a link somebody can paste into an email.
 *
 * Raising a ticket and reading one are separate ROUTES rather than a seventh tab,
 * because they are different things and not another view of the same table.
 *
 * ── What the page does NOT do ──────────────────────────────────────────────
 * It does not filter by school and it does not check who may see which ticket.
 * `tickets_select` reduces every read to what `can_see_ticket()` admits, so a
 * teacher asking for "everything" gets their own tickets and the queues they sit
 * on, and the desk manager gets the school. Re-deriving that here would be a
 * second implementation of a rule that already has one, and the two would drift.
 */
export default async function HelpDeskPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePage('helpdesk');
  const params = await searchParams;

  const requested = one(params.tab);
  const tab: DeskTab = isDeskTab(requested) ? requested : 'open';

  const editable = canEdit(session, 'helpdesk');

  /*
   * The caller's own `staff` row, for the "Mine" tab.
   *
   * Half the people who can open this page have no staff row at all — an operator
   * previewing a tenant, an administrator whose login was never linked to an
   * employee record — and for them "Mine" is honestly empty rather than wrong.
   */
  const supabase = await createClient();
  const { data: me } = await supabase
    .from('staff')
    .select('id')
    .eq('profile_id', session.userId)
    .maybeSingle();

  const filters: Filters = {
    search: one(params.q),
    status: one(params.status),
    priority: one(params.priority),
    queueId: one(params.queue),
    categoryId: one(params.category),
    assignedTo: one(params.agent),
    departmentId: one(params.department),
    raisedAs: one(params.door),
    from: one(params.from),
    to: one(params.to),
    myStaffId: me?.id ?? null,
    bucket:
      tab === 'all' || tab === 'dashboard'
        ? null
        : (tab as 'open' | 'overdue' | 'unassigned' | 'mine'),
  };

  return (
    <>
      <PageHeader
        title="Help Desk"
        description={deskTabDescription(tab)}
        breadcrumbs={[{ label: 'Help Desk' }]}
        actions={
          editable ? (
            <Button asChild size="sm">
              <Link href="/helpdesk/new">
                <Plus className="size-4" aria-hidden />
                Raise a ticket
              </Link>
            </Button>
          ) : undefined
        }
      />

      <Suspense fallback={null}>
        <DeskTabs active={tab} />
      </Suspense>

      {/* Keyed on the tab so React tears the old panel down rather than trying to
          reconcile a figure grid into a data table. */}
      <Suspense key={tab} fallback={<TableSkeleton />}>
        {tab === 'dashboard' ? (
          <DashboardPanel />
        ) : (
          <ListPanel tab={tab} filters={filters} hasStaffRow={Boolean(me)} />
        )}
      </Suspense>
    </>
  );
}

async function DashboardPanel() {
  const summary = await getDeskSummary();
  return <DeskDashboard summary={summary} />;
}

async function ListPanel({
  tab,
  filters,
  hasStaffRow,
}: {
  tab: DeskTab;
  filters: Filters;
  hasStaffRow: boolean;
}) {
  const [tickets, statuses, queues, categories, staff, departments] = await Promise.all([
    getTickets(filters),
    getTicketStatuses(),
    getQueues(),
    getAllCategories(),
    getAssignableStaff(),
    getDepartments(),
  ]);

  const empty = EMPTY_COPY[tab];

  return (
    <div className="space-y-4">
      <TicketFilters
        statuses={statuses}
        queues={queues.map((queue) => ({ id: queue.id, label: queue.label }))}
        categories={categories}
        staff={staff}
        departments={departments}
        current={{
          q: filters.search,
          status: filters.status,
          priority: filters.priority,
          queue: filters.queueId,
          category: filters.categoryId,
          agent: filters.assignedTo,
          department: filters.departmentId,
          door: filters.raisedAs,
          from: filters.from,
          to: filters.to,
        }}
      />

      {tab === 'mine' && !hasStaffRow ? (
        /*
         * Said rather than shown as an empty list. "Mine" resolves through the
         * caller's `staff` row, and a login with none — an operator, or an
         * administrator never linked to an employee record — would otherwise read
         * an empty tab as "nothing is assigned to me", which is a different and
         * wrong fact.
         */
        <p className="surface-card px-4 py-6 text-center text-sm text-muted-foreground">
          This login is not linked to a staff record, so nothing can be assigned to
          it. Use <span className="font-medium text-foreground">Everything</span> to
          see the desk.
        </p>
      ) : (
        <TicketList
          tickets={tickets}
          statuses={statuses}
          emptyTitle={empty.title}
          emptyHint={empty.hint}
        />
      )}

      {tickets.length >= 500 && (
        <p className="text-xs text-muted-foreground">
          Showing the latest 500 requests. Use the filters to find older requests.
        </p>
      )}
    </div>
  );
}

/** What an empty tab means, which is different on each one. */
const EMPTY_COPY: Record<DeskTab, { title: string; hint: string }> = {
  open: {
    title: 'Nothing is open',
    hint: 'Every ticket you can see has been finished. Try Everything to look back.',
  },
  mine: {
    title: 'Nothing is assigned to you',
    hint: 'Tickets appear here once someone assigns you one, or you pick one up.',
  },
  unassigned: {
    title: 'Everything has an owner',
    hint: 'No open ticket is sitting in a queue waiting to be picked up.',
  },
  overdue: {
    title: 'Nothing is late',
    hint: 'Every open ticket is still inside the date the school promised.',
  },
  all: {
    title: 'No tickets yet',
    hint: 'Requests from staff, families and calls logged by the office appear here.',
  },
  dashboard: { title: '', hint: '' },
};

export const dynamic = 'force-dynamic';
