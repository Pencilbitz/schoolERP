import 'server-only';

import { fullName } from '@/lib/format';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';

import { getFeeSchedulesMatrixData } from './actions';
import {
  TRANSPORT_FEE_REPORTS,
  type ReportCell,
  type ReportColumn,
  type TransportFeeReport,
  type TransportFeeReportFilters,
  type TransportFeeReportId,
  type TransportFeeReportOptions,
} from './fee-reports-catalog';
import {
  classPricingFor,
  isRealInstalmentKey,
  resolveTransportBilling,
  type AssignmentForBilling,
  type ScheduleInstalment,
  type StopForBilling,
  type StopInstallmentPricing,
} from './fee-reallocation';
import { inStudentYear, inTransportYear } from './year-scope';

/**
 * What the school's transport money actually looks like, in six answers.
 *
 * ── Why the reports could not just query a table ───────────────────────────
 * A bus fare is never stored. It is derived on every read from the child's
 * assignments and `stop_installment_pricing` — see `fee-reallocation.ts` — and
 * a child who changed stop in Quarter 3 is billed at two different fares in
 * the same year. The two fee reports that existed read `transport_fee_slabs`,
 * the annual-slab table the pricing screens stopped writing to, so they
 * reported an empty structure for a school with a fully priced grid, and an
 * "expected collection" of zero against real money on the counter.
 *
 * So every report here runs the SAME resolver the fee card and the assign
 * preview run, over every rider at once. A report that computed the fare a
 * second way would agree with the counter by coincidence and be believed
 * anyway — the failure mode this module exists to avoid.
 *
 * ── Why one loader feeds all six ───────────────────────────────────────────
 * Structure, route summary, payable-vs-paid, defaulters, instalment
 * collection and the configuration gaps are six readings of one body of
 * arithmetic. Loading them separately is six chances for the defaulters list
 * and the route summary to disagree about what a child owes, which is exactly
 * the disagreement a bursar cannot resolve without opening every child.
 */

/* -------------------------------------------------------------------------- */
/* The one body of arithmetic                                                  */
/* -------------------------------------------------------------------------- */

const money = (value: number) => Math.round(value * 100) / 100;

/** Today from the local calendar — `toISOString()` serialises IST midnight as
 *  yesterday, and a report that ages an instalment a day early is disputed. */
const localToday = () => new Date().toLocaleDateString('en-CA');

interface RiderLine {
  instalmentId: string | null;
  key: string;
  name: string;
  seq: number;
  dueOn: string | null;
  amount: number;
  paid: number;
  due: number;
  overdue: boolean;
}

interface Rider {
  studentId: string;
  admissionNo: string | null;
  name: string;
  className: string | null;
  section: string | null;
  classId: string | null;
  /** Where they ride TODAY. A child mid-handover is billed on both, but the
   *  list has to name one, and the current stop is the one the office acts on. */
  routeId: string | null;
  routeName: string;
  stopId: string | null;
  stopName: string;
  lines: RiderLine[];
  billed: number;
  paid: number;
  due: number;
  overdue: number;
  problems: string[];
}

interface Base {
  routes: { id: string; name: string; code: string | null; isActive: boolean }[];
  stops: {
    id: string;
    routeId: string;
    name: string;
    sequenceNo: number;
    feeTypeId: string | null;
  }[];
  classes: { id: string; name: string }[];
  pricing: StopInstallmentPricing;
  instalments: Map<string, ScheduleInstalment>;
  riders: Rider[];
  /** Every instalment any rider is billed in, in the year's order. */
  order: { key: string; instalmentId: string | null; name: string; seq: number; dueOn: string | null }[];
  today: string;
}

/**
 * Who has settled what, per student, per fee head, per instalment.
 *
 * Allocations first, receipts second, and both read through LIVE receipts —
 * the same order and the same care `fee-pricing-lock-data.ts` takes, and for
 * the same two reasons: starting from the transport heads bounds the query by
 * the thing being asked about rather than by every receipt the school ever
 * issued, and a cancelled receipt keeps its allocation rows, so counting it
 * would report money the school has given back as collected.
 */
