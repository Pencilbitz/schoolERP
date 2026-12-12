import 'server-only';

import { GENDERS } from '@/features/admission/constants';
import {
  applyEdits,
  mobileFieldErrors,
  mobileForm,
  type ColumnChoice,
  type MobileOption,
} from '@/features/custom-fields/mobile-form';
import { getResolvedLayout } from '@/features/custom-fields/queries';
import { createStaff, updateStaff } from '@/features/staff/actions';
import { phoneStaffLayout } from '@/features/staff/mobile-overview';
import type { MobileRecordForm, PhoneSaveResult } from '@/features/students/mobile-form';
import { canView } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { StaffRow } from '@/types/database';

/**
 * The staff form, for the phone — the web's `StaffForm`, from the same resolved
 * layout with the same dropdowns, saved through the same `createStaff` /
 * `updateStaff`. The Payroll & bank group needs the `payroll` grant on the
 * phone and Aadhaar is never sent to one (see `phoneStaffLayout`); what is
 * withheld is carried back unchanged on save, never blanked.
 */

/** What the web form would submit for this record if nothing were touched. */
function staffBase(row: StaffRow | null) {
  return {
    employee_no: row?.employee_no ?? '',
    first_name: row?.first_name ?? '',
    last_name: row?.last_name ?? '',
    gender: row?.gender ?? '',
    dob: row?.dob ?? '',
    email: row?.email ?? '',
    phone: row?.phone ?? '',
    department_id: row?.department_id ?? '',
    designation_id: row?.designation_id ?? '',
    reporting_head_id: row?.reporting_head_id ?? '',
    role_id: row?.role_id ?? '',
    date_of_joining: row?.date_of_joining ?? '',
    status: row?.status ?? 'active',
    details: (row?.details ?? {}) as Record<string, unknown>,
    custom_fields: (row?.custom_fields ?? {}) as Record<string, unknown>,
  };
}

async function readStaff(staffId: string | null): Promise<StaffRow | null | 'missing'> {
  if (!staffId) return null;
  const supabase = await createClient();
  const { data } = await supabase.from('staff').select('*').eq('id', staffId).maybeSingle();
  return (data as StaffRow | null) ?? 'missing';
}

async function phoneLayout() {
  const session = await requirePage('staff');
  const canSeePayroll = canView({ role: session.role, permissions: session.permissions }, 'payroll');
  return { session, layout: phoneStaffLayout(await getResolvedLayout('staff'), canSeePayroll) };
}

export async function staffFormForPhone(staffId: string | null): Promise<MobileRecordForm | null> {
  const { session, layout } = await phoneLayout();
  const row = await readStaff(staffId);
  if (row === 'missing') return null;

  const supabase = await createClient();
  const [{ data: departments }, { data: designations }, { data: roles }, { data: people }] =
    await Promise.all([
      supabase.from('departments').select('id, name').order('name'),
      supabase.from('designations').select('id, name, department_id').order('name'),
      // Staff roles only — the parent-portal role lives in the same table.
      supabase.from('roles').select('id, name').eq('scope', 'staff').order('name'),
      supabase.from('staff').select('id, first_name, last_name').order('first_name'),
    ]);

  const designationsBy: Record<string, MobileOption[]> = {};
  for (const designation of designations ?? []) {
    (designationsBy[designation.department_id] ??= []).push({
      label: designation.name,
      value: designation.id,
    });
  }

  const adding = row === null;
  const columns: Record<string, ColumnChoice> = {
    gender: { options: GENDERS.map((value) => ({ label: value, value })) },
    status: {
      options: [
        { label: 'Active', value: 'active' },
        { label: 'Inactive', value: 'inactive' },
      ],
    },
    department_id: {
      options: (departments ?? []).map((department) => ({ label: department.name, value: department.id })),
    },
    designation_id: { dependsOn: ['column:department_id'], optionsBy: designationsBy },
    role_id: { options: (roles ?? []).map((entry) => ({ label: entry.name, value: entry.id })) },
    reporting_head_id: {
      options: (people ?? [])
        .filter((person) => person.id !== staffId)
        .map((person) => ({ label: fullName(person.first_name, person.last_name), value: person.id })),
    },
    employee_no: adding
      ? { hint: 'Leave blank to take the next number from the school’s register.' }
      : {},
  };

  const form = mobileForm(layout, row ? (row as unknown as Record<string, unknown>) : null, columns);
  if (adding) form.values['column:status'] = 'active';

  const mayEdit = await canEditNow(session, 'staff');
  return {
    canEdit: mayEdit,
    readOnlyReason: mayEdit ? null : 'You can read this record but not change it.',
    ...form,
  };
}

export async function saveStaffFromPhone(
  staffId: string | null,
  edits: Record<string, unknown>,
): Promise<PhoneSaveResult> {
  await requirePage('staff', 'edit');
  const { layout } = await phoneLayout();
  const row = await readStaff(staffId);
  if (row === 'missing') return { ok: false, message: 'That person could not be found.', fieldErrors: {} };

  const input = applyEdits(staffBase(row), layout, edits);

  if (staffId) {
    const result = await updateStaff(staffId, input);
    return result.ok
      ? { ok: true, id: staffId, number: null }
      : { ok: false, message: result.error, fieldErrors: mobileFieldErrors(result.fieldErrors) };
  }
  const result = await createStaff(input);
  return result.ok
    ? { ok: true, id: result.data.id, number: result.data.employeeNo || null }
    : { ok: false, message: result.error, fieldErrors: mobileFieldErrors(result.fieldErrors) };
}
