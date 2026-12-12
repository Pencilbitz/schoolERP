import 'server-only';

import { getAcademicYear } from '@/lib/academic-year';
import { selectAll } from '@/lib/supabase/select-all';
import { requirePage } from '@/lib/auth/session';
import { SCHOOL_OFFSET, SCHOOL_OFFSET_MS, schoolToday } from '@/lib/school-time';
import { createClient } from '@/lib/supabase/server';
import { MODE_LABELS, type PaymentMode } from '@/features/fees/collection-rules';
import { formatDate } from '@/lib/format';
import {
  ADMISSION_OUTCOMES,
  ADMISSION_OUTCOME_LABELS,
  ADMISSION_STAGE_LABELS,
  ADMISSION_STAGES,
  sourceLabel,
} from '@/features/admission/constants';
import {
  findReport,
  type ReportColumn,
  type ReportFilters,
  type ReportResult,
  type ReportRow,
} from '@/features/admission/reports/definitions';
import type { AdmissionEnquiryRow, AdmissionOutcome, AdmissionStage } from '@/types/database';

/**
 * Where the report numbers come from.
 *
 * Three rules hold across every report below.
 *
 * **Read as the caller.** Everything goes through the request client, so a
 * report shows the rows that user is permitted to see and no others. A report
 * built on the service key would be a way to read the whole tenant through a
 * screen whose permission says otherwise.
 *
 * **Never truncate silently.** PostgREST caps a response at 1,000 rows.
 * A season easily exceeds that, and a summary that quietly stops counting at a
 * thousand is worse than no summary — it is a wrong number that looks right.
 * Everything here pages to exhaustion through `fetchAll`, which raises rather
 * than trims when it hits its own ceiling.
 *
 * **Say what is missing.** Every result carries `caveats`. A confirmation count
 * that excludes records with no class set says so, rather than leaving the
 * registrar to reconcile two figures that were never counting the same thing.
 *
 * **A day ends at midnight IST.** Every date filter here is a pair of calendar
 * dates typed by a clerk in India, and every timestamp column is a
 * `timestamptz`. Comparing the two as a naive literal asks Postgres to read
 * `2026-08-03T00:00:00` as UTC, which starts the day at half past five in the
 * morning local time: an enquiry captured at 6am, or a fee taken at 5am on the
 * last day of a month, lands in the wrong period. The Day Book settled this
 * already — `lib/school-time` is the same clock, so the two reconcile.
 */

const PAGE = 1000;
/** 50,000 rows. Past this a report is an export job, not a screen. */
const MAX_PAGES = 50;

/**
 * Two ceilings, because a screen and a file fail in different ways.
 *
 * ── What a report may READ ─────────────────────────────────────────────────
 * `SCAN_CEILING` is the number of source rows any report may pull into memory
 * before it refuses — 50 pages of 1,000, the walk `fetchAll` was already doing.
 * A school with two lakh applications on file is not a bigger version of a
 * school with two hundred: every report here tallies in Node, so the whole set
 * has to arrive first, and two hundred round trips end in a page that either
 * times out or hands the browser something it cannot render.
 *
 * ── What a report may SHOW ─────────────────────────────────────────────────
 * `SCREEN_ROWS` is the number of lines that may be sent to a browser. It is an
 * order of magnitude lower because the cost is different: every row crosses
 * the network as part of the page payload and is then held in memory by the
 * table. Five thousand lines of the detailed list is already a few megabytes;
 * fifty thousand is a tab that stops responding, on a machine at a school
 * counter rather than a developer's laptop.
 *
 * ── Why refuse rather than show the first N ────────────────────────────────
 * A truncated report is a wrong report: it sorts, totals and exports as though
 * it were the whole set, and nothing on the page says the figure at the bottom
 * is missing nine tenths of its rows. Refusing names the number found and the
 * filters that would bring it down — and the Excel file, which is built on the
 * server and never touches the browser's memory, still carries the lot.
 */
const SCAN_CEILING = MAX_PAGES * PAGE;
const SCREEN_ROWS = 5_000;

/** Indian grouping — 1,24,530, the way the number is read here. */
const grouped = (value: number) => value.toLocaleString('en-IN');

/**
 * Where a report is going, which decides how much of it may exist.
 *
 * The screen and the workbook run the SAME query — that is what makes the file
 * agree with the page — so the difference between them cannot live in the
 * query. It lives here.
 */
export type ReportPurpose = 'screen' | 'file';

/** `Error.name` on the one refusal that Excel can still satisfy. */
export const TOO_LARGE_FOR_SCREEN = 'ReportTooLargeForScreen';

/**
 * How many rows this read would return, asked before a single one is fetched.
 *
 * Without it the ceiling is only discovered by hitting it: fifty sequential
 * round trips, thirty seconds of a school's afternoon, and then an error. One
 * `head` count costs a single trip and can say how far over the line the
 * answer is, which is what makes the refusal actionable.
 */
function refuseAbove(count: number | null, noun: string): void {
  if (count !== null && count > SCAN_CEILING) {
    throw new Error(
      `This report would cover ${grouped(count)} ${noun}, and a report reads at most ` +
        `${grouped(SCAN_CEILING)} at a time. Narrow it — a shorter date range, one class, ` +
        `one stage — and run it again.`,
    );
  }
}
/**
 * How many ids go into one `in.(...)`.
 *
 * The list travels in the query string, so a season's worth of enquiry ids is a
 * URL no gateway will accept. Two hundred UUIDs is about 7 KB, which every one
 * of them will.
 */
const ID_BATCH = 200;

/** Midnight at the start of `date`, in the school's timezone. */
const startsOn = (date: string) => `${date}T00:00:00${SCHOOL_OFFSET}`;

/**
 * Midnight at the start of the day AFTER `date`, as an exclusive upper bound.
 *
 * The bound cannot be `23:59:59`: a receipt raised at 23:59:59.4 is not
 * tomorrow's, and `lte('...T23:59:59')` silently drops it.
 */
function endsBefore(date: string): string {
  const next = new Date(startsOn(date));
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString();
}

interface Pageable<T> {
  range(from: number, to: number): PromiseLike<{ data: T[] | null; error: { message: string } | null }>;
}

/**
 * Read every matching row, not the first thousand.
 *
 * Takes a factory rather than a query because a PostgREST builder cannot be
 * ranged twice.
 */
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
    label: 'admission report',
    ceilingMessage: `This report covers more than ${MAX_PAGES * PAGE} records. Narrow the date range and run it again.`,
  });
}

/* -------------------------------------------------------------------------- */
/* Shared loading                                                              */
/* -------------------------------------------------------------------------- */

type Enquiry = AdmissionEnquiryRow;

const isStage = (value: string | null): value is AdmissionStage =>
  value !== null && (ADMISSION_STAGES as readonly string[]).includes(value);

const isOutcome = (value: string | null): value is AdmissionOutcome =>
  value !== null && (ADMISSION_OUTCOMES as readonly string[]).includes(value);

/**
 * The filters, applied in one place.
 *
 * Shared by the count and the read so the two cannot drift: a pre-flight that
 * counts a wider set than the query fetches refuses reports that would have
 * been fine, and one that counts a narrower set lets through exactly the read
 * it was meant to stop.
 */
interface EnquiryFilterable {
  eq(column: string, value: string): this;
  gte(column: string, value: string): this;
  lt(column: string, value: string): this;
}

function withEnquiryFilters<Q extends EnquiryFilterable>(
  query: Q,
  filters: ReportFilters,
  sessionId: string | null,
): Q {
  let next = query;
  if (sessionId) next = next.eq('academic_session_id', sessionId);
  if (filters.from) next = next.gte('created_at', startsOn(filters.from));
  if (filters.to) next = next.lt('created_at', endsBefore(filters.to));
  if (filters.classApplied) next = next.eq('class_applied', filters.classApplied);
  // Filters arrive from the URL, so they are strings until checked against
  // the domain. An unknown value narrows to nothing rather than being passed
  // through to PostgREST as a column comparison it cannot type.
  if (isStage(filters.stage)) next = next.eq('status', filters.stage);
  if (isOutcome(filters.outcome)) next = next.eq('outcome', filters.outcome);
  if (filters.source) next = next.eq('source', filters.source);
  return next;
}

