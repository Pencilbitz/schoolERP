import 'server-only';

import { canView, type AccessContext } from '@/lib/auth/permissions';
import { schoolToday } from '@/lib/school-time';
import { createClient } from '@/lib/supabase/server';

/**
 * The panels that are about a PERSON rather than about a module.
 *
 * Everything in `sources.ts` answers "how is the school doing". These answer
 * "how am I doing, and who is worth knowing about this week" — the reader's own
 * register, their leave, and the birthdays the staff room would otherwise find
 * out about too late to mark.
 *
 * Kept apart from the module loaders for two reasons. They are keyed on the
 * signed-in staff row rather than on the school, so they are the only queries
 * on the dashboard that would be wrong if they were cached across readers; and
 * they answer to different grants — a teacher may see their own attendance
 * without holding the `attendance` grant that opens the register for everybody.
 */

/* -------------------------------------------------------------------------- */
/* My own register                                                             */
/* -------------------------------------------------------------------------- */

export interface MyAttendanceDay {
  date: string;
  status: 'present' | 'absent' | 'leave' | 'holiday';
}

export interface MyLeaveBalance {
  id: string;
  name: string;
  code: string;
  colour: string;
  available: number;
}

export interface MyAttendance {
  /** Null when the signed-in login is not linked to a staff record at all. */
  staffId: string | null;
  /** The month being shown, as `YYYY-MM-01`. */
  month: string;
  days: MyAttendanceDay[];
  present: number;
  absent: number;
  leave: number;
  holiday: number;
  /** Working days in the month that carry no mark either way. */
  notMarked: number;
  balances: MyLeaveBalance[];
}

const monthBounds = (today: string) => {
  const start = `${today.slice(0, 7)}-01`;
  const [y, m] = start.split('-').map(Number);
  // Day 0 of the next month is the last day of this one, and `Date.UTC` keeps
  // it off the server's own timezone — see `toisostring-shifts-the-date`.
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { start, end };
};

/**
 * The reader's own month, and what leave they have left.
 *
 * ── Why this is not gated on the `attendance` grant ────────────────────────
 * That grant opens the register for the whole school. Somebody's own
 * attendance is their own record — the same thing a payslip is — and every
 * member of staff can see it whether or not they may mark anybody else. RLS on
 * `staff_attendance_days` is what actually holds the line; this reads only the
 * staff row the signed-in profile is attached to.
 *
 * A login with no staff row behind it (an operator, a service account) gets
 * `staffId: null` and the panel says so rather than drawing an empty month.
 *
 * ── Why both reads go through 0583/0587's definers ─────────────────────────
 * Because the sentence above was false for most of the staffroom. `staff`
 * selects behind `can_access('staff')` and `staff_attendance_days` behind the
 * same key — both of them the keys HR holds to ADMINISTER those modules, and
 * `starting_role_grants()` gives the Teacher role neither. So the `staff` read
 * that resolved the id returned nothing for a teacher, the loader took that as
 * "this login is not linked to a staff record", and the panel told her the
 * school held no record of her at all.
 *
 * `my_staff_id()` (0583) and `my_attendance_days()` (0587) are caller-scoped
 * definers: no staff argument exists on either, so neither can be pointed at a
 * colleague, and `iam.current_staff_id()` is the whole of the authorisation.
 * They have to move TOGETHER — swapping only the id lookup would turn an
 * honest "not linked" message into a silently empty month, which is a worse
 * answer than the one it replaced.
 */
