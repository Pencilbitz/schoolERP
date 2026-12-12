import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';
import { ageInYears, fullName } from '@/lib/format';
import type {
  DashPoint,
  DashSlice,
  DetailsBag,
  LeaveStatus,
  PayrollCycleStatus,
  StaffDocument,
} from '@/types/database';

/**
 * What the staff dashboard knows beyond `staff_dashboard()`.
 *
 * The RPC counts the establishment: how many, in which department, how many
 * have a login. That answers "how big is the staffroom" and stops. Everything
 * here answers the questions a head asks next and cannot read off a total —
 * which department has nobody heading it, whose contract runs out this term,
 * who has been here twenty years, who cannot be telephoned, and who is missing
 * so much of a record that payroll and the leave chain cannot run for them.
 *
 * Computed here rather than in SQL for the same reason the students' analytics
 * are: every figure is derived from rows the caller can already see, so nothing
 * needs a `security definer` function to widen its view, and somebody whose RLS
 * shows them one department gets an honest one department rather than a
 * school-wide number they are not entitled to.
 *
 * The consequence is that a panel can be empty for two very different reasons —
 * nothing recorded, or nothing this reader may see — and the page says which by
 * naming the setting or the page that would fill it.
 */

/* -------------------------------------------------------------------------- */
/* The establishment                                                           */
/* -------------------------------------------------------------------------- */

/**
 * The staff columns the analysis reads. Selected once, walked many times.
 *
 * Deliberately not `StaffRow`: that carries the `documents` array and the whole
 * `custom_fields` bag with it, and none of this needs either. `details` IS read
 * — blood group, category and the contract end date live in it — so it is the
 * one bag that travels.
 */
export interface EstablishmentMember {
  id: string;
  employee_no: string | null;
  first_name: string;
  last_name: string | null;
  gender: string | null;
  dob: string | null;
  email: string | null;
  phone: string | null;
  department_id: string | null;
  department: string | null;
  designation_id: string | null;
  designation: string | null;
  reporting_head_id: string | null;
  date_of_joining: string | null;
  login_enabled: boolean;
  photo_url: string | null;
  /**
   * The file list off the staff record. Carried because the completeness panel
   * counts what is in it and nothing else on the page can answer that from a
   * total — a school with every field typed in and no scanned certificate
   * anywhere is a compliance problem no other figure here reports.
   */
  documents: StaffDocument[];
  details: DetailsBag;
  created_at: string;
}

export interface DepartmentLoad {
  id: string;
  name: string;
  strength: number;
  /** Level 2 of the leave chain. Null means every request skips that level. */
  headName: string | null;
}

export interface Birthday {
  id: string;
  name: string;
  department: string | null;
  /** 'dd MMM', already formatted for a list that never shows the year. */
  on: string;
  /** Days from today, so "today" and "tomorrow" can be said in words. */
  inDays: number;
  turning: number | null;
}

/** Somebody whose contract ends inside the window, and when. */
export interface ContractEnding {
  id: string;
  name: string;
  department: string | null;
  designation: string | null;
  endsOn: string;
  inDays: number;
}

export interface AbsenceLeader {
  id: string;
  name: string;
  department: string | null;
  days: number;
}

export interface AttendanceLoad {
  /** The window, in days. Stated so the panel can title itself honestly. */
  days: number;
  counts: Partial<Record<'present' | 'absent' | 'leave' | 'holiday', number>>;
  /** Day-records of any status in the window — the denominator. */
  marked: number;
  /** present / (present + absent + late-equivalents). Null when nothing is marked. */
  presentRate: number | null;
  worst: AbsenceLeader[];
}

export interface LeaveLoad {
  pending: number;
  decidedThisMonth: number;
  /** Approved leave covering today — the people who are not in. */
  outToday: number;
  /** Active staff with no leave policy, who therefore cannot apply at all. */
  unassigned: number;
}

export interface ExitLine {
  id: string;
  name: string;
  department: string | null;
  status: string;
  lastWorkingDay: string;
  reason: string;
}

/** Everything a record can be missing that stops something else from working. */
export interface RecordGaps {
  employeeNo: number;
  department: number;
  designation: number;
  joiningDate: number;
  phone: number;
  photo: number;
  reportingHead: number;
  dob: number;
}

/** A joining anniversary falling inside the window. */
export interface Anniversary {
  id: string;
  name: string;
  department: string | null;
  designation: string | null;
  /** 'dd MMM', already formatted for a list that never shows the year. */
  on: string;
  inDays: number;
  /** Years completed on that date. Zero for somebody in their first year. */
  years: number;
}

/** What is actually in the file drawer, as opposed to typed into the form. */
export interface StaffDocumentLoad {
  /** Staff with at least one file against them. */
  withAny: number;
  /** Files, not people. A person with four certificates counts four times. */
  total: number;
  /** Staff with nothing scanned at all. */
  none: number;
  /** The commonest kinds of file, by the type typed on upload. */
  byType: DashPoint[];
}

/**
 * The statutory and banking record, counted as coverage rather than as gaps.
 *
 * Every one of these is read by something outside this app — a PF return, a
 * salary transfer file, an ambulance. They live in the `details` bag, where no
 * list column and no report surfaces them, so a school can be missing every
 * bank account it has and find out on payday.
 */
export interface StatutoryCover {
  pan: number;
  aadhaar: number;
  pf: number;
  esi: number;
  /** Both an account number and an IFSC — either alone cannot be paid to. */
  bank: number;
  /** A named emergency contact WITH a number on it. */
  emergency: number;
  address: number;
}

