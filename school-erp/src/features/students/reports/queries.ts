import 'server-only';
import { likeOperand } from '@/lib/db/filter-text';
import { createClient } from '@/lib/supabase/server';
import { selectAllBuilt } from '@/lib/supabase/select-all';
import { getCustomFieldsForForm } from '@/features/custom-fields/queries';
import { getAcademicYear } from '@/lib/academic-year';
import { customColumnKey } from './custom-columns';
import type { StudentReportCategory } from './definitions';

export interface ClassSectionCountRow {
  className: string;
  sectionCounts: Record<string, number>;
  total: number;
  /** The same students, split by gender. Shown as two more columns. */
  male: number;
  female: number;
  other: number;
}

export interface ClassWiseCountReportResult {
  reportType: 'matrix';
  sectionsList: string[]; // e.g. ['A', 'B', 'C', 'D']
  rows: ClassSectionCountRow[];
  totals: Record<string, number>; // section totals + grandTotal
  grandTotal: number;
}

export interface TableReportResult {
  reportType: 'table';
  columns: { key: string; label: string }[];
  rows: Record<string, string | number | null>[];
  totalRecords: number;
}

export type GenericReportResult = ClassWiseCountReportResult | TableReportResult;

/**
 * The filters every student report understands beyond class and section.
 *
 * They ride together in one object rather than as ten more positional
 * arguments: `getExitTcReportData(id, 'ALL', 'ALL', 'ALL', undefined, undefined)`
 * was already a line nobody could read, and the next reader would have had to
 * count commas to see which 'ALL' was the gender.
 *
 * Every one of them is optional. A report that does not offer a control simply
 * never receives its key, and an absent key filters nothing.
 */
export interface CommonFilters {
  /** 'ALL' or a status: reports default to the students on the roll. */
  status?: string;
  gender?: string;
  bloodGroup?: string;
  religion?: string;
  /** A house id, not its name — houses are renamed, ids are not. */
  houseId?: string;
  /** Against `date_of_admission`, inclusive. */
  admittedFrom?: string;
  admittedTo?: string;

  /*
   * Record-level rather than student-level: these describe the incident or the
   * exit, not the child. `withCommonFilters` leaves them alone — the two
   * reports that offer them apply them to their own table.
   */
  severity?: string;
  recordStatus?: string;
  exitReason?: string;
}

/**
 * The common filters, applied to a students query.
 *
 * `prefix` is for the reports that reach students through an embedded join —
 * incidents and exits select `students!inner(...)`, where the same column is
 * addressed as `students.gender`.
 */
function withCommonFilters<Q>(query: Q, filters: CommonFilters, prefix = ''): Q {
  interface Builder {
    eq: (column: string, value: string) => Q;
    gte: (column: string, value: string) => Q;
    lte: (column: string, value: string) => Q;
  }
  const as = (value: Q) => value as unknown as Builder;

  let next = query;
  const eq = (column: string, value?: string) => {
    if (!value || value === 'ALL') return;
    next = as(next).eq(`${prefix}${column}`, value);
  };

  /*
   * Gender is filtered against every spelling the column holds.
   *
   * This roll has 69 rows reading 'M', 69 reading 'F' and one reading
   * 'Female' — written by a different screen. The counting in these reports
   * has always folded those together, so an exact match on 'F' returned 69
   * girls under a headline that said 70, and the two numbers on one page
   * disagreed. Whichever way a row was written, it answers the same question.
   */
  if (filters.gender && filters.gender !== 'ALL') {
    const initial = filters.gender.trim().charAt(0).toUpperCase();
    const spellings =
      initial === 'M'
        ? ['M', 'm', 'Male', 'male', 'MALE']
        : initial === 'F'
          ? ['F', 'f', 'Female', 'female', 'FEMALE']
          : [filters.gender];

    next = (next as unknown as { in: (column: string, values: string[]) => Q }).in(
      `${prefix}gender`,
      spellings,
    );
  }
  eq('blood_group', filters.bloodGroup);
  eq('religion', filters.religion);
  eq('house_id', filters.houseId);

  if (filters.admittedFrom) {
    next = as(next).gte(`${prefix}date_of_admission`, filters.admittedFrom);
  }
  if (filters.admittedTo) {
    next = as(next).lte(`${prefix}date_of_admission`, filters.admittedTo);
  }

  return next;
}

/**
 * Which students a report counts.
 *
 * Every report used to hard-code `status = 'active'`, which is right for a
 * strength report and wrong for the question 'who left us this year' — there
 * was no way to ask about anybody who is no longer on the roll. Left alone it
 * still means the students on the roll; 'ALL' means everybody the school has a
 * record of.
 */
