import 'server-only';

import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { mapWithLimit } from '@/lib/db/map-with-limit';
import { selectAllIn } from '@/lib/supabase/select-all';
import { formatCurrency } from '@/lib/format';
import { dayRange, startOfMonth, schoolToday } from '@/lib/school-time';
import { MODE_LABELS, PAYMENT_MODES, type PaymentMode } from '@/features/fees/collection-rules';
import { loadClassDues } from '@/features/fees/student-fee-data';
import { fieldColumns, resolveFields } from '@/features/fees/reports/fields';
import {
  findReport,
  type ReportColumn,
  type ReportFilters,
  type ReportResult,
  type ReportRow,
} from '@/features/fees/reports/definitions';
import { inFeeYear } from '@/features/fees/year-scope';

/**
 * Every fee report, read on the server.
 *
 * ── The three rules every query here follows ───────────────────────────────
 *
 * 1. A day is the school's day. `paid_on` is a plain date in the school's own
 *    calendar (0277), so a collection report for August holds August's cash
 *    whenever somebody got round to keying it. Anything filtered on
 *    `created_at` — a waiver, a refund, a reversal — uses the offset bounds
 *    `dayRange` computes, never the server's midnight. A day book that closed
 *    at half past five in the morning is the bug this rule exists against.
 *
 * 2. A cancelled receipt is excluded from money and reported as a count. It is
 *    money the school has stopped claiming, so it cannot sit inside a
 *    collection figure — but a period where fifty thousand rupees was reversed
 *    is a period somebody should look at, so it is never simply dropped.
 *
 * 3. Nothing is quietly truncated. Every list report is capped, and when the
 *    cap bites the report says so in its own caveats rather than handing back a
 *    short answer that looks complete.
 *
 * ── What is NOT here, and why ──────────────────────────────────────────────
 * There is no school-wide "total demanded" report. What a school has charged is
 * computed per student from the price list, the schedule and every concession
 * that reaches them; it is not stored. The dues reports below answer it a class
 * at a time, through the same `loadClassDues` the Fee Dues screen uses, so a
 * student's row here and their row there cannot disagree. A school-wide version
 * would have to sample or approximate — and it would be the most trusted number
 * in the module.
 */

/** A page of rows big enough for a busy month at a large school. */
const LIMIT = 5000;

/**
 * How many ids go into one `in (...)` filter.
 *
 * PostgREST puts them in the URL, so five thousand UUIDs is a request no server
 * will accept — the query fails, or worse, a proxy truncates it and the report
 * comes back short. Everything that fans out from a receipt list batches.
 *
 * It also bounds the ANSWER, which is the half worth stating because no
 * `.limit()` anywhere below says it. Every read batched through `inBatches` is
 * keyed `.in('id', batch)` — one row per id — so a batch comes back with at
 * most three hundred rows, well under the thousand PostgREST silently cuts a
 * response at. A batched read whose rows MULTIPLY per id does not get that for
 * free and must page each batch instead; `receiptTenders` is the one of those
 * and says so.
 */
const IN_BATCH = 300;

type Client = Awaited<ReturnType<typeof createClient>>;

/* -------------------------------------------------------------------------- */
/*  Small shared pieces                                                        */
/* -------------------------------------------------------------------------- */

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    out.push(items.slice(index, index + size));
  }
  return out;
}

/**
 * Run a batched `in (...)` read and concatenate what comes back.
 *
 * A few at a time rather than all at once. `LIMIT` is 5,000, so a busy month
 * fans out to seventeen batches — seventeen simultaneous requests at
 * PostgREST, on an instance whose connections are shared with every other
 * school on the box. `mapWithLimit` hands back results in the batch order
 * `Promise.all` did, so every map built from this is unchanged; only the
 * number in flight at once is.
 */
async function inBatches<T>(ids: string[], run: (batch: string[]) => Promise<T[]>): Promise<T[]> {
  if (ids.length === 0) return [];
  const pages = await mapWithLimit(chunk(ids, IN_BATCH), run, { limit: 4 });
  return pages.flat();
}

const unique = (values: (string | null | undefined)[]): string[] => [
  ...new Set(values.filter((value): value is string => Boolean(value))),
];

/**
 * The period a report runs over.
 *
 * Defaults to this month rather than to today: a report opened with one day in
 * it looks broken, and "how are we doing" is a monthly question.
 */
function period(filters: ReportFilters) {
  const today = schoolToday();
  return dayRange(filters.from || startOfMonth(today), filters.to || today);
}

const money = (value: number) => formatCurrency(value);
const count = (value: number) => value.toLocaleString('en-IN');

/** Sort a list of rows down by one numeric column. */
function sortDown(rows: ReportRow[], key: string): ReportRow[] {
  return rows.sort((a, b) => Number(b[key] ?? 0) - Number(a[key] ?? 0));
}

/** The caveat every capped list carries, or nothing when the cap did not bite. */
function capCaveat(total: number, fetched: number, noun: string): string[] {
  return total > fetched
    ? [
        `This range holds ${count(total)} ${noun} and only the first ${count(fetched)} are shown, ` +
          'so every figure here is incomplete. Narrow the dates.',
      ]
    : [];
}

/* -------------------------------------------------------------------------- */
/*  The lookups every report shares                                            */
/* -------------------------------------------------------------------------- */

/**
 * The small master tables, read whole.
 *
 * Unfiltered on `archived_at` on purpose. A receipt allocated last year against
 * a head since retired still has to appear under its own name — dropping it
 * would make a by-head total disagree with the collected figure above it.
 */
async function classNames(supabase: Client): Promise<Map<string, string>> {
  const { data } = await supabase.from('classes').select('id, name, sort_order').order('sort_order');
  return new Map((data ?? []).map((row) => [row.id, row.name]));
}

interface FeeTypeInfo {
  name: string;
  ledgerId: string | null;
  nature: string;
}

/*
 * Deliberately spans every year (0405).
 *
 * This RESOLVES a head — its name, its ledger, its nature — for a line that
 * already names one. Since fee setup was filed under a year, a receipt from
 * 2026-27 and one from 2027-28 point at two different rows for what the school
 * calls the same head, and a map narrowed to the selected year would fail to
 * name half the lines in any report that crosses a year boundary.
 */
async function feeTypes(supabase: Client): Promise<Map<string, FeeTypeInfo>> {
  const { data } = await supabase
    .from('fee_types')
    .select('id, name, ledger_id, nature')
    .order('sort_order');
  return new Map(
    (data ?? []).map((row) => [
      row.id,
      { name: row.name, ledgerId: row.ledger_id, nature: row.nature },
    ]),
  );
}

interface LedgerInfo {
  name: string;
  group: 'income' | 'liability';
}

/* Spans every year, for the same reason `feeTypes` above does. */
async function ledgers(supabase: Client): Promise<Map<string, LedgerInfo>> {
  const { data } = await supabase
    .from('fee_ledgers')
    .select('id, name, ledger_group')
    .order('sort_order')
    .order('name');
  return new Map(
    (data ?? []).map((row) => [row.id, { name: row.name, group: row.ledger_group }]),
  );
}

async function bankAccounts(supabase: Client): Promise<Map<string, string>> {
  const { data } = await supabase.from('bank_accounts').select('id, name, account_number');
  return new Map(
    (data ?? []).map((row) => [
      row.id,
      row.account_number ? `${row.name} (${row.account_number})` : row.name,
    ]),
  );
}

async function feeCategories(supabase: Client): Promise<Map<string, string>> {
  const { data } = await supabase.from('student_fee_categories').select('id, name');
  return new Map((data ?? []).map((row) => [row.id, row.name]));
}

async function profileNames(supabase: Client, ids: string[]): Promise<Map<string, string>> {
  const rows = await inBatches(ids, async (batch) => {
    const { data } = await supabase.from('profiles').select('id, full_name, email').in('id', batch);
    return data ?? [];
  });
  return new Map(rows.map((row) => [row.id, row.full_name ?? row.email ?? 'Unknown']));
}

interface StudentInfo {
  name: string;
  admissionNo: string | null;
  className: string | null;
  section: string | null;
  classId: string | null;
  rollNo: number | null;
  gender: string | null;
  categoryId: string | null;
  dateOfAdmission: string | null;
  fatherName: string | null;
  motherName: string | null;
  guardianName: string | null;
  guardianPhone: string | null;
  phone: string | null;
  email: string | null;
}

async function students(supabase: Client, ids: string[]): Promise<Map<string, StudentInfo>> {
  const rows = await inBatches(ids, async (batch) => {
    const { data } = await supabase
      .from('students')
      // ONE string literal — a `+` here collapses the inferred row type.
      .select(
        'id, first_name, last_name, admission_no, class_id, class_name, section, roll_no, gender, fee_category_id, date_of_admission, father_name, mother_name, guardian_name, guardian_phone, phone, email',
      )
      .in('id', batch);
    return data ?? [];
  });

  return new Map(
    rows.map((row) => [
      row.id,
      {
        name: [row.first_name, row.last_name].filter(Boolean).join(' '),
        admissionNo: row.admission_no,
        className: row.class_name,
        section: row.section,
        classId: row.class_id,
        rollNo: row.roll_no,
        gender: row.gender,
        categoryId: row.fee_category_id,
        dateOfAdmission: row.date_of_admission,
        fatherName: row.father_name,
        motherName: row.mother_name,
        guardianName: row.guardian_name,
        guardianPhone: row.guardian_phone,
        phone: row.phone,
        email: row.email,
      },
    ]),
  );
}

/* -------------------------------------------------------------------------- */
/*  Filter values, narrowed before they reach a query                          */
/* -------------------------------------------------------------------------- */

/**
 * A filter arrives as query-string text; the columns it is compared against are
 * enums. Anything the URL carries that is not one of a column's own values is
 * not a filter — it is a typo or a hand-edited link — so it falls through to
 * the report's default rather than being sent to PostgREST as a value the
 * database has never held.
 */
const oneOf =
  <T extends string>(allowed: readonly T[]) =>
  (value: string | null | undefined): value is T =>
    typeof value === 'string' && (allowed as readonly string[]).includes(value);

const isPaymentMode = oneOf(PAYMENT_MODES);
const isConcessionStatus = oneOf(['pending', 'approved', 'rejected', 'withdrawn'] as const);
const isWaiverStatus = oneOf(['pending', 'approved', 'rejected', 'withdrawn'] as const);
const isRefundStatus = oneOf(['pending', 'approved', 'rejected'] as const);
const isCancellationStatus = oneOf(['pending', 'approved', 'rejected', 'withdrawn'] as const);
const isChallanStatus = oneOf(['issued', 'paid', 'cancelled', 'superseded'] as const);

/* -------------------------------------------------------------------------- */
/*  Receipts — the spine of the Collection group                               */
/* -------------------------------------------------------------------------- */

interface ReceiptRecord {
  id: string;
  receipt_no: string | null;
  cancellation_no: string | null;
  fee_for: string;
  amount: number;
  fine_amount: number;
  payment_mode: PaymentMode;
  reference_no: string | null;
  remark: string | null;
  paid_on: string;
  created_at: string;
  created_by: string | null;
  deleted_at: string | null;
  student_id: string | null;
  enquiry_id: string | null;
  class_id: string | null;
  bank_account_id: string | null;
  instrument_date: string | null;
  instrument_bank: string | null;
  deleted_by: string | null;
}

const RECEIPT_COLUMNS =
  'id, receipt_no, cancellation_no, fee_for, amount, fine_amount, payment_mode, reference_no, remark, paid_on, created_at, created_by, deleted_at, deleted_by, student_id, enquiry_id, class_id, bank_account_id, instrument_date, instrument_bank';

/**
 * Which receipts a report is looking at.
 *
 * `status` is the report's own word for the same three states everywhere:
 * nothing means live receipts only, which is what a collection figure must be.
 */
