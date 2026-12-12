'use server';

import { revalidatePath } from 'next/cache';

import { guardedAction, type ActionResult } from '@/lib/actions/result';
import { createClient } from '@/lib/supabase/server';
import { fullName } from '@/lib/format';
import {
  departmentHeadsSchema,
  departmentReportingSchema,
  importReportingSchema,
  setReportingManagerSchema,
  wouldLoop,
} from '@/features/staff/reporting/schema';

/**
 * Writing the reporting line.
 *
 * `staff.reporting_head_id` is one nullable column, so every route in here —
 * one person, a ticked selection, a department, a file — ends at the same
 * UPDATE. What differs is only how the list of people is arrived at, and that
 * is the whole argument for keeping them in one module: the refusals that
 * matter (a loop, a manager who has left, somebody reporting to themselves) are
 * written once and every route gets them.
 */

const PATHS = [
  '/settings/staff-reporting-manager',
  '/staff',
  '/staff/leave',
  '/settings/leave',
  '/dashboard',
];

function refresh() {
  for (const path of PATHS) revalidatePath(path);
}

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

/** A row the write deliberately left alone, and why. */
export interface ReportingIssue {
  name: string;
  reason: string;
}

interface StaffLite {
  id: string;
  first_name: string;
  last_name: string | null;
  employee_no: string | null;
  status: string;
  reporting_head_id: string | null;
}

/** Everybody, once, for the checks below. Small per school and needed whole. */
async function loadStaff(supabase: SupabaseClient): Promise<StaffLite[]> {
  const { data, error } = await supabase
    .from('staff')
    .select('id, first_name, last_name, employee_no, status, reporting_head_id');
  if (error) throw error;
  return (data ?? []) as StaffLite[];
}

/**
 * Point `ids` at `headId` — or at nobody, when it is null.
 *
 * The cycle map is updated as each id is ACCEPTED, not after the loop: mapping
 * two people onto a manager who currently reports to one of them is a single
 * click away, and a check that reads only the pre-write state would let the
 * second half of that pair close the circle. Refused rows are named and the
 * rest still go through — an import that stops dead on row 12 of 300 is a worse
 * answer than one that says which row it could not take.
 */
async function applyManager(
  supabase: SupabaseClient,
  staff: StaffLite[],
  ids: string[],
  headId: string | null,
): Promise<{ updated: number; unchanged: number; issues: ReportingIssue[] }> {
  const byId = new Map(staff.map((row) => [row.id, row]));
  const name = (id: string) => {
    const row = byId.get(id);
    return row ? fullName(row.first_name, row.last_name) : 'Unknown employee';
  };

  if (headId) {
    const head = byId.get(headId);
    if (!head) throw new Error('That manager is not a member of staff at this school.');
    if (head.status !== 'active') {
      throw new Error(`${fullName(head.first_name, head.last_name)} is not active, so nobody can report to them.`);
    }
  }

  const heads = new Map(staff.map((row) => [row.id, row.reporting_head_id]));
  const issues: ReportingIssue[] = [];
  const accepted: string[] = [];
  let unchanged = 0;

  for (const id of ids) {
    const person = byId.get(id);
    if (!person) {
      issues.push({ name: 'Unknown employee', reason: 'No longer on the staff list' });
      continue;
    }
    if (person.status !== 'active') {
      issues.push({ name: name(id), reason: 'Not an active employee' });
      continue;
    }
    // Already exactly this. Counted rather than written, so the message can say
    // "12 changed, 30 already were" instead of claiming 42 edits nobody made.
    if ((person.reporting_head_id ?? null) === headId) {
      unchanged += 1;
      continue;
    }
    if (headId && id === headId) {
      issues.push({ name: name(id), reason: 'Cannot report to themselves' });
      continue;
    }
    if (headId && wouldLoop(heads, id, headId)) {
      issues.push({ name: name(id), reason: `${name(headId)} already reports up to them` });
      continue;
    }

    heads.set(id, headId);
    accepted.push(id);
  }

  if (accepted.length > 0) {
    // Chunked because the ids travel in the URL of a PostgREST request, and a
    // whole school in one `in.()` list is how that request stops being sent.
    for (let at = 0; at < accepted.length; at += 200) {
      const { error } = await supabase
        .from('staff')
        .update({ reporting_head_id: headId })
        .in('id', accepted.slice(at, at + 200));
      if (error) throw error;
    }
  }

  return { updated: accepted.length, unchanged, issues };
}

