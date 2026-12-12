import type { ReportConfig } from '../types';

export interface HsnSacRow {
  /**
   * 'Inward' for a purchase, 'Outward' for a sale.
   *
   * Without it the summary silently added a purchase's taxable value to a
   * sale's, so one `total_tax` mixed input credit with output liability and no
   * column let a reader tell. It is part of the row's identity, not a label:
   * the page keys its buckets by it too.
   */
  direction: string;
  /**
   * Which directions the report actually READ, keyed by direction. Carried for
   * the tiles and shown by nothing.
   *
   * A side the Transaction Type filter excluded produces no rows, so its two
   * tiles would otherwise read ₹0.00 — indistinguishable from a quarter in
   * which the school bought nothing. This is a fact about the report rather
   * than about the row, and it rides along on the row because `ReportEngine`
   * is shared with the examination reports and hands a metric nothing but the
   * data; widening it would add a surface to another module to fix a bug in
   * this one. See `covers` below and the note in the page's HSN branch.
   *
   * An object rather than a string, and not only because it reads as the
   * question being asked: `ReportEngine`'s search box matches
   * `Object.values(row)` stringified, so a 'both' here would be a hidden word
   * that quietly matched every row of the table.
   */
  sides?: Record<string, boolean>;
  /**
   * The item's own HSN/SAC code, or '(no HSN/SAC code)'.
   *
   * A line whose item carries no code used to be dropped out of the total in
   * silence. All 105 items on file carry one, so nothing is recovered today,
   * but an uncoded item is one careless save away and a GST summary is the
   * worst place to discover that money went missing — so it gets a named
   * bucket, which the page's row comparator pushes below every real code.
   */
  hsn_sac: string;
  item_name: string;
  item_code: string;
  /**
   * DOCUMENTS, not lines — bills and purchase returns on the inward side,
   * sales orders and sales returns on the outward one.
   *
   * It was a per-line counter, so a bill with two lines of the same item was
   * two "transactions" and a reader checking a code against their own invoice
   * count would not have matched. The page collects the document ids per
   * bucket and counts them, which is why a bill spanning three HSN codes
   * counts once under each rather than once in total. A credit note counts as
   * a document too, so a code touched only by a return reports one
   * transaction against a negative figure rather than a blank.
   */
  total_transactions: number;
  /**
   * NET of returns, and so negative when a period's returns exceed its
   * supplies under one code.
   *
   * Every money column here is signed the same way: goods that went back are
   * accumulated negative into the same bucket, because a tax return nets a
   * code rather than listing the reversal somewhere else.
   */
  taxable_amount: number;
  cgst: number;
  sgst: number;
  igst: number;
  total_tax: number;
  grand_total: number;
}

/**
 * What a tile says about a side this report never read.
 *
 * Not '₹0.00': that is a statement about the school's ledger, and the
 * Transaction Type filter makes it a statement about the filter. Short, because
 * it sits where a figure sits.
 */
const EXCLUDED = 'Excluded';

/**
 * Whether the rows on screen come from a report that covered `direction`.
 *
 * Every row carries the same `sides`, so any of them answers; `some` rather
 * than `rows[0]` because it reads as the question being asked. With no rows at
 * all there is nothing to ask, and the tiles fall back to ₹0.00 — which is the
 * genuinely-empty case anyway. The rows handed in are the ones the reader's
 * search left, so narrowing the table narrows the tiles, which is the whole
 * point of having them.
 */
const covers = (rows: HsnSacRow[], direction: string) =>
  rows.length === 0 || rows.some((row) => row.sides?.[direction] === true);

/** One direction's share of a column, so no tile ever mixes the two. */
const sumWhere = (rows: HsnSacRow[], direction: string, pick: (row: HsnSacRow) => number) =>
  covers(rows, direction)
    ? rows.reduce((sum, row) => (row.direction === direction ? sum + pick(row) : sum), 0)
    : EXCLUDED;

/** Money, or the sentence that stands in for a side that was not read. */
const money = (value: string | number) =>
  typeof value === 'number' ? `₹${value.toFixed(2)}` : String(value);

