import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { selectAllBuilt } from '@/lib/supabase/select-all';

import { applyStudentOrder } from '@/lib/students/order';
/**
 * Lookups the Add Member screen needs: the school's membership types, and
 * every active student/staff person who does not already hold a membership —
 * `library_members` has a unique `(school_id, member_type, member_id)`, so
 * offering an already-enrolled person here would only produce a duplicate
 * error on submit.
 */
export async function loadMemberFormLookups(schoolId: string) {
  const supabase = await createClient();

  const [{ data: membershipTypes }, { data: existingMembers }] = await Promise.all([
    supabase
      .from('library_membership_types')
      .select('id, name')
      .eq('school_id', schoolId)
      .eq('status', 'active')
      .is('archived_at', null)
      .order('name'),
    supabase.from('library_members').select('member_type, member_id').eq('school_id', schoolId),
  ]);

  const enrolledStudentIds = new Set(
    (existingMembers ?? []).filter((m) => m.member_type === 'student').map((m) => m.member_id),
  );
  const enrolledStaffIds = new Set(
    (existingMembers ?? []).filter((m) => m.member_type === 'staff').map((m) => m.member_id),
  );

  // The member picker lists everyone who could be enrolled. Capped, a librarian
  // at a large school simply cannot find most of the children to enrol them —
  // and the box gives no sign that anybody is missing from it.
  const [allStudents, allStaff] = await Promise.all([
    selectAllBuilt(
      applyStudentOrder(
        supabase
          .from('students')
          .select('id, first_name, last_name, admission_no, class_name, section')
          .eq('school_id', schoolId)
          .eq('status', 'active'),
      ),
      { label: 'students/library-members' },
    ),
    // Staff rarely reach a thousand, but this list is the other half of the
    // same picker and must not be the half that silently ends early.
    selectAllBuilt(
      supabase
        .from('staff')
        .select('id, first_name, last_name, employee_no, department, designation')
        .eq('school_id', schoolId)
        .eq('status', 'active')
        .order('first_name'),
      { label: 'staff/library-members' },
    ),
  ]);

  return {
    membershipTypes: membershipTypes ?? [],
    students: (allStudents ?? []).filter((s) => !enrolledStudentIds.has(s.id)),
    staff: (allStaff ?? []).filter((s) => !enrolledStaffIds.has(s.id)),
  };
}

export type MemberFormLookups = Awaited<ReturnType<typeof loadMemberFormLookups>>;