export async function loadMyAttendance(profileId: string): Promise<MyAttendance> {
  const supabase = await createClient();
  const today = schoolToday();
  const { start, end } = monthBounds(today);

  const empty: MyAttendance = {
    staffId: null,
    month: start,
    days: [],
    present: 0,
    absent: 0,
    leave: 0,
    holiday: 0,
    notMarked: 0,
    balances: [],
  };

  // `profileId` is no longer the lookup key: the definer reads the caller's own
  // identity out of the JWT, which is the same answer and one nobody can pass
  // somebody else's value to. Kept in the signature because every caller has it
  // and the panel is about that person.
  void profileId;

  const { data: myStaffId, error: idError } = await supabase.rpc('my_staff_id');
  if (idError) console.error('[dashboard] my_staff_id failed:', idError.message);

  const staffId = typeof myStaffId === 'string' && myStaffId.trim() !== '' ? myStaffId : null;
  if (!staffId) return empty;

  const [days, balances] = await Promise.all([
    supabase.rpc('my_attendance_days', { p_from: start, p_to: end }),
    // The caller's own kinds and balances, from the definer. Not
    // `vw_staff_leave_balances`: that view follows the caller's row rules
    // (0713), and `leave_types` is shut to a login without leave_management,
    // so a teacher would get no rows there.
    supabase.rpc('my_leave_kinds'),
  ]);

  if (days.error) console.error('[dashboard] my_attendance_days failed:', days.error.message);
  if (balances.error) console.error('[dashboard] my_leave_kinds failed:', balances.error.message);

  /* The definer declares `status text`, which the table narrows to these four
     (`StaffAttendanceDayRow`). A word outside the set is DROPPED rather than
     counted as one of them: the four tallies below are what the panel shows,
     and silently filing an unknown status under "present" is the mistake the
     phone's attendance reader made for a year. */
  const KNOWN: readonly MyAttendanceDay['status'][] = ['present', 'absent', 'leave', 'holiday'];
  const rows: MyAttendanceDay[] = (days.data ?? []).flatMap((row) =>
    (KNOWN as readonly string[]).includes(row.status)
      ? [{ date: row.date, status: row.status as MyAttendanceDay['status'] }]
      : [],
  );
  const count = (status: MyAttendanceDay['status']) =>
    rows.filter((row) => row.status === status).length;

  const holiday = count('holiday');
  const marked = rows.length;
  // Days of the month that have already happened, minus the ones with a mark.
  // Days still in the future are not "not marked" — nobody was due to mark them.
  const elapsed = Number(today.slice(8, 10));
  const notMarked = Math.max(0, elapsed - marked);

  return {
    staffId,
    month: start,
    days: rows,
    present: count('present'),
    absent: count('absent'),
    leave: count('leave'),
    holiday,
    notMarked,
    balances: (
      (balances.data ?? []) as {
        leave_type_id: string;
        name: string;
        code: string;
        color: string | null;
        available: number | null;
      }[]
    )
      .toSorted((a, b) => a.name.localeCompare(b.name))
      .map((row) => ({
        id: row.leave_type_id,
        name: row.name,
        code: row.code,
        colour: row.color ?? 'var(--primary)',
        available: row.available ?? 0,
      })),
  };
}

/* -------------------------------------------------------------------------- */
/* Who is celebrating                                                          */
/* -------------------------------------------------------------------------- */

export interface Celebration {
  id: string;
  name: string;
  meta: string;
  /** `MM-DD`, so the list can be sorted without a year getting involved. */
  day: string;
  /** Years completed, for a work anniversary. Absent on a birthday. */
  years?: number;
  kind: 'student' | 'staff';
}

export interface Celebrations {
  birthdaysToday: Celebration[];
  birthdaysSoon: Celebration[];
  anniversaries: Celebration[];
}

const EMPTY_CELEBRATIONS: Celebrations = {
  birthdaysToday: [],
  birthdaysSoon: [],
  anniversaries: [],
};

/** How far ahead "coming up" reaches. A fortnight is enough to organise a card. */
const SOON_DAYS = 14;

const dayKey = (iso: string) => iso.slice(5, 10);

/**
 * Birthdays and work anniversaries, without asking the database for a year.
 *
 * ── Why the filtering happens here rather than in SQL ──────────────────────
 * A birthday is a month and a day; the stored value is a full date in some past
 * year. Matching it needs `to_char(dob,'MM-DD')`, which no index can serve, so
 * the query would scan the table either way. Reading the columns and comparing
 * two five-character strings costs the same and keeps the rule where it can be
 * read — and the rule has a real edge in it, which is the wrap.
 *
 * ── The wrap ──────────────────────────────────────────────────────────────
 * A fortnight from the 22nd of December runs into January, and `'12-22' <= d <=
 * '01-05'` is empty as a string comparison. So the window is expressed as an
 * explicit set of days rather than as a range: fourteen dates, generated from
 * today, which crosses the year boundary without knowing that it has.
 */
