import type { PageKey } from '@/lib/auth/permissions';

/**
 * The admission report catalogue.
 *
 * One module, eighteen named reports, and exactly one of them cannot be built:
 * every entry below says which data answers it, and the one that has no answer
 * says that instead of rendering an empty table. A report screen that is blank
 * because the feature is missing looks identical to one that is blank because
 * nobody applied this week, and a registrar cannot tell those apart.
 *
 * This module is client-safe on purpose — the index page, the filter bar and
 * the CSV filename all read from it, and the queries in `queries.ts` are keyed
 * by the same slugs.
 */

export type ReportFormat = 'text' | 'number' | 'currency' | 'date' | 'percent';

export interface ReportColumn {
  key: string;
  label: string;
  format?: ReportFormat;
  /** Summed into a footer row. Only meaningful for number and currency. */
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
   * What the numbers below do NOT include, and why. Never left empty by
   * accident: a report that silently drops rows is worse than one that refuses.
   */
  caveats: string[];
}

/** Every filter any report understands. Each report declares the ones it uses. */
export interface ReportFilters {
  /** Inclusive ISO dates against whatever the report considers its date. */
  from: string | null;
  to: string | null;
  classApplied: string | null;
  stage: string | null;
  outcome: string | null;
  source: string | null;
}

export type FilterKey = keyof ReportFilters;

export const EMPTY_FILTERS: ReportFilters = {
  from: null,
  to: null,
  classApplied: null,
  stage: null,
  outcome: null,
  source: null,
};

export type ReportGroup = 'Pipeline' | 'Money' | 'Assessment' | 'Governance';

/**
 * What a report looks like once it is open.
 *
 * Drives the sketch drawn on its card in the index. It is a promise about the
 * output — a report declared `bars` that renders four columns of text has
 * mis-sold itself, so change the shape when the columns change.
 */
export type ReportShape =
  | 'rows'
  | 'matrix'
  | 'bars'
  | 'capacity'
  | 'donut'
  | 'timeline'
  | 'funnel'
  | 'people'
  | 'ticks'
  | 'sheet'
  | 'picker'
  | 'checklist'
  | 'ranking'
  | 'locked'
  | 'receipts'
  | 'daybars'
  | 'voided'
  | 'log';

export interface ReportDefinition {
  slug: string;
  title: string;
  /**
   * What question the report answers, in one sentence of ordinary English.
   *
   * Written for the clerk who runs it, not for whoever built the table it reads
   * from: no column names, no jargon, nothing that only makes sense to somebody
   * who already knows the schema. `source` below carries the technical answer.
   */
  description: string;
  group: ReportGroup;
  /** The sketch on its card, so a report can be recognised before it is opened. */
  shape: ReportShape;
  /** The grant required to open it. Money reports are their own permission. */
  page: PageKey;
  filters: FilterKey[];
  /** What the report reads, so a wrong number can be traced to its source. */
  source: string;
  /** Set only when the report cannot be built. Explains what is missing. */
  unavailable?: string;
}

const PIPELINE_FILTERS: FilterKey[] = ['from', 'to', 'classApplied', 'stage', 'outcome', 'source'];