async function loadPaidByStudent(
  supabase: Awaited<ReturnType<typeof createClient>>,
  heads: string[],
): Promise<Map<string, Map<string, number>>> {
  const out = new Map<string, Map<string, number>>();
  if (heads.length === 0) return out;

  /*
   * Paged, all four of them. The heads are a handful — one per priced stop —
   * but their allocation rows are one per instalment per receipt per rider, and
   * the receipts behind those are one per payment. A school with four hundred
   * riders paying in four instalments is past PostgREST's 1,000-row answer in
   * its first year, and these numbers are the "payable vs paid" column the
   * office reconciles against the counter: a truncated read does not shorten a
   * list, it UNDERSTATES collection, which reads as families defaulting.
   */
  const [allocations, refunds] = await Promise.all([
    selectAllIn<{
      receipt_id: string;
      fee_type_id: string;
      installment_id: string | null;
      amount: number;
    }>(
      heads,
      (chunk) =>
        supabase
          .from('fee_receipt_allocations')
          .select('receipt_id, fee_type_id, installment_id, amount')
          .in('fee_type_id', chunk),
      { label: 'transport.feeReports.allocations' },
    ),
    selectAllIn<{
      refund_id: string;
      fee_type_id: string;
      installment_id: string | null;
      amount: number;
    }>(
      heads,
      (chunk) =>
        supabase
          .from('fee_refund_allocations')
          .select('refund_id, fee_type_id, installment_id, amount')
          .in('fee_type_id', chunk),
      { label: 'transport.feeReports.refundAllocations' },
    ),
  ]);

  if (allocations.length === 0) return out;

  const receipts = await selectAllIn<{ id: string; student_id: string | null }>(
    [...new Set(allocations.map((row) => row.receipt_id))],
    (chunk) =>
      supabase.from('fee_receipts').select('id, student_id').in('id', chunk).is('deleted_at', null),
    { label: 'transport.feeReports.receipts' },
  );

  const receiptStudent = new Map(receipts.map((row) => [row.id, row.student_id]));
  if (receiptStudent.size === 0) return out;

  const add = (studentId: string, key: string, amount: number) => {
    const forStudent = out.get(studentId) ?? new Map<string, number>();
    forStudent.set(key, money((forStudent.get(key) ?? 0) + amount));
    out.set(studentId, forStudent);
  };

  for (const row of allocations) {
    const studentId = receiptStudent.get(row.receipt_id);
    if (!studentId) continue;
    add(studentId, `${row.fee_type_id}:${row.installment_id ?? 'year'}`, money(row.amount));
  }

  if (refunds.length > 0) {
    const refundRows = await selectAllIn<{ id: string; student_id: string }>(
      [...new Set(refunds.map((row) => row.refund_id))],
      (chunk) => supabase.from('fee_refunds').select('id, student_id').in('id', chunk),
      { label: 'transport.feeReports.refunds' },
    );
    const refundStudent = new Map(refundRows.map((row) => [row.id, row.student_id]));

    for (const row of refunds) {
      const studentId = refundStudent.get(row.refund_id);
      if (!studentId) continue;
      const forStudent = out.get(studentId);
      const key = `${row.fee_type_id}:${row.installment_id ?? 'year'}`;
      if (!forStudent?.has(key)) continue;
      forStudent.set(key, Math.max(0, money((forStudent.get(key) ?? 0) - money(row.amount))));
    }
  }

  return out;
}