export const hsnSacSummaryConfig: ReportConfig<HsnSacRow> = {
  id: 'hsn-sac-summary',
  title: 'HSN/SAC Summary Report',
  /**
   * Printed under the title on the paper copy, which is where a tax summary is
   * usually read from — so the one caveat a reader cannot infer from the
   * columns is stated here rather than only in a code comment.
   *
   * ── The caveat ────────────────────────────────────────────────────────────
   * The two halves take their rate from different places, because the two
   * documents record different things. A purchase bill line carries its own
   * `tax_rate`, frozen on the document the day the supplier issued it. A sales
   * line carries no rate at all — `inventory_sales_order_items` has quantity,
   * unit price and total price and nothing else — so the outward rate is read
   * from `inventory_items.tax_percent` AT REPORT TIME. The two agree on all
   * 105 items today (0 disagreements across 221 bill lines, checked
   * 2026-11-25), so the figures are consistent; but editing an item's tax rate
   * will change what this report says about an outward quarter that has
   * already been filed, and nothing in the data would show that it had. Fixing
   * that properly means stamping the rate onto the sale line, which is a schema
   * change and deliberately out of scope here.
   */
  description:
    'Tax by HSN/SAC code for inward and outward supplies, net of purchase and sales returns. ' +
    'Inward tax uses the rate frozen on the supplier bill. Outward tax uses the item master rate, ' +
    'read when the report is run, because a sale records no rate of its own — so changing an ' +
    "item's tax rate also changes what this report says about an earlier period.",
  viewName: 'inventory_items' as any, // Mapped locally in page.tsx
  /**
   * No 'All' option, because `FilterDrawer` already injects one.
   *
   * It renders `<SelectItem value="all">All {filter.label}s</SelectItem>` above
   * whatever a config supplies, so adding `{ label: 'All', value:
   * 'all_transactions' }` put two "all" entries in one dropdown — "All
   * Transaction Types" and "All" — which look like different answers to the
   * same question. The page still treats the old `all_transactions` value as
   * "both", so a bookmarked URL carrying it keeps working.
   */
  filters: [
    { id: 'date_from', label: 'From Date', type: 'date' },
    { id: 'date_to', label: 'To Date', type: 'date' },
    { id: 'transaction_type', label: 'Transaction Type', type: 'select', options: [
      { label: 'Sales (Outward)', value: 'sales' },
      { label: 'Purchases (Inward)', value: 'purchases' }
    ]},
    { id: 'category_id', label: 'Item Category', type: 'select' },
    { id: 'store_id', label: 'Store', type: 'select' },
    { id: 'item_id', label: 'Item', type: 'select', dependsOn: { field: 'category_id' } },
  ],
  columns: [
    { accessorKey: 'direction', header: 'Supply' },
    { accessorKey: 'hsn_sac', header: 'HSN/SAC Code' },
    { accessorKey: 'item_name', header: 'Item Name' },
    { accessorKey: 'item_code', header: 'Item Code' },
    { accessorKey: 'total_transactions', header: 'Transactions' },
    { accessorKey: 'taxable_amount', header: 'Taxable Amt' },
    { accessorKey: 'cgst', header: 'CGST' },
    { accessorKey: 'sgst', header: 'SGST' },
    { accessorKey: 'igst', header: 'IGST' },
    { accessorKey: 'total_tax', header: 'Total Tax' },
    { accessorKey: 'grand_total', header: 'Grand Total' }
  ],
  /**
   * Four tiles, in two pairs, and deliberately no combined one.
   *
   * These used to be 'Total Transactions', 'Taxable Amount', 'Total Tax' and
   * 'Grand Total', each summed over every row on the screen — which with the
   * Transaction Type filter left alone meant purchases and sales added
   * together. An inward taxable value plus an outward one is not a quantity
   * that exists, and a single 'Total Tax' over the two is neither the credit
   * the school can claim nor the liability it owes. Splitting them is the whole
   * point; a reader who wants the net of the two can see both and subtract,
   * which is a judgement about credit eligibility and not this report's to make.
   *
   * Both tax labels name where their rate came from, because the two halves do
   * not take it from the same place — see `description` for the full caveat.
   */
  metrics: [
    { id: 'inward_taxable', label: 'Inward Taxable', calculate: (data) => sumWhere(data, 'Inward', (r) => r.taxable_amount), format: money },
    { id: 'inward_tax', label: 'Inward Tax (Input, bill rate)', calculate: (data) => sumWhere(data, 'Inward', (r) => r.total_tax), format: money },
    { id: 'outward_taxable', label: 'Outward Taxable', calculate: (data) => sumWhere(data, 'Outward', (r) => r.taxable_amount), format: money },
    { id: 'outward_tax', label: 'Outward Tax (Output, item rate)', calculate: (data) => sumWhere(data, 'Outward', (r) => r.total_tax), format: money }
  ]
};
