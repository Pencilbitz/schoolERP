import { createClient } from '@/lib/supabase/server';
import { ageInYears, fullName } from '@/lib/format';
import type {
  AttendanceStatus,
  DashPoint,
  DashSlice,
  DocumentComplianceRow,
  ExitStatus,
  PromotionKind,
  StudentLeaveStatus,
} from '@/types/database';
import { inFeeYear } from '@/features/fees/year-scope';
import { getAcademicYear } from '@/lib/academic-year';

/**
 * What the students dashboard knows beyond `students_dashboard()`.
 *
 * The RPC counts the roll: how many, in which class, how many records are
 * missing a class or a roll number. That answers "how big is the school" and
 * stops. Everything here answers the questions a head asks next and cannot read
 * off a total — which section is over its capacity, whose birthday is this
 * week, which children have missed a fortnight of school, how much of the roll
 * can actually be reached by telephone, and how the year's roll was formed
 * (admitted, promoted, or promoted on a condition nobody has cleared).
 *
 * Computed here rather than in SQL for the same reason the admission analytics
 * are: every figure is derived from rows the caller can already see, so nothing
 * needs a `security definer` function to widen its view, and a class teacher
 * whose RLS shows them two sections gets an honest two sections rather than a
 * school-wide number they are not entitled to.
 *
 * The consequence is that a panel can be empty for two very different reasons —
 * nothing recorded, or nothing this reader may see — and the page says which by
 * naming the setting or the page that would fill it.
 */

/* -------------------------------------------------------------------------- */
/* The roll                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The student columns the analysis reads. Selected once, walked many times.
 *
 * Deliberately not `StudentRow`: a roll of two thousand children carries the
 * whole `details` bag and both parents' photograph URLs with it, and none of
 * the twenty panels below reads any of them.
 */
export interface RollStudent {
  id: string;
  first_name: string;
  last_name: string | null;
  admission_no: string | null;
  dob: string | null;
  class_id: string | null;
  class_name: string | null;
  section_id: string | null;
  section: string | null;
  roll_no: number | null;
  house_id: string | null;
  fee_category_id: string | null;
  religion: string | null;
  blood_group: string | null;
  date_of_admission: string | null;
  photo_url: string | null;
  phone: string | null;
  email: string | null;
  guardian_phone: string | null;
  login_enabled: boolean;
  promoted_from_id: string | null;
  promotion_kind: PromotionKind | null;
  provisional_cleared_at: string | null;
  created_at: string;
}

/* -------------------------------------------------------------------------- */
/* What each panel is given                                                    */
/* -------------------------------------------------------------------------- */

export interface ClassLoad {
  id: string | null;
  name: string;
  strength: number;
  /** Sections the school has declared under this class, not sections in use. */
  sections: number;
  capacity: number | null;
  /** Strength against published capacity, 0–1 and beyond. Null with no capacity. */
  fill: number | null;
}

export interface SectionLoad {
  id: string;
  /** "VII B" — the label a registrar says out loud. */
  name: string;
  className: string;
  strength: number;
  capacity: number | null;
  hasTeacher: boolean;
}

export interface Birthday {
  id: string;
  name: string;
  className: string | null;
  /** The birthday itself this year, as an ISO date. */
  on: string;
  /** Days from today; 0 is today. */
  inDays: number;
  /** The age they are turning, where the year of birth is known. */
  turning: number | null;
}

export interface ChronicAbsentee {
  id: string;
  name: string;
  className: string | null;
  absences: number;
}

export interface AttendanceLoad {
  /** Register rows written in the window, holidays included. */
  marked: number;
  counts: Partial<Record<AttendanceStatus, number>>;
  /** Present or late, as a share of the days somebody was expected. Null when nothing is marked. */
  presentRate: number | null;
  chronic: ChronicAbsentee[];
  /** True when the absence read hit its page cap, so `chronic` is a floor. */
  partial: boolean;
  days: number;
}

export interface DocumentLoad {
  /** Checklist lines that are compulsory rather than merely offered. */
  required: number;
  applicable: number;
  collected: number;
  softCopy: number;
  missing: number;
  expiringSoon: number;
  expired: number;
  /** The documents most often still missing, worst first. */
  worst: DashPoint[];
}

export interface ExitLine {
  id: string;
  name: string;
  className: string | null;
  status: ExitStatus;
  leavingDate: string;
  reason: string;
}