export const ADMISSION_REPORTS: ReportDefinition[] = [
  /* ---- Pipeline ---------------------------------------------------------- */
  {
    slug: 'applicant-status',
    title: 'Applicant status',
    description:
      'Every applicant, the stage they have reached, and how many days they ' +
      'have been sitting there.',
    group: 'Pipeline',
    shape: 'rows',
    page: 'admissions',
    filters: PIPELINE_FILTERS,
    source: 'admission_enquiries',
  },
  {
    slug: 'summary',
    title: 'Admission summary',
    description:
      'A grid of class against stage, showing how many applicants are at each point, and how many completed.',
    group: 'Pipeline',
    shape: 'matrix',
    page: 'admissions',
    filters: ['from', 'to', 'source'],
    source: 'admission_enquiries, grouped by class',
  },
  {
    slug: 'class-wise',
    title: 'Class-wise admission',
    description: 'How many applied for each class, and how many of them were finally admitted.',
    group: 'Pipeline',
    shape: 'bars',
    page: 'admissions',
    filters: ['from', 'to', 'source'],
    source: 'admission_enquiries and classes',
  },
  {
    slug: 'vacancy',
    title: 'Vacancy',
    description: 'Seats in each class: how many are taken, and how many are still free.',
    group: 'Pipeline',
    shape: 'capacity',
    page: 'admissions',
    filters: [],
    source: 'classes.total_capacity against confirmed admissions',
  },
  {
    slug: 'source-wise',
    title: 'Source-wise summary',
    description:
      'Where applicants heard about the school, and which of those sources actually join.',
    group: 'Pipeline',
    shape: 'donut',
    page: 'admissions',
    filters: ['from', 'to', 'classApplied'],
    source: 'admission_enquiries.source',
  },
  {
    slug: 'follow-up',
    title: 'Follow-up',
    description:
      'Every call and visit logged against an applicant, who made it, and what was promised next.',
    group: 'Pipeline',
    shape: 'timeline',
    page: 'admissions',
    filters: ['from', 'to', 'classApplied', 'stage'],
    source: 'admission_enquiry_followups',
  },
  {
    slug: 'lead-tracking',
    title: 'Lead tracking',
    description:
      'One line per applicant: how they came in, how many times they were contacted, and how ' +
      'long they have been waiting.',
    group: 'Pipeline',
    shape: 'funnel',
    page: 'admissions',
    filters: PIPELINE_FILTERS,
    source: 'admission_enquiries with their follow-up counts',
  },
  {
    slug: 'counsellor',
    title: 'Handled by',
    description:
      'How many applicants each member of staff handled, and how many of those turned into ' +
      'admissions.',
    group: 'Pipeline',
    shape: 'people',
    page: 'admissions',
    filters: ['from', 'to'],
    source: 'admission_enquiry_history actors and follow-up authors',
  },
  {
    slug: 'confirmation',
    title: 'Confirmations',
    description:
      'Applicants who were admitted, with the admission number and the student record created ' +
      'for them.',
    group: 'Pipeline',
    shape: 'ticks',
    page: 'admissions',
    filters: ['from', 'to', 'classApplied'],
    source: 'admission_enquiries where the outcome is confirmed',
  },
  {
    slug: 'detailed',
    title: 'Detailed',
    description:
      'Every saved field for every applicant. This is the one to download into a spreadsheet.',
    group: 'Pipeline',
    shape: 'sheet',
    page: 'admissions',
    filters: PIPELINE_FILTERS,
    source: 'admission_enquiries, all columns',
  },
  {
    slug: 'custom',
    title: 'Custom',
    description:
      'The detailed list plus your school’s own extra fields, showing only the columns you pick.',
    group: 'Pipeline',
    shape: 'picker',
    page: 'admissions',
    filters: PIPELINE_FILTERS,
    source: 'admission_enquiries and custom_field_definitions',
  },

  /* ---- Assessment -------------------------------------------------------- */
  {
    slug: 'checklist',
    title: 'Document checklist',
    description: 'Which documents each applicant has handed in, and which ones are still missing.',
    group: 'Assessment',
    shape: 'checklist',
    page: 'admissions',
    filters: ['classApplied', 'stage'],
    source: 'admission_documents against admission_enquiry_documents',
  },
  {
    slug: 'evaluation',
    title: 'Entrance exam',
    description:
      'Entrance exam marks subject by subject, with the total, the percentage and the rank in ' +
      'the class.',
    group: 'Assessment',
    shape: 'ranking',
    page: 'admissions',
    filters: ['classApplied'],
    source: 'admission_exam_marks',
  },
  {
    slug: 'applicant-points',
    title: 'Applicant points',
    description:
      'A points score for each applicant, based on sibling, alumni, staff child and distance, ' +
      'used to rank a shortlist.',
    group: 'Assessment',
    shape: 'locked',
    page: 'admissions',
    filters: [],
    source: '—',
    unavailable:
      'Nothing in this system awards points yet. There is no weighting table, no criteria per class ' +
      'and no per-applicant score to read, so this report has no data to draw on — it needs the ' +
      'points scheme to be built first. Merit ranking by entrance marks is available today under ' +
      'the entrance exam report and on the merit list.',
  },

  /* ---- Money ------------------------------------------------------------- */
  {
    slug: 'application-payment',
    title: 'Application fee payments',
    description: 'Every application fee received, with how it was paid and the reference number.',
    group: 'Money',
    shape: 'receipts',
    page: 'admission_fees',
    filters: ['from', 'to', 'classApplied'],
    source: 'fee_receipts raised against an enquiry',
  },
  {
    slug: 'payment-collection',
    title: 'Collection summary',
    description: 'How much money came in each day, split by the way it was paid.',
    group: 'Money',
    shape: 'daybars',
    page: 'admission_fees',
    filters: ['from', 'to'],
    source: 'fee_receipts raised against an enquiry, grouped by date',
  },
  {
    slug: 'payment-cancellation',
    title: 'Cancelled receipts',
    description: 'Receipts that were cancelled: when it happened, and who did it.',
    group: 'Money',
    shape: 'voided',
    page: 'admission_fees',
    filters: ['from', 'to'],
    source: 'fee_receipts with a cancellation stamp',
  },

  /* ---- Governance -------------------------------------------------------- */
  {
    slug: 'deleted-entries',
    title: 'Deleted entries log',
    description: 'Applicants deleted from the system, who deleted them, and the reason they gave.',
    group: 'Governance',
    shape: 'log',
    page: 'admissions',
    filters: ['from', 'to'],
    source: 'audit_logs — the record itself is gone',
  },
];

export const REPORT_GROUPS: ReportGroup[] = ['Pipeline', 'Assessment', 'Money', 'Governance'];

export function findReport(slug: string): ReportDefinition | undefined {
  return ADMISSION_REPORTS.find((report) => report.slug === slug);
}
