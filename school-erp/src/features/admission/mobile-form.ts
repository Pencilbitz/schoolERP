import 'server-only';

import { createEnquiry, updateEnquiry } from '@/features/admission/actions';
import {
  ADMISSION_STAGES,
  ENQUIRY_SOURCES,
  GENDERS,
  entryStagesFor,
  isEnquiryLocked,
  sourceLabel,
} from '@/features/admission/constants';
import { isAlwaysQuickAdd, resolveQuickAddKeys } from '@/features/admission/quick-add';
import { formsForStage } from '@/features/custom-fields/constants';
import {
  applyEdits,
  fieldId,
  mobileFieldErrors,
  mobileForm,
  type ColumnChoice,
  type MobileOption,
} from '@/features/custom-fields/mobile-form';
import { getResolvedLayout } from '@/features/custom-fields/queries';
import type { MobileRecordForm, PhoneSaveResult } from '@/features/students/mobile-form';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { AdmissionEnquiryRow, AdmissionStage } from '@/types/database';

/**
 * The admission record form, for the phone — the same form the web's record
 * page and "New enquiry" page draw: the school's own arrangement of the
 * built-in fields, every custom field it added, the same dropdowns, and the
 * same required list for the stage being saved. Saved through the web's own
 * `createEnquiry` / `updateEnquiry`, so every rule they apply (required
 * custom fields, the forward-only pipeline, the family's acknowledgement) is
 * applied to a save from the phone by the very same lines.
 *
 * Runs inside `runAsMobileCaller`.
 */

const toOptions = (values: readonly string[]): MobileOption[] =>
  values.map((value) => ({ label: value, value }));

function isStage(value: unknown): value is AdmissionStage {
  return typeof value === 'string' && (ADMISSION_STAGES as readonly string[]).includes(value);
}

/** What the web form submits for this record if nothing were touched. */
function enquiryBase(row: AdmissionEnquiryRow | null, stage: AdmissionStage, sessionId: string | null) {
  return {
    academic_session_id: row?.academic_session_id ?? sessionId ?? '',
    student_name: row?.student_name ?? '',
    parent_name: row?.parent_name ?? '',
    phone: row?.phone ?? '',
    email: row?.email ?? '',
    class_applied: row?.class_applied ?? '',
    section: row?.section ?? '',
    source: row?.source ?? 'walk-in',
    status: row?.status ?? stage,
    dob: row?.dob ?? '',
    gender: row?.gender ?? '',
    address: row?.address ?? '',
    previous_school: row?.previous_school ?? '',
    follow_up_date: row?.follow_up_date ?? '',
    notes: row?.notes ?? '',
    details: (row?.details ?? {}) as Record<string, unknown>,
    custom_fields: (row?.custom_fields ?? {}) as Record<string, unknown>,
  };
}

async function readEnquiry(id: string | null): Promise<AdmissionEnquiryRow | null | 'missing'> {
  if (!id) return null;
  const supabase = await createClient();
  const { data } = await supabase.from('admission_enquiries').select('*').eq('id', id).maybeSingle();
  return (data as AdmissionEnquiryRow | null) ?? 'missing';
}

/**
 * The stage whose form is drawn: the record's own, or — for a new record —
 * the one asked for, when the school lets records start there.
 */
async function stageFor(row: AdmissionEnquiryRow | null, asked: unknown): Promise<AdmissionStage> {
  if (row) return row.status;
  const supabase = await createClient();
  const { data: settings } = await supabase
    .from('admission_settings')
    .select('entry_stages, skipped_stages, direct_entry_enabled')
    .maybeSingle();
  const allowed = entryStagesFor(settings);
  return isStage(asked) && allowed.includes(asked) ? asked : (allowed[0] ?? 'enquiry');
}

