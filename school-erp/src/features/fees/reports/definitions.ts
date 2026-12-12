import type { ReportShape, ReportTone } from '@/components/shared/report-thumbnail';
import type { PageKey } from '@/lib/auth/permissions';

/**
 * The fee report catalogue.
 *
 * ── Why this module looks like admission's and not like the old page ───────
 * `/fees/reports` was one hand-built dashboard: a date range, four figures and
 * four breakdown tables. It is a good screen and it still exists — as
 * "Collection dashboard" in the Collection group — but it was also the whole of
 * fee reporting, which meant every other question a school asks about money
 * ("which cheques are still uncleared", "who has not paid", "what did each
 * counter take") had no answer anywhere in the app.
 *
 * The shape here is the one `admission`, `library`, `students` and `staff`
 * already use, deliberately: one catalogue, one query module keyed by the same
 * slugs, one screen that renders any of them, one Excel/CSV/Print bar. A clerk
 * who has learnt where the filters and the export buttons are on the staff
 * reports does not have to learn a second arrangement here.
 *
 * This file is client-safe on purpose — the index page, the filter bar and the
 * export filename all read from it, and `queries.ts` is keyed by these slugs.
 */

export type ReportFormat = 'text' | 'number' | 'currency' | 'date' | 'percent';

export interface ReportColumn {
  key: string;
  label: string;
  format?: ReportFormat;
  /** Summed into the footer strip. Only meaningful for number and currency. */
  total?: boolean;
}

export type ReportCell = string | number | boolean | null;
export type ReportRow = Record<string, ReportCell>;

export interface ReportResult {
  columns: ReportColumn[];
  rows: ReportRow[];
  /** Headline figures, shown above the table. */
  highlights: { label: string; value: string }[];
  /**
   * What the numbers do NOT include, and why.
   *
   * Never left empty by accident. A fee report that silently drops rows — a
   * cancelled receipt, a head nobody mapped to a ledger, a range longer than
   * the row cap — is worse than one that refuses, because the figure it
   * produces is the one somebody puts in front of a trustee.
   */
  caveats: string[];
}

/**
 * Every filter any fee report understands. Each report declares the ones it
 * offers; a key a report does not declare is never sent and never read.
 */
export interface ReportFilters {
  /** Inclusive ISO dates, against whatever date the report considers its own. */
  from: string | null;
  to: string | null;
  classId: string | null;
  /** A `student_fee_categories.id` — the price list a child is billed on. */
  categoryId: string | null;
  /** A `fee_types.id` — one head. */
  feeTypeId: string | null;
  ledgerId: string | null;
  /** A `PaymentMode`. */
  mode: string | null;
  /** Report-specific; each definition names its own options. */
  status: string | null;
  /** A `profiles.id` — who keyed the receipt. */
  collectedBy: string | null;
  bankAccountId: string | null;
  /** Defaulters only: the floor, in rupees, under which a balance is not chased. */
  minOutstanding: string | null;
  /** Custom report only: the ticked column ids, comma separated. */
  fields: string | null;
}

export type FilterKey = keyof ReportFilters;

export const EMPTY_FILTERS: ReportFilters = {
  from: null,
  to: null,
  classId: null,
  categoryId: null,
  feeTypeId: null,
  ledgerId: null,
  mode: null,
  status: null,
  collectedBy: null,
  bankAccountId: null,
  minOutstanding: null,
  fields: null,
};

export type ReportGroup =
  | 'Collection'
  | 'Outstanding'
  | 'Concessions'
  | 'Adjustments'
  | 'Banking'
  | 'Masters';

export const REPORT_GROUPS: ReportGroup[] = [
  'Collection',
  'Outstanding',
  'Concessions',
  'Adjustments',
  'Banking',
  'Masters',
];

/** One plain sentence per group, and the colour its cards are drawn in. */
export const GROUP_PRESENTATION: Record<
  ReportGroup,
  { blurb: string; tone: ReportTone }
