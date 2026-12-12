import 'server-only';

import { dayRange, schoolToday } from '@/lib/school-time';
import { selectAll } from '@/lib/supabase/select-all';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import {
  findReport,
  type ReportColumn,
  type ReportFilters,
  type ReportResult,
  type ReportRow,
} from '@/features/library/reports/definitions';

/**
 * Where the report numbers come from.
 *
 * Same two rules `admission/reports/queries.ts` follows, for the same
 * reasons: read as the caller (RLS narrows every query the same way the
 * module's own screens are narrowed), and never truncate silently —
 * PostgREST caps a response at 1,000 rows, so everything here pages to
 * exhaustion through `fetchAll` rather than quietly stopping at a thousand.
 */

const PAGE = 1000;
const MAX_PAGES = 50;

interface Pageable<T> {
  range(from: number, to: number): PromiseLike<{ data: T[] | null; error: { message: string } | null }>;
}

async function fetchAll<T>(make: () => Pageable<T>): Promise<T[]> {
  /**
   * One tested walk, shared (`@/lib/supabase/select-all`), instead of a fourth
   * copy of it. Behaviour is deliberately unchanged: `orderBy: null` keeps
   * these queries sorted exactly as they sort themselves today. Giving them a
   * stable tiebreak is a real improvement and a separate decision — paging an
   * unordered query can repeat and lose rows, and that is a change to what a
   * report prints, not a de-duplication.
   */
  return selectAll(make, {
    orderBy: null,
    maxRows: MAX_PAGES * PAGE,
    label: 'library report',
    ceilingMessage: `This report covers more than ${MAX_PAGES * PAGE} records. Narrow the date range and run it again.`,
  });
}

/** Simple UTC-date slice, matching admission's own `dayOf` — good enough for report grouping. */
const dayOf = (timestamp: string) => timestamp.slice(0, 10);

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Every period report defaults to the last 30 days when no range is given. */
function resolvePeriod(filters: ReportFilters) {
  const to = filters.to || schoolToday();
  const from = filters.from || addDays(to, -29);
  return dayRange(from, to);
}

export async function runReport(slug: string, filters: ReportFilters): Promise<ReportResult> {
  const definition = findReport(slug);
  if (!definition) throw new Error('That report does not exist.');

  const session = await requirePage(definition.page, 'view');
  return build(slug, filters, session.schoolId);
}

async function build(slug: string, filters: ReportFilters, schoolId: string): Promise<ReportResult> {
  switch (slug) {
    case 'circulation-summary':
      return circulationSummary(filters, schoolId);
    case 'overdue-books':
      return overdueBooks(schoolId);
    case 'fine-collection':
      return fineCollection(filters, schoolId);
    case 'outstanding-fines':
      return outstandingFines(schoolId);
    case 'popular-books':
      return popularBooks(filters, schoolId);
    case 'member-activity':
      return memberActivity(filters, schoolId);
    case 'membership-summary':
      return membershipSummary(schoolId);

    case 'issue-register':
      return transactionRegister('issue', filters, schoolId);
    case 'return-register':
      return transactionRegister('return', filters, schoolId);
    case 'renewal-register':
      return transactionRegister('renewal', filters, schoolId);
    case 'reservation-register':
      return transactionRegister('reservation', filters, schoolId);

    case 'book-catalogue':
      return bookCatalogue(schoolId);
    case 'books-by-category':
      return booksByField(schoolId, 'category_name', 'Category');
    case 'books-by-publisher':
      return booksByField(schoolId, 'publisher_name', 'Publisher');
    case 'copies-by-location':
      return copiesByLocation(schoolId);

    case 'member-directory':
      return memberDirectory(schoolId);
    case 'members-by-class':
      return membersByClass(schoolId);

    case 'missing-lost-books':
      return copyStatusReport(schoolId, 'missing-lost');
    case 'damaged-books':
      return copyStatusReport(schoolId, 'damaged');
    case 'stock-verification-log':
      return stockVerificationLog(schoolId);

    case 'least-issued-books':
      return leastIssuedBooks(filters, schoolId);
    case 'most-active-students':
      return mostActiveStudents(filters, schoolId);
    case 'monthly-usage':
      return monthlyUsage(filters, schoolId);

    case 'books-by-author':
      return booksByAuthor(schoolId);
    case 'members-by-section':
      return membersBySection(schoolId);
    case 'members-by-department':
      return membersByDepartment(schoolId);
    case 'waived-fines':
      return waivedFines(filters, schoolId);
    case 'class-wise-usage':
      return classWiseUsage(filters, schoolId);
    case 'stock-adjustments':
      return stockAdjustments(schoolId);

    default:
      throw new Error('That report does not exist.');
  }
}

/* -------------------------------------------------------------------------- */
/* Circulation                                                                */
/* -------------------------------------------------------------------------- */

