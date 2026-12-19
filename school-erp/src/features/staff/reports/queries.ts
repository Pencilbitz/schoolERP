import 'server-only';

import { STAFF_REPORT_FIELDS } from '@/features/staff/report-fields';
import { STAFF_DETAIL_SECTIONS } from '@/features/staff/schema';
import { getAcademicYear } from '@/lib/academic-year';
import { classNamesOnce } from '@/lib/class-choices';
import { likeOperand } from '@/lib/db/filter-text';
import { createClient } from '@/lib/supabase/server';
import type { RecordStatus, Weekday } from '@/types/database';

/**
 * Every staff report, read on the server.
 *
 * The staff reports used to each fetch their own rows from the browser with the
 * anon client, which had three consequences worth naming. The filters were
 * applied in JavaScript after the whole staffroom had been downloaded, so a
 * filter and the count beside it could disagree; the department list on one
 * report came from `departments` and on another from `SELECT DISTINCT
 * staff.department`, so the two offered different options for the same
 * question; and `classroom-resource-consumption` fetched nothing at all and
 * rendered `Math.random()`.
 *
 * They now all come through here and out of one API route, the way the student
 * reports do, which is also what lets them share a single screen.
 *
 * ── Two things about this schema that every query has to know ──────────────
 *
 * `staff.gender` holds 'M' and 'F', not 'Male' and 'Female'. Every report that
 * counted `gender === 'male'` put the entire establishment in the Others
 * column, and every filter offering 'Male' returned nothing at all. `spellings`
 * below is why that cannot happen again.
 *
 * `staff.details` is a free JSONB bag whose keys are declared once, in
 * `STAFF_DETAIL_SECTIONS`. Reports that invented their own keys —
 * `details->>group`, `details->>date_of_joining` where there is a real
 * `date_of_joining` column — filtered on something no row has ever held.
 * `DETAIL_KEYS` is that list, taken from the form rather than retyped.
 */

/* -------------------------------------------------------------------------- */
/*  Shapes                                                                     */
/* -------------------------------------------------------------------------- */

export interface StaffReportColumn {
  key: string;
  label: string;
  /** Right-aligned and totalled. Declared by the query, not guessed from rows. */
  numeric?: boolean;
}

export type StaffReportRow = Record<string, string | number | null>;

export interface StaffReportResult {
  reportType: 'table';
  columns: StaffReportColumn[];
  rows: StaffReportRow[];
  totalRecords: number;
  /** The headline figures above the table. */
  highlights: { label: string; value: string }[];
  /** The strip under it. Empty on reports that do not add up. */
  totals: { label: string; value: string }[];
  /** What the report does not say on its face. */
  caveats: string[];
}

/** Everything any staff report may filter on. A key a report never sends filters nothing. */
export interface StaffFilters {
  /** A `departments.id`. Preferred over the denormalised name column. */
  departmentId?: string;
  designationId?: string;
  /** A `staff_groups.id`. */
  groupId?: string;
  gender?: string;
  /** 'active' | 'inactive' | 'any'. Reports default to the people on the books. */
  status?: string;
  bloodGroup?: string;
  religion?: string;
  maritalStatus?: string;
  employmentType?: string;
  category?: string;
  qualification?: string;
  /** 'yes' | 'no' — whether the employee has a portal login. */
  loginEnabled?: string;
  reportingHeadId?: string;
  /** '0'–'11', against whichever date the report is about. */
  month?: string;
  /** Against `date_of_joining`, inclusive. */
  joinedFrom?: string;
  joinedTo?: string;
  /** Against `dob`. The birthday report reads it as a day-and-month window. */
  bornFrom?: string;
  bornTo?: string;
  /** Free text over name and employee number. */
  q?: string;
  /** Count report only: which column the rows are grouped down. */
  groupBy?: string;
  /** Custom report builder only: the ticked field ids. */
  fields?: string;
  /* Classroom report only. */
  academicSessionId?: string;
  classId?: string;
  sectionId?: string;
  subjectId?: string;
  staffId?: string;
  board?: string;
  weekday?: string;
}

/* -------------------------------------------------------------------------- */
/*  The bits every query shares                                                */
/* -------------------------------------------------------------------------- */

const ALL = 'ALL';

/** Set, and not the 'no filter' sentinel. */
const given = (value?: string): value is string =>
  Boolean(value) && value !== ALL && value !== 'all' && value !== '';

/**
 * The filters arrive as query-string text, but `staff.status` is a two-value
 * enum. Anything else the URL carries is not a status this table has, so it
 * falls through to the 'active' default rather than being sent to PostgREST.
 */
const isRecordStatus = (value: string): value is RecordStatus =>
  value === 'active' || value === 'inactive';

/** '0'–'6' out of the query string, or null for anything that is not a day. */
const asWeekday = (value: string): Weekday | null => {
  const day = Number(value);
  return Number.isInteger(day) && day >= 0 && day <= 6 ? (day as Weekday) : null;
};

/**
 * Every way this database spells one gender.
 *
 * The seeded roll is 'M' and 'F'; a record typed on the newer form is 'Male' or
 * 'Female'. A filter that matched one spelling exactly returned a subset of the
 * people it named, under a headline count that included them all.
 */