async function loadEnquiries(filters: ReportFilters, sessionId: string | null): Promise<Enquiry[]> {
  const supabase = await createClient();

  // Asked first, and thrown on before anything is read. `head: true` fetches no
  // rows at all — it is the count header and nothing else.
  const { count } = await withEnquiryFilters(
    supabase.from('admission_enquiries').select('id', { count: 'exact', head: true }),
    filters,
    sessionId,
  );
  refuseAbove(count, 'applicants');

  return fetchAll<Enquiry>(() =>
    withEnquiryFilters(
      supabase.from('admission_enquiries').select('*').order('created_at'),
      filters,
      sessionId,
    ),
  );
}

/** Receipts raised against an applicant rather than a student. */
async function loadReceipts(
  filters: ReportFilters,
  sessionId: string | null,
  cancelled: boolean,
) {
  const supabase = await createClient();

  // A cancelled receipt is filtered by when it was cancelled, not when it was
  // taken — the question the report answers is "what was reversed this month".
  const dateColumn = cancelled ? 'deleted_at' : 'created_at';

  const narrow = <Q extends EnquiryFilterable & { not(column: string, operator: string, value: null): Q; is(column: string, value: null): Q }>(
    query: Q,
  ): Q => {
    let next = query.not('enquiry_id', 'is', null);
    next = cancelled ? next.not('deleted_at', 'is', null) : next.is('deleted_at', null);
    if (sessionId) next = next.eq('academic_session_id', sessionId);
    if (filters.from) next = next.gte(dateColumn, startsOn(filters.from));
    if (filters.to) next = next.lt(dateColumn, endsBefore(filters.to));
    return next;
  };

  const { count } = await narrow(
    supabase.from('fee_receipts').select('id', { count: 'exact', head: true }),
  );
  refuseAbove(count, 'receipts');

  return fetchAll<{
    id: string;
    receipt_no: string | null;
    enquiry_id: string | null;
    amount: number;
    payment_mode: string;
    reference_no: string | null;
    fee_for: string;
    remark: string | null;
    created_at: string;
    created_by: string | null;
    deleted_at: string | null;
    deleted_by: string | null;
  }>(() =>
    narrow(
      supabase
        .from('fee_receipts')
        .select(
          'id, receipt_no, enquiry_id, amount, payment_mode, reference_no, fee_for, remark, created_at, created_by, deleted_at, deleted_by',
        )
        .order('created_at'),
    ),
  );
}

/**
 * Rows belonging to a known set of enquiries, read in batches.
 *
 * The alternative — and what the follow-up reports did before — is to read
 * every follow-up in the school and discard the ones whose enquiry is not on
 * screen. That spends the 50,000-row ceiling on rows the report was never
 * going to show, so a single-class report for one week could fail with "narrow
 * the date range" because of activity elsewhere in the school.
 */
async function forEnquiries<T>(
  ids: string[],
  make: (batch: string[]) => Pageable<T>,
): Promise<T[]> {
  const out: T[] = [];
  for (let start = 0; start < ids.length; start += ID_BATCH) {
    const batch = ids.slice(start, start + ID_BATCH);
    out.push(...(await fetchAll<T>(() => make(batch))));
  }
  return out;
}