export interface LeaveLoad {
  pending: number;
  decidedThisMonth: number;
  /** Children on approved leave that covers today. */
  outToday: number;
}

export interface StudentsAnalytics {
  /** Every active, un-promoted child of the session — the same roll the RPC counts. */
  roll: RollStudent[];
  /** True when the roll read hit its page cap and every derived figure is a floor. */
  truncated: boolean;
  classes: ClassLoad[];
  sections: SectionLoad[];
  sectionsWithoutTeacher: number;
  unsectioned: number;
  ages: DashPoint[];
  medianAge: number | null;
  birthdays: Birthday[];
  birthdaysThisMonth: number;
  houses: DashSlice[];
  housesUnassigned: number;
  categories: DashSlice[];
  blood: DashPoint[];
  religion: DashPoint[];
  formation: { admitted: number; promoted: number; provisional: number; provisionalOpen: number };
  /** How much of the roll each contact route can actually reach. */
  reach: {
    guardianPhone: number;
    anyPhone: number;
    email: number;
    photo: number;
    dob: number;
    admissionNo: number;
    house: number;
    login: number;
  };
  attendance: AttendanceLoad;
  transport: { riders: number; pickup: number; drop: number; both: number };
  documents: DocumentLoad;
  leave: LeaveLoad;
  exits: ExitLine[];
  inactive: DashPoint[];
  /** Admissions per week over the last twelve weeks, oldest first. */
  weekly: DashPoint[];
}

/* -------------------------------------------------------------------------- */
/* Small arithmetic                                                            */
/* -------------------------------------------------------------------------- */

const DAY = 86_400_000;

/** The attendance and absence windows, in days. Stated once so the panels agree. */
const WINDOW_DAYS = 30;

/**
 * PostgREST caps a response at `max_rows` — 1000 in `supabase/config.toml` — so
 * a school of twelve hundred children would silently lose the last two hundred
 * from every figure on this page. Everything that can exceed that is read in
 * pages, and the page cap is reported rather than hidden.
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

/**
 * A free-text answer folded to one spelling, with "not recorded" kept separate.
 *
 * Blood group and religion are typed by hand on the admission form, so a school
 * has "O+", "o+ve" and "O Positive" for the same children. Three spellings of
 * one answer is a data-entry report, not a demographic — but an empty cell is a
 * real answer and is counted as its own bucket rather than dropped.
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

/* -------------------------------------------------------------------------- */
/* The analysis                                                                */
/* -------------------------------------------------------------------------- */

