import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { selectAll } from '@/lib/supabase/select-all';
import { fullName } from '@/lib/format';

/**
 * Read-side helpers for the Health & Medical module (0164).
 *
 * Two-step joins throughout, not embedded selects: `Database['public']['Tables']`
 * declares `Relationships: []` for every table (see `types/database.ts`), so an
 * embedded `select('*, students(...)')` would not type-check. The rest of the
 * codebase (see `app/(dashboard)/health/page.tsx`) resolves a batch of student
 * ids in a second query instead, and these functions do the same.
 */

type Supabase = Awaited<ReturnType<typeof createClient>>;

async function studentsById(supabase: Supabase, ids: string[]) {
  if (ids.length === 0) return new Map<string, { name: string; admission_no: string | null; class_name: string | null }>();
  const { data } = await supabase
    .from('students')
    .select('id, first_name, last_name, admission_no, class_name')
    .in('id', [...new Set(ids)]);

  return new Map(
    (data ?? []).map((row) => [
      row.id,
      { name: fullName(row.first_name, row.last_name), admission_no: row.admission_no, class_name: row.class_name },
    ]),
  );
}

/* -------------------------------------------------------------------------- */
/* Small master lookups, used to populate the student-file dialogs           */
/* -------------------------------------------------------------------------- */

export async function listActiveMedicines(schoolId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from('health_medicines')
    .select('*')
    .eq('school_id', schoolId)
    .eq('is_active', true)
    .order('name');
  return data ?? [];
}

export async function listActiveImmunizationSchedule(schoolId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from('immunization_schedule')
    .select('*')
    .eq('school_id', schoolId)
    .eq('is_active', true)
    .order('sort_order');
  return data ?? [];
}

/* -------------------------------------------------------------------------- */
/* Frequent-Visit Report                                                      */
/*                                                                            */
/* A stored flag would go stale the moment a student stops visiting; a report */
/* over a caller-chosen window answers the same question live. §3.2 of the    */
/* PDF spec.                                                                  */
/* -------------------------------------------------------------------------- */

export interface FrequentVisitor {
  studentId: string;
  studentName: string;
  className: string | null;
  visitCount: number;
  lastVisitedAt: string;
}

export async function getFrequentVisitors(
  schoolId: string,
  { days = 30, minVisits = 3 }: { days?: number; minVisits?: number } = {},
): Promise<FrequentVisitor[]> {
  const supabase = await createClient();
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  // Tallied per child below, so a truncated read does not shorten the list —
  // it under-counts the children on it, and drops the ones whose visits fall
  // past the thousandth row entirely.
  const visits = await selectAll(
    () =>
      supabase
        .from('nurse_visits')
        .select('student_id, visited_at')
        .eq('school_id', schoolId)
        .gte('visited_at', since),
    { label: 'nurse_visits/frequent' },
  );

  const counts = new Map<string, { count: number; last: string }>();
  for (const visit of visits) {
    const existing = counts.get(visit.student_id);
    if (existing) {
      existing.count += 1;
      if (visit.visited_at > existing.last) existing.last = visit.visited_at;
    } else {
      counts.set(visit.student_id, { count: 1, last: visit.visited_at });
    }
  }

  const frequent = [...counts.entries()].filter(([, v]) => v.count >= minVisits);
  const students = await studentsById(supabase, frequent.map(([id]) => id));

  return frequent
    .map(([studentId, v]) => {
      const student = students.get(studentId);
      return {
        studentId,
        studentName: student?.name ?? 'Student record',
        className: student?.class_name ?? null,
        visitCount: v.count,
        lastVisitedAt: v.last,
      };
    })
    .sort((a, b) => b.visitCount - a.visitCount);
}

/* -------------------------------------------------------------------------- */
/* Immunization Due Report                                                    */
/* -------------------------------------------------------------------------- */

export interface ImmunizationDueRow {
  id: string;
  studentId: string;
  studentName: string;
  className: string | null;
  vaccineName: string;
  nextDueDate: string;
  isOverdue: boolean;
}