async function circulationSummary(filters: ReportFilters, schoolId: string): Promise<ReportResult> {
  const range = resolvePeriod(filters);
  const supabase = await createClient();

  const rows = await fetchAll(() =>
    supabase
      .from('vw_library_transactions')
      .select('transaction_type, occurred_at')
      .eq('school_id', schoolId)
      .in('transaction_type', ['issue', 'return', 'renewal', 'reservation'])
      .gte('occurred_at', range.startsAt)
      .lt('occurred_at', range.endsBefore),
  );

  const byDay = new Map<string, ReportRow>();
  for (const row of rows) {
    const day = dayOf(row.occurred_at);
    const entry =
      byDay.get(day) ?? ({ day, issue: 0, return: 0, renewal: 0, reservation: 0 } as ReportRow);
    entry[row.transaction_type] = Number(entry[row.transaction_type] ?? 0) + 1;
    byDay.set(day, entry);
  }

  const result = [...byDay.values()]
    .map(
      (row): ReportRow => ({
        ...row,
        total: Number(row.issue) + Number(row.return) + Number(row.renewal) + Number(row.reservation),
      }),
    )
    .sort((a, b) => String(b.day).localeCompare(String(a.day)));

  return {
    columns: [
      { key: 'day', label: 'Date', format: 'date' },
      { key: 'issue', label: 'Issues', format: 'number', total: true },
      { key: 'return', label: 'Returns', format: 'number', total: true },
      { key: 'renewal', label: 'Renewals', format: 'number', total: true },
      { key: 'reservation', label: 'Reservations', format: 'number', total: true },
      { key: 'total', label: 'Total', format: 'number', total: true },
    ],
    rows: result,
    highlights: [
      { label: 'Days with activity', value: String(result.length) },
      { label: 'Total transactions', value: String(rows.length) },
    ],
    caveats: [`Covers ${range.from} to ${range.to}.`],
  };
}

async function overdueBooks(schoolId: string): Promise<ReportResult> {
  const supabase = await createClient();

  const rows = await fetchAll(() =>
    supabase
      .from('vw_library_loans')
      .select('book_title, member_name, member_identifier, due_date, overdue_days, fine_amount')
      .eq('school_id', schoolId)
      .eq('status', 'issued')
      .eq('is_overdue', true)
      .order('overdue_days', { ascending: false }),
  );

  return {
    columns: [
      { key: 'book_title', label: 'Book' },
      { key: 'member_name', label: 'Member' },
      { key: 'member_identifier', label: 'Identifier' },
      { key: 'due_date', label: 'Due date', format: 'date' },
      { key: 'overdue_days', label: 'Days overdue', format: 'number' },
      { key: 'fine_amount', label: 'Estimated fine', format: 'currency', total: true },
    ],
    rows: rows.map((r) => ({
      book_title: r.book_title,
      member_name: r.member_name,
      member_identifier: r.member_identifier,
      due_date: r.due_date,
      overdue_days: r.overdue_days,
      fine_amount: r.fine_amount,
    })),
    highlights: [{ label: 'Books overdue', value: String(rows.length) }],
    caveats: [
      'A snapshot as of now, not a period — every book still checked out past its due date.',
      'The fine shown is an estimate: it is not collectible until the book is returned.',
    ],
  };
}

/* -------------------------------------------------------------------------- */
/* Money                                                                      */
/* -------------------------------------------------------------------------- */

async function fineCollection(filters: ReportFilters, schoolId: string): Promise<ReportResult> {
  const range = resolvePeriod(filters);
  const supabase = await createClient();

  const rows = await fetchAll(() =>
    supabase
      .from('vw_library_transactions')
      .select('occurred_at, amount')
      .eq('school_id', schoolId)
      .eq('transaction_type', 'fine_payment')
      .gte('occurred_at', range.startsAt)
      .lt('occurred_at', range.endsBefore),
  );

  const byDay = new Map<string, ReportRow>();
  for (const row of rows) {
    const day = dayOf(row.occurred_at);
    const entry = byDay.get(day) ?? ({ day, payments: 0, amount: 0 } as ReportRow);
    entry.payments = Number(entry.payments) + 1;
    entry.amount = Number(entry.amount) + Number(row.amount ?? 0);
    byDay.set(day, entry);
  }

  const result = [...byDay.values()].sort((a, b) => String(b.day).localeCompare(String(a.day)));
  const total = result.reduce((sum, row) => sum + Number(row.amount), 0);

  return {
    columns: [
      { key: 'day', label: 'Date', format: 'date' },
      { key: 'payments', label: 'Payments', format: 'number', total: true },
      { key: 'amount', label: 'Amount', format: 'currency', total: true },
    ],
    rows: result,
    highlights: [
      { label: 'Collected', value: String(total) },
      { label: 'Payments', value: String(rows.length) },
    ],
    caveats: [
      `Covers ${range.from} to ${range.to}. Waived amounts are not counted here — see Outstanding fines.`,
    ],
  };
}

async function outstandingFines(schoolId: string): Promise<ReportResult> {
  const supabase = await createClient();

  const rows = await fetchAll(() =>
    supabase
      .from('vw_library_loans')
      .select('book_title, member_name, member_identifier, returned_at, fine_outstanding')
      .eq('school_id', schoolId)
      .eq('status', 'returned')
      .gt('fine_outstanding', 0)
      .order('fine_outstanding', { ascending: false }),
  );

  const total = rows.reduce((sum, row) => sum + Number(row.fine_outstanding), 0);

  return {
    columns: [
      { key: 'member_name', label: 'Member' },
      { key: 'member_identifier', label: 'Identifier' },
      { key: 'book_title', label: 'Book' },
      { key: 'returned_at', label: 'Returned', format: 'date' },
      { key: 'fine_outstanding', label: 'Outstanding', format: 'currency', total: true },
    ],
    rows: rows.map((r) => ({
      member_name: r.member_name,
      member_identifier: r.member_identifier,
      book_title: r.book_title,
      returned_at: r.returned_at ? r.returned_at.slice(0, 10) : null,
      fine_outstanding: r.fine_outstanding,
    })),
    highlights: [
      { label: 'Loans with a balance', value: String(rows.length) },
      { label: 'Total outstanding', value: String(total) },
    ],
    caveats: ['A snapshot as of now. Collect a fine, or request a waiver, from Fine Collection.'],
  };
}