function withStatusFilter<Q>(query: Q, filters: CommonFilters, prefix = ''): Q {
  const status = filters.status ?? 'active';
  if (status === 'ALL') return query;

  const builder = query as unknown as { eq: (column: string, value: string) => Q };
  return builder.eq(`${prefix}status`, status);
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Whole years old today, from a `yyyy-mm-dd` date of birth. */
function ageOn(dob: string | null | undefined): number | string {
  if (!dob) return '-';
  const [year, month, day] = dob.split('-').map(Number);
  if (!year) return '-';

  const today = new Date();
  let age = today.getFullYear() - year;
  const hadBirthday =
    today.getMonth() + 1 > month || (today.getMonth() + 1 === month && today.getDate() >= day);
  if (!hadBirthday) age -= 1;
  return age >= 0 ? age : '-';
}

/**
 * The age they reach on this calendar year's birthday.
 *
 * Not `age + 1`: for a birthday that has already gone past this year that
 * would be a year out. Year-of-birthday minus year-of-birth is right whether
 * the day is still ahead or behind.
 */
function turningAge(dob: string | null | undefined): number | string {
  if (!dob) return '-';
  const year = Number(dob.split('-')[0]);
  if (!year) return '-';
  return new Date().getFullYear() - year;
}

/** 'M' is what the column holds; 'Male' is what a report should print. */
function genderLabel(gender: string | null | undefined): string {
  const value = (gender || '').toLowerCase();
  if (value === 'm' || value === 'male') return 'Male';
  if (value === 'f' || value === 'female') return 'Female';
  return value ? 'Other' : '-';
}

/**
 * The class filter carries a list, not a value.
 *
 * The picker lets a reader tick Nursery and LKG together and sends them as one
 * comma-joined string, which every report here compared with `=`. Two classes
 * therefore matched nothing at all: the report answered 'no students' to a
 * question about two hundred of them, which is the worst way for a filter to
 * fail — it looks like an answer.
 */
function namesFrom(filter: string): string[] {
  if (!filter || filter === 'ALL') return [];
  return filter
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
}

/**
 * That list, applied to a column — `class_name` on a students query, or
 * `students.class_name` on one that embeds them.
 *
 * Exact matches only. The three reports that used to filter these in JS did it
 * with `class_section.startsWith('Grade 1')`, which is also true of every row
 * in Grade 10.
 */
function withListFilter<Q>(query: Q, filter: string, column: string): Q {
  const names = namesFrom(filter);
  if (names.length === 0) return query;

  const builder = query as unknown as {
    eq: (column: string, value: string) => Q;
    in: (column: string, values: string[]) => Q;
  };
  return names.length === 1 ? builder.eq(column, names[0]) : builder.in(column, names);
}

export async function getDatabaseReportCategoriesAndReports(
  searchQuery: string = '',
  limit: number = 50,
  offset: number = 0,
) {
  const supabase = await createClient();

  // 1. Fetch categories
  // If there is a search query, we want to fetch categories that have reports matching the search.
  let targetCategoryIds: string[] | null = null;
  if (searchQuery.trim()) {
    const { data: matchingReports } = await (supabase as any)
      .from('student_reports')
      .select('category_id')
      .eq('is_active', true)
      .or(`title.ilike.${likeOperand(searchQuery)},description.ilike.${likeOperand(searchQuery)}`);
    
    if (matchingReports) {
      targetCategoryIds = Array.from(new Set(matchingReports.map((r: any) => r.category_id)));
    } else {
      targetCategoryIds = [];
    }
  }

  // 2. Fetch categories with pagination
  let catQuery = (supabase as any)
    .from('student_report_categories')
    .select('id, code, key, title, description, badge_color, sort_order', { count: 'exact' })
    .order('sort_order', { ascending: true });

  if (targetCategoryIds !== null) {
    if (targetCategoryIds.length === 0) {
      return {
        categories: [],
        total: 0,
        hasNextPage: false,
      };
    }
    catQuery = catQuery.in('id', targetCategoryIds);
  }

  const { data: categoriesData, count } = await catQuery.range(offset, offset + limit - 1);
  const categories = categoriesData ?? [];
  const totalCount = count ?? 0;

  if (categories.length === 0) {
    return {
      categories: [],
      total: totalCount,
      hasNextPage: false,
    };
  }

  const categoryIds = categories.map((c: any) => c.id);

  // 3. Fetch reports for these categories
  let reportsQuery = (supabase as any)
    .from('student_reports')
    .select('id, category_id, report_key, code, title, description, query_type, sort_order')
    .eq('is_active', true)
    .in('category_id', categoryIds)
    .order('sort_order', { ascending: true });

  if (searchQuery.trim()) {
    const like = likeOperand(searchQuery);
    reportsQuery = reportsQuery.or(
      `title.ilike.${like},description.ilike.${like}`,
    );
  }

  const { data: reportsData } = await reportsQuery;
  const reportsList = reportsData ?? [];

  // Map database categories to frontend structure
  const categoriesList = categories.map((cat: any) => {
    const matchingReports = reportsList
      .filter((r: any) => r.category_id === cat.id)
      .map((r: any) => ({
        id: r.report_key,
        code: r.code,
        title: r.title,
        description: r.description,
        categoryKey: cat.key,
        queryType: r.query_type ?? undefined,
      }));

    return {
      id: cat.id,
      key: cat.key,
      number: cat.code,
      title: cat.title,
      description: cat.description,
      badgeColor: cat.badge_color || 'bg-blue-600 text-white',
      reports: matchingReports,
    };
  }).filter((c: any) => c.reports.length > 0) as any as StudentReportCategory[];

  return {
    categories: categoriesList,
    total: totalCount,
    hasNextPage: offset + limit < totalCount,
  };
}

export async function getStudentReportByReportKey(reportKey: string) {
  const supabase = await createClient();

  const { data } = await (supabase as any)
    .from('student_reports')
    .select('id, category_id, report_key, code, title, description, query_type')
    .or(`report_key.eq.${reportKey},code.eq.${reportKey}`)
    .maybeSingle();

  return data as {
    id: string;
    category_id: string;
    report_key: string;
    code: string;
    title: string;
    description: string;
    query_type: string | null;
  } | null;
}

export async function getClassWiseCountReportData(
  schoolId: string,
  classFilter: string = 'ALL',
  sectionFilter: string = 'ALL',
  academicSessionId: string = 'ALL',
  extra: CommonFilters = {},
): Promise<ClassWiseCountReportResult> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id;

  const targetSessionId = academicSessionId !== 'ALL' && academicSessionId ? academicSessionId : sessionId;

  // 1. Fetch classes & sections for this session
  let classesQuery = supabase
    .from('classes')
    .select('id, name, sort_order')
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });

  if (targetSessionId) {
    classesQuery = classesQuery.eq('academic_session_id', targetSessionId);
  }

  const sectionsQuery = supabase
    .from('sections')
    .select('id, class_id, name, sort_order')
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });

  const [{ data: classes }, { data: sections }] = await Promise.all([
    classesQuery,
    sectionsQuery,
  ]);

  const classList = classes ?? [];
  const sectionList = sections ?? [];

  const setOfSections = new Set<string>();
  for (const sec of sectionList) {
    if (sec.name) setOfSections.add(sec.name.trim());
  }

  // 2. Fetch active students count per class_name & section
  let query = supabase
    .from('students')
    .select('class_name, section, status, gender')
    .eq('school_id', schoolId);

  if (targetSessionId) {
    query = query.eq('academic_session_id', targetSessionId);
  }
  query = withListFilter(query, classFilter, 'class_name');
  query = withListFilter(query, sectionFilter, 'section');
  query = withStatusFilter(query, extra);
  query = withCommonFilters(query, extra);

  const students = await selectAllBuilt(query, { label: 'reports/students' });
  const studentRows = students ?? [];

  /*
   * The columns are the school's sections, plus any a student is actually in.
   *
   * The header used to come from the `sections` table alone, and the row and
   * grand totals were summed across the header — so a student sitting in a
   * section nobody had entered there was counted into no column and into no
   * total. The class strength came out lower than the school roll, silently,
   * which is the one thing this report exists to get right.
   */
  for (const s of studentRows) {
    const secName = (s.section || 'A').trim();
    if (secName) setOfSections.add(secName);
  }

  let sectionsHeader = Array.from(setOfSections);
  if (sectionsHeader.length === 0) {
    sectionsHeader = ['A', 'B', 'C', 'D'];
  } else {
    sectionsHeader.sort();
  }

  const countsMap = new Map<string, Record<string, number>>();
  const genderMap = new Map<string, { male: number; female: number; other: number }>();

  for (const s of studentRows) {
    const cName = s.class_name || 'Unassigned';
    const secName = s.section || 'A';
    if (!countsMap.has(cName)) {
      countsMap.set(cName, {});
      genderMap.set(cName, { male: 0, female: 0, other: 0 });
    }
    const secCounts = countsMap.get(cName)!;
    secCounts[secName] = (secCounts[secName] || 0) + 1;

    const split = genderMap.get(cName)!;
    const gender = (s.gender || '').toLowerCase();
    if (gender === 'male' || gender === 'm') split.male++;
    else if (gender === 'female' || gender === 'f') split.female++;
    else split.other++;
  }

  const rows: ClassSectionCountRow[] = [];
  const totals: Record<string, number> = {};
  for (const sec of sectionsHeader) {
    totals[sec] = 0;
  }
  let grandTotal = 0;

  const selectedClasses = namesFrom(classFilter);
  const targetClasses =
    selectedClasses.length > 0
      ? classList.filter((c) => selectedClasses.includes(c.name))
      : classList;

  const classNamesToInclude = targetClasses.length > 0
    ? targetClasses.map((c) => c.name)
    : Array.from(countsMap.keys());

  for (const cName of countsMap.keys()) {
    if (!classNamesToInclude.includes(cName)) {
      classNamesToInclude.push(cName);
    }
  }

  for (const cName of classNamesToInclude) {
    const secCounts = countsMap.get(cName) || {};
    let rowTotal = 0;
    const formattedSecCounts: Record<string, number> = {};

    for (const sec of sectionsHeader) {
      const count = secCounts[sec] || 0;
      formattedSecCounts[sec] = count;
      rowTotal += count;
      totals[sec] = (totals[sec] || 0) + count;
    }

    grandTotal += rowTotal;
    const split = genderMap.get(cName) ?? { male: 0, female: 0, other: 0 };
    rows.push({
      className: cName,
      sectionCounts: formattedSecCounts,
      total: rowTotal,
      male: split.male,
      female: split.female,
      other: split.other,
    });
  }

  return {
    reportType: 'matrix',
    sectionsList: sectionsHeader,
    rows,
    totals,
    grandTotal,
  };
}

export async function getCustomStudentCountReportData(
  schoolId: string,
  classFilter: string = 'ALL',
  sectionFilter: string = 'ALL',
  academicSessionId: string = 'ALL',
  extra: CommonFilters = {},
): Promise<TableReportResult> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id;

  const targetSessionId = academicSessionId !== 'ALL' && academicSessionId ? academicSessionId : sessionId;

  let query = supabase
    .from('students')
    .select('class_name, section, gender')
    .eq('school_id', schoolId);

  if (targetSessionId) {
    query = query.eq('academic_session_id', targetSessionId);
  }
  query = withListFilter(query, classFilter, 'class_name');
  query = withListFilter(query, sectionFilter, 'section');
  query = withStatusFilter(query, extra);
  query = withCommonFilters(query, extra);

  const students = await selectAllBuilt(query, { label: 'reports/students' });
  const studentRows = students ?? [];

  /*
   * One line per class AND section, not per class.
   *
   * 'Grade 1 has 9 boys and 10 girls' is not the question a class teacher asks;
   * they teach Grade 1 C. Rolling the sections up threw away the only breakdown
   * that could be acted on, and the class total is still here as its own line.
   */
  const groups = new Map<
    string,
    { className: string; section: string; male: number; female: number; other: number; total: number }
  >();

  for (const s of studentRows) {
    const className = s.class_name || 'Unassigned';
    const section = s.section || '—';
    const key = `${className}\u0000${section}`;

    if (!groups.has(key)) {
      groups.set(key, { className, section, male: 0, female: 0, other: 0, total: 0 });
    }
    const group = groups.get(key)!;

    const gender = (s.gender || '').toLowerCase();
    if (gender === 'male' || gender === 'm') group.male++;
    else if (gender === 'female' || gender === 'f') group.female++;
    else group.other++;
    group.total++;
  }

  const grand = studentRows.length;
  const share = (count: number) => (grand === 0 ? 0 : Math.round((count / grand) * 1000) / 10);

  const rows = Array.from(groups.values())
    .sort((a, b) => a.className.localeCompare(b.className) || a.section.localeCompare(b.section))
    .map((group) => ({
      class_name: group.className,
      section: group.section,
      male: group.male,
      female: group.female,
      other: group.other,
      total: group.total,
      girls_pct: group.total === 0 ? 0 : Math.round((group.female / group.total) * 1000) / 10,
      share_pct: share(group.total),
    }));

  return {
    reportType: 'table',
    columns: [
      { key: 'class_name', label: 'Class' },
      { key: 'section', label: 'Section' },
      { key: 'male', label: 'Boys' },
      { key: 'female', label: 'Girls' },
      { key: 'other', label: 'Other' },
      { key: 'total', label: 'Total' },
      { key: 'girls_pct', label: 'Girls %' },
      { key: 'share_pct', label: 'Share of school %' },
    ],
    rows,
    totalRecords: rows.length,
  };
}

