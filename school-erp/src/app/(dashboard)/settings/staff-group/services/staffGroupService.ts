'use server';

import { createClient } from '@/lib/supabase/server';
import { requirePage } from '@/lib/auth/session';
import { revalidatePath } from 'next/cache';

const PG_MESSAGES: Record<string, string> = {
  '23505': 'A staff group with this name already exists.',
  '23503': 'This record is referenced elsewhere and cannot be changed.',
  '42P01': 'Database table missing. Please run database migrations.',
  '42501': 'You do not have permission to perform this action.',
};

function parseError(error: any): string {
  if (!error) return 'An unexpected error occurred.';
  if (typeof error === 'string') return error;
  if (error.code && PG_MESSAGES[error.code]) return PG_MESSAGES[error.code];
  if (typeof error.message === 'string') {
    if (error.message.includes('relation "public.staff_groups" does not exist') || error.message.includes('staff_groups')) {
      return 'Staff groups table is missing in the database. Please execute migration 0189_staff_groups.sql.';
    }
    return error.message;
  }
  return 'Failed to execute operation. Please try again.';
}

export async function fetchGroupsData() {
  await requirePage('staff');
  const supabase = await createClient();

  try {
    const [
      { data: groups, error: groupsError },
      { data: groupMembers, error: membersError },
    ] = await Promise.all([
      (supabase as any)
        .from('staff_groups')
        .select('*')
        .order('group_name'),
      (supabase as any)
        .from('staff_group_members')
        .select('*'),
    ]);

    if (groupsError && groupsError.message) {
      console.warn('staff_groups query notice:', groupsError.message);
    }
    if (membersError && membersError.message) {
      console.warn('staff_group_members query notice:', membersError.message);
    }

    const memberCounts: Record<string, number> = {};
    (groupMembers ?? []).forEach((m: any) => {
      memberCounts[m.group_id] = (memberCounts[m.group_id] || 0) + 1;
    });

    const formattedGroups = (groups ?? []).map((g: any) => ({
      ...g,
      assignedStaffCount: memberCounts[g.id] || 0,
    }));

    return {
      groups: formattedGroups,
      groupMembers: groupMembers ?? [],
    };
  } catch (err) {
    console.error('fetchGroupsData error:', err);
    return {
      groups: [],
      groupMembers: [],
    };
  }
}

export async function fetchEmployeesWithGroupsData() {
  await requirePage('staff');
  const supabase = await createClient();

  let staff: any[] = [];
  let groups: any[] = [];
  let members: any[] = [];
  let departmentsData: any[] = [];
  let designationsData: any[] = [];

  try {
    const [
      staffRes,
      groupsRes,
      membersRes,
      deptRes,
      desigRes,
    ] = await Promise.allSettled([
      supabase
        .from('staff')
        .select('id, employee_no, first_name, last_name, designation, department, status')
        .order('first_name'),
      (supabase as any)
        .from('staff_groups')
        .select('*')
        .order('group_name'),
      (supabase as any)
        .from('staff_group_members')
        .select('*'),
      supabase.from('departments').select('name').order('name'),
      supabase.from('designations').select('name').order('name'),
    ]);

    if (staffRes.status === 'fulfilled' && staffRes.value.data) {
      staff = staffRes.value.data;
    }
    if (groupsRes.status === 'fulfilled' && groupsRes.value.data) {
      groups = groupsRes.value.data;
    }
    if (membersRes.status === 'fulfilled' && membersRes.value.data) {
      members = membersRes.value.data;
    }
    if (deptRes.status === 'fulfilled' && deptRes.value.data) {
      departmentsData = deptRes.value.data;
    }
    if (desigRes.status === 'fulfilled' && desigRes.value.data) {
      designationsData = desigRes.value.data;
    }
  } catch (err) {
    console.error('fetchEmployeesWithGroupsData error:', err);
  }

  const staffGroupsMap: Record<string, any[]> = {};
  members.forEach((m: any) => {
    const grp = groups.find((g: any) => g.id === m.group_id);
    if (grp) {
      if (!staffGroupsMap[m.staff_id]) staffGroupsMap[m.staff_id] = [];
      staffGroupsMap[m.staff_id].push({
        memberId: m.id,
        groupId: grp.id,
        groupName: grp.group_name,
        assignedAt: m.created_at,
      });
    }
  });

  const formattedStaff = staff.map((s: any) => ({
    ...s,
    fullName: `${s.first_name || ''} ${s.last_name || ''}`.trim() || 'Unnamed Staff',
    employeeId: s.employee_no || (s.id ? s.id.slice(0, 8) : 'N/A'),
    assignedGroups: staffGroupsMap[s.id] || [],
    groupCount: (staffGroupsMap[s.id] || []).length,
  }));

  const deptSet = new Set<string>();
  departmentsData.forEach((d: any) => d.name && deptSet.add(d.name));
  staff.forEach((s: any) => s.department && deptSet.add(s.department));

  const desigSet = new Set<string>();
  designationsData.forEach((d: any) => d.name && desigSet.add(d.name));
  staff.forEach((s: any) => s.designation && desigSet.add(s.designation));

  return {
    staff: formattedStaff,
    groups: groups,
    departments: Array.from(deptSet).sort(),
    designations: Array.from(desigSet).sort(),
  };
}