/* -------------------------------------------------------------------------- */
/* Catalogue                                                                  */
/* -------------------------------------------------------------------------- */

async function popularBooks(filters: ReportFilters, schoolId: string): Promise<ReportResult> {
  const range = resolvePeriod(filters);
  const supabase = await createClient();

  const rows = await fetchAll(() =>
    supabase
      .from('vw_library_transactions')
      .select('book_id, book_title, book_code')
      .eq('school_id', schoolId)
      .eq('transaction_type', 'issue')
      .gte('occurred_at', range.startsAt)
      .lt('occurred_at', range.endsBefore),
  );

  const byBook = new Map<string, ReportRow>();
  for (const row of rows) {
    if (!row.book_id) continue;
    const entry =
      byBook.get(row.book_id) ??
      ({ book_title: row.book_title, book_code: row.book_code, times_issued: 0 } as ReportRow);
    entry.times_issued = Number(entry.times_issued) + 1;
    byBook.set(row.book_id, entry);
  }

  const result = [...byBook.values()].sort((a, b) => Number(b.times_issued) - Number(a.times_issued));

  return {
    columns: [
      { key: 'book_title', label: 'Book' },
      { key: 'book_code', label: 'Code' },
      { key: 'times_issued', label: 'Times issued', format: 'number', total: true },
    ],
    rows: result,
    highlights: [
      { label: 'Titles issued', value: String(result.length) },
      {
        label: 'Most issued',
        value: result[0] ? `${result[0].book_title} (${result[0].times_issued})` : '—',
      },
    ],
    caveats: [`Covers ${range.from} to ${range.to}. Counts issues, not renewals.`],
  };
}

/* -------------------------------------------------------------------------- */
/* Members                                                                    */
/* -------------------------------------------------------------------------- */

async function memberActivity(filters: ReportFilters, schoolId: string): Promise<ReportResult> {
  const range = resolvePeriod(filters);
  const supabase = await createClient();

  const rows = await fetchAll(() =>
    supabase
      .from('vw_library_transactions')
      .select('member_id, member_name, member_identifier, transaction_type')
      .eq('school_id', schoolId)
      .in('transaction_type', ['issue', 'return'])
      .gte('occurred_at', range.startsAt)
      .lt('occurred_at', range.endsBefore),
  );

  const byMember = new Map<string, ReportRow>();
  for (const row of rows) {
    if (!row.member_id) continue;
    const entry =
      byMember.get(row.member_id) ??
      ({
        member_name: row.member_name,
        member_identifier: row.member_identifier,
        issued: 0,
        returned: 0,
      } as ReportRow);
    if (row.transaction_type === 'issue') entry.issued = Number(entry.issued) + 1;
    if (row.transaction_type === 'return') entry.returned = Number(entry.returned) + 1;
    byMember.set(row.member_id, entry);
  }

  const result = [...byMember.values()].sort((a, b) => Number(b.issued) - Number(a.issued));

  return {
    columns: [
      { key: 'member_name', label: 'Member' },
      { key: 'member_identifier', label: 'Identifier' },
      { key: 'issued', label: 'Issued', format: 'number', total: true },
      { key: 'returned', label: 'Returned', format: 'number', total: true },
    ],
    rows: result,
    highlights: [{ label: 'Members active', value: String(result.length) }],
    caveats: [`Covers ${range.from} to ${range.to}.`],
  };
}

async function membershipSummary(schoolId: string): Promise<ReportResult> {
  const supabase = await createClient();

  const rows = await fetchAll(() =>
    supabase.from('vw_library_members').select('membership_type_name, status').eq('school_id', schoolId),
  );

  const byType = new Map<string, ReportRow>();
  for (const row of rows) {
    const key = row.membership_type_name ?? 'Unknown';
    const entry =
      byType.get(key) ??
      ({ membership_type_name: key, active: 0, inactive: 0, blocked: 0, total: 0 } as ReportRow);
    entry[row.status] = Number(entry[row.status] ?? 0) + 1;
    entry.total = Number(entry.total) + 1;
    byType.set(key, entry);
  }

  const result = [...byType.values()].sort((a, b) => Number(b.total) - Number(a.total));

  return {
    columns: [
      { key: 'membership_type_name', label: 'Membership type' },
      { key: 'active', label: 'Active', format: 'number', total: true },
      { key: 'inactive', label: 'Inactive', format: 'number', total: true },
      { key: 'blocked', label: 'Blocked', format: 'number', total: true },
      { key: 'total', label: 'Total', format: 'number', total: true },
    ],
    rows: result,
    highlights: [{ label: 'Members', value: String(rows.length) }],
    caveats: ['A snapshot as of now.'],
  };
}

/* -------------------------------------------------------------------------- */
/* Advanced (L12c)                                                            */
/* -------------------------------------------------------------------------- */

const TXN_LABELS: Record<string, string> = {
  issue: 'issued',
  return: 'returned',
  renewal: 'renewed',
  reservation: 'reserved',
};