function spellings(gender: string): string[] {
  const initial = gender.trim().charAt(0).toUpperCase();
  if (initial === 'M') return ['M', 'm', 'Male', 'male', 'MALE'];
  if (initial === 'F') return ['F', 'f', 'Female', 'female', 'FEMALE'];
  if (initial === 'O') return ['O', 'o', 'Other', 'other', 'OTHER'];
  return [gender];
}

/** Which of the three buckets a stored gender falls in. */
export function genderBucket(value: string | null): 'male' | 'female' | 'other' {
  const initial = (value ?? '').trim().charAt(0).toUpperCase();
  if (initial === 'M') return 'male';
  if (initial === 'F') return 'female';
  return 'other';
}

/** The label a gender is shown under, whichever way it was stored. */
const GENDER_LABEL = { male: 'Male', female: 'Female', other: 'Other' } as const;

/** The keys the staff form actually writes into `details`. */
const DETAIL_KEYS = new Set(STAFF_DETAIL_SECTIONS.flatMap((s) => s.fields.map((f) => f.key)));

/** A `details` path, refused unless the form declares the key. */
function detailPath(key: string): string | null {
  return DETAIL_KEYS.has(key) ? `details->>${key}` : null;
}

/** The staff columns every report reads. */
const STAFF_COLUMNS =
  'id, employee_no, first_name, last_name, gender, dob, email, phone, department, department_id, designation, designation_id, date_of_joining, status, login_enabled, reporting_head_id, details';

interface StaffRecord {
  id: string;
  employee_no: string | null;
  first_name: string;
  last_name: string | null;
  gender: string | null;
  dob: string | null;
  email: string | null;
  phone: string | null;
  department: string | null;
  department_id: string | null;
  designation: string | null;
  designation_id: string | null;
  date_of_joining: string | null;
  status: string;
  login_enabled: boolean | null;
  reporting_head_id: string | null;
  details: Record<string, unknown> | null;
}