export async function getStudentsAnalytics(sessionId: string | null): Promise<StudentsAnalytics> {
  const supabase = await createClient();
  const now = Date.now();
  const since = isoDate(now - WINDOW_DAYS * DAY);
  const today = isoDate(now);

  /**
   * The roll, on exactly the terms `students_dashboard()` counts it: active,
   * not yet promoted out of the session. Any other predicate here and the hero
   * and the panels below it would disagree about how big the school is, which
   * is the one thing a dashboard may never do.
   */
  const rollRead = readPaged<RollStudent>((from, to) => {
    let query = supabase
      .from('students')
      // Spelled out rather than assembled from a constant: postgrest-js parses
      // this string at the type level, and a `string` it cannot read literally
      // types the whole result as an error. `RollStudent` is the contract that
      // keeps this list and the analysis honest with each other.
      .select(
        'id, first_name, last_name, admission_no, dob, class_id, class_name, section_id, section, roll_no, house_id, fee_category_id, religion, blood_group, date_of_admission, photo_url, phone, email, guardian_phone, login_enabled, promoted_from_id, promotion_kind, provisional_cleared_at, created_at',
      )
      .eq('status', 'active')
      .eq('promoted', false)
      .order('id');
    if (sessionId) query = query.eq('academic_session_id', sessionId);
    return query.range(from, to);
  }, 8);

  /**
   * One head count of the register, per status. Counts only — no rows travel,
   * which is what makes reading a month of a whole school's attendance cost
   * five round trips rather than thirty thousand rows.
   */
  const attendanceCount = async (status: AttendanceStatus): Promise<number> => {
    let query = supabase
      .from('attendance')
      .select('id', { count: 'exact', head: true })
      .gte('date', since)
      .eq('status', status);
    if (sessionId) query = query.eq('academic_session_id', sessionId);
    const { count } = await query;
    return count ?? 0;
  };

  /**
   * Present-or-late rows worth less than a whole day — a half-day status
   * (0630). Two more head counts rather than rows: `day_value` is only ever
   * 0.5 or 0 when it is set, null being a whole day, so these say exactly what
   * to take off the present count for the rate. Same rule as `attendanceCredit`.
   */
  const shortCount = async (value: number): Promise<number> => {
    let query = supabase
      .from('attendance')
      .select('id', { count: 'exact', head: true })
      .gte('date', since)
      .in('status', ['present', 'late'])
      .eq('day_value', value);
    if (sessionId) query = query.eq('academic_session_id', sessionId);
    const { count } = await query;
    return count ?? 0;
  };

  const [
    { rows: roll, capped: truncated },
    classRows,
    sectionRows,
    houseRows,
    categoryRows,
    absences,
    present,
    absent,
    late,
    onLeave,
    holiday,
    riders,
    compliance,
    leavePending,
    leaveDecided,
    leaveOut,
    exitRows,
    inactiveRows,
    halfDays,
    noDays,
  ] = await Promise.all([
    // The roll is read alongside the rest rather than before it: nothing in
    // this list depends on it, and waiting for two pages of students before
    // asking the register a question costs a round trip for nothing.
    rollRead,
    sessionId
      ? supabase
          .from('classes')
          .select('id, name, sort_order, total_capacity')
          .eq('academic_session_id', sessionId)
          .order('sort_order')
          .then((result) => result.data ?? [])
      : Promise.resolve([]),
    supabase
      .from('sections')
      .select('id, class_id, name, capacity, class_teacher_id, sort_order')
      .order('sort_order')
      .then((result) => result.data ?? []),
    supabase
      .from('houses')
      .select('id, name, sort_order')
      .order('sort_order')
      .then((result) => result.data ?? []),
    inFeeYear(
      supabase.from('student_fee_categories').select('id, name, archived_at'),
      (await getAcademicYear()).selected?.id ?? null,
    ).then((result) => result.data ?? []),
    // Absences only, not the whole register: a month of a thousand children is
    // thirty thousand rows, and the four counts below already answer the shape
    // of the month. These rows exist to name the children behind the number.
    readPaged<{ student_id: string }>((from, to) => {
      let query = supabase
        .from('attendance')
        .select('student_id')
        .gte('date', since)
        .eq('status', 'absent')
        .order('student_id');
      if (sessionId) query = query.eq('academic_session_id', sessionId);
      return query.range(from, to);
    }, 6),
    attendanceCount('present'),
    attendanceCount('absent'),
    attendanceCount('late'),
    attendanceCount('leave'),
    attendanceCount('holiday'),
    readPaged<{ student_id: string; direction: string }>(
      (from, to) =>
        supabase
          .from('transport_assignments')
          .select('student_id, direction')
          .is('ends_on', null)
          .order('student_id')
          .range(from, to),
      4,
    ),
    supabase
      .rpc('student_document_compliance', { p_session_id: sessionId })
      .then((result) => (result.data ?? []) as DocumentComplianceRow[]),
    supabase
      .from('student_leave_requests')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending' satisfies StudentLeaveStatus)
      .then((result) => result.count ?? 0),
    supabase
      .from('student_leave_requests')
      .select('id', { count: 'exact', head: true })
      .gte('decided_at', new Date(now - WINDOW_DAYS * DAY).toISOString())
      .then((result) => result.count ?? 0),
    supabase
      .from('student_leave_requests')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'approved' satisfies StudentLeaveStatus)
      .lte('start_date', today)
      .gte('end_date', today)
      .then((result) => result.count ?? 0),
    supabase
      .from('student_exits')
      .select('id, student_id, status, leaving_date, reason')
      .order('requested_at', { ascending: false })
      .limit(6)
      .then((result) => result.data ?? []),
    readPaged<{ inactive_type: string | null }>(
      (from, to) => {
        let query = supabase.from('students').select('inactive_type').eq('status', 'inactive').order('id');
        if (sessionId) query = query.eq('academic_session_id', sessionId);
        return query.range(from, to);
      },
      3,
    ),
    shortCount(0.5),
    shortCount(0),
  ]);

  const byId = new Map(roll.map((student) => [student.id, student]));

  /**
   * Exits reach back past the active roll on purpose — a child whose transfer
   * certificate has been issued is already inactive, so their name is not in
   * `byId` and has to be fetched. Six ids at most, because the panel shows six.
   */
  const exitIds = exitRows.map((row) => row.student_id).filter((id) => !byId.has(id));
  const exitNames = new Map<string, { name: string; className: string | null }>();
  if (exitIds.length > 0) {
    const { data } = await supabase
      .from('students')
      .select('id, first_name, last_name, class_name, section')
      .in('id', exitIds);
    for (const row of data ?? []) {
      exitNames.set(row.id, {
        name: fullName(row.first_name, row.last_name),
        className: [row.class_name, row.section].filter(Boolean).join(' ') || null,
      });
    }
  }

  const counts: Partial<Record<AttendanceStatus, number>> = {
    present,
    absent,
    late,
    leave: onLeave,
    holiday,
  };

  return {
    roll,
    truncated,
    classes: classLoads(roll, classRows, sectionRows),
    sections: sectionLoads(roll, classRows, sectionRows),
    sectionsWithoutTeacher: sectionRows.filter((row) => !row.class_teacher_id).length,
    unsectioned: roll.filter((student) => !student.section_id).length,
    ages: ageBands(roll, now),
    medianAge: median(
      roll.map((student) => ageInYears(student.dob, new Date(now))).filter((age): age is number => age !== null),
    ),
    birthdays: birthdays(roll, now),
    birthdaysThisMonth: birthdaysInMonth(roll, now),
    houses: houseLoads(roll, houseRows),
    housesUnassigned: roll.filter((student) => !student.house_id).length,
    categories: categoryLoads(roll, categoryRows),
    blood: tally(roll, (student) => student.blood_group, normaliseBlood, 10),
    religion: tally(roll, (student) => student.religion, titleWord, 8),
    formation: formation(roll),
    reach: reach(roll),
    attendance: attendanceLoad(counts, present + late - halfDays * 0.5 - noDays, absences, byId),
    transport: transportLoad(riders.rows),
    documents: documentLoad(compliance),
    leave: { pending: leavePending, decidedThisMonth: leaveDecided, outToday: leaveOut },
    exits: exitRows.map((row) => {
      const student = byId.get(row.student_id);
      const known = student
        ? {
            name: fullName(student.first_name, student.last_name),
            className: [student.class_name, student.section].filter(Boolean).join(' ') || null,
          }
        : exitNames.get(row.student_id);
      return {
        id: row.id,
        name: known?.name ?? 'Student record removed',
        className: known?.className ?? null,
        status: row.status,
        leavingDate: row.leaving_date,
        reason: row.reason,
      };
    }),
    inactive: tally(inactiveRows.rows, (row) => row.inactive_type, titleWord, 8),
    weekly: weekly(roll, now),
  };
}

