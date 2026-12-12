import 'server-only';

import { cache } from 'react';

import { applyStudentOrder } from '@/lib/students/order';
import { createClient } from '@/lib/supabase/server';
import { requireTenant } from '@/lib/auth/session';
import { WEEKDAY_NAMES } from '@/features/academic-setup/constants';
import type {
  ClassSubjectView,
  ElectiveAllocation,
  ElectiveStudent,
  StaffOption,
} from '@/features/academic-setup/constants';
import type {
  AcademicSessionRow,
  ClassRow,
  HolidayRow,
  HouseRow,
  PeriodRow,
  SectionRow,
  StreamRow,
  SubjectGroupRow,
  SubjectRow,
  SubjectType,
  TimetableGridRow,
  Weekday,
  WorkingDayRow,
} from '@/types/database';

/**
 * Phase 1 readers. RLS scopes everything to the tenant; these add ordering and
 * the joins the screens need.
 */

// Re-exported so server callers have one import site; the definitions live in
// a client-safe module because the timetable grid needs them in the browser.
export {
  WEEKDAY_NAMES,
  WEEKDAY_SHORT,
  type ClassSubjectView,
  type ElectiveAllocation,
  type ElectiveStudent,
  type StaffOption,
} from '@/features/academic-setup/constants';

export const listSubjects = cache(async (): Promise<SubjectRow[]> => {
  const supabase = await createClient();
  const { data } = await supabase
    .from('subjects')
    .select('*')
    .order('sort_order')
    .order('name');
  return data ?? [];
});

export const listSubjectGroups = cache(async (): Promise<SubjectGroupRow[]> => {
  const supabase = await createClient();
  const { data } = await supabase.from('subject_groups').select('*').order('name');
  return data ?? [];
});

export const listHouses = cache(async (): Promise<HouseRow[]> => {
  const supabase = await createClient();
  const { data } = await supabase.from('houses').select('*').order('sort_order').order('name');
  return data ?? [];
});

export const listStreams = cache(async (): Promise<StreamRow[]> => {
  const supabase = await createClient();
  const { data } = await supabase.from('streams').select('*').order('sort_order').order('name');
  return data ?? [];
});

export const listPeriods = cache(async (): Promise<PeriodRow[]> => {
  const supabase = await createClient();
  const { data } = await supabase
    .from('periods')
    .select('*')
    .order('sort_order')
    .order('start_time');
  return data ?? [];
});

export const listHolidays = cache(async (): Promise<HolidayRow[]> => {
  const supabase = await createClient();
  const { data } = await supabase.from('holidays').select('*').order('start_date');
  return data ?? [];
});

/**
 * The seven-day pattern, always complete.
 *
 * 0015 backfills every tenant, but a row could still be missing (a weekday
 * deleted by hand), and a form bound to six days would silently drop one.
 */
export const getWorkingDays = cache(async (): Promise<WorkingDayRow[]> => {
  const session = await requireTenant();
  const supabase = await createClient();
  const { data } = await supabase.from('working_days').select('*').order('weekday');

  const byWeekday = new Map((data ?? []).map((row) => [row.weekday, row]));

  return WEEKDAY_NAMES.map((_, index) => {
    const weekday = index as Weekday;
    return (
      byWeekday.get(weekday) ?? {
        id: `virtual-${weekday}`,
        school_id: session.schoolId,
        weekday,
        // Sunday off, everything else on — the same default is_working_day() uses.
        is_working: weekday !== 0,
        is_half_day: false,
        note: null,
      }
    );
  });
});

export const listSessions = cache(async (): Promise<AcademicSessionRow[]> => {
  const supabase = await createClient();
  const { data } = await supabase
    .from('academic_sessions')
    .select('*')
    .order('start_date', { ascending: false });
  return data ?? [];
});

export const listClasses = cache(async (): Promise<ClassRow[]> => {
  const supabase = await createClient();
  const { data } = await supabase.from('classes').select('*').order('sort_order').order('name');
  return data ?? [];
});

export const listSections = cache(async (): Promise<SectionRow[]> => {
  const supabase = await createClient();
  const { data } = await supabase.from('sections').select('*').order('sort_order').order('name');
  return data ?? [];
});

export const listTeachers = cache(async (): Promise<StaffOption[]> => {
  const supabase = await createClient();
  const { data } = await supabase
    .from('staff')
    .select('id, first_name, last_name, designation')
    .eq('status', 'active')
    .order('first_name');

  return (data ?? []).map((row) => ({
    id: row.id,
    name: `${row.first_name} ${row.last_name ?? ''}`.trim(),
    designation: row.designation,
  }));
});

/** A section's whole week, names already resolved by the RPC. */
export async function getTimetable(sectionId: string): Promise<TimetableGridRow[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc('timetable_grid', { p_section_id: sectionId });
  return data ?? [];
}

/**
 * Class-subject mappings with every label resolved.
 *
 * PostgREST embedding rather than four round trips — the screen shows names,
 * not ids, and this table is small enough that the join is free.
 */
