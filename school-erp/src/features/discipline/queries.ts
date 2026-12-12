import 'server-only';

import { format, startOfMonth, subMonths } from 'date-fns';

import {
  ACTION_APPROVAL_STATUSES,
  ACTION_TYPES,
  INCIDENT_STATUSES,
  SEVERITIES,
} from '@/features/discipline/schema';
import type { IncidentListRow } from '@/features/discipline/report-shape';
import { fullName } from '@/lib/format';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';
import type { createClient } from '@/lib/supabase/server';
import type {
  DisciplineActionApprovalStatus,
  DisciplineActionType,
  DisciplineIncidentRow,
  DisciplineSeverity,
} from '@/types/database';

export interface IncidentFilterParams {
  status?: string | null;
  severity?: string | null;
  typeId?: string | null;
  className?: string | null;
  section?: string | null;
  from?: string | null;
  to?: string | null;
}

/**
 * Shared by the dashboard's filter bar and the incident list — both scope the
 * same query, so the filtering lives here once rather than twice.
 *
 * Class/section filter first, by way of a student-id lookup: `discipline_incidents`
 * carries no class of its own (a multi-student incident may span several), so
 * "9-A" means "any incident with a 9-A student attached", resolved as a
 * separate query rather than a Supabase embedded select — the hand-maintained
 * database.ts carries no relationship metadata for that (see the front-office
 * visitors list page's own note on why it does the same).
 */
export async function queryFilteredIncidents(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  filters: IncidentFilterParams,
  limit = 500,
): Promise<DisciplineIncidentRow[]> {
  let incidentIdFilter: string[] | null = null;

  if (filters.className || filters.section) {
    let studentQuery = supabase.from('students').select('id').eq('school_id', schoolId);
    if (filters.className) studentQuery = studentQuery.eq('class_name', filters.className);
    if (filters.section) studentQuery = studentQuery.eq('section', filters.section);
    const { data: studentRows } = await studentQuery;
    const studentIds = (studentRows ?? []).map((row) => row.id);

    if (studentIds.length === 0) return [];

    // One row per child per incident, so a class with a busy term multiplies
    // past the thousand-row ceiling — and a truncated list here silently
    // narrows the register to the incidents it happened to see.
    const links = await selectAllIn(
      studentIds,
      (chunk) =>
        supabase
          .from('discipline_incident_students')
          .select('incident_id')
          .in('student_id', chunk),
      { label: 'discipline_incident_students' },
    );
    incidentIdFilter = [...new Set(links.map((link) => link.incident_id))];
    if (incidentIdFilter.length === 0) return [];
  }

  let query = supabase.from('discipline_incidents').select('*').eq('school_id', schoolId);
  if (incidentIdFilter) query = query.in('id', incidentIdFilter);
  if (filters.status && (INCIDENT_STATUSES as readonly string[]).includes(filters.status)) {
    query = query.eq('status', filters.status as (typeof INCIDENT_STATUSES)[number]);
  }
  if (filters.severity && (SEVERITIES as readonly string[]).includes(filters.severity)) {
    query = query.eq('severity', filters.severity as (typeof SEVERITIES)[number]);
  }
  if (filters.typeId) query = query.eq('incident_type_id', filters.typeId);
  if (filters.from) query = query.gte('occurred_at', filters.from);
  if (filters.to) query = query.lte('occurred_at', `${filters.to}T23:59:59`);

  const { data } = await query.order('occurred_at', { ascending: false }).limit(limit);
  return data ?? [];
}

export interface RepeatOffenderRow {
  studentId: string;
  name: string;
  classSection: string;
  total: number;
  minor: number;
  moderate: number;
  major: number;
}

/**
 * Every student with `minCount` or more incidents, ranked by total. Shared by
 * the operational `/discipline/repeat-offenders` list and the
 * `/discipline/reports/repeat-offenders` report — same underlying count, two
 * different framings.
 *
 * Two queries, not an embedded `discipline_incidents!inner(...)` select — see
 * queryFilteredIncidents' note above on why this codebase's hand-maintained
 * database.ts can't carry that relationship metadata.
 */
/** One `discipline_incident_students` row as the repeat-offender tally reads it. */
interface RepeatOffenderLinkRow {
  student_id: string;
  incident_id: string;
  severity_override: string | null;
  student: unknown;
}

/** The same link, as the incident list reads it. */
interface IncidentStudentLinkRow {
  incident_id: string;
  students: unknown;
}