/* -------------------------------------------------------------------------- */

/**
 * Strength against the capacity each class publishes, in the school's own order.
 *
 * Matched on `class_id` rather than the name: a child whose class was typed as
 * free text and never resolved has no id, and lands in the "Not on a class"
 * row instead of quietly inflating whichever class shares their spelling.
 */
function classLoads(
  roll: RollStudent[],
  classRows: { id: string; name: string; total_capacity: number | null }[],
  sectionRows: { class_id: string }[],
): ClassLoad[] {
  const strength = new Map<string, number>();
  let unplaced = 0;

  for (const student of roll) {
    if (!student.class_id) unplaced += 1;
    else strength.set(student.class_id, (strength.get(student.class_id) ?? 0) + 1);
  }

  const sections = new Map<string, number>();
  for (const row of sectionRows) sections.set(row.class_id, (sections.get(row.class_id) ?? 0) + 1);

  const loads: ClassLoad[] = classRows.map((row) => {
    const count = strength.get(row.id) ?? 0;
    const capacity = row.total_capacity && row.total_capacity > 0 ? row.total_capacity : null;
    return {
      id: row.id,
      name: row.name,
      strength: count,
      sections: sections.get(row.id) ?? 0,
      capacity,
      fill: capacity ? count / capacity : null,
    };
  });

  if (unplaced > 0) {
    loads.push({ id: null, name: 'Not on a class', strength: unplaced, sections: 0, capacity: null, fill: null });
  }

  return loads;
}