async function transactionRegister(
  type: 'issue' | 'return' | 'renewal' | 'reservation',
  filters: ReportFilters,
  schoolId: string,
): Promise<ReportResult> {
  const range = resolvePeriod(filters);
  const supabase = await createClient();

  const rows = await fetchAll(() =>
    supabase
      .from('vw_library_transactions')
      .select(
        'occurred_at, transaction_no, book_title, book_code, member_name, member_identifier, performed_by_name',
      )
      .eq('school_id', schoolId)
      .eq('transaction_type', type)
      .gte('occurred_at', range.startsAt)
      .lt('occurred_at', range.endsBefore)
      .order('occurred_at', { ascending: false }),
  );

  return {
    columns: [
      { key: 'occurred_at', label: 'When', format: 'date' },
      { key: 'transaction_no', label: 'Txn' },
      { key: 'book_title', label: 'Book' },
      { key: 'member_name', label: 'Member' },
      { key: 'member_identifier', label: 'Identifier' },
      { key: 'performed_by_name', label: 'By' },
    ],
    rows: rows.map((r) => ({
      occurred_at: dayOf(r.occurred_at),
      transaction_no: r.transaction_no,
      book_title: r.book_title,
      member_name: r.member_name,
      member_identifier: r.member_identifier,
      performed_by_name: r.performed_by_name,
    })),
    highlights: [{ label: `Books ${TXN_LABELS[type]}`, value: String(rows.length) }],
    caveats: [`Covers ${range.from} to ${range.to}.`],
  };
}

interface CatalogueRow {
  book_code: string | null;
  title: string;
  authors: string | null;
  category_name: string | null;
  book_type_name: string | null;
  publisher_name: string | null;
  language_name: string | null;
  class_name: string | null;
  total_copies: number;
  available_copies: number;
}

function fetchCatalogue(schoolId: string) {
  return async () => {
    const supabase = await createClient();
    return fetchAll<CatalogueRow>(() =>
      supabase
        .from('vw_library_book_catalogue')
        .select(
          'book_code, title, authors, category_name, book_type_name, publisher_name, language_name, class_name, total_copies, available_copies',
        )
        .eq('school_id', schoolId)
        .is('archived_at', null),
    );
  };
}

async function bookCatalogue(schoolId: string): Promise<ReportResult> {
  const rows = await fetchCatalogue(schoolId)();
  const copies = rows.reduce((sum, r) => sum + Number(r.total_copies ?? 0), 0);

  return {
    columns: [
      { key: 'book_code', label: 'Code' },
      { key: 'title', label: 'Title' },
      { key: 'authors', label: 'Authors' },
      { key: 'category_name', label: 'Category' },
      { key: 'book_type_name', label: 'Type' },
      { key: 'publisher_name', label: 'Publisher' },
      { key: 'language_name', label: 'Language' },
      { key: 'class_name', label: 'Class' },
      { key: 'total_copies', label: 'Copies', format: 'number', total: true },
      { key: 'available_copies', label: 'Available', format: 'number', total: true },
    ],
    rows: rows
      .slice()
      .sort((a, b) => a.title.localeCompare(b.title))
      .map((r) => ({ ...r })),
    highlights: [
      { label: 'Titles', value: String(rows.length) },
      { label: 'Copies', value: String(copies) },
    ],
    caveats: ['A snapshot as of now. Archived titles are excluded.'],
  };
}

async function booksByField(
  schoolId: string,
  field: 'category_name' | 'publisher_name',
  label: string,
): Promise<ReportResult> {
  const rows = await fetchCatalogue(schoolId)();

  const grouped = new Map<string, ReportRow>();
  for (const r of rows) {
    const key = (r[field] as string | null) ?? 'Unclassified';
    const entry =
      grouped.get(key) ?? ({ group: key, titles: 0, copies: 0, available: 0 } as ReportRow);
    entry.titles = Number(entry.titles) + 1;
    entry.copies = Number(entry.copies) + Number(r.total_copies ?? 0);
    entry.available = Number(entry.available) + Number(r.available_copies ?? 0);
    grouped.set(key, entry);
  }

  const result = [...grouped.values()].sort((a, b) => Number(b.copies) - Number(a.copies));

  return {
    columns: [
      { key: 'group', label },
      { key: 'titles', label: 'Titles', format: 'number', total: true },
      { key: 'copies', label: 'Copies', format: 'number', total: true },
      { key: 'available', label: 'Available', format: 'number', total: true },
    ],
    rows: result,
    highlights: [{ label: `${label} groups`, value: String(result.length) }],
    caveats: ['A snapshot as of now. Archived titles are excluded.'],
  };
}

