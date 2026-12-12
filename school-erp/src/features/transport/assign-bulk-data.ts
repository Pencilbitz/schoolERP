import 'server-only';

import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { getClassRanks } from '@/lib/students/class-ranks';
import { applyStudentOrder, sortStudents } from '@/lib/students/order';
import { createClient } from '@/lib/supabase/server';
import type { StopInstallmentPricing } from './fee-reallocation';
import { inTransportYear } from './year-scope';
import {
  MAX_ASSIGN_ROWS,
  type AssignWorkspace,
  type LiveRide,
  type SheetSchedule,
  type SheetStudent,
  type TransportDirection,
} from './assign-sheet';

/**
 * Everything a transport assignment sheet is judged against, read once.
 *
 * ── Why the workspace is built here and shared by all three ends ───────────
 * The template, the upload preview and the apply must judge a row against the
 * same routes, the same stops and the same roll. Three loaders would be three
 * chances to disagree, and the way that disagreement surfaces is a preview
 * that passes a file the server then refuses — after the clerk has left.
 *
 * ── Why the roll is loaded two different ways ──────────────────────────────
 * A template wants a SCOPE: every child of a class, in roll order, whether or
 * not they ride. An upload wants the OPPOSITE: only the children the file
 * actually names, because a file for eleven children must not drag six hundred
 * rows into a request to be validated against. Same workspace shape, two
 * queries, and a child the file names who is not on the roll is simply absent
 * — which is exactly how `readAssignGrid` reports them.
 *
 * ── Why `live` holds every open ride and not just one ──────────────────────
 * `transport_assignments` allows one live row per direction, so a child can
 * have a pick-up row and a drop row at once. A change has to close all of
 * them, or the insert dies on the partial unique index halfway through a
 * batch — which is the failure the old importer produced under the honest
 * name "some students already have active transport assignments".
 */

export type AssignScope =
  | { kind: 'roll'; className: string | null; section: string | null; unassignedOnly: boolean }
  | { kind: 'keys'; studentIds: string[]; admissionNos: string[] };

/** A ride is live if it has not been closed, or closes on a day still to come. */
interface LiveRow {
  id: string;
  student_id: string;
  stop_id: string;
  direction: TransportDirection;
  starts_on: string;
  ends_on: string | null;
  fee_schedule_id: string | null;
  fee_effective_installment_id: string | null;
}

export async function loadAssignWorkspace(scope: AssignScope): Promise<AssignWorkspace> {
  const session = await requirePage('transport');
  const supabase = await createClient();
  const today = schoolToday();

  // This year's routes, and only their stops — 0551. A bulk sheet offering last
  // year's stops would put this year's children on a bus that is not running.
  const bulkYearId = (await getAcademicYear()).selected?.id ?? null;

  const { data: routeRows } = await inTransportYear(
    supabase.from('transport_routes').select('id, name, code').eq('is_active', true),
    bulkYearId,
  ).order('name');

  const bulkRouteIds = (routeRows ?? []).map((row) => row.id);
  const bulkStopQuery = supabase
    .from('transport_stops')
    .select('id, route_id, name, sequence_no, pickup_time, drop_time')
    .in('route_id', bulkRouteIds)
    .eq('is_active', true)
    .order('sequence_no');

  const [{ data: stopRows }, { data: settingsRow }, schedules] =
    await Promise.all([
      bulkRouteIds.length ? bulkStopQuery : { data: [] },
      supabase
        .from('school_settings')
        .select('features')
        .eq('school_id', session.schoolId)
        .maybeSingle(),
      loadSchedules(supabase, session.schoolId),
    ]);

  const students = await loadStudents(supabase, scope);

  const live: Record<string, LiveRide[]> = {};
  if (students.length > 0) {
    const { data: rides } = await supabase
      .from('transport_assignments')
      .select(
        'id, student_id, stop_id, direction, starts_on, ends_on, fee_schedule_id, fee_effective_installment_id',
      )
      .in(
        'student_id',
        students.map((student) => student.id),
      )
      /*
       * Strictly after today, not on it. An assignment's `ends_on` is the day
       * the NEXT one starts — the two runs of instalments meet there rather
       * than overlapping — so a row ending today is a row that is over. Read
       * as `gte`, a child moved this morning came back with both stops live,
       * and the sheet printed yesterday's.
       */
      .or(`ends_on.is.null,ends_on.gt.${today}`)
      .order('starts_on', { ascending: false });

    for (const row of (rides ?? []) as LiveRow[]) {
      (live[row.student_id] ??= []).push({
        id: row.id,
        stopId: row.stop_id,
        direction: row.direction,
        startsOn: row.starts_on,
        endsOn: row.ends_on,
        scheduleId: row.fee_schedule_id,
        instalmentId: row.fee_effective_installment_id,
      });
    }
  }

  const features = (settingsRow?.features as Record<string, unknown>) || {};

  return {
    routes: (routeRows ?? []).map((row) => ({ id: row.id, name: row.name, code: row.code })),
    stops: (stopRows ?? []).map((row) => ({
      id: row.id,
      routeId: row.route_id,
      name: row.name,
      sequenceNo: row.sequence_no,
      pickupTime: row.pickup_time,
      dropTime: row.drop_time,
    })),
    schedules,
    students,
    live,
    pricing: (features.stop_installment_pricing as StopInstallmentPricing) || {},
    today,
    schoolName: session.school?.name ?? 'this school',
    scopeLabel: describeScope(scope, students.length),
  };
}

