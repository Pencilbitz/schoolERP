/**
 * What the subject-teacher mapping screens are looking at.
 *
 * Client-safe on purpose: every view of this screen is a client component, and
 * the shapes have to cross that boundary. Nothing here imports `server-only`,
 * Supabase or the row types' server neighbours — `teacher-mapping-queries.ts`
 * produces these, the browser only reads them.
 *
 * ── The one thing worth understanding before reading the views ─────────────
 * ── The second thing: everything here belongs to ONE academic year ─────────
 * A class is a row of `classes` that exists in exactly one academic session, so
 * a class id already carries the year. The workspace is built from the classes
 * of the SELECTED year only — see `teacher-mapping-queries.ts` for why the
 * allocations are scoped through their class rather than through their own
 * `academic_session_id` stamp.
 *
 * A mapping row is an ALLOCATION (`class_subjects`), not a section. An
 * allocation is either one section's ("6A does Physics with Mrs Rao") or the
 * whole class's (`section_id` null — "every section of 6 does Physics, one
 * teacher"). The old grid expanded a whole-class allocation into one row per
 * section, each showing the same teachers and each editing all of them at once;
 * a school removing a teacher from what looked like 6B removed them from 6A and
 * 6C as well, with nothing on screen saying so. So a whole-class allocation is
 * ONE row here, labelled as covering every section, and the expansion is gone.
 */

/**
 * The academic year the screen is looking at.
 *
 * Named on the screen rather than merely filtered by, because the same class
 * names exist in every year: "Grade 6 · English · nobody" is a different fact
 * in 2026-27 and in 2027-28, and a screen that shows one while the school
 * believes it is looking at the other is worse than one that shows neither.
 */
export interface MappingYear {
  id: string;
  name: string;
  isActive: boolean;
  /** Strictly behind the school's current year — its records are history. */
  isHistorical: boolean;
  /** Not started yet. Writable: a school staffs next year's timetable in March. */
  isFuture: boolean;
}

/** One of the school's years, as the copy-from picker offers it. */
export interface MappingYearOption {
  id: string;
  name: string;
  isActive: boolean;
  /** How many classes it holds — a year with none is nothing to copy from. */
  classes: number;
}

export interface MappingClass {
  id: string;
  name: string;
  sort_order: number;
}

export interface MappingSection {
  id: string;
  class_id: string;
  name: string;
  sort_order: number;
  class_teacher_id: string | null;
  /** The second class teacher (0148) — same sight of the section as the first. */
  assistant_class_teacher_id: string | null;
}

export interface MappingSubject {
  id: string;
  name: string;
  code: string | null;
  subject_type: string;
  is_active: boolean;
}

export interface MappingStaff {
  id: string;
  name: string;
  /** What a school actually calls a teacher in a spreadsheet. */
  employee_no: string | null;
  designation: string | null;
  department: string | null;
}

export interface MappingAllocation {
  id: string;
  class_id: string;
  /** Null = every section of the class, taught by one set of teachers. */
  section_id: string | null;
  subject_id: string;
  is_elective: boolean;
  weekly_periods: number;
  sort_order: number;
}

export interface MappingTeacherLink {
  id: string;
  class_subject_id: string;
  staff_id: string;
  is_primary: boolean;
}

export interface MappingWorkspace {
  /**
   * The year every class, section and allocation below belongs to.
   *
   * Null only when the school has no academic session at all, which is a setup
   * step rather than an empty screen — the screen says so and links to it.
   */
  year: MappingYear | null;
  /** Every year the school has, newest first. The source list for a rollover. */
  years: MappingYearOption[];
  classes: MappingClass[];
  sections: MappingSection[];
  subjects: MappingSubject[];
  staff: MappingStaff[];
  allocations: MappingAllocation[];
  teachers: MappingTeacherLink[];
  /** False for a reader: every control renders, disabled, rather than vanishing. */
  canEdit: boolean;
}

/** The label a whole-class allocation carries where a section name would go. */
export const ALL_SECTIONS = 'All sections';

/* -------------------------------------------------------------------------- */
/* One row of the grid                                                        */
/* -------------------------------------------------------------------------- */

