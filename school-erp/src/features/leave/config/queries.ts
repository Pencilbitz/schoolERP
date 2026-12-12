import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { fullName } from '@/lib/format';
import type {
  HolidayRow,
  LeaveRequestRow,
  LeaveTypeRow,
  WorkingDayRow,
} from '@/types/database';

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Every read here names the school. See the note at the head of
 * `@/features/leave/queries` for why that is worth doing where RLS already
 * holds the line.
 *
 * Two of these had a defect scoping alone fixes, and both are on the calendar:
 *
 *  - `getLeaveCalendar` already TOOK a `schoolId` — it passed it to
 *    `leave_year_bounds` to work out which days the year covers, and then drew
 *    those days from five filterless reads. The one argument the function had
 *    was used for the frame and not for the contents.
 *
 *  - `getLeaveCalendars` counted the balance rows that decide whether a period
 *    may be deleted by `leave_year` ALONE. `deleteLeaveCalendar` counts the
 *    same thing scoped, so the two disagreed: a year another tenant had written
 *    balances into disabled this school's Delete button while the action behind
 *    it would have gone through.
 */

/* -------------------------------------------------------------------------- */
/* The assignment roster                                                      */
/* -------------------------------------------------------------------------- */


/* -------------------------------------------------------------------------- */
/* The leave calendar                                                         */
/* -------------------------------------------------------------------------- */

/** One approved absence, flattened to what a day cell has to draw. */
export interface CalendarAbsence {
  id: string;
  staffId: string;
  name: string;
  department: string | null;
  typeId: string;
  typeName: string;
  color: string;
  startDate: string;
  endDate: string;
  isHalfDay: boolean;
  halfDaySession: 'first_half' | 'second_half' | null;
  totalDays: number;
}

export interface CalendarClosure {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  type: HolidayRow['holiday_type'];
}

export interface LeaveCalendar {
  year: number;
  startsOn: string;
  endsOn: string;
  /** Seven booleans, Sunday first — the weekdays leave is charged on. */
  workingWeekdays: boolean[];
  halfDayWeekdays: boolean[];
  closures: CalendarClosure[];
  absences: CalendarAbsence[];
  types: { id: string; name: string; code: string; color: string }[];
  departments: string[];
}

/**
 * The leave year drawn as days: what the school is closed for, and who is out.
 *
 * Bounded by `leave_year_bounds` rather than by January and December, because
 * the calendar this screen is about is the leave year — an April-to-March one
 * under the Indian default — and a January grid would split every balance the
 * page sits next to across two of them.
 *
 * Only APPROVED requests are here. A pending request is not an absence; drawing
 * it on the same grid as a granted one is how somebody plans cover for a day
 * that nobody has been given off.
 */