/** Whether the establishment could actually be paid this month. */
export interface PayrollLoad {
  /** Active staff with a salary structure that has not been closed. */
  onStructure: number;
  /** The most recent run, whatever state it is in. Null before the first one. */
  latestCycle: {
    month: string;
    status: PayrollCycleStatus;
    /** Payslips in the run. */
    staff: number;
    net: number;
  } | null;
  loans: { active: number; outstanding: number; borrowers: number };
}

/** One person and how much of the week they are timetabled for. */
export interface TeachingHand {
  id: string;
  name: string;
  department: string | null;
  /** Weekly periods, summed across every allocation they hold. */
  periods: number;
  subjects: number;
}

/**
 * How the teaching is spread.
 *
 * Session-scoped, unlike everything else on this page: an allocation belongs to
 * an academic year in a way an employment record does not, and counting last
 * year's timetable into this year's load would overstate every figure here.
 */
export interface TeachingLoad {
  sections: number;
  /** Distinct staff holding a section as class teacher. */
  classTeachers: number;
  assistants: number;
  sectionsWithoutTeacher: number;
  /** Class-subject allocations with at least one teacher on them. */
  allocations: number;
  /** Allocations nobody has been put against — a subject with no teacher. */
  unstaffed: number;
  /** Distinct staff who teach at least one subject. */
  teaching: number;
  busiest: TeachingHand[];
}

/** A leave type's ledger, summed across the whole establishment. */
export interface LeaveBalanceLine {
  name: string;
  entitled: number;
  availed: number;
  available: number;
}

/** The leave ledger and what has actually been taken out of it. */
export interface LeaveBook {
  /** The leave year these balances open in. Null when nothing is generated. */
  year: number | null;
  lines: LeaveBalanceLine[];
  /** Staff with a generated ledger — the ones who can see a balance at all. */
  onLedger: number;
  /** Staff who have run a counted type down to nothing or below. */
  exhausted: number;
  /** Days approved in the last twelve months, by type. */
  takenByType: DashSlice[];
  /** Days approved in the last twelve months, all types together. */
  takenDays: number;
}

/** Who is no longer on the establishment, and out of which department. */
export interface InactiveLoad {
  total: number;
  byDepartment: DashPoint[];
  recent: { id: string; name: string; department: string | null; on: string | null }[];
}

export interface StaffAnalytics {
  /** Every active staff record — the same establishment the RPC counts. */
  establishment: EstablishmentMember[];
  /** True when the read hit its page cap and every derived figure is a floor. */
  truncated: boolean;
  departments: DepartmentLoad[];
  departmentsWithoutHead: number;
  unassignedToDepartment: number;
  gender: DashPoint[];
  ages: DashPoint[];
  medianAge: number | null;
  /** Length of service, in bands. The staff answer to the students' age profile. */
  service: DashPoint[];
  medianServiceYears: number | null;
  birthdays: Birthday[];
  birthdaysThisMonth: number;
  /** Joining anniversaries falling this month. */
  anniversariesThisMonth: number;
  employmentTypes: DashSlice[];
  qualifications: DashPoint[];
  blood: DashPoint[];
  categories: DashPoint[];
  contractsEnding: ContractEnding[];
  gaps: RecordGaps;
  /** How much of the establishment each route can actually reach. */
  reach: { phone: number; email: number; photo: number; login: number };
  attendance: AttendanceLoad;
  /** Absences per day across the window, oldest first. */
  absenceTrend: DashPoint[];
  leave: LeaveLoad;
  leaveBook: LeaveBook;
  exits: ExitLine[];
  /** Joiners per week over the last twelve weeks, oldest first. */
  weekly: DashPoint[];
  anniversaries: Anniversary[];
  documents: StaffDocumentLoad;
  statutory: StatutoryCover;
  payroll: PayrollLoad;
  teaching: TeachingLoad;
  inactive: InactiveLoad;
  /** Prior experience, in bands, from what was typed on the record. */
  experience: DashPoint[];
  maritalStatus: DashPoint[];
  religion: DashPoint[];
  /** Work shift — morning, general, evening — as recorded. */
  shifts: DashPoint[];
}

/* -------------------------------------------------------------------------- */
/* Reading                                                                     */
/* -------------------------------------------------------------------------- */

const DAY = 86_400_000;

/** The attendance and absence windows, in days. Stated once so the panels agree. */
const WINDOW_DAYS = 30;

/** How far ahead birthdays and contract ends look. */
const HORIZON_DAYS = 30;

/**
 * PostgREST caps a response at `max_rows` — 1000 in `supabase/config.toml` — so
 * a school with more staff than that would silently lose the remainder from
 * every figure on this page. Everything that can exceed it is read in pages,
 * and the page cap is reported rather than hidden.
 */
const PAGE = 1000;

async function readPaged<Row>(
  read: (from: number, to: number) => PromiseLike<{ data: Row[] | null }>,
  maxPages: number,
): Promise<{ rows: Row[]; capped: boolean }> {
  const rows: Row[] = [];

  for (let page = 0; page < maxPages; page += 1) {
    const { data } = await read(page * PAGE, page * PAGE + PAGE - 1);
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < PAGE) return { rows, capped: false };
  }

  return { rows, capped: true };
}

function isoDate(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1] + sorted[mid]) / 2) : sorted[mid];
}