async function copiesByLocation(schoolId: string): Promise<ReportResult> {
  const supabase = await createClient();

  const [copies, locations] = await Promise.all([
    fetchAll<{ status: string; location_id: string | null }>(() =>
      supabase.from('library_book_copies').select('status, location_id').eq('school_id', schoolId),
    ),
    fetchAll<{ id: string; name: string }>(() =>
      supabase.from('library_locations').select('id, name').eq('school_id', schoolId),
    ),
  ]);
  const locationName = new Map(locations.map((l) => [l.id, l.name]));

  const grouped = new Map<string, ReportRow>();
  for (const r of copies) {
    const key = (r.location_id && locationName.get(r.location_id)) || 'Unshelved';
    const entry =
      grouped.get(key) ??
      ({ location: key, copies: 0, available: 0, issued: 0, other: 0 } as ReportRow);
    entry.copies = Number(entry.copies) + 1;
    if (r.status === 'available') entry.available = Number(entry.available) + 1;
    else if (r.status === 'issued') entry.issued = Number(entry.issued) + 1;
    else entry.other = Number(entry.other) + 1;
    grouped.set(key, entry);
  }

  const result = [...grouped.values()].sort((a, b) => Number(b.copies) - Number(a.copies));

  return {
    columns: [
      { key: 'location', label: 'Location' },
      { key: 'copies', label: 'Copies', format: 'number', total: true },
      { key: 'available', label: 'Available', format: 'number', total: true },
      { key: 'issued', label: 'Issued', format: 'number', total: true },
      { key: 'other', label: 'Other', format: 'number', total: true },
    ],
    rows: result,
    highlights: [{ label: 'Locations', value: String(result.length) }],
    caveats: ['A snapshot as of now. "Other" is reserved, lost, damaged, missing or withdrawn.'],
  };
}

async function memberDirectory(schoolId: string): Promise<ReportResult> {
  const supabase = await createClient();

  const rows = await fetchAll(() =>
    supabase
      .from('vw_library_members')
      .select('display_name, identifier, member_type, class_name, section, department, status')
      .eq('school_id', schoolId),
  );

  return {
    columns: [
      { key: 'display_name', label: 'Member' },
      { key: 'identifier', label: 'Identifier' },
      { key: 'member_type', label: 'Type' },
      { key: 'group', label: 'Class / Department' },
      { key: 'status', label: 'Status' },
    ],
    rows: rows
      .map((r) => ({
        display_name: r.display_name,
        identifier: r.identifier,
        member_type: r.member_type,
        group:
          r.member_type === 'student'
            ? [r.class_name, r.section].filter(Boolean).join(' · ') || '—'
            : r.department ?? '—',
        status: r.status,
      }))
      .sort((a, b) => String(a.display_name).localeCompare(String(b.display_name))),
    highlights: [{ label: 'Members', value: String(rows.length) }],
    caveats: ['A snapshot as of now.'],
  };
}

async function membersByClass(schoolId: string): Promise<ReportResult> {
  const supabase = await createClient();

  const rows = await fetchAll(() =>
    supabase
      .from('vw_library_members')
      .select('class_name, status')
      .eq('school_id', schoolId)
      .eq('member_type', 'student'),
  );

  const grouped = new Map<string, ReportRow>();
  for (const r of rows) {
    const key = r.class_name ?? 'No class';
    const entry =
      grouped.get(key) ??
      ({ class_name: key, active: 0, inactive: 0, blocked: 0, total: 0 } as ReportRow);
    entry[r.status] = Number(entry[r.status] ?? 0) + 1;
    entry.total = Number(entry.total) + 1;
    grouped.set(key, entry);
  }

  const result = [...grouped.values()].sort((a, b) => Number(b.total) - Number(a.total));

  return {
    columns: [
      { key: 'class_name', label: 'Class' },
      { key: 'active', label: 'Active', format: 'number', total: true },
      { key: 'inactive', label: 'Inactive', format: 'number', total: true },
      { key: 'blocked', label: 'Blocked', format: 'number', total: true },
      { key: 'total', label: 'Total', format: 'number', total: true },
    ],
    rows: result,
    highlights: [{ label: 'Student members', value: String(rows.length) }],
    caveats: ['A snapshot as of now. Staff members are not shown here.'],
  };
}

async function copyStatusReport(
  schoolId: string,
  kind: 'missing-lost' | 'damaged',
): Promise<ReportResult> {
  const supabase = await createClient();

  const [rows, books] = await Promise.all([
    fetchAll<{
      book_id: string;
      accession_number: string | null;
      barcode: string | null;
      status: string;
      condition: string;
      purchase_price: number | null;
    }>(() => {
      const query = supabase
        .from('library_book_copies')
        .select('book_id, accession_number, barcode, status, condition, purchase_price')
        .eq('school_id', schoolId);
      return kind === 'missing-lost'
        ? query.in('status', ['missing', 'lost'])
        : query.or('status.in.(damaged,repair),condition.in.(damaged,under_repair)');
    }),
    fetchAll<{ id: string; title: string; book_code: string | null }>(() =>
      supabase.from('library_books').select('id, title, book_code').eq('school_id', schoolId),
    ),
  ]);
  const bookById = new Map(books.map((b) => [b.id, b]));

  const value = rows.reduce((sum, r) => sum + Number(r.purchase_price ?? 0), 0);

  return {
    columns: [
      { key: 'title', label: 'Book' },
      { key: 'book_code', label: 'Code' },
      { key: 'accession_number', label: 'Accession' },
      { key: 'barcode', label: 'Barcode' },
      { key: 'status', label: 'Status' },
      { key: 'condition', label: 'Condition' },
      { key: 'purchase_price', label: 'Purchase price', format: 'currency', total: true },
    ],
    rows: rows.map((r) => ({
      title: bookById.get(r.book_id)?.title ?? '—',
      book_code: bookById.get(r.book_id)?.book_code ?? null,
      accession_number: r.accession_number,
      barcode: r.barcode,
      status: r.status,
      condition: r.condition,
      purchase_price: r.purchase_price,
    })),
    highlights: [
      { label: 'Copies', value: String(rows.length) },
      { label: 'Purchase value', value: String(value) },
    ],
    caveats: ['A snapshot as of now.'],
  };
}