export async function getLeaveCalendar(
  supabase: SupabaseClient,
  schoolId: string,
  year: number,
): Promise<LeaveCalendar> {
  const { data: bounds } = await supabase.rpc('leave_year_bounds', {
    p_school: schoolId,
    p_year: year,
  });

  const startsOn = bounds?.[0]?.starts_on ?? `${year}-04-01`;
  const endsOn = bounds?.[0]?.ends_on ?? `${year + 1}-03-31`;

  const [{ data: workingDays }, { data: holidays }, { data: requests }, { data: types }] =
    await Promise.all([
      supabase.from('working_days').select('*').eq('school_id', schoolId).order('weekday'),
      supabase
        .from('holidays')
        .select('*')
        .eq('school_id', schoolId)
        // Overlap, not containment: a vacation that opens in March and closes
        // in April belongs to both years and must draw in each.
        .lte('start_date', endsOn)
        .gte('end_date', startsOn)
        .order('start_date'),
      supabase
        .from('leave_requests')
        .select(
          'id, staff_id, leave_type_id, leave_type, start_date, end_date, total_days, is_half_day, half_day_session',
        )
        .eq('school_id', schoolId)
        .eq('status', 'approved')
        .lte('start_date', endsOn)
        .gte('end_date', startsOn)
        .order('start_date')
        .limit(2000),
      supabase
        .from('leave_types')
        .select('*')
        .eq('school_id', schoolId)
        .order('sort_order')
        .order('name'),
    ]);

  const rows = (requests ?? []) as Pick<
    LeaveRequestRow,
    | 'id'
    | 'staff_id'
    | 'leave_type_id'
    | 'leave_type'
    | 'start_date'
    | 'end_date'
    | 'total_days'
    | 'is_half_day'
    | 'half_day_session'
  >[];

  const staffIds = [...new Set(rows.map((row) => row.staff_id))];
  const { data: staffRows } = staffIds.length
    ? await supabase
        .from('staff')
        .select('id, first_name, last_name, department')
        .eq('school_id', schoolId)
        .in('id', staffIds)
    : { data: [] };

  const staffById = new Map(
    (staffRows ?? []).map((row) => [
      row.id,
      { name: fullName(row.first_name, row.last_name), department: row.department },
    ]),
  );

  const typeRows = (types ?? []) as LeaveTypeRow[];
  const typeById = new Map(typeRows.map((row) => [row.id, row]));

  const absences: CalendarAbsence[] = rows.map((row) => {
    const person = staffById.get(row.staff_id);
    const type = typeById.get(row.leave_type_id);
    return {
      id: row.id,
      staffId: row.staff_id,
      name: person?.name ?? 'Unknown staff',
      department: person?.department ?? null,
      typeId: row.leave_type_id,
      // `leave_type` is the label frozen onto the request; it survives a type
      // being renamed, which is exactly what last year's grid should show.
      typeName: row.leave_type || type?.name || 'Leave',
      color: type?.color ?? 'slate',
      startDate: row.start_date,
      endDate: row.end_date,
      isHalfDay: row.is_half_day,
      halfDaySession: row.half_day_session,
      totalDays: Number(row.total_days ?? 0),
    };
  });

  /**
   * The seven-day pattern, with the fallback each column actually has.
   *
   * A school that has never opened Settings → Periods & calendar has NO rows
   * here, and the two columns default differently: `leave_day_class` coalesces
   * a missing `is_working` to "Monday to Saturday", and has no notion of a half
   * day at all. Sharing one fallback between them painted every weekday amber
   * on a school with an empty pattern — the grid claimed six half days a week
   * that the day counter has never charged for.
   */
  const week = (
    data: WorkingDayRow[] | null,
    pick: (row: WorkingDayRow) => boolean,
    whenMissing: (weekday: number) => boolean,
  ) => {
    const byWeekday = new Map((data ?? []).map((row) => [row.weekday, row]));
    return Array.from({ length: 7 }, (_, index) => {
      const row = byWeekday.get(index as WorkingDayRow['weekday']);
      return row ? pick(row) : whenMissing(index);
    });
  };

  return {
    year,
    startsOn,
    endsOn,
    workingWeekdays: week(workingDays, (row) => row.is_working, (weekday) => weekday !== 0),
    halfDayWeekdays: week(workingDays, (row) => row.is_half_day, () => false),
    closures: (holidays ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      startDate: row.start_date,
      endDate: row.end_date,
      type: row.holiday_type,
    })),
    absences,
    types: typeRows
      .filter((row) => row.is_active)
      .map((row) => ({ id: row.id, name: row.name, code: row.code, color: row.color })),
    departments: [...new Set(absences.map((row) => row.department).filter(Boolean) as string[])]
      .sort((a, b) => a.localeCompare(b)),
  };
}

/* -------------------------------------------------------------------------- */
/* Leave calendars — the periods themselves                                   */
/* -------------------------------------------------------------------------- */

export interface LeaveCalendarSummary {
  id: string;
  name: string;
  leaveYear: number;
  startsOn: string;
  endsOn: string;
  isClosed: boolean;
  /** Balance rows keyed to this period. A calendar with none may be deleted. */
  balanceCount: number;
  /** True for the period today falls inside. At most one can be. */
  isCurrent: boolean;
}

/**
 * Every leave period this school has, newest first.
 *
 * The balance count comes back with them because it decides what the row is
 * allowed to do: a period nothing has been written against can be deleted
 * outright, and one that carries a ledger can only be closed. Asking per row
 * would be a query per year, so it is one grouped read.
 */