export async function queryRepeatOffenders(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  minCount = 2,
): Promise<RepeatOffenderRow[]> {
  /*
   * Paged: this is a COUNT, over every incident link the school has.
   *
   * The list is "students with two or more incidents, ranked by total", built
   * by tallying these rows per student. PostgREST stops at 1,000 without
   * saying so, so a school with more links than that got a ranking computed
   * from an arbitrary subset — children missing from a list about children who
   * need attention, and totals too low for the ones who remained. A page that
   * reads as "nobody is above the threshold" is the failure mode, and it looks
   * exactly like good news.
   */
  const rows = await selectAll<RepeatOffenderLinkRow>(
    () =>
      supabase
        .from('discipline_incident_students')
        .select('student_id, incident_id, severity_override, student:students(first_name, last_name, class_name, section)')
        .eq('school_id', schoolId),
    { orderBy: 'incident_id', label: 'discipline.offenderLinks' },
  );

  if (rows.length === 0) return [];

  const incidentIds = [...new Set(rows.map((row) => row.incident_id))];
  const incidentRows = await selectAllIn<{ id: string; severity: string }>(
    incidentIds,
    (chunk) => supabase.from('discipline_incidents').select('id, severity').in('id', chunk),
    { orderBy: 'id', label: 'discipline.offenderIncidents' },
  );
  const incidentById = new Map(incidentRows.map((row) => [row.id, row]));

  const byStudent = new Map<string, RepeatOffenderRow>();
  for (const row of rows) {
    const incident = incidentById.get(row.incident_id);
    if (!incident) continue;

    const severity = (row.severity_override ?? incident.severity) as DisciplineSeverity;
    const student = row.student as unknown as
      | { first_name: string | null; last_name: string | null; class_name: string | null; section: string | null }
      | null;

    const existing = byStudent.get(row.student_id) ?? {
      studentId: row.student_id,
      name: fullName(student?.first_name, student?.last_name),
      classSection: `${student?.class_name ?? ''} ${student?.section ?? ''}`.trim() || '—',
      total: 0,
      minor: 0,
      moderate: 0,
      major: 0,
    };

    existing.total += 1;
    existing[severity] += 1;
    byStudent.set(row.student_id, existing);
  }

  return Array.from(byStudent.values())
    .filter((offender) => offender.total >= minCount)
    .sort((a, b) => b.total - a.total);
}

/* -------------------------------------------------------------------------- */
/* The register, assembled                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The incident register as the table renders it — numbers resolved to names.
 *
 * This assembly used to be copy-pasted between `/discipline/incidents` and
 * `/discipline/review`: same four queries, same two lookup maps, same mapping,
 * ninety lines each. They are now one tab apart in the same workspace, and a
 * second copy is a second place for "Reported By" to start saying `System` when
 * the profile lookup is skipped.
 *
 * Three follow-up queries rather than embedded selects, for the reason
 * `queryFilteredIncidents` records above: the hand-maintained `database.ts`
 * carries no relationship metadata for Supabase to join on.
 */
export async function queryIncidentListRows(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  filters: IncidentFilterParams,
  limit = 500,
): Promise<IncidentListRow[]> {
  const incidents = await queryFilteredIncidents(supabase, schoolId, filters, limit);
  return buildIncidentListRows(supabase, schoolId, incidents);
}