/**
 * Every section the school has declared, with what is actually sitting in it.
 *
 * Sections with nobody in them are kept rather than filtered: an empty section
 * in a class that is otherwise full is the thing a registrar is looking for
 * when they ask this question, and dropping it would answer "there is nowhere
 * to put this child" when there is.
 */
function sectionLoads(
  roll: RollStudent[],
  classRows: { id: string; name: string }[],
  sectionRows: { id: string; class_id: string; name: string; capacity: number | null; class_teacher_id: string | null }[],
): SectionLoad[] {
  const strength = new Map<string, number>();
  for (const student of roll) {
    if (student.section_id) strength.set(student.section_id, (strength.get(student.section_id) ?? 0) + 1);
  }

  const classNames = new Map(classRows.map((row) => [row.id, row.name]));

  return sectionRows
    .filter((row) => classNames.has(row.class_id) || classRows.length === 0)
    .map((row) => {
      const className = classNames.get(row.class_id) ?? '';
      return {
        id: row.id,
        name: [className, row.name].filter(Boolean).join(' '),
        className,
        strength: strength.get(row.id) ?? 0,
        capacity: row.capacity && row.capacity > 0 ? row.capacity : null,
        hasTeacher: Boolean(row.class_teacher_id),
      };
    });
}

/**
 * The roll by age, in bands rather than years.
 *
 * A school's ages are a staircase, not a distribution — one bar per year of
 * birth just redraws the class list. The bands are the ones that mean something
 * to somebody planning: pre-primary, primary, middle, secondary, and the two
 * tails that should be near empty and are worth seeing when they are not.
 */
function ageBands(roll: RollStudent[], now: number): DashPoint[] {
  const asOf = new Date(now);
  const bands: { label: string; test: (age: number) => boolean }[] = [
    { label: 'Under 4', test: (age) => age < 4 },
    { label: '4–5', test: (age) => age >= 4 && age <= 5 },
    { label: '6–8', test: (age) => age >= 6 && age <= 8 },
    { label: '9–11', test: (age) => age >= 9 && age <= 11 },
    { label: '12–14', test: (age) => age >= 12 && age <= 14 },
    { label: '15–17', test: (age) => age >= 15 && age <= 17 },
    { label: '18 and over', test: (age) => age >= 18 },
  ];

  const points = bands.map((band) => ({ label: band.label, value: 0 }));
  let unknown = 0;

  for (const student of roll) {
    const age = ageInYears(student.dob, asOf);
    if (age === null) {
      unknown += 1;
      continue;
    }
    const at = bands.findIndex((band) => band.test(age));
    if (at >= 0) points[at].value += 1;
  }

  const used = points.filter((point) => point.value > 0);
  return unknown > 0 ? [...used, { label: 'No date of birth', value: unknown }] : used;
}

/**
 * The next thirty days of birthdays, soonest first.
 *
 * Compared on month and day rather than by adding a year to the date of birth,
 * because 29 February has no counterpart in three years out of four and the
 * arithmetic version quietly moves those children to 1 March. Matching the
 * calendar day means a leap-day child simply does not appear in a common year,
 * which is what a calendar does too.
 */
function birthdays(roll: RollStudent[], now: number): Birthday[] {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);

  const upcoming: Birthday[] = [];

  for (const student of roll) {
    if (!student.dob) continue;
    const born = new Date(student.dob);
    if (Number.isNaN(born.getTime())) continue;

    // This year's occurrence, and next year's if this year's has passed.
    for (const year of [today.getFullYear(), today.getFullYear() + 1]) {
      const on = new Date(year, born.getMonth(), born.getDate());
      // A 29 February date of birth rolls into March in a common year; skip it
      // rather than celebrate it on the wrong day.
      if (on.getMonth() !== born.getMonth()) continue;

      const inDays = Math.round((on.getTime() - today.getTime()) / DAY);
      if (inDays < 0 || inDays > WINDOW_DAYS) continue;

      upcoming.push({
        id: student.id,
        name: fullName(student.first_name, student.last_name),
        className: [student.class_name, student.section].filter(Boolean).join(' ') || null,
        on: isoDate(on.getTime()),
        inDays,
        turning: year - born.getFullYear() || null,
      });
      break;
    }
  }

  return upcoming.sort((a, b) => a.inDays - b.inDays).slice(0, 8);
}