export async function getStudentCountTallyReportData(
  schoolId: string,
  classFilter: string = 'ALL',
  sectionFilter: string = 'ALL',
  academicSessionId: string = 'ALL',
  extra: CommonFilters = {},
): Promise<TableReportResult> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id;

  const targetSessionId = academicSessionId !== 'ALL' && academicSessionId ? academicSessionId : sessionId;

  let query = supabase
    .from('students')
    .select('class_name, section, blood_group')
    .eq('school_id', schoolId);

  if (targetSessionId) {
    query = query.eq('academic_session_id', targetSessionId);
  }
  query = withListFilter(query, classFilter, 'class_name');
  query = withListFilter(query, sectionFilter, 'section');
  query = withStatusFilter(query, extra);
  query = withCommonFilters(query, extra);

  const students = await selectAllBuilt(query, { label: 'reports/students' });
  const studentRows = students ?? [];

  /*
   * All eight groups, not four.
   *
   * The tally used to count O+, A+, B+ and AB+ and put everything else under
   * 'Others' — which meant every negative group, a third of this school, landed
   * in a bucket. The one moment this report is opened is the moment somebody
   * needs O- donors, and 'Others: 4' cannot answer that.
   */
  const BLOOD_GROUPS = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'];

  const blank = () => {
    const counts: Record<string, number> = { 'Not recorded': 0, Total: 0 };
    for (const group of BLOOD_GROUPS) counts[group] = 0;
    return counts;
  };

  const classGroups: Record<string, Record<string, number>> = {};

  for (const s of studentRows) {
    const cName = s.class_name || 'Unassigned';
    if (!classGroups[cName]) classGroups[cName] = blank();

    const bg = (s.blood_group || '').toUpperCase().replace(/\s+/g, '');
    if (BLOOD_GROUPS.includes(bg)) {
      classGroups[cName][bg]++;
    } else {
      classGroups[cName]['Not recorded']++;
    }
    classGroups[cName]['Total']++;
  }

  const rows: Record<string, string | number>[] = Object.entries(classGroups)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([className, counts]) => ({ class_name: className, ...counts }));

  // The school-wide line, because 'how many O- do we have in the building' is
  // the question, and adding thirteen numbers by eye is how it gets answered
  // wrong.
  if (rows.length > 1) {
    const total = blank();
    for (const row of rows) {
      for (const key of Object.keys(total)) total[key] += Number(row[key] ?? 0);
    }
    rows.push({ class_name: 'All classes', ...total });
  }

  return {
    reportType: 'table',
    columns: [
      { key: 'class_name', label: 'Class' },
      ...BLOOD_GROUPS.map((group) => ({ key: group, label: group })),
      { key: 'Not recorded', label: 'Not recorded' },
      { key: 'Total', label: 'Total' },
    ],
    rows,
    totalRecords: rows.length,
  };
}

export async function getStudentCountMonthlyReportData(
  schoolId: string,
  classFilter: string = 'ALL',
  sectionFilter: string = 'ALL',
  academicSessionId: string = 'ALL',
  extra: CommonFilters = {},
): Promise<TableReportResult> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id;

  const targetSessionId = academicSessionId !== 'ALL' && academicSessionId ? academicSessionId : sessionId;

  let query = supabase
    .from('students')
    .select('class_name, section, date_of_admission, created_at, gender')
    .eq('school_id', schoolId);

  if (targetSessionId) {
    query = query.eq('academic_session_id', targetSessionId);
  }
  query = withListFilter(query, classFilter, 'class_name');
  query = withListFilter(query, sectionFilter, 'section');
  query = withStatusFilter(query, extra);
  query = withCommonFilters(query, extra);

  const students = await selectAllBuilt(query, { label: 'reports/students' });
  const studentRows = students ?? [];

  /*
   * Arrivals and departures in the same month.
   *
   * A running total built from admissions alone only ever goes up, so the line
   * labelled 'Total Enrolled' drifted further from the roll every time somebody
   * left. Exits are counted against the month they left in, and the running
   * total is admissions minus exits — which is what the word means.
   */
  const { data: exits } = await supabase
    .from('student_exits')
    .select('leaving_date, students!inner(academic_session_id, class_name, section)')
    .eq('school_id', schoolId)
    .not('leaving_date', 'is', null);

  const monthlyGroups: Record<
    string,
    { count: number; male: number; female: number; exits: number; rawDate: Date }
  > = {};

  const bucket = (dateStr: string) => {
    const date = new Date(dateStr);
    const key = date.toLocaleString('default', { month: 'long', year: 'numeric' });
    if (!monthlyGroups[key]) {
      monthlyGroups[key] = {
        count: 0,
        male: 0,
        female: 0,
        exits: 0,
        rawDate: new Date(date.getFullYear(), date.getMonth(), 1),
      };
    }
    return monthlyGroups[key];
  };

  for (const s of studentRows) {
    const dateStr = s.date_of_admission || s.created_at;
    if (!dateStr) continue;
    const group = bucket(dateStr);
    group.count++;
    const gender = (s.gender || '').toLowerCase();
    if (gender === 'male' || gender === 'm') group.male++;
    else if (gender === 'female' || gender === 'f') group.female++;
  }

  for (const exit of (exits ?? []) as { leaving_date: string | null; students: any }[]) {
    const student = Array.isArray(exit.students) ? exit.students[0] : exit.students;
    if (!exit.leaving_date || !student) continue;
    if (targetSessionId && student.academic_session_id !== targetSessionId) continue;

    const classNames = namesFrom(classFilter);
    const sectionNames = namesFrom(sectionFilter);
    if (classNames.length > 0 && !classNames.includes(student.class_name)) continue;
    if (sectionNames.length > 0 && !sectionNames.includes(student.section)) continue;

    bucket(exit.leaving_date).exits++;
  }

  const sortedMonths = Object.entries(monthlyGroups).sort(
    (a, b) => a[1].rawDate.getTime() - b[1].rawDate.getTime(),
  );

  let runningTotal = 0;
  const rows = sortedMonths.map(([monthName, info]) => {
    runningTotal += info.count - info.exits;
    return {
      month: monthName,
      admissions: info.count,
      male: info.male,
      female: info.female,
      exits: info.exits,
      net: info.count - info.exits,
      running_total: runningTotal,
    };
  });

  return {
    reportType: 'table',
    columns: [
      { key: 'month', label: 'Month' },
      { key: 'admissions', label: 'New Admissions' },
      { key: 'male', label: 'Boys' },
      { key: 'female', label: 'Girls' },
      { key: 'exits', label: 'Left' },
      { key: 'net', label: 'Net Change' },
      { key: 'running_total', label: 'Total Enrolled' },
    ],
    rows,
    totalRecords: rows.length,
  };
}

export async function getBehaviorIncidentReportData(
  schoolId: string,
  classFilter: string = 'ALL',
  sectionFilter: string = 'ALL',
  academicSessionId: string = 'ALL',
  incidentTypeFilter: string = 'ALL',
  startDateFilter?: string,
  endDateFilter?: string,
  extra: CommonFilters = {},
): Promise<TableReportResult> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id;

  const targetSessionId = academicSessionId !== 'ALL' && academicSessionId ? academicSessionId : sessionId;

  let query = (supabase as any)
    .from('student_incidents')
    .select(
      'id, occurred_on, category, severity, description, action_taken, status, location, parents_informed, informed_on, resolved_on, ' +
        'students!inner(first_name, last_name, admission_no, roll_no, class_name, section, academic_session_id, status, gender, blood_group, religion, house_id, date_of_admission)',
    )
    .eq('school_id', schoolId);

  if (targetSessionId) {
    query = query.eq('students.academic_session_id', targetSessionId);
  }

  // Exact, and server-side. Filtering the mapped rows afterwards meant matching
  // 'Grade 1 - A' against the string 'Grade 1', which every row in Grade 10
  // also starts with.
  query = withListFilter(query, classFilter, 'students.class_name');
  query = withListFilter(query, sectionFilter, 'students.section');
  // Default to everybody. These three reports are about a record — an incident,
  // an exit — and a child who has since left the school still had one; the exit
  // report in particular would otherwise return nothing at all, because leaving
  // is exactly what takes a student off the roll.
  query = withStatusFilter(query, { ...extra, status: extra.status ?? 'ALL' }, 'students.');
  query = withCommonFilters(query, extra, 'students.');
  if (incidentTypeFilter !== 'ALL' && incidentTypeFilter) {
    query = query.eq('category', incidentTypeFilter);
  }
  if (extra.severity && extra.severity !== 'ALL') {
    query = query.eq('severity', extra.severity);
  }
  if (extra.recordStatus && extra.recordStatus !== 'ALL') {
    query = query.eq('status', extra.recordStatus);
  }
  if (startDateFilter) {
    query = query.gte('occurred_on', startDateFilter);
  }
  if (endDateFilter) {
    query = query.lte('occurred_on', endDateFilter);
  }

  query = query.order('occurred_on', { ascending: false });

  const incidents = await selectAllBuilt(query, { label: 'reports/incidents' });
  const rows = (incidents ?? []).map((inc: any) => {
    const student = inc.students || {};
    return {
      admission_no: student.admission_no || '-',
      roll_no: student.roll_no ?? '-',
      student_name: `${student.first_name || ''} ${student.last_name || ''}`.trim(),
      class_section: `${student.class_name || ''} - ${student.section || ''}`,
      date: inc.occurred_on || '-',
      category: inc.category || 'Other',
      severity: inc.severity || 'Minor',
      description: inc.description || '',
      location: inc.location || '-',
      action_taken: inc.action_taken || 'Pending',
      // 'No' rather than blank: an unanswered question about whether the
      // parents were told is not the same as knowing they were not.
      parents_informed: inc.parents_informed ? `Yes${inc.informed_on ? ` (${inc.informed_on})` : ''}` : 'No',
      status: inc.status || 'open',
      resolved_on: inc.resolved_on || '-',
    };
  });

  return {
    reportType: 'table',
    columns: [
      { key: 'admission_no', label: 'Adm No' },
      { key: 'roll_no', label: 'Roll No' },
      { key: 'student_name', label: 'Student Name' },
      { key: 'class_section', label: 'Class & Section' },
      { key: 'date', label: 'Date' },
      { key: 'category', label: 'Category' },
      { key: 'severity', label: 'Severity' },
      { key: 'description', label: 'Incident Description' },
      { key: 'location', label: 'Location' },
      { key: 'action_taken', label: 'Action Taken' },
      { key: 'parents_informed', label: 'Parents Informed' },
      { key: 'status', label: 'Status' },
      { key: 'resolved_on', label: 'Resolved On' },
    ],
    rows,
    totalRecords: rows.length,
  };
}