async function stockVerificationLog(schoolId: string): Promise<ReportResult> {
  const supabase = await createClient();

  const rows = await fetchAll(() =>
    supabase
      .from('vw_library_stock_verification_sessions')
      .select(
        'session_number, library_name, location_name, status, scan_count, discrepancy_count, started_at, decided_at',
      )
      .eq('school_id', schoolId)
      .order('started_at', { ascending: false }),
  );

  return {
    columns: [
      { key: 'session_number', label: 'Session' },
      { key: 'library_name', label: 'Library' },
      { key: 'location_name', label: 'Location' },
      { key: 'status', label: 'Status' },
      { key: 'scan_count', label: 'Scans', format: 'number', total: true },
      { key: 'discrepancy_count', label: 'Differences', format: 'number', total: true },
      { key: 'started_at', label: 'Started', format: 'date' },
      { key: 'decided_at', label: 'Decided', format: 'date' },
    ],
    rows: rows.map((r) => ({
      session_number: r.session_number,
      library_name: r.library_name,
      location_name: r.location_name ?? 'Whole library',
      status: r.status,
      scan_count: r.scan_count,
      discrepancy_count: r.discrepancy_count,
      started_at: r.started_at ? dayOf(r.started_at) : null,
      decided_at: r.decided_at ? dayOf(r.decided_at) : null,
    })),
    highlights: [{ label: 'Sessions', value: String(rows.length) }],
    caveats: ['A snapshot as of now — every session ever run.'],
  };
}

async function leastIssuedBooks(filters: ReportFilters, schoolId: string): Promise<ReportResult> {
  const range = resolvePeriod(filters);
  const supabase = await createClient();

  const [books, issues] = await Promise.all([
    fetchAll<{ id: string; title: string; book_code: string | null }>(() =>
      supabase
        .from('vw_library_book_catalogue')
        .select('id, title, book_code')
        .eq('school_id', schoolId)
        .is('archived_at', null),
    ),
    fetchAll<{ book_id: string | null }>(() =>
      supabase
        .from('vw_library_transactions')
        .select('book_id')
        .eq('school_id', schoolId)
        .eq('transaction_type', 'issue')
        .gte('occurred_at', range.startsAt)
        .lt('occurred_at', range.endsBefore),
    ),
  ]);

  const count = new Map<string, number>();
  for (const row of issues) {
    if (!row.book_id) continue;
    count.set(row.book_id, (count.get(row.book_id) ?? 0) + 1);
  }

  const result = books
    .map((b) => ({
      book_title: b.title,
      book_code: b.book_code,
      times_issued: count.get(b.id) ?? 0,
    }))
    .sort((a, b) => a.times_issued - b.times_issued || a.book_title.localeCompare(b.book_title));

  const neverIssued = result.filter((r) => r.times_issued === 0).length;

  return {
    columns: [
      { key: 'book_title', label: 'Book' },
      { key: 'book_code', label: 'Code' },
      { key: 'times_issued', label: 'Times issued', format: 'number' },
    ],
    rows: result,
    highlights: [
      { label: 'Titles', value: String(result.length) },
      { label: 'Never issued', value: String(neverIssued) },
    ],
    caveats: [
      `Covers ${range.from} to ${range.to}. Counts issues, not renewals. Archived titles are excluded.`,
    ],
  };
}

async function mostActiveStudents(filters: ReportFilters, schoolId: string): Promise<ReportResult> {
  const range = resolvePeriod(filters);
  const supabase = await createClient();

  const rows = await fetchAll(() =>
    supabase
      .from('vw_library_transactions')
      .select('member_id, member_name, member_identifier, member_type')
      .eq('school_id', schoolId)
      .eq('transaction_type', 'issue')
      .eq('member_type', 'student')
      .gte('occurred_at', range.startsAt)
      .lt('occurred_at', range.endsBefore),
  );

  const byMember = new Map<string, ReportRow>();
  for (const row of rows) {
    if (!row.member_id) continue;
    const entry =
      byMember.get(row.member_id) ??
      ({
        member_name: row.member_name,
        member_identifier: row.member_identifier,
        times_issued: 0,
      } as ReportRow);
    entry.times_issued = Number(entry.times_issued) + 1;
    byMember.set(row.member_id, entry);
  }

  const result = [...byMember.values()].sort(
    (a, b) => Number(b.times_issued) - Number(a.times_issued),
  );

  return {
    columns: [
      { key: 'member_name', label: 'Student' },
      { key: 'member_identifier', label: 'Admission no.' },
      { key: 'times_issued', label: 'Books issued', format: 'number', total: true },
    ],
    rows: result,
    highlights: [
      { label: 'Students active', value: String(result.length) },
      {
        label: 'Most active',
        value: result[0] ? `${result[0].member_name} (${result[0].times_issued})` : '—',
      },
    ],
    caveats: [`Covers ${range.from} to ${range.to}. Counts issues, not renewals.`],
  };
}