export async function createStaffGroup(groupName: string, description?: string, isActive: boolean = true) {
  const { schoolId } = await requirePage('staff');
  const supabase = await createClient();

  const cleanName = groupName.trim();
  if (!cleanName) throw new Error('Group name is required');

  const { error } = await (supabase as any).from('staff_groups').insert({
    school_id: schoolId,
    group_name: cleanName,
    description: description?.trim() || null,
    is_active: isActive,
  });

  if (error) {
    throw new Error(parseError(error));
  }

  revalidatePath('/settings/staff-group', 'layout');
}

export async function updateStaffGroup(groupId: string, groupName: string, description?: string, isActive: boolean = true) {
  await requirePage('staff');
  const supabase = await createClient();

  const cleanName = groupName.trim();
  if (!cleanName) throw new Error('Group name is required');

  const { error } = await (supabase as any)
    .from('staff_groups')
    .update({
      group_name: cleanName,
      description: description?.trim() || null,
      is_active: isActive,
      updated_at: new Date().toISOString(),
    })
    .eq('id', groupId);

  if (error) {
    throw new Error(parseError(error));
  }

  revalidatePath('/settings/staff-group', 'layout');
}

export async function deleteStaffGroup(groupId: string) {
  await requirePage('staff');
  const supabase = await createClient();

  const { data: members } = await (supabase as any)
    .from('staff_group_members')
    .select('id')
    .eq('group_id', groupId);

  if (members && members.length > 0) {
    await (supabase as any)
      .from('staff_group_members')
      .delete()
      .eq('group_id', groupId);
  }

  const { error } = await (supabase as any)
    .from('staff_groups')
    .delete()
    .eq('id', groupId);

  if (error) {
    throw new Error(parseError(error));
  }

  revalidatePath('/settings/staff-group', 'layout');
}

export async function syncStaffGroupAssignments(staffId: string, groupIds: string[]) {
  const { schoolId } = await requirePage('staff');
  const supabase = await createClient();

  const { error: deleteError } = await (supabase as any)
    .from('staff_group_members')
    .delete()
    .eq('staff_id', staffId);

  if (deleteError) {
    throw new Error(parseError(deleteError));
  }

  if (groupIds && groupIds.length > 0) {
    const rowsToInsert = groupIds.map((groupId) => ({
      school_id: schoolId,
      group_id: groupId,
      staff_id: staffId,
    }));

    const { error: insertError } = await (supabase as any)
      .from('staff_group_members')
      .insert(rowsToInsert);

    if (insertError) {
      throw new Error(parseError(insertError));
    }
  }

  revalidatePath('/settings/staff-group', 'layout');
}

export async function bulkAssignStaffToGroups(staffIds: string[], groupIds: string[]) {
  const { schoolId } = await requirePage('staff');
  const supabase = await createClient();

  if (!staffIds || staffIds.length === 0 || !groupIds || groupIds.length === 0) return;

  const rowsToInsert: { school_id: string; group_id: string; staff_id: string }[] = [];
  staffIds.forEach((staffId) => {
    groupIds.forEach((groupId) => {
      rowsToInsert.push({
        school_id: schoolId,
        group_id: groupId,
        staff_id: staffId,
      });
    });
  });

  const { error } = await (supabase as any)
    .from('staff_group_members')
    .upsert(rowsToInsert, { onConflict: 'group_id,staff_id' });

  if (error) {
    throw new Error(parseError(error));
  }

  revalidatePath('/settings/staff-group', 'layout');
}
