import {
  ClipboardList,
  ListTree,
  Package,
  PackageCheck,
  Tags,
  Warehouse,
} from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { MenuGrid, type MenuItem } from '@/components/shared/menu-grid';
import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { EmptyState } from '@/components/shared/states';
import { joinLedgerRows } from '@/features/inventory/ledger-data';
import { StockByCategoryChart, type CategoryShare } from '@/features/inventory/stock-by-category-chart';
import { StockLedgerTable } from '@/features/inventory/stock-ledger-table';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency, formatNumber } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Inventory Store' };

interface LowStockRow {
  itemName: string;
  itemCode: string;
  storeName: string;
  qty: number;
  level: number;
}

const MASTERS: MenuItem[] = [
  {
    href: '/inventory/categories',
    title: 'Categories',
    description: 'Consumable, non-consumable, fixed asset or perishable.',
    icon: Tags,
    tone: 'primary',
  },
  {
    href: '/inventory/sub-categories',
    title: 'Sub-Categories',
    description: 'A second level under each category, with reorder defaults.',
    icon: ListTree,
    tone: 'info',
  },
  {
    href: '/inventory/items',
    title: 'Item Master',
    description: 'Every stockable, trackable thing the school buys or issues.',
    icon: Package,
    tone: 'success',
  },
  {
    href: '/inventory/kit-master',
    title: 'Kit Master',
    description: 'Bundle items issued together and cost them as one unit.',
    icon: PackageCheck,
    tone: 'warning',
  },
  {
    href: '/inventory/stores',
    title: 'Store Master',
    description: 'Where stock is kept, such as Main Store, Kitchen Store and Lab Store.',
    icon: Warehouse,
    tone: 'warning',
  },
  {
    href: '/inventory/item-store-mapping',
    title: 'Item–Store Mapping',
    description: 'Map items to the stores that stock them.',
    icon: ClipboardList,
    tone: 'info',
  },
  {
    href: '/inventory/opening-stock',
    title: 'Opening Stock',
    description: 'Review and adjust the opening quantities and rates already mapped.',
    icon: ClipboardList,
    tone: 'neutral',
  },
];

/**
 * The Inventory landing page.
 *
 * "Current stock" here is `inventory_current_stock` — opening quantity plus
 * every Item Transfer / Inventory Adjustment since (0074) — not the raw
 * opening figure, so a transfer made five minutes ago already shows up in the
 * KPI row and the low-stock list.
 *
 * The sidebar's own Inventory menu is deliberately flat (Transactions, Item
 * Transfer, …) and carries no row for Categories, Items, Stores or the other
 * masters — those live here instead, as the quick-links section at the
 * bottom, and in Settings → Inventory.
 */