async function receipts(
  supabase: Client,
  filters: ReportFilters,
  from: string,
  to: string,
): Promise<{ rows: ReceiptRecord[]; total: number }> {
  let query = supabase
    .from('fee_receipts')
    .select(RECEIPT_COLUMNS, { count: 'exact' })
    /*
     * Bounded on `paid_on`, not on `created_at` (0277). The report asks what
     * came in ON a day, and a back-dated receipt makes those two different
     * questions: Saturday's cash keyed on Monday belongs in Saturday's figures,
     * which are the ones the cash box was counted against.
     */
    .gte('paid_on', from)
    .lte('paid_on', to);

  if (filters.classId) query = query.eq('class_id', filters.classId);
  if (isPaymentMode(filters.mode)) query = query.eq('payment_mode', filters.mode);
  if (filters.collectedBy) query = query.eq('created_by', filters.collectedBy);
  if (filters.bankAccountId) query = query.eq('bank_account_id', filters.bankAccountId);

  if (filters.status === 'cancelled') query = query.not('deleted_at', 'is', null);
  else if (filters.status !== 'all') query = query.is('deleted_at', null);

  const { data, count: total } = await query
    .order('paid_on', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(LIMIT);

  return { rows: (data ?? []) as ReceiptRecord[], total: total ?? 0 };
}

interface AllocationRecord {
  receipt_id: string;
  fee_type_id: string;
  installment_id: string | null;
  amount: number;
  fine_amount: number;
}

async function allocations(supabase: Client, receiptIds: string[]): Promise<AllocationRecord[]> {
  return inBatches(receiptIds, async (batch) => {
    const { data } = await supabase
      .from('fee_receipt_allocations')
      .select('receipt_id, fee_type_id, installment_id, amount, fine_amount')
      .in('receipt_id', batch);
    return (data ?? []) as AllocationRecord[];
  });
}

/**
 * The fee part of a receipt.
 *
 * `amount` already includes the penalty, so the fee is the difference. Adding
 * the two would double-count every late fee in the module.
 */
const feePart = (row: ReceiptRecord) => Number(row.amount) - Number(row.fine_amount ?? 0);

/** One part of a split payment, as a report needs it (0317). */
interface TenderSlice {
  mode: PaymentMode;
  amount: number;
}

/**
 * How the split receipts in a set arrived, keyed by receipt.
 *
 * One query for the whole period rather than one per receipt, on the same
 * reasoning every other lookup here is batched. The map is EMPTY for a period
 * with no split payments, which is most periods at most schools — and an empty
 * map means every report below behaves exactly as it did before 0317.
 *
 * `.in()` is chunked because PostgREST puts the id list in the URL and a period
 * of a thousand receipts would overrun what a server will accept on one line.
 *
 * ── Why the chunk is paged as well (and this one was wrong) ────────────────
 * Unlike every other batched read here, this is not one row per id: a receipt
 * may be split across `MAX_TENDERS` modes, which is six. So a chunk of 200
 * receipt ids can match as many as 1,200 legs, and the hand-rolled loop this
 * replaced took the first 1,000 PostgREST would give it and said nothing.
 *
 * What a lost leg does is worth stating, because it is not a missing row on a
 * screen. `slices` below apportions a receipt across the legs it finds —
 * `fee * leg.amount / total` — so a receipt that arrives carrying four of its
 * six legs has the share of the other two apportioned to nobody, and the
 * by-mode table silently stops adding up to the collected figure printed above
 * it. On the register that same receipt reads "Cash 2000.00" where ₹10,000 was
 * taken. `selectAllIn` pages each chunk to its end.
 *
 * A receipt's legs all sit in one chunk, because the ids are what is chunked,
 * and they still arrive in `seq` order within it — so each receipt's legs are
 * bagged in exactly the order the single query gave them.
 */
async function receiptTenders(
  supabase: Client,
  receiptIds: string[],
): Promise<Map<string, TenderSlice[]>> {
  const bag = new Map<string, TenderSlice[]>();
  if (receiptIds.length === 0) return bag;

  const legs = await selectAllIn(
    receiptIds,
    (ids) =>
      supabase
        .from('fee_receipt_tenders')
        .select('receipt_id, seq, payment_mode, amount')
        .in('receipt_id', ids)
        .order('seq'),
    { label: 'fee_receipt_tenders/report' },
  );

  for (const leg of legs) {
    const slices = bag.get(leg.receipt_id) ?? [];
    slices.push({ mode: leg.payment_mode, amount: Number(leg.amount) });
    bag.set(leg.receipt_id, slices);
  }

  return bag;
}

/** The headline strip every collection report carries, computed the same way. */
function collectionHighlights(rows: ReceiptRecord[]) {
  const total = rows.reduce((sum, row) => sum + Number(row.amount), 0);
  const fine = rows.reduce((sum, row) => sum + Number(row.fine_amount ?? 0), 0);
  return [
    { label: 'Collected', value: money(total) },
    { label: 'Of that, late fees', value: money(fine) },
    { label: 'Receipts', value: count(rows.length) },
  ];
}

/**
 * The caveat that has to travel with every collection figure.
 *
 * Money that closed no named line is real money in the total and absent from
 * every by-head row, and a reader comparing the two deserves to be told why
 * rather than left to find the gap.
 */
const UNATTRIBUTED_NOTE =
  'A receipt taken as a round figure “towards fees” closes no named head, so it is counted in ' +
  'the collected total and appears in no head, ledger or instalment row below.';

const CANCELLED_NOTE =
  'Cancelled receipts are excluded. A reversal is money the school has stopped claiming, so it ' +
  'cannot sit inside a collection figure — the Cancelled receipts report lists them.';

/* -------------------------------------------------------------------------- */
/*  Collection                                                                 */
/* -------------------------------------------------------------------------- */

async function receiptRegister(
  supabase: Client,
  filters: ReportFilters,
): Promise<ReportResult> {
  const { from, to } = period(filters);
  const { rows, total } = await receipts(supabase, filters, from, to);

  const [studentMap, classMap, actorMap, legsOf] = await Promise.all([
    students(supabase, unique(rows.map((row) => row.student_id))),
    classNames(supabase),
    profileNames(supabase, unique(rows.map((row) => row.created_by))),
    // How the split receipts in this period arrived (0317). Empty on a period
    // with none, which is most of them.
    receiptTenders(
      supabase,
      rows.map((row) => row.id),
    ),
  ]);

  const live = rows.filter((row) => row.deleted_at === null);
  const cancelled = rows.filter((row) => row.deleted_at !== null);

  const columns: ReportColumn[] = [
    { key: 'receipt_no', label: 'Receipt No' },
    { key: 'paid_on', label: 'Paid On', format: 'date' },
    { key: 'student', label: 'Student' },
    { key: 'admission_no', label: 'Admission No' },
    { key: 'class_name', label: 'Class' },
    { key: 'fee_for', label: 'Fee For' },
    { key: 'mode', label: 'Mode' },
    { key: 'reference_no', label: 'Reference' },
    { key: 'fee', label: 'Fee', format: 'currency', total: true },
    { key: 'fine', label: 'Late Fee', format: 'currency', total: true },
    { key: 'amount', label: 'Total', format: 'currency', total: true },
    { key: 'collected_by', label: 'Collected By' },
    { key: 'status', label: 'Status' },
  ];

  const table: ReportRow[] = rows.map((row) => {
    const student = row.student_id ? studentMap.get(row.student_id) : null;
    return {
      receipt_no: row.receipt_no,
      paid_on: row.paid_on,
      student: student?.name ?? (row.enquiry_id ? 'Admission applicant' : 'Unknown'),
      admission_no: student?.admissionNo ?? null,
      class_name:
        (row.class_id ? (classMap.get(row.class_id) ?? null) : null) ?? student?.className ?? null,
      fee_for: row.fee_for,
      /*
       * Every part on a split (0317). The register is the audit list — the one
       * a bursar reconciles a bank statement against line by line — so a
       * ₹10,000 row reading "Online transfer" when ₹2,000 of it was cash is
       * exactly the row that wastes an afternoon.
       */
      mode: (() => {
        const legs = legsOf.get(row.id) ?? [];
        return legs.length > 0
          ? legs
              .map((leg) => `${MODE_LABELS[leg.mode] ?? leg.mode} ${leg.amount.toFixed(2)}`)
              .join(' + ')
          : (MODE_LABELS[row.payment_mode] ?? row.payment_mode);
      })(),
      reference_no: row.reference_no,
      fee: feePart(row),
      fine: Number(row.fine_amount ?? 0),
      amount: Number(row.amount),
      collected_by: row.created_by ? (actorMap.get(row.created_by) ?? null) : null,
      status: row.deleted_at ? 'Cancelled' : 'Live',
    };
  });

  return {
    columns,
    rows: table,
    highlights: [
      ...collectionHighlights(live),
      { label: 'Cancelled', value: count(cancelled.length) },
    ],
    caveats: [
      ...capCaveat(total, rows.length, 'receipts'),
      'A receipt is counted on the day the money arrived, not the day it was keyed — a back-dated ' +
        'receipt belongs to the day the cash box was counted against.',
      ...([...legsOf.values()].some((legs) => legs.length > 0)
        ? [
            'A payment taken in more than one mode (0317) names every part in the Mode column. ' +
              'The Reference column shows the largest part’s — the others are on the receipt ' +
              'itself and in the day book.',
          ]
        : []),
      filters.status === 'all'
        ? 'Cancelled receipts are listed here and marked as such. The totals strip counts the live ones only.'
        : filters.status === 'cancelled'
          ? 'Only cancelled receipts are listed. These are reversals: money the school has stopped claiming.'
          : CANCELLED_NOTE,
      'An admission applicant has no student record yet, so their receipt shows no admission number.',
    ],
  };
}

/** Day-wise and month-wise share everything but the key they bucket on. */
async function periodCollection(
  supabase: Client,
  filters: ReportFilters,
  grain: 'day' | 'month',
): Promise<ReportResult> {
  const { from, to } = period(filters);
  const { rows, total } = await receipts(supabase, { ...filters, status: null }, from, to);

  const buckets = new Map<string, { receipts: number; fee: number; fine: number }>();
  for (const row of rows) {
    const key = grain === 'day' ? row.paid_on : row.paid_on.slice(0, 7);
    const bucket = buckets.get(key) ?? { receipts: 0, fee: 0, fine: 0 };
    bucket.receipts += 1;
    bucket.fee += feePart(row);
    bucket.fine += Number(row.fine_amount ?? 0);
    buckets.set(key, bucket);
  }

  const columns: ReportColumn[] = [
    grain === 'day'
      ? { key: 'date', label: 'Date', format: 'date' }
      : { key: 'date', label: 'Month' },
    { key: 'receipts', label: 'Receipts', format: 'number', total: true },
    { key: 'fee', label: 'Fee', format: 'currency', total: true },
    { key: 'fine', label: 'Late Fee', format: 'currency', total: true },
    { key: 'amount', label: 'Total', format: 'currency', total: true },
  ];

  const table: ReportRow[] = [...buckets.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, bucket]) => ({
      date: grain === 'day' ? key : monthLabel(key),
      receipts: bucket.receipts,
      fee: bucket.fee,
      fine: bucket.fine,
      amount: bucket.fee + bucket.fine,
    }));

  return {
    columns,
    rows: table,
    highlights: collectionHighlights(rows),
    caveats: [
      ...capCaveat(total, rows.length, 'receipts'),
      CANCELLED_NOTE,
      grain === 'day'
        ? 'Days on which nothing was taken have no row. An absent date is a day with no receipts, not a gap in the data.'
        : 'A month with no receipts has no row.',
    ],
  };
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** `2026-08` as `August 2026`. Built by hand — the key is a bucket, not a date. */
function monthLabel(key: string): string {
  const [year, month] = key.split('-');
  const index = Number(month) - 1;
  return `${MONTH_NAMES[index] ?? month} ${year}`;
}

/** Head-wise and ledger-wise both start from the same allocation read. */
async function allocationSlices(supabase: Client, filters: ReportFilters) {
  const { from, to } = period(filters);
  const { rows, total } = await receipts(supabase, { ...filters, status: null }, from, to);
  const lines = await allocations(
    supabase,
    rows.map((row) => row.id),
  );

  const [typeMap, ledgerMap] = await Promise.all([feeTypes(supabase), ledgers(supabase)]);

  const collected = rows.reduce((sum, row) => sum + Number(row.amount), 0);
  const allocated = lines.reduce(
    (sum, line) => sum + Number(line.amount) + Number(line.fine_amount ?? 0),
    0,
  );

  return {
    rows,
    lines,
    typeMap,
    ledgerMap,
    total,
    collected,
    /** Collected that no allocation attributes to a head. Never folded into one. */
    unattributed: Math.max(0, collected - allocated),
  };
}

async function headWiseCollection(
  supabase: Client,
  filters: ReportFilters,
): Promise<ReportResult> {
  const { rows, lines, typeMap, ledgerMap, total, collected, unattributed } =
    await allocationSlices(supabase, filters);

  const heads = new Map<string, ReportRow>();
  for (const line of lines) {
    const head = typeMap.get(line.fee_type_id);
    const ledgerId = head?.ledgerId ?? null;

    // A ledger filter narrows the HEADS, not the receipts: the question is
    // "what did the tuition account take", and a receipt that settled tuition
    // and transport together belongs in both answers, at its own two amounts.
    if (filters.ledgerId && ledgerId !== filters.ledgerId) continue;

    const ledger = ledgerId ? ledgerMap.get(ledgerId) : null;
    const row = heads.get(line.fee_type_id) ?? {
      head: head?.name ?? 'Removed fee head',
      ledger: ledger?.name ?? 'Not mapped to a ledger',
      lines: 0,
      fee: 0,
      fine: 0,
      amount: 0,
    };
    row.lines = Number(row.lines) + 1;
    row.fee = Number(row.fee) + Number(line.amount);
    row.fine = Number(row.fine) + Number(line.fine_amount ?? 0);
    row.amount = Number(row.fee) + Number(row.fine);
    heads.set(line.fee_type_id, row);
  }

  const table = sortDown([...heads.values()], 'amount');

  // Its own row, never added to the biggest head. Adding it there would be the
  // application inventing an answer the school never gave.
  if (!filters.ledgerId && unattributed > 0) {
    table.push({
      head: 'Not attributed to a head',
      ledger: '—',
      lines: 0,
      fee: unattributed,
      fine: 0,
      amount: unattributed,
    });
  }

  return {
    columns: [
      { key: 'head', label: 'Fee Head' },
      { key: 'ledger', label: 'Ledger' },
      { key: 'lines', label: 'Lines', format: 'number', total: true },
      { key: 'fee', label: 'Fee', format: 'currency', total: true },
      { key: 'fine', label: 'Late Fee', format: 'currency', total: true },
      { key: 'amount', label: 'Total', format: 'currency', total: true },
    ],
    rows: table,
    highlights: [
      ...collectionHighlights(rows),
      { label: 'Not attributed', value: money(unattributed) },
    ],
    caveats: [
      ...capCaveat(total, rows.length, 'receipts'),
      CANCELLED_NOTE,
      UNATTRIBUTED_NOTE,
      filters.ledgerId
        ? 'Filtered to one ledger, so the head rows sum to less than the collected figure above.'
        : `The head rows and the collected figure agree to the rupee: ${money(collected)}.`,
    ],
  };
}