function birthdaysInMonth(roll: RollStudent[], now: number): number {
  const month = new Date(now).getMonth();
  return roll.filter((student) => {
    if (!student.dob) return false;
    const born = new Date(student.dob);
    return !Number.isNaN(born.getTime()) && born.getMonth() === month;
  }).length;
}

function houseLoads(roll: RollStudent[], houses: { id: string; name: string }[]): DashSlice[] {
  const strength = new Map<string, number>();
  for (const student of roll) {
    if (student.house_id) strength.set(student.house_id, (strength.get(student.house_id) ?? 0) + 1);
  }

  return houses.map((house) => ({
    id: house.id,
    name: house.name,
    value: strength.get(house.id) ?? 0,
  }));
}

/**
 * The roll by fee category, with the unallocated counted as their own row.
 *
 * "Not allocated" is not the same as General and must never be folded into it:
 * a child with no category is not billed at all, whereas a General child is
 * billed the full amount. The two sit next to each other here so the difference
 * is visible rather than inferred.
 */
function categoryLoads(
  roll: RollStudent[],
  categories: { id: string; name: string; archived_at: string | null }[],
): DashSlice[] {
  const strength = new Map<string, number>();
  let unallocated = 0;

  for (const student of roll) {
    if (!student.fee_category_id) unallocated += 1;
    else strength.set(student.fee_category_id, (strength.get(student.fee_category_id) ?? 0) + 1);
  }

  const rows: DashSlice[] = categories
    // An archived category with children still in it stays on the chart — that
    // is a migration somebody has not finished, and hiding it hides the work.
    .filter((category) => !category.archived_at || (strength.get(category.id) ?? 0) > 0)
    .map((category) => ({
      id: category.id,
      name: category.archived_at ? `${category.name} (retired)` : category.name,
      value: strength.get(category.id) ?? 0,
    }));

  if (unallocated > 0) rows.push({ id: null, name: 'Not allocated', value: unallocated });
  return rows;
}

function normaliseBlood(raw: string): string {
  const cleaned = raw.replace(/\s|ve$|positive$|negative$/gi, '').toUpperCase();
  const match = cleaned.match(/^(A|B|AB|O)(\+|-)?$/);
  if (!match) return raw.trim().toUpperCase();
  const sign = match[2] ?? (/negative/i.test(raw) ? '-' : /positive/i.test(raw) ? '+' : '');
  return `${match[1]}${sign}`;
}

