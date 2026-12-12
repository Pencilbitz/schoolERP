import 'server-only';

import { fullName } from '@/lib/format';
import type { createClient } from '@/lib/supabase/server';

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

/** One employee, and the person they report to. */
export interface ReportingPerson {
  id: string;
  name: string;
  employeeNo: string | null;
  departmentId: string | null;
  department: string | null;
  designation: string | null;
  headId: string | null;
  headName: string | null;
  headEmployeeNo: string | null;
  /**
   * Their manager has left. The column still points at a staff row, so nothing
   * looks broken until a leave request goes to somebody who no longer opens the
   * app — which is the whole reason this is surfaced as its own state rather
   * than folded into "mapped".
   */
  headInactive: boolean;
  /** Active employees who report to THIS person directly. */
  directReports: number;
  /**
   * They are in a reporting loop — A reports to B who reports back to A. The
   * not-self constraint in 0092 stops the one-step version; nothing in the
   * database stops the two-step one, and an approval chain that walks upward
   * through it never terminates.
   */
  inLoop: boolean;
}

export interface ReportingDepartment {
  id: string;
  name: string;
  /** Active staff in it — the number the department-wide button acts on. */
  headcount: number;
  mapped: number;
  headStaffId: string | null;
  headName: string | null;
}

export interface ReportingRoster {
  people: ReportingPerson[];
  departments: ReportingDepartment[];
  designations: string[];
  /** Everyone eligible to BE a manager: active staff, name and number only. */
  managers: { id: string; name: string; employeeNo: string | null; department: string | null }[];
}

/** How far up a chain we will walk before calling it a loop. */
const MAX_DEPTH = 50;

/**
 * Every active employee, the manager they report to, and the shape that makes.
 *
 * Read in two queries — staff and departments — rather than one embedded
 * select, because the interesting facts here are all *derived from the whole
 * set*: how many people report to somebody, whether a chain closes on itself,
 * whether a manager is still employed. None of those can be answered a row at
 * a time, and PostgREST cannot answer them at all.
 *
 * Staff are fetched WITHOUT the active filter and then split. A manager who has
 * left is still the value in `reporting_head_id`, so their name has to be
 * resolvable to say so; filtering them out in SQL would render the column blank
 * and quietly turn "their manager has left" into "not mapped".
 */
export async function getReportingRoster(supabase: SupabaseClient): Promise<ReportingRoster> {
  const [{ data: staffRows }, { data: departmentRows }] = await Promise.all([
    supabase
      .from('staff')
      .select(
        'id, first_name, last_name, employee_no, department_id, department, designation, status, reporting_head_id',
      )
      .order('first_name'),
    supabase.from('departments').select('id, name, head_staff_id').order('name'),
  ]);

  const all = staffRows ?? [];
  const byId = new Map(all.map((row) => [row.id, row]));
  const active = all.filter((row) => row.status === 'active');

  // Direct reports are counted over ACTIVE staff only: a manager whose whole
  // team has left has no team, and a page that says otherwise is arguing with
  // the list printed underneath it.
  const reportCounts = new Map<string, number>();
  for (const row of active) {
    if (!row.reporting_head_id) continue;
    reportCounts.set(row.reporting_head_id, (reportCounts.get(row.reporting_head_id) ?? 0) + 1);
  }

  const inLoop = findLoops(all.map((row) => [row.id, row.reporting_head_id] as const));

  const people: ReportingPerson[] = active.map((row) => {
    const head = row.reporting_head_id ? byId.get(row.reporting_head_id) : undefined;
    return {
      id: row.id,
      name: fullName(row.first_name, row.last_name),
      employeeNo: row.employee_no,
      departmentId: row.department_id,
      department: row.department,
      designation: row.designation,
      headId: row.reporting_head_id,
      // A head id pointing at nothing survives only a hand-edited database —
      // the foreign key sets it null on delete — but it is one `?? null` away
      // from being a crash, so it is named rather than assumed impossible.
      headName: head ? fullName(head.first_name, head.last_name) : row.reporting_head_id ? 'Unknown' : null,
      headEmployeeNo: head?.employee_no ?? null,
      headInactive: Boolean(head && head.status !== 'active'),
      directReports: reportCounts.get(row.id) ?? 0,
      inLoop: inLoop.has(row.id),
    };
  });

  const departmentHeadName = (id: string | null) => {
    if (!id) return null;
    const head = byId.get(id);
    return head ? fullName(head.first_name, head.last_name) : null;
  };

  const departments: ReportingDepartment[] = (departmentRows ?? []).map((row) => {
    const members = people.filter((person) => person.departmentId === row.id);
    return {
      id: row.id,
      name: row.name,
      headcount: members.length,
      mapped: members.filter((person) => person.headId).length,
      headStaffId: row.head_staff_id,
      headName: departmentHeadName(row.head_staff_id),
    };
  });

  return {
    people,
    // Every department is listed, empty ones included: this screen is where a
    // school notices that a department has nobody in it yet.
    departments,
    designations: [...new Set(people.map((row) => row.designation).filter(Boolean) as string[])].sort(
      (a, b) => a.localeCompare(b),
    ),
    managers: active.map((row) => ({
      id: row.id,
      name: fullName(row.first_name, row.last_name),
      employeeNo: row.employee_no,
      department: row.department,
    })),
  };
}

/**
 * The ids that sit on a reporting cycle.
 *
 * Walks upward from every node, keeping the path taken. Re-meeting a node
 * already on the CURRENT path is a loop, and everything from that node onward
 * is on it; re-meeting a node settled by an earlier walk is just a shared
 * manager and stops the walk. `MAX_DEPTH` is the belt-and-braces guard for a
 * chain long enough that following it is pointless either way.
 */
function findLoops(edges: (readonly [string, string | null])[]): Set<string> {
  const head = new Map(edges);
  const loop = new Set<string>();
  const settled = new Set<string>();

  for (const [start] of edges) {
    if (settled.has(start)) continue;

    const path: string[] = [];
    const onPath = new Map<string, number>();
    let cursor: string | null = start;

    while (cursor && !settled.has(cursor) && path.length < MAX_DEPTH) {
      const seenAt = onPath.get(cursor);
      if (seenAt !== undefined) {
        for (const id of path.slice(seenAt)) loop.add(id);
        break;
      }
      onPath.set(cursor, path.length);
      path.push(cursor);
      cursor = head.get(cursor) ?? null;
    }

    for (const id of path) settled.add(id);
  }

  return loop;
}