/** One string out of a `details` bag, or null when unset, blank or not a string. */
function detail(details: DetailsBag, key: string): string | null {
  const value = (details ?? {})[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * A free-text answer folded to one spelling, with "not recorded" kept separate.
 *
 * Blood group, category and qualification are typed by hand on the staff form,
 * so a school has "O+", "o+ve" and "O Positive" for the same people. Three
 * spellings of one answer is a data-entry report, not a demographic — but an
 * empty cell is a real answer and is counted as its own bucket rather than
 * dropped.
 */
function tally<Row>(
  rows: Row[],
  pick: (row: Row) => string | null,
  normalise: (raw: string) => string,
  limit: number,
): DashPoint[] {
  const counts = new Map<string, number>();
  let blank = 0;

  for (const row of rows) {
    const raw = pick(row)?.trim();
    if (!raw) {
      blank += 1;
      continue;
    }
    const label = normalise(raw);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }

  const ranked = [...counts.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, limit);

  return blank > 0 ? [...ranked, { label: 'Not recorded', value: blank }] : ranked;
}

/** "o+ve" and "O Positive" are the same blood group. */
function normaliseBlood(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/\s|VE$/g, '');
  const match = /^(A|B|AB|O)([+-]|POSITIVE|NEGATIVE)?$/.exec(cleaned);
  if (!match) return titleWord(raw);
  const sign = match[2];
  if (!sign) return match[1];
  return `${match[1]}${sign === 'POSITIVE' || sign === '+' ? '+' : '-'}`;
}

/** "general" and "GENERAL" are one category. */
function titleWord(raw: string): string {
  return raw
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/* -------------------------------------------------------------------------- */
/* The analysis                                                                */
/* -------------------------------------------------------------------------- */

export async function getStaffAnalytics(): Promise<StaffAnalytics> {
  const supabase = await createClient();
  const now = Date.now();
  const since = isoDate(now - WINDOW_DAYS * DAY);
  const today = isoDate(now);
  const monthStart = new Date(now);
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  /**
   * The establishment, on exactly the terms `staff_dashboard()` counts it:
   * active records only. Any other predicate here and the hero and the panels
   * below it would disagree about how big the staffroom is, which is the one
   * thing a dashboard may never do.
   */
  const establishmentRead = readPaged<EstablishmentMember>(
    (from, to) =>
      supabase
        .from('staff')
        // Spelled out rather than assembled from a constant: postgrest-js parses
        // this string at the type level, and a `string` it cannot read literally
        // types the whole result as an error.
        .select(
          'id, employee_no, first_name, last_name, gender, dob, email, phone, department_id, department, designation_id, designation, reporting_head_id, date_of_joining, login_enabled, photo_url, documents, details, created_at',
        )
        .eq('status', 'active')
        .order('id')
        .range(from, to),
    4,
  );

  /**
   * One head count of the staff register, per status. Counts only — no rows
   * travel, which is what makes reading a month of the whole staffroom's
   * attendance cost four round trips rather than several thousand rows.
   */
  const attendanceCount = async (
    status: 'present' | 'absent' | 'leave' | 'holiday',
  ): Promise<number> => {
    const { count } = await supabase
      .from('staff_attendance_days')
      .select('id', { count: 'exact', head: true })
      .gte('date', since)
      .eq('status', status);
    return count ?? 0;
  };

  /**
   * Present days worth less than a whole one (0630): a half-day status, or the
   * shift rules' half day and "no day" (0382). `day_value` is 0.5 or 0 on those
   * and 1 or null on a full day, so two head counts say what to take off — the
   * same rule as `attendanceCredit`, without reading the month.
   */
  const shortCount = async (value: number): Promise<number> => {
    const { count } = await supabase
      .from('staff_attendance_days')
      .select('id', { count: 'exact', head: true })
      .gte('date', since)
      .eq('status', 'present')
      .eq('day_value', value);
    return count ?? 0;
  };

  const [
    { rows: establishment, capped: truncated },
    extras,
    departmentRows,
    absences,
    present,
    absent,
    onLeave,
    holiday,
    leavePending,
    leaveDecided,
    leaveOut,
    assignedRows,
    exitRows,
    halfDays,
    noDays,
  ] = await Promise.all([
    establishmentRead,
    readExtras(now),
    supabase
      .from('departments')
      .select('id, name, head_staff_id')
      .order('name')
      .then((result) => result.data ?? []),
    // Absences only, not the whole register: these rows exist to name the
    // people behind the number, and the four counts below already answer the
    // shape of the month.
    readPaged<{ staff_id: string; date: string }>(
      (from, to) =>
        supabase
          .from('staff_attendance_days')
          .select('staff_id, date')
          .gte('date', since)
          .eq('status', 'absent')
          .order('staff_id')
          .range(from, to),
      4,
    ),
    attendanceCount('present'),
    attendanceCount('absent'),
    attendanceCount('leave'),
    attendanceCount('holiday'),
    supabase
      .from('leave_requests')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending' satisfies LeaveStatus)
      .then((result) => result.count ?? 0),
    supabase
      .from('leave_requests')
      .select('id', { count: 'exact', head: true })
      .gte('decided_at', monthStart.toISOString())
      .then((result) => result.count ?? 0),
    supabase
      .from('leave_requests')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'approved' satisfies LeaveStatus)
      .lte('start_date', today)
      .gte('end_date', today)
      .then((result) => result.count ?? 0),
    supabase
      .from('leave_policy_assignments')
      .select('staff_id')
      .is('effective_to', null)
      .then((result) => result.data ?? []),
    supabase
      .from('staff_exits')
      .select('id, staff_id, status, last_working_day, reason')
      .order('requested_at', { ascending: false })
      .limit(6)
      .then((result) => result.data ?? []),
    shortCount(0.5),
    shortCount(0),
  ]);

  const byId = new Map(establishment.map((person) => [person.id, person]));

  /**
   * Exits reach back past the active establishment on purpose — somebody who
   * has been relieved is already inactive, so their name is not in `byId` and
   * has to be fetched. Six ids at most, because the panel shows six.
   */
  const exitIds = exitRows.map((row) => row.staff_id).filter((id) => !byId.has(id));
  const exitNames = new Map<string, { name: string; department: string | null }>();
  if (exitIds.length > 0) {
    const { data } = await supabase
      .from('staff')
      .select('id, first_name, last_name, department')
      .in('id', exitIds);
    for (const row of data ?? []) {
      exitNames.set(row.id, {
        name: fullName(row.first_name, row.last_name),
        department: row.department,
      });
    }
  }

  const counts = { present, absent, leave: onLeave, holiday };
  const marked = present + absent + onLeave + holiday;
  // Holidays are excluded from the denominator: a school closed on Sunday has
  // not had a poor attendance week.
  const workingDays = present + absent + onLeave;

  const assigned = new Set(assignedRows.map((row) => row.staff_id));

  return {
    establishment,
    truncated,
    departments: departmentLoads(establishment, departmentRows, byId),
    departmentsWithoutHead: departmentRows.filter((row) => !row.head_staff_id).length,
    unassignedToDepartment: establishment.filter((person) => !person.department_id).length,
    gender: tally(establishment, (person) => person.gender, titleWord, 4),
    ages: ageBands(establishment, now),
    medianAge: median(
      establishment
        .map((person) => ageInYears(person.dob, new Date(now)))
        .filter((age): age is number => age !== null),
    ),
    service: serviceBands(establishment, now),
    medianServiceYears: median(
      establishment
        .map((person) => serviceYears(person.date_of_joining, now))
        .filter((years): years is number => years !== null),
    ),
    birthdays: birthdays(establishment, now),
    birthdaysThisMonth: inThisMonth(establishment, now, (person) => person.dob),
    anniversariesThisMonth: inThisMonth(establishment, now, (person) => person.date_of_joining),
    employmentTypes: employmentTypes(establishment),
    qualifications: tally(
      establishment,
      (person) => detail(person.details, 'highest_qualification'),
      titleWord,
      8,
    ),
    blood: tally(establishment, (person) => detail(person.details, 'blood_group'), normaliseBlood, 10),
    categories: tally(establishment, (person) => detail(person.details, 'category'), titleWord, 6),
    contractsEnding: contractsEnding(establishment, now),
    gaps: {
      employeeNo: establishment.filter((person) => !person.employee_no).length,
      department: establishment.filter((person) => !person.department_id).length,
      designation: establishment.filter((person) => !person.designation_id).length,
      joiningDate: establishment.filter((person) => !person.date_of_joining).length,
      phone: establishment.filter((person) => !person.phone).length,
      photo: establishment.filter((person) => !person.photo_url).length,
      reportingHead: establishment.filter((person) => !person.reporting_head_id).length,
      dob: establishment.filter((person) => !person.dob).length,
    },
    reach: {
      phone: establishment.filter((person) => Boolean(person.phone)).length,
      email: establishment.filter((person) => Boolean(person.email)).length,
      photo: establishment.filter((person) => Boolean(person.photo_url)).length,
      login: establishment.filter((person) => person.login_enabled).length,
    },
    attendance: {
      days: WINDOW_DAYS,
      counts,
      marked,
      // Days worked, not days present: a half day counts half (0630).
      presentRate: workingDays > 0 ? (present - halfDays * 0.5 - noDays) / workingDays : null,
      worst: absenceLeaders(absences.rows, byId),
    },
    absenceTrend: absenceTrend(absences.rows, now),
    leave: {
      pending: leavePending,
      decidedThisMonth: leaveDecided,
      outToday: leaveOut,
      unassigned: establishment.filter((person) => !assigned.has(person.id)).length,
    },
    leaveBook: leaveBook(extras.balances, extras.taken),
    exits: exitRows.map((row) => {
      const person = byId.get(row.staff_id);
      const known = person
        ? { name: fullName(person.first_name, person.last_name), department: person.department }
        : exitNames.get(row.staff_id);
      return {
        id: row.id,
        name: known?.name ?? 'Staff record removed',
        department: known?.department ?? null,
        status: row.status,
        lastWorkingDay: row.last_working_day,
        reason: row.reason,
      };
    }),
    weekly: weekly(establishment, now),
    anniversaries: anniversaries(establishment, now),
    documents: documentLoad(establishment),
    statutory: {
      pan: establishment.filter((person) => detail(person.details, 'pan_number')).length,
      aadhaar: establishment.filter((person) => detail(person.details, 'aadhaar_number')).length,
      pf: establishment.filter((person) => detail(person.details, 'pf_number')).length,
      esi: establishment.filter((person) => detail(person.details, 'esi_number')).length,
      // Both halves or neither: an account number without an IFSC cannot be
      // paid to, so counting it as banked would overstate what payroll can do.
      bank: establishment.filter(
        (person) =>
          detail(person.details, 'bank_account_number') && detail(person.details, 'bank_ifsc'),
      ).length,
      emergency: establishment.filter(
        (person) =>
          detail(person.details, 'emergency_contact_name') &&
          detail(person.details, 'emergency_contact_phone'),
      ).length,
      address: establishment.filter(
        (person) =>
          detail(person.details, 'current_address') ?? detail(person.details, 'permanent_address'),
      ).length,
    },
    payroll: {
      onStructure: establishment.filter((person) => extras.onStructure.has(person.id)).length,
      latestCycle: extras.latestCycle,
      loans: extras.loans,
    },
    teaching: teachingLoad(extras.teaching, byId),
    inactive: inactiveLoad(extras.inactive),
    experience: experienceBands(establishment),
    maritalStatus: tally(
      establishment,
      (person) => detail(person.details, 'marital_status'),
      titleWord,
      4,
    ),
    religion: tally(establishment, (person) => detail(person.details, 'religion'), titleWord, 8),
    shifts: tally(establishment, (person) => detail(person.details, 'work_shift'), titleWord, 6),
  };
}

/* -------------------------------------------------------------------------- */
/* The second read                                                             */
/* -------------------------------------------------------------------------- */

/** A ledger line as the balances view hands it over. */
interface BalanceRow {
  staff_id: string;
  leave_type_name: string;
  counts_toward_balance: boolean;
  leave_year: number;
  entitled: number;
  availed: number;
  available: number;
}

/** One approved application, reduced to what the by-type split needs. */
interface TakenRow {
  leave_type: string;
  total_days: number;
}

interface TeachingRead {
  sections: { class_teacher_id: string | null; assistant_class_teacher_id: string | null }[];
  /** Allocation id → weekly periods, so a teacher's load can be summed. */
  periods: Map<string, number>;
  allocations: { class_subject_id: string; staff_id: string }[];
}

interface InactiveRow {
  id: string;
  first_name: string;
  last_name: string | null;
  department: string | null;
  details: DetailsBag;
  updated_at: string;
}

interface Extras {
  balances: BalanceRow[];
  taken: TakenRow[];
  onStructure: Set<string>;
  latestCycle: PayrollLoad['latestCycle'];
  loans: PayrollLoad['loans'];
  teaching: TeachingRead;
  inactive: InactiveRow[];
}

/**
 * Everything the establishment read cannot answer on its own.
 *
 * Kept behind one function rather than spliced into the caller's `Promise.all`
 * for two reasons: the destructure up there is already long enough to lose an
 * entry in, and payroll needs a second hop — the latest cycle has to be known
 * before its payslips can be counted — which reads badly as a flat list.
 *
 * Every read here is nullable by design. A school that has never run payroll
 * has no cycles, one that has not published a timetable has no allocations, and
 * neither is an error: the panel says which setting is empty instead.
 */
async function readExtras(now: number): Promise<Extras> {
  const supabase = await createClient();
  const since = isoDate(now - 365 * DAY);

  // The teaching load is the one session-scoped thing on this page. Null means
  // a school with no academic year set up at all, in which case the allocations
  // are read unfiltered rather than not at all.
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  const classSubjects = supabase
    .from('class_subjects')
    .select('id, weekly_periods, academic_session_id');

  const [
    balances,
    taken,
    structures,
    cycleRow,
    loanRows,
    sections,
    subjectRows,
    teacherRows,
    inactive,
  ] = await Promise.all([
    readPaged<BalanceRow>(
      (from, to) =>
        supabase
          .from('vw_staff_leave_balances')
          .select(
            'staff_id, leave_type_name, counts_toward_balance, leave_year, entitled, availed, available',
          )
          .order('staff_id')
          .range(from, to),
      4,
    ).then((result) => result.rows),
    readPaged<TakenRow>(
      (from, to) =>
        supabase
          .from('leave_requests')
          .select('leave_type, total_days')
          .eq('status', 'approved' satisfies LeaveStatus)
          .gte('start_date', since)
          .order('id')
          .range(from, to),
      4,
    ).then((result) => result.rows),
    // `effective_to is null` is what "current" means here — `save_salary_structure`
    // closes the previous row rather than deleting it, so a staff member with
    // three revisions has exactly one open structure.
    supabase
      .from('salary_structures')
      .select('staff_id')
      .is('effective_to', null)
      .then((result) => result.data ?? []),
    supabase
      .from('payroll_cycles')
      .select('id, month, status')
      .order('month', { ascending: false })
      .limit(1)
      .maybeSingle()
      .then((result) => result.data),
    supabase
      .from('vw_staff_loan_outstanding')
      .select('staff_id, status, outstanding')
      .eq('status', 'active')
      .then((result) => result.data ?? []),
    supabase
      .from('sections')
      .select('class_teacher_id, assistant_class_teacher_id')
      .then((result) => result.data ?? []),
    (sessionId ? classSubjects.eq('academic_session_id', sessionId) : classSubjects).then(
      (result) => result.data ?? [],
    ),
    supabase
      .from('class_subject_teachers')
      .select('class_subject_id, staff_id')
      .then((result) => result.data ?? []),
    // Inactive staff are outside the establishment by definition, so they are
    // read separately and never fold into a figure the hero also counts.
    supabase
      .from('staff')
      .select('id, first_name, last_name, department, details, updated_at')
      .eq('status', 'inactive')
      .order('updated_at', { ascending: false })
      .limit(PAGE)
      .then((result) => (result.data ?? []) as InactiveRow[]),
  ]);

  const periods = new Map(
    subjectRows.map((row) => [row.id, Number(row.weekly_periods ?? 0)] as const),
  );

  // The payslips of the latest run, once there is a run to count them for.
  let latestCycle: PayrollLoad['latestCycle'] = null;
  if (cycleRow) {
    const { data: items } = await supabase
      .from('payroll_items')
      .select('net')
      .eq('cycle_id', cycleRow.id);
    const rows = items ?? [];
    latestCycle = {
      month: cycleRow.month,
      status: cycleRow.status,
      staff: rows.length,
      net: rows.reduce((sum, row) => sum + Number(row.net ?? 0), 0),
    };
  }

  return {
    balances,
    taken,
    onStructure: new Set(structures.map((row) => row.staff_id)),
    latestCycle,
    loans: {
      active: loanRows.length,
      outstanding: loanRows.reduce((sum, row) => sum + Number(row.outstanding ?? 0), 0),
      borrowers: new Set(loanRows.map((row) => row.staff_id)).size,
    },
    teaching: {
      sections,
      periods,
      // Only allocations that still exist this session: a teacher row whose
      // class-subject belongs to last year would otherwise inflate the load.
      allocations: teacherRows.filter((row) => periods.has(row.class_subject_id)),
    },
    inactive,
  };
}

/* -------------------------------------------------------------------------- */
/* The panels                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Departments with their strength and their head.
 *
 * Every department is listed, including the empty ones — a department nobody is
 * in is a setting somebody should either fill or delete, and dropping it from
 * the list is how it survives for years.
 */
function departmentLoads(
  establishment: EstablishmentMember[],
  departments: { id: string; name: string; head_staff_id: string | null }[],
  byId: Map<string, EstablishmentMember>,
): DepartmentLoad[] {
  const strength = new Map<string, number>();
  for (const person of establishment) {
    if (!person.department_id) continue;
    strength.set(person.department_id, (strength.get(person.department_id) ?? 0) + 1);
  }

  return departments
    .map((row) => {
      const head = row.head_staff_id ? byId.get(row.head_staff_id) : undefined;
      return {
        id: row.id,
        name: row.name,
        strength: strength.get(row.id) ?? 0,
        headName: head ? fullName(head.first_name, head.last_name) : null,
      };
    })
    .sort((a, b) => b.strength - a.strength || a.name.localeCompare(b.name));
}

/** Age in bands a staffroom is actually described in. */
function ageBands(establishment: EstablishmentMember[], now: number): DashPoint[] {
  const bands = [
    { label: 'Under 25', min: 0, max: 24 },
    { label: '25–34', min: 25, max: 34 },
    { label: '35–44', min: 35, max: 44 },
    { label: '45–54', min: 45, max: 54 },
    { label: '55 and over', min: 55, max: 200 },
  ];

  const counts = bands.map((band) => ({ label: band.label, value: 0 }));
  let unknown = 0;

  for (const person of establishment) {
    const age = ageInYears(person.dob, new Date(now));
    if (age === null) {
      unknown += 1;
      continue;
    }
    const at = bands.findIndex((band) => age >= band.min && age <= band.max);
    if (at >= 0) counts[at].value += 1;
  }

  const used = counts.filter((band) => band.value > 0);
  return unknown > 0 ? [...used, { label: 'No date of birth', value: unknown }] : used;
}

/** Whole years between joining and today, or null when the date is missing. */
function serviceYears(joined: string | null, now: number): number | null {
  if (!joined) return null;
  const at = Date.parse(joined);
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.floor((now - at) / (365.25 * DAY)));
}