export interface ReportingWriteResult {
  updated: number;
  unchanged: number;
  issues: ReportingIssue[];
}

/**
 * One person, a ticked selection, or an unmapping — the same call.
 *
 * An omitted or empty `head_id` clears the column: "reports to nobody" is a
 * real answer for a principal, and the screen needs a way to say it that is not
 * a second action.
 */
export async function setReportingManager(input: unknown): Promise<ActionResult<ReportingWriteResult>> {
  return guardedAction('staff', setReportingManagerSchema, input, async (values) => {
    const supabase = await createClient();
    const staff = await loadStaff(supabase);

    const result = await applyManager(supabase, staff, values.staff_ids, values.head_id || null);

    // Nothing landed and something was refused: that is a failure to report,
    // not a silent zero on a screen that looks like it saved.
    if (result.updated === 0 && result.unchanged === 0 && result.issues.length > 0) {
      throw new Error(result.issues[0].reason);
    }

    refresh();
    return result;
  });
}

/**
 * Everybody in one department, onto one manager.
 *
 * The department's own head is the obvious choice and the dialog offers it
 * pre-selected, but it is not forced: a school that runs a department through a
 * coordinator rather than its head needs to be able to say so.
 */
export async function assignReportingManagerByDepartment(
  input: unknown,
): Promise<ActionResult<ReportingWriteResult & { skipped: number }>> {
  return guardedAction('staff', departmentReportingSchema, input, async (values) => {
    const supabase = await createClient();

    const { data: members, error } = await supabase
      .from('staff')
      .select('id, reporting_head_id')
      .eq('status', 'active')
      .eq('department_id', values.department_id);
    if (error) throw error;

    const all = members ?? [];
    if (all.length === 0) throw new Error('Nobody active is in that department.');

    const targets = values.only_unmapped ? all.filter((row) => !row.reporting_head_id) : all;
    if (targets.length === 0) {
      return { updated: 0, unchanged: 0, issues: [], skipped: all.length };
    }

    const staff = await loadStaff(supabase);
    const result = await applyManager(
      supabase,
      staff,
      targets.map((row) => row.id),
      values.head_id || null,
    );

    refresh();
    return { ...result, skipped: all.length - targets.length };
  });
}

/**
 * Every department's staff onto that department's own head, school-wide.
 *
 * The one-click answer for a school switching this on for the first time, and
 * the reason `only_unmapped` defaults to true: run a second time after hiring,
 * it fills the new joiners in and leaves every deliberate exception standing.
 * A department with no head set is skipped rather than guessed at.
 */
export async function applyDepartmentHeadsAsManagers(
  input: unknown,
): Promise<ActionResult<ReportingWriteResult & { departments: number }>> {
  return guardedAction('staff', departmentHeadsSchema, input, async (values) => {
    const supabase = await createClient();

    const [{ data: departments, error: deptError }, staff] = await Promise.all([
      supabase.from('departments').select('id, name, head_staff_id').not('head_staff_id', 'is', null),
      loadStaff(supabase),
    ]);
    if (deptError) throw deptError;

    const withHead = departments ?? [];
    if (withHead.length === 0) {
      throw new Error('No department has a head yet — set one under Departments & Designations.');
    }

    const { data: members, error } = await supabase
      .from('staff')
      .select('id, department_id, reporting_head_id')
      .eq('status', 'active')
      .in('department_id', withHead.map((row) => row.id));
    if (error) throw error;

    const totals: ReportingWriteResult = { updated: 0, unchanged: 0, issues: [] };
    let touchedDepartments = 0;

    for (const department of withHead) {
      const headId = department.head_staff_id as string;
      const targets = (members ?? [])
        .filter((row) => row.department_id === department.id)
        // The head does not report to themselves, and `applyManager` would only
        // refuse them one by one — filtering here keeps that out of the issue
        // list, where it would read as a fault rather than the obvious.
        .filter((row) => row.id !== headId)
        .filter((row) => (values.only_unmapped ? !row.reporting_head_id : true))
        .map((row) => row.id);

      if (targets.length === 0) continue;

      const result = await applyManager(supabase, staff, targets, headId);
      totals.updated += result.updated;
      totals.unchanged += result.unchanged;
      totals.issues.push(...result.issues);
      if (result.updated > 0) touchedDepartments += 1;

      // Later departments must see what this one just wrote, or a person moved
      // onto a head here can be walked through as their old self below.
      for (const id of targets) {
        const row = staff.find((entry) => entry.id === id);
        if (row) row.reporting_head_id = headId;
      }
    }

    refresh();
    return { ...totals, departments: touchedDepartments };
  });
}