/**
 * The school's fee schedules, read straight rather than through the matrix.
 *
 * `getFeeSchedulesMatrixData` used to invent `inst-…-1` captions for a school
 * that had mapped none; it no longer does, but an assignment stores an
 * instalment ID as a foreign key, so this keeps its own direct read of the real
 * instalments rather than depend on that.
 */
async function loadSchedules(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
): Promise<SheetSchedule[]> {
  const { data: scheduleRows } = await supabase
    .from('fee_schedules')
    .select('id, name')
    .eq('school_id', schoolId)
    .eq('is_active', true)
    .order('created_at', { ascending: true });

  const ids = (scheduleRows ?? []).map((row) => row.id);
  if (ids.length === 0) return [];

  const { data: instalmentRows } = await supabase
    .from('fee_schedule_installments')
    .select('id, schedule_id, name, seq, due_start_date, due_end_date')
    .in('schedule_id', ids)
    .order('seq', { ascending: true });

  return (scheduleRows ?? []).map((schedule) => ({
    id: schedule.id,
    name: schedule.name,
    installments: (instalmentRows ?? [])
      .filter((inst) => inst.schedule_id === schedule.id)
      .map((inst) => ({
        id: inst.id,
        name: inst.name,
        seq: inst.seq,
        dueStartDate: inst.due_start_date,
        dueEndDate: inst.due_end_date,
      })),
  }));
}

async function loadStudents(
  supabase: Awaited<ReturnType<typeof createClient>>,
  scope: AssignScope,
): Promise<SheetStudent[]> {
  const year = await getAcademicYear();

  let query = supabase
    .from('students')
    .select('id, admission_no, first_name, last_name, class_id, class_name, section, roll_no')
    /*
     * Active only. A row for a child who has left is reported as unmatched
     * rather than quietly given a seat on a bus — the same rule the importer
     * this replaces got right and the only one it did.
     */
    .eq('status', 'active');

  if (year.selected) query = query.eq('academic_session_id', year.selected.id);

  if (scope.kind === 'keys') {
    const ids = scope.studentIds.filter(Boolean).slice(0, MAX_ASSIGN_ROWS);
    const admissions = scope.admissionNos.filter(Boolean).slice(0, MAX_ASSIGN_ROWS);
    if (ids.length === 0 && admissions.length === 0) return [];

    /*
     * One `or` rather than two round trips, and both keys because a file may
     * carry the hidden id, the admission number, or a mix of the two once
     * somebody has pasted a few rows in by hand.
     */
    const clauses = [
      ids.length > 0 ? `id.in.(${ids.join(',')})` : null,
      admissions.length > 0
        ? `admission_no.in.(${admissions.map((value) => `"${value.replace(/"/g, '')}"`).join(',')})`
        : null,
    ].filter(Boolean) as string[];

    query = query.or(clauses.join(','));
  } else {
    if (scope.className) query = query.eq('class_name', scope.className);
    if (scope.section) query = query.eq('section', scope.section);
  }

  const { data } = await applyStudentOrder(query).limit(MAX_ASSIGN_ROWS);
  const ordered = sortStudents(data ?? [], await getClassRanks());

  const students: SheetStudent[] = ordered.map((row) => ({
    id: row.id,
    admissionNo: row.admission_no,
    name: [row.first_name, row.last_name].filter(Boolean).join(' ').trim(),
    classId: row.class_id,
    className: row.class_name,
    sectionName: row.section,
  }));

  if (scope.kind === 'roll' && scope.unassignedOnly) {
    return await withoutRiders(supabase, students);
  }

  return students;
}

/** The children still waiting for a seat — the usual reason to open this sheet. */
async function withoutRiders(
  supabase: Awaited<ReturnType<typeof createClient>>,
  students: SheetStudent[],
): Promise<SheetStudent[]> {
  if (students.length === 0) return students;

  const { data } = await supabase
    .from('transport_assignments')
    .select('student_id')
    .is('ends_on', null)
    .in(
      'student_id',
      students.map((student) => student.id),
    );

  const riding = new Set((data ?? []).map((row) => row.student_id));
  return students.filter((student) => !riding.has(student.id));
}

function describeScope(scope: AssignScope, count: number): string {
  if (scope.kind === 'keys') return `${count} children named in the file`;

  const where = scope.className
    ? `${scope.className}${scope.section ? ` · ${scope.section}` : ''}`
    : 'every class';

  return scope.unassignedOnly ? `${where}, not yet on a bus` : where;
}

/**
 * Today, in the school's own timezone.
 *
 * Never `toISOString().slice(0, 10)` — IST makes local midnight serialise to
 * yesterday, and a service that starts a day early is a fare somebody disputes.
 */
export function schoolToday(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