export interface MappingRow {
  /** The `class_subjects` id. Unique per row — a whole-class row is not split. */
  allocationId: string;
  classId: string;
  className: string;
  /** Null for a whole-class allocation. */
  sectionId: string | null;
  sectionName: string;
  /** True when this row covers every section of the class. */
  wholeClass: boolean;
  subjectId: string;
  subjectName: string;
  subjectCode: string | null;
  isElective: boolean;
  isCoScholastic: boolean;
  weeklyPeriods: number;
  /** At most one, but an array so the empty case needs no special casing. */
  primary: MappingStaff[];
  assistants: MappingStaff[];
  /** The class teachers of this row's section; empty for a whole-class row. */
  classTeacher: MappingStaff | null;
  assistantClassTeacher: MappingStaff | null;
  mapped: boolean;
  sortKey: string;
}

export function staffName(staff: MappingStaff | null | undefined): string {
  return staff?.name ?? '';
}

/** Name, plus the employee number when the school has one for them. */
export function staffLabel(staff: MappingStaff, withEmployeeNo = false): string {
  return withEmployeeNo && staff.employee_no ? `${staff.name} (${staff.employee_no})` : staff.name;
}

/**
 * Every allocation as one row, with names, teachers and class teachers resolved.
 *
 * Built once per view rather than looked up per cell: the old grid ran
 * `allocations.find()` and `staff.find()` inside the render of every cell of
 * every row, which is O(rows x subjects x staff) on a screen a school scrolls.
 */
export function buildMappingRows(data: MappingWorkspace): MappingRow[] {
  const classById = new Map(data.classes.map((row) => [row.id, row]));
  const sectionById = new Map(data.sections.map((row) => [row.id, row]));
  const subjectById = new Map(data.subjects.map((row) => [row.id, row]));
  const staffById = new Map(data.staff.map((row) => [row.id, row]));

  const byAllocation = new Map<string, { primary: MappingStaff[]; assistants: MappingStaff[] }>();
  for (const link of data.teachers) {
    const person = staffById.get(link.staff_id);
    if (!person) continue;
    let bucket = byAllocation.get(link.class_subject_id);
    if (!bucket) {
      bucket = { primary: [], assistants: [] };
      byAllocation.set(link.class_subject_id, bucket);
    }
    (link.is_primary ? bucket.primary : bucket.assistants).push(person);
  }

  const classOrder = new Map(data.classes.map((row, index) => [row.id, index]));
  const sectionOrder = new Map(data.sections.map((row, index) => [row.id, index]));

  const rows: MappingRow[] = [];

  for (const allocation of data.allocations) {
    const cls = classById.get(allocation.class_id);
    const subject = subjectById.get(allocation.subject_id);
    // An allocation whose class or subject is gone is a row nobody can act on.
    // It is skipped rather than drawn as "— / —", which reads like a bug.
    if (!cls || !subject) continue;

    const section = allocation.section_id ? sectionById.get(allocation.section_id) : null;
    if (allocation.section_id && !section) continue;

    const bucket = byAllocation.get(allocation.id);
    const primary = bucket?.primary ?? [];

    rows.push({
      allocationId: allocation.id,
      classId: cls.id,
      className: cls.name,
      sectionId: section?.id ?? null,
      sectionName: section?.name ?? ALL_SECTIONS,
      wholeClass: !section,
      subjectId: subject.id,
      subjectName: subject.name,
      subjectCode: subject.code,
      isElective: allocation.is_elective,
      isCoScholastic: subject.subject_type === 'co_scholastic',
      weeklyPeriods: allocation.weekly_periods,
      primary,
      assistants: bucket?.assistants ?? [],
      classTeacher: section?.class_teacher_id
        ? (staffById.get(section.class_teacher_id) ?? null)
        : null,
      assistantClassTeacher: section?.assistant_class_teacher_id
        ? (staffById.get(section.assistant_class_teacher_id) ?? null)
        : null,
      mapped: primary.length > 0,
      sortKey: [
        String(classOrder.get(cls.id) ?? 999).padStart(4, '0'),
        // A whole-class row sorts above the sections it covers.
        section ? String(sectionOrder.get(section.id) ?? 999).padStart(4, '0') : '0000',
        subject.name.toLowerCase(),
      ].join('|'),
    });
  }

  rows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  return rows;
}

/**
 * The subjects one section actually has: its own allocations, plus the ones
 * its class holds for every section.
 */