async function ledgerWiseCollection(
  supabase: Client,
  filters: ReportFilters,
): Promise<ReportResult> {
  const { rows, lines, typeMap, ledgerMap, total, unattributed } = await allocationSlices(
    supabase,
    filters,
  );

  const UNMAPPED = '__unmapped__';
  interface LedgerSlice {
    ledger: string;
    group: string;
    /** A set, so a head settled by ten receipts is still one head. */
    heads: Set<string>;
    fee: number;
    fine: number;
  }
  const slices = new Map<string, LedgerSlice>();

  for (const line of lines) {
    const ledgerId = typeMap.get(line.fee_type_id)?.ledgerId ?? null;
    const ledger = ledgerId ? ledgerMap.get(ledgerId) : null;
    const key = ledgerId ?? UNMAPPED;

    const slice = slices.get(key) ?? {
      ledger: ledger?.name ?? 'Not mapped to a ledger',
      group: ledger ? (ledger.group === 'liability' ? 'Held (liability)' : 'Income') : 'Unknown',
      heads: new Set<string>(),
      fee: 0,
      fine: 0,
    };

    slice.heads.add(line.fee_type_id);
    slice.fee += Number(line.amount);
    slice.fine += Number(line.fine_amount ?? 0);
    slices.set(key, slice);
  }

  const table: ReportRow[] = sortDown(
    [...slices.values()].map((slice) => ({
      ledger: slice.ledger,
      group: slice.group,
      head_count: slice.heads.size,
      fee: slice.fee,
      fine: slice.fine,
      amount: slice.fee + slice.fine,
    })),
    'amount',
  );

  if (unattributed > 0) {
    table.push({
      ledger: 'Not attributed to a head',
      group: 'Unknown',
      head_count: 0,
      fee: unattributed,
      fine: 0,
      amount: unattributed,
    });
  }

  const held = table
    .filter((row) => row.group === 'Held (liability)')
    .reduce((sum, row) => sum + Number(row.amount), 0);

  return {
    columns: [
      { key: 'ledger', label: 'Ledger' },
      { key: 'group', label: 'Account Type' },
      { key: 'head_count', label: 'Heads', format: 'number' },
      { key: 'fee', label: 'Fee', format: 'currency', total: true },
      { key: 'fine', label: 'Late Fee', format: 'currency', total: true },
      { key: 'amount', label: 'Total', format: 'currency', total: true },
    ],
    rows: table,
    highlights: [
      ...collectionHighlights(rows),
      { label: 'Of that, money held', value: money(held) },
    ],
    caveats: [
      ...capCaveat(total, rows.length, 'receipts'),
      CANCELLED_NOTE,
      UNATTRIBUTED_NOTE,
      'Money marked “Held (liability)” is a returnable deposit. It is collection, but it is not ' +
        'income — a year figure that silently included it overstates the school by whatever it ' +
        'will have to hand back.',
      'A head nobody has mapped to a ledger gets its own row rather than being dropped. An ' +
        'accountant reading a ledger report short by one head has no way of knowing it is short.',
    ],
  };
}

async function groupedCollection(
  supabase: Client,
  filters: ReportFilters,
  by: 'class' | 'mode' | 'collector' | 'bank',
): Promise<ReportResult> {
  const { from, to } = period(filters);
  const { rows, total } = await receipts(supabase, { ...filters, status: null }, from, to);

  const [classMap, actorMap, bankMap, legsOf] = await Promise.all([
    by === 'class' ? classNames(supabase) : Promise.resolve(new Map<string, string>()),
    by === 'collector'
      ? profileNames(supabase, unique(rows.map((row) => row.created_by)))
      : Promise.resolve(new Map<string, string>()),
    by === 'bank' ? bankAccounts(supabase) : Promise.resolve(new Map<string, string>()),
    /*
     * How the split receipts in this period arrived (0317). Only for the two
     * groupings a leg can change the answer to — a receipt's class and the
     * clerk who keyed it are facts about the whole of it however it arrived.
     */
    by === 'mode' || by === 'bank'
      ? receiptTenders(
          supabase,
          rows.map((row) => row.id),
        )
      : Promise.resolve(new Map<string, TenderSlice[]>()),
  ]);

  const label: Record<typeof by, string> = {
    class: 'Class',
    mode: 'Mode',
    collector: 'Collected By',
    bank: 'Bank Account',
  };

  function keyOf(row: ReceiptRecord): { key: string; name: string } {
    switch (by) {
      case 'class':
        return {
          key: row.class_id ?? 'none',
          name: row.class_id
            ? (classMap.get(row.class_id) ?? 'Removed class')
            : 'No class on the receipt',
        };
      case 'mode':
        return { key: row.payment_mode, name: MODE_LABELS[row.payment_mode] ?? row.payment_mode };
      case 'collector':
        return {
          key: row.created_by ?? 'none',
          name: row.created_by ? (actorMap.get(row.created_by) ?? 'Unknown') : 'Not recorded',
        };
      case 'bank':
        return {
          key: row.bank_account_id ?? 'none',
          name: row.bank_account_id
            ? (bankMap.get(row.bank_account_id) ?? 'Removed account')
            : 'No account recorded',
        };
    }
  }

  /**
   * How a split receipt is divided between the lines it belongs to (0317).
   *
   * ── Why the fee/late-fee split is pro rata ────────────────────────────────
   * A leg says how much money arrived and in what form. It does not — and
   * cannot — say which part of itself was late fee: the penalty is a property
   * of the LINES the receipt settled, and a parent handing over ₹2,000 in cash
   * against a bill with ₹300 of late fee on it did not designate any of those
   * notes as penalty. So the leg carries the receipt's own ratio, which is the
   * only division that is not an invention and the only one under which the
   * mode rows still add up to the receipt.
   *
   * Stated in the caveats, because a reader summing the Late Fee column across
   * modes is entitled to know it was apportioned rather than recorded.
   */
  function slices(row: ReceiptRecord): { key: string; name: string; fee: number; fine: number }[] {
    const legs = legsOf.get(row.id) ?? [];
    const fee = feePart(row);
    const fine = Number(row.fine_amount ?? 0);

    // No legs: a single-mode receipt, which is nearly all of them and every one
    // written before 0317. It counts whole, exactly as it always did.
    if (legs.length === 0 || by !== 'mode') {
      const { key, name } = keyOf(row);
      return [{ key, name, fee, fine }];
    }

    const total = Number(row.amount);
    if (!(total > 0)) {
      const { key, name } = keyOf(row);
      return [{ key, name, fee, fine }];
    }

    return legs.map((leg) => ({
      key: leg.mode,
      name: MODE_LABELS[leg.mode] ?? leg.mode,
      fee: (fee * leg.amount) / total,
      fine: (fine * leg.amount) / total,
    }));
  }

  const buckets = new Map<string, ReportRow>();
  for (const row of rows) {
    /*
     * `receipts` counts once per bucket the receipt touches, so a split payment
     * appears on the cash line and on the transfer line. It reads slightly high
     * against the headline count above — and the alternative, crediting the
     * whole receipt to one of its modes, would put the MONEY column wrong,
     * which is the column this report exists for.
     */
    for (const slice of slices(row)) {
      const bucket = buckets.get(slice.key) ?? {
        name: slice.name,
        receipts: 0,
        fee: 0,
        fine: 0,
        amount: 0,
      };
      bucket.receipts = Number(bucket.receipts) + 1;
      bucket.fee = Number(bucket.fee) + slice.fee;
      bucket.fine = Number(bucket.fine) + slice.fine;
      bucket.amount = Number(bucket.fee) + Number(bucket.fine);
      buckets.set(slice.key, bucket);
    }
  }

  /*
   * Every mode is listed, including the ones that took nothing. A cash line
   * reading zero is information; its absence reads as an oversight.
   */
  if (by === 'mode') {
    for (const mode of PAYMENT_MODES) {
      if (!buckets.has(mode)) {
        buckets.set(mode, {
          name: MODE_LABELS[mode],
          receipts: 0,
          fee: 0,
          fine: 0,
          amount: 0,
        });
      }
    }
  }

  const collected = rows.reduce((sum, row) => sum + Number(row.amount), 0);
  const table = sortDown([...buckets.values()], 'amount').map((row) => ({
    ...row,
    share: collected > 0 ? Math.round((Number(row.amount) / collected) * 1000) / 10 : 0,
  }));

  const extra: string[] = [];
  if (by === 'class') {
    extra.push(
      'A receipt carries the class the child was in when it was taken, so a promoted student’s ' +
        'older receipts stay under the class that took the money.',
    );
  }
  if (by === 'mode') {
    extra.push('Cash is the line that has to be counted by hand at the end of the day.');

    // Only said when it applies. A caveat about splits on a period that had
    // none is a sentence that trains the reader to skip the caveats.
    if ([...legsOf.values()].some((legs) => legs.length > 0)) {
      extra.push(
        'A payment taken in more than one mode (0317) is divided between those modes by what ' +
          'arrived each way, so it appears on more than one line — the Receipts column therefore ' +
          'counts parts, not receipts. Its late fee is apportioned across the parts in the same ' +
          'proportion, because a penalty belongs to the lines a receipt settled and not to any ' +
          'one of the notes handed over.',
      );
    }
  }
  if (by === 'collector') {
    extra.push(
      'This is who KEYED the receipt, which is not always who took the money — a receipt entered ' +
        'the next morning is credited to whoever entered it.',
    );
  }
  if (by === 'bank') {
    extra.push(
      'Cash and any mode taken without an account named against it fall into “No account ' +
        'recorded” rather than being spread across the accounts that do have one.',
    );
  }

  return {
    columns: [
      { key: 'name', label: label[by] },
      { key: 'receipts', label: 'Receipts', format: 'number', total: true },
      { key: 'fee', label: 'Fee', format: 'currency', total: true },
      { key: 'fine', label: 'Late Fee', format: 'currency', total: true },
      { key: 'amount', label: 'Total', format: 'currency', total: true },
      { key: 'share', label: 'Share', format: 'percent' },
    ],
    rows: table,
    highlights: collectionHighlights(rows),
    caveats: [...capCaveat(total, rows.length, 'receipts'), CANCELLED_NOTE, ...extra],
  };
}

async function installmentWiseCollection(
  supabase: Client,
  filters: ReportFilters,
): Promise<ReportResult> {
  const { rows, lines, typeMap, total, unattributed } = await allocationSlices(supabase, filters);

  const wanted = filters.feeTypeId
    ? lines.filter((line) => line.fee_type_id === filters.feeTypeId)
    : lines;

  const { data: installmentRows } = await supabase
    .from('fee_schedule_installments')
    .select('id, name, seq')
    .order('seq');
  const installments = new Map(
    (installmentRows ?? []).map((row) => [row.id, { name: row.name, seq: row.seq }]),
  );

  const buckets = new Map<string, ReportRow>();
  for (const line of wanted) {
    const installment = line.installment_id ? installments.get(line.installment_id) : null;
    const key = `${line.installment_id ?? 'none'}::${line.fee_type_id}`;
    const bucket = buckets.get(key) ?? {
      installment: installment?.name ?? 'No instalment named',
      seq: installment?.seq ?? 999,
      head: typeMap.get(line.fee_type_id)?.name ?? 'Removed fee head',
      lines: 0,
      fee: 0,
      fine: 0,
      amount: 0,
    };
    bucket.lines = Number(bucket.lines) + 1;
    bucket.fee = Number(bucket.fee) + Number(line.amount);
    bucket.fine = Number(bucket.fine) + Number(line.fine_amount ?? 0);
    bucket.amount = Number(bucket.fee) + Number(bucket.fine);
    buckets.set(key, bucket);
  }

  const table = [...buckets.values()].sort(
    (a, b) =>
      Number(a.seq) - Number(b.seq) || String(a.head).localeCompare(String(b.head)),
  );

  return {
    columns: [
      { key: 'installment', label: 'Instalment' },
      { key: 'head', label: 'Fee Head' },
      { key: 'lines', label: 'Lines', format: 'number', total: true },
      { key: 'fee', label: 'Fee', format: 'currency', total: true },
      { key: 'fine', label: 'Late Fee', format: 'currency', total: true },
      { key: 'amount', label: 'Total', format: 'currency', total: true },
    ],
    rows: table,
    highlights: [
      ...collectionHighlights(rows),
      { label: 'Not attributed', value: money(unattributed) },
    ],
    caveats: [
      ...capCaveat(total, rows.length, 'receipts'),
      CANCELLED_NOTE,
      UNATTRIBUTED_NOTE,
      'A line settled against a head that is not split into instalments is grouped under “No ' +
        'instalment named”. That is a real state, not a missing value.',
      'Instalment names are shared across schedules, so two classes on different schedules with ' +
        'an instalment of the same name are added together here.',
    ],
  };
}

/* -------------------------------------------------------------------------- */
/*  Outstanding                                                                */
/* -------------------------------------------------------------------------- */

/**
 * The dues reports, all three from one computation.
 *
 * `loadClassDues` is the same call the Fee Dues screen makes, so a child's row
 * here and their row there cannot disagree about what they owe — which is the
 * whole reason this does not re-derive the arithmetic.
 */