async function loadBase(): Promise<Base> {
  const session = await requirePage('transport');
  const supabase = await createClient();
  const today = localToday();

  const yearId = (await getAcademicYear()).selected?.id ?? null;

  /*
   * This year's routes, and only their stops — 0551.
   *
   * The stop read comes after the route read rather than beside it: a stop
   * carries no year of its own, so the route list IS the narrowing. Two indexed
   * reads in sequence, against a report that already makes half a dozen.
   */
  const { data: routeRows } = await inTransportYear(
    supabase.from('transport_routes').select('id, name, code, is_active'),
    yearId,
  ).order('name');

  const yearRouteIds = (routeRows ?? []).map((row) => row.id);

  const stopQuery = supabase
    .from('transport_stops')
    .select('id, route_id, name, sequence_no, fee_type_id')
    .in('route_id', yearRouteIds)
    .order('sequence_no');

  const [{ data: stopRows }, { data: settingsRow }, matrix, assignRows] =
    await Promise.all([
      yearRouteIds.length ? stopQuery : { data: [] },
      supabase
        .from('school_settings')
        .select('features')
        .eq('school_id', session.schoolId)
        .maybeSingle(),
      getFeeSchedulesMatrixData(),
      /*
       * Every bus pass the school has ever written, not the first thousand.
       *
       * This read carries no filter on purpose — a pass is closed when the
       * family stops riding, not when a year ends, so the year narrowing is
       * applied to the ROLL below and an assignment outside it is dropped
       * there. That makes this the one read in the file whose size is the
       * school's whole history: one row per rider per stop change. Four hundred
       * riders over three years is well past PostgREST's 1,000-row answer, and
       * the rows that did not arrive are riders who silently vanish from
       * `billed`, `collected` and the defaulters list alike — six reports and a
       * dashboard agreeing on a number that is short.
       */
      selectAll<AssignmentForBilling & { student_id: string }>(
        () =>
          supabase
            .from('transport_assignments')
            .select(
              'id, student_id, stop_id, starts_on, ends_on, fee_effective_installment_id, created_at',
            ),
        { label: 'transport.feeReports.assignments' },
      ),
    ]);

  const features = (settingsRow?.features as Record<string, unknown>) || {};
  const pricing = (features.stop_installment_pricing as StopInstallmentPricing) || {};

  const routes = (routeRows ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    code: row.code,
    isActive: row.is_active !== false,
  }));

  const stops = (stopRows ?? []).map((row) => ({
    id: row.id,
    routeId: row.route_id,
    name: row.name,
    sequenceNo: row.sequence_no,
    feeTypeId: row.fee_type_id,
  }));

  const classes = matrix.ok && matrix.data ? matrix.data.classes.map((c) => ({ id: c.id, name: c.name })) : [];

  const allAssignments = assignRows;
  const studentIds = [...new Set(allAssignments.map((row) => row.student_id))];

  /*
   * The year the riders are read through.
   *
   * A `students` row belongs to one academic year, and nothing ends a transport
   * assignment when a year does — a bus pass closes when the family stops
   * riding. So an unfiltered read bills the reports for every child who has
   * ever ridden: last year's roll arrived here with its old class on it and was
   * added to this year's collection, and the office could not tell from the
   * sheet which rows were history.
   *
   * The same `yearId` the routes above were narrowed by — the roll and the
   * routes have to be read through one year or the report is two answers.
   *
   * Chunked and paged for the same reason the assignments above are: `studentIds`
   * is every rider the school has ever had, which is both a `in (…)` list too
   * long for the URL PostgREST is asked over and more than 1,000 rows coming
   * back. The year filter is inside the chunk factory so each chunk is narrowed
   * exactly as the single query was.
   */
  const studentRows = await selectAllIn<{
    id: string;
    admission_no: string | null;
    first_name: string | null;
    last_name: string | null;
    class_id: string | null;
    class_name: string | null;
    section: string | null;
  }>(
    studentIds,
    (chunk) =>
      inStudentYear(
        supabase
          .from('students')
          .select('id, admission_no, first_name, last_name, class_id, class_name, section')
          .in('id', chunk),
        yearId,
      ),
    { label: 'transport.feeReports.riders' },
  );

  const studentById = new Map(studentRows.map((row) => [row.id, row]));
  const assignments = allAssignments.filter((row) => studentById.has(row.student_id));

  /*
   * Only the instalments something is actually priced in are read. The union
   * across every rider's stops, not the whole schedule table: a school with
   * four schedules and one transport mapping should not pull the other three.
   */
  const pricedKeys = new Set<string>();
  for (const assignment of assignments) {
    const student = studentById.get(assignment.student_id);
    if (!student) continue;
    for (const key of Object.keys(
      classPricingFor(pricing, assignment.stop_id, [student.class_id, student.class_name]),
    )) {
      if (isRealInstalmentKey(key)) pricedKeys.add(key);
    }
  }

  const { data: instalmentRows } = pricedKeys.size
    ? await supabase
        .from('fee_schedule_installments')
        .select('id, name, seq, due_start_date, due_end_date')
        .in('id', [...pricedKeys])
    : { data: [] };

  const instalments = new Map(
    (instalmentRows ?? []).map((row) => [row.id, row as ScheduleInstalment]),
  );

  const heads = [...new Set(stops.map((stop) => stop.feeTypeId).filter(Boolean))] as string[];
  const paidByStudent = await loadPaidByStudent(supabase, heads);

  const stopsForBilling: StopForBilling[] = stops.map((stop) => ({
    id: stop.id,
    name: stop.name,
    fee_type_id: stop.feeTypeId,
  }));
  const stopById = new Map(stops.map((stop) => [stop.id, stop]));
  const routeById = new Map(routes.map((route) => [route.id, route]));

  const riders: Rider[] = [];
  const order = new Map<string, Base['order'][number]>();

  for (const studentId of studentIds) {
    const student = studentById.get(studentId);
    if (!student) continue;

    const mine = assignments.filter((row) => row.student_id === studentId);
    const billing = resolveTransportBilling({
      assignments: mine,
      stops: stopsForBilling,
      pricing,
      classKeys: [student.class_id, student.class_name],
      instalments,
      paidByLine: paidByStudent.get(studentId),
      today,
    });

    for (const row of billing.order) if (!order.has(row.key)) order.set(row.key, row);

    const lines: RiderLine[] = [];
    for (const segment of billing.segments) {
      for (const line of segment.lines) {
        const due = Math.max(0, money(line.amount - line.paid));
        lines.push({
          instalmentId: line.instalmentId,
          key: line.instalmentKey,
          name: line.name,
          seq: line.seq,
          dueOn: line.dueOn,
          amount: money(line.amount),
          paid: money(Math.min(line.paid, line.amount)),
          due,
          overdue: due > 0 && !!line.dueOn && line.dueOn < today,
        });
      }
    }
    lines.sort((a, b) => a.seq - b.seq);

    // Where they ride today: the current segment if there is one, else the
    // last one they rode — a child taken off the bus still owes what they rode.
    const current = billing.segments.find((segment) => segment.isCurrent) ?? billing.segments.at(-1);
    const stop = current ? stopById.get(current.stopId) : undefined;
    const route = stop ? routeById.get(stop.routeId) : undefined;

    // A rider with no priced segment at all still belongs in the gaps report,
    // so they are kept with their live assignment's stop rather than dropped.
    const liveAssignment =
      mine.find((row) => !row.ends_on || row.ends_on >= today) ?? mine.at(-1) ?? null;
    const fallbackStop = liveAssignment ? stopById.get(liveAssignment.stop_id) : undefined;
    const fallbackRoute = fallbackStop ? routeById.get(fallbackStop.routeId) : undefined;

    riders.push({
      studentId,
      admissionNo: student.admission_no ?? null,
      name: fullName(student.first_name, student.last_name),
      className: student.class_name,
      section: student.section ?? null,
      classId: student.class_id ?? null,
      routeId: route?.id ?? fallbackRoute?.id ?? null,
      routeName: route?.name ?? fallbackRoute?.name ?? '—',
      stopId: stop?.id ?? fallbackStop?.id ?? null,
      stopName: stop?.name ?? fallbackStop?.name ?? '—',
      lines,
      billed: money(lines.reduce((sum, line) => sum + line.amount, 0)),
      paid: money(lines.reduce((sum, line) => sum + line.paid, 0)),
      due: money(lines.reduce((sum, line) => sum + line.due, 0)),
      overdue: money(lines.reduce((sum, line) => sum + (line.overdue ? line.due : 0), 0)),
      problems: billing.problems,
    });
  }

  return {
    routes,
    stops,
    classes,
    pricing,
    instalments,
    riders,
    order: [...order.values()].sort((a, b) => a.seq - b.seq),
    today,
  };
}

/* -------------------------------------------------------------------------- */
/* Filters                                                                     */
/* -------------------------------------------------------------------------- */

const isAll = (value?: string) => !value || value === 'all';

function riderMatches(rider: Rider, filters: TransportFeeReportFilters): boolean {
  if (!isAll(filters.route) && rider.routeId !== filters.route) return false;
  if (!isAll(filters.stop) && rider.stopId !== filters.stop) return false;
  if (!isAll(filters.classId) && rider.classId !== filters.classId && rider.className !== filters.classId)
    return false;
  return true;
}

