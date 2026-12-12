/**
 * The six transport fee reports, as plain data — what they are called, what
 * they mean, and the shape a computed one comes back in.
 *
 * Split from `fee-reports.ts` because that module is `server-only` (it reads
 * receipts) while the panel that draws these reports is a client component and
 * needs the catalogue and the column types. Importing the loader from the
 * browser bundle throws at build time, which is the whole reason this file
 * exists — the same split `fee-tabs.ts` makes for the same reason.
 */

/* -------------------------------------------------------------------------- */
/* The shape a report comes back in                                           */
/* -------------------------------------------------------------------------- */

export type TransportFeeReportId =
  | 'structure'
  | 'route-summary'
  | 'payable-paid'
  | 'defaulters'
  | 'instalment-collection'
  | 'gaps';

export const TRANSPORT_FEE_REPORTS: {
  id: TransportFeeReportId;
  title: string;
  description: string;
  /** Which filter controls mean anything for this report. */
  filters: TransportFeeFilterKey[];
}[] = [
  {
    id: 'structure',
    title: 'Fee structure',
    description:
      'The amount each stop charges each class, instalment by instalment. This is the price list as it stands today.',
    filters: ['route', 'stop', 'classId'],
  },
  {
    id: 'route-summary',
    title: 'Route-wise summary',
    description:
      'Riders, billed, collected and outstanding for each route, with the share of stops still unpriced.',
    filters: ['route'],
  },
  {
    id: 'payable-paid',
    title: 'Payable vs paid',
    description:
      'One row per rider: what the year charges them, what they have settled and what is open.',
    filters: ['route', 'stop', 'classId', 'status'],
  },
  {
    id: 'defaulters',
    title: 'Defaulters',
    description:
      'Riders with an unpaid transport instalment, showing the amount already past its due date.',
    filters: ['route', 'stop', 'classId'],
  },
  {
    id: 'instalment-collection',
    title: 'Instalment-wise collection',
    description:
      'Billed against collected for each instalment of the year, so a quarter that stalled is visible.',
    filters: ['route', 'classId'],
  },
  {
    id: 'gaps',
    title: 'Unbillable stops',
    description:
      'Stops that cannot charge a fare, because there is no price for a class or no fee head. It also lists the riders left unbilled by each one.',
    filters: ['route'],
  },
];

export type TransportFeeFilterKey = 'route' | 'stop' | 'classId' | 'status';

export interface TransportFeeReportFilters {
  route?: string;
  stop?: string;
  classId?: string;
  /** payable-paid only: paid | partial | unpaid | overdue. */
  status?: string;
}

export type ReportFormat = 'text' | 'number' | 'currency' | 'percent' | 'date';

export interface ReportColumn {
  key: string;
  label: string;
  format?: ReportFormat;
  /** Right-aligned by default for numbers; stated so the CSV agrees. */
  align?: 'left' | 'right' | 'center';
}

export type ReportCell = string | number | null;

export interface TransportFeeReport {
  id: TransportFeeReportId;
  title: string;
  description: string;
  columns: ReportColumn[];
  rows: Record<string, ReportCell>[];
  /** A footer row of totals, keyed by column, when the report has any. */
  totals?: Record<string, ReportCell>;
  /** Sentences the report itself wants to say — usually why it is empty. */
  notes: string[];
  /** Headline figures, drawn as tiles above the table. */
  summary: { label: string; value: string; tone: 'emerald' | 'blue' | 'amber' | 'rose' | 'slate' }[];
}

export interface TransportFeeReportOptions {
  routes: { id: string; name: string; code: string | null }[];
  stops: { id: string; name: string; routeId: string }[];
  classes: { id: string; name: string }[];
}
