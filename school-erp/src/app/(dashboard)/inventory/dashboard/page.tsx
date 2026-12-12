import {
  ArrowLeftRight,
  ClipboardList,
  IndianRupee,
  Package,
  ShoppingCart,
  Tags,
  Truck,
  Warehouse,
} from '@/components/icons';
import type { Metadata } from 'next';

import { ArrangeableDashboard, type ArrangeableWidget } from '@/components/dashboard/arrangeable';
import { BarList } from '@/components/dashboard/bar-list';
import { ChartWell, DashField, GlassPanel, StatRow } from '@/components/dashboard/glass';
import { DashHero } from '@/components/dashboard/hero';
import { Meter } from '@/components/dashboard/meter';
import { MetricTile } from '@/components/dashboard/metric-tile';
import { STATUS } from '@/components/dashboard/palette';
import { ShareBar } from '@/components/dashboard/share-bar';
import { TrendArea } from '@/components/dashboard/trend-area';
import { PageHeader } from '@/components/shared/page-header';
import { TaskCards } from '@/components/shared/task-cards';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { getDashboardLayout } from '@/features/dashboard/layout';
import {
  loadInventoryDashboardAnalytics,
  WINDOW_DAYS,
} from '@/features/inventory/dashboard-analytics';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency, formatNumber, titleCase } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { InventoryDashboard } from '@/types/database';

export const metadata: Metadata = { title: 'Inventory dashboard' };

/**
 * What is on the shelves, what is moving, and what is worth chasing.
 *
 * The valuation is opening stock adjusted by every ledger event since — the
 * `inventory_stock_transactions` rows the GRN, transfer and adjustment paths
 * write. This page used to end on a panel promising movements "once Procurement
 * and Transactions land". Both landed; the promise outlived them, and an empty
 * box is a worse answer than the ledger itself.
 *
 * ── Events, not quantities ──────────────────────────────────────────────────
 * The movement charts count *events*, not units. Five hundred sheets of paper
 * and five laptops are both "5" in their own units, and one line summing them
 * would be arithmetic on incompatible things. Money is left to the valuation,
 * which prices each line against its own rate.
 *
 * A reorder level of zero is treated as "no level set" rather than as a level of
 * zero. It is the column's default left alone, and reading it literally would
 * report the entire catalogue as being at its reorder point.
 */