async function monthlyUsage(filters: ReportFilters, schoolId: string): Promise<ReportResult> {
  const range = resolvePeriod(filters);
  const supabase = await createClient();

  const rows = await fetchAll(() =>
    supabase
      .from('vw_library_transactions')
      .select('occurred_at, transaction_type')
      .eq('school_id', schoolId)
      .in('transaction_type', ['issue', 'return'])
      .gte('occurred_at', range.startsAt)
      .lt('occurred_at', range.endsBefore),
  );

  const byMonth = new Map<string, ReportRow>();
  for (const row of rows) {
    const month = row.occurred_at.slice(0, 7);
    const entry = byMonth.get(month) ?? ({ month, issues: 0, returns: 0 } as ReportRow);
    if (row.transaction_type === 'issue') entry.issues = Number(entry.issues) + 1;
    if (row.transaction_type === 'return') entry.returns = Number(entry.returns) + 1;
    byMonth.set(month, entry);
  }

  const result = [...byMonth.values()].sort((a, b) => String(b.month).localeCompare(String(a.month)));

  return {
    columns: [
      { key: 'month', label: 'Month' },
      { key: 'issues', label: 'Issues', format: 'number', total: true },
      { key: 'returns', label: 'Returns', format: 'number', total: true },
    ],
    rows: result,
    highlights: [{ label: 'Months', value: String(result.length) }],
    caveats: [`Covers ${range.from} to ${range.to}.`],
  };
}

/* -------------------------------------------------------------------------- */
/* Gap close-out (0219)                                                       */
/* -------------------------------------------------------------------------- */

async function booksByAuthor(schoolId: string): Promise<ReportResult> {
  const supabase = await createClient();

  const [links, authors, books] = await Promise.all([
    fetchAll<{ author_id: string; book_id: string }>(() =>
      supabase.from('library_book_authors').select('author_id, book_id').eq('school_id', schoolId),
    ),
    fetchAll<{ id: string; name: string }>(() =>
      supabase.from('library_authors').select('id, name').eq('school_id', schoolId),
    ),
    fetchAll<{ id: string; archived_at: string | null }>(() =>
      supabase.from('library_books').select('id, archived_at').eq('school_id', schoolId),
    ),
  ]);
  const authorName = new Map(authors.map((a) => [a.id, a.name]));
  const liveBook = new Set(books.filter((b) => !b.archived_at).map((b) => b.id));

  const grouped = new Map<string, ReportRow>();
  for (const link of links) {
    if (!liveBook.has(link.book_id)) continue;
    const key = authorName.get(link.author_id) ?? 'Unknown';
    const entry = grouped.get(key) ?? ({ author: key, titles: 0 } as ReportRow);
    entry.titles = Number(entry.titles) + 1;
    grouped.set(key, entry);
  }
  const result = [...grouped.values()].sort((a, b) => Number(b.titles) - Number(a.titles));

  return {
    columns: [
      { key: 'author', label: 'Author' },
      { key: 'titles', label: 'Titles', format: 'number', total: true },
    ],
    rows: result,
    highlights: [{ label: 'Authors', value: String(result.length) }],
    caveats: ['A snapshot as of now. A title with several authors counts once per author.'],
  };
}

async function membersBySection(schoolId: string): Promise<ReportResult> {
  const supabase = await createClient();
  const rows = await fetchAll(() =>
    supabase
      .from('vw_library_members')
      .select('class_name, section, status')
      .eq('school_id', schoolId)
      .eq('member_type', 'student'),
  );

  const grouped = new Map<string, ReportRow>();
  for (const r of rows) {
    const key = `${r.class_name ?? 'No class'} · ${r.section ?? '—'}`;
    const entry =
      grouped.get(key) ?? ({ group: key, active: 0, inactive: 0, blocked: 0, total: 0 } as ReportRow);
    entry[r.status] = Number(entry[r.status] ?? 0) + 1;
    entry.total = Number(entry.total) + 1;
    grouped.set(key, entry);
  }
  const result = [...grouped.values()].sort((a, b) => String(a.group).localeCompare(String(b.group)));

  return {
    columns: [
      { key: 'group', label: 'Class · Section' },
      { key: 'active', label: 'Active', format: 'number', total: true },
      { key: 'inactive', label: 'Inactive', format: 'number', total: true },
      { key: 'blocked', label: 'Blocked', format: 'number', total: true },
      { key: 'total', label: 'Total', format: 'number', total: true },
    ],
    rows: result,
    highlights: [{ label: 'Student members', value: String(rows.length) }],
    caveats: ['A snapshot as of now.'],
  };
}

async function membersByDepartment(schoolId: string): Promise<ReportResult> {
  const supabase = await createClient();
  const rows = await fetchAll(() =>
    supabase
      .from('vw_library_members')
      .select('department, status')
      .eq('school_id', schoolId)
      .eq('member_type', 'staff'),
  );

  const grouped = new Map<string, ReportRow>();
  for (const r of rows) {
    const key = r.department ?? 'No department';
    const entry =
      grouped.get(key) ?? ({ department: key, active: 0, inactive: 0, blocked: 0, total: 0 } as ReportRow);
    entry[r.status] = Number(entry[r.status] ?? 0) + 1;
    entry.total = Number(entry.total) + 1;
    grouped.set(key, entry);
  }
  const result = [...grouped.values()].sort((a, b) => Number(b.total) - Number(a.total));

  return {
    columns: [
      { key: 'department', label: 'Department' },
      { key: 'active', label: 'Active', format: 'number', total: true },
      { key: 'inactive', label: 'Inactive', format: 'number', total: true },
      { key: 'blocked', label: 'Blocked', format: 'number', total: true },
      { key: 'total', label: 'Total', format: 'number', total: true },
    ],
    rows: result,
    highlights: [{ label: 'Staff members', value: String(rows.length) }],
    caveats: ['A snapshot as of now. Teachers are staff rows and are included here.'],
  };
}

