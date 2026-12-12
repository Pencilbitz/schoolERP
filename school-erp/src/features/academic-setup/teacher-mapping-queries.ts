import 'server-only';

import { getAcademicYear } from '@/lib/academic-year';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type {
  MappingWorkspace,
  MappingYearOption,
} from '@/features/academic-setup/teacher-mapping-types';

/**
 * Everything the subject-teacher mapping screen reads, for ONE academic year.
 *
 * Four tabs of one screen show the same facts from four angles, so they are
 * given one reader rather than four: a class-wise grid and a teacher-wise list
 * that disagree about who teaches 6B are worse than either of them being wrong,
 * because a school then has to decide which screen to believe.
 *
 * ── Why the year is a filter and not a footnote ────────────────────────────
 * It was neither. This reader selected every class the school had ever had, so
 * on a school that had rolled over, next year's Grade 1 and this year's Grade 1
 * both appeared, identically named, one of them staffed. The completion figures
 * counted both — "49 of 55 staffed" where six of the gaps belonged to a year
 * nobody was teaching yet — and clicking into the wrong one silently staffed the
 * wrong year's register. Everything below now belongs to the year the app's own
 * switcher is on, and the screen names it.
 *
 * ── Why allocations are scoped through their CLASS ─────────────────────────
 * `class_subjects` carries an `academic_session_id` of its own, and it is the
 * wrong column to filter on: it is nullable, and it has historically disagreed
 * with the class it points at (a whole tenant's allocations were once stamped
 * with the following year while their classes sat in the current one). A class
 * belongs to exactly one session, so `class_id` already carries the year and
 * cannot disagree with itself. Scoping by the year's classes is therefore both
 * correct and immune to that stamp drifting again.
 *
 * ── Why three rounds of queries and not one ───────────────────────────────
 * The second round needs the year's class ids and the third needs the resulting
 * allocation ids. The alternative — read every section, allocation and teacher
 * link the school has ever had and filter in the browser — is one round trip
 * cheaper and ships five years of another year's rows to the client to be thrown
 * away. Subjects, staff and the year list have no such dependency and ride in
 * the first round.
 *
 * ── Why `staff` carries the employee number ───────────────────────────────
 * A school with two teachers called Sunita Sharma cannot tell them apart by
 * name, and the employee number is the thing their own spreadsheet is keyed on —
 * which is also what makes the bulk import possible.
 */
export async function getMappingWorkspace(): Promise<MappingWorkspace> {
  const session = await requirePage('subjects');
  const year = await getAcademicYear();
  const supabase = await createClient();

  const writable = canEdit({ role: session.role, permissions: session.permissions }, 'subjects');

  /**
   * `school_id` is stated on every query as well as being enforced by RLS.
   *
   * Not redundancy for its own sake: `apply_tenant_rls` narrows these tables to
   * `active_school_id()`, and the column here says out loud which school the
   * screen is about, so a later refactor onto a definer function or a service
   * client cannot silently widen it. The same reasoning runs through the write
   * side of this module.
   */
  const schoolId = session.schoolId;

  /* ---- Round one: what does not depend on the year's classes ------------- */
  const [subjects, staff, classCounts] = await Promise.all([
    supabase
      .from('subjects')
      .select('id, name, code, subject_type, is_active')
      .eq('school_id', schoolId)
      .order('sort_order')
      .order('name'),
    supabase
      .from('staff')
      .select('id, first_name, last_name, employee_no, designation, department')
      .eq('school_id', schoolId)
      .eq('status', 'active')
      .order('first_name')
      .order('last_name'),
    // Only to tell a year with classes from one without: a rollover offers the
    // previous year as a source, and offering an empty year is a dead end.
    supabase.from('classes').select('academic_session_id').eq('school_id', schoolId),
  ]);

  const classesPerYear = new Map<string, number>();
  for (const row of classCounts.data ?? []) {
    const key = row.academic_session_id;
    if (!key) continue;
    classesPerYear.set(key, (classesPerYear.get(key) ?? 0) + 1);
  }

  const years: MappingYearOption[] = year.years.map((option) => ({
    id: option.id,
    name: option.name,
    isActive: option.is_active,
    classes: classesPerYear.get(option.id) ?? 0,
  }));

  const staffRows = (staff.data ?? []).map((row) => ({
    id: row.id,
    name: `${row.first_name} ${row.last_name ?? ''}`.trim(),
    employee_no: row.employee_no,
    designation: row.designation,
    department: row.department,
  }));

  /**
   * No year, nothing to map.
   *
   * A school with no academic session has no classes either, so every query
   * below would return nothing — but "nothing" is the wrong thing to show,
   * because the reason is a setup step and the screen can name it. The subjects
   * and staff it did find are still handed over so the empty state can say
   * whether those exist too.
   */
  if (!year.selected) {
    return {
      year: null,
      years,
      classes: [],
      sections: [],
      subjects: subjects.data ?? [],
      staff: staffRows,
      allocations: [],
      teachers: [],
      canEdit: writable,
    };
  }

  const selected = {
    id: year.selected.id,
    name: year.selected.name,
    isActive: year.selected.is_active,
    isHistorical: year.isHistorical,
    isFuture: year.isFuture,
  };

  const { data: classRows } = await supabase
    .from('classes')
    .select('id, name, sort_order')
    .eq('school_id', schoolId)
    .eq('academic_session_id', selected.id)
    .order('sort_order')
    .order('name');

  const classIds = (classRows ?? []).map((row) => row.id);

  if (classIds.length === 0) {
    return {
      year: selected,
      years,
      classes: [],
      sections: [],
      subjects: subjects.data ?? [],
      staff: staffRows,
      allocations: [],
      teachers: [],
      canEdit: writable,
    };
  }

  /* ---- Round two: this year's sections and allocations ------------------- */
  const [sections, allocations] = await Promise.all([
    supabase
      .from('sections')
      .select('id, class_id, name, sort_order, class_teacher_id, assistant_class_teacher_id')
      .eq('school_id', schoolId)
      .in('class_id', classIds)
      .order('sort_order')
      .order('name'),
    supabase
      .from('class_subjects')
      .select('id, class_id, section_id, subject_id, is_elective, weekly_periods, sort_order')
      .eq('school_id', schoolId)
      .in('class_id', classIds)
      .order('sort_order'),
  ]);

  const allocationIds = (allocations.data ?? []).map((row) => row.id);

  /* ---- Round three: who teaches them ------------------------------------ */
  const teachers = allocationIds.length
    ? await supabase
        .from('class_subject_teachers')
        .select('id, class_subject_id, staff_id, is_primary')
        .eq('school_id', schoolId)
        .in('class_subject_id', allocationIds)
    : { data: [] };

  return {
    year: selected,
    years,
    classes: classRows ?? [],
    sections: sections.data ?? [],
    subjects: subjects.data ?? [],
    staff: staffRows,
    allocations: allocations.data ?? [],
    teachers: teachers.data ?? [],
    canEdit: writable,
  };
}