/** Display names for the staff ids a report has collected. */
async function loadPeople(ids: (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return new Map();

  const supabase = await createClient();
  const { data } = await supabase.from('profiles').select('id, full_name').in('id', unique);

  return new Map((data ?? []).map((row) => [row.id, row.full_name ?? 'Unknown']));
}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Which day a timestamp belongs to, on the school's clock.
 *
 * Slicing the ISO string groups by UTC, which posts everything taken before
 * 05:30 IST to the previous day — the daily collection total then disagrees
 * with the Day Book by whatever the early counter took.
 */
const dayOf = (timestamp: string) =>
  new Date(new Date(timestamp).getTime() + SCHOOL_OFFSET_MS).toISOString().slice(0, 10);

function daysBetween(from: string, to: Date): number {
  const start = new Date(from);
  return Math.max(0, Math.round((to.getTime() - start.getTime()) / 86_400_000));
}

function percent(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}

const stageColumns: ReportColumn[] = ADMISSION_STAGES.map((stage) => ({
  key: stage,
  label: ADMISSION_STAGE_LABELS[stage],
  format: 'number',
  total: true,
}));

/** Confirmed means confirmed — the outcome, not merely reaching the last stage. */
const isConfirmed = (row: Pick<Enquiry, 'outcome'>) => row.outcome === 'confirmed';

/**
 * How a payment mode is written for a reader.
 *
 * `fee_receipts.payment_mode` stores the counter's own vocabulary — `qr`, `dd`,
 * `online` — and a report that prints it raw says "Dd" and "Qr" in a column
 * beside "Cash". The counter, the receipt and the Fees reports all name these
 * through `MODE_LABELS`; an admission receipt is the same money and reads the
 * same way.
 */
const modeLabel = (mode: string) => MODE_LABELS[mode as PaymentMode] ?? mode;

/* -------------------------------------------------------------------------- */
/* The reports                                                                 */
/* -------------------------------------------------------------------------- */

export async function runReport(
  slug: string,
  filters: ReportFilters,
  purpose: ReportPurpose = 'screen',
): Promise<ReportResult> {
  const definition = findReport(slug);
  if (!definition) throw new Error('That report does not exist.');
  if (definition.unavailable) throw new Error(definition.unavailable);

  // The report's own grant, checked here rather than only at the page: a report
  // is a read of everything at once, which is exactly what an export permission
  // is for.
  await requirePage(definition.page, 'view');

  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  const scope = year.selected
    ? `Covers ${year.selected.name} only — switch the session in the sidebar to see another year.`
    : 'No academic session is selected, so this covers every year on record.';

  const result = await build(slug, filters, sessionId);

  /*
   * The second ceiling, checked once the lines exist.
   *
   * The count above bounds what was READ; this bounds what is handed to a
   * browser, and the two are different numbers — the summary reads every
   * applicant in the season and gives back one line per class. So it is the
   * built result that is measured, not the query behind it, and only when the
   * result is going to a screen: the workbook is written on the server and the
   * rows never cross into a tab.
   */
  if (purpose === 'screen' && result.rows.length > SCREEN_ROWS) {
    const refusal = new Error(
      `This report comes to ${grouped(result.rows.length)} lines, and a screen shows at most ` +
        `${grouped(SCREEN_ROWS)}. Narrow the date range, class or stage — or download it as ` +
        `Excel, which is built on the server and takes up to ${grouped(SCAN_CEILING)} lines.`,
    );
    // Named, so the page can tell this refusal from a failed query: this one
    // has a working way out — the same report as a file — and a page that
    // recommends the workbook has to be able to hand it over.
    refusal.name = TOO_LARGE_FOR_SCREEN;
    throw refusal;
  }

  return { ...result, caveats: [scope, ...result.caveats] };
}

async function build(
  slug: string,
  filters: ReportFilters,
  sessionId: string | null,
): Promise<ReportResult> {
  switch (slug) {
    case 'applicant-status':
      return applicantStatus(filters, sessionId);
    case 'summary':
      return summary(filters, sessionId);
    case 'class-wise':
      return classWise(filters, sessionId);
    case 'vacancy':
      return vacancy(sessionId);
    case 'source-wise':
      return sourceWise(filters, sessionId);
    case 'follow-up':
      return followUp(filters, sessionId);
    case 'lead-tracking':
      return leadTracking(filters, sessionId);
    case 'counsellor':
      return counsellor(filters, sessionId);
    case 'confirmation':
      return confirmations(filters, sessionId);
    case 'detailed':
      return detailed(filters, sessionId, false);
    case 'custom':
      return detailed(filters, sessionId, true);
    case 'checklist':
      return checklist(filters, sessionId);
    case 'evaluation':
      return evaluation(filters, sessionId);
    case 'application-payment':
      return applicationPayments(filters, sessionId);
    case 'payment-collection':
      return collectionSummary(filters, sessionId);
    case 'payment-cancellation':
      return cancellations(filters, sessionId);
    case 'deleted-entries':
      return deletedEntries(filters);
    default:
      throw new Error('That report is not built yet.');
  }
}

/* ---- Applicant status ---------------------------------------------------- */

async function applicantStatus(
  filters: ReportFilters,
  sessionId: string | null,
): Promise<ReportResult> {
  const enquiries = await loadEnquiries(filters, sessionId);
  const now = new Date();

  const rows: ReportRow[] = enquiries.map((row) => ({
    enquiry_no: row.enquiry_no,
    student_name: row.student_name,
    class_applied: row.class_applied,
    parent_name: row.parent_name,
    phone: row.phone,
    stage: ADMISSION_STAGE_LABELS[row.status],
    outcome: row.outcome ? ADMISSION_OUTCOME_LABELS[row.outcome] : '—',
    source: sourceLabel(row.source),
    submitted_online: row.submitted_online ? 'Online' : 'Office',
    age_days: daysBetween(row.created_at, now),
    created_at: row.created_at,
  }));

  return {
    columns: [
      { key: 'enquiry_no', label: 'Enquiry no' },
      { key: 'student_name', label: 'Applicant' },
      { key: 'class_applied', label: 'Class' },
      { key: 'parent_name', label: 'Parent' },
      { key: 'phone', label: 'Phone' },
      { key: 'stage', label: 'Stage' },
      { key: 'outcome', label: 'Outcome' },
      { key: 'source', label: 'Source' },
      { key: 'submitted_online', label: 'Entered' },
      { key: 'age_days', label: 'Days open', format: 'number' },
      { key: 'created_at', label: 'Received', format: 'date' },
    ],
    rows,
    highlights: [
      { label: 'Applicants', value: String(enquiries.length) },
      { label: 'Confirmed', value: String(enquiries.filter(isConfirmed).length) },
      {
        label: 'From the online form',
        value: String(enquiries.filter((row) => row.submitted_online).length),
      },
    ],
    caveats: [
      '“Days open” counts from when the enquiry was received, including confirmed admissions.',
    ],
  };
}

/* ---- Admission summary --------------------------------------------------- */

async function summary(filters: ReportFilters, sessionId: string | null): Promise<ReportResult> {
  const enquiries = await loadEnquiries(filters, sessionId);

  const byClass = new Map<string, ReportRow>();
  let unclassified = 0;

  for (const row of enquiries) {
    const key = row.class_applied ?? '(no class recorded)';
    if (!row.class_applied) unclassified += 1;

    const current =
      byClass.get(key) ??
      ({
        class_applied: key,
        ...Object.fromEntries(ADMISSION_STAGES.map((stage) => [stage, 0])),
        total: 0,
        confirmed: 0,
        conversion: null,
      } as ReportRow);

    current[row.status] = Number(current[row.status] ?? 0) + 1;
    current.total = Number(current.total) + 1;
    if (isConfirmed(row)) current.confirmed = Number(current.confirmed) + 1;
    byClass.set(key, current);
  }

  const rows = [...byClass.values()].map(
    (row): ReportRow => ({
      ...row,
      conversion: percent(Number(row.confirmed), Number(row.total)),
    }),
  );
  rows.sort((a, b) => String(a.class_applied).localeCompare(String(b.class_applied)));

  const confirmed = enquiries.filter(isConfirmed).length;

  return {
    columns: [
      { key: 'class_applied', label: 'Class' },
      ...stageColumns,
      { key: 'total', label: 'Total', format: 'number', total: true },
      { key: 'confirmed', label: 'Confirmed', format: 'number', total: true },
      { key: 'conversion', label: 'Conversion', format: 'percent' },
    ],
    rows,
    highlights: [
      { label: 'Applicants', value: String(enquiries.length) },
      { label: 'Confirmed', value: String(confirmed) },
      { label: 'Conversion', value: `${percent(confirmed, enquiries.length) ?? 0}%` },
    ],
    caveats: [
      'The stage columns count where a record is NOW, not everywhere it has been. A confirmed admission appears only under Confirmation.',
      ...(unclassified > 0
        ? [`${unclassified} applicant(s) have no class recorded and are grouped separately.`]
        : []),
    ],
  };
}

/* ---- Class-wise ---------------------------------------------------------- */

async function classWise(filters: ReportFilters, sessionId: string | null): Promise<ReportResult> {
  const supabase = await createClient();
  const [enquiries, { data: classes }] = await Promise.all([
    loadEnquiries(filters, sessionId),
    sessionId
      ? supabase
          .from('classes')
          .select('name, total_capacity, admission_open')
          .eq('academic_session_id', sessionId)
          .order('sort_order')
          .order('name')
      : Promise.resolve({ data: [] as { name: string; total_capacity: number | null; admission_open: boolean }[] }),
  ]);

  const tally = new Map<string, { applied: number; evaluated: number; confirmed: number; admitted: number }>();
  for (const row of enquiries) {
    const key = row.class_applied ?? '(no class recorded)';
    const entry = tally.get(key) ?? { applied: 0, evaluated: 0, confirmed: 0, admitted: 0 };
    entry.applied += 1;
    if (row.status === 'evaluation' || row.status === 'confirmation') entry.evaluated += 1;
    if (isConfirmed(row)) entry.confirmed += 1;
    if (row.student_id) entry.admitted += 1;
    tally.set(key, entry);
  }

  // Every configured class appears, including the ones nobody applied to — a
  // class missing from this report reads as "no data", which is a different
  // thing from "no applicants" and leads to the wrong decision.
  const names = new Set<string>([...(classes ?? []).map((c) => c.name), ...tally.keys()]);
  const capacity = new Map((classes ?? []).map((c) => [c.name, c.total_capacity]));

  const rows: ReportRow[] = [...names]
    .map((name) => {
      const entry = tally.get(name) ?? { applied: 0, evaluated: 0, confirmed: 0, admitted: 0 };
      const seats = capacity.get(name) ?? null;
      return {
        class_applied: name,
        applied: entry.applied,
        evaluated: entry.evaluated,
        confirmed: entry.confirmed,
        admitted: entry.admitted,
        capacity: seats,
        conversion: percent(entry.confirmed, entry.applied),
      };
    })
    .sort((a, b) => String(a.class_applied).localeCompare(String(b.class_applied)));

  return {
    columns: [
      { key: 'class_applied', label: 'Class' },
      { key: 'applied', label: 'Applied', format: 'number', total: true },
      { key: 'evaluated', label: 'Reached the entrance exam', format: 'number', total: true },
      { key: 'confirmed', label: 'Confirmed', format: 'number', total: true },
      { key: 'admitted', label: 'Student created', format: 'number', total: true },
      { key: 'capacity', label: 'Capacity', format: 'number' },
      { key: 'conversion', label: 'Conversion', format: 'percent' },
    ],
    rows,
    highlights: [
      { label: 'Classes', value: String(rows.length) },
      { label: 'Applicants', value: String(enquiries.length) },
      { label: 'Confirmed', value: String(enquiries.filter(isConfirmed).length) },
    ],
    caveats: [
      'Classes are matched by the name written on the application, which is what a parent typed. So a class renamed mid-season will appear twice.',
      'A blank capacity means no seat count has been configured for that class.',
    ],
  };
}

/* ---- Vacancy ------------------------------------------------------------- */

async function vacancy(sessionId: string | null): Promise<ReportResult> {
  const supabase = await createClient();

  if (!sessionId) {
    return {
      columns: [{ key: 'class_applied', label: 'Class' }],
      rows: [],
      highlights: [],
      caveats: ['Vacancy is per session. Choose an academic session in the sidebar.'],
    };
  }

  const [{ data: classes }, enquiries] = await Promise.all([
    supabase
      .from('classes')
      .select('id, name, total_capacity, admission_open')
      .eq('academic_session_id', sessionId)
      .order('sort_order')
      .order('name'),
    loadEnquiries({ ...EMPTY, from: null, to: null }, sessionId),
  ]);

  const taken = new Map<string, number>();
  for (const row of enquiries) {
    if (!isConfirmed(row) || !row.class_applied) continue;
    taken.set(row.class_applied, (taken.get(row.class_applied) ?? 0) + 1);
  }

  const rows: ReportRow[] = (classes ?? []).map((row) => {
    const filled = taken.get(row.name) ?? 0;
    const seats = row.total_capacity;
    return {
      class_applied: row.name,
      capacity: seats,
      filled,
      vacant: seats === null ? null : seats - filled,
      utilisation: seats === null ? null : percent(filled, seats),
      admission_open: row.admission_open ? 'Open' : 'Closed',
    };
  });

  const noCapacity = rows.filter((row) => row.capacity === null).length;

  return {
    columns: [
      { key: 'class_applied', label: 'Class' },
      { key: 'capacity', label: 'Seats', format: 'number', total: true },
      { key: 'filled', label: 'Confirmed', format: 'number', total: true },
      { key: 'vacant', label: 'Vacant', format: 'number', total: true },
      { key: 'utilisation', label: 'Filled', format: 'percent' },
      { key: 'admission_open', label: 'Admissions' },
    ],
    rows,
    highlights: [
      { label: 'Classes', value: String(rows.length) },
      {
        label: 'Seats vacant',
        value: String(rows.reduce((sum, row) => sum + Number(row.vacant ?? 0), 0)),
      },
    ],
    caveats: [
      'A seat is counted as taken when the outcome is confirmed, which happens before the student record exists.',
      ...(noCapacity > 0
        ? [`${noCapacity} class(es) have no seat count configured, so their vacancy cannot be calculated.`]
        : []),
    ],
  };
}

const EMPTY: ReportFilters = {
  from: null,
  to: null,
  classApplied: null,
  stage: null,
  outcome: null,
  source: null,
};

/* ---- Source-wise --------------------------------------------------------- */

async function sourceWise(filters: ReportFilters, sessionId: string | null): Promise<ReportResult> {
  const enquiries = await loadEnquiries(filters, sessionId);

  const tally = new Map<string, { applied: number; confirmed: number; rejected: number; online: number }>();
  for (const row of enquiries) {
    const key = row.source ?? '(not recorded)';
    const entry = tally.get(key) ?? { applied: 0, confirmed: 0, rejected: 0, online: 0 };
    entry.applied += 1;
    if (isConfirmed(row)) entry.confirmed += 1;
    if (row.outcome === 'rejected') entry.rejected += 1;
    if (row.submitted_online) entry.online += 1;
    tally.set(key, entry);
  }

  const rows: ReportRow[] = [...tally.entries()]
    .map(([source, entry]) => ({
      // The tally is keyed on the stored spelling — two rows must not merge
      // because they happen to read alike — and named for the reader here.
      source: sourceLabel(source) ?? source,
      applied: entry.applied,
      confirmed: entry.confirmed,
      rejected: entry.rejected,
      online: entry.online,
      conversion: percent(entry.confirmed, entry.applied),
    }))
    .sort((a, b) => Number(b.applied) - Number(a.applied));

  return {
    columns: [
      { key: 'source', label: 'Source' },
      { key: 'applied', label: 'Applicants', format: 'number', total: true },
      { key: 'online', label: 'Via the online form', format: 'number', total: true },
      { key: 'confirmed', label: 'Confirmed', format: 'number', total: true },
      { key: 'rejected', label: 'Rejected', format: 'number', total: true },
      { key: 'conversion', label: 'Conversion', format: 'percent' },
    ],
    rows,
    highlights: [
      { label: 'Sources in use', value: String(rows.length) },
      {
        label: 'Best converting',
        value:
          rows.filter((row) => Number(row.applied) >= 5).sort((a, b) => Number(b.conversion) - Number(a.conversion))[0]
            ?.source?.toString() ?? '—',
      },
    ],
    caveats: [
      'Source is editable by staff. “Via the online form” is not — it is stamped by the public form itself, so the two can legitimately disagree.',
      'The best-converting source ignores any channel with fewer than five applicants, where a percentage means little.',
    ],
  };
}

/* ---- Follow-up ----------------------------------------------------------- */

async function followUp(filters: ReportFilters, sessionId: string | null): Promise<ReportResult> {
  const supabase = await createClient();
  const enquiries = await loadEnquiries({ ...filters, from: null, to: null }, sessionId);
  const byId = new Map(enquiries.map((row) => [row.id, row]));

  // `followed_on` is a DATE, not a timestamp, so it takes the filter as typed —
  // there is no day boundary to get wrong here.
  const followups = await forEnquiries<{
    id: string;
    enquiry_id: string;
    stage: string | null;
    followed_on: string;
    next_followup_date: string | null;
    remark: string | null;
    created_by: string | null;
  }>([...byId.keys()], (batch) => {
    let query = supabase
      .from('admission_enquiry_followups')
      .select('id, enquiry_id, stage, followed_on, next_followup_date, remark, created_by')
      .in('enquiry_id', batch)
      .order('followed_on', { ascending: false });

    if (filters.from) query = query.gte('followed_on', filters.from);
    if (filters.to) query = query.lte('followed_on', filters.to);
    return query;
  });

  const people = await loadPeople(followups.map((row) => row.created_by));
  const today = schoolToday();

  // Read in batches, so the newest-first order has to be restored across the
  // whole set rather than within each batch.
  const visible = [...followups].sort((a, b) => b.followed_on.localeCompare(a.followed_on));
  const contacted = new Set(visible.map((row) => row.enquiry_id));

  const rows: ReportRow[] = visible.map((row) => {
    const enquiry = byId.get(row.enquiry_id)!;
    const overdue = Boolean(
      row.next_followup_date && row.next_followup_date <= today && !enquiry.student_id,
    );
    return {
      followed_on: row.followed_on,
      student_name: enquiry.student_name,
      enquiry_no: enquiry.enquiry_no,
      class_applied: enquiry.class_applied,
      phone: enquiry.phone,
      stage: ADMISSION_STAGE_LABELS[enquiry.status],
      remark: row.remark,
      next_followup_date: row.next_followup_date,
      due: overdue ? 'Overdue' : row.next_followup_date ? 'Planned' : '—',
      logged_by: row.created_by ? (people.get(row.created_by) ?? 'Unknown') : '—',
    };
  });

  return {
    columns: [
      { key: 'followed_on', label: 'Followed up', format: 'date' },
      { key: 'student_name', label: 'Applicant' },
      { key: 'enquiry_no', label: 'Enquiry no' },
      { key: 'class_applied', label: 'Class' },
      { key: 'phone', label: 'Phone' },
      { key: 'stage', label: 'Stage now' },
      { key: 'remark', label: 'Remark' },
      { key: 'next_followup_date', label: 'Next due', format: 'date' },
      { key: 'due', label: 'Status' },
      { key: 'logged_by', label: 'Logged by' },
    ],
    rows,
    highlights: [
      { label: 'Follow-ups logged', value: String(rows.length) },
      { label: 'Overdue', value: String(rows.filter((row) => row.due === 'Overdue').length) },
      {
        label: 'Applicants never contacted',
        value: String(
          enquiries.filter((row) => !contacted.has(row.id) && !row.student_id).length,
        ),
      },
    ],
    caveats: [
      'One line per follow-up, so an applicant contacted four times appears four times.',
      '“Overdue” means the promised date has passed and the applicant has not become a student.',
    ],
  };
}

/* ---- Lead tracking ------------------------------------------------------- */

async function leadTracking(
  filters: ReportFilters,
  sessionId: string | null,
): Promise<ReportResult> {
  const supabase = await createClient();
  const enquiries = await loadEnquiries(filters, sessionId);

  const followups = await forEnquiries<{
    enquiry_id: string;
    followed_on: string;
    next_followup_date: string | null;
  }>(enquiries.map((row) => row.id), (batch) =>
    supabase
      .from('admission_enquiry_followups')
      .select('enquiry_id, followed_on, next_followup_date')
      .in('enquiry_id', batch)
      .order('followed_on'),
  );

  const touches = new Map<string, { count: number; last: string; next: string | null }>();
  for (const row of followups) {
    const entry = touches.get(row.enquiry_id) ?? { count: 0, last: row.followed_on, next: null };
    entry.count += 1;
    if (row.followed_on >= entry.last) entry.last = row.followed_on;
    if (row.next_followup_date && (!entry.next || row.next_followup_date > entry.next)) {
      entry.next = row.next_followup_date;
    }
    touches.set(row.enquiry_id, entry);
  }

  const now = new Date();
  const today = schoolToday();

  const rows: ReportRow[] = enquiries.map((row) => {
    const entry = touches.get(row.id);
    const open = !isConfirmed(row) && row.outcome !== 'rejected';
    return {
      student_name: row.student_name,
      enquiry_no: row.enquiry_no,
      class_applied: row.class_applied,
      phone: row.phone,
      source: sourceLabel(row.source) ?? '(not recorded)',
      entered: row.submitted_online ? 'Online' : 'Office',
      created_at: row.created_at,
      touches: entry?.count ?? 0,
      last_contact: entry?.last ?? null,
      next_action: entry?.next ?? null,
      stage: ADMISSION_STAGE_LABELS[row.status],
      state: isConfirmed(row)
        ? 'Won'
        : row.outcome === 'rejected'
          ? 'Lost'
          : entry?.next && entry.next <= today
            ? 'Overdue'
            : 'Open',
      days_open: open ? daysBetween(row.created_at, now) : null,
    };
  });

  const cold = rows.filter((row) => row.state === 'Open' && Number(row.touches) === 0).length;

  return {
    columns: [
      { key: 'student_name', label: 'Applicant' },
      { key: 'enquiry_no', label: 'Enquiry no' },
      { key: 'class_applied', label: 'Class' },
      { key: 'phone', label: 'Phone' },
      { key: 'source', label: 'Source' },
      { key: 'entered', label: 'Entered' },
      { key: 'created_at', label: 'First contact', format: 'date' },
      { key: 'touches', label: 'Contacts', format: 'number', total: true },
      { key: 'last_contact', label: 'Last contact', format: 'date' },
      { key: 'next_action', label: 'Next action', format: 'date' },
      { key: 'stage', label: 'Stage' },
      { key: 'state', label: 'State' },
      { key: 'days_open', label: 'Days open', format: 'number' },
    ],
    rows,
    highlights: [
      { label: 'Leads', value: String(rows.length) },
      { label: 'Open', value: String(rows.filter((row) => row.state === 'Open').length) },
      { label: 'Never contacted', value: String(cold) },
    ],
    caveats: [
      '“Contacts” counts logged follow-ups only. A phone call nobody recorded is not here, which is the point of the column.',
      '“Days open” is blank once an applicant is won or lost.',
    ],
  };
}

/* ---- Handled by ---------------------------------------------------------- */

async function counsellor(filters: ReportFilters, sessionId: string | null): Promise<ReportResult> {
  const supabase = await createClient();
  const enquiries = await loadEnquiries({ ...EMPTY }, sessionId);
  const byId = new Map(enquiries.map((row) => [row.id, row]));

  const [history, followups] = await Promise.all([
    fetchAll<{ enquiry_id: string; event: string; actor: string | null; created_at: string }>(() => {
      let query = supabase
        .from('admission_enquiry_history')
        .select('enquiry_id, event, actor, created_at')
        .in('event', ['created', 'confirmed'])
        .order('created_at');
      if (filters.from) query = query.gte('created_at', startsOn(filters.from));
      if (filters.to) query = query.lt('created_at', endsBefore(filters.to));
      return query;
    }),
    fetchAll<{ enquiry_id: string; created_by: string | null; followed_on: string }>(() => {
      let query = supabase
        .from('admission_enquiry_followups')
        .select('enquiry_id, created_by, followed_on')
        .order('followed_on');
      if (filters.from) query = query.gte('followed_on', filters.from);
      if (filters.to) query = query.lte('followed_on', filters.to);
      return query;
    }),
  ]);

  const tally = new Map<string, { captured: number; confirmed: number; followups: number }>();
  const bump = (id: string | null, key: 'captured' | 'confirmed' | 'followups') => {
    const actor = id ?? 'unattributed';
    const entry = tally.get(actor) ?? { captured: 0, confirmed: 0, followups: 0 };
    entry[key] += 1;
    tally.set(actor, entry);
  };

  /*
   * One event per applicant, not one row per event.
   *
   * An applicant can be confirmed, re-opened and confirmed again, and the trail
   * keeps all three stamps — so counting rows reported two admissions at a
   * school that had made one, in a column headed "Admissions confirmed" beside
   * every other report saying one. The last stamp wins: whoever confirmed the
   * admission that stands is who handled it. `history` arrives oldest first, so
   * the last write for a key is the latest one.
   */
  const attributed = new Map<string, string | null>();
  for (const row of history) {
    if (!byId.has(row.enquiry_id)) continue;
    attributed.set(`${row.event}:${row.enquiry_id}`, row.actor);
  }
  for (const [key, actor] of attributed) {
    bump(actor, key.startsWith('created:') ? 'captured' : 'confirmed');
  }
  for (const row of followups) {
    if (!byId.has(row.enquiry_id)) continue;
    bump(row.created_by, 'followups');
  }

  const people = await loadPeople([...tally.keys()].filter((id) => id !== 'unattributed'));

  const rows: ReportRow[] = [...tally.entries()]
    .map(([actor, entry]) => ({
      staff: actor === 'unattributed' ? 'Not attributed' : (people.get(actor) ?? 'Removed user'),
      captured: entry.captured,
      followups: entry.followups,
      confirmed: entry.confirmed,
      conversion: percent(entry.confirmed, entry.captured),
    }))
    .sort((a, b) => Number(b.captured) - Number(a.captured));

  const unattributed = tally.get('unattributed');

  return {
    columns: [
      { key: 'staff', label: 'Staff member' },
      { key: 'captured', label: 'Enquiries captured', format: 'number', total: true },
      { key: 'followups', label: 'Follow-ups logged', format: 'number', total: true },
      { key: 'confirmed', label: 'Admissions confirmed', format: 'number', total: true },
      { key: 'conversion', label: 'Conversion', format: 'percent' },
    ],
    rows,
    highlights: [
      { label: 'Staff involved', value: String(rows.length) },
      // Summed from the rows, not from `history`: the table drops events whose
      // enquiry belongs to another session, and a headline counting those would
      // be a total the column beneath it does not add up to.
      {
        label: 'Enquiries captured',
        value: String(rows.reduce((sum, row) => sum + Number(row.captured), 0)),
      },
    ],
    caveats: [
      'There is no counsellor field on an admission record. This is derived from who captured the enquiry and who logged its follow-ups, which is who handled it — not who it was assigned to.',
      'Conversion divides confirmations by enquiries captured. So a member of staff who only confirms other people’s enquiries shows no percentage.',
      'An applicant confirmed more than once — confirmed, re-opened, confirmed again — counts once, against whoever confirmed it last.',
      ...(unattributed
        ? [
            'Records created by the public form, or before the audit trail existed, have no actor. They are grouped as “Not attributed”.',
          ]
        : []),
    ],
  };
}

/* ---- Confirmations ------------------------------------------------------- */

async function confirmations(
  filters: ReportFilters,
  sessionId: string | null,
): Promise<ReportResult> {
  const enquiries = await loadEnquiries({ ...filters, outcome: 'confirmed' }, sessionId);

  const rows: ReportRow[] = enquiries.map((row) => ({
    admission_no: row.admission_no,
    application_no: row.application_no,
    student_name: row.student_name,
    class_applied: [row.class_applied, row.section].filter(Boolean).join(' · ') || null,
    parent_name: row.parent_name,
    phone: row.phone,
    date_of_admission: row.date_of_admission,
    student_record: row.student_id ? 'Created' : 'Not created',
    source: sourceLabel(row.source),
  }));

  const pending = rows.filter((row) => row.student_record === 'Not created').length;

  return {
    columns: [
      { key: 'admission_no', label: 'Admission no' },
      { key: 'application_no', label: 'Application no' },
      { key: 'student_name', label: 'Student' },
      { key: 'class_applied', label: 'Class' },
      { key: 'parent_name', label: 'Parent' },
      { key: 'phone', label: 'Phone' },
      { key: 'date_of_admission', label: 'Admitted on', format: 'date' },
      { key: 'student_record', label: 'Student record' },
      { key: 'source', label: 'Source' },
    ],
    rows,
    highlights: [
      { label: 'Confirmed', value: String(rows.length) },
      { label: 'Awaiting a student record', value: String(pending) },
    ],
    caveats: [
      pending > 0
        ? `${pending} confirmed admission(s) have no student record yet — they are confirmed but not enrolled.`
        : 'Every confirmed admission has a student record.',
    ],
  };
}

/* ---- Detailed and custom ------------------------------------------------- */

async function detailed(
  filters: ReportFilters,
  sessionId: string | null,
  withCustomFields: boolean,
): Promise<ReportResult> {
  const supabase = await createClient();
  const enquiries = await loadEnquiries(filters, sessionId);

  const custom = withCustomFields
    ? ((
        await supabase
          .from('custom_field_definitions')
          .select('field_key, label, is_active')
          .contains('stakeholders', ['student'])
          .eq('is_active', true)
          .order('label')
      ).data ?? [])
    : [];

  const base: ReportColumn[] = [
    { key: 'enquiry_no', label: 'Enquiry no' },
    { key: 'application_no', label: 'Application no' },
    { key: 'admission_no', label: 'Admission no' },
    { key: 'student_name', label: 'Applicant' },
    { key: 'dob', label: 'Date of birth', format: 'date' },
    { key: 'gender', label: 'Gender' },
    { key: 'parent_name', label: 'Parent' },
    { key: 'phone', label: 'Phone' },
    { key: 'email', label: 'Email' },
    { key: 'address', label: 'Address' },
    { key: 'previous_school', label: 'Previous school' },
    { key: 'class_applied', label: 'Class applied' },
    { key: 'section', label: 'Section' },
    { key: 'stage', label: 'Stage' },
    { key: 'outcome', label: 'Outcome' },
    { key: 'source', label: 'Source' },
    { key: 'entered', label: 'Entered' },
    { key: 'follow_up_date', label: 'Follow-up date', format: 'date' },
    { key: 'date_of_admission', label: 'Admitted on', format: 'date' },
    { key: 'notes', label: 'Notes' },
    { key: 'created_at', label: 'Received', format: 'date' },
  ];

  const rows: ReportRow[] = enquiries.map((row) => {
    const values: ReportRow = {
      enquiry_no: row.enquiry_no,
      application_no: row.application_no,
      admission_no: row.admission_no,
      student_name: row.student_name,
      dob: row.dob,
      gender: row.gender,
      parent_name: row.parent_name,
      phone: row.phone,
      email: row.email,
      address: row.address,
      previous_school: row.previous_school,
      class_applied: row.class_applied,
      section: row.section,
      stage: ADMISSION_STAGE_LABELS[row.status],
      outcome: row.outcome ? ADMISSION_OUTCOME_LABELS[row.outcome] : null,
      source: sourceLabel(row.source),
      entered: row.submitted_online ? 'Online' : 'Office',
      follow_up_date: row.follow_up_date,
      date_of_admission: row.date_of_admission,
      notes: row.notes,
      created_at: row.created_at,
    };

    for (const field of custom) {
      const value = (row.custom_fields as Record<string, unknown>)?.[field.field_key];
      values[`cf_${field.field_key}`] =
        value === null || value === undefined
          ? null
          : typeof value === 'boolean'
            ? value
              ? 'Yes'
              : 'No'
            : String(value);
    }

    return values;
  });

  return {
    columns: [
      ...base,
      ...custom.map((field) => ({ key: `cf_${field.field_key}`, label: field.label })),
    ],
    rows,
    highlights: [
      { label: 'Applicants', value: String(rows.length) },
      ...(withCustomFields ? [{ label: 'Custom fields', value: String(custom.length) }] : []),
    ],
    caveats: [
      'Use the Columns menu to hide anything you do not need — the export follows what is on screen.',
      ...(withCustomFields && custom.length === 0
        ? ['This school has no active custom fields, so this is the same as the detailed report.']
        : []),
    ],
  };
}

/* ---- Document checklist -------------------------------------------------- */

async function checklist(filters: ReportFilters, sessionId: string | null): Promise<ReportResult> {
  const supabase = await createClient();
  const enquiries = await loadEnquiries(filters, sessionId);

  const [{ data: required }, collected] = await Promise.all([
    supabase
      .from('admission_documents')
      .select('name, is_required, class_names')
      .order('sort_order')
      .order('name'),
    forEnquiries<{ enquiry_id: string; name: string; status: string }>(
      enquiries.map((row) => row.id),
      (batch) =>
        supabase
          .from('admission_enquiry_documents')
          .select('enquiry_id, name, status')
          .in('enquiry_id', batch)
          .order('name'),
    ),
  ]);

  const held = new Map<string, Map<string, string>>();
  for (const row of collected) {
    const forEnquiry = held.get(row.enquiry_id) ?? new Map<string, string>();
    forEnquiry.set(row.name, row.status);
    held.set(row.enquiry_id, forEnquiry);
  }

  const documents = required ?? [];
  const names = documents.map((doc) => doc.name);

  const rows: ReportRow[] = enquiries.map((row) => {
    const mine = held.get(row.id) ?? new Map<string, string>();

    // A document configured for specific classes is not owed by everyone.
    const applicable = documents.filter(
      (doc) =>
        doc.class_names.length === 0 ||
        (row.class_applied !== null && doc.class_names.includes(row.class_applied)),
    );
    const mandatory = applicable.filter((doc) => doc.is_required);
    const missing = mandatory.filter((doc) => (mine.get(doc.name) ?? 'pending') === 'pending');

    const values: ReportRow = {
      student_name: row.student_name,
      enquiry_no: row.enquiry_no,
      class_applied: row.class_applied,
      stage: ADMISSION_STAGE_LABELS[row.status],
      required: mandatory.length,
      outstanding: missing.length,
      // Nothing outstanding is complete, including for an applicant who owes
      // nothing at all. Requiring at least one document marked every Nursery
      // applicant "No" at a school that asks Nursery for none, and the registrar
      // chased papers that were never wanted.
      complete: missing.length === 0 ? 'Yes' : 'No',
      missing_list: missing.map((doc) => doc.name).join(', ') || '—',
    };

    for (const name of names) {
      const status = mine.get(name);
      const owed = applicable.some((doc) => doc.name === name);
      values[`doc_${name}`] = !owed
        ? '—'
        : status === 'collected'
          ? 'Collected'
          : status === 'soft_copy'
            ? 'Soft copy'
            : 'Pending';
    }

    return values;
  });

  return {
    columns: [
      { key: 'student_name', label: 'Applicant' },
      { key: 'enquiry_no', label: 'Enquiry no' },
      { key: 'class_applied', label: 'Class' },
      { key: 'stage', label: 'Stage' },
      { key: 'required', label: 'Required', format: 'number' },
      { key: 'outstanding', label: 'Outstanding', format: 'number', total: true },
      { key: 'complete', label: 'Complete' },
      ...names.map((name) => ({ key: `doc_${name}`, label: name })),
      { key: 'missing_list', label: 'Still needed' },
    ],
    rows,
    highlights: [
      { label: 'Applicants', value: String(rows.length) },
      { label: 'Fully documented', value: String(rows.filter((row) => row.complete === 'Yes').length) },
      {
        label: 'Documents outstanding',
        value: String(rows.reduce((sum, row) => sum + Number(row.outstanding ?? 0), 0)),
      },
    ],
    caveats: [
      'Only documents marked required are counted as outstanding; optional ones show their status but do not fail the checklist.',
      'A document configured for particular classes shows “—” for applicants who do not owe it.',
      '“Complete” means nothing required is still missing. An applicant whose class requires no documents reads as complete, with 0 required.',
      ...(documents.length === 0
        ? ['No documents are configured under Settings → Admission documents, so nothing is being checked.']
        : []),
    ],
  };
}

/* ---- Evaluation ---------------------------------------------------------- */

async function evaluation(filters: ReportFilters, sessionId: string | null): Promise<ReportResult> {
  const supabase = await createClient();
  const enquiries = await loadEnquiries(filters, sessionId);
  const byId = new Map(enquiries.map((row) => [row.id, row]));

  const [marks, { data: subjects }] = await Promise.all([
    forEnquiries<{
      enquiry_id: string;
      subject_id: string;
      marks_obtained: number | null;
      is_absent: boolean;
      max_marks: number;
    }>(enquiries.map((row) => row.id), (batch) =>
      supabase
        .from('admission_exam_marks')
        .select('enquiry_id, subject_id, marks_obtained, is_absent, max_marks')
        .in('enquiry_id', batch)
        .order('enquiry_id'),
    ),
    supabase
      .from('admission_exam_subjects')
      .select('id, subject_name, class_name, pass_marks, sort_order')
      .order('sort_order')
      .order('subject_name'),
  ]);

  const subjectById = new Map((subjects ?? []).map((row) => [row.id, row]));
  // Only the papers these applicants actually sat get a column. The subject
  // list covers every class, so a report filtered to Nursery would otherwise
  // carry a column per Class X paper, every cell of it a dash — twenty columns
  // of nothing, and an export nobody can read across.
  const sat = new Set<string>();

  const perApplicant = new Map<string, { scored: number; total: number; absent: number; byName: Map<string, string> }>();

  for (const mark of marks) {
    if (!byId.has(mark.enquiry_id)) continue;
    const subject = subjectById.get(mark.subject_id);
    if (!subject) continue;

    const entry =
      perApplicant.get(mark.enquiry_id) ??
      { scored: 0, total: 0, absent: 0, byName: new Map<string, string>() };

    sat.add(subject.subject_name);

    if (mark.is_absent) {
      entry.absent += 1;
      entry.byName.set(subject.subject_name, 'Absent');
    } else {
      entry.scored += Number(mark.marks_obtained ?? 0);
      entry.byName.set(subject.subject_name, String(mark.marks_obtained ?? 0));
    }
    // The paper total is the snapshot stored with the mark, not today's setup —
    // a school raising a paper from 50 to 100 must not halve a percentage that
    // has already been printed on a letter.
    entry.total += Number(mark.max_marks);
    perApplicant.set(mark.enquiry_id, entry);
  }

  const assessed = enquiries.filter((row) => perApplicant.has(row.id));
  // In the configured order, not the order the marks came back in.
  const names = (subjects ?? [])
    .map((row) => row.subject_name)
    .filter((name, index, all) => sat.has(name) && all.indexOf(name) === index);

  const rows: ReportRow[] = assessed.map((row) => {
    const entry = perApplicant.get(row.id)!;
    const values: ReportRow = {
      student_name: row.student_name,
      enquiry_no: row.enquiry_no,
      class_applied: row.class_applied,
      obtained: entry.scored,
      out_of: entry.total,
      percentage: percent(entry.scored, entry.total),
      absent: entry.absent > 0 ? `${entry.absent} paper(s)` : '—',
      stage: ADMISSION_STAGE_LABELS[row.status],
      outcome: row.outcome ? ADMISSION_OUTCOME_LABELS[row.outcome] : '—',
      rank: null,
    };
    for (const name of names) values[`sub_${name}`] = entry.byName.get(name) ?? '—';
    return values;
  });

  // Rank within the class, competition-style: two applicants on the same
  // percentage share a rank and the next one down is skipped.
  const byClass = new Map<string, ReportRow[]>();
  for (const row of rows) {
    const key = String(row.class_applied ?? '');
    byClass.set(key, [...(byClass.get(key) ?? []), row]);
  }
  for (const group of byClass.values()) {
    group.sort((a, b) => Number(b.percentage ?? 0) - Number(a.percentage ?? 0));
    group.forEach((row, index) => {
      const previous = group[index - 1];
      row.rank =
        previous && Number(previous.percentage) === Number(row.percentage)
          ? Number(previous.rank)
          : index + 1;
    });
  }

  rows.sort(
    (a, b) =>
      String(a.class_applied).localeCompare(String(b.class_applied)) ||
      Number(a.rank) - Number(b.rank),
  );

  return {
    columns: [
      { key: 'student_name', label: 'Applicant' },
      { key: 'enquiry_no', label: 'Enquiry no' },
      { key: 'class_applied', label: 'Class' },
      ...names.map((name) => ({ key: `sub_${name}`, label: name })),
      { key: 'obtained', label: 'Obtained', format: 'number', total: true },
      { key: 'out_of', label: 'Out of', format: 'number', total: true },
      { key: 'percentage', label: 'Percentage', format: 'percent' },
      { key: 'rank', label: 'Rank in class', format: 'number' },
      { key: 'absent', label: 'Absent' },
      { key: 'outcome', label: 'Outcome' },
    ],
    rows,
    highlights: [
      { label: 'Assessed', value: String(rows.length) },
      { label: 'Not yet assessed', value: String(enquiries.length - assessed.length) },
    ],
    caveats: [
      'Only applicants with at least one mark entered appear. The count of those without one is above.',
      'Each paper is totalled against the maximum recorded WITH the mark, not against the current exam setup. So a paper re-scaled later does not change past percentages.',
      'Rank is within the class applied for, and ties share a rank.',
    ],
  };
}

/* ---- Money --------------------------------------------------------------- */

async function applicationPayments(
  filters: ReportFilters,
  sessionId: string | null,
): Promise<ReportResult> {
  const [receipts, enquiries] = await Promise.all([
    loadReceipts(filters, sessionId, false),
    loadEnquiries({ ...EMPTY, classApplied: filters.classApplied }, sessionId),
  ]);

  const byId = new Map(enquiries.map((row) => [row.id, row]));
  const people = await loadPeople(receipts.map((row) => row.created_by));
  const visible = receipts.filter((row) => row.enquiry_id && byId.has(row.enquiry_id));

  const rows: ReportRow[] = visible.map((row) => {
    const enquiry = byId.get(row.enquiry_id!)!;
    return {
      receipt_no: row.receipt_no,
      created_at: row.created_at,
      student_name: enquiry.student_name,
      enquiry_no: enquiry.enquiry_no,
      class_applied: enquiry.class_applied,
      fee_for: row.fee_for,
      amount: Number(row.amount),
      payment_mode: modeLabel(row.payment_mode),
      reference_no: row.reference_no,
      collected_by: row.created_by ? (people.get(row.created_by) ?? 'Unknown') : '—',
    };
  });

  const total = rows.reduce((sum, row) => sum + Number(row.amount), 0);
  const paid = new Set(visible.map((row) => row.enquiry_id));
  const unpaid = enquiries.filter((row) => !paid.has(row.id)).length;

  return {
    columns: [
      { key: 'receipt_no', label: 'Receipt no' },
      { key: 'created_at', label: 'Date', format: 'date' },
      { key: 'student_name', label: 'Applicant' },
      { key: 'enquiry_no', label: 'Enquiry no' },
      { key: 'class_applied', label: 'Class' },
      { key: 'fee_for', label: 'Towards' },
      { key: 'amount', label: 'Amount', format: 'currency', total: true },
      { key: 'payment_mode', label: 'Mode' },
      { key: 'reference_no', label: 'Reference' },
      { key: 'collected_by', label: 'Collected by' },
    ],
    rows,
    highlights: [
      { label: 'Receipts', value: String(rows.length) },
      { label: 'Collected', value: formatRupees(total) },
      { label: 'Applicants with no payment', value: String(unpaid) },
    ],
    caveats: [
      'Cancelled receipts are excluded — they have their own report.',
      'Only money taken against an application appears here; student fees are in the Fees module.',
      '“Applicants with no payment” counts every applicant in the session, not only those inside the date range. The date range is about when money came in, and an applicant who has paid nothing has no date to fall inside it.',
      'A day runs midnight to midnight IST, the same boundary the Day Book uses.',
    ],
  };
}

async function collectionSummary(
  filters: ReportFilters,
  sessionId: string | null,
): Promise<ReportResult> {
  const receipts = await loadReceipts(filters, sessionId, false);

  const modes = [...new Set(receipts.map((row) => row.payment_mode))].sort();
  const byDay = new Map<string, ReportRow>();

  for (const row of receipts) {
    const day = dayOf(row.created_at);
    const entry =
      byDay.get(day) ??
      ({
        day,
        receipts: 0,
        amount: 0,
        ...Object.fromEntries(modes.map((mode) => [`mode_${mode}`, 0])),
      } as ReportRow);

    entry.receipts = Number(entry.receipts) + 1;
    entry.amount = Number(entry.amount) + Number(row.amount);
    entry[`mode_${row.payment_mode}`] = Number(entry[`mode_${row.payment_mode}`] ?? 0) + Number(row.amount);
    byDay.set(day, entry);
  }

  const rows = [...byDay.values()].sort((a, b) => String(b.day).localeCompare(String(a.day)));
  const total = rows.reduce((sum, row) => sum + Number(row.amount), 0);

  return {
    columns: [
      { key: 'day', label: 'Date', format: 'date' },
      { key: 'receipts', label: 'Receipts', format: 'number', total: true },
      ...modes.map((mode) => ({
        key: `mode_${mode}`,
        label: modeLabel(mode),
        format: 'currency' as const,
        total: true,
      })),
      { key: 'amount', label: 'Total', format: 'currency', total: true },
    ],
    rows,
    highlights: [
      { label: 'Days with collection', value: String(rows.length) },
      { label: 'Collected', value: formatRupees(total) },
      {
        // Formatted, not the raw `yyyy-mm-dd` the rows are keyed on: the Date
        // column beside it reads "29 Aug 2026", and a headline in another
        // notation reads as another kind of thing.
        label: 'Busiest day',
        value: formatDate(
          [...rows].sort((a, b) => Number(b.amount) - Number(a.amount))[0]?.day?.toString() ?? null,
        ),
      },
    ],
    caveats: [
      'Grouped by the date the receipt was raised, midnight to midnight IST. This is the same day boundary as the Day Book, so the two agree.',
      'A mode column appears only if something was taken that way in the period.',
    ],
  };
}

async function cancellations(
  filters: ReportFilters,
  sessionId: string | null,
): Promise<ReportResult> {
  const [receipts, enquiries] = await Promise.all([
    loadReceipts(filters, sessionId, true),
    loadEnquiries({ ...EMPTY }, sessionId),
  ]);

  const byId = new Map(enquiries.map((row) => [row.id, row]));
  const people = await loadPeople([
    ...receipts.map((row) => row.created_by),
    ...receipts.map((row) => row.deleted_by),
  ]);

  const rows: ReportRow[] = receipts.map((row) => {
    const enquiry = row.enquiry_id ? byId.get(row.enquiry_id) : undefined;
    return {
      receipt_no: row.receipt_no,
      created_at: row.created_at,
      deleted_at: row.deleted_at,
      student_name: enquiry?.student_name ?? '(applicant deleted)',
      class_applied: enquiry?.class_applied ?? null,
      amount: Number(row.amount),
      payment_mode: modeLabel(row.payment_mode),
      collected_by: row.created_by ? (people.get(row.created_by) ?? 'Unknown') : '—',
      cancelled_by: row.deleted_by ? (people.get(row.deleted_by) ?? 'Unknown') : '—',
      remark: row.remark,
    };
  });

  const total = rows.reduce((sum, row) => sum + Number(row.amount), 0);

  return {
    columns: [
      { key: 'receipt_no', label: 'Receipt no' },
      { key: 'created_at', label: 'Raised', format: 'date' },
      { key: 'deleted_at', label: 'Cancelled', format: 'date' },
      { key: 'student_name', label: 'Applicant' },
      { key: 'class_applied', label: 'Class' },
      { key: 'amount', label: 'Amount', format: 'currency', total: true },
      { key: 'payment_mode', label: 'Mode' },
      { key: 'collected_by', label: 'Collected by' },
      { key: 'cancelled_by', label: 'Cancelled by' },
      { key: 'remark', label: 'Remark' },
    ],
    rows,
    highlights: [
      { label: 'Cancelled', value: String(rows.length) },
      { label: 'Value reversed', value: formatRupees(total) },
    ],
    caveats: [
      'A receipt is never deleted, only marked cancelled, which is why this report can exist at all.',
      'Filtered by the date of cancellation, not the date the money was taken. Both dates are shown, so the gap between them is visible.',
    ],
  };
}

/* ---- Deleted entries ----------------------------------------------------- */

async function deletedEntries(filters: ReportFilters): Promise<ReportResult> {
  const supabase = await createClient();

  const narrow = <Q extends EnquiryFilterable>(query: Q): Q => {
    let next = query.eq('entity_type', 'admission_enquiries').eq('action', 'delete');
    if (filters.from) next = next.gte('created_at', startsOn(filters.from));
    if (filters.to) next = next.lt('created_at', endsBefore(filters.to));
    return next;
  };

  const { count } = await narrow(
    supabase.from('audit_logs').select('id', { count: 'exact', head: true }),
  );
  refuseAbove(count, 'deletions');

  const entries = await fetchAll<{
    entity_id: string | null;
    entity_label: string | null;
    actor_name: string | null;
    actor_role: string | null;
    summary: string | null;
    changes: Record<string, unknown>;
    created_at: string;
  }>(() => {
    return narrow(
      supabase
        .from('audit_logs')
        .select('entity_id, entity_label, actor_name, actor_role, summary, changes, created_at')
        .order('created_at', { ascending: false }),
    );
  });

  const rows: ReportRow[] = entries.map((row) => {
    const before = (row.changes?.before ?? {}) as Record<string, unknown>;
    return {
      created_at: row.created_at,
      student_name: row.entity_label ?? String(before.student_name ?? 'Unknown'),
      stage: before.status ? ADMISSION_STAGE_LABELS[before.status as AdmissionStage] : '—',
      outcome: before.outcome ? String(before.outcome) : '—',
      actor_name: row.actor_name ?? 'Unknown',
      actor_role: row.actor_role ?? '—',
      summary: row.summary,
      entity_id: row.entity_id,
    };
  });

  return {
    columns: [
      { key: 'created_at', label: 'Deleted at', format: 'date' },
      { key: 'student_name', label: 'Applicant' },
      { key: 'stage', label: 'Stage when deleted' },
      { key: 'outcome', label: 'Outcome' },
      { key: 'actor_name', label: 'Deleted by' },
      { key: 'actor_role', label: 'Role' },
      { key: 'summary', label: 'Reason given' },
      { key: 'entity_id', label: 'Record id' },
    ],
    rows,
    highlights: [{ label: 'Deletions', value: String(rows.length) }],
    caveats: [
      'The records themselves are gone — their follow-ups, documents and stage history cascade away with them. This is the audit trail, and it is all that survives.',
      'Deletions made before the trail covered admissions are not here. A deletion recorded from 3 August 2026 onward is.',
      'Not filtered by academic session: the record that would say which session it belonged to no longer exists.',
    ],
  };
}

/* -------------------------------------------------------------------------- */

function formatRupees(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(value);
}