> = {
  Collection: {
    blurb: 'What was received, receipt by receipt, and totalled every way a school asks for.',
    tone: 'success',
  },
  Outstanding: {
    blurb: 'What has not come in: who owes, how much, and how far past due.',
    tone: 'warning',
  },
  Concessions: {
    blurb: 'Money the school chose not to charge, covering concessions granted and fees waived.',
    tone: 'info',
  },
  Adjustments: {
    blurb: 'Money that went back out, or was never really taken: refunds and reversals.',
    tone: 'danger',
  },
  Banking: {
    blurb: 'Cheques, drafts and the bank account the money was credited to.',
    tone: 'primary',
  },
  Masters: {
    blurb: 'The price list itself: heads, structures and who is billed on what.',
    tone: 'neutral',
  },
};

export interface ReportDefinition {
  slug: string;
  title: string;
  /**
   * What question the report answers, in one sentence of ordinary English.
   *
   * Written for the clerk who runs it, not for whoever built the table it reads
   * from: no column names and no jargon. `source` carries the technical answer.
   */
  description: string;
  group: ReportGroup;
  /** The sketch on its card, so a report is recognised before it is opened. */
  shape: ReportShape;
  page: PageKey;
  filters: FilterKey[];
  /** What the report reads, so a wrong number can be traced to its source. */
  source: string;
  /**
   * A bespoke screen rather than a generated table.
   *
   * The collection dashboard and the category-change register are real pages
   * that predate this catalogue and answer their questions better than a flat
   * table would. They are listed so the index is the whole of fee reporting,
   * and they link out rather than being re-implemented badly.
   */
  path?: string;
  /**
   * Filters this report cannot run without.
   *
   * Only the dues reports have any: what a school has CHARGED is computed per
   * student from the price list, the schedule and every concession that reaches
   * them, so it is answered a class at a time. A school-wide version would have
   * to sample or approximate, and it would be the most trusted number on the
   * page.
   */
  requires?: FilterKey[];
  /** The `status` control's own options, since every report means a different thing by it. */
  statusLabel?: string;
  statusAllLabel?: string;
  statusOptions?: { value: string; label: string }[];
}

const PERIOD: FilterKey[] = ['from', 'to'];

