import type { ReportConfig } from '../types';

export interface SalesRow {
  id: string;
  invoice_number: string;
  date: string;
  transaction_type: string;
  item_name: string;
  category_name: string;
  quantity: number;
  store_name: string;
  /** `total_amount` less the tax inside it. The price here is tax-inclusive. */
  taxable_amount: number;
  tax_amount: number;
  total_amount: number;
  status: string;
  /**
   * Carried for the Item Category and Tax filters, and shown by nothing.
   *
   * Both live on the embedded `inventory_items` row rather than on the sales
   * order, so PostgREST cannot narrow by them — the page flattens the lines
   * first and then filters on these ids. They are part of the row the page
   * emits and so they belong in this type; they are deliberately absent from
   * `columns`, where a raw uuid would be noise beside the name next to it.
   * Optional because an item embed can come back null.
   *
   * `item_id` was here too and was read by nothing: this report has no Item
   * filter — Item Category and Tax are the two the embedded item answers — so
   * it was a uuid emitted on every one of nearly six thousand rows for no
   * reader. The Item filter belongs on the HSN/SAC summary and the issue
   * report, which both have one.
   */
  category_id?: string | null;
  tax_rate_id?: string | null;
}

/**
 * A plain sum, because the ROW is what carries the sign now.
 *
 * This used to subtract a 'Return' row and add a 'Sales' one, while the page
 * emitted a return's quantity and money as POSITIVE. The arithmetic was right
 * and the screen was not: summing the Total Amount column over the table gave
 * ₹27,88,830.00 where 'Net Sales' said ₹27,78,490.00 — out by exactly twice the
 * ₹5,170.00 of returns, because the column added what this helper subtracted,
 * and only the Type cell said which way a row pointed. The page negates a
 * return's four figures instead, so a reader who checks the report by adding a
 * column gets the figure the report shows, and this is left as the sum it
 * became.
 */
const net = (rows: SalesRow[], pick: (row: SalesRow) => number) =>
  rows.reduce((sum, row) => sum + pick(row), 0);

export const salesReportConfig: ReportConfig<SalesRow> = {
  id: 'item-sales',
  title: 'Sales Report',
  description: 'Item sales and sales returns, with the tax each price already contains. A return is shown as a negative line, so the columns add up to the totals above them.',
  viewName: 'inventory_sales_orders' as any, // Mapped locally
  /**
   * Only the five the data can answer.
   *
   * Class, Section, Student Status, Show Sales Return, Show Visitor Sales and
   * Include Kit Items used to render here and narrow nothing — the page never
   * read any of them, and four of the six have nothing to read: a sales order
   * records a customer PROFILE and no student, so there is no class, no section
   * and no student status on it, and no visitor/student distinction either; and
   * a sales line references an item, never a kit. A control that cannot change
   * the answer is worse than an absent one, because a person trusts it.
   *
   * Show Sales Return is the one that was answerable: `inventory_returns` has
   * rows, and the page reads them now. They are simply always included and
   * marked in the Type column, rather than hidden behind a switch — a return is
   * part of what the school sold, and 'Net Sales' needs it.
   *
   * The Customer and Customer Type COLUMNS went the same way, for the same
   * reason: `inventory_sales_orders.customer_id` is NULL on all 845 orders and
   * nothing in the application outside this report so much as names the column,
   * so both rendered an em-dash on every row. A column of em-dashes reads as
   * "these were walk-in sales", which is a claim the data does not make. If a
   * till that records a buyer is ever built, the embed and the two columns come
   * back together.
   */
  filters: [
    { id: 'date_from', label: 'From Date', type: 'date' },
    { id: 'date_to', label: 'To Date', type: 'date' },
    { id: 'category_id', label: 'Item Category', type: 'select' },
    { id: 'store_id', label: 'Store', type: 'select' },
    { id: 'tax_id', label: 'Tax', type: 'select' },
  ],
  columns: [
    { accessorKey: 'invoice_number', header: 'Invoice Number' },
    { accessorKey: 'date', header: 'Date' },
    { accessorKey: 'transaction_type', header: 'Type' },
    { accessorKey: 'item_name', header: 'Item Name' },
    { accessorKey: 'category_name', header: 'Category' },
    // Negative on a return, in all four of these: the column has to add up to
    // the tile above it, and the Type cell beside it says why the figure is
    // signed the way it is.
    { accessorKey: 'quantity', header: 'Qty' },
    { accessorKey: 'store_name', header: 'Store' },
    // Taxable Value sits beside the Tax so the two and the Total can be seen to
    // add up. The price recorded is tax-inclusive, so Tax is contained in Total
    // rather than owed on top of it, and without the base column a reader had
    // no way to tell which of the two it was.
    { accessorKey: 'taxable_amount', header: 'Taxable Value' },
    { accessorKey: 'tax_amount', header: 'Tax' },
    { accessorKey: 'total_amount', header: 'Total Amount' },
    { accessorKey: 'status', header: 'Status' }
  ],
  metrics: [
    { id: 'total_sales', label: 'Total Sales', calculate: (data) => net(data.filter(d => d.transaction_type === 'Sales'), (r) => r.total_amount), format: (v) => `₹${Number(v).toFixed(2)}` },
    // Negated, because the rows are: a tile headed 'Sales Returns' names how
    // much came back, which is a magnitude, and `-(-5170)` is the ₹5,170.00 a
    // reader expects to see beside Total Sales and Net Sales.
    { id: 'sales_returns', label: 'Sales Returns', calculate: (data) => -net(data.filter(d => d.transaction_type === 'Return'), (r) => r.total_amount), format: (v) => `₹${Number(v).toFixed(2)}` },
    { id: 'net_sales', label: 'Net Sales', calculate: (data) => net(data, (r) => r.total_amount), format: (v) => `₹${Number(v).toFixed(2)}` },
    { id: 'total_items', label: 'Total Items', calculate: (data) => new Set(data.map(d => d.item_name)).size },
    // Net, both of them, and net is now simply what the columns add up to: a
    // return's quantity and tax are negative on the row, so a refunded item
    // cannot be counted as a second sale or its refunded tax as more tax
    // collected, on the tile OR in the column beneath it.
    { id: 'net_quantity', label: 'Net Quantity', calculate: (data) => net(data, (r) => r.quantity) },
    { id: 'net_tax', label: 'Net Tax', calculate: (data) => net(data, (r) => r.tax_amount), format: (v) => `₹${Number(v).toFixed(2)}` }
  ]
};
