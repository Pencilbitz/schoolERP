import { Boxes, Landmark, PackageOpen, Receipt, ShoppingCart } from '@/components/icon-set';
import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { reportIndexTotal, type ReportIndexGroup } from '@/components/shared/report-index';
import { Badge } from '@/components/ui/badge';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { SummaryCards } from './summary-cards';
import { ReportList } from './report-list';

export const metadata: Metadata = { title: 'Inventory Reports' };

export default async function InventoryReportsHub() {
  await requirePage('inventory');
  const supabase = await createClient();

  // Fetch quick summary stats from existing tables.
  const [
    resItems,
    resLowStock,
    resTransfers,
    resCurrentStock
  ] = await Promise.all([
    supabase.from('inventory_items').select('*', { count: 'exact', head: true }).eq('is_active', true),
    supabase.from('inventory_items').select('*', { count: 'exact', head: true }).not('min_stock', 'is', null),
    supabase.from('inventory_transfers').select('*', { count: 'exact', head: true }).gte('created_at', new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString()),
    supabase.from('inventory_current_stock').select('quantity, opening_rate')
  ]);

  const totalItems = resItems.count || 0;
  const lowStockItems = resLowStock.count || 0;
  const transfers = resTransfers.data || [];
  const currentStock = Array.isArray(resCurrentStock.data) ? resCurrentStock.data : [];

  const stockValue = currentStock?.reduce((acc, row) => acc + (row.quantity * row.opening_rate), 0) || 0;

  /**
   * The report shelves.
   *
   * ── Why every description was rewritten ───────────────────────────────────
   * All seven purchase reports carried the IDENTICAL sentence — "Reports on item
   * purchases, returns, direct purchases, orders, taxes and requisitions. You
   * can check every purchase the school has made." — as did all four stock
   * reports, and both asset ones. A description repeated across a shelf tells
   * the reader nothing about which card to press; it is the shelf's blurb
   * written out once per card. Each now says what its own report answers, and
   * the shelf says the thing they have in common.
   *
   * `shape` is the sketch on the card: what the output comes out AS, read before
   * the title is.
   */
  const GROUPS: ReportIndexGroup[] = [
    {
      key: 'purchase',
      title: 'Purchases',
      blurb: 'What the school bought, from whom, and what the tax on it was.',
      tone: 'primary',
      icon: ShoppingCart,
      reports: [
        {
          id: 'purchase-report',
          href: '/inventory/reports/purchase-report',
          title: 'Purchase Report',
          description: 'Every purchase bill, with its supplier, store, totals and payment status.',
          shape: 'receipts',
          source: 'inventory_purchase_bills',
        },
        {
          id: 'item-purchase',
          href: '/inventory/reports/item-purchase',
          title: 'Item Purchase Report',
          description: 'The same purchases broken down to one line per item, with rate and tax.',
          shape: 'sheet',
          source: 'inventory_purchase_bill_items',
        },
        {
          id: 'purchase-order',
          href: '/inventory/reports/purchase-order',
          title: 'Purchase Order Report',
          description: 'Orders placed, what was expected when, and which are still open.',
          shape: 'rows',
          source: 'inventory_purchase_orders',
        },
        {
          id: 'purchase-return',
          href: '/inventory/reports/purchase-return',
          title: 'Purchase Return Report',
          description: 'What went back to the supplier, why, and what it was worth.',
          shape: 'voided',
          source: 'inventory_purchase_returns',
        },
        {
          id: 'purchase-tax',
          href: '/inventory/reports/purchase-tax',
          title: 'Purchase Tax Report',
          description: 'Taxable value and CGST, SGST and IGST per bill, for the return.',
          shape: 'sheet',
          source: 'inventory_purchase_bills',
        },
        {
          id: 'requisition',
          href: '/inventory/reports/requisition',
          title: 'Stock Request Report',
          description: 'What departments asked for, who approved it, and how much.',
          shape: 'checklist',
          source: 'inventory_requisitions',
        },
        {
          id: 'supplier',
          href: '/inventory/reports/supplier',
          title: 'Supplier Report',
          description: 'Every supplier with what has been bought from them and when.',
          shape: 'people',
          source: 'inventory_suppliers',
        },
      ],
    },
    {
      key: 'stock',
      title: 'Stock',
      blurb: 'What is in store, what is short, and what has moved.',
      tone: 'info',
      icon: Boxes,
      reports: [
        {
          id: 'stock-status',
          href: '/inventory/reports/stock-status',
          title: 'Stock Status Report',
          description: 'Quantity on hand per item and store, against its minimum level.',
          shape: 'capacity',
          source: 'inventory_current_stock',
        },
        {
          id: 'under-excess-stock',
          href: '/inventory/reports/under-excess-stock',
          title: 'Understock & Excess Stock',
          description: 'Only the items outside their band — below the minimum or above the maximum.',
          shape: 'bars',
          source: 'inventory_current_stock vs inventory_items',
        },
        {
          id: 'item-transfer',
          href: '/inventory/reports/item-transfer',
          title: 'Item Transfer Report',
          description: 'Stock moved between stores, with who sent it and who received it.',
          shape: 'timeline',
          source: 'inventory_transfers',
        },
        {
          id: 'stock-audit',
          href: '/inventory/reports/stock-audit',
          title: 'Stock Audit Report',
          description: 'Counted against expected, and the difference each audit found.',
          shape: 'log',
          source: 'inventory_stock_audits',
        },
      ],
    },
    {
      key: 'issues',
      title: 'Issues and sales',
      blurb: 'What left the store, to whom, and for how much.',
      tone: 'success',
      icon: PackageOpen,
      reports: [
        {
          id: 'issue-report',
          href: '/inventory/reports/issue-report',
          title: 'Issue Report',
          description: 'Items issued out of store, to which department or person.',
          shape: 'rows',
          source: 'inventory_issues',
        },
        {
          id: 'item-sales',
          href: '/inventory/reports/item-sales',
          title: 'Item Sales Report',
          description: 'Items sold, the quantity and the money taken.',
          shape: 'daybars',
          source: 'inventory_sales',
        },
      ],
    },
    {
      key: 'assets',
      title: 'Fixed assets',
      blurb: 'What the school owns, where it is, and what it cost.',
      tone: 'warning',
      icon: Landmark,
      reports: [
        {
          id: 'fixed-assets-register',
          href: '/inventory/fixed-assets',
          title: 'Fixed Assets Register',
          description: 'Every asset with its code, custodian, location and purchase price.',
          shape: 'sheet',
          source: 'fixed_assets',
          external: true,
        },
      ],
    },
    {
      key: 'tax',
      title: 'Tax and compliance',
      blurb: 'The summaries a return is filed from.',
      tone: 'neutral',
      icon: Receipt,
      reports: [
        {
          id: 'hsn-sac-summary',
          href: '/inventory/reports/hsn-sac-summary',
          title: 'HSN/SAC Summary',
          description: 'Taxable value and tax per HSN or SAC code, in the shape GSTR-1 wants.',
          shape: 'sheet',
          source: 'purchase bill items, grouped by code',
        },
      ],
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory Reports"
        description="Pick a report below. The picture on each card shows roughly what you will get."
        breadcrumbs={[{ label: 'Inventory Store', href: '/inventory' }, { label: 'Inventory Reports' }]}
        badge={
          <Badge variant="secondary" className="tabular-nums">
            {reportIndexTotal(GROUPS)} reports
          </Badge>
        }
      />

      <ReportList
        groups={GROUPS}
        summaryCards={
          <SummaryCards
            totalItems={totalItems || 0}
            lowStockItems={lowStockItems || 0}
            stockValue={stockValue || 0}
            transfersCount={transfers?.length || 0}
          />
        }
      />
    </div>
  );
}
