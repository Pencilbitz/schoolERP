import { notFound } from 'next/navigation';
import { ReportView } from '@/features/reports/ReportView';
import { stockStatusConfig } from '@/features/reports/config/stock-status';
import { itemPurchaseConfig } from '@/features/reports/config/item-purchase';
import { underExcessStockConfig } from '@/features/reports/config/under-excess-stock';
import { itemTransferConfig } from '@/features/reports/config/item-transfer';
import { stockAuditConfig } from '@/features/reports/config/stock-audit';
import { hsnSacSummaryConfig, type HsnSacRow } from '@/features/reports/config/hsn-sac-summary';
import { issueReportConfig } from '@/features/reports/config/issue-report';
import { salesReportConfig } from '@/features/reports/config/sales-report';
import type { FilterDefinition, ReportConfig } from '@/features/reports/types';
import { requirePage } from '@/lib/auth/session';
import { SCHOOL_OFFSET } from '@/lib/school-time';
import { createClient } from '@/lib/supabase/server';
import { selectAllBuilt, selectAllIn } from '@/lib/supabase/select-all';

/**
 * Read here only for the parts that are DATA — the view to query, the filters
 * to apply, the default sort. The columns and metrics are functions and never
 * leave the server; `ReportView` resolves them on the client from the id.
 */
const REPORTS: Record<string, ReportConfig<never>> = {
  'stock-status': stockStatusConfig as unknown as ReportConfig<never>,
  'item-purchase': itemPurchaseConfig as unknown as ReportConfig<never>,
  'under-excess-stock': underExcessStockConfig as unknown as ReportConfig<never>,
  'item-transfer': itemTransferConfig as unknown as ReportConfig<never>,
  'stock-audit': stockAuditConfig as unknown as ReportConfig<never>,
  'hsn-sac-summary': hsnSacSummaryConfig as unknown as ReportConfig<never>,
  'issue-report': issueReportConfig as unknown as ReportConfig<never>,
  'sales-report': salesReportConfig as unknown as ReportConfig<never>,
  'item-sales': salesReportConfig as unknown as ReportConfig<never>, // mapping alias
};

/* -------------------------------------------------------------------------- */
/*  A day, as the school means it                                              */
/* -------------------------------------------------------------------------- */

/**
 * Midnight at the start of `date`, on the school's clock.
 *
 * ── Why a bare 'YYYY-MM-DD' will not do ───────────────────────────────────
 * The database runs in UTC (`show timezone` → UTC, checked 2026-11-25), so a
 * bare date handed to `gte` is read as midnight UTC — half past five in the
 * morning in Chennai. Someone filing for a quarter and typing 01-07-2026 lost
 * every transaction recorded between midnight and 05:30 IST on the 1st, and
 * gained the same window of the day after their To date at the other end. On a
 * tax summary that is not a rounding error: it moves money across the period
 * boundary in both directions, and the quarter it belongs to is the one the
 * school is filing.
 *
 * The same arithmetic as `features/admission/reports/queries.ts`, down to the
 * names, and the offset is imported rather than retyped — there is exactly one
 * place in this repo that decides what timezone a school keeps.
 */
const startsOn = (date: string) => `${date}T00:00:00${SCHOOL_OFFSET}`;

/**
 * Midnight at the start of the day AFTER `date`, as an EXCLUSIVE upper bound.
 *
 * The bound cannot be 23:59:59: a sale rung up at 23:59:59.4 belongs to that
 * day, and `lte('…T23:59:59')` silently drops it. This is the rule `dayRange`
 * in `lib/school-time.ts` states for the Day Book, applied to the same money.
 */
function endsBefore(date: string): string {
  const next = new Date(startsOn(date));
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString();
}

/* -------------------------------------------------------------------------- */
/*  A read that failed                                                         */
/* -------------------------------------------------------------------------- */

/**
 * The rows, or an exception — never a quiet nothing.
 *
 * ── What this replaces ────────────────────────────────────────────────────
 * Every branch below used to catch its read failure into a local `error`,
 * `console.error` it, and render on. `data` was then null or short, the table
 * fell through to its empty state, and the page said **"No records found"** —
 * which is a statement about the school's ledger, not about a 400 from
 * PostgREST. A column renamed in a migration, an embed hint that stopped
 * resolving, or `selectAllBuilt` hitting its ceiling all looked identical to a
 * quiet month. That is the same class of defect as the silent 1,000-row
 * truncation `lib/supabase/select-all.ts` exists to prevent, and it deserves
 * the same answer: say so.
 *
 * ── Why a throw, and not an `error` prop on the report ────────────────────
 * `ReportEngine` is shared with the examination reports, and threading an
 * error state through it would add a surface to another module to fix a bug in
 * this one. `app/(dashboard)/error.tsx` already does the job properly: it keeps
 * the sidebar and header, says "This page could not be loaded", offers Retry,
 * and records the failure to the app error log (0345) so it is visible at
 * /master/monitoring instead of only in a server log nobody reads.
 *
 * The honest caveat: React masks a server-component error message in
 * production and sends only a digest, so the reader sees the boundary's wording
 * and the digest rather than the `ceilingMessage` written at the call site.
 * The message itself travels with the exception into the server log and is
 * recoverable from that digest — which is strictly more than the empty state
 * ever told anybody.
 */
function rowsOf<Row>(
  label: string,
  result: { data: Row[] | null; error: { message: string } | null },
): Row[] {
  if (result.error) throw new Error(`reports/${label}: ${result.error.message}`);
  return result.data ?? [];
}

/* -------------------------------------------------------------------------- */
/*  A document that counts                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Neither a draft nor a cancellation is a supply — and an unset status is
 * neither of those.
 *
 * ── Why this is `or(…)` and not `not('status', 'in', …)` ──────────────────
 * `status not in ('draft','cancelled')` is NULL for a NULL status, and
 * PostgREST keeps only the rows where a filter is TRUE, so the plain spelling
 * silently drops every row whose status was never set. Measured against the
 * live server on 2026-11-25, on `inventory_sales_orders.customer_id` — NULL on
 * all 845 rows, so every row is the NULL case:
 *
 *     ?customer_id=not.in.(0000…)                      -> []       (200)
 *     ?or=(customer_id.is.null,customer_id.not.in.(…)) -> 845 rows (200)
 *
 * An unset status means nobody said this document was cancelled, so it counts.
 *
 * ── Why the filter is here at all ─────────────────────────────────────────
 * It was removed on the premise that no table has a cancellation state to
 * exclude. The check constraints say otherwise, read 2026-11-25:
 *
 *   inventory_purchase_bills_status_check
 *     draft | pending_payment | partially_paid | paid | cancelled
 *   inventory_sales_orders_status_check, inventory_returns_status_check
 *     draft | pending | approved | processed | completed | cancelled
 *   inventory_purchase_returns_status_check
 *     draft | processed | cancelled
 *
 * So every document these reports read can be cancelled, and a cancelled bill
 * was being counted as input credit the school cannot claim. Nothing on file is
 * draft or cancelled today (0 of 29 bills, 0 of 845 orders, 0 of 12 sales
 * returns, 0 of 3 purchase returns), so this closes the hole before it is
 * reached rather than correcting an observed figure.
 */
const LIVE_DOCUMENT = 'status.is.null,status.not.in.(draft,cancelled)';

/* -------------------------------------------------------------------------- */
/*  What makes OFFSET paging stable                                            */
/* -------------------------------------------------------------------------- */

/**
 * The tiebreak sort for the relation a generic report reads.
 *
 * `selectAllBuilt` adds `order('id')` unless told not to, and two of the three
 * relations the generic branch reads have no such column. That is not a slower
 * read, it is a 400 — measured against the live server on 2026-11-25:
 *
 *     /rest/v1/vw_inventory_stock_status?order=id.asc
 *     -> 42703 "column vw_inventory_stock_status.id does not exist"
 *
 * and with `rowsOf` and `selectAllBuilt` now raising a failed read instead of
 * rendering an empty table, that 400 would take Stock Status, Understock &
 * Excess Stock and Stock Audit to the error boundary. So the tiebreak is named
 * per relation and the helper is passed `orderBy: null`.
 *
 * The view's grain is one row per item per store, which is unique on all 109
 * rows on file (109 distinct item×store pairs, checked); `inventory_items` has
 * a primary key. A report's own `defaultSort` is applied first and stays the
 * leading key — PostgREST appends, so these are only the tiebreak.
 */
const PAGE_STABILISER: Record<string, string[]> = {
  vw_inventory_stock_status: ['item_id', 'store_id'],
  inventory_items: ['id'],
};