/**
 * Length of service, in bands.
 *
 * The band that matters is the first one: a staffroom where half the people
 * joined inside a year is a staffroom with a retention problem, and no total
 * anywhere else on the page says so.
 */
function serviceBands(establishment: EstablishmentMember[], now: number): DashPoint[] {
  const bands = [
    { label: 'Under a year', min: 0, max: 0 },
    { label: '1–2 years', min: 1, max: 2 },
    { label: '3–5 years', min: 3, max: 5 },
    { label: '6–10 years', min: 6, max: 10 },
    { label: 'Over 10 years', min: 11, max: 200 },
  ];

  const counts = bands.map((band) => ({ label: band.label, value: 0 }));
  let unknown = 0;

  for (const person of establishment) {
    const years = serviceYears(person.date_of_joining, now);
    if (years === null) {
      unknown += 1;
      continue;
    }
    const at = bands.findIndex((band) => years >= band.min && years <= band.max);
    if (at >= 0) counts[at].value += 1;
  }

  const used = counts.filter((band) => band.value > 0);
  return unknown > 0 ? [...used, { label: 'No joining date', value: unknown }] : used;
}

/**
 * The next month of birthdays, soonest first.
 *
 * Wraps the year end: a birthday on 2 January read on 20 December is eleven
 * days away, not three hundred and fifty-four.
 */