export const FEE_REPORTS: ReportDefinition[] = [
  /* ---- Collection ------------------------------------------------------- */
  {
    slug: 'collection-dashboard',
    title: 'Collection dashboard',
    description:
      'The headline figures for a period, with day-by-day bars and the four breakdowns beneath them.',
    group: 'Collection',
    shape: 'daybars',
    page: 'fees',
    filters: PERIOD,
    source: 'fee_receipts and their allocations',
    path: '/fees/reports/summary',
  },
  {
    slug: 'receipt-register',
    title: 'Receipt register',
    description: 'Every receipt taken in a period, showing who paid, how they paid, and how much.',
    group: 'Collection',
    shape: 'receipts',
    page: 'fees',
    filters: [...PERIOD, 'classId', 'mode', 'collectedBy', 'status'],
    source: 'fee_receipts, by the day the money arrived',
    statusLabel: 'Receipts',
    statusAllLabel: 'Live only (default)',
    statusOptions: [
      { value: 'cancelled', label: 'Cancelled only' },
      { value: 'all', label: 'Live and cancelled' },
    ],
  },
  {
    slug: 'daily-collection',
    title: 'Day-wise collection',
    description: 'One row per day: how many receipts, how much fee, how much late fee.',
    group: 'Collection',
    shape: 'daybars',
    page: 'fees',
    filters: [...PERIOD, 'classId', 'mode'],
    source: 'fee_receipts, grouped by paid_on',
  },
  {
    slug: 'monthly-collection',
    title: 'Month-wise collection',
    description: 'The same figures a month at a time, for a year read at a glance.',
    group: 'Collection',
    shape: 'bars',
    page: 'fees',
    filters: [...PERIOD, 'classId', 'mode'],
    source: 'fee_receipts, grouped by calendar month',
  },
  {
    slug: 'head-wise-collection',
    title: 'Head-wise collection',
    description: 'What each fee head actually brought in, from the lines every receipt settled.',
    group: 'Collection',
    shape: 'bars',
    page: 'fees',
    filters: [...PERIOD, 'classId', 'ledgerId'],
    source: 'fee_receipt_allocations, grouped by fee head',
  },
  {
    slug: 'ledger-wise-collection',
    title: 'Ledger-wise collection',
    description: 'The same money grouped the way the accounts are kept, with income shown separately from deposits.',
    group: 'Collection',
    shape: 'matrix',
    page: 'fees',
    filters: [...PERIOD, 'classId'],
    source: 'fee_receipt_allocations, grouped by the ledger each head reports to',
  },
  {
    slug: 'class-wise-collection',
    title: 'Class-wise collection',
    description: 'Where the money came from, with one row for each class.',
    group: 'Collection',
    shape: 'bars',
    page: 'fees',
    filters: [...PERIOD, 'mode'],
    source: 'fee_receipts, grouped by the class on the receipt',
  },
  {
    slug: 'mode-wise-collection',
    title: 'Mode-wise collection',
    description: 'Cash, cheque, online and the other payment methods, including those that collected nothing.',
    group: 'Collection',
    shape: 'donut',
    page: 'fees',
    filters: [...PERIOD, 'classId'],
    source: 'fee_receipts, grouped by payment mode',
  },
  {
    slug: 'collector-wise-collection',
    title: 'Counter-wise collection',
    description: 'What each person on the counter took, and over how many receipts.',
    group: 'Collection',
    shape: 'people',
    page: 'fees',
    filters: [...PERIOD, 'classId', 'mode'],
    source: 'fee_receipts, grouped by who keyed them',
  },
  {
    slug: 'installment-wise-collection',
    title: 'Instalment-wise collection',
    description: 'Which instalment each rupee closed, head by head.',
    group: 'Collection',
    shape: 'matrix',
    page: 'fees',
    filters: [...PERIOD, 'classId', 'feeTypeId'],
    source: 'fee_receipt_allocations, grouped by instalment',
  },

  /* ---- Outstanding ------------------------------------------------------ */
  {
    slug: 'class-dues',
    title: 'Student-wise dues',
    description: 'For one class, one row per child: billed, paid, and still pending.',
    group: 'Outstanding',
    shape: 'rows',
    page: 'fees',
    filters: ['classId'],
    requires: ['classId'],
    source: 'the price list, the schedule and every concession, computed per student',
  },
  {
    slug: 'head-wise-dues',
    title: 'Fee-head-wise dues',
    description:
      'For one class, one row per fee head: billed, paid, and still pending against each.',
    group: 'Outstanding',
    shape: 'matrix',
    page: 'fees',
    filters: ['classId', 'feeTypeId'],
    requires: ['classId'],
    source: 'the same per-student computation, split by head',
  },
  {
    slug: 'student-head-dues',
    title: 'Student and head dues',
    description:
      'Every child against every fee head they are charged, showing billed, paid and pending amounts line by line.',
    group: 'Outstanding',
    shape: 'sheet',
    page: 'fees',
    filters: ['classId', 'feeTypeId'],
    requires: ['classId'],
    source: 'the same per-student computation, one row per child and head',
  },
  {
    slug: 'defaulters',
    title: 'Defaulters list',
    description: 'The children in a class who still owe, worst first, above a floor you set.',
    group: 'Outstanding',
    shape: 'ranking',
    page: 'fees',
    filters: ['classId', 'minOutstanding'],
    requires: ['classId'],
    source: 'the class dues register, filtered on what is still open',
  },
  {
    slug: 'overdue-dues',
    title: 'Overdue dues',
    description: 'Only the part of a class’s dues whose due date has already passed.',
    group: 'Outstanding',
    shape: 'timeline',
    page: 'fees',
    filters: ['classId'],
    requires: ['classId'],
    source: 'the class dues register, on instalments past their due date',
  },

  /* ---- Concessions ------------------------------------------------------ */
  {
    slug: 'concession-register',
    title: 'Concession register',
    description: 'Every concession granted to a child, and who approved it.',
    group: 'Concessions',
    shape: 'ticks',
    page: 'fees',
    filters: ['classId', 'status'],
    source: 'student_fee_concessions joined to the concession schemes',
    statusLabel: 'Status',
    statusAllLabel: 'Approved only (default)',
    statusOptions: [
      { value: 'pending', label: 'Pending' },
      { value: 'rejected', label: 'Rejected' },
      { value: 'withdrawn', label: 'Withdrawn' },
      { value: 'all', label: 'Every status' },
    ],
  },
  {
    slug: 'concession-summary',
    title: 'Concession summary',
    description: 'How many children are on each concession scheme, and what it is worth.',
    group: 'Concessions',
    shape: 'bars',
    page: 'fees',
    filters: ['status'],
    source: 'student_fee_concessions, grouped by scheme',
    statusLabel: 'Status',
    statusAllLabel: 'Approved only (default)',
    statusOptions: [
      { value: 'pending', label: 'Pending' },
      { value: 'all', label: 'Every status' },
    ],
  },
  {
    slug: 'waiver-register',
    title: 'Waiver register',
    description: 'Fees and fines that were written off, showing the amount, the student, the reason, and who approved it.',
    group: 'Concessions',
    shape: 'log',
    page: 'fees',
    filters: [...PERIOD, 'classId', 'status'],
    source: 'fee_waivers, by the day each was requested',
    statusLabel: 'Status',
    statusAllLabel: 'Approved only (default)',
    statusOptions: [
      { value: 'pending', label: 'Pending' },
      { value: 'rejected', label: 'Rejected' },
      { value: 'all', label: 'Every status' },
    ],
  },

  /* ---- Adjustments ------------------------------------------------------ */
  {
    slug: 'refund-register',
    title: 'Refund register',
    description: 'Money refunded, showing what was requested, what was decided, and how it was paid out.',
    group: 'Adjustments',
    shape: 'voided',
    page: 'fees',
    filters: [...PERIOD, 'classId', 'status'],
    source: 'fee_refunds, by the day each was requested',
    statusLabel: 'Status',
    statusAllLabel: 'Every status',
    statusOptions: [
      { value: 'pending', label: 'Pending' },
      { value: 'approved', label: 'Approved' },
      { value: 'rejected', label: 'Rejected' },
    ],
  },
  {
    slug: 'cancelled-receipts',
    title: 'Cancelled receipts',
    description: 'Receipts reversed after they were taken, with the number given to the reversal.',
    group: 'Adjustments',
    shape: 'voided',
    page: 'fees',
    filters: [...PERIOD, 'classId', 'mode'],
    source: 'fee_receipts where deleted_at is set',
  },
  {
    slug: 'cancellation-requests',
    title: 'Cancellation queue',
    description: 'Reversals asked for and not yet decided, and the ones that were.',
    group: 'Adjustments',
    shape: 'checklist',
    page: 'fees',
    filters: ['status'],
    source: 'fee_cancellation_requests',
    statusLabel: 'Status',
    statusAllLabel: 'Pending only (default)',
    statusOptions: [
      { value: 'approved', label: 'Approved' },
      { value: 'rejected', label: 'Rejected' },
      { value: 'withdrawn', label: 'Withdrawn' },
      { value: 'all', label: 'Every status' },
    ],
  },
  {
    slug: 'bounce-charges',
    title: 'Cheque bounce charges',
    description: 'Charges applied when a cheque or draft was returned unpaid.',
    group: 'Adjustments',
    shape: 'voided',
    page: 'fees',
    filters: [...PERIOD, 'classId'],
    source: 'fee_bounce_charges',
  },
  {
    slug: 'category-changes',
    title: 'Fee category changes',
    description:
      'Children re-priced mid-year, and what happened to money already collected from them.',
    group: 'Adjustments',
    shape: 'log',
    page: 'fees',
    filters: PERIOD,
    source: 'student_fee_category_changes and their lines',
    path: '/fees/reports/category-changes',
  },

  /* ---- Banking ---------------------------------------------------------- */
  {
    slug: 'instrument-register',
    title: 'Cheque & DD register',
    description: 'Every cheque or draft received, what it has been used against, and what is left.',
    group: 'Banking',
    shape: 'sheet',
    page: 'fees',
    filters: [...PERIOD, 'mode', 'bankAccountId', 'status'],
    source: 'fee_instruments',
    statusLabel: 'Instrument',
    statusAllLabel: 'Every instrument',
    statusOptions: [
      { value: 'open', label: 'Still open' },
      { value: 'closed', label: 'Closed' },
      { value: 'unused', label: 'Nothing drawn yet' },
    ],
  },
  {
    slug: 'bank-wise-collection',
    title: 'Bank-wise collection',
    description: 'Which account the money was banked into, over a period.',
    group: 'Banking',
    shape: 'ranking',
    page: 'fees',
    filters: [...PERIOD, 'mode'],
    source: 'fee_receipts, grouped by bank account',
  },
  {
    slug: 'challan-register',
    title: 'Challan register',
    description: 'Challans issued for payment at a bank, and which of them came back settled.',
    group: 'Banking',
    shape: 'sheet',
    page: 'fees',
    filters: [...PERIOD, 'classId', 'status'],
    source: 'fee_challans, by the day each was generated',
    statusLabel: 'Status',
    statusAllLabel: 'Every status',
    statusOptions: [
      { value: 'issued', label: 'Issued, unpaid' },
      { value: 'paid', label: 'Paid' },
      { value: 'cancelled', label: 'Cancelled' },
      { value: 'superseded', label: 'Superseded' },
    ],
  },

  /* ---- Masters ---------------------------------------------------------- */
  {
    slug: 'fee-head-master',
    title: 'Fee head master',
    description: 'Every head the school charges, with its ledger, its tax rule and its status.',
    group: 'Masters',
    shape: 'sheet',
    page: 'fees',
    filters: ['ledgerId'],
    source: 'fee_types joined to fee_ledgers',
  },
  {
    slug: 'fee-structure',
    title: 'Fee structure',
    description: 'The price list itself: what each class and category is charged, head by head.',
    group: 'Masters',
    shape: 'matrix',
    page: 'fees',
    filters: ['classId', 'categoryId', 'feeTypeId'],
    source: 'fee_structures and their items, for the selected year',
  },
  {
    slug: 'fee-category-roll',
    title: 'Students by fee category',
    description: 'Which price list each child is billed on, and who has not been given one.',
    group: 'Masters',
    shape: 'people',
    page: 'fees',
    filters: ['classId', 'categoryId'],
    source: 'students joined to student_fee_categories',
  },
  {
    slug: 'adhoc-charge-register',
    title: 'Ad-hoc charge register',
    description: 'One-off charges raised against a child outside the price list.',
    group: 'Masters',
    shape: 'sheet',
    page: 'fees',
    filters: [...PERIOD, 'classId', 'feeTypeId'],
    source: 'fee_adhoc_charges',
  },
  {
    slug: 'optional-fee-takeup',
    title: 'Optional fee take-up',
    description: 'Who has opted in to each optional head, and from when.',
    group: 'Masters',
    shape: 'ticks',
    page: 'fees',
    filters: ['classId', 'feeTypeId'],
    source: 'student_optional_fees',
  },

  /* ---- Custom ----------------------------------------------------------- */
  {
    slug: 'custom-collection',
    title: 'Custom fee report',
    description: 'Pick your own filters and your own columns, and take the result out.',
    group: 'Collection',
    shape: 'picker',
    page: 'fees',
    filters: [
      ...PERIOD,
      'classId',
      'categoryId',
      'mode',
      'collectedBy',
      'bankAccountId',
      'status',
      'fields',
    ],
    source: 'fee_receipts, with the student and class columns you tick',
    statusLabel: 'Receipts',
    statusAllLabel: 'Live only (default)',
    statusOptions: [
      { value: 'cancelled', label: 'Cancelled only' },
      { value: 'all', label: 'Live and cancelled' },
    ],
  },
];

export function findReport(slug: string): ReportDefinition | undefined {
  return FEE_REPORTS.find((report) => report.slug === slug);
}

/** Reports in a group, in catalogue order. */
export function reportsInGroup(group: ReportGroup): ReportDefinition[] {
  return FEE_REPORTS.filter((report) => report.group === group);
}

/** Where a report lives — a bespoke page if it has one, otherwise the shared shell. */
export function reportHref(report: ReportDefinition): string {
  return report.path ?? `/fees/reports/${report.slug}`;
}