function titleWord(raw: string): string {
  return raw
    .toLowerCase()
    .split(/[\s_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * How this year's roll was formed.
 *
 * `promoted_from_id` is what separates a year's intake from a year's promotion,
 * and the pair is worth reading together: a school whose roll grew entirely by
 * promotion took no new children, which no total tells you. Provisional
 * promotions are counted twice on purpose — they are promotions, and they are
 * also a list of conditions somebody undertook to check.
 */
function formation(roll: RollStudent[]): StudentsAnalytics['formation'] {
  const promoted = roll.filter((student) => student.promoted_from_id !== null);
  const provisional = roll.filter((student) => student.promotion_kind === 'provisional');

  return {
    admitted: roll.length - promoted.length,
    promoted: promoted.length,
    provisional: provisional.length,
    provisionalOpen: provisional.filter((student) => !student.provisional_cleared_at).length,
  };
}

function reach(roll: RollStudent[]): StudentsAnalytics['reach'] {
  const has = (pick: (student: RollStudent) => string | null | boolean) =>
    roll.filter((student) => {
      const value = pick(student);
      return typeof value === 'boolean' ? value : Boolean(value?.trim());
    }).length;

  return {
    guardianPhone: has((student) => student.guardian_phone),
    anyPhone: roll.filter((student) => student.guardian_phone?.trim() || student.phone?.trim()).length,
    email: has((student) => student.email),
    photo: has((student) => student.photo_url),
    dob: has((student) => student.dob),
    admissionNo: has((student) => student.admission_no),
    house: has((student) => student.house_id),
    login: has((student) => student.login_enabled),
  };
}

/**
 * The month's register, and the children on the wrong end of it.
 *
 * The present rate excludes holidays from its denominator — a school is not
 * absent on a Sunday — and counts a late arrival as present, because the
 * question this panel answers is "who is not in school", not "who was on time".
 */
function attendanceLoad(
  counts: Partial<Record<AttendanceStatus, number>>,
  /** Present and late as days, a half day counting half (0630). */
  presentDays: number,
  absences: { rows: { student_id: string }[]; capped: boolean },
  byId: Map<string, RollStudent>,
): AttendanceLoad {
  const present = counts.present ?? 0;
  const late = counts.late ?? 0;
  const absent = counts.absent ?? 0;
  const leave = counts.leave ?? 0;
  const expected = present + late + absent + leave;

  const perStudent = new Map<string, number>();
  for (const row of absences.rows) {
    perStudent.set(row.student_id, (perStudent.get(row.student_id) ?? 0) + 1);
  }

  const chronic = [...perStudent.entries()]
    .map(([id, count]) => {
      const student = byId.get(id);
      return {
        id,
        name: student ? fullName(student.first_name, student.last_name) : 'Not on the current roll',
        className: student ? [student.class_name, student.section].filter(Boolean).join(' ') || null : null,
        absences: count,
      };
    })
    // Children off the current roll — a child who left mid-month still has a
    // register behind them — are dropped rather than listed as a name nobody
    // can open.
    .filter((row) => byId.has(row.id))
    .sort((a, b) => b.absences - a.absences)
    .slice(0, 6);

  return {
    marked: expected + (counts.holiday ?? 0),
    counts,
    presentRate: expected > 0 ? presentDays / expected : null,
    chronic,
    partial: absences.capped,
    days: WINDOW_DAYS,
  };
}

function transportLoad(rows: { student_id: string; direction: string }[]): StudentsAnalytics['transport'] {
  const directions = new Map<string, Set<string>>();
  for (const row of rows) {
    const set = directions.get(row.direction) ?? new Set<string>();
    set.add(row.student_id);
    directions.set(row.direction, set);
  }

  const pickup = directions.get('pickup') ?? new Set<string>();
  const drop = directions.get('drop') ?? new Set<string>();
  const both = directions.get('both') ?? new Set<string>();

  return {
    riders: new Set(rows.map((row) => row.student_id)).size,
    pickup: pickup.size,
    drop: drop.size,
    both: both.size,
  };
}

/**
 * The checklist, rolled up across every document it applies to.
 *
 * `collected` excludes expired documents and `expiring_soon` is a subset of it
 * rather than a sibling — see 0114 — so the two are reported separately and
 * never added together.
 */
function documentLoad(rows: DocumentComplianceRow[]): DocumentLoad {
  const sum = (pick: (row: DocumentComplianceRow) => number) =>
    rows.reduce((total, row) => total + pick(row), 0);

  return {
    required: rows.filter((row) => row.is_required).length,
    applicable: sum((row) => row.applicable),
    collected: sum((row) => row.collected),
    softCopy: sum((row) => row.soft_copy),
    missing: sum((row) => row.missing),
    expiringSoon: sum((row) => row.expiring_soon),
    expired: sum((row) => row.expired),
    worst: rows
      .filter((row) => row.missing > 0)
      .sort((a, b) => b.missing - a.missing)
      .slice(0, 8)
      .map((row) => ({ label: row.is_required ? row.name : `${row.name} (optional)`, value: row.missing })),
  };
}

/**
 * Twelve weeks of admissions, oldest first.
 *
 * Dated by `date_of_admission` — the day the child actually joined — falling
 * back to when the record was created for schools that have never filled the
 * field in. Weekly rather than monthly because the monthly chart above already
 * exists and cannot show a fortnight's rush at the start of a session.
 */
function weekly(roll: RollStudent[], now: number): DashPoint[] {
  const buckets: DashPoint[] = [];
  const starts: number[] = [];

  const anchor = new Date(now);
  anchor.setHours(0, 0, 0, 0);
  anchor.setDate(anchor.getDate() - ((anchor.getDay() + 6) % 7));

  for (let back = 11; back >= 0; back -= 1) {
    const start = new Date(anchor);
    start.setDate(start.getDate() - back * 7);
    starts.push(start.getTime());
    buckets.push({
      label: start.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
      value: 0,
    });
  }

  for (const student of roll) {
    const at = new Date(student.date_of_admission ?? student.created_at).getTime();
    if (!Number.isFinite(at) || at < starts[0]) continue;
    for (let index = starts.length - 1; index >= 0; index -= 1) {
      if (at >= starts[index]) {
        buckets[index].value += 1;
        break;
      }
    }
  }

  return buckets;
}