/** One string out of a details bag, or null when unset or not a string. */
function detail(row: StaffRecord, key: string): string | null {
  const value = (row.details ?? {})[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/**
 * The staff query, with every filter this school picked applied in SQL.
 *
 * Group membership is the one that cannot be: it lives in a second table, so it
 * comes back as a set of ids and narrows the rows afterwards. Everything else
 * is a `WHERE`, which is what keeps the count under the table and the count in
 * the headline the same number.
 */
async function readStaff(
  schoolId: string,
  filters: StaffFilters,
): Promise<{ rows: StaffRecord[]; groupNames: Map<string, string[]> }> {
  const supabase = await createClient();

  let query = supabase.from('staff').select(STAFF_COLUMNS).eq('school_id', schoolId);

  // Reports show the people on the books unless asked otherwise. Leavers take
  // a deliberate choice — 'any' — rather than arriving because a filter was
  // left blank, which is how a headcount quietly grows by everybody who left.
  if (filters.status === 'any') {
    // Everybody, leavers included.
  } else if (given(filters.status) && isRecordStatus(filters.status)) {
    query = query.eq('status', filters.status);
  } else {
    query = query.eq('status', 'active');
  }

  if (given(filters.departmentId)) query = query.eq('department_id', filters.departmentId);
  if (given(filters.designationId)) query = query.eq('designation_id', filters.designationId);
  if (given(filters.reportingHeadId)) query = query.eq('reporting_head_id', filters.reportingHeadId);
  if (given(filters.gender)) query = query.in('gender', spellings(filters.gender));

  if (filters.loginEnabled === 'yes') query = query.eq('login_enabled', true);
  if (filters.loginEnabled === 'no') query = query.eq('login_enabled', false);

  const detailFilters: [string | undefined, string][] = [
    [filters.bloodGroup, 'blood_group'],
    [filters.religion, 'religion'],
    [filters.maritalStatus, 'marital_status'],
    [filters.employmentType, 'employment_type'],
    [filters.category, 'category'],
    [filters.qualification, 'highest_qualification'],
  ];
  for (const [value, key] of detailFilters) {
    if (!given(value)) continue;
    const path = detailPath(key);
    if (path) query = query.eq(path, value);
  }

  if (filters.joinedFrom) query = query.gte('date_of_joining', filters.joinedFrom);
  if (filters.joinedTo) query = query.lte('date_of_joining', filters.joinedTo);
  if (filters.bornFrom) query = query.gte('dob', filters.bornFrom);
  if (filters.bornTo) query = query.lte('dob', filters.bornTo);

  if (given(filters.q)) {
    // The `or` filter is a comma-separated grammar, so a comma or a bracket in
    // what somebody typed would be read as more conditions rather than as text.
    const term = filters.q.replace(/[%,()]/g, ' ').trim();
    if (term) {
      const like = likeOperand(term);
      query = query.or(
        `first_name.ilike.${like},last_name.ilike.${like},employee_no.ilike.${like}`,
      );
    }
  }

  const { data, error } = await query.order('first_name', { ascending: true });
  if (error) throw new Error(error.message);

  let rows = (data ?? []) as unknown as StaffRecord[];

  // Group membership, and the names for the Groups column. Read whether or not
  // the group filter is set — the list shows which groups somebody is in.
  const { data: memberships } = await supabase
    .from('staff_group_members')
    .select('staff_id, group_id, staff_groups(group_name)')
    .eq('school_id', schoolId);

  const groupNames = new Map<string, string[]>();
  const inGroup = new Set<string>();
  for (const row of (memberships ?? []) as unknown as {
    staff_id: string;
    group_id: string;
    staff_groups: { group_name: string } | null;
  }[]) {
    const label = row.staff_groups?.group_name;
    if (label) groupNames.set(row.staff_id, [...(groupNames.get(row.staff_id) ?? []), label]);
    if (given(filters.groupId) && row.group_id === filters.groupId) inGroup.add(row.staff_id);
  }

  if (given(filters.groupId)) rows = rows.filter((row) => inGroup.has(row.id));

  return { rows, groupNames };
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/**
 * A date-only column, split rather than parsed.
 *
 * `new Date('1990-03-01').getMonth()` is midnight UTC, so west of Greenwich
 * every birthday moves back a day and the ones on the 1st move a month. The
 * students' birthday report learnt this the hard way; the staff one is built on
 * the same split from the start.
 */
function ymd(value: string | null | undefined): { year: number; month: number; day: number } | null {
  if (!value) return null;
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return null;
  return { year, month: month - 1, day };
}

const count = (value: number) => value.toLocaleString('en-IN');

const nameOf = (row: StaffRecord) =>
  `${row.first_name ?? ''} ${row.last_name ?? ''}`.trim() || '—';

/* -------------------------------------------------------------------------- */
/*  1.1  Custom staff list                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The establishment as a list, under whatever filters were picked.
 *
 * Every column the filter bar can narrow on is also a column in the table: a
 * report that filters on employment type and then does not show it cannot be
 * checked by the person reading it.
 */
export async function getStaffCustomListReport(
  schoolId: string,
  filters: StaffFilters,
): Promise<StaffReportResult> {
  const { rows, groupNames } = await readStaff(schoolId, filters);

  const table = rows.map((row) => ({
    employee_no: row.employee_no || '—',
    staff_name: nameOf(row),
    gender: GENDER_LABEL[genderBucket(row.gender)],
    department: row.department || '—',
    designation: row.designation || '—',
    date_of_joining: row.date_of_joining ?? '—',
    dob: row.dob ?? '—',
    phone: row.phone || '—',
    email: row.email || '—',
    employment_type: detail(row, 'employment_type') ?? '—',
    blood_group: detail(row, 'blood_group') ?? '—',
    religion: detail(row, 'religion') ?? '—',
    marital_status: detail(row, 'marital_status') ?? '—',
    qualification: detail(row, 'highest_qualification') ?? '—',
    category: detail(row, 'category') ?? '—',
    groups: (groupNames.get(row.id) ?? []).join(', ') || '—',
    login: row.login_enabled ? 'Yes' : 'No',
    status: row.status === 'active' ? 'Active' : 'Inactive',
  }));

  const men = rows.filter((row) => genderBucket(row.gender) === 'male').length;
  const women = rows.filter((row) => genderBucket(row.gender) === 'female').length;
  const departments = new Set(rows.map((row) => row.department).filter(Boolean)).size;

  return {
    reportType: 'table',
    columns: [
      { key: 'employee_no', label: 'Employee No' },
      { key: 'staff_name', label: 'Name' },
      { key: 'gender', label: 'Gender' },
      { key: 'department', label: 'Department' },
      { key: 'designation', label: 'Designation' },
      { key: 'date_of_joining', label: 'Joined' },
      { key: 'dob', label: 'Date of Birth' },
      { key: 'phone', label: 'Phone' },
      { key: 'email', label: 'Email' },
      { key: 'employment_type', label: 'Employment Type' },
      { key: 'blood_group', label: 'Blood Group' },
      { key: 'religion', label: 'Religion' },
      { key: 'marital_status', label: 'Marital Status' },
      { key: 'qualification', label: 'Qualification' },
      { key: 'category', label: 'Category' },
      { key: 'groups', label: 'Groups' },
      { key: 'login', label: 'Portal Login' },
      { key: 'status', label: 'Status' },
    ],
    rows: table,
    totalRecords: table.length,
    highlights: [
      { label: 'Staff', value: count(table.length) },
      { label: 'Men', value: count(men) },
      { label: 'Women', value: count(women) },
      { label: 'Departments', value: count(departments) },
    ],
    totals: [],
    caveats: [
      'Every column here can also be filtered on, so a figure quoted off this list can be reproduced.',
      'An em dash means the fact was never recorded, which is not the same as an empty one.',
      'Staff who have left are excluded unless “On the books” is set to Everybody or Leavers only.',
    ],
  };
}

/* -------------------------------------------------------------------------- */
/*  1.3  Custom staff count                                                    */
/* -------------------------------------------------------------------------- */

/** What the count report may be grouped down, and where each value comes from. */
const COUNT_GROUPS: Record<string, { label: string; of: (row: StaffRecord) => string | null }> = {
  department: { label: 'Department', of: (row) => row.department },
  designation: { label: 'Designation', of: (row) => row.designation },
  staff_group: { label: 'Staff Group', of: () => null },
  status: { label: 'Status', of: (row) => (row.status === 'active' ? 'Active' : 'Inactive') },
  employment_type: { label: 'Employment Type', of: (row) => detail(row, 'employment_type') },
  blood_group: { label: 'Blood Group', of: (row) => detail(row, 'blood_group') },
  religion: { label: 'Religion', of: (row) => detail(row, 'religion') },
  marital_status: { label: 'Marital Status', of: (row) => detail(row, 'marital_status') },
  category: { label: 'Category', of: (row) => detail(row, 'category') },
  qualification: { label: 'Qualification', of: (row) => detail(row, 'highest_qualification') },
  joining_year: {
    label: 'Year Joined',
    of: (row) => {
      const parts = ymd(row.date_of_joining);
      return parts ? String(parts.year) : null;
    },
  },
};

export const STAFF_COUNT_GROUPS = Object.entries(COUNT_GROUPS).map(([key, value]) => ({
  key,
  label: value.label,
}));

/**
 * Head counts rather than names, down whichever column was picked and across
 * gender.
 *
 * The version this replaced could only group by department, group or religion;
 * read the last two from `details` keys nothing writes; and — because it
 * compared `gender` against the string 'male' where the column holds 'M' —
 * reported the entire school under Others. All three are fixed here, and the
 * third is why `genderBucket` exists rather than an inline comparison.
 */
export async function getStaffCustomCountReport(
  schoolId: string,
  filters: StaffFilters,
): Promise<StaffReportResult> {
  const { rows, groupNames } = await readStaff(schoolId, filters);

  const key =
    given(filters.groupBy) && COUNT_GROUPS[filters.groupBy] ? filters.groupBy : 'department';
  const group = COUNT_GROUPS[key];

  const buckets = new Map<string, { male: number; female: number; other: number; total: number }>();
  const bucketFor = (label: string) => {
    if (!buckets.has(label)) buckets.set(label, { male: 0, female: 0, other: 0, total: 0 });
    return buckets.get(label)!;
  };

  for (const row of rows) {
    // Staff group is the one grouping where a person can land in two rows: they
    // may belong to several, and dropping them from all but one would make the
    // report disagree with the group screens.
    const labels =
      key === 'staff_group' ? (groupNames.get(row.id) ?? []) : [group.of(row) ?? 'Not recorded'];

    for (const label of labels.length > 0 ? labels : ['Not recorded']) {
      const cell = bucketFor(label);
      cell[genderBucket(row.gender)] += 1;
      cell.total += 1;
    }
  }

  const table = Array.from(buckets.entries())
    .map(([label, cell]) => ({ group: label, ...cell }))
    // Biggest first — a count report is read for where the people are, and
    // alphabetical order buries that under whichever department starts with A.
    .sort((a, b) => b.total - a.total || a.group.localeCompare(b.group));

  const men = rows.filter((row) => genderBucket(row.gender) === 'male').length;
  const women = rows.filter((row) => genderBucket(row.gender) === 'female').length;

  return {
    reportType: 'table',
    columns: [
      { key: 'group', label: group.label },
      { key: 'male', label: 'Male', numeric: true },
      { key: 'female', label: 'Female', numeric: true },
      { key: 'other', label: 'Other', numeric: true },
      { key: 'total', label: 'Total', numeric: true },
    ],
    rows: table,
    totalRecords: table.length,
    highlights: [
      { label: group.label, value: count(table.length) },
      { label: 'Staff', value: count(rows.length) },
      { label: 'Men', value: count(men) },
      { label: 'Women', value: count(women) },
    ],
    totals: [
      { label: 'Male', value: count(men) },
      { label: 'Female', value: count(women) },
      { label: 'Other', value: count(rows.length - men - women) },
      { label: 'Grand total', value: count(rows.length) },
    ],
    caveats: [
      '“Other” is everybody whose gender is recorded as something else, or not recorded at all.',
      '“Not recorded” is a row rather than a blank: it is how many people the school has no answer for.',
      key === 'staff_group'
        ? 'Somebody in two groups is counted in both rows, so the Total column adds to more than the headcount.'
        : 'Each person appears in exactly one row, so the Total column adds to the headcount.',
    ],
  };
}

/* -------------------------------------------------------------------------- */
/*  2.1  Birthdays                                                             */
/* -------------------------------------------------------------------------- */

/** The age somebody reaches on this calendar year's birthday. */
function turning(dob: string | null): number | null {
  const parts = ymd(dob);
  return parts ? new Date().getFullYear() - parts.year : null;
}

/**
 * Whose birthday falls in the chosen window.
 *
 * With no month and no dates chosen this is the current month and the next one,
 * which is the question somebody opening a birthday report is asking. The date
 * range filters on the day and month rather than on the stored date: 'between
 * March and June' is a question about the birthday, not about who was born in
 * 1987.
 */
export async function getStaffBirthdayReport(
  schoolId: string,
  filters: StaffFilters,
): Promise<StaffReportResult> {
  // The range is a birthday window, so it must not narrow the SQL on `dob`,
  // which carries the year of birth.
  const { rows, groupNames } = await readStaff(schoolId, {
    ...filters,
    bornFrom: undefined,
    bornTo: undefined,
  });

  const now = new Date();
  const currentMonth = now.getMonth();
  const nextMonth = (currentMonth + 1) % 12;

  const from = ymd(filters.bornFrom);
  const to = ymd(filters.bornTo);

  type Dated = { row: StaffRecord; parts: { year: number; month: number; day: number } };

  const withBirthday: Dated[] = rows
    .map((row) => ({ row, parts: ymd(row.dob) }))
    .filter((item): item is Dated => item.parts !== null)
    .filter(({ parts }) => {
      if (given(filters.month)) return parts.month === Number(filters.month);

      if (from || to) {
        // Compared as month-and-day, so the window means the same thing
        // whatever year each person was born in.
        const point = parts.month * 100 + parts.day;
        if (from && point < from.month * 100 + from.day) return false;
        if (to && point > to.month * 100 + to.day) return false;
        return true;
      }

      return parts.month === currentMonth || parts.month === nextMonth;
    })
    .sort((a, b) => a.parts.month - b.parts.month || a.parts.day - b.parts.day);

  const table = withBirthday.map(({ row, parts }) => ({
    employee_no: row.employee_no || '—',
    staff_name: nameOf(row),
    dob: row.dob ?? '—',
    birth_month: MONTH_NAMES[parts.month],
    birth_day: parts.day,
    turns: turning(row.dob),
    department: row.department || '—',
    designation: row.designation || '—',
    groups: (groupNames.get(row.id) ?? []).join(', ') || '—',
    phone: row.phone || '—',
    email: row.email || '—',
  }));

  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const isToday = withBirthday.filter(
    ({ parts }) => parts.month === now.getMonth() && parts.day === now.getDate(),
  ).length;
  const withinWeek = withBirthday.filter(({ parts }) => {
    const days = Math.round(
      (new Date(now.getFullYear(), parts.month, parts.day).getTime() - midnight) / 86_400_000,
    );
    return days >= 0 && days <= 7;
  }).length;

  const noDob = rows.length - rows.filter((row) => ymd(row.dob)).length;

  return {
    reportType: 'table',
    columns: [
      { key: 'employee_no', label: 'Employee No' },
      { key: 'staff_name', label: 'Name' },
      { key: 'dob', label: 'Date of Birth' },
      { key: 'birth_month', label: 'Birth Month' },
      { key: 'birth_day', label: 'Day', numeric: true },
      { key: 'turns', label: 'Turns', numeric: true },
      { key: 'department', label: 'Department' },
      { key: 'designation', label: 'Designation' },
      { key: 'groups', label: 'Groups' },
      { key: 'phone', label: 'Phone' },
      { key: 'email', label: 'Email' },
    ],
    rows: table,
    totalRecords: table.length,
    highlights: [
      { label: 'Birthdays listed', value: count(table.length) },
      { label: 'Today', value: count(isToday) },
      { label: 'Within 7 days', value: count(withinWeek) },
      { label: 'No date on file', value: count(noDob) },
    ],
    totals: [],
    caveats: [
      'With no month and no dates chosen, this lists birthdays in the current month and the next one.',
      'The date range is read as a birthday window — day and month only. The year you pick does not matter.',
      noDob > 0
        ? `${noDob} member(s) of staff matching these filters have no date of birth on file and cannot appear.`
        : 'Everybody matching these filters has a date of birth on file.',
    ],
  };
}

/* -------------------------------------------------------------------------- */
/*  2.2  Joinees                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Who joined, and when.
 *
 * Unlike the birthday report, the date range here is a real range against
 * `date_of_joining` — 'who joined in the first term' is a question about actual
 * dates — so it is applied in SQL by `readStaff` rather than in here.
 */
export async function getStaffJoineesReport(
  schoolId: string,
  filters: StaffFilters,
): Promise<StaffReportResult> {
  const { rows, groupNames } = await readStaff(schoolId, filters);

  type Dated = { row: StaffRecord; parts: { year: number; month: number; day: number } };

  const withJoining: Dated[] = rows
    .map((row) => ({ row, parts: ymd(row.date_of_joining) }))
    .filter((item): item is Dated => item.parts !== null)
    .filter(({ parts }) => (given(filters.month) ? parts.month === Number(filters.month) : true))
    // Most recent first: a joinees report is opened to see who is new.
    .sort((a, b) => (b.row.date_of_joining ?? '').localeCompare(a.row.date_of_joining ?? ''));

  const today = new Date();
  const served = (from: { year: number; month: number; day: number }) => {
    const whole = today.getFullYear() - from.year;
    const beforeAnniversary =
      today.getMonth() < from.month ||
      (today.getMonth() === from.month && today.getDate() < from.day);
    return Math.max(0, beforeAnniversary ? whole - 1 : whole);
  };

  const table = withJoining.map(({ row, parts }) => ({
    employee_no: row.employee_no || '—',
    staff_name: nameOf(row),
    date_of_joining: row.date_of_joining ?? '—',
    joining_month: MONTH_NAMES[parts.month],
    joining_year: parts.year,
    years_of_service: served(parts),
    department: row.department || '—',
    designation: row.designation || '—',
    employment_type: detail(row, 'employment_type') ?? '—',
    groups: (groupNames.get(row.id) ?? []).join(', ') || '—',
    phone: row.phone || '—',
    email: row.email || '—',
    status: row.status === 'active' ? 'Active' : 'Inactive',
  }));

  const thisYear = withJoining.filter(({ parts }) => parts.year === today.getFullYear()).length;
  const withinYear = withJoining.filter(({ parts }) => served(parts) < 1).length;
  const departments = new Set(withJoining.map(({ row }) => row.department).filter(Boolean)).size;

  return {
    reportType: 'table',
    columns: [
      { key: 'employee_no', label: 'Employee No' },
      { key: 'staff_name', label: 'Name' },
      { key: 'date_of_joining', label: 'Date of Joining' },
      { key: 'joining_month', label: 'Month' },
      { key: 'joining_year', label: 'Year', numeric: true },
      { key: 'years_of_service', label: 'Years of Service', numeric: true },
      { key: 'department', label: 'Department' },
      { key: 'designation', label: 'Designation' },
      { key: 'employment_type', label: 'Employment Type' },
      { key: 'groups', label: 'Groups' },
      { key: 'phone', label: 'Phone' },
      { key: 'email', label: 'Email' },
      { key: 'status', label: 'Status' },
    ],
    rows: table,
    totalRecords: table.length,
    highlights: [
      { label: 'Joinees listed', value: count(table.length) },
      { label: `Joined in ${today.getFullYear()}`, value: count(thisYear) },
      { label: 'In first year', value: count(withinYear) },
      { label: 'Departments', value: count(departments) },
    ],
    totals: [],
    caveats: [
      'The date range applies to the date of joining, so it is a real window rather than a repeating one.',
      'Years of service counts completed years, so somebody eleven months in shows a zero.',
      'Staff with no joining date on file cannot appear in this list.',
    ],
  };
}

/* -------------------------------------------------------------------------- */
/*  1.2  The custom report builder                                             */
/* -------------------------------------------------------------------------- */

/** The columns the builder opens with, so the first render is not an empty table. */
const DEFAULT_BUILDER_FIELDS = [
  'employee_no',
  'first_name',
  'last_name',
  'department',
  'designation',
];

/**
 * Whatever columns were ticked, for whoever the filters left.
 *
 * The builder this replaces passed the raw column names it was handed straight
 * into `.select()` — a query assembled from the request — and read half its
 * fields from `details` keys no staff record has ever held, so most of the
 * report came out as dashes. Field ids are now resolved against the compiled
 * catalogue and read off the record here, so an id that is not in the catalogue
 * selects nothing rather than something.
 */
export async function getStaffCustomReport(
  schoolId: string,
  filters: StaffFilters,
): Promise<StaffReportResult> {
  const wanted = (filters.fields ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);

  const resolved = wanted
    .map((id) => STAFF_REPORT_FIELDS.find((field) => field.id === id))
    .filter((field): field is (typeof STAFF_REPORT_FIELDS)[number] => Boolean(field));

  // Nothing ticked is not an error — it is the state the page opens in.
  const chosen =
    resolved.length > 0
      ? resolved
      : STAFF_REPORT_FIELDS.filter((field) => DEFAULT_BUILDER_FIELDS.includes(field.id));

  const { rows, groupNames } = await readStaff(schoolId, filters);

  const table = rows.map((row) => {
    const out: StaffReportRow = {};
    for (const field of chosen) {
      out[field.id] = valueOf(row, field.databaseColumn, groupNames) ?? '—';
    }
    return out;
  });

  const men = rows.filter((row) => genderBucket(row.gender) === 'male').length;
  const women = rows.filter((row) => genderBucket(row.gender) === 'female').length;

  return {
    reportType: 'table',
    columns: chosen.map((field) => ({ key: field.id, label: field.label })),
    rows: table,
    totalRecords: table.length,
    highlights: [
      { label: 'Staff', value: count(table.length) },
      { label: 'Columns', value: count(chosen.length) },
      { label: 'Men', value: count(men) },
      { label: 'Women', value: count(women) },
    ],
    totals: [],
    caveats: [
      'Tick the fields you want on the left and the table redraws with those columns.',
      'A field this school has never filled in shows a dash for everybody. It is not an error.',
    ],
  };
}

/** One field of one staff record, by the catalogue's storage path. */
function valueOf(
  row: StaffRecord,
  path: string,
  groupNames: Map<string, string[]>,
): string | number | null {
  if (path === 'groups') return (groupNames.get(row.id) ?? []).join(', ') || null;
  if (path.startsWith('details->>')) return detail(row, path.slice('details->>'.length));

  if (path === 'gender') return row.gender ? GENDER_LABEL[genderBucket(row.gender)] : null;
  if (path === 'status') return row.status === 'active' ? 'Active' : 'Inactive';

  const value = (row as unknown as Record<string, unknown>)[path];
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return typeof value === 'number' ? value : String(value);
}

/* -------------------------------------------------------------------------- */
/*  3.1  Classroom resource consumption                                        */
/* -------------------------------------------------------------------------- */

/**
 * What the timetable commits each class and subject to.
 *
 * ── What this replaced ─────────────────────────────────────────────────────
 * The page this belongs to never read the database. It required a Branch chosen
 * from a `branches` table that has no rows, so the Submit button could not be
 * pressed at all; and had it been pressed, its handler waited 600ms and
 * returned three rows of `Math.floor(Math.random() * 50)` labelled 'Markers
 * (Box of 10)'. A report that invents its figures is worse than a missing one,
 * because somebody eventually quotes it.
 *
 * There is no resource-issue table keyed to a classroom in this schema —
 * `inventory_issues` records a requester, not a class — so the honest reading of
 * 'what a classroom consumes' is the timetable: periods committed, by class,
 * subject and teacher. That is what `timetable_entries` holds and what the
 * report catalogue has always said this report is built from. When the
 * timetable is empty the report says so rather than filling in.
 */
export async function getClassroomResourceReport(
  schoolId: string,
  filters: StaffFilters,
): Promise<StaffReportResult> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = given(filters.academicSessionId) ? filters.academicSessionId : year.selected?.id;

  let query = supabase
    .from('timetable_entries')
    .select(
      'id, weekday, room, classes(name, board), sections(name), subjects(name), staff(first_name, last_name)',
    )
    .eq('school_id', schoolId);

  if (sessionId) query = query.eq('academic_session_id', sessionId);
  // Both pickers offer names, not rows: this report has a year picker of its
  // own, and "Nursery" is a different row in each year.
  if (given(filters.classId)) {
    const { data: rows, error: classError } = await supabase
      .from('classes')
      .select('id')
      .eq('school_id', schoolId)
      .eq('name', filters.classId);
    if (classError) throw new Error(classError.message);
    query = query.in('class_id', (rows ?? []).map((row) => row.id));
  }
  if (given(filters.sectionId)) {
    const { data: rows, error: sectionError } = await supabase
      .from('sections')
      .select('id')
      .eq('school_id', schoolId)
      .eq('name', filters.sectionId);
    if (sectionError) throw new Error(sectionError.message);
    query = query.in('section_id', (rows ?? []).map((row) => row.id));
  }
  if (given(filters.subjectId)) query = query.eq('subject_id', filters.subjectId);
  if (given(filters.staffId)) query = query.eq('staff_id', filters.staffId);
  if (given(filters.weekday)) {
    const weekday = asWeekday(filters.weekday);
    if (weekday !== null) query = query.eq('weekday', weekday);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  interface Entry {
    id: string;
    weekday: number | null;
    room: string | null;
    classes: { name: string | null; board: string | null } | null;
    sections: { name: string | null } | null;
    subjects: { name: string | null } | null;
    staff: { first_name: string; last_name: string | null } | null;
  }

  // Board lives on the class, not the entry, so it is the one dimension that
  // cannot be a `WHERE` on this table.
  const entries = ((data ?? []) as unknown as Entry[]).filter((entry) =>
    given(filters.board) ? entry.classes?.board === filters.board : true,
  );

  interface Bucket {
    className: string;
    section: string;
    board: string;
    subject: string;
    teacher: string;
    periods: number;
    rooms: Set<string>;
    days: Set<number>;
  }

  const buckets = new Map<string, Bucket>();

  for (const entry of entries) {
    const teacher = entry.staff
      ? `${entry.staff.first_name} ${entry.staff.last_name ?? ''}`.trim()
      : 'Unassigned';
    const key = [
      entry.classes?.name ?? '—',
      entry.sections?.name ?? '—',
      entry.subjects?.name ?? '—',
      teacher,
    ].join(' ');

    if (!buckets.has(key)) {
      buckets.set(key, {
        className: entry.classes?.name ?? '—',
        section: entry.sections?.name ?? '—',
        board: entry.classes?.board ?? '—',
        subject: entry.subjects?.name ?? '—',
        teacher,
        periods: 0,
        rooms: new Set(),
        days: new Set(),
      });
    }

    const bucket = buckets.get(key)!;
    bucket.periods += 1;
    if (entry.room) bucket.rooms.add(entry.room);
    if (entry.weekday !== null) bucket.days.add(entry.weekday);
  }

  const table = Array.from(buckets.values())
    .map((bucket) => ({
      class_name: bucket.className,
      section: bucket.section,
      board: bucket.board,
      subject: bucket.subject,
      teacher: bucket.teacher,
      periods: bucket.periods,
      days: bucket.days.size,
      rooms: Array.from(bucket.rooms).sort().join(', ') || '—',
    }))
    .sort(
      (a, b) =>
        b.periods - a.periods ||
        a.class_name.localeCompare(b.class_name) ||
        a.subject.localeCompare(b.subject),
    );

  const periods = table.reduce((running, row) => running + row.periods, 0);
  const teachers = new Set(table.map((row) => row.teacher).filter((who) => who !== 'Unassigned'))
    .size;
  const unassigned = table
    .filter((row) => row.teacher === 'Unassigned')
    .reduce((running, row) => running + row.periods, 0);

  return {
    reportType: 'table',
    columns: [
      { key: 'class_name', label: 'Class' },
      { key: 'section', label: 'Section' },
      { key: 'board', label: 'Board' },
      { key: 'subject', label: 'Subject' },
      { key: 'teacher', label: 'Teacher' },
      { key: 'periods', label: 'Periods / Week', numeric: true },
      { key: 'days', label: 'Days Used', numeric: true },
      { key: 'rooms', label: 'Rooms' },
    ],
    rows: table,
    totalRecords: table.length,
    highlights: [
      { label: 'Class–subject rows', value: count(table.length) },
      { label: 'Periods a week', value: count(periods) },
      { label: 'Teachers committed', value: count(teachers) },
      { label: 'Unassigned periods', value: count(unassigned) },
    ],
    totals: [{ label: 'Periods a week', value: count(periods) }],
    caveats: [
      'Built from the timetable for the academic session chosen in the sidebar — one row per class, section, subject and teacher.',
      '“Periods / week” counts timetable slots, which is the teaching time each class and subject is committed to.',
      'A period with nobody assigned is listed under “Unassigned” rather than dropped, because that is the gap worth seeing.',
    ],
  };
}

/* -------------------------------------------------------------------------- */
/*  What the filter bar offers                                                 */
/* -------------------------------------------------------------------------- */

export interface StaffFilterOption {
  key: string;
  label: string;
}

export interface StaffFilterOptions {
  departments: StaffFilterOption[];
  designations: StaffFilterOption[];
  groups: StaffFilterOption[];
  reportingHeads: StaffFilterOption[];
  genders: StaffFilterOption[];
  statuses: StaffFilterOption[];
  months: StaffFilterOption[];
  logins: StaffFilterOption[];
  bloodGroups: string[];
  religions: string[];
  maritalStatuses: string[];
  employmentTypes: string[];
  categories: string[];
  qualifications: string[];
  countGroups: StaffFilterOption[];
  /* The classroom report's own dimensions. */
  academicSessions: StaffFilterOption[];
  classes: StaffFilterOption[];
  sections: StaffFilterOption[];
  subjects: StaffFilterOption[];
  teachers: StaffFilterOption[];
  boards: string[];
  weekdays: StaffFilterOption[];
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * The options, read once for the whole module.
 *
 * The trait lists — blood group, religion, employment type — come off the staff
 * records rather than from a fixed list, for the reason the students' side
 * gives: a dropdown offering a value nobody holds wastes a line, and one that
 * omits a value forty people hold cannot ask the question. Master tables are
 * used where there is one, so a department nobody is in yet is still offered.
 */
export async function getStaffReportFilterOptions(schoolId: string): Promise<StaffFilterOptions> {
  const supabase = await createClient();

  const [departments, designations, groups, staffRows, sessions, classes, sections, subjects] =
    await Promise.all([
      supabase.from('departments').select('id, name').eq('school_id', schoolId).order('name'),
      supabase.from('designations').select('id, name').eq('school_id', schoolId).order('name'),
      supabase
        .from('staff_groups')
        .select('id, group_name')
        .eq('school_id', schoolId)
        .eq('is_active', true)
        .order('group_name'),
      supabase
        .from('staff')
        .select('id, first_name, last_name, details, status')
        .eq('school_id', schoolId),
      supabase.from('academic_sessions').select('id, name').order('name', { ascending: false }),
      supabase
        .from('classes')
        .select('id, name, board')
        .eq('school_id', schoolId)
        .order('sort_order'),
      supabase.from('sections').select('id, name').eq('school_id', schoolId).order('name'),
      supabase.from('subjects').select('id, name').eq('school_id', schoolId).order('name'),
    ]);

  interface TraitRow {
    id: string;
    first_name: string;
    last_name: string | null;
    details: Record<string, unknown> | null;
    status: string;
  }
  const people = (staffRows.data ?? []) as unknown as TraitRow[];

  const distinct = (key: string) =>
    Array.from(
      new Set(
        people
          .map((row) => (row.details ?? {})[key])
          .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
          .map((value) => value.trim()),
      ),
    ).sort();

  const onTheBooks = people
    .filter((row) => row.status === 'active')
    .map((row) => ({ key: row.id, label: `${row.first_name} ${row.last_name ?? ''}`.trim() }))
    .sort((a, b) => a.label.localeCompare(b.label));

  const boards = Array.from(
    new Set(
      ((classes.data ?? []) as unknown as { board: string | null }[])
        .map((row) => row.board)
        .filter((board): board is string => Boolean(board)),
    ),
  ).sort();

  return {
    departments: (departments.data ?? []).map((row) => ({ key: row.id, label: row.name })),
    designations: (designations.data ?? []).map((row) => ({ key: row.id, label: row.name })),
    groups: ((groups.data ?? []) as unknown as { id: string; group_name: string }[]).map((row) => ({
      key: row.id,
      label: row.group_name,
    })),
    reportingHeads: onTheBooks,
    genders: [
      { key: 'M', label: 'Male' },
      { key: 'F', label: 'Female' },
      { key: 'O', label: 'Other' },
    ],
    statuses: [
      { key: 'active', label: 'Active only' },
      { key: 'inactive', label: 'Leavers only' },
      { key: 'any', label: 'Everybody' },
    ],
    months: MONTH_NAMES.map((label, index) => ({ key: String(index), label })),
    logins: [
      { key: 'yes', label: 'Has a login' },
      { key: 'no', label: 'No login' },
    ],
    bloodGroups: distinct('blood_group'),
    religions: distinct('religion'),
    maritalStatuses: distinct('marital_status'),
    employmentTypes: distinct('employment_type'),
    categories: distinct('category'),
    qualifications: distinct('highest_qualification'),
    countGroups: STAFF_COUNT_GROUPS,
    academicSessions: (sessions.data ?? []).map((row) => ({ key: row.id, label: row.name })),
    classes: classNamesOnce(classes.data ?? []).map((name) => ({ key: name, label: name })),
    sections: classNamesOnce(sections.data ?? []).map((name) => ({ key: name, label: name })),
    subjects: (subjects.data ?? []).map((row) => ({ key: row.id, label: row.name })),
    teachers: onTheBooks,
    boards,
    weekdays: WEEKDAYS.map((label, index) => ({ key: String(index), label })),
  };
}