async function duesReport(
  supabase: Client,
  filters: ReportFilters,
  variant: 'all' | 'defaulters' | 'overdue',
): Promise<ReportResult> {
  const dues = await loadClassDues(filters.classId as string);

  const floor = Number(filters.minOutstanding ?? 0);
  const usable = Number.isFinite(floor) && floor > 0 ? floor : 0;

  let rows = dues.rows;
  if (variant === 'defaulters') {
    rows = rows.filter((row) => row.outstanding > 0 && row.outstanding >= usable);
  }
  if (variant === 'overdue') rows = rows.filter((row) => row.overdue > 0);

  const columns: ReportColumn[] = [
    { key: 'admission_no', label: 'Admission No' },
    { key: 'student', label: 'Student' },
    { key: 'category', label: 'Fee Category' },
    { key: 'payable', label: 'Billed', format: 'currency', total: true },
    ...(dues.tax.enabled
      ? [{ key: 'tax', label: 'Of which tax', format: 'currency' as const, total: true }]
      : []),
    { key: 'waived', label: 'Waived', format: 'currency', total: true },
    { key: 'received', label: 'Paid', format: 'currency', total: true },
    { key: 'outstanding', label: 'Pending', format: 'currency', total: true },
    { key: 'overdue', label: 'Overdue', format: 'currency', total: true },
    { key: 'late_fee', label: 'Late Fee', format: 'currency', total: true },
  ];

  const table: ReportRow[] = rows.map((row) => ({
    admission_no: row.admissionNo,
    student: row.name,
    category: row.categoryName ?? (row.unpriced ? 'Not billed' : '—'),
    payable: row.payable,
    tax: row.tax,
    waived: row.waived,
    received: row.received,
    outstanding: row.outstanding,
    overdue: row.overdue,
    late_fee: row.lateFee,
  }));

  if (variant !== 'all') sortDown(table, variant === 'overdue' ? 'overdue' : 'outstanding');

  const outstanding = table.reduce((sum, row) => sum + Number(row.outstanding ?? 0), 0);
  const overdue = table.reduce((sum, row) => sum + Number(row.overdue ?? 0), 0);

  return {
    columns,
    rows: table,
    highlights: [
      { label: 'Students', value: count(table.length) },
      { label: 'Outstanding', value: money(outstanding) },
      { label: 'Of that, overdue', value: money(overdue) },
      { label: 'Late fees standing', value: money(table.reduce((s, r) => s + Number(r.late_fee ?? 0), 0)) },
    ],
    caveats: [
      `${dues.klass?.name ?? 'This class'} — active students only. A child made inactive keeps ` +
        'their balance, and it is not chased here.',
      dues.unpricedCount > 0
        ? `${count(dues.unpricedCount)} of this class has nothing priced for them at all. That is ` +
          'not the same as owing nothing — it usually means no fee category, or no structure for ' +
          'the one they are on.'
        : 'Every child in this class has a price list against them.',
      'Payable already has approved waivers taken off it, and includes tax where the school ' +
        'charges any. Waived is shown beside it because “we billed ₹40,000 and forgave ₹4,000” ' +
        'and “we billed ₹36,000” are different facts.',
      'Overdue counts only instalments whose due date has passed, and only money attributed to a ' +
        'line — a payment made towards nothing in particular does not clear an overdue instalment.',
      'Late fees are as they stand today, and are never inside Payable.',
      ...(variant === 'defaulters' && usable > 0
        ? [`Only balances of ${money(usable)} or more are listed.`]
        : []),
    ],
  };
}

/**
 * Billed, paid and pending split by head — for one class.
 *
 * ── Why `paid` here can be less than the class's collection ────────────────
 * These are ALLOCATED rupees: money a receipt named a head for. A payment taken
 * as a round figure "towards fees" names none, so it never lands in a head row.
 * The student-wise register counts it (its Paid column is every receipt), which
 * is why the two reports can legitimately disagree — and why both say so.
 */
async function headDuesReport(
  supabase: Client,
  filters: ReportFilters,
  variant: 'head' | 'student',
): Promise<ReportResult> {
  const dues = await loadClassDues(filters.classId as string, { perHead: true });

  const lines = filters.feeTypeId
    ? dues.heads.filter((line) => line.feeTypeId === filters.feeTypeId)
    : dues.heads;

  const billed = lines.reduce((sum, line) => sum + line.payable, 0);
  const paid = lines.reduce((sum, line) => sum + line.paid, 0);
  const pending = lines.reduce((sum, line) => sum + line.due, 0);

  const shared = [
    { label: 'Billed', value: money(billed) },
    { label: 'Paid', value: money(paid) },
    { label: 'Pending', value: money(pending) },
    { label: 'Of that, overdue', value: money(lines.reduce((sum, l) => sum + l.overdue, 0)) },
  ];

  const caveats = [
    `${dues.klass?.name ?? 'This class'} — active students only, on the price list, schedule and ` +
      'concessions that reach each child.',
    'Billed already has approved waivers taken off it, and includes tax where the school charges any.',
    'Paid counts money a receipt ATTRIBUTED to this head. A payment taken as a round figure ' +
      '“towards fees” closes no head, so it raises a child’s Paid on the student-wise register ' +
      'and nothing here — the two reports are both right and can differ by exactly that money.',
    'Overdue is the part of Pending whose instalment date has already passed. A head priced for ' +
      'the whole year has no due date, so it can be pending but never overdue.',
    'Late fees are not in any column here: they are charged against a child, not against a head.',
  ];

  if (variant === 'head') {
    interface HeadBucket {
      head: string;
      /** A set, so a child charged the head twice is still one student. */
      children: Set<string>;
      billed: number;
      waived: number;
      paid: number;
      pending: number;
      overdue: number;
    }
    const buckets = new Map<string, HeadBucket>();

    for (const line of lines) {
      const bucket = buckets.get(line.feeTypeId) ?? {
        head: line.feeTypeName,
        children: new Set<string>(),
        billed: 0,
        waived: 0,
        paid: 0,
        pending: 0,
        overdue: 0,
      };

      bucket.children.add(line.studentId);
      bucket.billed += line.payable;
      bucket.waived += line.waived;
      bucket.paid += line.paid;
      bucket.pending += line.due;
      bucket.overdue += line.overdue;
      buckets.set(line.feeTypeId, bucket);
    }

    const rows: ReportRow[] = sortDown(
      [...buckets.values()].map((bucket) => ({
        head: bucket.head,
        students: bucket.children.size,
        billed: bucket.billed,
        waived: bucket.waived,
        paid: bucket.paid,
        pending: bucket.pending,
        overdue: bucket.overdue,
        // How much of what this head billed has actually come in. The headline
        // a bursar reads down the column: a head at 30% is the one to chase.
        collected:
          bucket.billed > 0 ? Math.round((bucket.paid / bucket.billed) * 1000) / 10 : 0,
      })),
      'billed',
    );

    return {
      columns: [
        { key: 'head', label: 'Fee Head' },
        { key: 'students', label: 'Students', format: 'number', total: true },
        { key: 'billed', label: 'Billed', format: 'currency', total: true },
        { key: 'waived', label: 'Waived', format: 'currency', total: true },
        { key: 'paid', label: 'Paid', format: 'currency', total: true },
        { key: 'pending', label: 'Pending', format: 'currency', total: true },
        { key: 'overdue', label: 'Overdue', format: 'currency', total: true },
        { key: 'collected', label: 'Collected', format: 'percent' },
      ],
      rows,
      highlights: [{ label: 'Heads charged', value: count(rows.length) }, ...shared],
      caveats: [
        ...caveats,
        'A child counts once under every head they are charged, so the Students column does not ' +
          'add up to the size of the class.',
      ],
    };
  }

  const rows: ReportRow[] = lines
    .map((line) => ({
      admission_no: line.admissionNo,
      student: line.studentName,
      category: line.categoryName ?? '—',
      head: line.feeTypeName,
      billed: line.payable,
      waived: line.waived,
      paid: line.paid,
      pending: line.due,
      overdue: line.overdue,
      standing: line.due === 0 ? 'Settled' : line.paid > 0 ? 'Part paid' : 'Unpaid',
    }))
    .sort(
      (a, b) =>
        String(a.student).localeCompare(String(b.student)) ||
        String(a.head).localeCompare(String(b.head)),
    );

  return {
    columns: [
      { key: 'admission_no', label: 'Admission No' },
      { key: 'student', label: 'Student' },
      { key: 'category', label: 'Fee Category' },
      { key: 'head', label: 'Fee Head' },
      { key: 'billed', label: 'Billed', format: 'currency', total: true },
      { key: 'waived', label: 'Waived', format: 'currency', total: true },
      { key: 'paid', label: 'Paid', format: 'currency', total: true },
      { key: 'pending', label: 'Pending', format: 'currency', total: true },
      { key: 'overdue', label: 'Overdue', format: 'currency', total: true },
      { key: 'standing', label: 'Standing' },
    ],
    rows,
    highlights: [{ label: 'Lines', value: count(rows.length) }, ...shared],
    caveats: [
      ...caveats,
      'One row per child per head. A child charged six heads is six rows, and a head nobody in ' +
        'this class is charged has none.',
      '“Part paid” means something was allocated to that head and something is still open — it is ' +
        'the state a counter settles next.',
    ],
  };
}

/* -------------------------------------------------------------------------- */
/*  Concessions                                                                */
/* -------------------------------------------------------------------------- */

async function concessionRegister(
  supabase: Client,
  filters: ReportFilters,
): Promise<ReportResult> {
  const status = filters.status ?? 'approved';

  let query = supabase
    .from('student_fee_concessions')
    .select(
      'id, student_id, concession_id, fee_type_id, status, remark, approved_at, approved_by, created_at',
      { count: 'exact' },
    );
  if (isConcessionStatus(status)) query = query.eq('status', status);

  const { data, count: total } = await query
    .order('created_at', { ascending: false })
    .limit(LIMIT);
  const grants = data ?? [];

  const [studentMap, typeMap, actorMap, schemes] = await Promise.all([
    students(supabase, unique(grants.map((row) => row.student_id))),
    feeTypes(supabase),
    profileNames(supabase, unique(grants.map((row) => row.approved_by))),
    /* A lookup, not the spine: every row here is named by a grant that
       already exists, so it spans years the way the head map does. */
    supabase.from('fee_concessions').select('id, name, kind, concession_type, value'),
  ]);
  const schemeMap = new Map((schemes.data ?? []).map((row) => [row.id, row]));

  const rows: ReportRow[] = grants
    /* Narrowed before the row is built rather than after: a class filter that
       ran over finished rows needed a throwaway id column on every one of them,
       which then had to be stripped again on the way out. */
    .filter(
      (grant) => !filters.classId || studentMap.get(grant.student_id)?.classId === filters.classId,
    )
    .map((grant) => {
      const student = studentMap.get(grant.student_id);
      const scheme = schemeMap.get(grant.concession_id);
      return {
        student: student?.name ?? 'Unknown',
        admission_no: student?.admissionNo ?? null,
        class_name: student?.className ?? null,
        concession: scheme?.name ?? 'Removed scheme',
        kind: scheme ? titleCase(scheme.kind) : '—',
        value:
          scheme?.concession_type === 'percent'
            ? `${scheme.value}%`
            : scheme
              ? formatCurrency(scheme.value)
              : '—',
        head: grant.fee_type_id
          ? (typeMap.get(grant.fee_type_id)?.name ?? 'Removed fee head')
          : 'Every head the scheme covers',
        status: titleCase(grant.status),
        approved_on: grant.approved_at ? grant.approved_at.slice(0, 10) : null,
        approved_by: grant.approved_by ? (actorMap.get(grant.approved_by) ?? null) : null,
        remark: grant.remark,
      };
    });

  return {
    columns: [
      { key: 'student', label: 'Student' },
      { key: 'admission_no', label: 'Admission No' },
      { key: 'class_name', label: 'Class' },
      { key: 'concession', label: 'Concession' },
      { key: 'kind', label: 'Kind' },
      { key: 'value', label: 'Worth' },
      { key: 'head', label: 'Applies To' },
      { key: 'status', label: 'Status' },
      { key: 'approved_on', label: 'Approved On', format: 'date' },
      { key: 'approved_by', label: 'Approved By' },
      { key: 'remark', label: 'Remark' },
    ],
    rows,
    highlights: [
      { label: 'Grants', value: count(rows.length) },
      { label: 'Students', value: count(new Set(rows.map((row) => row.admission_no)).size) },
      { label: 'Schemes in use', value: count(new Set(rows.map((row) => row.concession)).size) },
    ],
    caveats: [
      ...capCaveat(total ?? 0, grants.length, 'grants'),
      'Worth is the scheme’s own rate — a percentage or a flat amount — not the rupees this child ' +
        'has actually saved. What a concession is worth to one family depends on what they are ' +
        'charged, which the dues register computes per student.',
      'A grant with no head named applies to every head the scheme itself targets.',
      status === 'approved'
        ? 'Approved grants only. Pending requests are not concessions yet.'
        : `Filtered to ${status === 'all' ? 'every status' : status} grants.`,
      ...(filters.classId
        ? ['Narrowed to one class, using the class the child is in NOW rather than when the grant was made.']
        : []),
    ],
  };
}