async function waivedFines(filters: ReportFilters, schoolId: string): Promise<ReportResult> {
  const range = resolvePeriod(filters);
  const supabase = await createClient();

  const [waivers, loans] = await Promise.all([
    fetchAll<{ loan_id: string; amount: number; decided_at: string | null; decision_remark: string | null }>(
      () =>
        supabase
          .from('library_fine_waivers')
          .select('loan_id, amount, decided_at, decision_remark')
          .eq('school_id', schoolId)
          .eq('status', 'approved')
          .gte('decided_at', range.startsAt)
          .lt('decided_at', range.endsBefore)
          .order('decided_at', { ascending: false }),
    ),
    fetchAll<{ id: string; book_title: string }>(() =>
      supabase.from('vw_library_loans').select('id, book_title').eq('school_id', schoolId),
    ),
  ]);
  const loanTitle = new Map(loans.map((l) => [l.id, l.book_title]));

  const total = waivers.reduce((sum, w) => sum + Number(w.amount), 0);

  return {
    columns: [
      { key: 'decided_at', label: 'Decided', format: 'date' },
      { key: 'book_title', label: 'Book' },
      { key: 'amount', label: 'Amount waived', format: 'currency', total: true },
      { key: 'decision_remark', label: 'Reason' },
    ],
    rows: waivers.map((w) => ({
      decided_at: w.decided_at ? dayOf(w.decided_at) : null,
      book_title: loanTitle.get(w.loan_id) ?? '—',
      amount: w.amount,
      decision_remark: w.decision_remark,
    })),
    highlights: [
      { label: 'Waivers', value: String(waivers.length) },
      { label: 'Total waived', value: String(total) },
    ],
    caveats: [`Covers ${range.from} to ${range.to}. Approved waivers only.`],
  };
}

async function classWiseUsage(filters: ReportFilters, schoolId: string): Promise<ReportResult> {
  const range = resolvePeriod(filters);
  const supabase = await createClient();

  const [issues, members] = await Promise.all([
    fetchAll<{ member_id: string | null }>(() =>
      supabase
        .from('vw_library_transactions')
        .select('member_id')
        .eq('school_id', schoolId)
        .eq('transaction_type', 'issue')
        .gte('occurred_at', range.startsAt)
        .lt('occurred_at', range.endsBefore),
    ),
    fetchAll<{ id: string; class_name: string | null; member_type: string }>(() =>
      supabase.from('vw_library_members').select('id, class_name, member_type').eq('school_id', schoolId),
    ),
  ]);
  const memberClass = new Map(members.map((m) => [m.id, m.member_type === 'student' ? m.class_name ?? 'No class' : 'Staff']));

  const grouped = new Map<string, number>();
  for (const issue of issues) {
    if (!issue.member_id) continue;
    const key = memberClass.get(issue.member_id) ?? 'Unknown';
    grouped.set(key, (grouped.get(key) ?? 0) + 1);
  }
  const result = [...grouped.entries()]
    .map(([klass, count]) => ({ klass, issues: count }))
    .sort((a, b) => b.issues - a.issues);

  return {
    columns: [
      { key: 'klass', label: 'Class' },
      { key: 'issues', label: 'Books issued', format: 'number', total: true },
    ],
    rows: result,
    highlights: [{ label: 'Classes active', value: String(result.length) }],
    caveats: [`Covers ${range.from} to ${range.to}. Counts issues, not renewals.`],
  };
}

async function stockAdjustments(schoolId: string): Promise<ReportResult> {
  const supabase = await createClient();

  const [discrepancies, sessions, books] = await Promise.all([
    fetchAll<{ session_id: string; discrepancy_type: string; book_id: string | null; notes: string | null }>(() =>
      supabase
        .from('library_stock_verification_discrepancies')
        .select('session_id, discrepancy_type, book_id, notes')
        .eq('school_id', schoolId),
    ),
    fetchAll<{ id: string; session_number: string; status: string; decided_at: string | null }>(() =>
      supabase
        .from('library_stock_verification_sessions')
        .select('id, session_number, status, decided_at')
        .eq('school_id', schoolId)
        .eq('status', 'approved'),
    ),
    fetchAll<{ id: string; title: string }>(() =>
      supabase.from('library_books').select('id, title').eq('school_id', schoolId),
    ),
  ]);
  const approved = new Map(sessions.map((s) => [s.id, s]));
  const bookTitle = new Map(books.map((b) => [b.id, b.title]));

  const rows = discrepancies
    .filter((d) => approved.has(d.session_id))
    .map((d) => ({
      session: approved.get(d.session_id)?.session_number ?? '—',
      decided_at: approved.get(d.session_id)?.decided_at
        ? dayOf(approved.get(d.session_id)!.decided_at as string)
        : null,
      discrepancy_type: d.discrepancy_type,
      book_title: d.book_id ? bookTitle.get(d.book_id) ?? '—' : '—',
      notes: d.notes,
    }));

  return {
    columns: [
      { key: 'session', label: 'Session' },
      { key: 'decided_at', label: 'Approved', format: 'date' },
      { key: 'discrepancy_type', label: 'Type' },
      { key: 'book_title', label: 'Book' },
      { key: 'notes', label: 'Notes' },
    ],
    rows,
    highlights: [{ label: 'Adjustments', value: String(rows.length) }],
    caveats: ['Every frozen discrepancy on a session that was approved.'],
  };
}

export type { ReportColumn };