export function allocationsForSection(
  rows: MappingRow[],
  classId: string,
  sectionId: string | null,
): MappingRow[] {
  return rows.filter(
    (row) => row.classId === classId && (row.sectionId === sectionId || row.wholeClass),
  );
}

/** What one teacher is on, whether they lead the subject or assist on it. */
export function rowsForTeacher(rows: MappingRow[], staffId: string): MappingRow[] {
  return rows.filter(
    (row) =>
      row.primary.some((person) => person.id === staffId) ||
      row.assistants.some((person) => person.id === staffId),
  );
}

/** The sections this person is class teacher of, either of the two titles. */
export function sectionsLedBy(
  data: MappingWorkspace,
  staffId: string,
): { section: MappingSection; assistant: boolean }[] {
  return data.sections
    .filter(
      (section) =>
        section.class_teacher_id === staffId || section.assistant_class_teacher_id === staffId,
    )
    .map((section) => ({ section, assistant: section.assistant_class_teacher_id === staffId }));
}

/* -------------------------------------------------------------------------- */
/* The third axis: one subject, across the school                             */
/* -------------------------------------------------------------------------- */

/**
 * One subject and every class that takes it.
 *
 * The screen could be read by class and by teacher, and not by subject — which
 * is the question a head of department actually asks: "who takes English, and
 * where is nobody taking it?" Answering it meant scrolling fourteen expanded
 * classes and holding the answer in your head.
 */
export interface SubjectMappingGroup {
  subject: MappingSubject;
  rows: MappingRow[];
  /** Allocations of this subject that have a subject teacher. */
  staffed: number;
  /** Distinct classes that teach it. */
  classes: number;
  /** Everybody who takes it, subject teachers and co-teachers alike, once each. */
  teachers: MappingStaff[];
}

/**
 * Every subject the school has allocated anywhere, in the school's own order.
 *
 * Subjects with no allocation at all are included when `includeUnallocated` is
 * on: "English exists but no class has been given it" is the one state this view
 * can report that no other tab can, and dropping those rows would make the view
 * agree with the others by hiding the disagreement.
 */
export function groupRowsBySubject(
  data: MappingWorkspace,
  rows: MappingRow[],
  includeUnallocated = true,
): SubjectMappingGroup[] {
  const bySubject = new Map<string, MappingRow[]>();
  for (const row of rows) {
    const list = bySubject.get(row.subjectId);
    if (list) list.push(row);
    else bySubject.set(row.subjectId, [row]);
  }

  const groups: SubjectMappingGroup[] = [];

  for (const subject of data.subjects) {
    const own = bySubject.get(subject.id) ?? [];
    if (own.length === 0 && !includeUnallocated) continue;

    const seen = new Set<string>();
    const teachers: MappingStaff[] = [];
    for (const row of own) {
      for (const person of [...row.primary, ...row.assistants]) {
        if (seen.has(person.id)) continue;
        seen.add(person.id);
        teachers.push(person);
      }
    }

    groups.push({
      subject,
      rows: own,
      staffed: own.filter((row) => row.mapped).length,
      classes: new Set(own.map((row) => row.classId)).size,
      teachers,
    });
  }

  return groups;
}

/* -------------------------------------------------------------------------- */
/* What one person holds — the list a handover moves                          */
/* -------------------------------------------------------------------------- */

export interface TeacherHoldings {
  /** Allocations they lead. The name on the report card. */
  primary: MappingRow[];
  /** Allocations they assist on. */
  assisting: MappingRow[];
  /** Sections they are class teacher of, first or second. */
  led: { section: MappingSection; assistant: boolean }[];
}

/**
 * Everything one member of staff is on, split by the kind of thing it is.
 *
 * The handover dialog needs the split rather than one list: moving somebody's
 * subject teaching to a colleague and moving their class-teacher titles are two
 * different decisions, and a school replacing a teacher who has resigned often
 * wants the first without the second.
 */
export function holdingsOf(
  data: MappingWorkspace,
  rows: MappingRow[],
  staffId: string,
): TeacherHoldings {
  return {
    primary: rows.filter((row) => row.primary.some((person) => person.id === staffId)),
    assisting: rows.filter((row) => row.assistants.some((person) => person.id === staffId)),
    led: sectionsLedBy(data, staffId),
  };
}