export async function listClassSubjects(): Promise<ClassSubjectView[]> {
  const supabase = await createClient();

  const { data } = await supabase
    .from('class_subjects')
    .select(
      `id, class_id, section_id, subject_id, staff_id, is_elective,
       max_marks, pass_marks, weekly_periods, sort_order,
       classes ( name ), sections ( name ),
       subjects ( name, code, subject_type, is_graded ),
       staff ( first_name, last_name )`,
    )
    .order('sort_order');

  type Embedded = {
    id: string;
    class_id: string;
    section_id: string | null;
    subject_id: string;
    staff_id: string | null;
    is_elective: boolean;
    max_marks: number;
    pass_marks: number;
    weekly_periods: number;
    sort_order: number;
    classes: { name: string } | null;
    sections: { name: string } | null;
    subjects: {
      name: string;
      code: string | null;
      subject_type: SubjectType;
      is_graded: boolean;
    } | null;
    staff: { first_name: string; last_name: string | null } | null;
  };

  return ((data ?? []) as unknown as Embedded[]).map((row) => ({
    id: row.id,
    class_id: row.class_id,
    class_name: row.classes?.name ?? '—',
    section_id: row.section_id,
    section_name: row.sections?.name ?? null,
    subject_id: row.subject_id,
    subject_name: row.subjects?.name ?? '—',
    subject_code: row.subjects?.code ?? null,
    subject_type: row.subjects?.subject_type ?? 'core',
    is_graded: row.subjects?.is_graded ?? true,
    staff_id: row.staff_id,
    staff_name: row.staff
      ? `${row.staff.first_name} ${row.staff.last_name ?? ''}`.trim()
      : null,
    is_elective: row.is_elective,
    max_marks: row.max_marks,
    pass_marks: row.pass_marks,
    weekly_periods: row.weekly_periods,
    sort_order: row.sort_order,
  }));
}

/**
 * Every optional subject in the school, and who is on its roll.
 *
 * ── Why the students are loaded here and not per class on demand ──────────
 * Because only the classes that HAVE an optional subject are loaded at all,
 * and that is a small set in every school — a handful of senior classes with
 * a second language or a computer elective. A school with no electives pays
 * one query and gets two empty arrays; a school with four pays for those four
 * classes' rolls and nothing else.
 *
 * The alternative — fetching a roll when a class is clicked — needs a server
 * action, a loading state and a cache per class, to save a payload that is
 * three hundred short rows at its worst.
 */
export async function listElectiveRolls(): Promise<{
  allocations: ElectiveAllocation[];
  students: ElectiveStudent[];
}> {
  const supabase = await createClient();

  const { data: rows } = await supabase
    .from('class_subjects')
    .select(
      `id, class_id, section_id,
       classes ( name ), sections ( name ), subjects ( name, code )`,
    )
    .eq('is_elective', true)
    .order('sort_order');

  type Embedded = {
    id: string;
    class_id: string;
    section_id: string | null;
    classes: { name: string } | null;
    sections: { name: string } | null;
    subjects: { name: string; code: string | null } | null;
  };

  const allocations = (rows ?? []) as unknown as Embedded[];
  if (allocations.length === 0) return { allocations: [], students: [] };

  const classIds = [...new Set(allocations.map((row) => row.class_id))];

  const [{ data: enrolments }, { data: students }] = await Promise.all([
    supabase
      .from('student_subjects')
      .select('class_subject_id, student_id')
      .in(
        'class_subject_id',
        allocations.map((row) => row.id),
      )
      .is('ends_on', null),
    applyStudentOrder(
      supabase
        .from('students')
        .select('id, first_name, last_name, roll_no, admission_no, class_id, section_id')
        .in('class_id', classIds)
        .eq('status', 'active'),
    ),
  ]);

  const roll = new Map<string, string[]>();
  for (const row of enrolments ?? []) {
    if (!roll.has(row.class_subject_id)) roll.set(row.class_subject_id, []);
    roll.get(row.class_subject_id)!.push(row.student_id);
  }

  return {
    allocations: allocations.map((row) => ({
      classSubjectId: row.id,
      classId: row.class_id,
      className: row.classes?.name ?? '—',
      sectionId: row.section_id,
      sectionName: row.sections?.name ?? null,
      subjectName: row.subjects?.name ?? '—',
      subjectCode: row.subjects?.code ?? null,
      enrolled: roll.get(row.id) ?? [],
    })),
    /* `class_id` is nullable on `students` — a child mid-transfer has none —
       and the `.in()` above already means every row here has one. Narrowed
       rather than coerced, so a null cannot quietly join the wrong class. */
    students: (students ?? [])
      .filter((student): student is typeof student & { class_id: string } =>
        student.class_id !== null,
      )
      .map((student) => ({
        id: student.id,
        name: `${student.first_name} ${student.last_name ?? ''}`.trim(),
        rollNo: student.roll_no,
        admissionNo: student.admission_no,
        classId: student.class_id,
        sectionId: student.section_id,
      })),
  };
}
