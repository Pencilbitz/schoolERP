import { createClient } from '@/lib/supabase/server';
import type {
  LibraryBookCopyStatus,
  LibraryLoanCatalogueRow,
  LibraryMemberType,
} from '@/types/database';

/**
 * What the library dashboard knows beyond `library_dashboard()`.
 *
 * The RPC answers the shape of the collection — how many books, how many
 * copies, what moved today, what is owed. That is the librarian's stock-take,
 * and it stops exactly where the day's work starts: it can say *fourteen books
 * are overdue* and not *which fourteen*, nor how long they have been out, nor
 * whose they are. A count is a prompt to open another screen; a named list is
 * the screen.
 *
 * Computed in TypeScript from rows the caller can already see, like the other
 * module analytics, so a reader whose RLS scope is narrower than the school's
 * gets an honest narrow answer rather than a school-wide one they may not have.
 *
 * ── Why the loan view rather than the loan table ────────────────────────────
 * `vw_library_loans` has already resolved the book title, the member name, and
 * — the part that matters — `overdue_days` and `fine_outstanding`, both of
 * which are computed against the school's own fine settings. Recomputing an
 * ageing band here from `due_date` and today would quietly disagree with the
 * overdue register the moment a school changes its grace period.
 */

/** How far back the "recently" figures on the page look. */
export const WINDOW_DAYS = 30;

/**
 * PostgREST caps a response at `max_rows` — 1000 — so a busy term would lose
 * loans off the end of the window silently. Anything that can exceed it is read
 * in pages and the cap is reported rather than hidden.
 */
const PAGE = 1000;

async function readPaged<Row>(
  read: (from: number, to: number) => PromiseLike<{ data: Row[] | null }>,
  maxPages: number,
): Promise<{ rows: Row[]; capped: boolean }> {
  const rows: Row[] = [];

  for (let page = 0; page < maxPages; page += 1) {
    const { data } = await read(page * PAGE, page * PAGE + PAGE - 1);
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < PAGE) return { rows, capped: false };
  }

  return { rows, capped: true };
}

/** One overdue loan, as the chase list wants it. */
export interface OverdueLoan {
  id: string;
  book: string;
  member: string;
  memberType: LibraryMemberType;
  days: number;
  fine: number;
}

/** A borrower and how much they have moved through the window. */
export interface BorrowerRow {
  name: string;
  loans: number;
  outstanding: number;
}

export interface LibraryDashboardAnalytics {
  /**
   * Overdue loans in ageing bands. Named rather than numbered because "a
   * fortnight late" and "a term late" are different problems with different
   * answers — one is a reminder, the other is a replacement invoice.
   */
  ageing: { label: string; value: number; hint: string }[];
  /** The worst of them, longest out first. */
  worst: OverdueLoan[];
  /** Fines the overdue loans will produce if every book came back today. */
  accruing: number;
  /** Who has the most out, over the window. */
  borrowers: BorrowerRow[];
  /** Every copy by its shelf state, so "available" has a denominator. */
  copies: Partial<Record<LibraryBookCopyStatus, number>>;
  /** Copies that are out of circulation for a reason somebody has to resolve. */
  unavailable: number;
  /** Reservations waiting on a copy, and those held and uncollected. */
  reservations: { waiting: number; ready: number };
  /** Issues and returns per day through the window, oldest first. */
  flow: { label: string; issued: number; returned: number }[];
  /** True when a list hit the page cap and is therefore a floor, not a total. */
  capped: boolean;
}

const EMPTY: LibraryDashboardAnalytics = {
  ageing: [],
  worst: [],
  accruing: 0,
  borrowers: [],
  copies: {},
  unavailable: 0,
  reservations: { waiting: 0, ready: 0 },
  flow: [],
  capped: false,
};

/** The bands, widest last. `to` is inclusive; `null` means "and beyond". */
const BANDS: { label: string; from: number; to: number | null }[] = [
  { label: 'A week or less', from: 1, to: 7 },
  { label: 'One to two weeks', from: 8, to: 14 },
  { label: 'Two weeks to a month', from: 15, to: 30 },
  { label: 'More than a month', from: 31, to: null },
];