export default async function InventoryPage() {
  await requirePage('inventory');
  const supabase = await createClient();

  const [
    { data: categories },
    { data: items },
    { data: stores },
    { data: stock },
    { data: recentTransactions },
    { data: actors },
  ] = await Promise.all([
    supabase.from('inventory_categories').select('id, name').eq('is_active', true),
    supabase.from('inventory_items').select('id, code, name, category_id, reorder_level').eq('is_active', true),
    supabase.from('inventory_stores').select('id, code, name').eq('is_active', true),
    supabase.from('inventory_current_stock').select('item_id, store_id, quantity, opening_rate, reorder_level'),
    supabase
      .from('inventory_stock_transactions')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(6),
    supabase.from('profiles').select('id, full_name'),
  ]);

  const itemById = new Map((items ?? []).map((i) => [i.id, i]));
  const storeById = new Map((stores ?? []).map((s) => [s.id, s]));
  const categoryById = new Map((categories ?? []).map((c) => [c.id, c]));

  const stockValue = (stock ?? []).reduce((sum, row) => sum + Number(row.quantity) * Number(row.opening_rate), 0);

  const categoryValue = new Map<string, number>();
  for (const row of stock ?? []) {
    const item = itemById.get(row.item_id);
    if (!item) continue;
    const value = Number(row.quantity) * Number(row.opening_rate);
    categoryValue.set(item.category_id, (categoryValue.get(item.category_id) ?? 0) + value);
  }
  const chartData: CategoryShare[] = [...categoryValue.entries()].map(([categoryId, value]) => ({
    name: categoryById.get(categoryId)?.name ?? 'Uncategorised',
    value,
  }));

  const lowStock: LowStockRow[] = [];
  /*
   * How many mappings could have raised a warning at all. An empty low-stock
   * list means "everything is above its level" only if something HAS a level;
   * otherwise it means nothing here can ever warn, which is the opposite of
   * reassuring and the thing the reader needs told.
   */
  let couldWarn = 0;
  for (const row of stock ?? []) {
    const item = itemById.get(row.item_id);
    const store = storeById.get(row.store_id);
    if (!item || !store) continue;

    const level = row.reorder_level ?? item.reorder_level;
    if (level === null || level <= 0) continue;
    couldWarn += 1;
    const qty = Number(row.quantity);
    if (qty > level) continue;

    lowStock.push({ itemName: item.name, itemCode: item.code, storeName: store.name, qty, level });
  }
  lowStock.sort((a, b) => a.qty - a.level - (b.qty - b.level));
  const lowStockPreview = lowStock.slice(0, 8);

  const ledgerRows = joinLedgerRows(recentTransactions ?? [], items ?? [], stores ?? [], actors ?? []);

  return (
    <>
      <PageHeader
        title="Inventory Store"
        description="Set up stock items and stores. Record moves and changes to stock counts here."
      />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard index={0} label="Total items" value={formatNumber(items?.length ?? 0)} icon={Package} tone="primary" />
        <StatCard index={1} label="Total stores" value={formatNumber(stores?.length ?? 0)} icon={Warehouse} tone="info" />
        <StatCard
          index={2}
          label="Low stock items"
          value={formatNumber(lowStock.length)}
          icon={Tags}
          tone={lowStock.length > 0 ? 'destructive' : 'success'}
          hint={lowStock.length > 0 ? 'At or below reorder level' : 'Nothing below reorder level'}
        />
        <StatCard index={3} label="Stock value" value={formatCurrency(stockValue)} icon={ClipboardList} tone="warning" />
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Stock by category</CardTitle>
            <CardDescription>Share of current stock value across active categories.</CardDescription>
          </CardHeader>
          <CardContent>
            {chartData.length === 0 ? (
              <EmptyState
                title="No stock recorded yet"
                description="Set opening quantity and rate on Item–Store Mapping to see the breakdown here."
                className="py-8"
              />
            ) : (
              <StockByCategoryChart data={chartData} />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Low stock items</CardTitle>
            <CardDescription>At or below their reorder level, most critical first.</CardDescription>
          </CardHeader>
          <CardContent>
            {lowStockPreview.length === 0 ? (
              <EmptyState
                title={couldWarn > 0 ? 'Nothing is low' : 'Nothing can warn you yet'}
                description={
                  couldWarn > 0
                    ? 'Every mapping with a reorder level is currently above it.'
                    : 'Set a reorder level for an item at its store to get a low-stock warning.'
                }
                className="py-8"
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted-foreground">
                      <th className="pb-2 font-medium">Item</th>
                      <th className="pb-2 font-medium">Store</th>
                      <th className="pb-2 text-right font-medium">Available</th>
                      <th className="pb-2 text-right font-medium">Reorder level</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {lowStockPreview.map((row, index) => (
                      <tr key={`${row.itemCode}-${row.storeName}-${index}`}>
                        <td className="py-2 pr-2">
                          <p className="font-medium">{row.itemName}</p>
                          <p className="text-xs text-muted-foreground">{row.itemCode}</p>
                        </td>
                        <td className="py-2 pr-2 text-muted-foreground">{row.storeName}</td>
                        <td className="py-2 pr-2 text-right tabular-nums">
                          <Badge variant={row.qty <= 0 ? 'destructive' : 'outline'}>{row.qty}</Badge>
                        </td>
                        <td className="py-2 text-right tabular-nums text-muted-foreground">{row.level}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {lowStock.length > lowStockPreview.length && (
                  <p className="pt-2 text-xs text-muted-foreground">
                    +{lowStock.length - lowStockPreview.length} more.{' '}
                    <Link href="/inventory/opening-stock" className="text-primary-strong hover:underline">
                      Review opening stock
                    </Link>
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recent transactions</CardTitle>
          <CardDescription>The latest transfers and adjustments across every store.</CardDescription>
        </CardHeader>
        <CardContent>
          {ledgerRows.length === 0 ? (
            <EmptyState
              title="Nothing to show yet"
              description="Use Item Transfer or Inventory Adjustments to record the first stock movement."
              className="py-10"
            />
          ) : (
            <>
              <StockLedgerTable rows={ledgerRows} />
              <p className="pt-3 text-xs text-muted-foreground">
                <Link href="/inventory/transactions" className="text-primary-strong hover:underline">
                  View all transactions
                </Link>
              </p>
            </>
          )}
        </CardContent>
      </Card>

      <section className="space-y-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight">Masters & setup</h2>
          <p className="text-sm text-muted-foreground">
            Categories, items, stores and the rest of the Day 1 setup — also in{' '}
            <Link href="/settings/inventory" className="text-primary-strong hover:underline">
              Settings → Inventory
            </Link>
            .
          </p>
        </div>
        <MenuGrid items={MASTERS} />
      </section>
    </>
  );
}