async function concessionSummary(
  supabase: Client,
  filters: ReportFilters,
): Promise<ReportResult> {
  const status = filters.status ?? 'approved';

  let query = supabase
    .from('student_fee_concessions')
    .select('concession_id, student_id, status', { count: 'exact' });
  if (isConcessionStatus(status)) query = query.eq('status', status);
  const { data, count: total } = await query.limit(LIMIT);
  const grants = data ?? [];

  /* One row per scheme, so this is the report's spine and not a lookup — it
     takes the selected year. Unscoped it would list every year's schemes, and
     after a rollover that is the same scheme printed once per year it has
     existed, each with its own partial student count. */
  const { data: schemes } = await inFeeYear(
    supabase.from('fee_concessions').select('id, name, code, kind, concession_type, value, is_active'),
    (await getAcademicYear()).selected?.id ?? null,
  ).order('name');

  const byScheme = new Map<string, { students: Set<string>; grants: number }>();
  for (const grant of grants) {
    const bucket = byScheme.get(grant.concession_id) ?? { students: new Set<string>(), grants: 0 };
    bucket.students.add(grant.student_id);
    bucket.grants += 1;
    byScheme.set(grant.concession_id, bucket);
  }

  const rows: ReportRow[] = (schemes ?? []).map((scheme) => {
    const bucket = byScheme.get(scheme.id);
    return {
      concession: scheme.name,
      code: scheme.code,
      kind: titleCase(scheme.kind),
      basis: scheme.concession_type === 'percent' ? 'Percentage' : 'Flat amount',
      value: scheme.concession_type === 'percent' ? `${scheme.value}%` : formatCurrency(scheme.value),
      students: bucket?.students.size ?? 0,
      grants: bucket?.grants ?? 0,
      active: scheme.is_active ? 'Yes' : 'No',
    };
  });

  return {
    columns: [
      { key: 'concession', label: 'Concession' },
      { key: 'code', label: 'Code' },
      { key: 'kind', label: 'Kind' },
      { key: 'basis', label: 'Basis' },
      { key: 'value', label: 'Rate' },
      { key: 'students', label: 'Students', format: 'number', total: true },
      { key: 'grants', label: 'Grants', format: 'number', total: true },
      { key: 'active', label: 'Active' },
    ],
    rows: sortDown(rows, 'students'),
    highlights: [
      { label: 'Schemes', value: count(rows.length) },
      { label: 'In use', value: count(rows.filter((row) => Number(row.students) > 0).length) },
      { label: 'Students covered', value: count(new Set(grants.map((g) => g.student_id)).size) },
    ],
    caveats: [
      ...capCaveat(total ?? 0, grants.length, 'grants'),
      'Every scheme is listed, including the ones nobody is on. A scheme reading zero is ' +
        'information — it is usually a scheme somebody built and never assigned.',
      'A child on two schemes counts once under each, so the Students column does not add up to ' +
        'the number of children with a concession.',
    ],
  };
}

async function waiverRegister(supabase: Client, filters: ReportFilters): Promise<ReportResult> {
  const { startsAt, endsBefore } = period(filters);
  const status = filters.status ?? 'approved';

  let query = supabase
    .from('fee_waivers')
    .select(
      'id, student_id, kind, fee_type_id, amount, reason, status, requested_at, requested_by, decided_at, decided_by, decision_remark',
      { count: 'exact' },
    )
    .gte('requested_at', startsAt)
    .lt('requested_at', endsBefore);
  if (isWaiverStatus(status)) query = query.eq('status', status);

  const { data, count: total } = await query
    .order('requested_at', { ascending: false })
    .limit(LIMIT);
  const waivers = data ?? [];

  const [studentMap, typeMap, actorMap] = await Promise.all([
    students(supabase, unique(waivers.map((row) => row.student_id))),
    feeTypes(supabase),
    profileNames(supabase, [
      ...unique(waivers.map((row) => row.requested_by)),
      ...unique(waivers.map((row) => row.decided_by)),
    ]),
  ]);

  const rows: ReportRow[] = waivers
    .filter(
      (waiver) =>
        !filters.classId || studentMap.get(waiver.student_id)?.classId === filters.classId,
    )
    .map((waiver) => {
      const student = studentMap.get(waiver.student_id);
      return {
        requested_on: waiver.requested_at.slice(0, 10),
        student: student?.name ?? 'Unknown',
        admission_no: student?.admissionNo ?? null,
        class_name: student?.className ?? null,
        kind: waiver.kind === 'fine' ? 'Late fee' : 'Fee',
        head: typeMap.get(waiver.fee_type_id)?.name ?? 'Removed fee head',
        amount: Number(waiver.amount),
        reason: waiver.reason,
        status: titleCase(waiver.status),
        requested_by: waiver.requested_by ? (actorMap.get(waiver.requested_by) ?? null) : null,
        decided_on: waiver.decided_at ? waiver.decided_at.slice(0, 10) : null,
        decided_by: waiver.decided_by ? (actorMap.get(waiver.decided_by) ?? null) : null,
        decision_remark: waiver.decision_remark,
      };
    });

  const approved = rows.filter((row) => row.status === 'Approved');

  return {
    columns: [
      { key: 'requested_on', label: 'Requested On', format: 'date' },
      { key: 'student', label: 'Student' },
      { key: 'admission_no', label: 'Admission No' },
      { key: 'class_name', label: 'Class' },
      { key: 'kind', label: 'Waives' },
      { key: 'head', label: 'Fee Head' },
      { key: 'amount', label: 'Amount', format: 'currency', total: true },
      { key: 'reason', label: 'Reason' },
      { key: 'status', label: 'Status' },
      { key: 'requested_by', label: 'Requested By' },
      { key: 'decided_on', label: 'Decided On', format: 'date' },
      { key: 'decided_by', label: 'Decided By' },
      { key: 'decision_remark', label: 'Decision Note' },
    ],
    rows,
    highlights: [
      { label: 'Requests', value: count(rows.length) },
      { label: 'Approved', value: count(approved.length) },
      {
        label: 'Written off',
        value: money(approved.reduce((sum, row) => sum + Number(row.amount), 0)),
      },
    ],
    caveats: [
      ...capCaveat(total ?? 0, waivers.length, 'waivers'),
      'Counted by the day the waiver was REQUESTED, so a request made in March and approved in ' +
        'April sits in March here. The decision date is its own column.',
      'An approved waiver is already deducted from what the child is shown as owing, in the dues ' +
        'register and at the counter.',
      status === 'approved'
        ? 'Approved waivers only — a pending request has written nothing off yet.'
        : `Filtered to ${status === 'all' ? 'every status' : status} requests.`,
    ],
  };
}

/* -------------------------------------------------------------------------- */
/*  Adjustments                                                                */
/* -------------------------------------------------------------------------- */

async function refundRegister(supabase: Client, filters: ReportFilters): Promise<ReportResult> {
  const { startsAt, endsBefore } = period(filters);

  let query = supabase
    .from('fee_refunds')
    .select(
      'id, student_id, class_id, receipt_id, wallet_id, refund_no, amount, reason, mode, reference_no, status, requested_at, requested_by, decided_at, decided_by, decision_note',
      { count: 'exact' },
    )
    .gte('requested_at', startsAt)
    .lt('requested_at', endsBefore);
  if (filters.classId) query = query.eq('class_id', filters.classId);
  if (isRefundStatus(filters.status)) query = query.eq('status', filters.status);

  const { data, count: total } = await query
    .order('requested_at', { ascending: false })
    .limit(LIMIT);
  const refunds = data ?? [];

  const receiptIds = unique(refunds.map((row) => row.receipt_id));
  const receiptNos = await inBatches(receiptIds, async (batch) => {
    const { data: rows } = await supabase
      .from('fee_receipts')
      .select('id, receipt_no')
      .in('id', batch);
    return rows ?? [];
  });
  const receiptNo = new Map(receiptNos.map((row) => [row.id, row.receipt_no]));

  const [studentMap, classMap, actorMap] = await Promise.all([
    students(supabase, unique(refunds.map((row) => row.student_id))),
    classNames(supabase),
    profileNames(supabase, [
      ...unique(refunds.map((row) => row.requested_by)),
      ...unique(refunds.map((row) => row.decided_by)),
    ]),
  ]);

  const rows: ReportRow[] = refunds.map((refund) => {
    const student = studentMap.get(refund.student_id);
    return {
      refund_no: refund.refund_no,
      requested_on: refund.requested_at.slice(0, 10),
      student: student?.name ?? 'Unknown',
      admission_no: student?.admissionNo ?? null,
      class_name:
        (refund.class_id ? (classMap.get(refund.class_id) ?? null) : null) ??
        student?.className ??
        null,
      // A wallet payout is drawn against a balance, not a collection (0281).
      against_receipt: refund.wallet_id
        ? 'Fee wallet'
        : (refund.receipt_id ? (receiptNo.get(refund.receipt_id) ?? '—') : '—'),
      amount: Number(refund.amount),
      mode: MODE_LABELS[refund.mode] ?? refund.mode,
      reference_no: refund.reference_no,
      reason: refund.reason,
      status: titleCase(refund.status),
      requested_by: refund.requested_by ? (actorMap.get(refund.requested_by) ?? null) : null,
      decided_on: refund.decided_at ? refund.decided_at.slice(0, 10) : null,
      decided_by: refund.decided_by ? (actorMap.get(refund.decided_by) ?? null) : null,
      decision_note: refund.decision_note,
    };
  });

  const approved = rows.filter((row) => row.status === 'Approved');

  return {
    columns: [
      { key: 'refund_no', label: 'Refund No' },
      { key: 'requested_on', label: 'Requested On', format: 'date' },
      { key: 'student', label: 'Student' },
      { key: 'admission_no', label: 'Admission No' },
      { key: 'class_name', label: 'Class' },
      { key: 'against_receipt', label: 'Against Receipt' },
      { key: 'amount', label: 'Amount', format: 'currency', total: true },
      { key: 'mode', label: 'Paid Out By' },
      { key: 'reference_no', label: 'Reference' },
      { key: 'reason', label: 'Reason' },
      { key: 'status', label: 'Status' },
      { key: 'requested_by', label: 'Requested By' },
      { key: 'decided_on', label: 'Decided On', format: 'date' },
      { key: 'decided_by', label: 'Decided By' },
      { key: 'decision_note', label: 'Decision Note' },
    ],
    rows,
    highlights: [
      { label: 'Requests', value: count(rows.length) },
      { label: 'Approved', value: count(approved.length) },
      {
        label: 'Paid back',
        value: money(approved.reduce((sum, row) => sum + Number(row.amount), 0)),
      },
    ],
    caveats: [
      ...capCaveat(total ?? 0, refunds.length, 'refunds'),
      'Listed by the day the refund was REQUESTED. A collection report counts a refund in the ' +
        'period it was APPROVED instead, because that is the day the money actually left — so the ' +
        'two reports can legitimately place the same refund in different months.',
      'A pending refund has not left the school. Only the approved ones are money out.',
    ],
  };
}

async function cancelledReceipts(supabase: Client, filters: ReportFilters): Promise<ReportResult> {
  const { startsAt, endsBefore } = period(filters);

  let query = supabase
    .from('fee_receipts')
    .select(RECEIPT_COLUMNS, { count: 'exact' })
    // The day it was REVERSED, which is the event this report is about.
    .not('deleted_at', 'is', null)
    .gte('deleted_at', startsAt)
    .lt('deleted_at', endsBefore);
  if (filters.classId) query = query.eq('class_id', filters.classId);
  if (isPaymentMode(filters.mode)) query = query.eq('payment_mode', filters.mode);

  const { data, count: total } = await query
    .order('deleted_at', { ascending: false })
    .limit(LIMIT);
  const rows = (data ?? []) as ReceiptRecord[];

  const [studentMap, classMap, actorMap] = await Promise.all([
    students(supabase, unique(rows.map((row) => row.student_id))),
    classNames(supabase),
    profileNames(supabase, [
      ...unique(rows.map((row) => row.created_by)),
      ...unique(rows.map((row) => row.deleted_by)),
    ]),
  ]);

  const table: ReportRow[] = rows.map((row) => {
    const student = row.student_id ? studentMap.get(row.student_id) : null;
    return {
      cancellation_no: row.cancellation_no,
      receipt_no: row.receipt_no,
      paid_on: row.paid_on,
      cancelled_on: row.deleted_at ? row.deleted_at.slice(0, 10) : null,
      student: student?.name ?? (row.enquiry_id ? 'Admission applicant' : 'Unknown'),
      admission_no: student?.admissionNo ?? null,
      class_name:
        (row.class_id ? (classMap.get(row.class_id) ?? null) : null) ?? student?.className ?? null,
      amount: Number(row.amount),
      mode: MODE_LABELS[row.payment_mode] ?? row.payment_mode,
      collected_by: row.created_by ? (actorMap.get(row.created_by) ?? null) : null,
      cancelled_by: row.deleted_by ? (actorMap.get(row.deleted_by) ?? null) : null,
      remark: row.remark,
    };
  });

  return {
    columns: [
      { key: 'cancellation_no', label: 'Cancellation No' },
      { key: 'receipt_no', label: 'Receipt No' },
      { key: 'paid_on', label: 'Originally Paid', format: 'date' },
      { key: 'cancelled_on', label: 'Cancelled On', format: 'date' },
      { key: 'student', label: 'Student' },
      { key: 'admission_no', label: 'Admission No' },
      { key: 'class_name', label: 'Class' },
      { key: 'amount', label: 'Amount', format: 'currency', total: true },
      { key: 'mode', label: 'Mode' },
      { key: 'collected_by', label: 'Taken By' },
      { key: 'cancelled_by', label: 'Cancelled By' },
      { key: 'remark', label: 'Cancellation Reason' },
    ],
    rows: table,
    highlights: [
      { label: 'Reversed', value: count(table.length) },
      {
        label: 'Amount reversed',
        value: money(table.reduce((sum, row) => sum + Number(row.amount), 0)),
      },
    ],
    caveats: [
      ...capCaveat(total ?? 0, rows.length, 'reversals'),
      'Listed by the day the receipt was CANCELLED, not the day it was taken — a receipt from ' +
        'March reversed in August appears in August. Both dates are columns.',
      'A cancellation number is stamped by the database, so it is never reused and never skipped. ' +
        'A blank one means the receipt was reversed before that numbering existed.',
      'None of this money is in any collection figure. It is here so a period with a lot of ' +
        'reversals is visible rather than merely smaller than expected.',
    ],
  };
}