export async function loadLibraryDashboardAnalytics(): Promise<LibraryDashboardAnalytics> {
  const supabase = await createClient();

  const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString();

  const [loans, copies, reservations] = await Promise.all([
    // Every loan issued in the window, plus every loan still out however old —
    // an overdue book from last term is exactly the one the chase list needs.
    readPaged<
      Pick<
        LibraryLoanCatalogueRow,
        | 'id'
        | 'book_title'
        | 'member_name'
        | 'member_type'
        | 'status'
        | 'issued_at'
        | 'returned_at'
        | 'is_overdue'
        | 'overdue_days'
        | 'fine_amount'
        | 'fine_outstanding'
      >
    >(
      (from, to) =>
        supabase
          .from('vw_library_loans')
          .select(
            'id, book_title, member_name, member_type, status, issued_at, returned_at, is_overdue, overdue_days, fine_amount, fine_outstanding',
          )
          .or(`issued_at.gte.${since},status.eq.issued`)
          .order('issued_at', { ascending: false })
          .range(from, to),
      4,
    ),
    supabase.from('library_book_copies').select('status'),
    supabase.from('library_reservations').select('status'),
  ]);

  if (loans.rows.length === 0 && !copies.data && !reservations.data) return EMPTY;

  /* ---- Overdue ------------------------------------------------------------ */

  const overdue = loans.rows.filter((loan) => loan.status === 'issued' && loan.is_overdue);

  const ageing = BANDS.map((band) => {
    const inBand = overdue.filter(
      (loan) => loan.overdue_days >= band.from && (band.to === null || loan.overdue_days <= band.to),
    );
    return {
      label: band.label,
      value: inBand.length,
      hint:
        band.to === null
          ? `${band.from}+ days past due`
          : `${band.from}–${band.to} days past due`,
    };
  });

  const worst: OverdueLoan[] = [...overdue]
    .sort((a, b) => b.overdue_days - a.overdue_days)
    .slice(0, 6)
    .map((loan) => ({
      id: loan.id,
      book: loan.book_title,
      member: loan.member_name ?? 'Unnamed member',
      memberType: loan.member_type,
      days: loan.overdue_days,
      fine: loan.fine_amount,
    }));

  // What the school would collect if every overdue book came back today. The
  // fine on an issued loan is an estimate by construction — it is still growing
  // — so it is never added to `fines_outstanding`, which is money already owed
  // on books that are back.
  const accruing = overdue.reduce((sum, loan) => sum + loan.fine_amount, 0);

  /* ---- Borrowers ---------------------------------------------------------- */

  const byMember = new Map<string, BorrowerRow>();
  for (const loan of loans.rows) {
    const name = loan.member_name ?? 'Unnamed member';
    const row = byMember.get(name) ?? { name, loans: 0, outstanding: 0 };
    row.loans += 1;
    if (loan.status === 'issued') row.outstanding += 1;
    byMember.set(name, row);
  }

  const borrowers = [...byMember.values()]
    .sort((a, b) => b.loans - a.loans || b.outstanding - a.outstanding)
    .slice(0, 8);

  /* ---- The shelves -------------------------------------------------------- */

  const copyCounts: Partial<Record<LibraryBookCopyStatus, number>> = {};
  for (const copy of copies.data ?? []) {
    const status = copy.status as LibraryBookCopyStatus;
    copyCounts[status] = (copyCounts[status] ?? 0) + 1;
  }

  // Lost, damaged, in repair or missing: a copy nobody can borrow and somebody
  // has to write off, replace or find. Archived and withdrawn are deliberate
  // and are not a problem, so they are not counted here.
  const unavailable =
    (copyCounts.lost ?? 0) +
    (copyCounts.damaged ?? 0) +
    (copyCounts.repair ?? 0) +
    (copyCounts.missing ?? 0);

  const reservationRows = reservations.data ?? [];
  const waiting = reservationRows.filter((row) => row.status === 'active').length;
  const ready = reservationRows.filter((row) => row.status === 'available').length;

  /* ---- The flow ----------------------------------------------------------- */

  // Issues and returns are separate series on separate days: a book issued on
  // Monday and returned on Friday belongs to both, and summing them into one
  // "movement" line hides which direction the library is going.
  const days = new Map<string, { issued: number; returned: number }>();
  const dayKey = (iso: string) => iso.slice(0, 10);

  for (let i = WINDOW_DAYS - 1; i >= 0; i -= 1) {
    days.set(dayKey(new Date(Date.now() - i * 86_400_000).toISOString()), {
      issued: 0,
      returned: 0,
    });
  }

  for (const loan of loans.rows) {
    const issued = days.get(dayKey(loan.issued_at));
    if (issued) issued.issued += 1;
    if (loan.returned_at) {
      const returned = days.get(dayKey(loan.returned_at));
      if (returned) returned.returned += 1;
    }
  }

  const flow = [...days.entries()].map(([day, counts]) => ({
    label: new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      timeZone: 'UTC',
    }),
    ...counts,
  }));

  return {
    ageing,
    worst,
    accruing,
    borrowers,
    copies: copyCounts,
    unavailable,
    reservations: { waiting, ready },
    flow,
    capped: loans.capped,
  };
}