export async function getStudentRemarkScoresReportData(
  schoolId: string,
  classFilter: string = 'ALL',
  sectionFilter: string = 'ALL',
  academicSessionId: string = 'ALL',
  incidentTypeFilter: string = 'ALL',
  startDateFilter?: string,
  endDateFilter?: string,
  extra: CommonFilters = {},
): Promise<TableReportResult> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id;

  const targetSessionId = academicSessionId !== 'ALL' && academicSessionId ? academicSessionId : sessionId;

  let query = (supabase as any)
    .from('student_incidents')
    .select(
      'id, student_id, severity, category, occurred_on, ' +
        'students!inner(first_name, last_name, admission_no, roll_no, class_name, section, academic_session_id, status, gender, blood_group, religion, house_id, date_of_admission)',
    )
    .eq('school_id', schoolId);

  if (targetSessionId) {
    query = query.eq('students.academic_session_id', targetSessionId);
  }

  // Exact, and server-side. Filtering the mapped rows afterwards meant matching
  // 'Grade 1 - A' against the string 'Grade 1', which every row in Grade 10
  // also starts with.
  query = withListFilter(query, classFilter, 'students.class_name');
  query = withListFilter(query, sectionFilter, 'students.section');
  // Default to everybody. These three reports are about a record — an incident,
  // an exit — and a child who has since left the school still had one; the exit
  // report in particular would otherwise return nothing at all, because leaving
  // is exactly what takes a student off the roll.
  query = withStatusFilter(query, { ...extra, status: extra.status ?? 'ALL' }, 'students.');
  query = withCommonFilters(query, extra, 'students.');
  if (incidentTypeFilter !== 'ALL' && incidentTypeFilter) {
    query = query.eq('category', incidentTypeFilter);
  }
  if (startDateFilter) {
    query = query.gte('occurred_on', startDateFilter);
  }
  if (endDateFilter) {
    query = query.lte('occurred_on', endDateFilter);
  }

  if (extra.severity && extra.severity !== 'ALL') {
    query = query.eq('severity', extra.severity);
  }

  // Typed `any` because the query above is built on `(supabase as any)` — the
  // embedded `students!inner(...)` select has no generated type to infer from.
  // This is the shape this function already had; it is not new looseness.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const incidents = await selectAllBuilt<any>(query, { label: 'reports/incidents' });

  /*
   * Keyed by student id, not by name.
   *
   * Two children called Aditya Sharma — and this school has several pairs —
   * used to collapse into one row, so one of them carried the other's record
   * and the other did not appear at all. A behaviour score charged to the wrong
   * child is the kind of mistake that reaches a parent.
   */
  interface Tally {
    id: string;
    admission_no: string;
    name: string;
    classSection: string;
    total: number;
    minor: number;
    major: number;
    serious: number;
    points: number;
    last: string;
  }

  const studentMap = new Map<string, Tally>();

  for (const inc of (incidents ?? [])) {
    const s = inc.students || {};
    const id = inc.student_id;
    if (!id) continue;

    if (!studentMap.has(id)) {
      studentMap.set(id, {
        id,
        admission_no: s.admission_no || '-',
        name: `${s.first_name || ''} ${s.last_name || ''}`.trim() || '—',
        classSection: `${s.class_name || ''} - ${s.section || ''}`,
        total: 0,
        minor: 0,
        major: 0,
        serious: 0,
        points: 100,
        last: '',
      });
    }

    const tally = studentMap.get(id)!;
    tally.total++;

    const severity = (inc.severity || '').toLowerCase();
    if (severity === 'serious') {
      tally.serious++;
      tally.points -= 20;
    } else if (severity === 'major') {
      tally.major++;
      tally.points -= 10;
    } else {
      tally.minor++;
      tally.points -= 5;
    }

    const occurred = inc.occurred_on || '';
    if (occurred > tally.last) tally.last = occurred;
  }

  const rows = Array.from(studentMap.values())
    // A score is a floor of zero, not a debt. Eleven minor incidents used to
    // read '-55 out of 100'.
    .map((tally) => ({ ...tally, points: Math.max(0, tally.points), last: tally.last || '-' }))
    .sort((a, b) => a.points - b.points || b.total - a.total);

  return {
    reportType: 'table',
    columns: [
      { key: 'admission_no', label: 'Adm No' },
      { key: 'name', label: 'Student Name' },
      { key: 'classSection', label: 'Class & Section' },
      { key: 'total', label: 'Total Incidents' },
      { key: 'minor', label: 'Minor' },
      { key: 'major', label: 'Major' },
      { key: 'serious', label: 'Serious' },
      { key: 'last', label: 'Most Recent' },
      { key: 'points', label: 'Behaviour Score (Out of 100)' },
    ],
    rows: rows as any[],
    totalRecords: rows.length,
  };
}

export async function getAdmissionSummaryReportData(
  schoolId: string,
  classFilter: string = 'ALL',
  sectionFilter: string = 'ALL',
  academicSessionId: string = 'ALL',
  startDateFilter?: string,
  endDateFilter?: string,
  extra: CommonFilters = {},
): Promise<TableReportResult> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id;

  const targetSessionId = academicSessionId !== 'ALL' && academicSessionId ? academicSessionId : sessionId;

  let query = supabase
    .from('students')
    .select(
      'admission_no, roll_no, first_name, last_name, dob, gender, date_of_admission, class_name, section, status, guardian_name, guardian_phone, religion, blood_group, inactive_type, inactive_from',
    )
    .eq('school_id', schoolId);

  if (targetSessionId) {
    query = query.eq('academic_session_id', targetSessionId);
  }
  query = withListFilter(query, classFilter, 'class_name');
  query = withListFilter(query, sectionFilter, 'section');
  query = withStatusFilter(query, extra);
  query = withCommonFilters(query, extra);
  if (startDateFilter) {
    query = query.gte('date_of_admission', startDateFilter);
  }
  if (endDateFilter) {
    query = query.lte('date_of_admission', endDateFilter);
  }

  query = query.order('date_of_admission', { ascending: false });

  const students = await selectAllBuilt(query, { label: 'reports/students' });
  const rows = (students ?? []).map((s) => ({
    admission_no: s.admission_no || '-',
    roll_no: s.roll_no ?? '-',
    student_name: `${s.first_name || ''} ${s.last_name || ''}`.trim(),
    gender: genderLabel(s.gender),
    dob: s.dob || '-',
    class_section: `${s.class_name || ''} - ${s.section || ''}`,
    admission_date: s.date_of_admission || '-',
    guardian_name: s.guardian_name || '-',
    guardian_phone: s.guardian_phone || '-',
    religion: s.religion || '-',
    blood_group: s.blood_group || '-',
    status: s.status || 'active',
    // Only meaningful for somebody who has left; '-' where they have not.
    left_on: s.inactive_from || '-',
    left_reason: s.inactive_type || '-',
  }));

  return {
    reportType: 'table',
    columns: [
      { key: 'admission_no', label: 'Adm No' },
      { key: 'roll_no', label: 'Roll No' },
      { key: 'student_name', label: 'Student Name' },
      { key: 'gender', label: 'Gender' },
      { key: 'dob', label: 'Date of Birth' },
      { key: 'class_section', label: 'Class & Section' },
      { key: 'admission_date', label: 'Date of Admission' },
      { key: 'guardian_name', label: 'Guardian' },
      { key: 'guardian_phone', label: 'Guardian Phone' },
      { key: 'religion', label: 'Religion' },
      { key: 'blood_group', label: 'Blood Group' },
      { key: 'status', label: 'Status' },
      { key: 'left_on', label: 'Left On' },
      { key: 'left_reason', label: 'Left Reason' },
    ],
    rows,
    totalRecords: rows.length,
  };
}

