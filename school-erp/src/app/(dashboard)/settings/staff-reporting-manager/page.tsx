import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';

import { Network, TriangleAlert, Users, UserRoundX } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { TableSkeleton } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { ReportingBulkPanel } from '@/features/staff/reporting/bulk-panel';
import { ReportingIndividualPanel } from '@/features/staff/reporting/individual-panel';
import { getReportingRoster } from '@/features/staff/reporting/queries';
import { ReportingTabs } from '@/features/staff/reporting/reporting-tabs';
import {
  isReportingTab,
  REPORTING_DESCRIPTIONS,
  type ReportingTab,
} from '@/features/staff/reporting/schema';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Reporting managers' };

/** One value, or null. A repeated query parameter is a malformed link, not input. */
function one(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && first.length > 0 ? first : null;
}

/**
 * Who reports to whom — the setting, rather than a field on a form.
 *
 * `staff.reporting_head_id` has existed since 0092 and until now the only way
 * to write it was to open one employee's record, scroll to Reporting head, and
 * save the whole form. That is a fine way to fix one line and an impossible way
 * to set up a school: the column is what leave approval walks up (a policy with
 * `requires_reporting_head_approval` routes there first), so a school that has
 * never filled it in has an approval chain that starts nowhere, and no screen
 * anywhere told them so.
 *
 * Two tabs, because the work genuinely has two shapes. Bulk is the setup and
 * the periodic repair — a department, a ticked list, a file, or every
 * department onto its own head. One by one is the exception and the question
 * behind it: not "who is her manager" but "who signs this off, and who after
 * that", which is why that tab draws the chain rather than a field.
 */
export default async function ReportingManagerSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePage('staff');
  const params = await searchParams;

  const requested = one(params.tab);
  const tab: ReportingTab = isReportingTab(requested) ? requested : 'bulk';

  const editable = canEdit({ role: session.role, permissions: session.permissions }, 'staff');

  const supabase = await createClient();
  const roster = await getReportingRoster(supabase);

  const mapped = roster.people.filter((person) => person.headId).length;
  const unmapped = roster.people.length - mapped;
  const managers = roster.people.filter((person) => person.directReports > 0).length;
  const attention = roster.people.filter((person) => person.headInactive || person.inLoop).length;

  return (
    <>
      <PageHeader
        title="Reporting managers"
        description={REPORTING_DESCRIPTIONS[tab]}
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Reporting managers' },
        ]}
        actions={
          <Button asChild size="sm" variant="outline">
            <Link href="/settings/departments">
              <Network className="size-4" aria-hidden />
              Departments
            </Link>
          </Button>
        }
      />

      {/* What the school's reporting structure currently amounts to. Four
          numbers rather than a paragraph: each one is something somebody
          checks before changing anything. */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        <StatCard
          index={0}
          label="Mapped"
          value={`${mapped}/${roster.people.length}`}
          hint={unmapped === 0 ? 'Everybody reports to somebody' : 'Active staff'}
          icon={Users}
          tone={unmapped > 0 ? 'warning' : 'success'}
        />
        <StatCard
          index={1}
          label="No manager"
          value={unmapped}
          hint={unmapped === 0 ? 'Nothing to fill in' : 'Approvals have nowhere to go'}
          icon={UserRoundX}
          tone={unmapped > 0 ? 'destructive' : 'neutral'}
        />
        <StatCard
          index={2}
          label="Managers"
          value={managers}
          hint="With at least one direct report"
          icon={Network}
          tone="info"
        />
        <StatCard
          index={3}
          label="Needs attention"
          value={attention}
          hint={attention > 0 ? 'A manager who has left, or a circular chain' : 'No broken chains'}
          icon={TriangleAlert}
          tone={attention > 0 ? 'warning' : 'neutral'}
        />
      </div>

      <div className="mt-4">
        <Suspense fallback={null}>
          <ReportingTabs active={tab} unmapped={unmapped} />
        </Suspense>
      </div>

      {/* Keyed on the tab so React tears the old panel down rather than trying
          to reconcile a two-pane layout into a data table. */}
      <div className="mt-4">
        <Suspense key={tab} fallback={<TableSkeleton />}>
          {tab === 'individual' ? (
            <ReportingIndividualPanel roster={roster} canEdit={editable} />
          ) : (
            <ReportingBulkPanel roster={roster} canEdit={editable} />
          )}
        </Suspense>
      </div>
    </>
  );
}

export const dynamic = 'force-dynamic';