export default async function InventoryDashboardPage() {
  await requirePage('inventory');
  const supabase = await createClient();

  const [{ data }, analytics, layout] = await Promise.all([
    supabase.rpc('inventory_dashboard'),
    loadInventoryDashboardAnalytics(),
    getDashboardLayout('inventory'),
  ]);

  const stats = data as InventoryDashboard | null;

  const value = stats?.stock_value ?? 0;
  const low = stats?.low_stock ?? 0;
  const out = stats?.out_of_stock ?? 0;
  const mapped = stats?.mapped ?? 0;
  const waiting = analytics.queues.reduce((sum, queue) => sum + queue.n, 0);

  const nothing = (title: string, description: string, icon = Package) => (
    <EmptyState icon={icon} title={title} description={description} className="py-8" />
  );

  /*
   * ── Why the spans are what they are ─────────────────────────────────────
   *
   * The grid is twelve columns and a row that does not add up to twelve leaves
   * the remainder as bare page, which reads as a panel that failed to load
   * rather than as a design. One row did not.
   *
   * These are the DEFAULT arrangement — the one every school sees until
   * somebody resizes a panel — so they are the ones that have to tile. The
   * `defaultHidden` panels are excluded from the sum on purpose: they are off
   * until a reader turns one on, and a reader who does has the resize control
   * right there on its header.
   *
   * If you add a widget, add its span to the row it lands in and check the
   * total. The rows, in order: 3·3·3·3 / 3·3·3·3 / 8·4 / 8·4 / 6·6 / 6·6 / 12.
   */
  const widgets: ArrangeableWidget[] = [
    /* ---- The figures ---------------------------------------------------- */

    {
      id: 'items',
      title: 'Items in the catalogue',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={0}
          label="Items in the catalogue"
          value={formatNumber(stats?.items ?? 0)}
          icon={Package}
          tone="primary"
          href="/inventory/items"
          hint={`${formatNumber(stats?.categories ?? 0)} categories in use`}
        />
      ),
    },
    {
      id: 'stores',
      title: 'Stores',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={1}
          label="Stores"
          value={formatNumber(stats?.stores ?? 0)}
          icon={Warehouse}
          tone="info"
          href="/inventory/stores"
          hint={`${formatNumber(mapped)} item–store lines mapped`}
        />
      ),
    },
    {
      id: 'low',
      title: 'At or below reorder level',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={2}
          label="At or below reorder level"
          value={formatNumber(low)}
          icon={Tags}
          tone={low > 0 ? 'destructive' : 'success'}
          href="/inventory/opening-stock"
          hint={
            low > 0 ? `${formatNumber(out)} of them have nothing left` : 'Nothing needs ordering'
          }
        />
      ),
    },
    {
      id: 'on-order',
      title: 'Committed on order',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={3}
          label="Committed on order"
          value={formatCurrency(analytics.onOrder)}
          icon={ShoppingCart}
          tone={analytics.onOrder > 0 ? 'warning' : 'neutral'}
          href="/inventory/purchase-orders"
          hint={
            analytics.onOrder > 0
              ? `${formatNumber((analytics.orders.approved?.n ?? 0) + (analytics.orders.in_progress?.n ?? 0))} orders placed and not yet received`
              : 'Nothing is on order with a supplier'
          }
        />
      ),
    },
    {
      id: 'movements',
      title: 'Movements recorded',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={4}
          label="Movements recorded"
          value={formatNumber(analytics.events.total)}
          icon={ArrowLeftRight}
          tone="success"
          href="/inventory/transactions"
          trend={analytics.flow.slice(-14).map((day) => day.inward + day.outward)}
          hint={`In the last ${WINDOW_DAYS} days · ${formatNumber(analytics.events.inward)} in, ${formatNumber(analytics.events.outward)} out`}
        />
      ),
    },
    {
      id: 'waiting',
      title: 'Waiting on a decision',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={5}
          label="Waiting on a decision"
          value={formatNumber(waiting)}
          icon={ClipboardList}
          tone={waiting > 0 ? 'warning' : 'success'}
          href="/inventory/purchase-request"
          hint={
            waiting > 0
              ? 'Requests, orders, GRNs, issues and transfers together'
              : 'Every queue is clear'
          }
        />
      ),
    },
    {
      id: 'transfers',
      title: 'Transfers in flight',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={6}
          label="Transfers in flight"
          value={formatNumber(
            (analytics.transfers.pending ?? 0) +
              (analytics.transfers.approved ?? 0) +
              (analytics.transfers.in_transit ?? 0),
          )}
          icon={Truck}
          tone={(analytics.transfers.in_transit ?? 0) > 0 ? 'warning' : 'neutral'}
          href="/inventory/item-transfer"
          hint={
            (analytics.transfers.in_transit ?? 0) > 0
              ? `${formatNumber(analytics.transfers.in_transit ?? 0)} have left one store and not arrived`
              : 'Nothing is between two stores'
          }
        />
      ),
    },
    {
      id: 'no-level',
      title: 'Lines with no reorder level',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={7}
          label="Lines with no reorder level"
          value={formatNumber(stats?.no_reorder_level ?? 0)}
          icon={ClipboardList}
          tone={(stats?.no_reorder_level ?? 0) > 0 ? 'warning' : 'success'}
          href="/inventory/item-store-mapping"
          hint={
            (stats?.no_reorder_level ?? 0) > 0
              ? 'These can never warn you that they are low'
              : 'Every line can raise a warning'
          }
        />
      ),
    },

    /* ---- The charts ----------------------------------------------------- */

    {
      id: 'flow',
      title: 'Stock movement',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="Stock movement"
          description={`Ledger events per day across the last ${WINDOW_DAYS} days. Counted as events, not units — the ledger holds paper beside laptops.`}
          tone="success"
          more={{ href: '/inventory/transactions', label: 'Transaction log' }}
        >
          {analytics.events.total > 0 ? (
            <div className="space-y-3">
              <ChartWell label="Stock in">
                <TrendArea
                  data={analytics.flow.map((day) => ({ label: day.label, value: day.inward }))}
                  format="number"
                  measure="Inward movements"
                  height={150}
                />
              </ChartWell>
              <ChartWell label="Stock out">
                <TrendArea
                  data={analytics.flow.map((day) => ({ label: day.label, value: day.outward }))}
                  format="number"
                  measure="Outward movements"
                  height={150}
                />
              </ChartWell>
            </div>
          ) : (
            nothing(
              'Nothing has moved yet',
              'Receive a GRN, issue stock or record a transfer and both lines start here.',
              ArrowLeftRight,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'queues',
      title: 'What is waiting',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="What is waiting"
          description="Each of these is someone who cannot continue until a decision is made."
          tone="warning"
          more={{ href: '/inventory/purchase-orders', label: 'Purchase orders' }}
        >
          {/* Every queue counts the same thing — a decision somebody is
              waiting on — so they belong on one baseline, ranked. Which queue
              is longest is the question a storekeeper opens this panel with,
              and a column of figures makes them find it by eye. */}
          <BarList
            data={[...analytics.queues]
              .sort((a, b) => b.n - a.n)
              .map((queue) => ({
                label: queue.label,
                hint: queue.hint,
                value: queue.n,
                href: queue.href,
              }))}
            format={formatNumber}
            measure="Decisions waiting on somebody"
            slot={STATUS.warning}
          />
        </GlassPanel>
      ),
    },
    {
      id: 'low-table',
      title: 'Low stock',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="Low stock"
          description="Items farthest below their reorder level appear first."
          tone="destructive"
          more={{ href: '/inventory/opening-stock', label: 'Review opening stock' }}
        >
          {stats?.low_stock_rows.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">Items at or below their reorder level</caption>
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th scope="col" className="pb-2 font-medium">
                      Item
                    </th>
                    <th scope="col" className="pb-2 text-right font-medium">
                      Available
                    </th>
                    <th scope="col" className="pb-2 text-right font-medium">
                      Reorder level
                    </th>
                    <th scope="col" className="pb-2 text-right font-medium">
                      Short by
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {stats.low_stock_rows.map((row, index) => (
                    <tr key={`${row.name}-${index}`}>
                      <td className="py-2 pr-2">
                        <p className="font-medium">{row.name}</p>
                        <p className="text-xs text-muted-foreground">{row.hint}</p>
                      </td>
                      <td className="py-2 pr-2 text-right">
                        <Badge variant={row.value <= 0 ? 'destructive' : 'outline'}>
                          {formatNumber(row.value)}
                        </Badge>
                      </td>
                      <td className="py-2 pr-2 text-right text-muted-foreground">
                        {formatNumber(row.level)}
                      </td>
                      <td className="py-2 text-right font-medium">
                        {formatNumber(Math.max(0, row.level - row.value))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {low > stats.low_stock_rows.length && (
                <p className="pt-2 text-xs text-muted-foreground">
                  +{formatNumber(low - stats.low_stock_rows.length)} more at or below their level.
                </p>
              )}
            </div>
          ) : (
            nothing(
              'Nothing is low',
              'Every line with a reorder level is currently above it.',
              Tags,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'why',
      title: 'What moved the stock',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="What moved the stock"
          description={`Every ledger event of the last ${WINDOW_DAYS} days, by what caused it.`}
          tone="info"
          more={{ href: '/inventory/adjustments', label: 'Adjustment register' }}
        >
          {Object.keys(analytics.byType).length > 0 ? (
            <ShareBar
              data={Object.entries(analytics.byType).map(([type, n]) => ({
                name: titleCase(type.replace(/_/g, ' ')),
                value: n,
              }))}
              format="number"
              measure="movements"
            />
          ) : (
            nothing(
              'No movement recorded',
              'GRNs, transfers and adjustments all write to the same ledger.',
              ArrowLeftRight,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'by-category',
      title: 'Stock value by category',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Stock value by category"
          description="Share of the total across active categories."
          tone="warning"
          more={{ href: '/inventory/categories', label: 'Category master' }}
        >
          {stats?.value_by_category.length ? (
            <ShareBar data={stats.value_by_category} format="currency" measure="stock value" />
          ) : (
            nothing(
              'No stock recorded yet',
              'Set opening quantity and rate on Item–Store Mapping to see the breakdown here.',
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'top-items',
      title: 'Most valuable items',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Most valuable items"
          description="Summed across every store that holds them."
          tone="primary"
          more={{ href: '/inventory/items', label: 'Item master' }}
        >
          {stats?.top_items.length ? (
            <BarList
              data={stats.top_items.map((row) => ({
                label: row.name,
                value: row.value,
                hint: row.hint,
              }))}
              format={formatCurrency}
              measure="Stock value by item"
            />
          ) : (
            nothing('Nothing valued yet', 'An item is valued once it has a quantity and a rate.')
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'by-store',
      title: 'Value by store',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Value by store"
          description="Where the value of your stock is held."
          tone="info"
          more={{ href: '/inventory/stores', label: 'Store master' }}
        >
          {stats?.value_by_store.length ? (
            <BarList
              data={stats.value_by_store.map((row) => ({ label: row.name, value: row.value }))}
              format={formatCurrency}
              measure="Stock value by store"
            />
          ) : (
            nothing('No stores hold stock yet', 'Map an item to a store to give it a home.', Warehouse)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'busiest',
      title: 'Busiest stores',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Busiest stores"
          description={`Ledger events in the last ${WINDOW_DAYS} days. A store worth a lot and moving nothing is worth a look.`}
          tone="success"
          more={{ href: '/inventory/transactions', label: 'Transaction log' }}
        >
          {analytics.activeStores.length > 0 ? (
            <BarList
              data={analytics.activeStores.map((row) => ({ label: row.name, value: row.value }))}
              format={formatNumber}
              measure="Movements by store"
            />
          ) : (
            nothing(
              'No store has moved anything',
              `Nothing has been received, issued or transferred in ${WINDOW_DAYS} days.`,
              Warehouse,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'orders',
      title: 'The order book',
      span: 12,
      node: (
        <GlassPanel
          className="h-full"
          title="The order book"
          description="Purchase orders by where they have got to."
          tone="warning"
          more={{ href: '/inventory/purchase-orders', label: 'Purchase orders' }}
        >
          <div className="space-y-4">
            {analytics.onOrder > 0 && (
              <Meter
                label="Received against what was ordered"
                ratio={
                  (analytics.orders.completed?.value ?? 0) /
                  Math.max(
                    1,
                    (analytics.orders.completed?.value ?? 0) + analytics.onOrder,
                  )
                }
                caption={`${formatCurrency(analytics.onOrder)} still out with suppliers`}
              />
            )}
            <div className="space-y-0.5">
              {(
                [
                  ['draft', 'Draft'],
                  ['pending_approval', 'Awaiting approval'],
                  ['approved', 'Approved'],
                  ['in_progress', 'Partly received'],
                  ['completed', 'Completed'],
                  ['cancelled', 'Cancelled'],
                ] as const
              ).map(([status, label]) => (
                <StatRow
                  key={status}
                  label={label}
                  value={formatNumber(analytics.orders[status]?.n ?? 0)}
                  hint={
                    (analytics.orders[status]?.value ?? 0) > 0
                      ? formatCurrency(analytics.orders[status]!.value)
                      : undefined
                  }
                  href="/inventory/purchase-orders"
                />
              ))}
            </div>
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'masters',
      title: 'Masters',
      span: 6,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="Masters"
          description="What the catalogue is built from."
          tone="neutral"
        >
          <div className="space-y-0.5">
            <StatRow
              label="Categories"
              value={formatNumber(stats?.categories ?? 0)}
              href="/inventory/categories"
            />
            <StatRow label="Items" value={formatNumber(stats?.items ?? 0)} href="/inventory/items" />
            <StatRow
              label="Kits"
              value={formatNumber(stats?.kits ?? 0)}
              href="/inventory/kit-master"
            />
            <StatRow
              label="Recipes"
              value={formatNumber(stats?.recipes ?? 0)}
              href="/inventory/recipe-master"
            />
            <StatRow
              label="Item–store lines"
              value={formatNumber(mapped)}
              hint="Only a mapped line can hold stock"
              href="/inventory/item-store-mapping"
            />
          </div>
        </GlassPanel>
      ),
    },
  ];

  return (
    <DashField>
      <PageHeader
        title="Inventory"
        description="See stock value, where stock is kept, what moved and what needs reordering."
        breadcrumbs={[{ label: 'Inventory Store', href: '/inventory' }, { label: 'Dashboard' }]}
      />
      <TaskCards
        label="Inventory tasks"
        tasks={[
          { href: "/inventory/opening-stock", title: "Opening stock", description: "Enter what each store had at the start.", icon: Warehouse, primary: true },
          { href: "/inventory/items", title: "Stock items", description: "Find or add items in the Item Master.", icon: Package },
        ]}
      />

      <DashHero
        label="Stock on hand"
        value={formatCurrency(value)}
        icon={IndianRupee}
        tone="warning"
        caption={
          mapped === 0
            ? 'Open Item–Store Mapping. Put each item in its store. Enter how many you started with and the price per item. You can then see what the stock is worth.'
            : `Across ${formatNumber(mapped)} item–store lines in ${formatNumber(stats?.stores ?? 0)} stores, moved by ${formatNumber(analytics.events.total)} ledger events in the last ${WINDOW_DAYS} days.`
        }
        facts={[
          { label: 'Active items', value: formatNumber(stats?.items ?? 0) },
          { label: 'Stores', value: formatNumber(stats?.stores ?? 0) },
          { label: 'At or below reorder', value: formatNumber(low) },
          { label: 'On order', value: formatCurrency(analytics.onOrder) },
        ]}
      />

      {analytics.capped && (
        <GlassPanel tone="warning">
          <p className="pt-4 text-sm text-muted-foreground">
            More than 4,000 stock movements were recorded in the last {WINDOW_DAYS} days. The
            movement charts are built from the most recent of them, so they are a floor rather than
            a total.
          </p>
        </GlassPanel>
      )}

      <ArrangeableDashboard storageKey="inventory" widgets={widgets} saved={layout} />
    </DashField>
  );
}