/** The one place a rider's status is named, so every report says it the same. */
function riderStatus(rider: Rider): 'paid' | 'partial' | 'unpaid' | 'nothing-billed' {
  if (rider.billed <= 0) return 'nothing-billed';
  if (rider.due <= 0) return 'paid';
  return rider.paid > 0 ? 'partial' : 'unpaid';
}

const STATUS_LABEL: Record<string, string> = {
  paid: 'Paid',
  partial: 'Part paid',
  unpaid: 'Unpaid',
  'nothing-billed': 'Nothing billed',
};

/* -------------------------------------------------------------------------- */
/* The six reports                                                             */
/* -------------------------------------------------------------------------- */

const rupees = (value: number) => `₹${Math.round(value).toLocaleString('en-IN')}`;
const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

export async function loadTransportFeeReport(
  id: TransportFeeReportId,
  filters: TransportFeeReportFilters = {},
): Promise<TransportFeeReport> {
  const base = await loadBase();
  const meta = TRANSPORT_FEE_REPORTS.find((report) => report.id === id) ?? TRANSPORT_FEE_REPORTS[0];
  const shell = { id: meta.id, title: meta.title, description: meta.description };

  switch (id) {
    case 'structure':
      return { ...shell, ...structureReport(base, filters) };
    case 'route-summary':
      return { ...shell, ...routeSummaryReport(base, filters) };
    case 'defaulters':
      return { ...shell, ...defaultersReport(base, filters) };
    case 'instalment-collection':
      return { ...shell, ...instalmentReport(base, filters) };
    case 'gaps':
      return { ...shell, ...gapsReport(base, filters) };
    case 'payable-paid':
    default:
      return { ...shell, ...payablePaidReport(base, filters) };
  }
}

type Body = Omit<TransportFeeReport, 'id' | 'title' | 'description'>;

/** 2.1 — the price list itself, one row per stop and class. */
function structureReport(base: Base, filters: TransportFeeReportFilters): Body {
  const routeById = new Map(base.routes.map((route) => [route.id, route]));
  const instalmentKeys = new Map<string, string>();

  // The columns are the instalments actually priced somewhere, not the whole
  // schedule: a school billing transport in two quarters should not read four.
  for (const stopPricing of Object.values(base.pricing)) {
    for (const row of Object.values(stopPricing)) {
      for (const [key, amount] of Object.entries(row)) {
        if (typeof amount === 'number' && amount > 0 && !instalmentKeys.has(key)) {
          instalmentKeys.set(key, base.instalments.get(key)?.name ?? key);
        }
      }
    }
  }

  const ordered = [...instalmentKeys.keys()].sort((a, b) => {
    const left = base.instalments.get(a)?.seq ?? 999;
    const right = base.instalments.get(b)?.seq ?? 999;
    return left - right;
  });

  const columns: ReportColumn[] = [
    { key: 'route', label: 'Route' },
    { key: 'stopNo', label: 'Stop No.', format: 'number' },
    { key: 'stop', label: 'Stop' },
    { key: 'class', label: 'Class' },
    ...ordered.map((key) => ({
      key: `inst-${key}`,
      label: instalmentKeys.get(key) as string,
      format: 'currency' as const,
    })),
    { key: 'year', label: 'Year total', format: 'currency' },
  ];

  const rows: Record<string, ReportCell>[] = [];
  const totals: Record<string, ReportCell> = { route: 'Total', stopNo: null, stop: null, class: null };
  let grand = 0;

  const classNameById = new Map(base.classes.map((cls) => [cls.id, cls.name]));

  for (const stop of base.stops) {
    if (!isAll(filters.route) && stop.routeId !== filters.route) continue;
    if (!isAll(filters.stop) && stop.id !== filters.stop) continue;

    const stopPricing = base.pricing[stop.id] ?? {};
    for (const [classKey, byInstalment] of Object.entries(stopPricing)) {
      const className = classNameById.get(classKey) ?? classKey;
      // The grid writes each cell under the class id AND the class name, so
      // the same money is on disk twice; keying by the resolved name and
      // skipping a repeat is what makes one row per class.
      if (
        rows.some(
          (row) => row.stop === stop.name && row.class === className && row.route === (routeById.get(stop.routeId)?.name ?? '—'),
        )
      )
        continue;
      if (!isAll(filters.classId) && classKey !== filters.classId && className !== filters.classId)
        continue;

      const row: Record<string, ReportCell> = {
        route: routeById.get(stop.routeId)?.name ?? '—',
        stopNo: stop.sequenceNo,
        stop: stop.name,
        class: className,
      };
      let year = 0;
      for (const key of ordered) {
        const amount = byInstalment[key];
        const value = typeof amount === 'number' && amount > 0 ? money(amount) : 0;
        row[`inst-${key}`] = value || null;
        year += value;
        totals[`inst-${key}`] = money(((totals[`inst-${key}`] as number) ?? 0) + value);
      }
      if (year <= 0) continue;
      row.year = money(year);
      grand += year;
      rows.push(row);
    }
  }

  totals.year = money(grand);

  const notes: string[] = [];
  if (rows.length === 0) {
    notes.push(
      'No stop carries a price for any class yet. Price them on the Routes & stops tab, or upload the bulk sheet.',
    );
  }

  const pricedStops = new Set(rows.map((row) => `${row.route}:${row.stop}`)).size;

  return {
    columns,
    rows,
    totals: rows.length ? totals : undefined,
    notes,
    summary: [
      { label: 'Priced stops', value: String(pricedStops), tone: 'emerald' },
      { label: 'Class prices', value: String(rows.length), tone: 'blue' },
      { label: 'Instalments priced', value: String(ordered.length), tone: 'slate' },
      { label: 'Total of the price list', value: rupees(grand), tone: 'amber' },
    ],
  };
}