export async function enquiryFormForPhone(
  enquiryId: string | null,
  askedStage?: unknown,
  quick = false,
): Promise<(MobileRecordForm & { stage: AdmissionStage }) | null> {
  const session = await requirePage('admissions');
  const row = await readEnquiry(enquiryId);
  if (row === 'missing') return null;

  const stage = await stageFor(row, askedStage);
  const forms = formsForStage(stage);
  const supabase = await createClient();
  const year = await getAcademicYear();

  const [fullLayout, { data: sessions }, { data: classes }, { data: admissionSettings }] = await Promise.all([
    getResolvedLayout(forms[0], forms),
    supabase
      .from('academic_sessions')
      .select('id, name, is_active, admission_enabled')
      .order('start_date', { ascending: false, nullsFirst: false }),
    supabase.from('classes').select('id, name, academic_session_id').order('sort_order').order('name'),
    supabase.from('admission_settings').select('quick_add_fields').maybeSingle(),
  ]);

  // Quick add — the web's short form: the year, the class and the name always,
  // plus the fields the school ticked for Quick add under Form fields, in the
  // form's own order. Only for a new record; saving is the same `createEnquiry`.
  const quickKeys = new Set(resolveQuickAddKeys(admissionSettings?.quick_add_fields));
  const layout =
    quick && !row
      ? fullLayout
          .map((group) => ({
            ...group,
            fields: group.fields.filter((field) => {
              const uid = fieldId(field);
              return (
                isAlwaysQuickAdd(uid) ||
                quickKeys.has(uid) ||
                (field.source === 'column' && field.key === 'student_name')
              );
            }),
          }))
          .filter((group) => group.fields.length > 0)
      : fullLayout;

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
    (classesBySession[klass.academic_session_id] ??= []).push({
      label: klass.name,
      value: klass.name,
    });
  }
  for (const section of sections ?? []) {
    const klass = classById.get(section.class_id);
    if (!klass?.academic_session_id) continue;
    (sectionsBy[`${klass.academic_session_id}|${klass.name}`] ??= []).push({
      label: section.name,
      value: section.name,
    });
  }

  const columns: Record<string, ColumnChoice> = {
    gender: { options: toOptions(GENDERS) },
    source: {
      options: ENQUIRY_SOURCES.map((value) => ({
        label: sourceLabel(value) ?? value,
        value,
      })),
    },
    academic_session_id: {
      options: (sessions ?? []).map((entry) => ({
        label: entry.admission_enabled
          ? `${entry.name} (admissions open)`
          : entry.is_active
            ? `${entry.name} (active)`
            : entry.name,
        value: entry.id,
      })),
    },
    class_applied: {
      dependsOn: ['column:academic_session_id'],
      optionsBy: classesBySession,
    },
    section: {
      dependsOn: ['column:academic_session_id', 'column:class_applied'],
      optionsBy: sectionsBy,
    },
  };

  const form = mobileForm(layout, row ? (row as unknown as Record<string, unknown>) : null, columns);
  if (!row) {
    // The web form's own starting values for a new record: the year taking
    // admissions, else the one on screen.
    form.values['column:academic_session_id'] =
      (sessions ?? []).find((entry) => entry.admission_enabled)?.id ??
      year.selected?.id ??
      year.active?.id ??
      null;
    if ('column:source' in form.values) form.values['column:source'] = 'walk-in';
  }

  const locked = Boolean(row && isEnquiryLocked(row));
  const mayEdit = await canEditNow(session, 'admissions');
  return {
    stage,
    canEdit: mayEdit && !locked,
    readOnlyReason: locked
      ? 'This admission is confirmed and can no longer be edited.'
      : mayEdit
        ? null
        : 'You can read this record but not change it.',
    ...form,
  };
}

/**
 * Saves the phone's edits through the web's own action, laid over what the
 * web form would have submitted untouched.
 */
export async function saveEnquiryFromPhone(
  enquiryId: string | null,
  edits: Record<string, unknown>,
  askedStage?: unknown,
): Promise<PhoneSaveResult> {
  await requirePage('admissions', 'edit');
  const row = await readEnquiry(enquiryId);
  if (row === 'missing')
    return {
      ok: false,
      message: 'That record could not be found.',
      fieldErrors: {},
    };

  const stage = await stageFor(row, askedStage);
  const forms = formsForStage(stage);
  const year = await getAcademicYear();
  const layout = await getResolvedLayout(forms[0], forms);
  const input = applyEdits(enquiryBase(row, stage, year.selected?.id ?? null), layout, edits);

  if (enquiryId) {
    const result = await updateEnquiry(enquiryId, input);
    return result.ok
      ? { ok: true, id: enquiryId, number: null }
      : {
          ok: false,
          message: result.error,
          fieldErrors: mobileFieldErrors(result.fieldErrors),
        };
  }
  const result = await createEnquiry(input);
  return result.ok
    ? { ok: true, id: result.data.id, number: null }
    : {
        ok: false,
        message: result.error,
        fieldErrors: mobileFieldErrors(result.fieldErrors),
      };
}
