import type { Metadata } from 'next';
import Link from 'next/link';
import { Settings2 } from '@/components/icon-set';

import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/shared/states';
import { loadPricingWorkspace } from '@/features/transport/fee-pricing-actions';
import { listPricingRuns } from '@/features/transport/fee-pricing-history';
import { PricingHistory } from '@/features/transport/fee-pricing-history-panel';
import { FeePricingPanel } from '@/features/transport/fee-pricing-panel';
import { isTransportFeeTab } from '@/features/transport/fee-tabs';
import { TransportFeeTabs } from '@/features/transport/fee-tabs-strip';
import { inTransportYear } from '@/features/transport/year-scope';
import { requirePage } from '@/lib/auth/session';
import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';
import { SlabsManager } from './slabs-manager';

export const metadata: Metadata = { title: 'Transport Fee' };

/**
 * Three tabs, three queries, one at a time.
 *
 * The stop grid, the bulk sheet and the upload log need entirely different
 * data — routes and stops, the whole priced cross-product, and an archive
 * listing. Loading all three on every visit would make the common tab pay for
 * the two nobody opened, so the tab is read first and only its own data is
 * fetched. That is also why the tab is a URL rather than client state.
 */
export default async function TransportFeesPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const session = await requirePage('transport');
  const { tab: raw } = await searchParams;
  const tab = isTransportFeeTab(raw) ? raw : 'stops';
  const canEdit = session.role !== 'staff';

  const header = (
    <PageHeader
      title="Transport Fee"
      description="Price every stop on every route, class by class and instalment by instalment."
      breadcrumbs={[{ label: 'Transport Yard', href: '/transport' }, { label: 'Transport Fee' }]}
      actions={
        <Button variant="outline" size="sm" asChild>
          <Link href="/transport/fees/settings">
            <Settings2 className="size-3.5" /> Fee Settings
          </Link>
        </Button>
      }
    />
  );

  if (tab === 'history') {
    const runs = await listPricingRuns();
    return (
      <>
        {header}
        <TransportFeeTabs active={tab} counts={{ history: runs.length }} />
        <PricingHistory runs={runs} />
      </>
    );
  }

  if (tab === 'bulk') {
    const workspace = await loadPricingWorkspace();
    return (
      <>
        {header}
        <TransportFeeTabs active={tab} />
        {workspace.ok && workspace.data ? (
          <FeePricingPanel workspace={workspace.data} canEdit={canEdit} />
        ) : (
          <ErrorState
            title="The routes could not be read"
            description={workspace.ok ? undefined : workspace.error}
          />
        )}
      </>
    );
  }

  // Routes and their stops are all the stop grid prices against. The old query
  // also pulled fee slabs and optional fee heads; nothing on the page read
  // them, and two of the three joins were the slowest part of the load.
  const supabase = await createClient();
  const yearId = (await getAcademicYear()).selected?.id ?? null;

  const { data: routes } = await inTransportYear(
    supabase.from('transport_routes').select('id, name, code').eq('is_active', true),
    yearId,
  ).order('name');

  /*
   * The stops of THIS year's routes — 0551.
   *
   * `transport_stops` carries no year of its own; it hangs off a route and the
   * route's year reaches it. So the stop read is narrowed by the routes just
   * fetched rather than by a column, and a school with no routes this year gets
   * no stops rather than every stop it has ever had.
   */
  const routeIds = (routes ?? []).map((row) => row.id);
  const { data: stops } = routeIds.length
    ? await supabase
        .from('transport_stops')
        .select('id, route_id, name, sequence_no, fee_type_id')
        .in('route_id', routeIds)
        .eq('is_active', true)
        .order('sequence_no')
    : { data: [] };

  return (
    <>
      {header}
      <TransportFeeTabs active={tab} />
      <SlabsManager routes={routes ?? []} stops={stops ?? []} canEdit={canEdit} />
    </>
  );
}