/** 2.2 — riders, money and unpriced stops for each route. */
function routeSummaryReport(base: Base, filters: TransportFeeReportFilters): Body {
  const columns: ReportColumn[] = [
    { key: 'route', label: 'Route' },
    { key: 'code', label: 'Code' },
    { key: 'stops', label: 'Stops', format: 'number' },
    { key: 'unpriced', label: 'Unpriced stops', format: 'number' },
    { key: 'riders', label: 'Riders', format: 'number' },
    { key: 'billed', label: 'Billed', format: 'currency' },
    { key: 'paid', label: 'Collected', format: 'currency' },
    { key: 'due', label: 'Outstanding', format: 'currency' },
    { key: 'rate', label: 'Collected %', format: 'percent' },
  ];

  const rows: Record<string, ReportCell>[] = [];
  let billedAll = 0;
  let paidAll = 0;
  let ridersAll = 0;
  let stopsAll = 0;
  let unpricedAll = 0;

  for (const route of base.routes) {
    if (!isAll(filters.route) && route.id !== filters.route) continue;

    const stops = base.stops.filter((stop) => stop.routeId === route.id);
    const unpriced = stops.filter((stop) => {
      const grid = base.pricing[stop.id] ?? {};
      return !Object.values(grid).some((row) =>
        Object.values(row).some((amount) => typeof amount === 'number' && amount > 0),
      );
    }).length;

    const riders = base.riders.filter((rider) => rider.routeId === route.id);
    const billed = money(riders.reduce((sum, rider) => sum + rider.billed, 0));
    const paid = money(riders.reduce((sum, rider) => sum + rider.paid, 0));

    // A route with no stops, no riders and no money is noise on this table.
    if (stops.length === 0 && riders.length === 0) continue;

    rows.push({
      route: route.name,
      code: route.code,
      stops: stops.length,
      unpriced,
      riders: riders.length,
      billed,
      paid,
      due: money(billed - paid),
      rate: share(paid, billed),
    });

    billedAll += billed;
    paidAll += paid;
    ridersAll += riders.length;
    stopsAll += stops.length;
    unpricedAll += unpriced;
  }

  const notes: string[] = [];
  if (unpricedAll > 0) {
    notes.push(
      `${unpricedAll} stop${unpricedAll === 1 ? '' : 's'} carr${unpricedAll === 1 ? 'ies' : 'y'} no price at all, so nobody boarding there is billed.`,
    );
  }

  return {
    columns,
    rows,
    totals: rows.length
      ? {
          route: 'Total',
          code: null,
          stops: stopsAll,
          unpriced: unpricedAll,
          riders: ridersAll,
          billed: money(billedAll),
          paid: money(paidAll),
          due: money(billedAll - paidAll),
          rate: share(paidAll, billedAll),
        }
      : undefined,
    notes,
    summary: [
      { label: 'Riders', value: String(ridersAll), tone: 'blue' },
      { label: 'Billed', value: rupees(billedAll), tone: 'slate' },
      { label: 'Collected', value: rupees(paidAll), tone: 'emerald' },
      { label: 'Outstanding', value: rupees(billedAll - paidAll), tone: 'rose' },
    ],
  };
}

/** 2.3 — one row per rider, payable against paid. */
function payablePaidReport(base: Base, filters: TransportFeeReportFilters): Body {
  const columns: ReportColumn[] = [
    { key: 'admissionNo', label: 'Admission No.' },
    { key: 'student', label: 'Student' },
    { key: 'class', label: 'Class' },
    { key: 'route', label: 'Route' },
    { key: 'stop', label: 'Stop' },
    { key: 'billed', label: 'Payable', format: 'currency' },
    { key: 'paid', label: 'Paid', format: 'currency' },
    { key: 'due', label: 'Outstanding', format: 'currency' },
    { key: 'status', label: 'Status', align: 'center' },
  ];

  const wanted = base.riders.filter((rider) => riderMatches(rider, filters));
  const status = filters.status;

  const rows = wanted
    .filter((rider) => {
      if (isAll(status)) return true;
      if (status === 'overdue') return rider.overdue > 0;
      return riderStatus(rider) === status;
    })
    .sort((a, b) => b.due - a.due || a.name.localeCompare(b.name))
    .map((rider) => ({
      admissionNo: rider.admissionNo,
      student: rider.name,
      class: [rider.className, rider.section].filter(Boolean).join(' ') || null,
      route: rider.routeName,
      stop: rider.stopName,
      billed: rider.billed,
      paid: rider.paid,
      due: rider.due,
      status: STATUS_LABEL[riderStatus(rider)],
    }));

  const billed = money(rows.reduce((sum, row) => sum + (row.billed as number), 0));
  const paid = money(rows.reduce((sum, row) => sum + (row.paid as number), 0));

  const notes: string[] = [];
  const unbilled = wanted.filter((rider) => rider.billed <= 0).length;
  if (unbilled > 0) {
    notes.push(
      `${unbilled} rider${unbilled === 1 ? ' is' : 's are'} charged nothing — their stop has no price for their class, or no fee head. See the Unbillable stops report.`,
    );
  }

  return {
    columns,
    rows,
    totals: rows.length
      ? {
          admissionNo: 'Total',
          student: null,
          class: null,
          route: null,
          stop: null,
          billed,
          paid,
          due: money(billed - paid),
          status: null,
        }
      : undefined,
    notes,
    summary: [
      { label: 'Riders listed', value: String(rows.length), tone: 'blue' },
      { label: 'Payable', value: rupees(billed), tone: 'slate' },
      { label: 'Paid', value: rupees(paid), tone: 'emerald' },
      { label: 'Outstanding', value: rupees(billed - paid), tone: 'rose' },
    ],
  };
}