async function cancellationRequests(
  supabase: Client,
  filters: ReportFilters,
): Promise<ReportResult> {
  const status = filters.status ?? 'pending';

  let query = supabase
    .from('fee_cancellation_requests')
    .select(
      'id, receipt_id, student_id, amount, reason, status, requested_at, requested_by, decided_at, decided_by, decision_note',
      { count: 'exact' },
    );
  if (isCancellationStatus(status)) query = query.eq('status', status);

  const { data, count: total } = await query
    .order('requested_at', { ascending: false })
    .limit(LIMIT);
  const requests = data ?? [];

  const receiptRows = await inBatches(
    unique(requests.map((row) => row.receipt_id)),
    async (batch) => {
      const { data: rows } = await supabase
        .from('fee_receipts')
        .select('id, receipt_no, paid_on')
        .in('id', batch);
      return rows ?? [];
    },
  );
  const receiptById = new Map(receiptRows.map((row) => [row.id, row]));

  const [studentMap, actorMap] = await Promise.all([
    students(supabase, unique(requests.map((row) => row.student_id))),
    profileNames(supabase, [
      ...unique(requests.map((row) => row.requested_by)),
      ...unique(requests.map((row) => row.decided_by)),
    ]),
  ]);

  const rows: ReportRow[] = requests.map((request) => {
    const student = request.student_id ? studentMap.get(request.student_id) : null;
    const receipt = receiptById.get(request.receipt_id);
    return {
      requested_on: request.requested_at.slice(0, 10),
      receipt_no: receipt?.receipt_no ?? '—',
      paid_on: receipt?.paid_on ?? null,
      student: student?.name ?? 'Unknown',
      admission_no: student?.admissionNo ?? null,
      class_name: student?.className ?? null,
      amount: Number(request.amount),
      reason: request.reason,
      status: titleCase(request.status),
      requested_by: request.requested_by ? (actorMap.get(request.requested_by) ?? null) : null,
      decided_on: request.decided_at ? request.decided_at.slice(0, 10) : null,
      decided_by: request.decided_by ? (actorMap.get(request.decided_by) ?? null) : null,
      decision_note: request.decision_note,
    };
  });

  return {
    columns: [
      { key: 'requested_on', label: 'Requested On', format: 'date' },
      { key: 'receipt_no', label: 'Receipt No' },
      { key: 'paid_on', label: 'Paid On', format: 'date' },
      { key: 'student', label: 'Student' },
      { key: 'admission_no', label: 'Admission No' },
      { key: 'class_name', label: 'Class' },
      { key: 'amount', label: 'Amount', format: 'currency', total: true },
      { key: 'reason', label: 'Reason' },
      { key: 'status', label: 'Status' },
      { key: 'requested_by', label: 'Requested By' },
      { key: 'decided_on', label: 'Decided On', format: 'date' },
      { key: 'decided_by', label: 'Decided By' },
      { key: 'decision_note', label: 'Decision Note' },
    ],
    rows,
    highlights: [
      { label: 'Requests', value: count(rows.length) },
      {
        label: 'Value',
        value: money(rows.reduce((sum, row) => sum + Number(row.amount), 0)),
      },
    ],
    caveats: [
      ...capCaveat(total ?? 0, requests.length, 'requests'),
      'A request is not a reversal. The receipt is still live, and the money is still counted as ' +
        'collected, until somebody approves it.',
      status === 'pending'
        ? 'Pending requests only — this is the queue somebody has to work through.'
        : `Filtered to ${status === 'all' ? 'every status' : status} requests.`,
      'Not date-filtered on purpose: a queue is read whole, and an old request nobody decided is ' +
        'exactly the one worth seeing.',
    ],
  };
}

async function bounceCharges(supabase: Client, filters: ReportFilters): Promise<ReportResult> {
  const { startsAt, endsBefore } = period(filters);

  const { data, count: total } = await supabase
    .from('fee_bounce_charges')
    .select(
      'id, student_id, receipt_id, fee_type_id, amount, reason, recorded_by, created_at',
      { count: 'exact' },
    )
    .gte('created_at', startsAt)
    .lt('created_at', endsBefore)
    .order('created_at', { ascending: false })
    .limit(LIMIT);
  const charges = data ?? [];

  const receiptRows = await inBatches(
    unique(charges.map((row) => row.receipt_id)),
    async (batch) => {
      const { data: rows } = await supabase
        .from('fee_receipts')
        .select('id, receipt_no, reference_no, payment_mode')
        .in('id', batch);
      return rows ?? [];
    },
  );
  const receiptById = new Map(receiptRows.map((row) => [row.id, row]));

  const [studentMap, typeMap, actorMap] = await Promise.all([
    students(supabase, unique(charges.map((row) => row.student_id))),
    feeTypes(supabase),
    profileNames(supabase, unique(charges.map((row) => row.recorded_by))),
  ]);

  const rows: ReportRow[] = charges
    .filter(
      (charge) =>
        !filters.classId || studentMap.get(charge.student_id)?.classId === filters.classId,
    )
    .map((charge) => {
      const student = studentMap.get(charge.student_id);
      const receipt = receiptById.get(charge.receipt_id);
      return {
        charged_on: charge.created_at.slice(0, 10),
        student: student?.name ?? 'Unknown',
        admission_no: student?.admissionNo ?? null,
        class_name: student?.className ?? null,
        receipt_no: receipt?.receipt_no ?? '—',
        instrument: receipt?.reference_no ?? '—',
        head: typeMap.get(charge.fee_type_id)?.name ?? 'Removed fee head',
        amount: Number(charge.amount),
        reason: charge.reason,
        recorded_by: charge.recorded_by ? (actorMap.get(charge.recorded_by) ?? null) : null,
      };
    });

  return {
    columns: [
      { key: 'charged_on', label: 'Charged On', format: 'date' },
      { key: 'student', label: 'Student' },
      { key: 'admission_no', label: 'Admission No' },
      { key: 'class_name', label: 'Class' },
      { key: 'receipt_no', label: 'Bounced Receipt' },
      { key: 'instrument', label: 'Instrument' },
      { key: 'head', label: 'Charged To Head' },
      { key: 'amount', label: 'Amount', format: 'currency', total: true },
      { key: 'reason', label: 'Reason' },
      { key: 'recorded_by', label: 'Recorded By' },
    ],
    rows,
    highlights: [
      { label: 'Charges', value: count(rows.length) },
      {
        label: 'Total charged',
        value: money(rows.reduce((sum, row) => sum + Number(row.amount), 0)),
      },
      { label: 'Families affected', value: count(new Set(rows.map((row) => row.admission_no)).size) },
    ],
    caveats: [
      ...capCaveat(total ?? 0, charges.length, 'charges'),
      'A bounce charge is a charge raised, not money collected. It appears in the family’s dues ' +
        'and turns into collection only when they pay it.',
      'The receipt named here is the one whose instrument was returned. That receipt is usually ' +
        'reversed as well, and appears in Cancelled receipts on the day it was.',
    ],
  };
}

/* -------------------------------------------------------------------------- */
/*  Banking                                                                    */
/* -------------------------------------------------------------------------- */

async function instrumentRegister(
  supabase: Client,
  filters: ReportFilters,
): Promise<ReportResult> {
  const { startsAt, endsBefore } = period(filters);

  let query = supabase
    .from('fee_instruments')
    .select(
      'id, reco_no, payment_mode, reference_no, instrument_date, instrument_bank, bank_account_id, amount, utilised_amount, balance_amount, remark, closed_at, close_reason, created_at',
      { count: 'exact' },
    )
    .gte('created_at', startsAt)
    .lt('created_at', endsBefore);
  if (filters.mode === 'cheque' || filters.mode === 'dd') {
    query = query.eq('payment_mode', filters.mode);
  }
  if (filters.bankAccountId) query = query.eq('bank_account_id', filters.bankAccountId);
  if (filters.status === 'closed') query = query.not('closed_at', 'is', null);
  if (filters.status === 'open') query = query.is('closed_at', null);

  const { data, count: total } = await query
    .order('created_at', { ascending: false })
    .limit(LIMIT);
  let instruments = data ?? [];

  // 'unused' is a fact about the amounts rather than a column, so it narrows
  // here rather than in SQL — and it is the one state a bank asks about.
  if (filters.status === 'unused') {
    instruments = instruments.filter((row) => Number(row.utilised_amount) === 0);
  }

  const bankMap = await bankAccounts(supabase);

  const rows: ReportRow[] = instruments.map((row) => ({
    reco_no: row.reco_no,
    mode: row.payment_mode === 'dd' ? 'Demand draft' : 'Cheque',
    reference_no: row.reference_no,
    instrument_date: row.instrument_date,
    instrument_bank: row.instrument_bank,
    bank_account: row.bank_account_id ? (bankMap.get(row.bank_account_id) ?? '—') : '—',
    amount: Number(row.amount),
    utilised: Number(row.utilised_amount),
    balance: Number(row.balance_amount),
    status: row.closed_at ? 'Closed' : Number(row.utilised_amount) === 0 ? 'Nothing drawn' : 'Open',
    closed_on: row.closed_at ? row.closed_at.slice(0, 10) : null,
    close_reason: row.close_reason,
    remark: row.remark,
    taken_on: row.created_at.slice(0, 10),
  }));

  return {
    columns: [
      { key: 'reco_no', label: 'Reco No' },
      { key: 'taken_on', label: 'Taken On', format: 'date' },
      { key: 'mode', label: 'Instrument' },
      { key: 'reference_no', label: 'Number' },
      { key: 'instrument_date', label: 'Instrument Date', format: 'date' },
      { key: 'instrument_bank', label: 'Drawn On' },
      { key: 'bank_account', label: 'Banked Into' },
      { key: 'amount', label: 'Face Value', format: 'currency', total: true },
      { key: 'utilised', label: 'Drawn', format: 'currency', total: true },
      { key: 'balance', label: 'Balance', format: 'currency', total: true },
      { key: 'status', label: 'Status' },
      { key: 'closed_on', label: 'Closed On', format: 'date' },
      { key: 'close_reason', label: 'Close Reason' },
      { key: 'remark', label: 'Remark' },
    ],
    rows,
    highlights: [
      { label: 'Instruments', value: count(rows.length) },
      {
        label: 'Face value',
        value: money(rows.reduce((sum, row) => sum + Number(row.amount), 0)),
      },
      {
        label: 'Undrawn balance',
        value: money(rows.reduce((sum, row) => sum + Number(row.balance), 0)),
      },
    ],
    caveats: [
      ...capCaveat(total ?? 0, instruments.length, 'instruments'),
      'One instrument can settle several receipts, which is what “Drawn” counts. A balance above ' +
        'zero is money the school is holding an instrument for and has not yet applied.',
      'Listed by the day the instrument was TAKEN IN. The date written on the instrument itself ' +
        'is its own column, and the two are often different — a post-dated cheque is the point.',
      'The reconciliation number is stamped by the database, never by the application.',
    ],
  };
}

async function challanRegister(supabase: Client, filters: ReportFilters): Promise<ReportResult> {
  const { startsAt, endsBefore } = period(filters);

  let query = supabase
    .from('fee_challans')
    .select(
      'id, student_id, class_id, challan_no, amount, valid_till, bank_account_id, status, settled_at, closed_at, close_reason, created_at, created_by',
      { count: 'exact' },
    )
    .gte('created_at', startsAt)
    .lt('created_at', endsBefore);
  if (filters.classId) query = query.eq('class_id', filters.classId);
  if (isChallanStatus(filters.status)) query = query.eq('status', filters.status);

  const { data, count: total } = await query
    .order('created_at', { ascending: false })
    .limit(LIMIT);
  const challans = data ?? [];

  const [studentMap, classMap, bankMap, actorMap] = await Promise.all([
    students(supabase, unique(challans.map((row) => row.student_id))),
    classNames(supabase),
    bankAccounts(supabase),
    profileNames(supabase, unique(challans.map((row) => row.created_by))),
  ]);

  const today = schoolToday();

  const rows: ReportRow[] = challans.map((challan) => {
    const student = studentMap.get(challan.student_id);
    const expired =
      challan.status === 'issued' && challan.valid_till !== null && challan.valid_till < today;
    return {
      challan_no: challan.challan_no,
      issued_on: challan.created_at.slice(0, 10),
      student: student?.name ?? 'Unknown',
      admission_no: student?.admissionNo ?? null,
      class_name:
        (challan.class_id ? (classMap.get(challan.class_id) ?? null) : null) ??
        student?.className ??
        null,
      amount: Number(challan.amount),
      valid_till: challan.valid_till,
      bank_account: challan.bank_account_id ? (bankMap.get(challan.bank_account_id) ?? '—') : '—',
      status: expired ? 'Lapsed' : titleCase(challan.status),
      settled_on: challan.settled_at ? challan.settled_at.slice(0, 10) : null,
      close_reason: challan.close_reason,
      issued_by: challan.created_by ? (actorMap.get(challan.created_by) ?? null) : null,
    };
  });

  const paid = rows.filter((row) => row.status === 'Paid');

  return {
    columns: [
      { key: 'challan_no', label: 'Challan No' },
      { key: 'issued_on', label: 'Issued On', format: 'date' },
      { key: 'student', label: 'Student' },
      { key: 'admission_no', label: 'Admission No' },
      { key: 'class_name', label: 'Class' },
      { key: 'amount', label: 'Amount', format: 'currency', total: true },
      { key: 'valid_till', label: 'Valid Till', format: 'date' },
      { key: 'bank_account', label: 'Payable At' },
      { key: 'status', label: 'Status' },
      { key: 'settled_on', label: 'Settled On', format: 'date' },
      { key: 'close_reason', label: 'Close Reason' },
      { key: 'issued_by', label: 'Issued By' },
    ],
    rows,
    highlights: [
      { label: 'Challans', value: count(rows.length) },
      { label: 'Settled', value: count(paid.length) },
      {
        label: 'Value settled',
        value: money(paid.reduce((sum, row) => sum + Number(row.amount), 0)),
      },
      {
        label: 'Still outstanding',
        value: money(
          rows
            .filter((row) => row.status === 'Issued' || row.status === 'Lapsed')
            .reduce((sum, row) => sum + Number(row.amount), 0),
        ),
      },
    ],
    caveats: [
      ...capCaveat(total ?? 0, challans.length, 'challans'),
      'A challan is a demand, not a receipt. Its amount is money the school has ASKED for; only ' +
        'the settled ones have been paid, and those appear in the collection reports too.',
      '“Lapsed” is a challan still unpaid past its valid-till date. The stored status is still ' +
        '“issued” — the bank simply will not take it any more.',
      '“Superseded” means the challan was regenerated, usually because the amount changed. It is ' +
        'not a cancellation and it is not a payment.',
    ],
  };
}

