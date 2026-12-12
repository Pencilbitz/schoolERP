import type { ReportShape } from '@/components/shared/report-thumbnail';
import type { PageKey } from '@/lib/auth/permissions';

/**
 * The Library Phase-1 report catalogue (L6).
 *
 * The brief's own "Phase 1 Reports" list isn't transcribed anywhere in this
 * codebase's docs — unlike every other named screen in
 * `docs/architecture/20-library-module.md`, which cites a brief section
 * number, this one cites none. The seven reports below are a reasonable set
 * confirmed with the user rather than a literal transcription: circulation
 * and overdue, fine collection and outstanding, popular books, member
 * activity and an active-members breakdown — each its own report, matching
 * the granularity `admission`'s own catalogue uses (its Money group alone
 * has three separate reports rather than one combined one).
 *
 * Client-safe on purpose, like admission's — the index page, the filter bar
 * and the CSV filename all read from it, and `queries.ts` is keyed by the
 * same slugs.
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
  /** What the numbers below do NOT include, and why. */
  caveats: string[];
}

/**
 * Every report here is either period-based (from/to) or a point-in-time
 * snapshot (neither) — none need Admission's class/stage/outcome/source
 * pickers, so the filter set is much smaller.
 */
export interface ReportFilters {
  from: string | null;
  to: string | null;
}

export type FilterKey = keyof ReportFilters;

export const EMPTY_FILTERS: ReportFilters = { from: null, to: null };

export type ReportGroup =
  | 'Circulation'
  | 'Money'
  | 'Catalogue'
  | 'Members'
  | 'Stock'
  | 'Usage';

export interface ReportDefinition {
  slug: string;
  title: string;
  /** What question the report answers, in one sentence. */
  description: string;
  group: ReportGroup;
  /**
   * The sketch on its card, so a report can be recognised before it is opened.
   *
   * A promise about the output, not a decoration: a report declared `bars` that
   * renders four columns of text has mis-sold itself, so the shape changes when
   * the columns do. Twenty-nine titles that all begin with a library word are
   * indistinguishable as text — the picture is what gets read first.
   */
  shape: ReportShape;
  page: PageKey;
  filters: FilterKey[];
  /** What the report reads, so a wrong number can be traced to its source. */
  source: string;
}

const PERIOD: FilterKey[] = ['from', 'to'];