function birthdays(establishment: EstablishmentMember[], now: number): Birthday[] {
  const today = new Date(now);
  const found: Birthday[] = [];

  for (const person of establishment) {
    if (!person.dob) continue;
    const dob = new Date(person.dob);
    if (Number.isNaN(dob.getTime())) continue;

    const next = new Date(today.getFullYear(), dob.getMonth(), dob.getDate());
    if (next.getTime() < new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) {
      next.setFullYear(today.getFullYear() + 1);
    }

    const inDays = Math.round(
      (next.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) /
        DAY,
    );
    if (inDays > HORIZON_DAYS) continue;

    found.push({
      id: person.id,
      name: fullName(person.first_name, person.last_name),
      department: person.department,
      on: next.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }),
      inDays,
      turning: next.getFullYear() - dob.getFullYear() || null,
    });
  }

  return found.sort((a, b) => a.inDays - b.inDays).slice(0, 8);
}

/** How many of a date field fall in the current calendar month. */
function inThisMonth(
  establishment: EstablishmentMember[],
  now: number,
  pick: (person: EstablishmentMember) => string | null,
): number {
  const month = new Date(now).getMonth();
  let count = 0;
  for (const person of establishment) {
    const raw = pick(person);
    if (!raw) continue;
    const at = new Date(raw);
    if (!Number.isNaN(at.getTime()) && at.getMonth() === month) count += 1;
  }
  return count;
}