/* -------------------------------------------------------------------------- */
/*  Masters                                                                    */
/* -------------------------------------------------------------------------- */

async function feeHeadMaster(supabase: Client, filters: ReportFilters): Promise<ReportResult> {
  /* The school's head list FOR THE SELECTED YEAR. This is the master, so every
     row is a head — listing all years would print "Tuition Fee" once per year
     the school has run, with no column saying which is which. */
  let query = inFeeYear(
    supabase
      .from('fee_types')
      .select(
        'id, name, code, label, nature, ledger_id, is_active, is_refundable_deposit, payable_online, show_in_parent_portal, tax_mode, tax_percent, max_amount, effective_from, effective_to, archived_at',
      ),
    (await getAcademicYear()).selected?.id ?? null,
  )
    .order('sort_order')
    .order('name');
  if (filters.ledgerId) query = query.eq('ledger_id', filters.ledgerId);

  const [{ data }, ledgerMap] = await Promise.all([query, ledgers(supabase)]);
  const heads = data ?? [];

  const rows: ReportRow[] = heads.map((head) => {
    const ledger = head.ledger_id ? ledgerMap.get(head.ledger_id) : null;
    return {
      name: head.name,
      code: head.code,
      nature: titleCase(head.nature),
      ledger: ledger?.name ?? 'Not mapped',
      account_type: ledger ? (ledger.group === 'liability' ? 'Held (liability)' : 'Income') : '—',
      deposit: head.is_refundable_deposit ? 'Yes' : 'No',
      online: head.payable_online ? 'Yes' : 'No',
      in_portal: head.show_in_parent_portal ? 'Yes' : 'No',
      tax: head.tax_mode === 'exempt' ? 'Exempt' : head.tax_mode === 'custom' ? `${head.tax_percent ?? 0}%` : 'School default',
      max_amount: head.max_amount,
      effective_from: head.effective_from,
      effective_to: head.effective_to,
      status: head.archived_at ? 'Archived' : head.is_active ? 'Active' : 'Inactive',
    };
  });

  return {
    columns: [
      { key: 'name', label: 'Fee Head' },
      { key: 'code', label: 'Code' },
      { key: 'nature', label: 'Nature' },
      { key: 'ledger', label: 'Ledger' },
      { key: 'account_type', label: 'Account Type' },
      { key: 'deposit', label: 'Refundable Deposit' },
      { key: 'online', label: 'Payable Online' },
      { key: 'in_portal', label: 'Shown To Parents' },
      { key: 'tax', label: 'Tax' },
      { key: 'max_amount', label: 'Cap', format: 'currency' },
      { key: 'effective_from', label: 'From', format: 'date' },
      { key: 'effective_to', label: 'To', format: 'date' },
      { key: 'status', label: 'Status' },
    ],
    rows,
    highlights: [
      { label: 'Heads', value: count(rows.length) },
      { label: 'Active', value: count(rows.filter((row) => row.status === 'Active').length) },
      { label: 'Unmapped', value: count(rows.filter((row) => row.ledger === 'Not mapped').length) },
    ],
    caveats: [
      'Archived and inactive heads are listed. A head retired last year still has receipts against ' +
        'it, and a master list that hid it would not explain them.',
      'A head with no ledger is collected but reported under “Not mapped” in every ledger total. ' +
        'That is a setup gap worth closing, and this is where it is visible.',
      'This is the catalogue of heads, not a price list — what each class is charged is in the ' +
        'Fee structure report.',
    ],
  };
}

async function feeStructure(supabase: Client, filters: ReportFilters): Promise<ReportResult> {
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  let structureQuery = supabase
    .from('fee_structures')
    .select('id, name, class_id, category_id, is_active, archived_at');
  if (sessionId) structureQuery = structureQuery.eq('academic_session_id', sessionId);
  if (filters.classId) structureQuery = structureQuery.eq('class_id', filters.classId);
  if (filters.categoryId) structureQuery = structureQuery.eq('category_id', filters.categoryId);

  const { data: structures } = await structureQuery;
  const live = (structures ?? []).filter((row) => row.archived_at === null);

  const items = await inBatches(
    live.map((row) => row.id),
    async (batch) => {
      const { data } = await supabase
        .from('fee_structure_items')
        .select('id, structure_id, fee_type_id, due_date, installment, is_active, sort_order')
        .in('structure_id', batch)
        .order('sort_order');
      return data ?? [];
    },
  );

  /*
   * What each line charges is the sum of its instalment prices — the only
   * thing that bills. The item's own `amount` is the yearly figure kept beside
   * them, and on a line with no instalments it is a number no bill carries, so
   * it is not read here.
   */
  const instalmentPrices = await inBatches(
    items.map((item) => item.id),
    async (batch) => {
      const { data } = await supabase
        .from('fee_structure_item_installments')
        .select('item_id, amount')
        .in('item_id', batch);
      return data ?? [];
    },
  );
  const chargedByItem = new Map<string, number>();
  for (const row of instalmentPrices) {
    chargedByItem.set(row.item_id, (chargedByItem.get(row.item_id) ?? 0) + Number(row.amount));
  }

  const [classMap, categoryMap, typeMap] = await Promise.all([
    classNames(supabase),
    feeCategories(supabase),
    feeTypes(supabase),
  ]);
  const structureById = new Map(live.map((row) => [row.id, row]));

  const rows: ReportRow[] = items
    .filter((item) => item.is_active)
    .filter((item) => !filters.feeTypeId || item.fee_type_id === filters.feeTypeId)
    .map((item) => {
      const structure = structureById.get(item.structure_id);
      return {
        class_name: structure?.class_id
          ? (classMap.get(structure.class_id) ?? 'Removed class')
          : 'Every class',
        category: structure?.category_id
          ? (categoryMap.get(structure.category_id) ?? 'Removed category')
          : 'Every category',
        head: typeMap.get(item.fee_type_id)?.name ?? 'Removed fee head',
        nature: titleCase(typeMap.get(item.fee_type_id)?.nature ?? ''),
        amount: Math.round((chargedByItem.get(item.id) ?? 0) * 100) / 100,
        installment: item.installment,
        due_date: item.due_date,
        structure: structure?.name ?? '—',
      };
    })
    .sort(
      (a, b) =>
        String(a.class_name).localeCompare(String(b.class_name)) ||
        String(a.category).localeCompare(String(b.category)) ||
        String(a.head).localeCompare(String(b.head)),
    );

  return {
    columns: [
      { key: 'class_name', label: 'Class' },
      { key: 'category', label: 'Fee Category' },
      { key: 'head', label: 'Fee Head' },
      { key: 'nature', label: 'Nature' },
      { key: 'amount', label: 'Amount', format: 'currency', total: true },
      { key: 'installment', label: 'Instalment' },
      { key: 'due_date', label: 'Due Date', format: 'date' },
      { key: 'structure', label: 'Structure' },
    ],
    rows,
    highlights: [
      { label: 'Priced lines', value: count(rows.length) },
      { label: 'Structures', value: count(live.length) },
      {
        label: 'Annual value, one child',
        value: money(rows.reduce((sum, row) => sum + Number(row.amount), 0)),
      },
    ],
    caveats: [
      `The price list for ${year.selected?.name ?? 'the selected year'}. Change the year in the ` +
        'sidebar to read another one.',
      'Each row is what ONE child on that class and category is charged for that head. The ' +
        'headline total is therefore a single child’s bill across every row shown, not the ' +
        'school’s income — filter to one class and one category for it to mean anything.',
      'Concessions, waivers, optional heads and ad-hoc charges all move what a particular family ' +
        'actually owes. The dues register is what a family is charged; this is the list it starts from.',
      'Archived structures and inactive lines are not shown.',
    ],
  };
}

async function feeCategoryRoll(supabase: Client, filters: ReportFilters): Promise<ReportResult> {
  let query = supabase
    .from('students')
    .select(
      'id, first_name, last_name, admission_no, class_id, class_name, section, roll_no, fee_category_id, date_of_admission',
      { count: 'exact' },
    )
    .eq('status', 'active');
  if (filters.classId) query = query.eq('class_id', filters.classId);
  if (filters.categoryId) query = query.eq('fee_category_id', filters.categoryId);

  const { data, count: total } = await query
    .order('class_name')
    .order('admission_no')
    .limit(LIMIT);
  const roll = data ?? [];

  const [classMap, categoryMap] = await Promise.all([
    classNames(supabase),
    feeCategories(supabase),
  ]);

  const rows: ReportRow[] = roll.map((student) => ({
    admission_no: student.admission_no,
    student: [student.first_name, student.last_name].filter(Boolean).join(' '),
    class_name:
      (student.class_id ? (classMap.get(student.class_id) ?? null) : null) ??
      student.class_name ??
      null,
    section: student.section,
    roll_no: student.roll_no,
    category: student.fee_category_id
      ? (categoryMap.get(student.fee_category_id) ?? 'Removed category')
      : 'Not billed — no category',
    date_of_admission: student.date_of_admission,
  }));

  const unbilled = rows.filter((row) => row.category === 'Not billed — no category').length;

  return {
    columns: [
      { key: 'admission_no', label: 'Admission No' },
      { key: 'student', label: 'Student' },
      { key: 'class_name', label: 'Class' },
      { key: 'section', label: 'Section' },
      { key: 'roll_no', label: 'Roll No', format: 'number' },
      { key: 'category', label: 'Fee Category' },
      { key: 'date_of_admission', label: 'Admitted On', format: 'date' },
    ],
    rows,
    highlights: [
      { label: 'Students', value: count(rows.length) },
      { label: 'On a category', value: count(rows.length - unbilled) },
      { label: 'On none', value: count(unbilled) },
    ],
    caveats: [
      ...capCaveat(total ?? 0, roll.length, 'students'),
      'A child with no fee category is billed nothing at all — no structure reaches them. That is ' +
        'almost always an oversight rather than a decision, which is why it is counted above.',
      'Active students only.',
    ],
  };
}

async function adhocChargeRegister(
  supabase: Client,
  filters: ReportFilters,
): Promise<ReportResult> {
  const { from, to } = period(filters);

  let query = supabase
    .from('fee_adhoc_charges')
    .select(
      'id, student_id, class_id, fee_type_id, amount, charged_on, due_on, reason, created_by, created_at',
      { count: 'exact' },
    )
    .gte('charged_on', from)
    .lte('charged_on', to);
  if (filters.classId) query = query.eq('class_id', filters.classId);
  if (filters.feeTypeId) query = query.eq('fee_type_id', filters.feeTypeId);

  const { data, count: total } = await query
    .order('charged_on', { ascending: false })
    .limit(LIMIT);
  const charges = data ?? [];

  const [studentMap, classMap, typeMap, actorMap] = await Promise.all([
    students(supabase, unique(charges.map((row) => row.student_id))),
    classNames(supabase),
    feeTypes(supabase),
    profileNames(supabase, unique(charges.map((row) => row.created_by))),
  ]);

  const rows: ReportRow[] = charges.map((charge) => {
    const student = studentMap.get(charge.student_id);
    return {
      charged_on: charge.charged_on,
      student: student?.name ?? 'Unknown',
      admission_no: student?.admissionNo ?? null,
      class_name:
        (charge.class_id ? (classMap.get(charge.class_id) ?? null) : null) ??
        student?.className ??
        null,
      head: typeMap.get(charge.fee_type_id)?.name ?? 'Removed fee head',
      amount: Number(charge.amount),
      due_on: charge.due_on,
      reason: charge.reason,
      raised_by: charge.created_by ? (actorMap.get(charge.created_by) ?? null) : null,
    };
  });

  return {
    columns: [
      { key: 'charged_on', label: 'Charged On', format: 'date' },
      { key: 'student', label: 'Student' },
      { key: 'admission_no', label: 'Admission No' },
      { key: 'class_name', label: 'Class' },
      { key: 'head', label: 'Fee Head' },
      { key: 'amount', label: 'Amount', format: 'currency', total: true },
      { key: 'due_on', label: 'Due On', format: 'date' },
      { key: 'reason', label: 'Reason' },
      { key: 'raised_by', label: 'Raised By' },
    ],
    rows,
    highlights: [
      { label: 'Charges', value: count(rows.length) },
      {
        label: 'Total raised',
        value: money(rows.reduce((sum, row) => sum + Number(row.amount), 0)),
      },
      { label: 'Students', value: count(new Set(rows.map((row) => row.admission_no)).size) },
    ],
    caveats: [
      ...capCaveat(total ?? 0, charges.length, 'charges'),
      'An ad-hoc charge is a demand raised outside the price list — a broken window, a replacement ' +
        'ID card. It is money charged, not money collected; it appears in the family’s dues until ' +
        'they pay it.',
      'Whether a particular charge has been settled is answered in the child’s own fee card, ' +
        'because a receipt can settle part of one.',
    ],
  };
}