/** 2.4 — who is behind, and by how much of it is actually past due. */
function defaultersReport(base: Base, filters: TransportFeeReportFilters): Body {
  const columns: ReportColumn[] = [
    { key: 'admissionNo', label: 'Admission No.' },
    { key: 'student', label: 'Student' },
    { key: 'class', label: 'Class' },
    { key: 'route', label: 'Route' },
    { key: 'stop', label: 'Stop' },
    { key: 'unpaidInstalments', label: 'Unpaid instalments', format: 'number' },
    { key: 'oldest', label: 'Oldest unpaid' },
    { key: 'dueOn', label: 'Due on', format: 'date' },
    { key: 'overdue', label: 'Overdue', format: 'currency' },
    { key: 'due', label: 'Outstanding', format: 'currency' },
  ];

  const rows = base.riders
    .filter((rider) => riderMatches(rider, filters) && rider.due > 0)
    .sort((a, b) => b.overdue - a.overdue || b.due - a.due)
    .map((rider) => {
      const open = rider.lines.filter((line) => line.due > 0);
      const oldest = open[0] ?? null;
      return {
        admissionNo: rider.admissionNo,
        student: rider.name,
        class: [rider.className, rider.section].filter(Boolean).join(' ') || null,
        route: rider.routeName,
        stop: rider.stopName,
        unpaidInstalments: open.length,
        oldest: oldest?.name ?? null,
        dueOn: oldest?.dueOn ?? null,
        overdue: rider.overdue,
        due: rider.due,
      };
    });

  const overdue = money(rows.reduce((sum, row) => sum + (row.overdue as number), 0));
  const due = money(rows.reduce((sum, row) => sum + (row.due as number), 0));

  const notes: string[] = [];
  if (rows.length === 0) {
    notes.push('Every rider matching these filters has settled the transport fare charged to them so far.');
  }

  return {
    columns,
    rows,
    totals: rows.length
      ? {
          admissionNo: 'Total',
          student: null,
          class: null,
          route: null,
          stop: null,
          unpaidInstalments: null,
          oldest: null,
          dueOn: null,
          overdue,
          due,
        }
      : undefined,
    notes,
    summary: [
      { label: 'Defaulters', value: String(rows.length), tone: 'rose' },
      { label: 'Past due', value: rupees(overdue), tone: 'amber' },
      { label: 'Outstanding', value: rupees(due), tone: 'slate' },
      {
        label: 'Riders clear',
        value: String(base.riders.filter((r) => riderMatches(r, filters) && r.billed > 0 && r.due <= 0).length),
        tone: 'emerald',
      },
    ],
  };
}

/** Billed against collected, instalment by instalment. */
function instalmentReport(base: Base, filters: TransportFeeReportFilters): Body {
  const columns: ReportColumn[] = [
    { key: 'instalment', label: 'Instalment' },
    { key: 'dueOn', label: 'Due on', format: 'date' },
    { key: 'riders', label: 'Riders', format: 'number' },
    { key: 'billed', label: 'Billed', format: 'currency' },
    { key: 'paid', label: 'Collected', format: 'currency' },
    { key: 'due', label: 'Outstanding', format: 'currency' },
    { key: 'rate', label: 'Collected %', format: 'percent' },
  ];

  const acc = new Map<string, { name: string; dueOn: string | null; seq: number; riders: number; billed: number; paid: number }>();

  for (const rider of base.riders) {
    if (!riderMatches(rider, filters)) continue;
    for (const line of rider.lines) {
      const entry = acc.get(line.key) ?? {
        name: line.name,
        dueOn: line.dueOn,
        seq: line.seq,
        riders: 0,
        billed: 0,
        paid: 0,
      };
      entry.riders += 1;
      entry.billed = money(entry.billed + line.amount);
      entry.paid = money(entry.paid + line.paid);
      acc.set(line.key, entry);
    }
  }

  const rows = [...acc.values()]
    .sort((a, b) => a.seq - b.seq)
    .map((entry) => ({
      instalment: entry.name,
      dueOn: entry.dueOn,
      riders: entry.riders,
      billed: entry.billed,
      paid: entry.paid,
      due: money(entry.billed - entry.paid),
      rate: share(entry.paid, entry.billed),
    }));

  const billed = money(rows.reduce((sum, row) => sum + (row.billed as number), 0));
  const paid = money(rows.reduce((sum, row) => sum + (row.paid as number), 0));

  const behind = rows.filter((row) => row.dueOn && String(row.dueOn) < base.today && (row.due as number) > 0);

  return {
    columns,
    rows,
    totals: rows.length
      ? {
          instalment: 'Total',
          dueOn: null,
          riders: null,
          billed,
          paid,
          due: money(billed - paid),
          rate: share(paid, billed),
        }
      : undefined,
    notes: behind.length
      ? [
          `${behind.length} instalment${behind.length === 1 ? ' is' : 's are'} past their due date with money still open on them.`,
        ]
      : [],
    summary: [
      { label: 'Instalments', value: String(rows.length), tone: 'blue' },
      { label: 'Billed', value: rupees(billed), tone: 'slate' },
      { label: 'Collected', value: rupees(paid), tone: 'emerald' },
      { label: 'Past due instalments', value: String(behind.length), tone: 'amber' },
    ],
  };
}

