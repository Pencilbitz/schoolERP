import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { attendanceCredit } from '@/features/attendance/status-types';
import { resolveLayout, type ResolvedGroup } from '@/features/custom-fields/layout';
import type { OverviewContact, OverviewField, OverviewGroup } from '@/features/students/overview-shape';
import { recordGroups } from '@/features/students/overview-shape';
import { ageInYears, formatDate, fullName } from '@/lib/format';
import { schoolToday } from '@/lib/school-time';
import type { Database, FormLayout, StaffDocument } from '@/types/database';

/**
 * One member of staff, for the phone — the colleague's 360.
 *
 * The web's staff page is the record form and nothing else, so there is no
 * browser dashboard to mirror line for line. What is here is what the school
 * already holds about the person, read the way the rest of the product reads
 * it: attendance from `staff_attendance_days` with the same `attendanceCredit`
 * rule every percentage uses, leave from `vw_staff_leave_balances` and
 * `leave_requests`, the sections they are class teacher of, and the record in
 * the school's own form layout.
 *
 * Everything is read as the phone's user (the route runs inside
 * `runAsMobileCaller`), so what a colleague may see is RLS's answer, not this
 * file's. Two things the phone withholds that RLS cannot: the Payroll & bank
 * group without the `payroll` grant, and Aadhaar from everybody — the same two
 * lines `StaffRecord` in the app has always drawn.
 */

/** Detail keys never sent to a phone. */
export const PHONE_WITHHELD_KEYS = new Set(['aadhaar_number']);
/** Detail keys that need the `payroll` grant. */
export const PAYROLL_KEYS = new Set([
  'basic_salary',
  'pan_number',
  'aadhaar_number',
  'pf_number',
  'esi_number',
  'bank_name',
  'bank_account_number',
  'bank_ifsc',
]);

/** The staff layout with what the phone must not show taken out. */
export function phoneStaffLayout(layout: readonly ResolvedGroup[], canSeePayroll: boolean): ResolvedGroup[] {
  return layout
    .map((group) => ({
      ...group,
      fields: group.fields.filter(
        (field) =>
          !(field.source === 'detail' && PHONE_WITHHELD_KEYS.has(field.key)) &&
          (canSeePayroll || !(field.source === 'detail' && PAYROLL_KEYS.has(field.key))),
      ),
    }))
    .filter((group) => group.fields.length > 0);
}

export interface StaffOverview {
  version: 1;
  staff: {
    id: string;
    name: string;
    employeeNo: string | null;
    post: string | null;
    status: string;
    photoUrl: string | null;
    standingLine: string;
  };
  exit: { status: string; lastWorkingDay: string | null } | null;
  about: OverviewField[];
  address: string | null;
  contacts: OverviewContact[];
  attendance: {
    since: string;
    working: number;
    present: number;
    absent: number;
    leave: number;
    late: number;
    rate: number | null;
  };
  leaveBalances: { name: string; available: number | null }[];
  leave: {
    type: string;
    from: string;
    to: string;
    days: number;
    reason: string | null;
    status: string;
    decisionNote: string | null;
  }[];
  classes: string[];
  documents: { name: string; type: string | null; uploadedOn: string | null }[];
  canSeePayroll: boolean;
  record: OverviewGroup[];
}

type Client = SupabaseClient<Database>;

function text(bag: Record<string, unknown>, key: string): string | null {
  const value = bag[key];
  if (value === null || value === undefined) return null;
  const words = String(value).trim();
  return words === '' ? null : words;
}