export async function getLeaveCalendars(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<LeaveCalendarSummary[]> {
  const [{ data: calendars }, { data: balances }] = await Promise.all([
    supabase
      .from('leave_calendars')
      .select('id, name, leave_year, starts_on, ends_on, is_closed')
      .eq('school_id', schoolId)
      .order('starts_on', { ascending: false }),
    // Scoped, because `leave_year` is a bare integer and 2026 is 2026 in every
    // tenant. Counted across all of them, this school's period could show a
    // ledger it does not have — and `balanceCount` is what greys out Delete.
    supabase.from('staff_leave_balances').select('leave_year').eq('school_id', schoolId),
  ]);

  const used = new Map<number, number>();
  for (const row of balances ?? []) {
    used.set(row.leave_year, (used.get(row.leave_year) ?? 0) + 1);
  }

  // Local date, not `toISOString()` — IST makes local midnight serialise to
  // yesterday, which would mark the wrong period current for six hours a day.
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate(),
  ).padStart(2, '0')}`;

  return (calendars ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    leaveYear: row.leave_year,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    isClosed: row.is_closed,
    balanceCount: used.get(row.leave_year) ?? 0,
    isCurrent: today >= row.starts_on && today <= row.ends_on,
  }));
}

/* -------------------------------------------------------------------------- */
/* Leave grants — who gets how many days of what                              */
/* -------------------------------------------------------------------------- */

export interface LeaveGrantRowView {
  id: string;
  leaveTypeId: string;
  leaveTypeName: string;
  leaveTypeColor: string;
  scope: 'school' | 'department' | 'staff';
  /** "Everybody", a department name, or a person's name — already resolved. */
  who: string;
  departmentId: string | null;
  staffId: string | null;
  /** What the school calls this plan. */
  name: string;
  calendarId: string;
  calendarName: string | null;
  /** The plan's own window, inside the leave year. */
  effectiveFrom: string;
  effectiveTo: string;
  annualDays: number;
  /** How many active employees this grant actually reaches. */
  reaches: number;
}

/**
 * Every grant this school has made, with the names filled in.
 *
 * Four small reads rather than a PostgREST embed, because the grant points at
 * three different things depending on its scope and an embed would have to
 * fetch all three for every row regardless. A school has tens of grants, so the
 * join is cheaper done here than described in a query string.
 */
export async function getLeaveGrants(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<LeaveGrantRowView[]> {
  const [{ data: grants }, { data: types }, { data: departments }, { data: staff }, { data: calendars }] =
    await Promise.all([
      supabase.from('leave_grants').select('*').eq('school_id', schoolId).eq('is_active', true),
      supabase.from('leave_types').select('id, name, color, sort_order').eq('school_id', schoolId),
      supabase.from('departments').select('id, name').eq('school_id', schoolId),
      supabase
        .from('staff')
        .select('id, first_name, last_name, department_id')
        .eq('school_id', schoolId)
        .eq('status', 'active'),
      supabase.from('leave_calendars').select('id, name').eq('school_id', schoolId),
    ]);

  const typeById = new Map((types ?? []).map((row) => [row.id, row]));
  const deptById = new Map((departments ?? []).map((row) => [row.id, row.name]));
  const staffById = new Map(
    (staff ?? []).map((row) => [row.id, fullName(row.first_name, row.last_name)]),
  );
  const calendarById = new Map((calendars ?? []).map((row) => [row.id, row.name]));

  const headcount = new Map<string, number>();
  for (const row of staff ?? []) {
    if (row.department_id) {
      headcount.set(row.department_id, (headcount.get(row.department_id) ?? 0) + 1);
    }
  }
  const activeTotal = (staff ?? []).length;

  return (grants ?? [])
    .map((row) => {
      const type = typeById.get(row.leave_type_id);
      return {
        id: row.id,
        leaveTypeId: row.leave_type_id,
        leaveTypeName: type?.name ?? 'Removed type',
        leaveTypeColor: type?.color ?? 'slate',
        scope: row.scope,
        who:
          row.scope === 'school'
            ? 'Everybody'
            : row.scope === 'department'
              ? (deptById.get(row.department_id ?? '') ?? 'Removed department')
              : (staffById.get(row.staff_id ?? '') ?? 'Former employee'),
        departmentId: row.department_id,
        staffId: row.staff_id,
        name: row.name,
        calendarId: row.calendar_id,
        calendarName: calendarById.get(row.calendar_id) ?? null,
        effectiveFrom: row.effective_from,
        effectiveTo: row.effective_to,
        annualDays: Number(row.annual_days),
        reaches:
          row.scope === 'school'
            ? activeTotal
            : row.scope === 'department'
              ? (headcount.get(row.department_id ?? '') ?? 0)
              : staffById.has(row.staff_id ?? '')
                ? 1
                : 0,
        sortOrder: type?.sort_order ?? 999,
      };
    })
    // Broadest first, then by type — the school-wide rule is the one somebody
    // reads to understand the default, and the exceptions sit under it.
    .sort((a, b) => {
      const rank = { school: 0, department: 1, staff: 2 } as const;
      if (rank[a.scope] !== rank[b.scope]) return rank[a.scope] - rank[b.scope];
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return a.who.localeCompare(b.who);
    })
    // `sortOrder` was only ever a sort key; it is not part of the view.
    .map((row) => {
      const view = { ...row } as Partial<typeof row>;
      delete view.sortOrder;
      return view as LeaveGrantRowView;
    });
}

/* -------------------------------------------------------------------------- */
/* Approval levels — who signs, and whose requests they sign for              */
/* -------------------------------------------------------------------------- */

export type ApprovalScope = 'school' | 'department' | 'staff';

export interface ApprovalLevelView {
  id: string;
  scope: ApprovalScope;
  scopeDepartmentId: string | null;
  scopeStaffId: string | null;
  /** "Everybody", a department name, or a person's name. */
  whose: string;
  level: number;
  strategy: string;
  roleId: string | null;
  staffId: string | null;
  targetDepartmentId: string | null;
  /** The approver in words — "Priya Nair", "Head of Academics", "HR". */
  approver: string;
  onUnresolved: 'skip' | 'block';
}

/**
 * Every configured chain, with the names filled in.
 *
 * Grouped by the caller rather than here: the screen shows one chain at a time
 * and needs them all in hand to say which scopes have one, so a flat list with
 * `whose` resolved is the shape that serves both.
 */
export async function getApprovalLevels(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<ApprovalLevelView[]> {
  const [{ data: levels }, { data: departments }, { data: staff }, { data: roles }] =
    await Promise.all([
      supabase
        .from('leave_approval_levels')
        .select('*')
        .eq('school_id', schoolId)
        .eq('is_active', true)
        .order('level'),
      supabase.from('departments').select('id, name').eq('school_id', schoolId),
      supabase.from('staff').select('id, first_name, last_name').eq('school_id', schoolId),
      supabase.from('roles').select('id, name').eq('school_id', schoolId),
    ]);

  const deptById = new Map((departments ?? []).map((row) => [row.id, row.name]));
  const staffById = new Map(
    (staff ?? []).map((row) => [row.id, fullName(row.first_name, row.last_name)]),
  );
  const roleById = new Map((roles ?? []).map((row) => [row.id, row.name]));

  return (levels ?? []).map((row) => ({
    id: row.id,
    scope: row.scope,
    scopeDepartmentId: row.scope_department_id,
    scopeStaffId: row.scope_staff_id,
    whose:
      row.scope === 'school'
        ? 'Everybody'
        : row.scope === 'department'
          ? (deptById.get(row.scope_department_id ?? '') ?? 'Removed department')
          : (staffById.get(row.scope_staff_id ?? '') ?? 'Former employee'),
    level: row.level,
    strategy: row.strategy,
    roleId: row.role_id,
    staffId: row.staff_id,
    targetDepartmentId: row.target_department_id,
    approver:
      row.strategy === 'reporting_head'
        ? 'Their reporting head'
        : row.strategy === 'department_head'
          ? 'Their department head'
          : row.strategy === 'named_department_head'
            ? `Head of ${deptById.get(row.target_department_id ?? '') ?? '—'}`
            : row.strategy === 'role'
              ? `Everyone holding ${roleById.get(row.role_id ?? '') ?? 'a role'}`
              : row.strategy === 'staff'
                ? (staffById.get(row.staff_id ?? '') ?? 'Former employee')
                : 'HR',
    onUnresolved: row.on_unresolved,
  }));
}

/* -------------------------------------------------------------------------- */
/* Compensatory off                                                           */
/* -------------------------------------------------------------------------- */

export interface CompOffDepartmentView {
  departmentId: string;
  name: string;
  headcount: number;
  isEnabled: boolean;
  /** Null is no ceiling; 0 is a real answer meaning "may bank nothing". */
  maxLimit: number | null;
  /** Days earned by this department's staff in the current leave year. */
  earned: number;
}

/**
 * Every department, with its comp-off answer.
 *
 * Every department, not only the configured ones — the screen's job is to let a
 * school say yes or no about each, and a list that showed only the ones already
 * answered would hide exactly the ones still needing an answer.
 */
export async function getCompOffDepartments(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<CompOffDepartmentView[]> {
  const [{ data: departments }, { data: settings }, { data: staff }, { data: credits }] =
    await Promise.all([
      supabase.from('departments').select('id, name').eq('school_id', schoolId).order('name'),
      supabase.from('comp_off_department_settings').select('*').eq('school_id', schoolId),
      supabase
        .from('staff')
        .select('id, department_id')
        .eq('school_id', schoolId)
        .eq('status', 'active'),
      supabase.from('comp_off_credits').select('staff_id, days').eq('school_id', schoolId),
    ]);

  const byDept = new Map((settings ?? []).map((row) => [row.department_id, row]));

  const headcount = new Map<string, number>();
  const deptOf = new Map<string, string>();
  for (const row of staff ?? []) {
    if (!row.department_id) continue;
    deptOf.set(row.id, row.department_id);
    headcount.set(row.department_id, (headcount.get(row.department_id) ?? 0) + 1);
  }

  const earned = new Map<string, number>();
  for (const row of credits ?? []) {
    const dept = deptOf.get(row.staff_id);
    if (!dept) continue;
    earned.set(dept, (earned.get(dept) ?? 0) + Number(row.days));
  }

  return (departments ?? []).map((row) => {
    const held = byDept.get(row.id);
    return {
      departmentId: row.id,
      name: row.name,
      headcount: headcount.get(row.id) ?? 0,
      isEnabled: held?.is_enabled ?? false,
      maxLimit: held?.max_limit ?? null,
      earned: earned.get(row.id) ?? 0,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* The roster: what one person actually gets                                  */
/* -------------------------------------------------------------------------- */

export interface RosterRow {
  id: string;
  name: string;
  employeeNo: string | null;
  department: string | null;
  departmentId: string | null;
  designation: string | null;
  /** Leave types that reach this person, with the days and where from. */
  entitlement: { typeName: string; days: number; scope: 'school' | 'department' | 'staff' }[];
}

/**
 * Every active employee and the leave that actually reaches them.
 *
 * ── Resolved here rather than read ───────────────────────────────────────────
 * "What does this person get" is not a column anywhere — it is the narrowest
 * grant covering them for each type, which is the same walk
 * `effective_leave_grant` does in the database. Doing it once here for the
 * whole roster costs one pass over the grants; calling the RPC per person per
 * type would be a round trip each.
 *
 * The scope comes back with the number because that is the useful half: "12
 * days" tells somebody what they have, "12 days, from the school" tells them
 * why, and which screen to change it on.
 */
export async function getLeaveRoster(
  supabase: SupabaseClient,
  schoolId: string,
  calendarId: string | null,
): Promise<RosterRow[]> {
  const [{ data: staff }, { data: grants }, { data: types }] = await Promise.all([
    supabase
      .from('staff')
      .select(
        'id, first_name, last_name, employee_no, department, department_id, designation, gender',
      )
      .eq('school_id', schoolId)
      .eq('status', 'active')
      .order('first_name'),
    calendarId
      ? supabase
          .from('leave_grants')
          .select('*')
          .eq('school_id', schoolId)
          .eq('is_active', true)
          .eq('calendar_id', calendarId)
      : Promise.resolve({ data: [] }),
    supabase
      .from('leave_types')
      .select('id, name, sort_order, gender_restriction')
      .eq('school_id', schoolId)
      .eq('is_active', true),
  ]);

  const typeById = new Map((types ?? []).map((row) => [row.id, row]));
  const rank = { school: 1, department: 2, staff: 3 } as const;

  return (staff ?? []).map((person) => {
    // The narrowest grant per type, exactly as the database resolves it.
    const best = new Map<string, { days: number; scope: 'school' | 'department' | 'staff' }>();

    const myGender = (person.gender ?? '').toLowerCase();

    for (const grant of grants ?? []) {
      /*
       * A type the person could never apply for is not something they get.
       *
       * `submit_leave_request` refuses it on gender and the generator skips it
       * (0515), so listing it here would be the one screen in the module
       * claiming a man holds ninety days of maternity leave — and the number
       * beside it would be a real grant, which makes it read as fact rather
       * than as an oversight.
       */
      const restriction = typeById.get(grant.leave_type_id)?.gender_restriction;
      if (restriction && restriction.toLowerCase() !== myGender) continue;

      const covers =
        grant.scope === 'school' ||
        (grant.scope === 'department' && grant.department_id === person.department_id) ||
        (grant.scope === 'staff' && grant.staff_id === person.id);
      if (!covers) continue;

      const held = best.get(grant.leave_type_id);
      if (!held || rank[grant.scope] > rank[held.scope]) {
        best.set(grant.leave_type_id, {
          days: Number(grant.annual_days),
          scope: grant.scope,
        });
      }
    }

    return {
      id: person.id,
      name: fullName(person.first_name, person.last_name),
      employeeNo: person.employee_no,
      department: person.department,
      departmentId: person.department_id,
      designation: person.designation,
      entitlement: [...best.entries()]
        .map(([typeId, held]) => ({
          typeName: typeById.get(typeId)?.name ?? 'Removed type',
          days: held.days,
          scope: held.scope,
          sortOrder: typeById.get(typeId)?.sort_order ?? 999,
        }))
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map(({ typeName, days, scope }) => ({ typeName, days, scope })),
    };
  });
}