export interface ImportReportingIssue extends ReportingIssue {
  /** 1-based line of the uploaded file, so the message points at a row a person can find. */
  line: number;
  employeeNo: string;
}

/**
 * A file of "employee number, manager's employee number" pairs.
 *
 * Resolved here rather than in the browser because the browser has neither the
 * staff list nor any way to check a number typed into a spreadsheet. Unmatched
 * rows come back named and numbered: an import that quietly applies to 41 of 44
 * rows is worse than one that refuses, and worse still than one that says which
 * three it could not read.
 */
export async function importReportingManagers(
  input: unknown,
): Promise<ActionResult<ReportingWriteResult & { issues: ImportReportingIssue[] }>> {
  return guardedAction('staff', importReportingSchema, input, async (values) => {
    const supabase = await createClient();
    const staff = await loadStaff(supabase);

    const key = (value: string) => value.trim().toLowerCase();
    const byNumber = new Map(
      staff.filter((row) => row.employee_no).map((row) => [key(row.employee_no as string), row]),
    );

    const issues: ImportReportingIssue[] = [];
    // Grouped by manager so the file runs as a handful of batched updates
    // rather than one round trip per line.
    const buckets = new Map<string, string[]>();
    const seen = new Set<string>();

    for (const [index, row] of values.rows.entries()) {
      const person = byNumber.get(key(row.employee_no));
      const at = { line: index + 1, employeeNo: row.employee_no };

      if (!person) {
        issues.push({ ...at, name: row.employee_no, reason: 'No employee with that number' });
        continue;
      }
      const name = fullName(person.first_name, person.last_name);
      if (person.status !== 'active') {
        issues.push({ ...at, name, reason: 'That employee is not active' });
        continue;
      }
      if (seen.has(person.id)) {
        issues.push({ ...at, name, reason: 'Listed twice — the later row was ignored' });
        continue;
      }

      let headId = '';
      if (row.manager_employee_no) {
        const head = byNumber.get(key(row.manager_employee_no));
        if (!head) {
          issues.push({ ...at, name, reason: `No employee numbered "${row.manager_employee_no}"` });
          continue;
        }
        if (head.status !== 'active') {
          issues.push({ ...at, name, reason: 'That manager is not active' });
          continue;
        }
        headId = head.id;
      }

      seen.add(person.id);
      buckets.set(headId, [...(buckets.get(headId) ?? []), person.id]);
    }

    const totals: ReportingWriteResult = { updated: 0, unchanged: 0, issues: [] };
    const lineOf = new Map(
      values.rows.map((row, index) => [key(row.employee_no), index + 1] as const),
    );

    for (const [headId, ids] of buckets) {
      const result = await applyManager(supabase, staff, ids, headId || null);
      totals.updated += result.updated;
      totals.unchanged += result.unchanged;

      // A refusal from the shared writer carries a name and a reason but no
      // line; matched back here so the file's own numbering is what is shown.
      for (const issue of result.issues) {
        const row = staff.find((entry) => fullName(entry.first_name, entry.last_name) === issue.name);
        const employeeNo = row?.employee_no ?? '';
        issues.push({
          ...issue,
          employeeNo,
          line: lineOf.get(key(employeeNo)) ?? 0,
        });
      }

      for (const id of ids) {
        const row = staff.find((entry) => entry.id === id);
        if (row) row.reporting_head_id = headId || null;
      }
    }

    refresh();
    return { ...totals, issues };
  });
}
