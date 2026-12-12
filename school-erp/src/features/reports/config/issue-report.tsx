import type { ReportConfig } from '../types';

export interface IssueRow {
  id: string;
  issue_number: string;
  date: string;
  item_name: string;
  category_name: string;
  quantity: number;
  /** For the 'Staff Issued' metric only; not a column. */
  requester_id?: string | null;
  requester_name: string;
  /**
   * The requesting profile's OWN `role`, or an em-dash.
   *
   * This was `audience_type` and the page set it to `requester_id ? 'staff' :
   * '—'` — a restatement of whether "Issued To" is an em-dash, dressed up as a
   * fact about who was issued to. It was also wrong: of the 137 issues on file,
   * 51 name a requester whose role is 'staff' and 8 name one whose role is
   * 'admin' (checked 2026-11-25), so eight rows called an administrator staff.
   * `profiles.role` is read now and reported as itself.
   */
  requester_role: string;
  store_name: string;
  status: string;
  /**
   * Carried for the Item Category and Item filters, and shown by nothing.
   *
   * Both live on the embedded `inventory_items` row rather than on the issue,
   * so PostgREST cannot narrow by them — the page flattens the lines first and
   * then filters on these two ids. They are part of the row the page emits and
   * so they belong in this type; they are deliberately absent from `columns`,
   * where a raw uuid would be noise beside the name next to it. Optional
   * because an item embed can come back null.
   */
  category_id?: string | null;
  item_id?: string | null;
}

export const issueReportConfig: ReportConfig<IssueRow> = {
  id: 'issue-report',
  title: 'Issue Report',
  description: 'Inventory issues across stores, items and categories, with the role each requester holds.',
  viewName: 'inventory_issues' as any, // Mapped locally
  /**
   * Only the five the data can answer.
   *
   * Issue Type, Audience, Class and Section used to render here and narrow
   * nothing — the page never read them, and none of them has anything to read:
   * the report queries `inventory_issues` alone, so every row is an issue and
   * never a return, and an issue records a requesting PROFILE, which is never a
   * student and so belongs to no class or section. A control that cannot change
   * the answer is worse than an absent one, because a person trusts it.
   */
  filters: [
    { id: 'date_from', label: 'From Date', type: 'date' },
    { id: 'date_to', label: 'To Date', type: 'date' },
    { id: 'category_id', label: 'Item Category', type: 'select' },
    { id: 'item_id', label: 'Item', type: 'select', dependsOn: { field: 'category_id' } },
    { id: 'store_id', label: 'Store', type: 'select' },
  ],
  columns: [
    { accessorKey: 'issue_number', header: 'Issue Number' },
    { accessorKey: 'date', header: 'Date' },
    { accessorKey: 'item_name', header: 'Item Name' },
    { accessorKey: 'category_name', header: 'Category' },
    { accessorKey: 'quantity', header: 'Quantity' },
    { accessorKey: 'requester_role', header: 'Requester Role' },
    { accessorKey: 'requester_name', header: 'Issued To' },
    { accessorKey: 'store_name', header: 'Store' },
    { accessorKey: 'status', header: 'Status' }
  ],
  /**
   * Two tiles, because the other two could never have been anything but 0.
   *
   * 'Total Returned' filtered on a Type column the page set to the literal
   * 'Issue' on every row, and 'Students Issued' on an audience the page can
   * never read as 'student' — an issue records a requesting PROFILE and the
   * student roll is not reachable from one. Both were 0 by construction, which
   * reads as "nothing was returned" and "no student was issued anything" rather
   * than as "this report cannot say". The Type column went with them.
   *
   * 'Staff Issued' survives, and now means what it says: it counts distinct
   * requesters whose profile role actually IS 'staff', read off the profile,
   * rather than everybody who happened to have a requester recorded. On the
   * data as it stands that excludes the 8 issues raised by an admin.
   *
   * Checked before dropping them: `inventory_returns` does exist and does have
   * rows, but all 12 carry original_transaction_type = 'sales_order' — they are
   * sales returns, and the sales report reads them. Nothing in the schema or
   * the data records a return against an issue, so there is no honest figure to
   * put here. 'Total Issued' no longer filters by a type at all: every row this
   * report has is an issue.
   */
  metrics: [
    { id: 'total_issued', label: 'Total Issued', calculate: (data) => data.reduce((sum, r) => sum + r.quantity, 0) },
    {
      id: 'staff_count',
      label: 'Staff Issued',
      /*
       * Distinct requester IDS, not names. Two staff sharing a `full_name`
       * counted once, and a name collision is a known fact of this database.
       * `requester_id` is already carried on the row for the filters.
       */
      calculate: (data) =>
        new Set(
          data.filter((d) => d.requester_role === 'staff').map((d) => d.requester_id ?? d.requester_name),
        ).size,
    }
  ]
};