export const LIBRARY_REPORTS: ReportDefinition[] = [
  /* ---- Circulation --------------------------------------------------- */
  {
    slug: 'circulation-summary',
    title: 'Circulation summary',
    description: 'Issues, returns, renewals and reservations by day, over a period.',
    group: 'Circulation',
    shape: 'daybars',
    page: 'library',
    filters: PERIOD,
    source: 'vw_library_transactions',
  },
  {
    slug: 'overdue-books',
    title: 'Overdue books',
    description: 'Every book still checked out, past its due date, right now.',
    group: 'Circulation',
    shape: 'rows',
    page: 'library',
    filters: [],
    source: 'vw_library_loans, where is_overdue',
  },

  /* ---- Money ----------------------------------------------------------- */
  {
    slug: 'fine-collection',
    title: 'Fine collection',
    description: 'Fines actually collected, by day, over a period.',
    group: 'Money',
    shape: 'daybars',
    page: 'library',
    filters: PERIOD,
    source: "vw_library_transactions, transaction_type = 'fine_payment'",
  },
  {
    slug: 'outstanding-fines',
    title: 'Outstanding fines',
    description: 'What every member currently owes on a returned, unpaid book.',
    group: 'Money',
    shape: 'receipts',
    page: 'library',
    filters: [],
    source: 'vw_library_loans, where fine_outstanding > 0',
  },

  /* ---- Catalogue --------------------------------------------------------- */
  {
    slug: 'popular-books',
    title: 'Popular books',
    description: 'Most-issued titles over a period.',
    group: 'Catalogue',
    shape: 'ranking',
    page: 'library',
    filters: PERIOD,
    source: "vw_library_transactions, transaction_type = 'issue', grouped by book",
  },

  /* ---- Members ------------------------------------------------------- */
  {
    slug: 'member-activity',
    title: 'Member activity',
    description: 'Books issued and returned per member, over a period.',
    group: 'Members',
    shape: 'people',
    page: 'library',
    filters: PERIOD,
    source: 'vw_library_transactions, grouped by member',
  },
  {
    slug: 'membership-summary',
    title: 'Membership summary',
    description: 'Members by membership type and status, right now.',
    group: 'Members',
    shape: 'donut',
    page: 'library',
    filters: [],
    source: 'vw_library_members, grouped by type and status',
  },

  /* ---- Advanced (L12c) --------------------------------------------------- */

  /* Circulation registers — one row per action, over a period. */
  {
    slug: 'issue-register',
    title: 'Issue register',
    description: 'Every book issued over a period, showing the book, the member and who issued it.',
    group: 'Circulation',
    shape: 'timeline',
    page: 'library',
    filters: PERIOD,
    source: "vw_library_transactions, transaction_type = 'issue'",
  },
  {
    slug: 'return-register',
    title: 'Return register',
    description: 'Every book returned over a period.',
    group: 'Circulation',
    shape: 'timeline',
    page: 'library',
    filters: PERIOD,
    source: "vw_library_transactions, transaction_type = 'return'",
  },
  {
    slug: 'renewal-register',
    title: 'Renewal register',
    description: 'Every loan renewed over a period.',
    group: 'Circulation',
    shape: 'timeline',
    page: 'library',
    filters: PERIOD,
    source: "vw_library_transactions, transaction_type = 'renewal'",
  },
  {
    slug: 'reservation-register',
    title: 'Reservation register',
    description: 'Every reservation placed over a period.',
    group: 'Circulation',
    shape: 'timeline',
    page: 'library',
    filters: PERIOD,
    source: "vw_library_transactions, transaction_type = 'reservation'",
  },

  /* Catalogue */
  {
    slug: 'book-catalogue',
    title: 'Book master',
    description: 'Every catalogued title with its authors, classification and copy counts.',
    group: 'Catalogue',
    shape: 'sheet',
    page: 'library',
    filters: [],
    source: 'vw_library_book_catalogue',
  },
  {
    slug: 'books-by-category',
    title: 'Books by category',
    description: 'Titles and copies grouped by category.',
    group: 'Catalogue',
    shape: 'bars',
    page: 'library',
    filters: [],
    source: 'vw_library_book_catalogue, grouped by category',
  },
  {
    slug: 'books-by-publisher',
    title: 'Books by publisher',
    description: 'Titles and copies grouped by publisher.',
    group: 'Catalogue',
    shape: 'bars',
    page: 'library',
    filters: [],
    source: 'vw_library_book_catalogue, grouped by publisher',
  },
  {
    slug: 'copies-by-location',
    title: 'Copies by location',
    description: 'Physical copies grouped by shelf location.',
    group: 'Catalogue',
    shape: 'capacity',
    page: 'library',
    filters: [],
    source: 'library_book_copies joined to library_locations',
  },

  /* Members */
  {
    slug: 'member-directory',
    title: 'Member directory',
    description: 'Every member with type, class or department, and status.',
    group: 'Members',
    shape: 'rows',
    page: 'library',
    filters: [],
    source: 'vw_library_members',
  },
  {
    slug: 'members-by-class',
    title: 'Members by class',
    description: 'Student members grouped by class.',
    group: 'Members',
    shape: 'matrix',
    page: 'library',
    filters: [],
    source: "vw_library_members, member_type = 'student', grouped by class",
  },

  /* Stock */
  {
    slug: 'missing-lost-books',
    title: 'Missing & lost books',
    description: 'Copies currently flagged missing or lost.',
    group: 'Stock',
    shape: 'voided',
    page: 'library',
    filters: [],
    source: "library_book_copies, status in ('missing', 'lost')",
  },
  {
    slug: 'damaged-books',
    title: 'Damaged books',
    description: 'Copies flagged damaged or under repair.',
    group: 'Stock',
    shape: 'ticks',
    page: 'library',
    filters: [],
    source: 'library_book_copies, damaged status or condition',
  },
  {
    slug: 'stock-verification-log',
    title: 'Stock verification log',
    description: 'Every verification session, its scans and difference count.',
    group: 'Stock',
    shape: 'log',
    page: 'library',
    filters: [],
    source: 'vw_library_stock_verification_sessions',
  },

  /* Usage */
  {
    slug: 'least-issued-books',
    title: 'Least issued books',
    description: 'Catalogued titles with the fewest issues over a period.',
    group: 'Usage',
    shape: 'ranking',
    page: 'library',
    filters: PERIOD,
    source: 'vw_library_book_catalogue vs issue transactions',
  },
  {
    slug: 'most-active-students',
    title: 'Most active students',
    description: 'Students ranked by books issued over a period.',
    group: 'Usage',
    shape: 'ranking',
    page: 'library',
    filters: PERIOD,
    source: "vw_library_transactions, member_type = 'student', transaction_type = 'issue'",
  },
  {
    slug: 'monthly-usage',
    title: 'Monthly usage',
    description: 'Issues and returns by calendar month over a period.',
    group: 'Usage',
    shape: 'bars',
    page: 'library',
    filters: PERIOD,
    source: 'vw_library_transactions, grouped by month',
  },

  /* ---- Gap close-out (0219) ------------------------------------------------ */
  {
    slug: 'books-by-author',
    title: 'Books by author',
    description: 'Titles and copies credited to each author.',
    group: 'Catalogue',
    shape: 'bars',
    page: 'library',
    filters: [],
    source: 'library_book_authors joined to library_authors and library_books',
  },
  {
    slug: 'members-by-section',
    title: 'Members by section',
    description: 'Student members grouped by class and section.',
    group: 'Members',
    shape: 'matrix',
    page: 'library',
    filters: [],
    source: "vw_library_members, member_type = 'student', grouped by class + section",
  },
  {
    slug: 'members-by-department',
    title: 'Staff members by department',
    description: 'Staff/teacher members grouped by department.',
    group: 'Members',
    shape: 'matrix',
    page: 'library',
    filters: [],
    source: "vw_library_members, member_type = 'staff', grouped by department",
  },
  {
    slug: 'waived-fines',
    title: 'Waived fines',
    description: 'Fine waivers approved, over a period.',
    group: 'Money',
    shape: 'voided',
    page: 'library',
    filters: PERIOD,
    source: "library_fine_waivers, status = 'approved'",
  },
  {
    slug: 'class-wise-usage',
    title: 'Class-wise usage',
    description: 'Books issued per class over a period.',
    group: 'Usage',
    shape: 'bars',
    page: 'library',
    filters: PERIOD,
    source: 'issue transactions joined to member class',
  },
  {
    slug: 'stock-adjustments',
    title: 'Stock adjustments',
    description: 'Every difference an approved verification session applied.',
    group: 'Stock',
    shape: 'log',
    page: 'library',
    filters: [],
    source: 'library_stock_verification_discrepancies on approved sessions',
  },
];

export const REPORT_GROUPS: ReportGroup[] = [
  'Circulation',
  'Money',
  'Catalogue',
  'Members',
  'Stock',
  'Usage',
];

export function findReport(slug: string): ReportDefinition | undefined {
  return LIBRARY_REPORTS.find((report) => report.slug === slug);
}
