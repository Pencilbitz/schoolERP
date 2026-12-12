import 'server-only';

import { BLOOD_GROUPS, GENDERS } from '@/features/admission/constants';
import {
  applyEdits,
  mobileFieldErrors,
  mobileForm,
  type ColumnChoice,
  type MobileFormGroup,
  type MobileOption,
  type MobileValue,
} from '@/features/custom-fields/mobile-form';
import { getResolvedLayout } from '@/features/custom-fields/queries';
import { createStudent, updateStudent } from '@/features/students/actions';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { StudentRow } from '@/types/database';

/**
 * The student form, for the phone — the same form the web's Record tab and
 * "Add student" page draw, from the same resolved layout, with the same
 * dropdowns, and saved through the same `createStudent` / `updateStudent`.
 *
 * Runs inside `runAsMobileCaller`: every read here is the phone's user, and
 * `requirePage` / `canEditNow` are the page's own gates.
 */

const toOptions = (values: readonly string[]): MobileOption[] =>
  values.map((value) => ({ label: value, value }));

/** What the web form would submit for this record if nothing were touched. */
function studentBase(row: StudentRow | null, defaultSessionId: string | null) {
  return {
    academic_session_id: row?.academic_session_id ?? defaultSessionId ?? '',
    admission_no: row?.admission_no ?? '',
    first_name: row?.first_name ?? '',
    last_name: row?.last_name ?? '',
    gender: row?.gender ?? '',
    dob: row?.dob ?? '',
    email: row?.email ?? '',
    phone: row?.phone ?? '',
    guardian_name: row?.guardian_name ?? '',
    guardian_phone: row?.guardian_phone ?? '',
    father_name: row?.father_name ?? '',
    mother_name: row?.mother_name ?? '',
    class_name: row?.class_name ?? '',
    fee_category_id: row?.fee_category_id ?? '',
    section: row?.section ?? '',
    roll_no: row?.roll_no ?? '',
    religion: row?.religion ?? '',
    blood_group: row?.blood_group ?? '',
    date_of_admission: row?.date_of_admission ?? '',
    status: row?.status ?? 'active',
    details: (row?.details ?? {}) as Record<string, unknown>,
    custom_fields: (row?.custom_fields ?? {}) as Record<string, unknown>,
  };
}

async function readStudent(studentId: string | null): Promise<StudentRow | null | 'missing'> {
  if (!studentId) return null;
  const supabase = await createClient();
  const { data } = await supabase.from('students').select('*').eq('id', studentId).maybeSingle();
  return (data as StudentRow | null) ?? 'missing';
}

export interface MobileRecordForm {
  canEdit: boolean;
  /** Why the form is read-only, when it is. */
  readOnlyReason: string | null;
  groups: MobileFormGroup[];
  values: Record<string, MobileValue>;
}

export async function studentFormForPhone(studentId: string | null): Promise<MobileRecordForm | null> {
  const session = await requirePage('students');
  const row = await readStudent(studentId);
  if (row === 'missing') return null;

  const supabase = await createClient();
  const year = await getAcademicYear();
  const [layout, { data: classes }, { data: feeCategories }] = await Promise.all([
    getResolvedLayout('student'),
    supabase.from('classes').select('id, name, academic_session_id').order('sort_order').order('name'),
    supabase.from('student_fee_categories').select('id, name, academic_session_id').order('name'),
  ]);

  const classIds = (classes ?? []).map((klass) => klass.id);
  const { data: sections } = classIds.length
    ? await supabase
        .from('sections')
        .select('class_id, name')
        .in('class_id', classIds)
        .order('sort_order')
        .order('name')
    : { data: [] as { class_id: string; name: string }[] };

  const classesBySession: Record<string, MobileOption[]> = {};
  const sectionsBy: Record<string, MobileOption[]> = {};
  const classById = new Map((classes ?? []).map((klass) => [klass.id, klass]));
  for (const klass of classes ?? []) {
    if (!klass.academic_session_id) continue;
    (classesBySession[klass.academic_session_id] ??= []).push({ label: klass.name, value: klass.name });
  }
  for (const section of sections ?? []) {
    const klass = classById.get(section.class_id);
    if (!klass?.academic_session_id) continue;
    (sectionsBy[`${klass.academic_session_id}|${klass.name}`] ??= []).push({
      label: section.name,
      value: section.name,
    });
  }
  const categoriesBySession: Record<string, MobileOption[]> = {};
  for (const category of feeCategories ?? []) {
    const key = category.academic_session_id ?? '';
    (categoriesBySession[key] ??= []).push({ label: category.name, value: category.id });
  }

  const adding = row === null;
  const columns: Record<string, ColumnChoice> = {
    gender: { options: toOptions(GENDERS) },
    blood_group: { options: toOptions(BLOOD_GROUPS) },
    status: {
      options: [
        { label: 'Active', value: 'active' },
        { label: 'Inactive', value: 'inactive' },
      ],
    },
    academic_session_id: {
      options: year.years.map((entry) => ({
        label: entry.is_active ? `${entry.name} (active)` : entry.name,
        value: entry.id,
      })),
    },
    class_name: { dependsOn: ['column:academic_session_id'], optionsBy: classesBySession },
    section: {
      dependsOn: ['column:academic_session_id', 'column:class_name'],
      optionsBy: sectionsBy,
    },
    fee_category_id: { dependsOn: ['column:academic_session_id'], optionsBy: categoriesBySession },
    admission_no: adding
      ? { hint: 'Leave blank to take the next number from the school’s register.' }
      : {},
  };

  const form = mobileForm(layout, row ? (row as unknown as Record<string, unknown>) : null, columns);
  if (adding) {
    // The web form's own starting values for a new child.
    form.values['column:academic_session_id'] = year.active?.id ?? year.selected?.id ?? null;
    form.values['column:status'] = 'active';
  }

  const promoted = Boolean(row && row.promoted);
  const mayEdit = await canEditNow(session, 'students');
  return {
    canEdit: mayEdit && !promoted,
    readOnlyReason: promoted
      ? 'Promoted out of this year, so this is history and cannot be edited.'
      : mayEdit
        ? null
        : 'You can read this record but not change it.',
    ...form,
  };
}

export type PhoneSaveResult =
  | { ok: true; id: string; number: string | null }
  | { ok: false; message: string; fieldErrors: Record<string, string> };

/**
 * Saves the phone's edits through the web's own action.
 *
 * The edits are laid over what the web form would have submitted untouched,
 * so everything the phone did not change goes back exactly as it was.
 */
export async function saveStudentFromPhone(
  studentId: string | null,
  edits: Record<string, unknown>,
): Promise<PhoneSaveResult> {
  // The page's own gate, before anything else: a refusal here is a sentence,
  // not a half-run action.
  await requirePage('students', 'edit');
  const row = await readStudent(studentId);
  if (row === 'missing') return { ok: false, message: 'That student could not be found.', fieldErrors: {} };

  const year = await getAcademicYear();
  const layout = await getResolvedLayout('student');
  const input = applyEdits(studentBase(row, year.active?.id ?? year.selected?.id ?? null), layout, edits);

  if (studentId) {
    const result = await updateStudent(studentId, input);
    return result.ok
      ? { ok: true, id: studentId, number: null }
      : { ok: false, message: result.error, fieldErrors: mobileFieldErrors(result.fieldErrors) };
  }
  const result = await createStudent(input);
  return result.ok
    ? { ok: true, id: result.data.id, number: result.data.admissionNo || null }
    : { ok: false, message: result.error, fieldErrors: mobileFieldErrors(result.fieldErrors) };
}
