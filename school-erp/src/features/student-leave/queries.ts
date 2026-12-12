import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { fullName } from '@/lib/format';
import type { StudentLeaveRequestRow } from '@/types/database';

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

/** The live (non-promoted) student record behind the signed-in login. */
export async function getMyStudent(supabase: SupabaseClient, profileId: string) {
  const { data } = await supabase
    .from('students')
    .select('id, first_name, last_name, class_name, section, section_id')
    .eq('profile_id', profileId)
    .eq('promoted', false)
    .maybeSingle();
  return data;
}

/**
 * The class teacher assigned to a student's section, or null if none is set.
 *
 * Goes through `class_teacher_for_student` (0095) rather than reading
 * `sections`/`staff` directly — a parent/student login holds no page grant on
 * either table, only the narrower right to see who teaches their own child's
 * section, which is what that function checks.
 */
export async function getClassTeacher(supabase: SupabaseClient, studentId: string | null) {
  if (!studentId) return null;
  const { data: teacher } = await supabase
    .rpc('class_teacher_for_student', { p_student_id: studentId })
    .maybeSingle();
  return teacher ? { id: teacher.id, name: fullName(teacher.first_name, teacher.last_name) } : null;
}

export interface StudentLeaveRequestWithNames extends StudentLeaveRequestRow {
  student_name: string;
  /** "Class 6 · B", or null when the student record carries neither. */
  student_class: string | null;
  class_teacher_name: string | null;
  decided_by_name: string | null;
}

/** Attaches display names, same reasoning as the staff leave queries. */
async function withNames(
  supabase: SupabaseClient,
  rows: StudentLeaveRequestRow[],
): Promise<StudentLeaveRequestWithNames[]> {
  if (rows.length === 0) return [];

  const studentIds = [...new Set(rows.map((row) => row.student_id))];
  const staffIds = [
    ...new Set(rows.flatMap((row) => [row.class_teacher_id, row.decided_by].filter(Boolean))),
  ] as string[];

  const [{ data: studentRows }, { data: staffRows }] = await Promise.all([
    supabase
      .from('students')
      .select('id, first_name, last_name, class_name, section')
      .in('id', studentIds),
    staffIds.length > 0
      ? supabase.from('staff').select('id, first_name, last_name').in('id', staffIds)
      : Promise.resolve({ data: [] }),
  ]);

  const studentName = new Map(
    (studentRows ?? []).map((s) => [s.id, fullName(s.first_name, s.last_name)]),
  );
  // A teacher deciding a queue of requests reads the class before the name —
  // it is how they tell two children called Aarav apart.
  const studentClass = new Map(
    (studentRows ?? []).map((s) => [
      s.id,
      [s.class_name, s.section].filter(Boolean).join(' · ') || null,
    ]),
  );
  const staffName = new Map((staffRows ?? []).map((s) => [s.id, fullName(s.first_name, s.last_name)]));

  /*
   * The names a class teacher cannot read for herself.
   *
   * `students` selects behind the `students` page key, and
   * `starting_role_grants()` does not give that to a Teacher — verified on
   * DEMO, where the class teacher named on her section's requests holds no
   * page grants at all. So the read above came back EMPTY for her and every
   * card said "Unknown student" over a real child's application.
   *
   * 0585's `leave_queue_students()` exists for exactly this: a definer that
   * returns the name and the class for the rows that name HER as class
   * teacher, without widening `students`. Asked only when the direct read came
   * up short, so a key-holder pays nothing for it.
   */
  if ((studentRows ?? []).length < studentIds.length) {
    const { data: queue, error } = await supabase.rpc('leave_queue_students');
    if (error) {
      console.error('[student-leave] leave_queue_students failed:', error.message);
    }
    for (const row of queue ?? []) {
      if (row.student_name && !studentName.has(row.student_id)) {
        studentName.set(row.student_id, row.student_name);
      }
      if (row.student_class && !studentClass.has(row.student_id)) {
        studentClass.set(row.student_id, row.student_class);
      }
    }
  }

  return rows.map((row) => ({
    ...row,
    student_name: studentName.get(row.student_id) ?? 'Unknown student',
    student_class: studentClass.get(row.student_id) ?? null,
    class_teacher_name: row.class_teacher_id ? (staffName.get(row.class_teacher_id) ?? null) : null,
    decided_by_name: row.decided_by ? (staffName.get(row.decided_by) ?? null) : null,
  }));
}

export async function getMyStudentLeaveRequests(supabase: SupabaseClient, studentId: string) {
  const { data } = await supabase
    .from('student_leave_requests')
    .select('*')
    .eq('student_id', studentId)
    .order('created_at', { ascending: false });

  return withNames(supabase, (data ?? []) as StudentLeaveRequestRow[]);
}

/** Requests waiting on this staff member's decision as a class teacher. */
export async function getStudentRequestsAwaitingMe(supabase: SupabaseClient, staffId: string) {
  const { data } = await supabase
    .from('student_leave_requests')
    .select('*')
    .eq('class_teacher_id', staffId)
    .eq('status', 'pending')
    .order('created_at', { ascending: true });

  return withNames(supabase, (data ?? []) as StudentLeaveRequestRow[]);
}

/** Every pending student leave request in the school — HR/admin oversight. */
export async function getAllPendingStudentRequests(supabase: SupabaseClient) {
  const { data } = await supabase
    .from('student_leave_requests')
    .select('*')
    .eq('status', 'pending')
    .order('created_at', { ascending: true });

  return withNames(supabase, (data ?? []) as StudentLeaveRequestRow[]);
}

export interface StudentLeaveOverview {
  pending: number;
  approvedThisMonth: number;
  rejectedThisMonth: number;
  studentCount: number;
  recent: StudentLeaveRequestWithNames[];
}

export async function getStudentLeaveOverview(supabase: SupabaseClient): Promise<StudentLeaveOverview> {
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const monthStartIso = monthStart.toISOString();

  const [{ data: recentData }, pendingCount, approvedCount, rejectedCount, studentCountResult] =
    await Promise.all([
      supabase
        .from('student_leave_requests')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(10),
      supabase
        .from('student_leave_requests')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'pending'),
      supabase
        .from('student_leave_requests')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'approved')
        .gte('decided_at', monthStartIso),
      supabase
        .from('student_leave_requests')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'rejected')
        .gte('decided_at', monthStartIso),
      supabase.from('students').select('*', { count: 'exact', head: true }).eq('status', 'active'),
    ]);

  return {
    pending: pendingCount.count ?? 0,
    approvedThisMonth: approvedCount.count ?? 0,
    rejectedThisMonth: rejectedCount.count ?? 0,
    studentCount: studentCountResult.count ?? 0,
    recent: await withNames(supabase, (recentData ?? []) as StudentLeaveRequestRow[]),
  };
}