export async function getExitTcReportData(
  schoolId: string,
  classFilter: string = 'ALL',
  sectionFilter: string = 'ALL',
  academicSessionId: string = 'ALL',
  startDateFilter?: string,
  endDateFilter?: string,
  extra: CommonFilters = {},
): Promise<TableReportResult> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id;

  const targetSessionId = academicSessionId !== 'ALL' && academicSessionId ? academicSessionId : sessionId;

  let query = (supabase as any)
    .from('student_exits')
    .select(
      'id, leaving_date, reason, destination, status, tc_no, issued_on, dues_at_issue, decision_note, ' +
        'students!inner(first_name, last_name, admission_no, roll_no, class_name, section, academic_session_id, status, gender, blood_group, religion, house_id, date_of_admission)',
    )
    .eq('school_id', schoolId);

  if (targetSessionId) {
    query = query.eq('students.academic_session_id', targetSessionId);
  }

  // Exact, and server-side. Filtering the mapped rows afterwards meant matching
  // 'Grade 1 - A' against the string 'Grade 1', which every row in Grade 10
  // also starts with.
  query = withListFilter(query, classFilter, 'students.class_name');
  query = withListFilter(query, sectionFilter, 'students.section');
  // Default to everybody. These three reports are about a record — an incident,
  // an exit — and a child who has since left the school still had one; the exit
  // report in particular would otherwise return nothing at all, because leaving
  // is exactly what takes a student off the roll.
  query = withStatusFilter(query, { ...extra, status: extra.status ?? 'ALL' }, 'students.');
  query = withCommonFilters(query, extra, 'students.');
  if (extra.exitReason && extra.exitReason !== 'ALL') {
    query = query.eq('reason', extra.exitReason);
  }
  if (extra.recordStatus && extra.recordStatus !== 'ALL') {
    query = query.eq('status', extra.recordStatus);
  }
  if (startDateFilter) {
    query = query.gte('leaving_date', startDateFilter);
  }
  if (endDateFilter) {
    query = query.lte('leaving_date', endDateFilter);
  }

  query = query.order('leaving_date', { ascending: false });

  const exits = await selectAllBuilt(query, { label: 'reports/exits' });
  const rows = (exits ?? []).map((ex: any) => {
    const student = ex.students || {};
    return {
      admission_no: student.admission_no || '-',
      student_name: `${student.first_name || ''} ${student.last_name || ''}`.trim(),
      class_section: `${student.class_name || ''} - ${student.section || ''}`,
      leaving_date: ex.leaving_date || '-',
      reason: ex.reason || '-',
      destination: ex.destination || '-',
      tc_no: ex.tc_no || '-',
      issued_on: ex.issued_on || '-',
      // A number, so the column adds up in the spreadsheet. An exit with
      // nothing outstanding is a zero, not a dash.
      dues_at_issue: ex.dues_at_issue ?? 0,
      note: ex.decision_note || '-',
      status: ex.status || 'requested',
    };
  });

  return {
    reportType: 'table',
    columns: [
      { key: 'admission_no', label: 'Adm No' },
      { key: 'student_name', label: 'Student Name' },
      { key: 'class_section', label: 'Class & Section' },
      { key: 'leaving_date', label: 'Leaving Date' },
      { key: 'reason', label: 'Reason' },
      { key: 'destination', label: 'Moving To' },
      { key: 'tc_no', label: 'TC Number' },
      { key: 'issued_on', label: 'TC Issued On' },
      { key: 'dues_at_issue', label: 'Dues At Issue' },
      { key: 'note', label: 'Note' },
      { key: 'status', label: 'Status' },
    ],
    rows,
    totalRecords: rows.length,
  };
}

export async function getCustomStudentFilterReportData(
  schoolId: string,
  classFilter: string = 'ALL',
  sectionFilter: string = 'ALL',
  academicSessionId: string = 'ALL',
  extra: CommonFilters = {},
): Promise<TableReportResult> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id;

  const targetSessionId = academicSessionId !== 'ALL' && academicSessionId ? academicSessionId : sessionId;

  let query = supabase
    .from('students')
    .select(
      'admission_no, roll_no, first_name, last_name, gender, dob, blood_group, religion, guardian_name, guardian_phone, father_name, mother_name, phone, email, class_name, section, date_of_admission, status',
    )
    .eq('school_id', schoolId);

  if (targetSessionId) {
    query = query.eq('academic_session_id', targetSessionId);
  }
  query = withListFilter(query, classFilter, 'class_name');
  query = withListFilter(query, sectionFilter, 'section');
  query = withStatusFilter(query, extra);
  query = withCommonFilters(query, extra);

  const students = await selectAllBuilt(query, { label: 'reports/students' });
  const rows = (students ?? [])
    .map((s) => ({
      admission_no: s.admission_no || '-',
      roll_no: s.roll_no ?? '-',
      student_name: `${s.first_name || ''} ${s.last_name || ''}`.trim(),
      class_section: `${s.class_name || ''} - ${s.section || ''}`,
      gender: genderLabel(s.gender),
      dob: s.dob || '-',
      age: ageOn(s.dob),
      blood_group: s.blood_group || '-',
      religion: s.religion || '-',
      guardian: s.guardian_name || '-',
      phone: s.guardian_phone || '-',
      father_name: s.father_name || '-',
      mother_name: s.mother_name || '-',
      student_phone: s.phone || '-',
      email: s.email || '-',
      admission_date: s.date_of_admission || '-',
      status: s.status || 'active',
    }))
    .sort(
      (a, b) =>
        a.class_section.localeCompare(b.class_section) ||
        a.student_name.localeCompare(b.student_name),
    );

  return {
    reportType: 'table',
    columns: [
      { key: 'admission_no', label: 'Adm No' },
      { key: 'roll_no', label: 'Roll No' },
      { key: 'student_name', label: 'Student Name' },
      { key: 'class_section', label: 'Class & Section' },
      { key: 'gender', label: 'Gender' },
      { key: 'dob', label: 'Date of Birth' },
      { key: 'age', label: 'Age' },
      { key: 'blood_group', label: 'Blood Group' },
      { key: 'religion', label: 'Religion' },
      { key: 'guardian', label: 'Guardian' },
      { key: 'phone', label: 'Guardian Phone' },
      { key: 'father_name', label: 'Father' },
      { key: 'mother_name', label: 'Mother' },
      { key: 'student_phone', label: 'Student Phone' },
      { key: 'email', label: 'Email' },
      { key: 'admission_date', label: 'Date of Admission' },
      { key: 'status', label: 'Status' },
    ],
    rows,
    totalRecords: rows.length,
  };
}

export async function getBirthdayCalendarReportData(
  schoolId: string,
  classFilter: string = 'ALL',
  sectionFilter: string = 'ALL',
  monthFilter: string = 'ALL',
  startDateFilter?: string,
  endDateFilter?: string,
  extra: CommonFilters = {},
): Promise<TableReportResult> {
  const supabase = await createClient();
  const year = await getAcademicYear();

  let query = supabase
    .from('students')
    .select(
      'first_name, last_name, admission_no, roll_no, dob, class_name, section, guardian_name, guardian_phone, house_id',
    )
    .eq('school_id', schoolId);

  // The sidebar's session, like every other report. Without this the list
  // carried last year's leavers alongside this year's children, and a class
  // that has since been promoted appeared twice.
  if (year.selected?.id) {
    query = query.eq('academic_session_id', year.selected.id);
  }

  query = withListFilter(query, classFilter, 'class_name');
  query = withListFilter(query, sectionFilter, 'section');
  query = withStatusFilter(query, extra);
  query = withCommonFilters(query, extra);

  const students = await selectAllBuilt(query, { label: 'reports/students' });
  const currentMonth = new Date().getMonth();
  const nextMonth = (currentMonth + 1) % 12;

  const rows = (students ?? [])
    .filter((s) => {
      if (!s.dob) return false;
      const dobDate = new Date(s.dob);
      
      // Dynamic Month filtering
      if (monthFilter !== 'ALL' && monthFilter !== '') {
        const targetMonth = parseInt(monthFilter, 10);
        return dobDate.getMonth() === targetMonth;
      }
      
      // Date Range filtering
      if (startDateFilter || endDateFilter) {
        const dobStr = s.dob; // YYYY-MM-DD
        if (startDateFilter && dobStr < startDateFilter) return false;
        if (endDateFilter && dobStr > endDateFilter) return false;
        return true;
      }

      // Default: current or next month birthdays
      const birthMonth = dobDate.getMonth();
      return birthMonth === currentMonth || birthMonth === nextMonth;
    })
    .map((s) => {
      // Split off the string rather than `new Date(...).getMonth()`: a date-only
      // string is parsed as midnight UTC, so west of Greenwich every birthday
      // silently moved back a day, and the ones on the 1st moved a month.
      const [, month, day] = (s.dob ?? '').split('-').map(Number);
      return {
        admission_no: s.admission_no || '-',
        roll_no: s.roll_no ?? '-',
        student_name: `${s.first_name || ''} ${s.last_name || ''}`.trim(),
        class_section: `${s.class_name || ''} - ${s.section || ''}`,
        dob: s.dob || '-',
        birthday_month: MONTH_NAMES[(month ?? 1) - 1] ?? '-',
        birthday_day: day ?? 0,
        turning: turningAge(s.dob),
        guardian: s.guardian_name || '-',
        guardian_phone: s.guardian_phone || '-',
      };
    })
    // Month first, then day: sorting on the day alone put the 1st of next
    // month above the 30th of this one, which is not the order anybody reads a
    // list of upcoming birthdays in.
    .sort(
      (a, b) =>
        MONTH_NAMES.indexOf(a.birthday_month) - MONTH_NAMES.indexOf(b.birthday_month) ||
        a.birthday_day - b.birthday_day,
    );

  return {
    reportType: 'table',
    columns: [
      { key: 'admission_no', label: 'Adm No' },
      { key: 'roll_no', label: 'Roll No' },
      { key: 'student_name', label: 'Student Name' },
      { key: 'class_section', label: 'Class & Section' },
      { key: 'dob', label: 'Date of Birth' },
      { key: 'birthday_month', label: 'Birth Month' },
      { key: 'birthday_day', label: 'Day' },
      { key: 'turning', label: 'Turns This Year' },
      { key: 'guardian', label: 'Guardian' },
      { key: 'guardian_phone', label: 'Guardian Phone' },
    ],
    rows,
    totalRecords: rows.length,
  };
}

