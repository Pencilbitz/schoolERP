import { createClient } from '@/lib/supabase/server';
import type {
  DisciplineActionApprovalStatus,
  DisciplineActionType,
  DisciplineIncidentRow,
  DisciplineIncidentStatus,
  DisciplineSeverity,
} from '@/types/database';

/**
 * What the discipline overview knows beyond a count of incidents.
 *
 * ── Everything here is derived from the tab's own filtered set ──────────────
 * The overview sits behind the same class, section, status, severity and date
 * filters as the rest of the workspace. So this takes the incidents the panel
 * has already fetched rather than running its own query: filter to 8B and every
 * panel moves together. A module that mixed filtered tiles with school-wide
 * charts would be answering two different questions on one screen without
 * saying which was which, and the reader has no way to tell them apart.
 *
 * The two extra reads it does make — who was named, and what was done — are
 * both keyed on those same incident ids, so they inherit the filter rather than
 * escaping it.
 *
 * ── The confidentiality boundary is not this file's to cross ────────────────
 * Counselling cases (0176) are deliberately absent. A case, its sessions and its
 * follow-ups sit behind a narrower grant than an incident does, and every read
 * of one is written to `discipline_counseling_access_logs`. Summarising them
 * here would either disclose that a child has a case to somebody who may not
 * know, or fill the access log with reads nobody initiated. The one counselling
 * figure is the teacher-visible half — that an incident's reporter recommended
 * it — which lives on the incident row itself.
 *
 * ── A child is not an incident ─────────────────────────────────────────────
 * One incident can name several children, so "incidents" and "children named"
 * are different counts and are never substituted for one another.
 */

export interface RepeatOffender {
  studentId: string;
  name: string;
  incidents: number;
  worst: DisciplineSeverity;
}

export interface DisciplineOverviewAnalytics {
  bySeverity: Partial<Record<DisciplineSeverity, number>>;
  byStatus: Partial<Record<DisciplineIncidentStatus, number>>;
  /** The commonest incident types in the filtered set. */
  byType: { name: string; value: number }[];
  /** Where incidents happen, where a location was recorded. */
  byLocation: { name: string; value: number }[];
  /** Children named in more than one of these incidents, most first. */
  repeats: RepeatOffender[];
  /** Distinct children named across the filtered set. */
  studentsNamed: number;
  /** Actions recorded against these incidents, by kind. */
  actions: Partial<Record<DisciplineActionType, number>>;
  /** Actions on these incidents waiting on a signature. */
  awaitingApproval: number;
  /** Incidents whose reporter recommended counselling. */
  counsellingRecommended: number;
  /** Active incident types configured — without one, nothing can be logged. */
  typesConfigured: number;
}

const SEVERITY_ORDER: DisciplineSeverity[] = ['minor', 'moderate', 'major'];

export async function loadDisciplineOverviewAnalytics(
  incidents: DisciplineIncidentRow[],
): Promise<DisciplineOverviewAnalytics> {
  const supabase = await createClient();

  const bySeverity: Partial<Record<DisciplineSeverity, number>> = {};
  const byStatus: Partial<Record<DisciplineIncidentStatus, number>> = {};
  const typeCounts = new Map<string, number>();
  const locationCounts = new Map<string, number>();

  for (const row of incidents) {
    bySeverity[row.severity] = (bySeverity[row.severity] ?? 0) + 1;
    byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
    const where = row.location?.trim();
    if (where) locationCounts.set(where, (locationCounts.get(where) ?? 0) + 1);
  }

  const ids = incidents.map((row) => row.id);

  const [types, involved, actions] = await Promise.all([
    supabase.from('discipline_incident_types').select('id, name, is_active'),
    ids.length
      ? supabase
          .from('discipline_incident_students')
          .select('incident_id, student_id')
          .in('incident_id', ids.slice(0, 1000))
      : Promise.resolve({ data: [] as { incident_id: string; student_id: string }[] }),
    ids.length
      ? supabase
          .from('discipline_incident_actions')
          .select('incident_id, action_type, approval_status')
          .in('incident_id', ids.slice(0, 1000))
      : Promise.resolve({
          data: [] as {
            incident_id: string;
            action_type: DisciplineActionType;
            approval_status: DisciplineActionApprovalStatus;
          }[],
        }),
  ]);

  const typeName = new Map((types.data ?? []).map((row) => [row.id, row.name]));
  for (const row of incidents) {
    const name = typeName.get(row.incident_type_id) ?? 'Unnamed type';
    typeCounts.set(name, (typeCounts.get(name) ?? 0) + 1);
  }

  const rank = (counts: Map<string, number>, take: number) =>
    [...counts.entries()]
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, take);

  /* ---- Who ---------------------------------------------------------------- */

  const severityOf = new Map(incidents.map((row) => [row.id, row.severity]));

  const perStudent = new Map<string, { incidents: number; worst: DisciplineSeverity }>();
  for (const link of involved.data ?? []) {
    const current = perStudent.get(link.student_id) ?? {
      incidents: 0,
      worst: 'minor' as DisciplineSeverity,
    };
    current.incidents += 1;
    const severity = severityOf.get(link.incident_id) ?? 'minor';
    if (SEVERITY_ORDER.indexOf(severity) > SEVERITY_ORDER.indexOf(current.worst)) {
      current.worst = severity;
    }
    perStudent.set(link.student_id, current);
  }

  const repeatIds = [...perStudent.entries()]
    .filter(([, row]) => row.incidents > 1)
    .sort((a, b) => b[1].incidents - a[1].incidents)
    .slice(0, 8);

  const names = new Map<string, string>();
  if (repeatIds.length > 0) {
    const { data: students } = await supabase
      .from('students')
      .select('id, first_name, last_name')
      .in(
        'id',
        repeatIds.map(([id]) => id),
      );
    for (const student of students ?? []) {
      names.set(student.id, [student.first_name, student.last_name].filter(Boolean).join(' '));
    }
  }

  /* ---- Actions ------------------------------------------------------------ */

  const actionCounts: Partial<Record<DisciplineActionType, number>> = {};
  let awaitingApproval = 0;
  for (const action of actions.data ?? []) {
    actionCounts[action.action_type] = (actionCounts[action.action_type] ?? 0) + 1;
    if (action.approval_status === 'pending') awaitingApproval += 1;
  }

  return {
    bySeverity,
    byStatus,
    byType: rank(typeCounts, 8),
    byLocation: rank(locationCounts, 8),
    repeats: repeatIds.map(([id, row]) => ({
      studentId: id,
      name: names.get(id) ?? 'Student record removed',
      incidents: row.incidents,
      worst: row.worst,
    })),
    studentsNamed: perStudent.size,
    actions: actionCounts,
    awaitingApproval,
    counsellingRecommended: incidents.filter((row) => row.counseling_recommended).length,
    typesConfigured: (types.data ?? []).filter((row) => row.is_active).length,
  };
}