/** The same assembly, for a caller that has already fetched (and sliced) the incidents. */
export async function buildIncidentListRows(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  incidents: DisciplineIncidentRow[],
): Promise<IncidentListRow[]> {
  if (incidents.length === 0) return [];

  const incidentIds = incidents.map((incident) => incident.id);
  const reporterIds = [
    ...new Set(incidents.map((incident) => incident.reported_by).filter((id): id is string => Boolean(id))),
  ];

  const [studentLinks, { data: reporters }, { data: typeRows }] = await Promise.all([
    /*
     * The one read here that MULTIPLIES. `incidents` arrives already sliced
     * (500 by default), but an incident can name several students, so five
     * hundred incidents is easily more than a thousand links — and a truncated
     * answer does not shorten the list, it silently drops students off
     * incidents that are still displayed.
     */
    selectAllIn<IncidentStudentLinkRow>(
      incidentIds,
      (chunk) =>
        supabase
          .from('discipline_incident_students')
          .select('incident_id, students(id, first_name, last_name, class_name, section)')
          .in('incident_id', chunk),
      { orderBy: 'incident_id', label: 'discipline.incidentStudents' },
    ),
    reporterIds.length
      ? supabase.from('profiles').select('id, full_name').in('id', reporterIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
    supabase.from('discipline_incident_types').select('id, name').eq('school_id', schoolId),
  ]);

  const studentsByIncident = new Map<string, { name: string; classSection: string }[]>();
  for (const link of studentLinks) {
    const student = link.students as unknown as
      | { first_name: string | null; last_name: string | null; class_name: string | null; section: string | null }
      | null;
    if (!student) continue;

    const list = studentsByIncident.get(link.incident_id) ?? [];
    list.push({
      name: fullName(student.first_name, student.last_name),
      classSection: `${student.class_name ?? ''} ${student.section ?? ''}`.trim() || 'Unknown',
    });
    studentsByIncident.set(link.incident_id, list);
  }

  const reporterById = new Map((reporters ?? []).map((row) => [row.id, row.full_name?.trim() || 'Unknown']));
  const typeById = new Map((typeRows ?? []).map((row) => [row.id, row.name]));

  return incidents.map((incident) => {
    const students = studentsByIncident.get(incident.id) ?? [];
    return {
      id: incident.id,
      incidentNo: incident.incident_no,
      studentNames: students.map((student) => student.name),
      classSection: students[0]?.classSection ?? '—',
      typeName: typeById.get(incident.incident_type_id) ?? 'Unknown',
      severity: incident.severity,
      occurredAt: incident.occurred_at,
      location: incident.location,
      reportedByName: incident.reported_by ? (reporterById.get(incident.reported_by) ?? 'Unknown') : 'System',
      status: incident.status,
    };
  });
}

/** The class list and incident-type list every filter bar in the module needs. */
export async function queryFilterOptions(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
): Promise<{ classes: string[]; incidentTypes: { id: string; name: string }[] }> {
  const [{ data: typeRows }, classRows] = await Promise.all([
    supabase
      .from('discipline_incident_types')
      .select('id, name')
      .eq('school_id', schoolId)
      .eq('is_active', true)
      .order('sort_order'),
    /*
     * The class filter, read off the roll and therefore paged. Unbounded, this
     * built the dropdown from whichever thousand students came back — so a
     * class could be missing from the filter on the screen for finding
     * incidents by class. Measured elsewhere in this plan on a probe school of
     * 1,200: the old read received exactly 1,000 rows and one whole class was
     * absent from the options.
     */
    selectAll<{ class_name: string | null }>(
      () =>
        supabase
          .from('students')
          .select('class_name')
          .eq('school_id', schoolId)
          .not('class_name', 'is', null),
      { orderBy: 'class_name', label: 'discipline.classFilter' },
    ),
  ]);

  return {
    classes: [...new Set(classRows.map((row) => row.class_name).filter((name): name is string => Boolean(name)))].sort(),
    incidentTypes: typeRows ?? [],
  };
}

/* -------------------------------------------------------------------------- */
/* The action log                                                             */
/* -------------------------------------------------------------------------- */

export interface ActionLogFilterParams {
  actionType?: string | null;
  approvalStatus?: string | null;
  from?: string | null;
  to?: string | null;
}

export interface ActionLogRow {
  id: string;
  recordedAt: string;
  incidentId: string;
  incidentNo: string;
  studentName: string;
  classSection: string;
  actionType: DisciplineActionType;
  approvalStatus: DisciplineActionApprovalStatus;
  decisionReason: string | null;
  recordedByName: string;
  approvedByName: string | null;
}

/** Every action recorded against an incident, with its approval outcome. */
export async function queryActionLog(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  filters: ActionLogFilterParams,
  limit = 500,
): Promise<ActionLogRow[]> {
  let query = supabase.from('discipline_incident_actions').select('*').eq('school_id', schoolId);

  if (filters.actionType && (ACTION_TYPES as readonly string[]).includes(filters.actionType)) {
    query = query.eq('action_type', filters.actionType as DisciplineActionType);
  }
  if (filters.approvalStatus && (ACTION_APPROVAL_STATUSES as readonly string[]).includes(filters.approvalStatus)) {
    query = query.eq('approval_status', filters.approvalStatus as DisciplineActionApprovalStatus);
  }
  if (filters.from) query = query.gte('recorded_at', filters.from);
  if (filters.to) query = query.lte('recorded_at', `${filters.to}T23:59:59`);

  const { data: actionRows } = await query.order('recorded_at', { ascending: false }).limit(limit);
  const actions = actionRows ?? [];
  if (actions.length === 0) return [];

  const incidentIds = [...new Set(actions.map((action) => action.incident_id))];
  const studentIds = [...new Set(actions.map((action) => action.student_id))];
  const profileIds = [
    ...new Set(
      actions.flatMap((action) => [action.recorded_by, action.approved_by]).filter((id): id is string => Boolean(id)),
    ),
  ];

  const [{ data: incidentRows }, { data: studentRows }, { data: profileRows }] = await Promise.all([
    supabase.from('discipline_incidents').select('id, incident_no').in('id', incidentIds),
    supabase.from('students').select('id, first_name, last_name, class_name, section').in('id', studentIds),
    profileIds.length
      ? supabase.from('profiles').select('id, full_name').in('id', profileIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
  ]);

  const incidentById = new Map((incidentRows ?? []).map((row) => [row.id, row.incident_no]));
  const studentById = new Map((studentRows ?? []).map((row) => [row.id, row]));
  const profileById = new Map((profileRows ?? []).map((row) => [row.id, row.full_name?.trim() || 'Unknown']));

  return actions.map((action) => {
    const student = studentById.get(action.student_id);
    return {
      id: action.id,
      recordedAt: action.recorded_at,
      incidentId: action.incident_id,
      incidentNo: incidentById.get(action.incident_id) ?? '—',
      studentName: student ? fullName(student.first_name, student.last_name) : '—',
      classSection: student ? `${student.class_name ?? ''} ${student.section ?? ''}`.trim() || '—' : '—',
      actionType: action.action_type,
      approvalStatus: action.approval_status,
      decisionReason: action.decision_reason,
      recordedByName: action.recorded_by ? (profileById.get(action.recorded_by) ?? 'Unknown') : 'System',
      approvedByName: action.approved_by ? (profileById.get(action.approved_by) ?? 'Unknown') : null,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* The trend                                                                  */
/* -------------------------------------------------------------------------- */

export interface TrendSummary {
  months: { key: string; label: string; total: number; minor: number; moderate: number; major: number }[];
  topTypes: { name: string; count: number }[];
  total: number;
  escalations: number;
}

/**
 * Monthly volume over a trailing window, current month inclusive.
 *
 * The buckets are built for every month in the window and then filled, rather
 * than derived from the rows: a month with no incidents has to appear in the
 * chart as an empty column. Deriving the axis from the data silently closes the
 * gap and turns a quiet March into a March that never happened.
 */
export async function queryIncidentTrend(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  monthsBack: number,
): Promise<TrendSummary> {
  const rangeStart = startOfMonth(subMonths(new Date(), monthsBack));

  /**
   * The trend is a COUNT per month, so a truncated read does not shorten the
   * chart — it lowers the bars. Every incident past the thousandth simply did
   * not happen, as far as this summary is concerned, and the months at the far
   * end of the range are the ones that lose them.
   *
   * The type list beside it is the school's catalogue — a few dozen rows — and
   * is left as it is.
   */
  const [incidentRows, { data: typeRows }] = await Promise.all([
    selectAll(
      () =>
        supabase
          .from('discipline_incidents')
          .select('severity, occurred_at, incident_type_id, escalation_triggered')
          .eq('school_id', schoolId)
          .gte('occurred_at', rangeStart.toISOString())
          .order('occurred_at'),
      { label: 'discipline_incidents/trend' },
    ),
    supabase.from('discipline_incident_types').select('id, name').eq('school_id', schoolId),
  ]);

  const rows = incidentRows;
  const typeById = new Map((typeRows ?? []).map((row) => [row.id, row.name]));

  const months: TrendSummary['months'] = [];
  for (let back = monthsBack; back >= 0; back--) {
    const date = startOfMonth(subMonths(new Date(), back));
    months.push({ key: format(date, 'yyyy-MM'), label: format(date, 'MMM yy'), total: 0, minor: 0, moderate: 0, major: 0 });
  }
  const monthByKey = new Map(months.map((month) => [month.key, month]));

  const typeCounts = new Map<string, number>();
  let escalations = 0;

  for (const row of rows) {
    const bucket = monthByKey.get(format(new Date(row.occurred_at), 'yyyy-MM'));
    if (bucket) {
      bucket.total += 1;
      bucket[row.severity as DisciplineSeverity] += 1;
    }
    typeCounts.set(row.incident_type_id, (typeCounts.get(row.incident_type_id) ?? 0) + 1);
    if (row.escalation_triggered) escalations += 1;
  }

  return {
    months,
    topTypes: Array.from(typeCounts.entries())
      .map(([id, count]) => ({ name: typeById.get(id) ?? 'Unknown', count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6),
    total: rows.length,
    escalations,
  };
}