export async function getImmunizationDue(
  schoolId: string,
  { withinDays = 60 }: { withinDays?: number } = {},
): Promise<ImmunizationDueRow[]> {
  const supabase = await createClient();
  const today = new Date().toISOString().slice(0, 10);
  const horizon = new Date(Date.now() + withinDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const { data: due } = await supabase
    .from('student_immunizations')
    .select('id, student_id, vaccine_name, next_due_date')
    .eq('school_id', schoolId)
    .not('next_due_date', 'is', null)
    .lte('next_due_date', horizon)
    .order('next_due_date', { ascending: true });

  const rows = due ?? [];
  const students = await studentsById(supabase, rows.map((r) => r.student_id));

  return rows.map((row) => {
    const student = students.get(row.student_id);
    return {
      id: row.id,
      studentId: row.student_id,
      studentName: student?.name ?? 'Student record',
      className: student?.class_name ?? null,
      vaccineName: row.vaccine_name,
      nextDueDate: row.next_due_date as string,
      isOverdue: (row.next_due_date as string) < today,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Medicine Stock Usage Report                                                */
/* -------------------------------------------------------------------------- */

export interface MedicineUsageRow {
  medicineId: string;
  name: string;
  unit: string | null;
  stockQty: number;
  reorderLevel: number;
  quantityUsed: number;
  lowStock: boolean;
}

export async function getMedicineStockUsage(
  schoolId: string,
  { from, to }: { from?: string; to?: string } = {},
): Promise<MedicineUsageRow[]> {
  const supabase = await createClient();

  const { data: medicines } = await supabase
    .from('health_medicines')
    .select('id, name, unit, stock_qty, reorder_level')
    .eq('school_id', schoolId)
    .order('name', { ascending: true });

  let usageQuery = supabase
    .from('nurse_visit_medicines')
    .select('medicine_id, quantity, created_at')
    .eq('school_id', schoolId);
  if (from) usageQuery = usageQuery.gte('created_at', from);
  if (to) usageQuery = usageQuery.lte('created_at', to);
  const { data: usage } = await usageQuery;

  const usedByMedicine = new Map<string, number>();
  for (const row of usage ?? []) {
    usedByMedicine.set(row.medicine_id, (usedByMedicine.get(row.medicine_id) ?? 0) + row.quantity);
  }

  return (medicines ?? []).map((medicine) => ({
    medicineId: medicine.id,
    name: medicine.name,
    unit: medicine.unit,
    stockQty: medicine.stock_qty,
    reorderLevel: medicine.reorder_level,
    quantityUsed: usedByMedicine.get(medicine.id) ?? 0,
    lowStock: medicine.stock_qty <= medicine.reorder_level,
  }));
}

/* -------------------------------------------------------------------------- */
/* Growth Trend Report                                                        */
/*                                                                            */
/* No age/sex BMI-percentile flag — see health-panel.tsx and 0164's header:   */
/* this product does not carry pediatric growth charts, so "outlier" means a  */
/* pattern in the child's OWN history (no change in 12+ months, or a sharp    */
/* drop since the last checkup), never an absolute clinical threshold.        */
/* -------------------------------------------------------------------------- */

export interface GrowthOutlierRow {
  studentId: string;
  studentName: string;
  className: string | null;
  lastCheckedOn: string;
  flag: 'no_change_12mo' | 'weight_drop';
  detail: string;
}

export async function getGrowthOutliers(schoolId: string): Promise<GrowthOutlierRow[]> {
  const supabase = await createClient();

  /**
   * The whole school's checkup history, with no date bound at all — one row
   * per child per checkup. Twenty-five thousand children checked twice a year
   * is fifty thousand rows, of which a thousand arrived, so the growth chart
   * existed for about two per cent of the school and was simply blank for the
   * rest.
   */
  const checkups = await selectAll(
    () =>
      supabase
        .from('student_health_checkups')
        .select('student_id, checked_on, height_cm, weight_kg')
        .eq('school_id', schoolId)
        .order('checked_on', { ascending: true }),
    { label: 'student_health_checkups/growth' },
  );

  const byStudent = new Map<string, { checked_on: string; height_cm: number | null; weight_kg: number | null }[]>();
  for (const row of checkups) {
    const list = byStudent.get(row.student_id) ?? [];
    list.push(row);
    byStudent.set(row.student_id, list);
  }

  const outliers: { studentId: string; lastCheckedOn: string; flag: GrowthOutlierRow['flag']; detail: string }[] = [];
  const oneYearAgo = Date.now() - 365 * 24 * 60 * 60 * 1000;

  for (const [studentId, rows] of byStudent) {
    if (rows.length < 2) continue;
    const latest = rows[rows.length - 1];
    const previous = rows[rows.length - 2];

    if (new Date(previous.checked_on).getTime() < oneYearAgo) {
      if (
        latest.height_cm != null &&
        previous.height_cm != null &&
        Math.abs(latest.height_cm - previous.height_cm) < 0.5
      ) {
        outliers.push({
          studentId,
          lastCheckedOn: latest.checked_on,
          flag: 'no_change_12mo',
          detail: 'No recorded change in height across the last two checkups, more than a year apart.',
        });
        continue;
      }
    }

    if (latest.weight_kg != null && previous.weight_kg != null && previous.weight_kg > 0) {
      const drop = (previous.weight_kg - latest.weight_kg) / previous.weight_kg;
      if (drop >= 0.15) {
        outliers.push({
          studentId,
          lastCheckedOn: latest.checked_on,
          flag: 'weight_drop',
          detail: `Weight dropped ${(drop * 100).toFixed(0)}% since the last checkup (${previous.weight_kg}kg → ${latest.weight_kg}kg).`,
        });
      }
    }
  }

  const students = await studentsById(supabase, outliers.map((o) => o.studentId));

  return outliers.map((o) => {
    const student = students.get(o.studentId);
    return {
      studentId: o.studentId,
      studentName: student?.name ?? 'Student record',
      className: student?.class_name ?? null,
      lastCheckedOn: o.lastCheckedOn,
      flag: o.flag,
      detail: o.detail,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Parent Notification Log                                                    */
/*                                                                            */
/* `message_log` (0051) already records every send attempt with entity       */
/* linkage; this just filters it to incidents rather than adding a second    */
/* ledger. See `lib/messaging/send.ts`.                                      */
/* -------------------------------------------------------------------------- */

export interface IncidentNotificationRow {
  id: string;
  incidentId: string;
  studentName: string;
  channel: string;
  status: string;
  sentAt: string;
  ackAt: string | null;
  ackNote: string | null;
}

export async function getIncidentNotificationLog(schoolId: string): Promise<IncidentNotificationRow[]> {
  const supabase = await createClient();

  const { data: logs } = await supabase
    .from('message_log')
    .select('id, entity_id, channel, status, created_at')
    .eq('school_id', schoolId)
    .eq('entity_type', 'student_incidents')
    .order('created_at', { ascending: false })
    .limit(200);

  const rows = logs ?? [];
  const incidentIds = [...new Set(rows.map((r) => r.entity_id).filter((id): id is string => !!id))];

  const { data: incidents } = incidentIds.length
    ? await supabase
        .from('student_incidents')
        .select('id, student_id, parent_ack_at, parent_ack_note')
        .in('id', incidentIds)
    : { data: [] };

  const incidentById = new Map((incidents ?? []).map((row) => [row.id, row]));
  const students = await studentsById(supabase, (incidents ?? []).map((row) => row.student_id));

  return rows
    .filter((row) => row.entity_id)
    .map((row) => {
      const incident = incidentById.get(row.entity_id as string);
      const student = incident ? students.get(incident.student_id) : undefined;
      return {
        id: row.id,
        incidentId: row.entity_id as string,
        studentName: student?.name ?? 'Student record',
        channel: row.channel,
        status: row.status,
        sentAt: row.created_at,
        ackAt: incident?.parent_ack_at ?? null,
        ackNote: incident?.parent_ack_note ?? null,
      };
    });
}