/** Full time, part time, contract, visiting — as a share of the staffroom. */
function employmentTypes(establishment: EstablishmentMember[]): DashSlice[] {
  const counts = new Map<string, number>();
  let unrecorded = 0;

  for (const person of establishment) {
    const type = detail(person.details, 'employment_type');
    if (!type) {
      unrecorded += 1;
      continue;
    }
    const label = titleWord(type);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }

  const slices = [...counts.entries()]
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);

  return unrecorded > 0 ? [...slices, { name: 'Not recorded', value: unrecorded }] : slices;
}

/**
 * Contracts running out inside the window.
 *
 * The one panel on this page with a deadline attached. A contract that lapses
 * unnoticed is somebody teaching without one, which is a compliance problem
 * before it is an HR one — and the date lives in the `details` bag, where
 * nothing else on any screen surfaces it.
 */
function contractsEnding(establishment: EstablishmentMember[], now: number): ContractEnding[] {
  const startOfToday = new Date(new Date(now).toDateString()).getTime();
  const found: ContractEnding[] = [];

  for (const person of establishment) {
    const raw = detail(person.details, 'contract_end_date');
    if (!raw) continue;
    const at = Date.parse(raw);
    if (Number.isNaN(at)) continue;

    const inDays = Math.round((at - startOfToday) / DAY);
    // Ones already past are kept: a contract that expired last week is more
    // urgent than one expiring next month, not less.
    if (inDays > 90) continue;

    found.push({
      id: person.id,
      name: fullName(person.first_name, person.last_name),
      department: person.department,
      designation: person.designation,
      endsOn: raw,
      inDays,
    });
  }

  return found.sort((a, b) => a.inDays - b.inDays).slice(0, 8);
}