export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ reportId: string }>;
  searchParams: Promise<Record<string, string | string[]>>;
}) {
  const session = await requirePage('inventory');

  const { reportId } = await params;
  const config = REPORTS[reportId];

  if (!config) {
    // An id with no config behind it is not a report *here*. The hub also links
    // the purchase family — purchase-report, purchase-order, purchase-return,
    // purchase-tax, requisition, supplier and item-purchase — and those resolve
    // through their own static directories under reports/ rather than through
    // this route, so an id reaching this far is a stale or hand-typed URL and
    // 404 is the honest answer; there is no "coming soon" page to send it to.
    notFound();
  }

  const supabase = await createClient();
  const queryParams = await searchParams;

  let data: any[] | null = null;

  /**
   * One filter value, or null when there is nothing to narrow by.
   *
   * An untouched control is ABSENT from the URL rather than present and empty:
   * `ReportEngine.applyFilters` holds 'all' in its own local state and then
   * `params.delete(key)` for any filter still sitting at 'all' or '', so the
   * query string only ever carries the ones a person actually set. The 'all'
   * and empty-string checks stay anyway, because a hand-typed or bookmarked
   * URL can carry either, and the `typeof` check is what makes a repeated key
   * (`?store_id=a&store_id=b`, which arrives as an array) narrow nothing
   * instead of being stringified into a uuid that matches no store.
   */
  const filterValue = (id: string) => {
    const value = queryParams[id];
    return typeof value === 'string' && value && value !== 'all' ? value : null;
  };

  /**
   * A date filter that names a real calendar day, or nothing at all.
   *
   * ── The crash this closes ─────────────────────────────────────────────────
   * Every branch below hands its date bounds to `startsOn`/`endsBefore`, and
   * `endsBefore` has to parse the string to add a day to it. A value that is
   * not a date makes `new Date(…)` an Invalid Date and `toISOString()` throw —
   * so `?date_to=abc` is a **RangeError: Invalid time value**, which with read
   * failures correctly no longer swallowed now reaches
   * `app/(dashboard)/error.tsx` as a 500. Measured in node, 2026-11-25:
   *
   *     'abc' | '' | '2026-13-01' | '2026-2-3'  -> RangeError
   *     '2026-02-30'                            -> 2026-03-02T18:30:00.000Z
   *
   * The second line is the quieter half and the reason a bare `Number.isNaN`
   * guard is not enough: the 30th of February parses, rolls forward, and a
   * reader asking for February is silently given two days of March.
   *
   * ── Why null, and not an error ────────────────────────────────────────────
   * A malformed bound is a hand-typed or stale URL, not a broken ledger, so it
   * behaves exactly like the absent filter it is: the report runs unbounded at
   * that end. `ReportEngine` never produces one — its date inputs emit
   * 'YYYY-MM-DD' or delete the key — so nothing a person can click arrives
   * here, and the alternative (a 500 that says "Invalid time value") tells the
   * reader nothing they can act on.
   *
   * The round-trip is what rejects the rollover: a day that survives
   * `Date` -> `toISOString` unchanged is a day that exists, which keeps leap
   * years ('2024-02-29' passes) without a month-length table.
   */
  const dateFilterValue = (id: string) => {
    const value = filterValue(id);
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const parsed = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed.toISOString().slice(0, 10) === value ? value : null;
  };

  if (reportId === 'item-transfer') {
    const tQuery = supabase.from('inventory_transfers').select(`
      id, school_id, transfer_number, transfer_date, from_store_id, to_store_id, status, created_by, approved_by,
      from_store:inventory_stores!from_store_id(name),
      to_store:inventory_stores!to_store_id(name),
      creator:profiles!created_by(full_name),
      approver:profiles!approved_by(full_name),
      items:inventory_transfer_items(
        quantity,
        item:inventory_items(
          id, code, name, uom, purchase_rate, sub_category_id,
          category:inventory_categories(id, name)
        )
      )
    `);

    // We still apply basic filters to the transfer query if they match the
    // columns. Read through `filterValue` rather than re-inlining its `typeof`
    // and 'all' checks: a repeated key arrives as an array, and stringifying
    // one into `.eq()` matches no store rather than narrowing nothing.
    config.filters.forEach((filter: FilterDefinition) => {
      if (!['from_store_id', 'to_store_id', 'status'].includes(filter.id)) return;
      const value = filterValue(filter.id);
      if (value) tQuery.eq(filter.id, value);
    });

    if (config.defaultSort) {
      tQuery.order(config.defaultSort.id === 'transfer_date' ? 'transfer_date' : 'id', { ascending: !config.defaultSort.desc });
    }

    /*
     * Paged, because the metrics are totals.
     *
     * `inventory_transfers` is read top-level, so PostgREST stops it at a
     * thousand rows without saying so — and this report's tiles sum
     * `transfer_value` and `quantity` down the rows it was handed. A school
     * past a thousand transfers would have been shown a Transfer Value that
     * looked finished and was short, with nothing on screen to suggest it.
     * There are 4 transfers and 5 lines on file today, so this is the ceiling
     * being closed before it is reached rather than a bug being observed.
     *
     * The ceiling message names store and status because those are the only
     * filters this report has: `itemTransferConfig` offers From Store, To
     * Store, Category and Status, and no date range, so "narrow the date
     * range" — the wording the other three reports use — would be advice a
     * reader cannot act on.
     */
    const rawData: unknown[] = await selectAllBuilt(tQuery, {
      label: 'reports/item-transfer',
      ceilingMessage:
        'This report covers more than 100,000 transfers. Narrow it by store or status and run it again.',
    });

    // Flatten the relational data to match ItemTransferRow
    data = rawData.flatMap((t: any) => {
      return (t.items || []).map((ti: any) => {
        return {
          id: t.id,
          school_id: t.school_id,
          transfer_number: t.transfer_number,
          transfer_date: t.transfer_date,
          from_store_id: t.from_store_id,
          from_store_name: t.from_store?.name || '',
          to_store_id: t.to_store_id,
          to_store_name: t.to_store?.name || '',
          status: t.status,
          requested_by: t.created_by,
          // Both names come off the joined profile. They used to read
          // "System User" for every row, which named a person who does not
          // exist and hid the ones who do — an unapproved transfer now shows
          // an em-dash instead of claiming somebody approved it.
          requested_by_name: t.creator?.full_name || '—',
          approved_by: t.approved_by,
          approved_by_name: t.approver?.full_name || '—',
          item_id: ti.item?.id,
          item_code: ti.item?.code || '',
          item_name: ti.item?.name || '',
          category_id: ti.item?.category?.id,
          category_name: ti.item?.category?.name || '',
          sub_category_id: ti.item?.sub_category_id,
          quantity: ti.quantity,
          unit: ti.item?.uom || '',
          // purchase_rate, not opening_rate: inventory_items has no
          // opening_rate column — that lives on inventory_item_stores. This
          // query asked for both it and category.parent_id, and PostgREST
          // refused the whole thing, so the report has been showing its
          // error path rather than any data.
          transfer_value: (ti.quantity || 0) * (ti.item?.purchase_rate || 0)
        };
      });
    });

    // Apply category filter post-flattening if selected
    const catVal = filterValue('category_id');
    if (catVal) {
      data = data.filter((d: any) => d.category_id === catVal);
    }
  } else if (reportId === 'stock-audit') {
    const sQuery = supabase.from('vw_inventory_stock_status').select('*');

    config.filters.forEach((filter: FilterDefinition) => {
      if (filter.id !== 'store_id' && filter.id !== 'category_id') return;
      const value = filterValue(filter.id);
      if (value) sQuery.eq(filter.id, value);
    });

    // Ordered here, because paging needs a stable sort and the view has no
    // primary key to fall back on — see `PAGE_STABILISER`. `item_name` leads
    // so the report reads in the order `stockAuditConfig.defaultSort` asks for
    // rather than by a uuid; the item/store pair behind it is what makes OFFSET
    // mean the same thing on every page.
    sQuery.order('item_name', { ascending: true });
    PAGE_STABILISER.vw_inventory_stock_status.forEach((column) => {
      sQuery.order(column, { ascending: true });
    });

    /*
     * Both reads are raised rather than recorded — see `rowsOf`. The
     * adjustments one in particular had its error DISCARDED entirely (no
     * `error:` was even destructured off it), so a failure there left every
     * Damaged/Lost/Variance column reading 0 under a report that looked
     * complete.
     *
     * Both are paged now. The excuse for leaving them unpaged was that these
     * read an item×store shape rather than a transaction volume, and that is
     * true of the STOCK read — 109 rows, one per item per store — but not of
     * the adjustments one: `inventory_adjustment_items` is one row per
     * adjustment LINE, 14 lines across 9 adjustments on file today, and it
     * grows with every damage, loss, donation and stock count the school ever
     * records. A school past a thousand adjustment lines would have had its
     * Damaged/Lost/Variance columns silently computed from the first thousand.
     */
    const [stockRaw, adjRaw] = await Promise.all([
      selectAllBuilt(sQuery, {
        label: 'reports/stock-audit/stock',
        orderBy: null,
        ceilingMessage:
          'This report covers more than 100,000 item/store rows. Narrow it by store or category and run it again.',
      }),
      selectAllBuilt(
        supabase.from('inventory_adjustment_items').select(`
          item_id, adjustment_quantity,
          adjustment:inventory_adjustments(store_id, adjustment_type, adjustment_date, school_id)
        `),
        {
          label: 'reports/stock-audit/adjustments',
          ceilingMessage:
            'This report covers more than 100,000 stock adjustment lines. Narrow it by store or category and run it again.',
        },
      ),
    ]);

    const stockData = stockRaw as any[];
    const adjData = adjRaw as any[];

    // Group adjustments
    const adjMap = new Map(); // key: "school_id:store_id:item_id"
    adjData.forEach((ai: any) => {
      if (!ai.adjustment) return;
      const a = ai.adjustment;
      const key = `${a.school_id}:${a.store_id}:${ai.item_id}`;
      if (!adjMap.has(key)) {
        adjMap.set(key, { damaged: 0, lost: 0, donated: 0, scrapped: 0, variance: 0, last_date: null });
      }
      const stats = adjMap.get(key);
      const qty = Number(ai.adjustment_quantity) || 0;
      const type = a.adjustment_type;
      
      if (type === 'Damage') stats.damaged += Math.abs(qty);
      else if (type === 'Lost') stats.lost += Math.abs(qty);
      else if (type === 'Donation') stats.donated += Math.abs(qty);
      else if (type === 'Scrapped') stats.scrapped += Math.abs(qty);
      else if (type === 'Counting Difference') stats.variance += qty;
      
      if (!stats.last_date || new Date(a.adjustment_date) > new Date(stats.last_date)) {
        stats.last_date = a.adjustment_date;
      }
    });
    
    data = stockData.map((s: any) => {
      const key = `${s.school_id}:${s.store_id}:${s.item_id}`;
      const stats = adjMap.get(key) || { damaged: 0, lost: 0, donated: 0, scrapped: 0, variance: 0, last_date: null };
      return {
        ...s,
        available_stock: s.current_stock,
        damaged: stats.damaged,
        lost: stats.lost,
        donated: stats.donated,
        scrapped: stats.scrapped,
        audit_variance: stats.variance,
        last_audit_date: stats.last_date
      };
    });
    
    // Through the helper like every other filter. This one is a 'segment',
    // so its values are 'true' and 'false' rather than an id, and anything
    // else — 'all', an absent key, a repeated one — narrows nothing.
    const varVal = filterValue('has_variance');
    if (varVal === 'true') {
      data = data.filter((d: any) => d.audit_variance !== 0);
    } else if (varVal === 'false') {
      data = data.filter((d: any) => d.audit_variance === 0);
    }
  } else if (reportId === 'hsn-sac-summary') {
    /**
     * A tax return is not a demonstration.
     *
     * This branch used to list every item that carried an HSN code and invent
     * its `total_transactions` and `taxable_amount` with `Math.random()`, then
     * apply a flat 18% — figures that changed on every refresh and that a
     * school could have filed from. Removing them was right; what replaced them
     * read the wrong document on the inward side, and this pass fixes that.
     *
     * ── Why the inward half reads BILLS and not purchase orders ────────────
     * A purchase ORDER is an intention to buy. Nothing on it is a tax the
     * school was charged: the school charges itself nothing, the supplier does,
     * and the document that records it is the supplier's bill.
     *
     * The size of that, measured on the live ledger 2026-11-25. The 223 order
     * lines net to ₹17,13,558.25 on `ordered_quantity`, which is the figure the
     * old code summed. The same lines net to ₹16,32,308.50 on
     * `received_quantity` — and that is to the paisa what the 221 bill lines
     * net to. So the whole ₹81,249.75 gap is goods ordered and not received: 2
     * order lines were received in zero quantity and never billed at all, and 3
     * more were received short. Every rupee of it was being claimed as input
     * credit on a return.
     *
     * The bill line carries one `quantity` and no ordered/received split, so
     * the question of which to use does not arise on this side any more.
     *
     * `inventory/reports/purchase-tax` already reads these tables, and two tax
     * reports over one period must not disagree. So this half follows it: the
     * same `inventory_purchase_bills`, the same `bill_date` window, and — see
     * below — the same absence of a status filter.
     *
     * ── What each side records, counted on the live ledger 2026-11-25 ───────
     * PURCHASE (inward) records its tax SEPARATELY, so the tax is computed:
     *   round(total_price, 2) = round((quantity x unit_price -
     *     discount_amount) x (1 + tax_rate/100), 2) on 221 of 221 bill lines;
     *   inventory_purchase_bills.subtotal = sum(qty x price - discount) on
     *     29 of 29 bills.
     *   So the line's own `total_price` is GROSS, the bill's `subtotal` is the
     *   taxable base, and `base x tax_rate/100` is the tax the supplier
     *   charged — recorded on the line, not derived from the price.
     *
     * SALES (outward) records its price TAX-INCLUSIVE, so the tax is DERIVED:
     *   round(total_price, 2) = round(quantity x unit_price, 2) on 5,939 of
     *     5,939 lines, and inventory_sales_orders.total_amount =
     *     sum(items.total_price) on 845 of 845 orders.
     *   The sales tables carry no tax column at all — 0083 gave the line
     *   quantity, unit_price and total_price and nothing else — so the money
     *   the school took IS `total_price`, and any GST owed on that supply is
     *   already inside it. base = amount / (1 + rate/100) and tax = amount -
     *   base, which is why `grand_total` here equals the money recorded instead
     *   of exceeding it. The rate is the item's own `tax_percent`, which is
     *   non-null on all 105 items and explicitly 0 on 14 of them: a zero there
     *   is a zero-rated good on file, not a figure nobody entered.
     *
     * ── Goods that went back, on BOTH sides ────────────────────────────────
     * A return reverses a supply, so a summary that reads only the forward
     * document overstates the period in whichever direction it forgot. Both are
     * read here and both accumulate NEGATIVE into the same buckets, which is
     * what nets a code rather than listing the reversal somewhere else.
     *
     * Measured on the live ledger 2026-11-25:
     *   OUTWARD. `inventory_returns` holds 12 processed sales returns, 12
     *     lines, ₹5,170.00 gross with ₹350.36 of tax inside it. Nothing
     *     deducted them, so output liability was overstated by that ₹350.36 —
     *     and the Sales report, which reads the same returns, printed a Net
     *     Sales of ₹27,78,490.00 against this summary's ₹27,83,660.00 for the
     *     same period. Two reports over one ledger must not disagree.
     *   INWARD. `inventory_purchase_returns` holds 3 processed documents
     *     (RTV-1001/2/3), 3 lines, ₹3,129.75 of taxable value carrying ₹390.56
     *     of tax. Nothing deducted them either, so input credit was overstated
     *     by tax the school handed back to the supplier.
     *
     * ── Where a purchase return's RATE comes from ──────────────────────────
     * `inventory_purchase_return_items` carries `returned_quantity`,
     * `unit_price` and `item_id` and NO `tax_rate`: unlike a bill line, the
     * document does not record what the supplier charged. Falling back to the
     * item master would reverse the credit at today's rate rather than at the
     * rate it was claimed, which is precisely the restatement this report must
     * not do. So the rate is fetched from the originating BILL line.
     *
     * The join is `grn_id`, which both `inventory_purchase_returns` and
     * `inventory_purchase_bills` carry: goods are received on a GRN, billed
     * against that GRN, and returned against it. Checked rather than assumed —
     * 29 GRNs, 29 bills, 29 distinct `grn_id` on bills and no nulls on either
     * table, so the hop is one-to-one and never loses a document; and on all 3
     * returns on file the matched bill line's `unit_price` equals the return
     * line's to the paisa (150/150, 480/480, 99.75/99.75), which is the
     * corroboration that it is the same line. Rates found: 18, 12, 18.
     *
     * Two things that path does NOT do, deliberately. It is not windowed by
     * date — RTV-1002 was raised on 2025-10-31 against a bill dated 2025-11-03,
     * so the originating bill can sit outside the period being filed — and it
     * does not exclude a cancelled bill, because this read asks what rate was
     * charged, not what money counts. `grn_id` has no unique index on
     * `inventory_purchase_bills`, only the data makes it one-to-one, so the map
     * keeps the first rate it sees per GRN and item.
     *
     * ── Each document is windowed by ITS OWN date ──────────────────────────
     * `inventory_purchase_bills.bill_date` is a `date`; `inventory_returns` and
     * `inventory_purchase_returns` carry no date column at all, only
     * `created_at`, which is a `timestamptz` and so gets the school's own
     * midnight at both ends. A credit note belongs to the period it was raised
     * in, not to the period of the invoice it reverses, so this is the right
     * asymmetry rather than a missed one.
     *
     * ── Status, and where the agreement with Purchase Tax really comes from ─
     * Both sides exclude drafts and cancellations, NULL-safely — see
     * `LIVE_DOCUMENT` for the constraint definitions and for why the plain
     * `not.in` spelling drops an unset status.
     *
     * That is NOT the same rule `inventory/reports/purchase-tax` applies: that
     * report has no status filter. What the two share is the same table, the
     * same `bill_date` column and the same window — not a status rule and not
     * a returns rule, so they do NOT agree to the rupee and are not meant to:
     *
     *   · this report nets purchase returns, that one does not — a standing
     *     difference of ₹3,129.75 taxable / ₹390.56 tax on the ledger today
     *   · this report excludes draft and cancelled bills, that one does not —
     *     worth nothing today (0 of 29 are either) and worth the whole bill
     *     the first time one is cancelled
     *
     * Both differences are this report being the stricter of the two. Measured
     * 2026-11-25; the reconciliation note below states what each figure ties
     * to, which is the bills themselves rather than the sibling report.
     *
     * ── Reconciliation, stated as narrowly as it is true ───────────────────
     * Inward taxable value totals ₹16,32,308.50 across the 29 bills on file,
     * less ₹3,129.75 of returns. That ₹16,32,308.50 is exactly sum(`subtotal`).
     * The Purchase Tax report shows `subtotal - discount`, not `subtotal`, and
     * it nets no returns at all — so the two match only while the bill-level
     * `discount` is zero (it is, on all 29) and differ by the returns by
     * construction. The tax is built from each LINE's `tax_rate` rather than
     * from the bill's recorded `tax` header, because an HSN summary has to
     * split a bill across codes and the header cannot be split; the two agree
     * to within a few paise over 29 bills, which is per-line rounding.
     *
     * `grand_total` reconciles with sum(`inventory_purchase_bills.total`) only
     * while the bill-level `discount` and `additional_charges` columns are
     * zero. They are zero on all 29 bills on file — checked, not assumed — and
     * they are deliberately NOT folded in: both are bill-level amounts, an HSN
     * bucket is per item, and apportioning a lump discount across codes is an
     * accounting decision the document does not record. A bill that carries one
     * will make the inward grand total differ from the Purchase Tax report's
     * Purchase Value by exactly that amount, and this is the note that says so.
     *
     * Every side is read from the document rather than the line, and through
     * `selectAllBuilt`: 845 orders carry nearly six thousand sales lines, and
     * PostgREST stops a top-level result at a thousand rows without saying so,
     * which would have cut the return short while looking complete. Embedded
     * rows carry no such cap, so paging the documents is enough. The four reads
     * take `selectAllBuilt`'s injected `order('id')` as their page stabiliser
     * and nothing more, because the rows this branch emits are sorted in Node
     * by direction, code and item before they reach the screen.
     */
    const dateFrom = dateFilterValue('date_from');
    const dateTo = dateFilterValue('date_to');
    const storeId = filterValue('store_id');
    const categoryId = filterValue('category_id');
    const itemId = filterValue('item_id');

    // 'all_transactions' is the config's own label for "both", so only the two
    // one-sided values narrow anything.
    const txnType = filterValue('transaction_type');
    const wantPurchases = txnType !== 'sales';
    const wantSales = txnType !== 'purchases';

    const itemFields = 'id, name, code, hsn_sac, tax_percent, category_id';

    /*
     * The store comes off the PURCHASE ORDER, because a bill has no store_id —
     * the same hop the Purchase Tax report makes, and it filters in Node for
     * the same reason: `!inner` on the embed would be the only way to make
     * PostgREST drop the parent row, and one spelling mistake in that hint is a
     * 400 rather than a narrower answer. Every bill on file has a
     * purchase_order_id (29 of 29), so the hop never loses a document.
     */
    let pQuery = supabase
      .from('inventory_purchase_bills')
      .select(`
        id, bill_date,
        po:inventory_purchase_orders!purchase_order_id(store_id),
        items:inventory_purchase_bill_items(
          item_id, quantity, unit_price, discount_amount, tax_rate,
          item:inventory_items(${itemFields})
        )
      `)
      .or(LIVE_DOCUMENT);

    /*
     * The goods-returned-to-vendor side. `store_id` is on the return document
     * itself, so unlike the bill it needs no hop through the purchase order to
     * answer the Store filter.
     */
    let prQuery = supabase
      .from('inventory_purchase_returns')
      .select(`
        id, created_at, store_id, grn_id,
        items:inventory_purchase_return_items(
          item_id, returned_quantity, unit_price,
          item:inventory_items(${itemFields})
        )
      `)
      .or(LIVE_DOCUMENT);

    let sQuery = supabase
      .from('inventory_sales_orders')
      .select(`
        id, created_at, store_id,
        items:inventory_sales_order_items(
          item_id, quantity, total_price,
          item:inventory_items(${itemFields})
        )
      `)
      .or(LIVE_DOCUMENT);

    /*
     * The sales-return side, filtered on `original_transaction_type` rather
     * than on the table: `inventory_returns` is shared, and an issue return
     * would belong to the issue report. All 12 rows on file are sales returns.
     * The same filter, the same window and the same status rule as the Sales
     * report's returns read, so the two reports see the same documents.
     */
    let srQuery = supabase
      .from('inventory_returns')
      .select(`
        id, created_at, store_id,
        items:inventory_return_items(
          item_id, quantity, total_price,
          item:inventory_items(${itemFields})
        )
      `)
      .eq('original_transaction_type', 'sales_order')
      .or(LIVE_DOCUMENT);

    /*
     * Two different kinds of date column, so two different windows.
     *
     * `inventory_purchase_bills.bill_date` is a `date`, and the date a bill
     * bears is the date it bears in every timezone — a bare 'YYYY-MM-DD' bound
     * on it is exact, and stamping an offset onto it would only invite Postgres
     * to cast the literal back down to the same day. This is also the column
     * the Purchase Tax report filters, so the two cover the same bills.
     *
     * The other three have only `created_at`, which is a `timestamptz`, so they
     * get the school's own midnight at both ends — see `startsOn`/`endsBefore`.
     */
    if (dateFrom) {
      pQuery = pQuery.gte('bill_date', dateFrom);
      prQuery = prQuery.gte('created_at', startsOn(dateFrom));
      sQuery = sQuery.gte('created_at', startsOn(dateFrom));
      srQuery = srQuery.gte('created_at', startsOn(dateFrom));
    }
    if (dateTo) {
      pQuery = pQuery.lte('bill_date', dateTo);
      prQuery = prQuery.lt('created_at', endsBefore(dateTo));
      sQuery = sQuery.lt('created_at', endsBefore(dateTo));
      srQuery = srQuery.lt('created_at', endsBefore(dateTo));
    }
    if (storeId) {
      prQuery = prQuery.eq('store_id', storeId);
      sQuery = sQuery.eq('store_id', storeId);
      srQuery = srQuery.eq('store_id', storeId);
    }

    /*
     * Typed, unlike the flattening below it, because this is the arithmetic a
     * school files a return from. The rest of this file reads PostgREST joins
     * into the `any[]` the report view takes; a tax total is worth naming.
     */
    interface HsnItem {
      id?: string | null;
      name?: string | null;
      code?: string | null;
      hsn_sac?: string | null;
      tax_percent?: number | string | null;
      category_id?: string | null;
    }
    /** Which way the supply went. Never summed across — see `accumulate`. */
    type Direction = 'Inward' | 'Outward';
    interface HsnBucket {
      direction: Direction;
      hsn_sac: string;
      item_name: string;
      item_code: string;
      /**
       * The DOCUMENTS whose lines landed here, not the lines themselves.
       *
       * This used to be a counter incremented once per line, under a column
       * headed 'Transactions'. One bill with two lines of the same item was
       * therefore two transactions, which is not what the word means and not
       * what a reader checking a code against their own invoice count would
       * see. No document on file today has two lines of one item — 0 such
       * groups across bills, orders and sales orders — so this is a latent
       * wrong answer being closed, not an observed one. Collected as a set and
       * counted at the end, because a bill can land in several buckets and must
       * count once in each.
       */
      documents: Set<string>;
      /**
       * Both running UNROUNDED, and rounded once at the end.
       *
       * Only these two are carried: `taxable_amount` is derived from them when
       * the row is built, so that the three money columns are guaranteed to add
       * up rather than each being rounded on its own and missing by a paisa.
       */
      tax: number;
      gross: number;
    }
    interface DocumentLine {
      item_id?: string | null;
      quantity?: number | string | null;
      /** A purchase return's quantity column; a bill line calls it `quantity`. */
      returned_quantity?: number | string | null;
      unit_price?: number | string | null;
      discount_amount?: number | string | null;
      tax_rate?: number | string | null;
      total_price?: number | string | null;
      item?: HsnItem | null;
    }
    interface BillRow {
      id: string;
      po?: { store_id?: string | null } | null;
      items?: DocumentLine[] | null;
    }
    interface SalesRow {
      id: string;
      items?: DocumentLine[] | null;
    }
    /** A purchase return, which carries the GRN its rates are looked up by. */
    interface PurchaseReturnRow {
      id: string;
      grn_id?: string | null;
      items?: DocumentLine[] | null;
    }

    // A side the Transaction Type filter excluded is not queried at all, so it
    // costs nothing rather than being fetched and thrown away. `selectAllBuilt`
    // throws on a short read rather than returning one, and that throw is left
    // alone — see `rowsOf` for why a failed read must not render as a report.
    const [pRaw, prRaw, sRaw, srRaw] = await Promise.all([
      wantPurchases
        ? selectAllBuilt(pQuery, {
            label: 'reports/hsn-sac/purchase-bills',
            ceilingMessage:
              'This summary covers more than 100,000 purchase bills. Narrow the date range and run it again.',
          })
        : Promise.resolve([]),
      wantPurchases
        ? selectAllBuilt(prQuery, {
            label: 'reports/hsn-sac/purchase-returns',
            ceilingMessage:
              'This summary covers more than 100,000 purchase returns. Narrow the date range and run it again.',
          })
        : Promise.resolve([]),
      wantSales
        ? selectAllBuilt(sQuery, {
            label: 'reports/hsn-sac/sales',
            ceilingMessage:
              'This summary covers more than 100,000 sales orders. Narrow the date range and run it again.',
          })
        : Promise.resolve([]),
      wantSales
        ? selectAllBuilt(srQuery, {
            label: 'reports/hsn-sac/sales-returns',
            ceilingMessage:
              'This summary covers more than 100,000 sales returns. Narrow the date range and run it again.',
          })
        : Promise.resolve([]),
    ]);
    const pRows = pRaw as unknown as BillRow[];
    const prRows = prRaw as unknown as PurchaseReturnRow[];
    const sRows = sRaw as unknown as SalesRow[];
    const srRows = srRaw as unknown as SalesRow[];

    /*
     * The rate each returned item was billed at, keyed '<grn_id>:<item_id>'.
     *
     * A second read rather than an embed, because there is no foreign key from
     * `inventory_purchase_returns` to `inventory_purchase_bills` for PostgREST
     * to resolve one through — the two meet at the GRN. Chunked through
     * `selectAllIn` so a quarter with more than 200 returns does not build a
     * URL the proxy refuses. See the note at the head of this branch for why
     * this read carries neither the date window nor the status filter.
     */
    interface RateRow {
      grn_id?: string | null;
      items?: { item_id?: string | null; tax_rate?: number | string | null }[] | null;
    }
    const billedRates = new Map<string, number>();
    const returnGrnIds = Array.from(
      new Set(prRows.map((doc) => doc.grn_id).filter((id): id is string => Boolean(id))),
    );
    if (returnGrnIds.length > 0) {
      const rateRaw = await selectAllIn(
        returnGrnIds,
        (chunk) =>
          supabase
            .from('inventory_purchase_bills')
            .select('grn_id, items:inventory_purchase_bill_items(item_id, tax_rate)')
            .in('grn_id', chunk),
        { label: 'reports/hsn-sac/purchase-return-rates' },
      );
      (rateRaw as unknown as RateRow[]).forEach((bill) => {
        (bill.items ?? []).forEach((line) => {
          if (!bill.grn_id || !line.item_id) return;
          const key = `${bill.grn_id}:${line.item_id}`;
          if (!billedRates.has(key)) billedRates.set(key, Number(line.tax_rate) || 0);
        });
      });
    }

    /**
     * The rate the supplier charged for this item on the bill the goods came
     * in on, or the item master's as a last resort.
     *
     * The fallback is reached only when no bill line can be found for the GRN
     * and item — an unbilled receipt, or a return whose `grn_id` is unset. It
     * is the same figure the outward side uses, so it is a known quantity
     * rather than a silent zero; a zero would deduct the taxable value while
     * leaving the tax on it standing as credit. It is reached on none of the 3
     * returns on file.
     */
    const billedRate = (grnId: string | null | undefined, line: DocumentLine) => {
      const key = grnId && line.item_id ? `${grnId}:${line.item_id}` : null;
      const billed = key ? billedRates.get(key) : undefined;
      // `??` and not `||` on the first: a bill line whose rate is genuinely 0
      // is a zero-rated purchase on file, not a missing lookup. The second
      // needs `||` because `Number(undefined)` is NaN, which `??` would keep.
      return billed ?? (Number(line.item?.tax_percent) || 0);
    };

    const round2 = (value: number) => Math.round(value * 100) / 100;

    /**
     * The grain is the DIRECTION, then the item inside its HSN code.
     *
     * The code alone is not enough: the report's own columns name an item, and
     * several items share a code here — 13 codes are carried by more than one
     * item. The direction is not enough either, and leaving it out of the key
     * was the worse half — an inward supply's taxable value landed in the same
     * bucket as an outward one, so input credit and output liability were added
     * together into a single `total_tax` that is neither, and
     * `total_transactions` counted both sides as one. Each item has exactly one
     * code, so totalling the rows of a code within a direction still gives that
     * direction's figure for the code.
     */
    const buckets = new Map<string, HsnBucket>();
    /**
     * Where a line lands when its item carries no HSN/SAC code.
     *
     * Such a line used to be dropped, silently, out of a GST total — the
     * `if (!item?.hsn_sac) return` that stood here. All 105 items on file carry
     * a code, so nothing is being recovered today; but an uncoded item is one
     * careless save away, and a tax summary that quietly omits money is the
     * worst possible place to find that out. Named rather than blank so the row
     * reads as a bucket and not as a rendering fault, and the row comparator
     * pushes it below every real code — '(' is 0x28 and would otherwise sort
     * it to the top, which is the last place a reader checking their return
     * wants an anomaly.
     */
    const UNCODED = '(no HSN/SAC code)';
    const accumulate = (
      direction: Direction,
      /** The document this line came off, counted once per bucket. */
      documentId: string,
      item: HsnItem | null | undefined,
      taxable: number,
      tax: number,
    ) => {
      // A filter that names a category or an item cannot match a line whose
      // item row did not come back, so such a line is out of a NARROWED report
      // while still being in an unnarrowed one.
      if (categoryId && item?.category_id !== categoryId) return;
      if (itemId && item?.id !== itemId) return;

      const code = item?.hsn_sac || UNCODED;
      const key = `${direction}:${code}:${item?.id ?? ''}`;
      let row = buckets.get(key);
      if (!row) {
        row = {
          direction,
          hsn_sac: code,
          item_name: item?.name || '',
          item_code: item?.code || '',
          documents: new Set<string>(),
          tax: 0,
          gross: 0,
        };
        buckets.set(key, row);
      }
      row.documents.add(documentId);
      row.tax += tax;
      row.gross += taxable + tax;
    };

    pRows.forEach((bill) => {
      // The store filter, applied here because it lives on the bill's order
      // rather than on the bill — see the note on the query above.
      if (storeId && bill.po?.store_id !== storeId) return;

      (bill.items ?? []).forEach((line) => {
        // Recorded separately, so computed: the base is the net figure the
        // bill carries as `subtotal`, and the rate is the line's own.
        const taxable =
          (Number(line.quantity) || 0) * (Number(line.unit_price) || 0) -
          (Number(line.discount_amount) || 0);
        accumulate('Inward', bill.id, line.item, taxable, taxable * ((Number(line.tax_rate) || 0) / 100));
      });
    });

    /*
     * Goods returned to the vendor, NEGATIVE into the inward buckets.
     *
     * The credit note is a document in the bucket too, so a code touched only
     * by a return still reports one transaction against a negative figure —
     * which is what happened, rather than a blank. There is no
     * `discount_amount` on a purchase return line, so the base is the plain
     * quantity x price the school is being credited; the rate comes off the
     * originating bill — see `billedRate`.
     */
    prRows.forEach((doc) => {
      (doc.items ?? []).forEach((line) => {
        const taxable = (Number(line.returned_quantity) || 0) * (Number(line.unit_price) || 0);
        const rate = billedRate(doc.grn_id, line);
        accumulate('Inward', doc.id, line.item, -taxable, -(taxable * (rate / 100)));
      });
    });

    /**
     * One outward line, in whichever direction it points.
     *
     * A sale and a sales return record the same shape — `total_price` is the
     * money that moved and the tax is inside it — so they share the
     * arithmetic and differ only in sign. `sign` is -1 for a return, which is
     * what nets a code rather than listing the reversal somewhere else.
     */
    const outward = (documentId: string, line: DocumentLine, sign: 1 | -1) => {
      /*
       * Derived, never added. `total_price` is the money the school took, so
       * the tax has to come OUT of it: adding the rate on top invented
       * revenue nobody was charged and made the grand total larger than the
       * order it came from.
       */
      const gross = Number(line.total_price) || 0;
      const rate = Number(line.item?.tax_percent) || 0;
      // A rate of 0 is a zero-rated good and carries no tax; anything below 0
      // is not a rate at all, and dividing by it would put an Infinity in a
      // tax column rather than refusing.
      const tax = rate > 0 ? gross - gross / (1 + rate / 100) : 0;
      accumulate('Outward', documentId, line.item, sign * (gross - tax), sign * tax);
    };

    sRows.forEach((order) => {
      (order.items ?? []).forEach((line) => outward(order.id, line, 1));
    });

    srRows.forEach((entry) => {
      (entry.items ?? []).forEach((line) => outward(entry.id, line, -1));
    });

    /**
     * Which halves of the summary were actually read, carried on every row.
     *
     * The four tiles are calculated from the rows, and a side the Transaction
     * Type filter excluded produces none — so 'Inward Taxable' and 'Inward Tax'
     * read ₹0.00 under a Sales-only report, which is the exact
     * empty-versus-broken confusion this work exists to remove. The tiles need
     * to tell "we looked and there was nothing" from "we never looked", and
     * that is a fact about the report rather than about any row, so it rides
     * along on the rows: `ReportEngine` is shared with the examination reports
     * and hands a metric nothing but the data, and widening it to carry a
     * report-level flag would add a surface to another module to fix a bug in
     * this one.
     *
     * The honest limit: with no rows at all there is nothing to carry the flag,
     * and all four tiles read ₹0.00 — which is the genuinely-empty case anyway.
     */
    const sides: NonNullable<HsnSacRow['sides']> = { Inward: wantPurchases, Outward: wantSales };

    const rows: HsnSacRow[] = Array.from(buckets.values())
      .map((bucket) => {
        /*
         * The money is rounded first and the base is what is left after the
         * tax, rather than each being rounded on its own: the row's own columns
         * then add up, and `grand_total` matches the documents it was read from
         * to the extent the note at the head of this branch sets out.
         */
        const grand_total = round2(bucket.gross);
        const total_tax = round2(bucket.tax);
        /**
         * Nothing on a bill or an order records a place of supply, so every
         * line is treated as intra-state: the tax splits in two and IGST stays
         * zero. The halves are rounded independently and the second absorbs the
         * difference, so CGST + SGST is exactly the tax — the rule
         * `taxComponents` in features/fees/tax-policy.ts already applies,
         * because a document whose own columns disagree by a paisa is the kind
         * of thing that gets a return rejected.
         */
        const cgst = round2(total_tax / 2);

        return {
          direction: bucket.direction,
          sides,
          hsn_sac: bucket.hsn_sac,
          item_name: bucket.item_name,
          item_code: bucket.item_code,
          total_transactions: bucket.documents.size,
          taxable_amount: round2(grand_total - total_tax),
          cgst,
          sgst: round2(total_tax - cgst),
          igst: 0,
          total_tax,
          grand_total,
        };
      })
      // Direction leads the sort for the same reason it leads the key: the two
      // halves of the summary are read and filed separately.
      .sort(
        (a, b) =>
          a.direction.localeCompare(b.direction) ||
          /*
           * The uncoded bucket last, explicitly.
           *
           * Not by its name: '(' is 0x28 and sorts BEFORE every digit, so
           * leaving it to `localeCompare` would put the anomaly at the TOP of
           * a reader's return. One comparator, so the intent is visible.
           */
          Number(a.hsn_sac === UNCODED) - Number(b.hsn_sac === UNCODED) ||
          a.hsn_sac.localeCompare(b.hsn_sac) ||
          a.item_name.localeCompare(b.item_name)
      );
    data = rows;
  } else if (reportId === 'issue-report') {
    /*
     * `role` is read because the Audience column asserts one.
     *
     * The column used to be `requester_id ? 'staff' : '—'` — a restatement of
     * whether "Issued To" is an em-dash, and wrong besides: of the 137 issues
     * on file, 51 were requested by a profile whose role is 'staff' and 8 by
     * one whose role is 'admin' (the other 78 record no requester at all,
     * measured 2026-11-25). So eight rows said 'staff' about somebody who is
     * not. The role is now read and reported, which also gives the 'Staff
     * Issued' tile something true to count.
     */
    let q = supabase.from('inventory_issues').select(`
      id, issue_number, created_at, status, requester_id,
      store:inventory_stores(name),
      requester:profiles!requester_id(full_name, role),
      items:inventory_issue_items(
        quantity,
        item:inventory_items(id, name, category_id, category:inventory_categories(name))
      )
    `);

    /*
     * Newest first, because a report that arrives shuffled is not the same
     * report. Nothing ordered this query, so `selectAllBuilt` supplied its
     * default stabiliser — `order('id')` on a v4 uuid, which is as good as
     * random. Issues used to arrive in rough insertion order and started
     * arriving scrambled. PostgREST appends, so `created_at` leads and the
     * injected `id` stays the tiebreak it is meant to be.
     */
    q = q.order('created_at', { ascending: false });

    // The filters the issue itself can answer. Date and store are columns on
    // the row, so PostgREST narrows them; category and item live on the
    // embedded item, so they are applied once the lines are flattened.
    const issueDateFrom = dateFilterValue('date_from');
    const issueDateTo = dateFilterValue('date_to');
    const issueStoreId = filterValue('store_id');
    // `created_at` is a timestamptz and the database is on UTC, so both bounds
    // are stamped on the school's clock — see `startsOn`/`endsBefore`. A bare
    // date lost the first five and a half hours of the From day and a
    // 'T23:59:59Z' bound gained the same window of the day after the To day.
    if (issueDateFrom) q = q.gte('created_at', startsOn(issueDateFrom));
    if (issueDateTo) q = q.lt('created_at', endsBefore(issueDateTo));
    if (issueStoreId) q = q.eq('store_id', issueStoreId);

    /*
     * Paged, because this is a total.
     *
     * `inventory_issues` is read top-level and PostgREST stops at a thousand
     * rows in silence, so a school past that number would have been shown a
     * 'Total Issued' that looked finished and was not. There is no returns side
     * to read here: all 12 rows in `inventory_returns` carry
     * original_transaction_type = 'sales_order' and belong to the sales report.
     *
     * Not caught. The ceiling throws on purpose, and catching it here put the
     * table's "No records found" under a read that failed — see `rowsOf`.
     */
    const rawIssues: unknown[] = await selectAllBuilt(q, {
      label: 'reports/issue',
      ceilingMessage:
        'This report covers more than 100,000 issues. Narrow the date range and run it again.',
    });

    /*
     * Typed, rather than four more `any` callbacks.
     *
     * Only the fields this branch reads, and every one of them optional,
     * because that is what a PostgREST embed actually hands back: a left join
     * gives `null` for a missing `profiles` row and an absent `inventory_items`
     * row makes `item` null, which is why every read below is guarded. Named
     * after the shape the `HsnItem`/`HsnBucket` pair above established for the
     * same job.
     */
    interface IssueItem {
      id?: string | null;
      name?: string | null;
      category_id?: string | null;
      category?: { name?: string | null } | null;
    }
    interface IssueLine {
      quantity?: number | null;
      item?: IssueItem | null;
    }
    interface IssueRecord {
      id: string;
      issue_number?: string | null;
      created_at?: string | null;
      status?: string | null;
      requester_id?: string | null;
      store?: { name?: string | null } | null;
      requester?: { full_name?: string | null; role?: string | null } | null;
      items?: IssueLine[] | null;
    }

    data = (rawIssues as IssueRecord[]).flatMap((issue) =>
      (issue.items ?? []).map((line) => ({
        id: issue.id,
        issue_number: issue.issue_number,
        date: issue.created_at,
        item_name: line.item?.name || 'Unknown',
        category_name: line.item?.category?.name || 'Unknown',
        category_id: line.item?.category_id,
        item_id: line.item?.id,
        quantity: line.quantity,
        // Most issues on file have no requester at all. "System User" named
        // somebody who does not exist on every one of those rows; an
        // em-dash says what is true, which is that nobody was recorded.
        // Carried for the 'Staff Issued' metric, which counts distinct PEOPLE.
        // Deliberately absent from `columns` — it is an id, not something to show.
        requester_id: issue.requester_id ?? null,
        requester_name: issue.requester?.full_name || '—',
        /**
         * The requesting profile's OWN role, not an assumption about it.
         *
         * An issue records a requesting PROFILE, and no profile in this system
         * carries the role 'student' — students are rows in `students`,
         * reachable from an issue by nothing. So the role is as close to an
         * audience as this report can get, and it is read rather than guessed:
         * see the note on the query above for the eight rows the guess got
         * wrong. An em-dash where no requester was recorded; an em-dash too
         * where one was recorded and carries no role, which is a profile the
         * report cannot describe rather than a staff member.
         */
        requester_role: issue.requester?.role || '—',
        store_name: issue.store?.name || '',
        status: issue.status
      }))
    );

    const issueCategoryId = filterValue('category_id');
    const issueItemId = filterValue('item_id');
    if (issueCategoryId) data = data.filter((row) => row.category_id === issueCategoryId);
    if (issueItemId) data = data.filter((row) => row.item_id === issueItemId);
  } else if (reportId === 'sales-report' || reportId === 'item-sales') {
    /*
     * No customer, and no column pretending there is one.
     *
     * This used to embed `customer:profiles!customer_id(full_name, role)` and
     * put a Customer and a Customer Type column on screen. `customer_id` is
     * NULL on all 845 sales orders, so the embed fetched nothing and both
     * columns rendered an em-dash on every row of every page — and it is NULL
     * by construction, not by chance: grepping the repo, nothing outside this
     * report mentions `inventory_sales_orders.customer_id` at all, so no screen
     * or action in the application ever writes it. That is the same reasoning
     * that removed this report's Class, Section and Student Status filters: a
     * column that cannot say anything is worse than an absent one, because a
     * person reads the em-dashes as "walk-in sales" rather than as "this is not
     * recorded". The embed goes with them, so the query stops joining
     * `profiles` 845 times for nothing.
     */
    let q = supabase.from('inventory_sales_orders').select(`
      id, order_number, created_at, status, total_amount,
      store:inventory_stores(name),
      items:inventory_sales_order_items(
        quantity, total_price,
        item:inventory_items(id, name, category_id, tax_percent, tax_rate_id, category:inventory_categories(name))
      )
    `);

    /*
     * Returns are a table with rows in it.
     *
     * `transaction_type` used to be the literal 'Sales' on every row, which
     * made the report's 'Sales Returns' metric permanently ₹0 and 'Net Sales'
     * identical to 'Total Sales'. `inventory_returns` exists (0083) and carries
     * 12 processed rows, every one of them
     * original_transaction_type = 'sales_order' and every one linked to a real
     * sales order — so the returns are read rather than the metrics dropped.
     * The filter is on that column, not on the table: an issue return would
     * belong to the issue report and there are none on file.
     *
     * The same status rule on both sides — drafts and cancellations out,
     * NULL-safely, see `LIVE_DOCUMENT`. One rule on both, because excluding a
     * draft return while keeping a draft sale would make the two columns
     * disagree. All 845 orders and all 12 returns on file are live, so nothing
     * on screen changes today. The HSN/SAC summary reads the same sales orders
     * under the same rule, which is what keeps the two reports' output tax
     * equal for a period.
     */
    let rq = supabase.from('inventory_returns').select(`
      id, return_number, created_at, status, store_id,
      store:inventory_stores(name),
      items:inventory_return_items(
        quantity, total_price,
        item:inventory_items(id, name, category_id, tax_percent, tax_rate_id, category:inventory_categories(name))
      )
    `).eq('original_transaction_type', 'sales_order');

    q = q.or(LIVE_DOCUMENT);
    rq = rq.or(LIVE_DOCUMENT);

    /*
     * Newest first, both of them, for the reason the issue query above is:
     * neither was ordered, so `selectAllBuilt` stabilised the paging with
     * `order('id')` on a v4 uuid and the report started arriving shuffled.
     * PostgREST appends, so `created_at` leads and the injected `id` stays the
     * tiebreak. Both tables carry it, and a sale and a return interleave by
     * date in the one table on screen.
     */
    q = q.order('created_at', { ascending: false });
    rq = rq.order('created_at', { ascending: false });

    // Date and store are columns on the order; category, item and tax rate
    // live on the embedded item and are applied after flattening. Both date
    // columns are timestamptz on a UTC database, so both bounds are stamped on
    // the school's clock — see `startsOn`/`endsBefore`.
    const salesDateFrom = dateFilterValue('date_from');
    const salesDateTo = dateFilterValue('date_to');
    const salesStoreId = filterValue('store_id');
    if (salesDateFrom) {
      q = q.gte('created_at', startsOn(salesDateFrom));
      rq = rq.gte('created_at', startsOn(salesDateFrom));
    }
    if (salesDateTo) {
      q = q.lt('created_at', endsBefore(salesDateTo));
      rq = rq.lt('created_at', endsBefore(salesDateTo));
    }
    if (salesStoreId) {
      q = q.eq('store_id', salesStoreId);
      rq = rq.eq('store_id', salesStoreId);
    }

    /**
     * The tax contained in the price, not a tax added to it.
     *
     * `total_price` is what the school took: it equals quantity x unit_price on
     * all 5,939 sales lines, and the order's `total_amount` equals the sum of
     * those lines on all 845 orders, with no tax column anywhere on either
     * table. So the GST on the supply is already inside the money, and it comes
     * out with base = amount / (1 + rate/100). Adding `amount x rate/100` on
     * top, as this did, reported tax the customer was never charged. The rate
     * is the item's own `tax_percent` — 0 on 14 of the 105 items, which is a
     * zero-rated good on file and so an honest ₹0 rather than an assumption.
     */
    const containedTax = (amount: number, rate: number) =>
      rate > 0 ? Math.round((amount - amount / (1 + rate / 100)) * 100) / 100 : 0;

    /*
     * Paged: `inventory_sales_orders` already holds 845 rows and PostgREST
     * stops a top-level read at a thousand without saying so, which would
     * have put a short total under a finished-looking report.
     *
     * Not caught. The ceiling throws on purpose, and catching it here put the
     * table's "No records found" under a read that failed — see `rowsOf`.
     */
    const [rawSales, rawReturns] = await Promise.all([
      selectAllBuilt(q, {
        label: 'reports/sales',
        ceilingMessage:
          'This report covers more than 100,000 sales orders. Narrow the date range and run it again.',
      }),
      selectAllBuilt(rq, {
        label: 'reports/sales/returns',
        ceilingMessage:
          'This report covers more than 100,000 sales returns. Narrow the date range and run it again.',
      }),
    ]);

    /*
     * Typed, rather than six more `any` callbacks. Only the fields this branch
     * reads, every one of them optional, because a PostgREST embed is a left
     * join: an absent `inventory_items` row makes `item` null, which is why
     * every read below is guarded. Named after the shape the `HsnItem` /
     * `HsnBucket` pair in the HSN branch established for the same job.
     *
     * ── Why the cast below goes through `unknown` ─────────────────────────
     * `src/types/database.ts` is hand-maintained, and its `TableDef` helper
     * sets `Relationships: []` for EVERY table in the schema. supabase-js
     * builds its embed types from that list, so an embedded select infers as
     * `SelectQueryError<"could not find the relation between …">` even where
     * the foreign key plainly exists — all four of the keys this branch embeds
     * through are real constraints on the live database, checked 2026-11-25.
     * So the inferred type cannot be narrowed to these interfaces directly;
     * `as unknown as` is the same escape the HSN branch above takes, and it is
     * why the rest of this file reaches for `any` instead.
     */
    interface SaleItem {
      id?: string | null;
      name?: string | null;
      category_id?: string | null;
      tax_percent?: number | string | null;
      tax_rate_id?: string | null;
      category?: { name?: string | null } | null;
    }
    interface SaleLine {
      quantity?: number | null;
      total_price?: number | string | null;
      item?: SaleItem | null;
    }
    interface SaleDocument {
      id: string;
      order_number?: string | null;
      return_number?: string | null;
      created_at?: string | null;
      status?: string | null;
      store?: { name?: string | null } | null;
      items?: SaleLine[] | null;
    }
    /** The parts of a row that come from the document rather than the line. */
    interface DocumentHead {
      id: string;
      number?: string | null;
      date?: string | null;
      type: 'Sales' | 'Return';
      store_name: string;
      status?: string | null;
    }

    const line = (head: DocumentHead, ti: SaleLine) => {
      const total = Number(ti.total_price) || 0;
      const tax = containedTax(total, Number(ti.item?.tax_percent) || 0);
      /**
       * A return's figures are NEGATIVE, so that the columns add up to the
       * tiles above them.
       *
       * They used to be emitted positive while every tile netted them, and
       * nothing but the Type cell said which way a row pointed. Summing the
       * Total Amount column over the whole table gave ₹27,88,830.00 while 'Net
       * Sales' said ₹27,78,490.00 — exactly twice the ₹5,170.00 of returns,
       * because the column added what the tile subtracted. A reader who checks
       * a report by adding a column must get the figure the report shows, and
       * the only alternative (a tile that sums the column as printed) would
       * count a refund as a second sale.
       *
       * Quantity goes with the money for the same reason: 'Net Quantity' is
       * net, and a column of positive quantities will not reach it.
       */
      const sign = head.type === 'Return' ? -1 : 1;

      return {
        id: head.id,
        invoice_number: head.number,
        date: head.date,
        transaction_type: head.type,
        item_name: ti.item?.name || 'Unknown',
        category_name: ti.item?.category?.name || 'Unknown',
        category_id: ti.item?.category_id,
        tax_rate_id: ti.item?.tax_rate_id,
        quantity: sign * (Number(ti.quantity) || 0),
        store_name: head.store_name,
        // Taxable value is carried so the row's own columns add up: a reader
        // can see that the tax is inside the total rather than beside it.
        taxable_amount: sign * (Math.round((total - tax) * 100) / 100),
        tax_amount: sign * tax,
        total_amount: sign * total,
        status: head.status
      };
    };

    data = (rawSales as unknown as SaleDocument[]).flatMap((order) =>
      (order.items ?? []).map((item) =>
        line(
          {
            id: order.id,
            number: order.order_number,
            date: order.created_at,
            type: 'Sales',
            store_name: order.store?.name || '',
            status: order.status
          },
          item
        )
      )
    );

    data = data.concat(
      (rawReturns as unknown as SaleDocument[]).flatMap((entry) =>
        (entry.items ?? []).map((item) =>
          line(
            {
              id: entry.id,
              number: entry.return_number,
              date: entry.created_at,
              type: 'Return',
              store_name: entry.store?.name || '',
              status: entry.status
            },
            item
          )
        )
      )
    );

    const salesCategoryId = filterValue('category_id');
    const salesTaxId = filterValue('tax_id');
    if (salesCategoryId) data = data.filter((row) => row.category_id === salesCategoryId);
    if (salesTaxId) data = data.filter((row) => row.tax_rate_id === salesTaxId);
  } else {
    // Normal query logic for stock-status, under-excess-stock, item-purchase
    let query = supabase.from(config.viewName).select('*');

    config.filters.forEach((filter: FilterDefinition) => {
      const value = filterValue(filter.id);
      if (!value) return;
      if (reportId === 'under-excess-stock' && filter.id === 'stock_type') {
        if (value === 'understock') {
          query = query.not('minimum_stock', 'is', null).lt('current_stock', 'minimum_stock' as unknown as number);
        } else if (value === 'excess') {
          query = query.not('maximum_stock', 'is', null).gt('current_stock', 'maximum_stock' as unknown as number);
        }
      } else {
        query = query.eq(filter.id, value);
      }
    });

    if (config.defaultSort) {
      query = query.order(config.defaultSort.id, { ascending: !config.defaultSort.desc });
    }

    /*
     * Paged, with a tiebreak this relation actually has.
     *
     * The excuse for leaving this read unpaged was that these reports read a
     * view whose grain is one row per item per store rather than one per
     * transaction, so the ceiling is a shape away. That is true of the two that
     * read `vw_inventory_stock_status` — 109 rows — and NOT of Item Purchase,
     * which reads `inventory_items` and grows with the catalogue. So the shape
     * argument is kept where it holds and the read is paged anyway: a ceiling
     * nobody is near is still a ceiling, and `selectAllBuilt` says so out loud
     * instead of returning the first thousand rows of a total.
     *
     * `orderBy: null` is not optional here — see `PAGE_STABILISER` for the 400
     * the default `order('id')` produces on a view with no id column.
     */
    (PAGE_STABILISER[config.viewName as string] ?? ['id']).forEach((column) => {
      query = query.order(column, { ascending: true });
    });

    data = (await selectAllBuilt(query, {
      label: `reports/${reportId}`,
      orderBy: null,
      ceilingMessage:
        'This report covers more than 100,000 rows. Narrow it with the filters and run it again.',
    })) as any[];
  }

  /*
   * The options behind every dropdown any of these reports offers.
   *
   * None of them swallows a failure: three go through `rowsOf` and the items
   * read through `selectAllBuilt`, which raises on its own account. Either way
   * a failure is raised rather than
   * turned into an empty dropdown — which is the same swallow `rowsOf` was
   * written to end, and it was still happening three lines below it: the
   * `{ data }` destructuring dropped `error` on the floor, so a 400 on the
   * tax-rate read rendered the Tax filter as an empty list and said nothing.
   * An empty dropdown reads as "this school has no tax rates".
   *
   * `classes` is gone. No config declares a `class_id` or `section_id` filter
   * any more — they were removed from the sales and issue reports because a
   * sales order and an issue both record a PROFILE and never a student — so
   * the read and the `class_id` options it fed were work done for a control
   * that no longer renders anywhere.
   */
  const [storesRaw, categoriesRaw, itemsRaw, taxRatesRaw] = await Promise.all([
    supabase.from('inventory_stores').select('id, name'),
    supabase.from('inventory_categories').select('id, name'),
    // Paged: a school's catalogue is the one of these four that can pass 1,000
    // (105 today, against 4 stores / 10 categories / 5 tax rates). An Item
    // dropdown silently missing its tail is the same class of quiet wrong
    // answer as a report that stops at 1,000 rows.
    selectAllBuilt(supabase.from('inventory_items').select('id, name'), {
      label: 'filters/items',
      ceilingMessage: 'This school has more than 100,000 items.',
    }),
    supabase.from('inventory_tax_rates').select('id, name, percentage')
  ]);

  const stores = rowsOf('filters/stores', storesRaw);
  const storeOptions = stores.map((s) => ({ label: s.name, value: s.id }));

  const filterOptions: Record<string, { label: string; value: string }[]> = {
    store_id: storeOptions,
    // The Item Transfer report asks for its two stores by their own ids, and
    // only `store_id` was supplied — so From Store and To Store rendered as
    // dropdowns with nothing in them but "All". Both are the same list of
    // stores the report already filters on, under the names the config uses.
    from_store_id: storeOptions,
    to_store_id: storeOptions,
    category_id: rowsOf('filters/categories', categoriesRaw).map((c) => ({ label: c.name, value: c.id })),
    item_id: (itemsRaw as { id: string; name: string }[]).map((i) => ({ label: i.name, value: i.id })),
    // The sales report's Tax filter had no options behind it, so it rendered as
    // a dropdown with nothing in it. A sales line carries no tax of its own, so
    // the rate it is filtered by is the one on the item.
    tax_id: rowsOf('filters/tax-rates', taxRatesRaw).map((t) => ({ label: `${t.name} (${t.percentage}%)`, value: t.id })),
  };

  /**
   * `reportId` and not `config`.
   *
   * The config carries `cell:` renderers and `calculate:` metrics, and a
   * function cannot cross into a client component — it fails at render, React
   * swallows it, and the page answers 200 with no report on it. `ReportView`
   * is on the client and resolves the config from the id itself.
   */
  return (
    <ReportView
      reportId={reportId}
      data={data || []}
      filterOptions={filterOptions}
      schoolName={session.school?.name ?? undefined}
    />
  );
}