/**
 * The stops that cannot raise a fare, and who they strand.
 *
 * The report a school needs BEFORE the other five make sense: a stop priced in
 * the grid but carrying no `fee_type_id` bills nobody, and neither half looks
 * broken from any other screen.
 *
 * Held as a helper rather than inlined into the report because the dashboard
 * asks the same question in one number ("how many stops cannot bill?"), and a
 * second implementation of "cannot bill" would drift from this one the first
 * time either was edited.
 */
interface StopGap {
  stopId: string;
  routeId: string;
  routeName: string;
  stopName: string;
  sequenceNo: number;
  issue: string;
  fix: string;
  /** Riders boarding there, whether or not they are billed anything. */
  riders: number;
}

function stopGaps(base: Base): StopGap[] {
  const routeById = new Map(base.routes.map((route) => [route.id, route]));
  const gaps: StopGap[] = [];

  for (const stop of base.stops) {
    const grid = base.pricing[stop.id] ?? {};
    const priced = Object.values(grid).some((row) =>
      Object.values(row).some((amount) => typeof amount === 'number' && amount > 0),
    );
    const riders = base.riders.filter((rider) => rider.stopId === stop.id);

    let issue: string | null = null;
    let fix = '';

    if (!priced && riders.length > 0) {
      issue = 'No price for any class';
      fix = 'Set prices on the Routes & stops tab';
    } else if (!priced) {
      issue = 'No price for any class';
      fix = 'Price it before anyone is assigned here';
    } else if (!stop.feeTypeId) {
      issue = 'Priced, but no fee head';
      fix = 'Save its prices once — saving attaches the head';
    } else {
      const unbilled = riders.filter((rider) => rider.billed <= 0);
      if (unbilled.length > 0) {
        const classes = [...new Set(unbilled.map((rider) => rider.className ?? 'Class not recorded'))];
        issue = `No price for ${classes.join(', ')}`;
        fix = 'Add those classes to this stop’s grid';
      }
    }

    if (!issue) continue;
    gaps.push({
      stopId: stop.id,
      routeId: stop.routeId,
      routeName: routeById.get(stop.routeId)?.name ?? '—',
      stopName: stop.name,
      sequenceNo: stop.sequenceNo,
      issue,
      fix,
      riders: riders.length,
    });
  }

  return gaps.sort((a, b) => b.riders - a.riders);
}

function gapsReport(base: Base, filters: TransportFeeReportFilters): Body {
  const columns: ReportColumn[] = [
    { key: 'route', label: 'Route' },
    { key: 'stopNo', label: 'Stop No.', format: 'number' },
    { key: 'stop', label: 'Stop' },
    { key: 'issue', label: 'What is wrong' },
    { key: 'riders', label: 'Riders stranded', format: 'number' },
    { key: 'fix', label: 'How to fix it' },
  ];

  const wanted = stopGaps(base).filter((gap) => isAll(filters.route) || gap.routeId === filters.route);
  const stranded = wanted.reduce((sum, gap) => sum + gap.riders, 0);

  const rows: Record<string, ReportCell>[] = wanted.map((gap) => ({
    route: gap.routeName,
    stopNo: gap.sequenceNo,
    stop: gap.stopName,
    issue: gap.issue,
    riders: gap.riders,
    fix: gap.fix,
  }));

  // Riders stopped short of the two rows above: a stop that is fine but whose
  // rider is billed nothing has already been named by the class check.
  const notes = rows.length
    ? [
        'A stop needs both a price for the rider’s class and a fee head before a rupee can be charged. Saving its prices creates the head.',
      ]
    : ['Every stop with a rider on it can raise a fare.'];

  return {
    columns,
    rows,
    notes,
    summary: [
      { label: 'Stops to fix', value: String(rows.length), tone: rows.length ? 'rose' : 'emerald' },
      { label: 'Riders stranded', value: String(stranded), tone: stranded ? 'amber' : 'slate' },
      { label: 'Stops in total', value: String(base.stops.length), tone: 'slate' },
      { label: 'Riders in total', value: String(base.riders.length), tone: 'blue' },
    ],
  };
}

/* -------------------------------------------------------------------------- */
/* Filter options                                                              */
/* -------------------------------------------------------------------------- */

export async function loadTransportFeeReportOptions(): Promise<TransportFeeReportOptions> {
  const session = await requirePage('transport');
  const supabase = await createClient();

  // The report FILTERS, narrowed to the year — 0551. Stops follow their route.
  const yearId = (await getAcademicYear()).selected?.id ?? null;

  const { data: routes } = await inTransportYear(
    supabase.from('transport_routes').select('id, name, code').eq('is_active', true),
    yearId,
  ).order('name');

  const optionRouteIds = (routes ?? []).map((row) => row.id);
  const optionStopQuery = supabase
    .from('transport_stops')
    .select('id, name, route_id')
    .in('route_id', optionRouteIds)
    .eq('is_active', true)
    .order('sequence_no');

  const [{ data: stops }, matrix] = await Promise.all([
    optionRouteIds.length ? optionStopQuery : { data: [] },
    getFeeSchedulesMatrixData(),
  ]);

  void session;

  return {
    routes: (routes ?? []).map((row) => ({ id: row.id, name: row.name, code: row.code })),
    stops: (stops ?? []).map((row) => ({ id: row.id, name: row.name, routeId: row.route_id })),
    classes:
      matrix.ok && matrix.data ? matrix.data.classes.map((cls) => ({ id: cls.id, name: cls.name })) : [],
  };
}