/** Who was marked absent most often in the window. */
function absenceLeaders(
  rows: { staff_id: string }[],
  byId: Map<string, EstablishmentMember>,
): AbsenceLeader[] {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.staff_id, (counts.get(row.staff_id) ?? 0) + 1);

  return [...counts.entries()]
    .map(([id, days]) => {
      const person = byId.get(id);
      return {
        id,
        name: person ? fullName(person.first_name, person.last_name) : 'No longer on the staff',
        department: person?.department ?? null,
        days,
      };
    })
    // One absence is a day off, not a pattern. The panel is about the tail.
    .filter((row) => row.days > 1)
    .sort((a, b) => b.days - a.days)
    .slice(0, 6);
}

/**
 * Absences per day across the window, oldest first.
 *
 * The 30-day rate says whether the month was good. This says whether it was
 * evenly good — a fortnight of ones and a single day where eleven people were
 * out average to the same number and are not the same staffroom.
 */
function absenceTrend(rows: { date: string }[], now: number): DashPoint[] {
  const start = new Date(new Date(now).toDateString()).getTime() - (WINDOW_DAYS - 1) * DAY;
  const buckets = Array.from({ length: WINDOW_DAYS }, (_, index) => ({
    label: new Date(start + index * DAY).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
    }),
    value: 0,
  }));

  for (const row of rows) {
    const at = Date.parse(row.date);
    if (Number.isNaN(at)) continue;
    const index = Math.round((at - start) / DAY);
    if (index < 0 || index >= WINDOW_DAYS) continue;
    buckets[index].value += 1;
  }

  return buckets;
}

/**
 * Joining anniversaries falling inside the window, soonest first.
 *
 * Wraps the year end the same way birthdays do, and drops the day somebody
 * joined: a person in their first week has no anniversary to mark, and listing
 * "0 years" beside four people completing a decade reads as a bug.
 */
function anniversaries(establishment: EstablishmentMember[], now: number): Anniversary[] {
  const today = new Date(now);
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const found: Anniversary[] = [];

  for (const person of establishment) {
    if (!person.date_of_joining) continue;
    const joined = new Date(person.date_of_joining);
    if (Number.isNaN(joined.getTime())) continue;

    const next = new Date(today.getFullYear(), joined.getMonth(), joined.getDate());
    if (next.getTime() < midnight) next.setFullYear(today.getFullYear() + 1);

    const inDays = Math.round((next.getTime() - midnight) / DAY);
    if (inDays > HORIZON_DAYS) continue;

    const years = next.getFullYear() - joined.getFullYear();
    if (years < 1) continue;

    found.push({
      id: person.id,
      name: fullName(person.first_name, person.last_name),
      department: person.department,
      designation: person.designation,
      on: next.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }),
      inDays,
      years,
    });
  }

  // A twenty-year anniversary matters more than a one-year one falling the same
  // week, so the tie is broken on length of service rather than alphabetically.
  return found.sort((a, b) => a.inDays - b.inDays || b.years - a.years).slice(0, 8);
}

/** What is scanned into the file drawer, and what is not. */
function documentLoad(establishment: EstablishmentMember[]): StaffDocumentLoad {
  const counts = new Map<string, number>();
  let total = 0;
  let withAny = 0;

  for (const person of establishment) {
    const files = Array.isArray(person.documents) ? person.documents : [];
    if (files.length > 0) withAny += 1;
    total += files.length;

    for (const file of files) {
      const label = file.type?.trim() ? titleWord(file.type.trim()) : 'Untyped';
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }

  return {
    withAny,
    total,
    none: establishment.length - withAny,
    byType: [...counts.entries()]
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8),
  };
}

/**
 * The leave ledger, summed across the establishment.
 *
 * Only the latest generated leave year is read. `generate_leave_balances` leaves
 * every previous year in the table, and adding 2024's entitlement to 2025's
 * would double a quota nobody has.
 */