export async function getSiblingMappingReportData(
  schoolId: string,
  classFilter: string = 'ALL',
  sectionFilter: string = 'ALL',
  extra: CommonFilters = {},
): Promise<TableReportResult> {
  const supabase = await createClient();

  const query = (supabase as any)
    .from('student_siblings')
    .select('student_id, sibling_id')
    .eq('school_id', schoolId);

  const siblings = await selectAllBuilt(query, { label: 'reports/siblings' });

  const studentIds = Array.from(
    new Set([
      ...(siblings ?? []).map((s: any) => s.student_id),
      ...(siblings ?? []).map((s: any) => s.sibling_id),
    ]),
  );

  if (studentIds.length === 0) {
    return {
      reportType: 'table',
      columns: [
        { key: 'admission_no', label: 'Adm No' },
        { key: 'student_name', label: 'Student Name' },
        { key: 'class_section', label: 'Class & Section' },
        { key: 'sibling_admission_no', label: 'Sibling Adm No' },
        { key: 'sibling_name', label: 'Sibling Name' },
        { key: 'sibling_class_section', label: 'Sibling Class & Section' },
        { key: 'same_class', label: 'Same Class' },
        { key: 'guardian', label: 'Guardian' },
        { key: 'guardian_phone', label: 'Guardian Phone' },
      ],
      rows: [],
      totalRecords: 0,
    };
  }

  const { data: students } = await supabase
    .from('students')
    .select('id, first_name, last_name, admission_no, class_name, section, guardian_name, guardian_phone')
    .in('id', studentIds);

  const blank = {
    name: '-',
    classSec: '-',
    className: '',
    section: '',
    admissionNo: '-',
    guardian: '-',
    guardianPhone: '-',
  };
  const studentMap = new Map<string, typeof blank>();
  for (const s of (students ?? [])) {
    studentMap.set(s.id, {
      name: `${s.first_name || ''} ${s.last_name || ''}`.trim(),
      classSec: `${s.class_name || ''} - ${s.section || ''}`,
      className: s.class_name || '',
      section: s.section || '',
      admissionNo: s.admission_no || '-',
      guardian: s.guardian_name || '-',
      guardianPhone: s.guardian_phone || '-',
    });
  }

  // The pair is kept when the NAMED student matches; a filter on Grade 1 is a
  // question about Grade 1's siblings, wherever the sibling happens to sit.
  const classNames = namesFrom(classFilter);
  const sectionNames = namesFrom(sectionFilter);

  const rows = (siblings ?? [])
    .filter((sib: any) => {
      const student = studentMap.get(sib.student_id);
      if (!student) return false;
      if (classNames.length > 0 && !classNames.includes(student.className)) return false;
      if (sectionNames.length > 0 && !sectionNames.includes(student.section)) return false;
      return true;
    })
    .map((sib: any) => {
      const student = studentMap.get(sib.student_id) ?? blank;
      const sibling = studentMap.get(sib.sibling_id) ?? blank;
      return {
        admission_no: student.admissionNo,
        student_name: student.name,
        class_section: student.classSec,
        sibling_admission_no: sibling.admissionNo,
        sibling_name: sibling.name,
        sibling_class_section: sibling.classSec,
        // One family, one line to ring. Sibling discounts and a child sent home
        // sick are both phone calls to the same person.
        guardian: student.guardian !== '-' ? student.guardian : sibling.guardian,
        guardian_phone:
          student.guardianPhone !== '-' ? student.guardianPhone : sibling.guardianPhone,
        same_class: student.classSec === sibling.classSec ? 'Yes' : 'No',
      };
    })
    .sort((a: any, b: any) => a.student_name.localeCompare(b.student_name));

  return {
    reportType: 'table',
    columns: [
      { key: 'admission_no', label: 'Adm No' },
      { key: 'student_name', label: 'Student Name' },
      { key: 'class_section', label: 'Class & Section' },
      { key: 'sibling_admission_no', label: 'Sibling Adm No' },
      { key: 'sibling_name', label: 'Sibling Name' },
      { key: 'sibling_class_section', label: 'Sibling Class & Section' },
      { key: 'same_class', label: 'Same Class' },
      { key: 'guardian', label: 'Guardian' },
      { key: 'guardian_phone', label: 'Guardian Phone' },
    ],
    rows,
    totalRecords: rows.length,
  };
}