export async function loadCelebrations(ctx: AccessContext): Promise<Celebrations> {
  if (!canView(ctx, 'students') && !canView(ctx, 'staff')) return EMPTY_CELEBRATIONS;

  const supabase = await createClient();
  const today = schoolToday();
  const todayKey = dayKey(today);

  const window = new Set<string>();
  const cursor = new Date(`${today}T00:00:00Z`);
  for (let i = 0; i < SOON_DAYS; i += 1) {
    window.add(cursor.toISOString().slice(5, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  const none = <T>() => Promise.resolve({ data: [] as T[] });

  const [students, staff] = await Promise.all([
    canView(ctx, 'students')
      ? supabase
          .from('students')
          .select('id, first_name, last_name, dob, class_name, section')
          .not('dob', 'is', null)
          .eq('status', 'active')
          .limit(2000)
      : none<never>(),
    canView(ctx, 'staff')
      ? supabase
          .from('staff')
          .select('id, first_name, last_name, dob, date_of_joining, designation')
          .eq('status', 'active')
          .limit(1000)
      : none<never>(),
  ]);

  const birthdaysToday: Celebration[] = [];
  const birthdaysSoon: Celebration[] = [];
  const anniversaries: Celebration[] = [];

  for (const row of (students.data ?? []) as unknown as {
    id: string;
    first_name: string;
    last_name: string | null;
    dob: string | null;
    class_name: string | null;
    section: string | null;
  }[]) {
    if (!row.dob) continue;
    const key = dayKey(row.dob);
    if (!window.has(key)) continue;
    const entry: Celebration = {
      id: `student-${row.id}`,
      name: [row.first_name, row.last_name].filter(Boolean).join(' '),
      meta: [row.class_name, row.section].filter(Boolean).join(' · ') || 'Student',
      day: key,
      kind: 'student',
    };
    (key === todayKey ? birthdaysToday : birthdaysSoon).push(entry);
  }

  for (const row of (staff.data ?? []) as unknown as {
    id: string;
    first_name: string;
    last_name: string | null;
    dob: string | null;
    date_of_joining: string | null;
    designation: string | null;
  }[]) {
    const name = [row.first_name, row.last_name].filter(Boolean).join(' ');

    if (row.dob) {
      const key = dayKey(row.dob);
      if (window.has(key)) {
        const entry: Celebration = {
          id: `staff-${row.id}`,
          name,
          meta: row.designation ?? 'Staff',
          day: key,
          kind: 'staff',
        };
        (key === todayKey ? birthdaysToday : birthdaysSoon).push(entry);
      }
    }

    if (row.date_of_joining) {
      const key = dayKey(row.date_of_joining);
      const years = Number(today.slice(0, 4)) - Number(row.date_of_joining.slice(0, 4));
      // A person who joined this year has not completed one, and "0 years"
      // congratulates somebody on having started.
      if (window.has(key) && years >= 1) {
        anniversaries.push({
          id: `anniv-${row.id}`,
          name,
          meta: row.designation ?? 'Staff',
          day: key,
          years,
          kind: 'staff',
        });
      }
    }
  }

  const byDay = (a: Celebration, b: Celebration) => a.day.localeCompare(b.day);
  return {
    birthdaysToday: birthdaysToday.sort(byDay),
    birthdaysSoon: birthdaysSoon.sort(byDay).slice(0, 8),
    anniversaries: anniversaries.sort(byDay).slice(0, 8),
  };
}

/* -------------------------------------------------------------------------- */
/* Who can actually sign in                                                    */
/* -------------------------------------------------------------------------- */

export interface AccountStatus {
  /**
   * Parent logins minted, out of nothing.
   *
   * There is no `parents` table — a parent IS a profile with the parent role
   * (0316 mints one per relation, so one phone number is one login). So unlike
   * students and staff there is no "records entered" figure to measure against;
   * this is a count, and the panel says so rather than drawing a proportion of
   * a denominator that does not exist.
   */
  parents: number;
}

/**
 * The one account figure the module RPCs do not already answer.
 *
 * `students_dashboard` and `staff_dashboard` both carry `with_login` beside
 * their totals, so the activation panel gets two of its three populations for
 * free from queries the board was firing anyway. Only the parents need asking
 * for, and only when the reader may see accounts at all.
 */
export async function loadAccountStatus(ctx: AccessContext): Promise<AccountStatus | null> {
  if (!canView(ctx, 'accounts')) return null;

  const supabase = await createClient();
  const { count } = await supabase
    .from('profiles')
    .select('id', { count: 'exact', head: true })
    .eq('role', 'parent');

  return { parents: count ?? 0 };
}