function leaveBook(balances: BalanceRow[], taken: TakenRow[]): LeaveBook {
  const year = balances.length
    ? balances.reduce((latest, row) => Math.max(latest, Number(row.leave_year)), 0)
    : null;

  const current = year === null ? [] : balances.filter((row) => Number(row.leave_year) === year);

  const lines = new Map<string, LeaveBalanceLine>();
  const exhausted = new Set<string>();

  for (const row of current) {
    const line = lines.get(row.leave_type_name) ?? {
      name: row.leave_type_name,
      entitled: 0,
      availed: 0,
      available: 0,
    };
    line.entitled += Number(row.entitled ?? 0);
    line.availed += Number(row.availed ?? 0);
    line.available += Number(row.available ?? 0);
    lines.set(row.leave_type_name, line);

    // Duty leave and the like do not draw down a quota, so running one to zero
    // means nothing. Only the counted types can be exhausted.
    if (row.counts_toward_balance && Number(row.available ?? 0) <= 0) exhausted.add(row.staff_id);
  }

  const byType = new Map<string, number>();
  let takenDays = 0;
  for (const row of taken) {
    const days = Number(row.total_days ?? 0);
    const label = row.leave_type?.trim() || 'Not typed';
    byType.set(label, (byType.get(label) ?? 0) + days);
    takenDays += days;
  }

  return {
    year,
    lines: [...lines.values()].sort((a, b) => b.entitled - a.entitled || a.name.localeCompare(b.name)),
    onLedger: new Set(current.map((row) => row.staff_id)).size,
    exhausted: exhausted.size,
    takenByType: [...byType.entries()]
      .map(([name, value]) => ({ name, value: Math.round(value * 10) / 10 }))
      .sort((a, b) => b.value - a.value),
    takenDays: Math.round(takenDays * 10) / 10,
  };
}

/** Who holds a class, who teaches a subject, and who is carrying the week. */
function teachingLoad(read: TeachingRead, byId: Map<string, EstablishmentMember>): TeachingLoad {
  const classTeachers = new Set<string>();
  const assistants = new Set<string>();
  let sectionsWithoutTeacher = 0;

  for (const section of read.sections) {
    if (section.class_teacher_id) classTeachers.add(section.class_teacher_id);
    else sectionsWithoutTeacher += 1;
    if (section.assistant_class_teacher_id) assistants.add(section.assistant_class_teacher_id);
  }

  const staffed = new Set<string>();
  const load = new Map<string, { periods: number; subjects: number }>();

  for (const row of read.allocations) {
    staffed.add(row.class_subject_id);
    const entry = load.get(row.staff_id) ?? { periods: 0, subjects: 0 };
    entry.periods += read.periods.get(row.class_subject_id) ?? 0;
    entry.subjects += 1;
    load.set(row.staff_id, entry);
  }

  const busiest = [...load.entries()]
    .map(([id, entry]) => {
      const person = byId.get(id);
      return {
        id,
        name: person ? fullName(person.first_name, person.last_name) : 'No longer on the staff',
        department: person?.department ?? null,
        periods: entry.periods,
        subjects: entry.subjects,
      };
    })
    .sort((a, b) => b.periods - a.periods || b.subjects - a.subjects)
    .slice(0, 6);

  return {
    sections: read.sections.length,
    classTeachers: classTeachers.size,
    assistants: assistants.size,
    sectionsWithoutTeacher,
    allocations: staffed.size,
    unstaffed: read.periods.size - staffed.size,
    teaching: load.size,
    busiest,
  };
}

/** Who has come off the establishment, and out of where. */
function inactiveLoad(rows: InactiveRow[]): InactiveLoad {
  const byDepartment = new Map<string, number>();

  for (const row of rows) {
    const label = row.department?.trim() || 'No department';
    byDepartment.set(label, (byDepartment.get(label) ?? 0) + 1);
  }

  return {
    total: rows.length,
    byDepartment: [...byDepartment.entries()]
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8),
    recent: rows.slice(0, 6).map((row) => ({
      id: row.id,
      name: fullName(row.first_name, row.last_name),
      department: row.department,
      // What HR typed, not when the row was last written — a record edited this
      // morning did not have somebody leave this morning.
      on: detail(row.details, 'date_of_leaving'),
    })),
  };
}

/**
 * Prior experience, in bands.
 *
 * Typed as a number on the form but arriving as whatever JSON held — a string
 * on records saved before the field had a type — so both are read.
 */
function experienceBands(establishment: EstablishmentMember[]): DashPoint[] {
  const bands = [
    { label: 'None', min: 0, max: 0 },
    { label: 'Under 2 years', min: 0.01, max: 1.99 },
    { label: '2–5 years', min: 2, max: 5 },
    { label: '6–10 years', min: 6, max: 10 },
    { label: 'Over 10 years', min: 10.01, max: 100 },
  ];

  const counts = bands.map((band) => ({ label: band.label, value: 0 }));
  let unknown = 0;

  for (const person of establishment) {
    const raw = (person.details ?? {})['previous_experience_years'];
    const years = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
    if (!Number.isFinite(years) || years < 0) {
      unknown += 1;
      continue;
    }
    const at = bands.findIndex((band) => years >= band.min && years <= band.max);
    if (at >= 0) counts[at].value += 1;
  }

  const used = counts.filter((band) => band.value > 0);
  return unknown > 0 ? [...used, { label: 'Not recorded', value: unknown }] : used;
}

/** Joiners per week over the last twelve weeks, oldest first. */
function weekly(establishment: EstablishmentMember[], now: number): DashPoint[] {
  const weeks = 12;
  const buckets = Array.from({ length: weeks }, (_, index) => ({
    label: `${weeks - index}w`,
    value: 0,
  }));

  for (const person of establishment) {
    const raw = person.date_of_joining ?? person.created_at;
    const at = Date.parse(raw);
    if (Number.isNaN(at)) continue;

    const back = Math.floor((now - at) / (7 * DAY));
    if (back < 0 || back >= weeks) continue;
    buckets[weeks - 1 - back].value += 1;
  }

  return buckets;
}