export async function getDocumentComplianceReportData(
  schoolId: string,
  classFilter: string = 'ALL',
  sectionFilter: string = 'ALL',
  academicSessionId: string = 'ALL',
  documentStatusFilter: string = 'ALL',
  extra: CommonFilters = {},
): Promise<TableReportResult> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id;

  const targetSessionId = academicSessionId !== 'ALL' && academicSessionId ? academicSessionId : sessionId;

  let query = supabase
    .from('students')
    .select('id, first_name, last_name, admission_no, class_name, section, status')
    .eq('school_id', schoolId);

  if (targetSessionId) {
    query = query.eq('academic_session_id', targetSessionId);
  }
  query = withListFilter(query, classFilter, 'class_name');
  query = withListFilter(query, sectionFilter, 'section');
  query = withStatusFilter(query, extra);
  query = withCommonFilters(query, extra);

  const students = await selectAllBuilt(query, { label: 'reports/students' });
  const studentIds = (students ?? []).map((s) => s.id);

  if (studentIds.length === 0) {
    return {
      reportType: 'table',
      columns: [
        { key: 'admission_no', label: 'Adm No' },
        { key: 'student_name', label: 'Student Name' },
        { key: 'class_section', label: 'Class & Section' },
        { key: 'on_file', label: 'On File' },
        { key: 'missing', label: 'Missing' },
        { key: 'status', label: 'Compliance Status' },
      ],
      rows: [],
      totalRecords: 0,
    };
  }

  /*
   * The school's own checklist, not three names baked into this file.
   *
   * The report used to ask every school whether it held a 'birth certificate',
   * an 'aadhaar card' and a 'transfer certificate' — so a school whose list
   * says 'Birth Certificate (Nagar Nigam)' or which also wants a caste
   * certificate saw 'Pending' against every child for ever, with no way to see
   * the documents it actually collects. Where no checklist has been configured
   * the three old names still stand in, so nothing goes blank.
   */
  const { data: docTypes } = await (supabase as any)
    .from('student_document_types')
    .select('name, is_required, class_names, sort_order')
    .eq('school_id', schoolId)
    .order('sort_order');

  interface ChecklistItem {
    name: string;
    key: string;
    required: boolean;
    /** Empty means every class. */
    classNames: string[];
  }

  const configured: ChecklistItem[] = (docTypes ?? []).map((type: any) => ({
    name: type.name,
    key: `doc_${type.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
    required: type.is_required !== false,
    classNames: Array.isArray(type.class_names) ? type.class_names : [],
  }));

  const checklist: ChecklistItem[] =
    configured.length > 0
      ? configured
      : [
          { name: 'Birth Certificate', key: 'doc_birth_certificate', required: true, classNames: [] },
          { name: 'Aadhaar Card', key: 'doc_aadhaar_card', required: true, classNames: [] },
          { name: 'Transfer Certificate', key: 'doc_transfer_certificate', required: true, classNames: [] },
        ];

  const { data: documents } = await (supabase as any)
    .from('student_documents')
    .select('student_id, name, status, file_url, issued_on')
    .in('student_id', studentIds);

  const documentMap = new Map<string, Record<string, string>>();
  for (const doc of (documents ?? [])) {
    if (!documentMap.has(doc.student_id)) documentMap.set(doc.student_id, {});
    documentMap.get(doc.student_id)![String(doc.name ?? '').toLowerCase().trim()] = doc.status;
  }

  const pretty = (status: string) =>
    ({ collected: 'Collected', soft_copy: 'Soft copy', pending: 'Pending' })[status] ??
    status.charAt(0).toUpperCase() + status.slice(1);

  let rows = (students ?? []).map((s) => {
    const held = documentMap.get(s.id) || {};
    const row: Record<string, string | number | null> = {
      admission_no: s.admission_no || '-',
      student_name: `${s.first_name || ''} ${s.last_name || ''}`.trim(),
      class_section: `${s.class_name || ''} - ${s.section || ''}`,
    };

    let onFile = 0;
    let missing = 0;
    let anySoftCopy = 0;

    for (const item of checklist) {
      // A document the school only asks of certain classes is not missing from
      // the others; it was never asked for.
      const applies =
        item.classNames.length === 0 || item.classNames.includes(s.class_name ?? '');
      if (!applies) {
        row[item.key] = 'Not required';
        continue;
      }

      const status = held[item.name.toLowerCase().trim()] ?? 'pending';
      row[item.key] = pretty(status);
      if (status === 'collected') onFile += 1;
      else if (item.required) missing += 1;
      if (status === 'soft_copy') anySoftCopy += 1;
    }

    row.on_file = onFile;
    row.missing = missing;
    row.soft_copies = anySoftCopy;
    row.status = missing === 0 ? 'Compliant' : 'Pending Documents';
    return row;
  });

  if (documentStatusFilter !== 'ALL' && documentStatusFilter !== '') {
    rows = rows.filter((row) => {
      if (documentStatusFilter === 'collected') return Number(row.missing) === 0;
      if (documentStatusFilter === 'pending') return Number(row.missing) > 0;
      if (documentStatusFilter === 'soft_copy') return Number(row.soft_copies) > 0;
      return true;
    });
  }

  return {
    reportType: 'table',
    columns: [
      { key: 'admission_no', label: 'Adm No' },
      { key: 'student_name', label: 'Student Name' },
      { key: 'class_section', label: 'Class & Section' },
      ...checklist.map((item) => ({ key: item.key, label: item.name })),
      { key: 'on_file', label: 'On File' },
      { key: 'missing', label: 'Missing' },
      { key: 'status', label: 'Compliance Status' },
    ],
    rows,
    totalRecords: rows.length,
  };
}

export async function getPortalActivityReportData(
  schoolId: string,
  classFilter: string = 'ALL',
  sectionFilter: string = 'ALL',
  academicSessionId: string = 'ALL',
  extra: CommonFilters = {},
): Promise<TableReportResult> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id;

  const targetSessionId = academicSessionId !== 'ALL' && academicSessionId ? academicSessionId : sessionId;

  let query = supabase
    .from('students')
    .select(
      'first_name, last_name, admission_no, roll_no, username, login_enabled, email, guardian_name, guardian_phone, class_name, section, status',
    )
    .eq('school_id', schoolId);

  if (targetSessionId) {
    query = query.eq('academic_session_id', targetSessionId);
  }
  query = withListFilter(query, classFilter, 'class_name');
  query = withListFilter(query, sectionFilter, 'section');
  query = withStatusFilter(query, extra);
  query = withCommonFilters(query, extra);

  const students = await selectAllBuilt(query, { label: 'reports/students' });
  const rows = (students ?? []).map((s) => ({
    admission_no: s.admission_no || '-',
    roll_no: s.roll_no ?? '-',
    student_name: `${s.first_name || ''} ${s.last_name || ''}`.trim(),
    class_section: `${s.class_name || ''} - ${s.section || ''}`,
    username: s.username || '-',
    login_enabled: s.login_enabled ? 'Enabled' : 'Disabled',
    // The three states are not two: an account that exists but is switched
    // off needs a different action from one that was never created.
    account: !s.username ? 'No account' : s.login_enabled ? 'Active' : 'Suspended',
    email: s.email || '-',
    guardian: s.guardian_name || '-',
    guardian_phone: s.guardian_phone || '-',
  }));

  return {
    reportType: 'table',
    columns: [
      { key: 'admission_no', label: 'Adm No' },
      { key: 'roll_no', label: 'Roll No' },
      { key: 'student_name', label: 'Student Name' },
      { key: 'class_section', label: 'Class & Section' },
      { key: 'username', label: 'Username' },
      { key: 'account', label: 'Account' },
      { key: 'login_enabled', label: 'Portal Access' },
      { key: 'email', label: 'Email' },
      { key: 'guardian', label: 'Guardian' },
      { key: 'guardian_phone', label: 'Guardian Phone' },
    ],
    rows,
    totalRecords: rows.length,
  };
}

/** The five roster columns every filter dropdown on the reports screen is built from. */
interface RosterTraitRow {
  class_name: string | null;
  section: string | null;
  blood_group: string | null;
  religion: string | null;
  house_id: string | null;
}

export async function getStudentReportFilterOptions() {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id;

  /*
   * Every dropdown on the reports screen, in one wave.
   *
   * ── What was wrong ────────────────────────────────────────────────────────
   * This asked the `students` table THREE separate times — once for class
   * names, once for sections, once for blood group / religion / house — and
   * every one of them was an unbounded read of the whole roll. PostgREST stops
   * at 1,000 rows and does not say so, so at a school of any size these
   * dropdowns were built from whichever thousand students came back first.
   *
   * That is the failure the note on the traits read already warns about:
   *
   *     "one that omits it where there are forty is a filter that cannot ask
   *      the question"
   *
   * — arrived at not by a school having no Jain students, but by the read
   * stopping before it reached them. A class could vanish from the class filter
   * the same way, on a page whose whole purpose is to slice the roll.
   *
   * ── What it does now ──────────────────────────────────────────────────────
   * One paged read of the five columns, and every distinct set derived from it.
   * Three scans of the roll became one, and the six reads that do not depend on
   * each other now go together instead of one after another.
   */
  let rosterQuery = supabase
    .from('students')
    .select('class_name, section, blood_group, religion, house_id');

  if (sessionId) rosterQuery = rosterQuery.eq('academic_session_id', sessionId);

  let classesQuery = supabase
    .from('classes')
    .select('name, sort_order')
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });

  if (sessionId) {
    classesQuery = classesQuery.eq('academic_session_id', sessionId);
  }

  const [
    { data: sessions },
    roster,
    { data: classesFromTable },
    { data: sectionsFromTable },
    exitReasonRows,
    { data: houseRows },
  ] = await Promise.all([
    supabase.from('academic_sessions').select('id, name').order('name', { ascending: false }),
    selectAllBuilt<RosterTraitRow>(rosterQuery, { label: 'reportFilterOptions.students' }),
    classesQuery,
    supabase
      .from('sections')
      .select('name, sort_order')
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true }),
    // Distinct reasons off a per-student table, so it has the same ceiling: a
    // school with a thousand leavers on record would lose the rarer reasons.
    selectAllBuilt<{ reason: string | null }>(
      (supabase as any).from('student_exits').select('reason'),
      { label: 'reportFilterOptions.exits' },
    ),
    supabase.from('houses').select('id, name').order('sort_order'),
  ]);

  const distinct = (values: (string | null)[]) =>
    Array.from(new Set(values.map((value) => (value ?? '').trim()).filter(Boolean))).sort();

  // Build a sort map from the classes table
  const classSortMap = new Map<string, number>();
  (classesFromTable ?? []).forEach((c, idx) => {
    classSortMap.set(c.name, c.sort_order ?? idx);
  });

  /*
   * The class names students are ACTUALLY in, which is the point of reading the
   * roll rather than the `classes` table: a class missing from the master table
   * for this session still has to appear in the filter. The `classes` table
   * contributes the order and nothing else.
   */
  const uniqueClasses = distinct(roster.map((r) => r.class_name)).sort((a, b) => {
    const aOrder = classSortMap.has(a) ? classSortMap.get(a)! : 9999;
    const bOrder = classSortMap.has(b) ? classSortMap.get(b)! : 9999;
    if (aOrder !== bOrder) return aOrder - bOrder;
    return a.localeCompare(b);
  });

  const sectionSortMap = new Map<string, number>();
  (sectionsFromTable ?? []).forEach((s, idx) => {
    sectionSortMap.set(s.name, s.sort_order ?? idx);
  });

  const uniqueSections = distinct(roster.map((r) => r.section)).sort((a, b) => {
    const aOrder = sectionSortMap.has(a) ? sectionSortMap.get(a)! : 9999;
    const bOrder = sectionSortMap.has(b) ? sectionSortMap.get(b)! : 9999;
    if (aOrder !== bOrder) return aOrder - bOrder;
    return a.localeCompare(b);
  });

  /*
   * Blood group, religion and house stay gated on a selected year.
   *
   * The read they replaced filtered on `sessionId ?? '00000000-…'` — a sentinel
   * that matches nothing — so with no year chosen these three lists came back
   * empty while the class and section lists did not. That asymmetry is
   * preserved rather than quietly repaired: this change is about the 1,000-row
   * ceiling, and deciding what those dropdowns should show in a year-less state
   * is a different question with a different owner.
   */
  const traitRows = sessionId ? roster : [];
  const bloodGroups = distinct(traitRows.map((row) => row.blood_group));
  const religions = distinct(traitRows.map((row) => row.religion));

  const usedHouses = new Set(traitRows.map((row) => row.house_id).filter(Boolean));
  const houses = (houseRows ?? [])
    .filter((house) => usedHouses.has(house.id))
    .map((house) => ({ key: house.id, label: house.name }));

  const exits = exitReasonRows;
  const uniqueExitReasons = Array.from(
    new Set((exits ?? []).map((e: any) => e.reason).filter(Boolean)),
  ) as string[];
  if (uniqueExitReasons.length === 0) {
    uniqueExitReasons.push('Transfer', 'Graduation', 'Withdrawal', 'Other');
  }

  return {
    academicSessions: (sessions ?? []).map((s) => ({ id: s.id, name: s.name })),
    classes: uniqueClasses,
    sections: uniqueSections,
    incidentCategories: [
      { key: 'discipline', label: 'Discipline' },
      { key: 'bullying', label: 'Bullying' },
      { key: 'property', label: 'Property Damage' },
      { key: 'attendance', label: 'Attendance' },
      { key: 'uniform', label: 'Uniform Infraction' },
      { key: 'academic', label: 'Academic Misconduct' },
      { key: 'safety', label: 'Safety Violation' },
      { key: 'commendation', label: 'Commendation' },
      { key: 'other', label: 'Other' },
    ],
    documentStatuses: [
      { key: 'pending', label: 'Pending Documents' },
      { key: 'soft_copy', label: 'Soft Copy Uploaded' },
      { key: 'collected', label: 'Collected / Compliant' },
    ],
    months: [
      { key: '0', label: 'January' },
      { key: '1', label: 'February' },
      { key: '2', label: 'March' },
      { key: '3', label: 'April' },
      { key: '4', label: 'May' },
      { key: '5', label: 'June' },
      { key: '6', label: 'July' },
      { key: '7', label: 'August' },
      { key: '8', label: 'September' },
      { key: '9', label: 'October' },
      { key: '10', label: 'November' },
      { key: '11', label: 'December' },
    ],
    exitReasons: uniqueExitReasons,
    bloodGroups,
    religions,
    houses,
    genders: [
      { key: 'M', label: 'Male' },
      { key: 'F', label: 'Female' },
      { key: 'Other', label: 'Other' },
    ],
    statuses: [
      { key: 'active', label: 'On the roll' },
      { key: 'inactive', label: 'No longer on the roll' },
    ],
    severities: [
      { key: 'minor', label: 'Minor' },
      { key: 'major', label: 'Major' },
      { key: 'serious', label: 'Serious' },
    ],
    incidentStatuses: [
      { key: 'open', label: 'Open' },
      { key: 'resolved', label: 'Resolved' },
      { key: 'closed', label: 'Closed' },
    ],
    exitStatuses: [
      { key: 'requested', label: 'Requested' },
      { key: 'approved', label: 'Approved' },
      { key: 'issued', label: 'TC issued' },
      { key: 'rejected', label: 'Rejected' },
    ],
  };
}

export async function getStudentCustomReportBuilderData(
  schoolId: string,
  classFilter: string = 'ALL',
  sectionFilter: string = 'ALL',
  academicSessionId: string = 'ALL',
  statusFilter: string = 'active',
  genderFilter: string = 'ALL',
  fieldsParam: string = '',
  searchQuery: string = '',
): Promise<TableReportResult> {
  const supabase = await createClient();

  let query = supabase
    .from('students')
    .select('*')
    .eq('school_id', schoolId);

  if (statusFilter !== 'ALL' && statusFilter) {
    query = query.eq('status', statusFilter as 'active' | 'inactive');
  }

  if (academicSessionId !== 'ALL' && academicSessionId) {
    query = query.eq('academic_session_id', academicSessionId);
  }

  if (classFilter !== 'ALL' && classFilter) {
    const selectedClasses = classFilter.split(',').map((c) => c.trim()).filter(Boolean);
    if (selectedClasses.length === 1) {
      query = query.eq('class_name', selectedClasses[0]);
    } else if (selectedClasses.length > 1) {
      query = query.in('class_name', selectedClasses);
    }
  }

  if (sectionFilter !== 'ALL' && sectionFilter) {
    query = query.eq('section', sectionFilter);
  }

  if (genderFilter !== 'ALL' && genderFilter) {
    query = query.eq('gender', genderFilter);
  }

  if (searchQuery.trim().length >= 2) {
    const like = likeOperand(searchQuery);
    query = query.or(
      `first_name.ilike.${like},last_name.ilike.${like},admission_no.ilike.${like}`
    );
  }

  const [{ data: rows }, customFields] = await Promise.all([
    query.order('first_name').limit(500),
    // The questions this school added to the student record. They are read here
    // rather than trusted from the request: a column is offered because the
    // school placed the field on the student form, and a `custom:` id naming
    // anything else resolves to nothing rather than to a JSONB key of the
    // caller's choosing.
    getCustomFieldsForForm(['student']),
  ]);
  const students = rows ?? [];
  const customByKey = new Map(customFields.map((field) => [field.field_key, field]));

  const fieldLabelMap: Record<string, string> = {
    first_name: 'First Name',
    last_name: 'Last Name',
    admission_no: 'Admission No',
    class_section: 'Class & Section',
    gender: 'Gender',
    dob: 'Date of Birth',
    date_of_admission: 'Date of Admission',
    blood_group: 'Blood Group',
    religion: 'Religion',
    email: 'Email',
    phone: 'Primary Contact No',
    status: 'Status',
    father_name: 'Father Name',
    father_phone: 'Father Contact No',
    mother_name: 'Mother Name',
    mother_phone: 'Mother Contact No',
    guardian_name: 'Guardian Name',
    guardian_phone: 'Guardian Contact No',
    special_needs: 'Special Needs',
    roll_no: 'Roll No',
    // Local Guardian
    local_guardian_name: 'Local Guardian Name',
    local_guardian_relation: 'Relation (Local)',
    local_guardian_phone: 'Primary Contact No. (Local)',
    local_guardian_phone_alt: 'Secondary Contact No. (Local)',
    local_guardian_email: 'Email (Local)',
    local_guardian_addr1: 'Address Line 1 (Local)',
    local_guardian_addr2: 'Address Line 2 (Local)',
    local_guardian_country: 'Country (Local)',
    local_guardian_state: 'State (Local)',
    local_guardian_city: 'City (Local)',
    local_guardian_pincode: 'Pincode (Local)',
    // Legal Guardian
    legal_guardian_name: 'Legal Guardian Name',
    legal_guardian_relation: 'Relation (Legal)',
    legal_guardian_phone: 'Primary Contact No. (Legal)',
    legal_guardian_phone_alt: 'Secondary Contact No. (Legal)',
    legal_guardian_email: 'Email (Legal)',
    legal_guardian_addr1: 'Address Line 1 (Legal)',
    legal_guardian_addr2: 'Address Line 2 (Legal)',
    legal_guardian_country: 'Country (Legal)',
    legal_guardian_state: 'State (Legal)',
    legal_guardian_city: 'City (Legal)',
    legal_guardian_pincode: 'Pincode (Legal)',
  };

  const selectedFieldList = fieldsParam
    ? fieldsParam.split(',').map((f) => f.trim()).filter(Boolean)
    : ['admission_no', 'first_name', 'last_name', 'class_section', 'gender', 'phone', 'father_name'];

  /**
   * A custom field is asked for as `custom:<field_key>`, never as the bare key.
   *
   * Its key is the school's to choose, and three of them in this database are
   * `religion`, `blood_group` and `father_name` — the same ids the built-in
   * columns use. Unprefixed, picking the school's own "Religion" question would
   * have silently returned the `students.religion` column instead, which is a
   * different answer to a different question.
   */
  const customKeyOf = (id: string) => customColumnKey(id);

  const columns = selectedFieldList.map((id) => {
    const customKey = customKeyOf(id);
    const custom = customKey ? customByKey.get(customKey) : undefined;
    return {
      key: id,
      label:
        custom?.label ??
        fieldLabelMap[id] ??
        (customKey ?? id).replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase()),
    };
  });

  const mappedRows = students.map((student) => {
    const details = (student.details ?? {}) as Record<string, any>;
    const answers = (student.custom_fields ?? {}) as Record<string, unknown>;
    const rowObj: Record<string, string | number | null> = {};

    selectedFieldList.forEach((fieldId) => {
      const customKey = customKeyOf(fieldId);
      if (customKey) {
        // Straight out of the bag `confirm_admission()` filled at admission and
        // the student form writes to since. A tick box is stored as a boolean
        // and has to be spelt out — `false` printed as an empty cell, which
        // reads as "not answered" rather than as "no".
        const value = answers[customKey];
        rowObj[fieldId] =
          typeof value === 'boolean'
            ? value
              ? 'Yes'
              : 'No'
            : value === undefined || value === null || value === ''
              ? '—'
              : typeof value === 'number'
                ? value
                : String(value);
        return;
      }

      switch (fieldId) {
        case 'first_name':
          rowObj[fieldId] = student.first_name;
          break;
        case 'last_name':
          rowObj[fieldId] = student.last_name ?? '';
          break;
        case 'admission_no':
          rowObj[fieldId] = student.admission_no ?? '—';
          break;
        case 'class_section':
          rowObj[fieldId] = [student.class_name, student.section].filter(Boolean).join(' - ') || '—';
          break;
        case 'gender':
          rowObj[fieldId] = student.gender ?? '—';
          break;
        case 'dob':
          rowObj[fieldId] = student.dob ?? '—';
          break;
        case 'date_of_admission':
          rowObj[fieldId] = student.date_of_admission ?? '—';
          break;
        case 'blood_group':
          rowObj[fieldId] = student.blood_group ?? details.blood_group ?? '—';
          break;
        case 'religion':
          rowObj[fieldId] = student.religion ?? details.religion ?? '—';
          break;
        case 'email':
          rowObj[fieldId] = student.email ?? '—';
          break;
        case 'phone':
          rowObj[fieldId] = student.phone ?? student.guardian_phone ?? '—';
          break;
        case 'status':
          rowObj[fieldId] = student.status;
          break;
        case 'father_name':
          rowObj[fieldId] = student.father_name ?? details.father_name ?? '—';
          break;
        case 'father_phone':
          rowObj[fieldId] = details.father_mobile ?? details.father_phone ?? '—';
          break;
        case 'mother_name':
          rowObj[fieldId] = student.mother_name ?? details.mother_name ?? '—';
          break;
        case 'mother_phone':
          rowObj[fieldId] = details.mother_mobile ?? details.mother_phone ?? '—';
          break;
        case 'guardian_name':
          rowObj[fieldId] = student.guardian_name ?? '—';
          break;
        case 'guardian_phone':
          rowObj[fieldId] = student.guardian_phone ?? '—';
          break;
        case 'special_needs':
          rowObj[fieldId] = details.special_needs === 'yes' ? 'Yes' : 'No';
          break;
        case 'roll_no':
          rowObj[fieldId] = student.roll_no ?? '—';
          break;
        default:
          rowObj[fieldId] = details[fieldId] ?? (student as any)[fieldId] ?? '—';
          break;
      }
    });

    return rowObj;
  });

  return {
    reportType: 'table',
    columns,
    rows: mappedRows,
    totalRecords: mappedRows.length,
  };
}