/* -------------------------------------------------------------------------- */
/* The dashboard's reading of the same arithmetic                              */
/* -------------------------------------------------------------------------- */

/**
 * Transport money in the shape a dashboard can draw.
 *
 * Deliberately built on the SAME `loadBase()` the six reports run on, for the
 * reason stated at the top of this file: a dashboard that resolved fares its
 * own way would disagree with the Reports screen the office prints, and the
 * office would have no way to tell which of the two was lying. So this is a
 * summary of the reports, not a second opinion about them.
 */
export interface TransportMoneySnapshot {
  /** Every child with a transport assignment, past or present. */
  riders: number;
  billed: number;
  collected: number;
  outstanding: number;
  /** The part of `outstanding` whose instalment due date has already passed. */
  overdue: number;
  /** Riders carrying anything unpaid. */
  defaulters: number;
  /** Riders who have settled everything charged to them. */
  settled: number;
  /** Riders assigned to a stop that charges them nothing. */
  unbilled: number;
  byRoute: {
    routeId: string;
    route: string;
    riders: number;
    billed: number;
    collected: number;
    outstanding: number;
  }[];
  byInstalment: {
    key: string;
    name: string;
    dueOn: string | null;
    riders: number;
    billed: number;
    collected: number;
    outstanding: number;
    /** Past its due date with money still open on it. */
    behind: boolean;
  }[];
  /** Who owes the most, worst first — the list the office actually rings. */
  topDue: {
    studentId: string;
    name: string;
    className: string | null;
    route: string;
    stop: string;
    due: number;
    overdue: number;
    /** How many instalments of theirs are open. */
    open: number;
  }[];
  /** Stops that cannot raise a fare at all, and the riders they strand. */
  gaps: { stopId: string; route: string; stop: string; issue: string; riders: number }[];
  strandedRiders: number;
}

export async function loadTransportFeeSnapshot(): Promise<TransportMoneySnapshot> {
  const base = await loadBase();

  const billed = money(base.riders.reduce((sum, rider) => sum + rider.billed, 0));
  const collected = money(base.riders.reduce((sum, rider) => sum + rider.paid, 0));
  const overdue = money(base.riders.reduce((sum, rider) => sum + rider.overdue, 0));

  /* ---- By route ---------------------------------------------------------- */

  const byRoute = base.routes
    .map((route) => {
      const riders = base.riders.filter((rider) => rider.routeId === route.id);
      const routeBilled = money(riders.reduce((sum, rider) => sum + rider.billed, 0));
      const routePaid = money(riders.reduce((sum, rider) => sum + rider.paid, 0));
      return {
        routeId: route.id,
        route: route.name,
        riders: riders.length,
        billed: routeBilled,
        collected: routePaid,
        outstanding: money(routeBilled - routePaid),
      };
    })
    .filter((row) => row.riders > 0)
    .sort((a, b) => b.billed - a.billed);

  /* ---- By instalment ----------------------------------------------------- */

  const acc = new Map<
    string,
    { name: string; dueOn: string | null; seq: number; riders: number; billed: number; paid: number }
  >();

  for (const rider of base.riders) {
    for (const line of rider.lines) {
      const entry = acc.get(line.key) ?? {
        name: line.name,
        dueOn: line.dueOn,
        seq: line.seq,
        riders: 0,
        billed: 0,
        paid: 0,
      };
      entry.riders += 1;
      entry.billed = money(entry.billed + line.amount);
      entry.paid = money(entry.paid + line.paid);
      acc.set(line.key, entry);
    }
  }

  const byInstalment = [...acc.entries()]
    .sort((a, b) => a[1].seq - b[1].seq)
    .map(([key, entry]) => {
      const open = money(entry.billed - entry.paid);
      return {
        key,
        name: entry.name,
        dueOn: entry.dueOn,
        riders: entry.riders,
        billed: entry.billed,
        collected: entry.paid,
        outstanding: open,
        behind: open > 0 && !!entry.dueOn && entry.dueOn < base.today,
      };
    });

  /* ---- Who to ring ------------------------------------------------------- */

  const topDue = base.riders
    .filter((rider) => rider.due > 0)
    .sort((a, b) => b.overdue - a.overdue || b.due - a.due)
    .slice(0, 8)
    .map((rider) => ({
      studentId: rider.studentId,
      name: rider.name,
      className: [rider.className, rider.section].filter(Boolean).join(' ') || null,
      route: rider.routeName,
      stop: rider.stopName,
      due: rider.due,
      overdue: rider.overdue,
      open: rider.lines.filter((line) => line.due > 0).length,
    }));

  const gaps = stopGaps(base);

  return {
    riders: base.riders.length,
    billed,
    collected,
    outstanding: money(billed - collected),
    overdue,
    defaulters: base.riders.filter((rider) => rider.due > 0).length,
    settled: base.riders.filter((rider) => rider.billed > 0 && rider.due <= 0).length,
    unbilled: base.riders.filter((rider) => rider.billed <= 0).length,
    byRoute,
    byInstalment,
    topDue,
    gaps: gaps.slice(0, 8).map((gap) => ({
      stopId: gap.stopId,
      route: gap.routeName,
      stop: gap.stopName,
      issue: gap.issue,
      riders: gap.riders,
    })),
    strandedRiders: gaps.reduce((sum, gap) => sum + gap.riders, 0),
  };
}