async function optionalFeeTakeup(
  supabase: Client,
  filters: ReportFilters,
): Promise<ReportResult> {
  let query = supabase
    .from('student_optional_fees')
    .select('id, student_id, class_id, fee_type_id, starts_on, ends_on, notes, created_at', {
      count: 'exact',
    });
  if (filters.classId) query = query.eq('class_id', filters.classId);
  if (filters.feeTypeId) query = query.eq('fee_type_id', filters.feeTypeId);

  const { data, count: total } = await query.order('created_at', { ascending: false }).limit(LIMIT);
  const takeup = data ?? [];

  const [studentMap, classMap, typeMap] = await Promise.all([
    students(supabase, unique(takeup.map((row) => row.student_id))),
    classNames(supabase),
    feeTypes(supabase),
  ]);

  const today = schoolToday();

  const rows: ReportRow[] = takeup.map((row) => {
    const student = studentMap.get(row.student_id);
    return {
      student: student?.name ?? 'Unknown',
      admission_no: student?.admissionNo ?? null,
      class_name:
        (row.class_id ? (classMap.get(row.class_id) ?? null) : null) ?? student?.className ?? null,
      head: typeMap.get(row.fee_type_id)?.name ?? 'Removed fee head',
      starts_on: row.starts_on,
      ends_on: row.ends_on,
      standing: row.ends_on && row.ends_on < today ? 'Ended' : 'On',
      notes: row.notes,
    };
  });

  return {
    columns: [
      { key: 'student', label: 'Student' },
      { key: 'admission_no', label: 'Admission No' },
      { key: 'class_name', label: 'Class' },
      { key: 'head', label: 'Optional Head' },
      { key: 'starts_on', label: 'From', format: 'date' },
      { key: 'ends_on', label: 'Until', format: 'date' },
      { key: 'standing', label: 'Standing' },
      { key: 'notes', label: 'Notes' },
    ],
    rows,
    highlights: [
      { label: 'Take-ups', value: count(rows.length) },
      { label: 'Currently on', value: count(rows.filter((row) => row.standing === 'On').length) },
      { label: 'Heads in use', value: count(new Set(rows.map((row) => row.head)).size) },
    ],
    caveats: [
      ...capCaveat(total ?? 0, takeup.length, 'take-ups'),
      'An optional head bills nobody until a child is put on it here. A head priced in the ' +
        'structure with no take-up rows charges no family at all, which is a state that looks ' +
        'identical to “nobody has paid it yet”.',
      'A take-up with no end date runs for the rest of the year.',
    ],
  };
}

/* -------------------------------------------------------------------------- */
/*  The custom report                                                          */
/* -------------------------------------------------------------------------- */

async function customCollection(
  supabase: Client,
  filters: ReportFilters,
): Promise<ReportResult> {
  const { from, to } = period(filters);
  const { rows, total } = await receipts(supabase, filters, from, to);

  const fields = resolveFields(filters.fields);
  const wanted = new Set(fields.map((field) => field.id));

  /*
   * Only the lookups the ticked columns actually need.
   *
   * A picker that always joined the students, the classes, the banks and the
   * profiles would make the cheapest possible report — receipt number and
   * amount — as expensive as the most detailed one.
   */
  const needsStudent = fields.some((field) =>
    ['student', 'admission_no', 'section', 'roll_no', 'gender', 'fee_category', 'date_of_admission',
      'father_name', 'mother_name', 'guardian_name', 'guardian_phone', 'phone', 'email', 'class_name',
    ].includes(field.id),
  );

  const [studentMap, classMap, categoryMap, bankMap, actorMap] = await Promise.all([
    needsStudent || filters.categoryId
      ? students(supabase, unique(rows.map((row) => row.student_id)))
      : Promise.resolve(new Map<string, StudentInfo>()),
    wanted.has('class_name') ? classNames(supabase) : Promise.resolve(new Map<string, string>()),
    wanted.has('fee_category') ? feeCategories(supabase) : Promise.resolve(new Map<string, string>()),
    wanted.has('bank_account') ? bankAccounts(supabase) : Promise.resolve(new Map<string, string>()),
    wanted.has('collected_by')
      ? profileNames(supabase, unique(rows.map((row) => row.created_by)))
      : Promise.resolve(new Map<string, string>()),
  ]);

  const chosen = filters.categoryId
    ? rows.filter((row) => {
        const student = row.student_id ? studentMap.get(row.student_id) : null;
        return student?.categoryId === filters.categoryId;
      })
    : rows;

  const table: ReportRow[] = chosen.map((row) => {
    const student = row.student_id ? studentMap.get(row.student_id) : null;

    const all: ReportRow = {
      receipt_no: row.receipt_no,
      paid_on: row.paid_on,
      keyed_on: row.created_at.slice(0, 10),
      fee_for: row.fee_for,
      remark: row.remark,
      status: row.deleted_at ? 'Cancelled' : 'Live',
      cancellation_no: row.cancellation_no,

      fee_amount: feePart(row),
      fine_amount: Number(row.fine_amount ?? 0),
      amount: Number(row.amount),

      student: student?.name ?? (row.enquiry_id ? 'Admission applicant' : 'Unknown'),
      admission_no: student?.admissionNo ?? null,
      class_name:
        (row.class_id ? (classMap.get(row.class_id) ?? null) : null) ?? student?.className ?? null,
      section: student?.section ?? null,
      roll_no: student?.rollNo ?? null,
      fee_category: student?.categoryId
        ? (categoryMap.get(student.categoryId) ?? 'Removed category')
        : null,
      gender: student?.gender ?? null,
      date_of_admission: student?.dateOfAdmission ?? null,

      father_name: student?.fatherName ?? null,
      mother_name: student?.motherName ?? null,
      guardian_name: student?.guardianName ?? null,
      guardian_phone: student?.guardianPhone ?? null,
      phone: student?.phone ?? null,
      email: student?.email ?? null,

      payment_mode: MODE_LABELS[row.payment_mode] ?? row.payment_mode,
      reference_no: row.reference_no,
      instrument_date: row.instrument_date,
      instrument_bank: row.instrument_bank,
      bank_account: row.bank_account_id ? (bankMap.get(row.bank_account_id) ?? null) : null,
      collected_by: row.created_by ? (actorMap.get(row.created_by) ?? null) : null,
    };

    const picked: ReportRow = {};
    for (const field of fields) picked[field.id] = all[field.id] ?? null;
    return picked;
  });

  const live = chosen.filter((row) => row.deleted_at === null);

  return {
    columns: fieldColumns(fields),
    rows: table,
    highlights: collectionHighlights(live),
    caveats: [
      ...capCaveat(total, rows.length, 'receipts'),
      'Every row is one receipt. Ticking a student column does not change which receipts are ' +
        'listed — it only adds what is known about the child who paid.',
      filters.status === 'all'
        ? 'Live and cancelled receipts are both listed. The Status column tells them apart, and the headline figures count the live ones only.'
        : filters.status === 'cancelled'
          ? 'Cancelled receipts only.'
          : CANCELLED_NOTE,
      'A receipt taken from an admission applicant has no student record behind it, so every ' +
        'student column on it is blank.',
      ...(filters.categoryId
        ? [
            'Narrowed to one fee category, using the category the child is on NOW — a child ' +
              're-priced mid-year is judged by their current category, not the one that was ' +
              'charged when the receipt was taken.',
          ]
        : []),
    ],
  };
}

/* -------------------------------------------------------------------------- */
/*  Dispatch                                                                   */
/* -------------------------------------------------------------------------- */

/** 'smart_pay' as 'Smart pay'. Enum values are stored, not written for reading. */
function titleCase(value: string): string {
  if (!value) return '—';
  const words = value.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

type Handler = (supabase: Client, filters: ReportFilters) => Promise<ReportResult>;

const HANDLERS: Record<string, Handler> = {
  'receipt-register': receiptRegister,
  'daily-collection': (client, filters) => periodCollection(client, filters, 'day'),
  'monthly-collection': (client, filters) => periodCollection(client, filters, 'month'),
  'head-wise-collection': headWiseCollection,
  'ledger-wise-collection': ledgerWiseCollection,
  'class-wise-collection': (client, filters) => groupedCollection(client, filters, 'class'),
  'mode-wise-collection': (client, filters) => groupedCollection(client, filters, 'mode'),
  'collector-wise-collection': (client, filters) => groupedCollection(client, filters, 'collector'),
  'bank-wise-collection': (client, filters) => groupedCollection(client, filters, 'bank'),
  'installment-wise-collection': installmentWiseCollection,

  'class-dues': (client, filters) => duesReport(client, filters, 'all'),
  defaulters: (client, filters) => duesReport(client, filters, 'defaulters'),
  'overdue-dues': (client, filters) => duesReport(client, filters, 'overdue'),
  'head-wise-dues': (client, filters) => headDuesReport(client, filters, 'head'),
  'student-head-dues': (client, filters) => headDuesReport(client, filters, 'student'),

  'concession-register': concessionRegister,
  'concession-summary': concessionSummary,
  'waiver-register': waiverRegister,

  'refund-register': refundRegister,
  'cancelled-receipts': cancelledReceipts,
  'cancellation-requests': cancellationRequests,
  'bounce-charges': bounceCharges,

  'instrument-register': instrumentRegister,
  'challan-register': challanRegister,

  'fee-head-master': feeHeadMaster,
  'fee-structure': feeStructure,
  'fee-category-roll': feeCategoryRoll,
  'adhoc-charge-register': adhocChargeRegister,
  'optional-fee-takeup': optionalFeeTakeup,

  'custom-collection': customCollection,
};

/** The empty result a report returns when it has not been told enough to run. */
function awaitingInput(definition: { requires?: string[] }): ReportResult {
  return {
    columns: [],
    rows: [],
    highlights: [],
    caveats: [
      definition.requires?.includes('classId')
        ? 'Pick a class above. What a school has charged is computed per student from the price ' +
          'list, the schedule and every concession that reaches them — it is not stored, so it is ' +
          'answered a class at a time rather than estimated for the whole school.'
        : 'Pick the filters this report needs above.',
    ],
  };
}

/**
 * Run one fee report.
 *
 * The permission is checked here rather than in the page, so a report cannot be
 * reached through an export or an action that forgot to ask. `requirePage`
 * reads as the caller, so RLS scopes every query below to their school.
 */
export async function runReport(slug: string, filters: ReportFilters): Promise<ReportResult> {
  const definition = findReport(slug);
  if (!definition) throw new Error(`Unknown fee report: ${slug}`);
  if (definition.path) throw new Error(`${definition.title} has its own screen.`);

  await requirePage(definition.page, 'view');

  const missing = (definition.requires ?? []).some((key) => !filters[key]);
  if (missing) return awaitingInput(definition);

  const handler = HANDLERS[slug];
  if (!handler) throw new Error(`Fee report ${slug} has no query behind it.`);

  const supabase = await createClient();
  return handler(supabase, filters);
}

/* -------------------------------------------------------------------------- */
/*  What the filter bar offers                                                 */
/* -------------------------------------------------------------------------- */

export interface FilterOption {
  value: string;
  label: string;
}

export interface FeeFilterOptions {
  classes: FilterOption[];
  categories: FilterOption[];
  feeTypes: FilterOption[];
  ledgers: FilterOption[];
  modes: FilterOption[];
  bankAccounts: FilterOption[];
  collectors: FilterOption[];
}

/**
 * Every list the filter bar can offer, read once for the page.
 *
 * The collector list is the people who have actually keyed a receipt rather
 * than every profile in the school: a picker offering forty names of which
 * three have ever taken money is a picker somebody has to read twice.
 */
export async function getFeeFilterOptions(): Promise<FeeFilterOptions> {
  await requirePage('fees', 'view');
  const supabase = await createClient();

  /* The pickers offer the SELECTED year's setup (0405). A filter bar listing
     every year's heads at once would offer three "Tuition Fee" rows that look
     identical and narrow the report to different things. */
  const filterYearId = (await getAcademicYear()).selected?.id ?? null;

  const [classes, categories, types, ledgerRows, banks, recent] = await Promise.all([
    inFeeYear(supabase.from('classes').select('id, name, sort_order'), filterYearId).order(
      'sort_order',
    ),
    inFeeYear(supabase.from('student_fee_categories').select('id, name'), filterYearId).order(
      'name',
    ),
    inFeeYear(supabase.from('fee_types').select('id, name, sort_order'), filterYearId)
      .order('sort_order')
      .order('name'),
    inFeeYear(supabase.from('fee_ledgers').select('id, name, sort_order'), filterYearId)
      .order('sort_order')
      .order('name'),
    supabase.from('bank_accounts').select('id, name, account_number').order('name'),
    supabase
      .from('fee_receipts')
      .select('created_by')
      .not('created_by', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1000),
  ]);

  const collectorIds = unique((recent.data ?? []).map((row) => row.created_by));
  const collectorNames = await profileNames(supabase, collectorIds);

  return {
    classes: (classes.data ?? []).map((row) => ({ value: row.id, label: row.name })),
    categories: (categories.data ?? []).map((row) => ({ value: row.id, label: row.name })),
    feeTypes: (types.data ?? []).map((row) => ({ value: row.id, label: row.name })),
    ledgers: (ledgerRows.data ?? []).map((row) => ({ value: row.id, label: row.name })),
    modes: PAYMENT_MODES.map((mode) => ({ value: mode, label: MODE_LABELS[mode] })),
    bankAccounts: (banks.data ?? []).map((row) => ({
      value: row.id,
      label: row.account_number ? `${row.name} (${row.account_number})` : row.name,
    })),
    collectors: collectorIds
      .map((id) => ({ value: id, label: collectorNames.get(id) ?? 'Unknown' }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  };
}