export async function loadStaffOverview(
  as: Client,
  staffId: string,
  grants: { payroll: boolean },
  yearStart: string | null,
): Promise<StaffOverview | null> {
  const { data: staff } = await as.from('staff').select('*').eq('id', staffId).maybeSingle();
  if (!staff) return null;

  const today = schoolToday();
  const since = yearStart && yearStart <= today ? yearStart : `${today.slice(0, 8)}01`;

  const [
    { data: days },
    { data: balances },
    { data: requests },
    { data: sections },
    { data: exit },
    { data: layout },
    { data: head },
    { data: role },
    signed,
  ] = await Promise.all([
    as
      .from('staff_attendance_days')
      .select('status, day_value, late_minutes, is_weekly_off')
      .eq('staff_id', staffId)
      .gte('date', since)
      .lte('date', today),
    as
      .from('vw_staff_leave_balances')
      .select('leave_type_name, available')
      .eq('staff_id', staffId)
      .order('leave_type_name'),
    as
      .from('leave_requests')
      .select('leave_type, start_date, end_date, days, reason, status, decision_note')
      .eq('staff_id', staffId)
      .order('start_date', { ascending: false })
      .limit(30),
    as
      .from('sections')
      .select('name, class_teacher_id, assistant_class_teacher_id, classes(name, academic_session_id)')
      .or(`class_teacher_id.eq.${staffId},assistant_class_teacher_id.eq.${staffId}`),
    as
      .from('staff_exits')
      .select('status, last_working_day')
      .eq('staff_id', staffId)
      .in('status', ['requested', 'approved'])
      .maybeSingle(),
    as.rpc('form_layout', { p_form_keys: ['staff'] }),
    staff.reporting_head_id
      ? as.from('staff').select('first_name, last_name').eq('id', staff.reporting_head_id).maybeSingle()
      : Promise.resolve({ data: null }),
    staff.role_id
      ? as.from('roles').select('name').eq('id', staff.role_id).maybeSingle()
      : Promise.resolve({ data: null }),
    staff.photo_url && !/^https?:\/\//i.test(staff.photo_url.trim())
      ? as.storage.from('staff-docs').createSignedUrl(staff.photo_url.trim(), 60 * 60)
      : Promise.resolve({ data: staff.photo_url ? { signedUrl: staff.photo_url } : null }),
  ]);

  const name = fullName(staff.first_name, staff.last_name);
  const details = (staff.details ?? {}) as Record<string, unknown>;

  // A holiday and a weekly off are nobody's working day; counting them would
  // pull every colleague's percentage down by the same wrong amount.
  const rows = days ?? [];
  const working = rows.filter((row) => row.status !== 'holiday' && !row.is_weekly_off);
  const present = working.reduce((sum, row) => sum + attendanceCredit(row.status, row.day_value), 0);
  const rate = working.length > 0 ? Math.round((present / working.length) * 1000) / 10 : null;

  const age = ageInYears(staff.dob);
  const joined = staff.date_of_joining;
  const service = ageInYears(joined);
  const post = [staff.designation, staff.department].filter(Boolean).join(' · ') || null;

  const classes = (sections ?? [])
    .map((section) => {
      const klass = (section as unknown as { classes: { name: string } | null }).classes;
      const label = [klass?.name, section.name].filter(Boolean).join(' - ');
      return section.class_teacher_id === staffId ? label : `${label} (assistant)`;
    })
    .filter(Boolean)
    .sort();

  const canSeePayroll = grants.payroll;
  const resolved = phoneStaffLayout(
    resolveLayout('staff', (layout as FormLayout | null) ?? null),
    canSeePayroll,
  );

  const contacts: OverviewContact[] = [
    {
      role: 'Work',
      name,
      phone: staff.phone,
      email: staff.email,
      occupation: null,
    },
    {
      role: 'Personal',
      name: null,
      phone: text(details, 'alternate_phone'),
      email: text(details, 'personal_email'),
      occupation: null,
    },
    {
      role: 'Emergency contact',
      name: text(details, 'emergency_contact_name'),
      phone: text(details, 'emergency_contact_phone'),
      email: null,
      occupation: null,
    },
  ].filter((person) => person.phone || person.email || (person.role !== 'Work' && person.name));

  return {
    version: 1,
    staff: {
      id: staff.id,
      name,
      employeeNo: staff.employee_no,
      post,
      status: staff.status,
      photoUrl: signed.data?.signedUrl ?? null,
      standingLine: staff.status === 'active' ? 'On the staff' : 'Relieved — no longer on the staff',
    },
    exit: exit
      ? {
          status: exit.status,
          lastWorkingDay: exit.last_working_day ? formatDate(exit.last_working_day) : null,
        }
      : null,
    about: [
      { label: 'Employee no.', value: staff.employee_no },
      { label: 'Department', value: staff.department },
      { label: 'Designation', value: staff.designation },
      {
        label: 'Joined',
        value: joined ? `${formatDate(joined)}${service !== null ? ` · ${service} yrs` : ''}` : null,
      },
      { label: 'Reports to', value: head ? fullName(head.first_name, head.last_name) : null },
      { label: 'Access role', value: role?.name ?? null },
      {
        label: 'Date of birth',
        value: staff.dob ? `${formatDate(staff.dob)}${age !== null ? ` · ${age} yrs` : ''}` : null,
      },
      { label: 'Gender', value: staff.gender },
      { label: 'Blood group', value: text(details, 'blood_group') },
      { label: 'Employment', value: text(details, 'employment_type') },
      { label: 'Shift', value: text(details, 'work_shift') },
      {
        label: 'ERP login',
        value: staff.login_enabled ? (staff.username ?? 'Enabled') : 'No login',
      },
      { label: 'Qualification', value: text(details, 'highest_qualification') },
      { label: 'Experience', value: text(details, 'previous_experience_years') ? `${text(details, 'previous_experience_years')} yrs before joining` : null },
    ],
    address:
      [
        text(details, 'current_address'),
        text(details, 'city'),
        text(details, 'state'),
        text(details, 'pincode'),
      ]
        .filter(Boolean)
        .join(', ') || null,
    contacts,
    attendance: {
      since: formatDate(since),
      working: working.length,
      present,
      absent: rows.filter((row) => row.status === 'absent').length,
      leave: rows.filter((row) => row.status === 'leave').length,
      late: rows.filter((row) => (row.late_minutes ?? 0) > 0).length,
      rate,
    },
    leaveBalances: (balances ?? []).map((row) => ({
      name: row.leave_type_name ?? 'Leave',
      available: row.available === null || row.available === undefined ? null : Number(row.available),
    })),
    leave: (requests ?? []).map((request) => ({
      type: request.leave_type,
      from: formatDate(request.start_date),
      to: formatDate(request.end_date),
      days: Number(request.days),
      reason: request.reason,
      status: request.status,
      decisionNote: request.decision_note,
    })),
    classes,
    documents: ((staff.documents ?? []) as StaffDocument[]).map((doc) => ({
      name: doc.name,
      type: doc.type ?? null,
      uploadedOn: doc.uploaded_at ? formatDate(doc.uploaded_at) : null,
    })),
    canSeePayroll,
    record: recordGroups(resolved, staff as unknown as Record<string, unknown>, {
      department_id: staff.department,
      designation_id: staff.designation,
      reporting_head_id: head ? fullName(head.first_name, head.last_name) : null,
      role_id: role?.name ?? null,
    }),
  };
}
