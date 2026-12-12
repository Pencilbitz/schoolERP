import 'server-only';

import { BLOOD_GROUPS } from '@/features/admission/constants';
import { createClient } from '@/lib/supabase/server';
import type { BulkField, BulkForm, BulkGroup } from '@/features/bulk-upload/types';

/**
 * The columns of a health file, written out rather than derived.
 *
 * ── Why this one is a list and the student catalogue is not ────────────────
 * `catalog.ts` opens by arguing that a hand-written column list is how an
 * importer drifts away from the form it is supposed to mirror, and that stands.
 * It stands because a student form is a form: a school renames its fields, hides
 * half of them, adds six of its own, and the importer has to follow. The health
 * register is not that. `student_health_checkups` is a fixed set of medical
 * measurements with a schema in `students/schema.ts` and no per-school layout to
 * read — there is nothing to derive FROM. Writing the list here, next to a
 * comment saying why, is honest; pretending it comes from a registry that does
 * not describe it would not be.
 *
 * The schema is still the authority on what a value may be: `healthCheckupSchema`
 * and `immunizationSchema` judge every row exactly as they judge the screens'.
 * This file decides which columns the sheet carries and what the school calls
 * them, and nothing else.
 *
 * ── Why the student's own medical details are on the checkup sheet ─────────
 * Blood group, allergies and standing conditions belong to the child, not to
 * the date — they are columns of `students`, and the ordinary student upload
 * can already carry them. They are here as well because of who fills this file
 * in. A medical camp is the one occasion in a school year when somebody
 * qualified asks eight hundred children what they are allergic to, and if the
 * answer cannot be written on the sheet in front of them it is written nowhere.
 * They are marked `target: 'student'` and land on the student record.
 */

/** The column every attached row is matched to a child by. */
const STUDENT_KEY: BulkField = {
  id: 'column:admission_no',
  source: 'column',
  key: 'admission_no',
  label: 'Admission number',
  type: 'text',
  groupKey: 'student',
  groupTitle: 'Student',
  mandatory: true,
  hint: 'The child this row is about. They must already be enrolled for the selected year.',
};

/** Who the row is about, in words. Never written — see `readOnly`. */
const STUDENT_REFERENCE: BulkField[] = [
  {
    id: 'column:first_name',
    source: 'column',
    key: 'first_name',
    label: 'Student name',
    type: 'text',
    groupKey: 'student',
    groupTitle: 'Student',
    mandatory: false,
    readOnly: true,
    hint: 'For reading only. Change a name on the student screen, not here.',
  },
  {
    id: 'column:class_name',
    source: 'column',
    key: 'class_name',
    label: 'Class',
    type: 'text',
    groupKey: 'student',
    groupTitle: 'Student',
    mandatory: false,
    readOnly: true,
    hint: 'For reading only.',
  },
  {
    id: 'column:section',
    source: 'column',
    key: 'section',
    label: 'Section',
    type: 'text',
    groupKey: 'student',
    groupTitle: 'Student',
    mandatory: false,
    readOnly: true,
    hint: 'For reading only.',
  },
];

/** Blood group, allergies, conditions — the child's standing facts. */
const STUDENT_MEDICAL: BulkField[] = [
  {
    id: 'column:blood_group',
    source: 'column',
    key: 'blood_group',
    label: 'Blood group',
    type: 'select',
    groupKey: 'medical',
    groupTitle: 'On the student record',
    mandatory: false,
    target: 'student',
    options: [...BLOOD_GROUPS],
    hint: 'Written to the student record, not to this checkup.',
  },
  {
    id: 'detail:allergies',
    source: 'detail',
    key: 'allergies',
    label: 'Allergies',
    type: 'text',
    groupKey: 'medical',
    groupTitle: 'On the student record',
    mandatory: false,
    target: 'student',
    hint: 'Written to the student record. Leave blank to keep what is already there.',
  },
  {
    id: 'detail:medical_conditions',
    source: 'detail',
    key: 'medical_conditions',
    label: 'Medical conditions',
    type: 'multiline',
    groupKey: 'medical',
    groupTitle: 'On the student record',
    mandatory: false,
    target: 'student',
    hint: 'Written to the student record. Leave blank to keep what is already there.',
  },
];

const CHECKUP_FIELDS: BulkField[] = [
  {
    id: 'column:checked_on',
    source: 'column',
    key: 'checked_on',
    label: 'Checked on',
    type: 'date',
    groupKey: 'checkup',
    groupTitle: 'The checkup',
    mandatory: true,
    hint: 'The date of the examination. There is one checkup for each child on each date, and a second upload for the same date corrects the first.',
  },
  ...([
    ['height_cm', 'Height (cm)', 'number'],
    ['weight_kg', 'Weight (kg)', 'number'],
    ['vision_left', 'Vision — left', 'text'],
    ['vision_right', 'Vision — right', 'text'],
    ['hearing_left', 'Hearing — left', 'text'],
    ['hearing_right', 'Hearing — right', 'text'],
    ['dental', 'Dental', 'text'],
    ['ear_nose_throat', 'Ear, nose & throat', 'text'],
    ['bp', 'Blood pressure', 'text'],
    ['pulse', 'Pulse', 'number'],
    ['uses_glasses', 'Wears glasses', 'boolean'],
    ['uses_hearing_aid', 'Uses a hearing aid', 'boolean'],
    ['examined_by', 'Examined by', 'text'],
    ['remarks', 'Remarks', 'multiline'],
  ] as const).map(([key, label, type]) => ({
    id: `column:${key}`,
    source: 'column' as const,
    key,
    label,
    type,
    groupKey: 'checkup',
    groupTitle: 'The checkup',
    mandatory: false,
    hint:
      type === 'boolean'
        ? 'Yes or No.'
        : key === 'examined_by'
          ? 'The visiting doctor, who is not a user of this system.'
          : undefined,
  })),
];

const IMMUNIZATION_FIELDS: BulkField[] = [
  {
    id: 'column:vaccine_name',
    source: 'column',
    key: 'vaccine_name',
    label: 'Vaccine',
    type: 'text',
    groupKey: 'vaccine',
    groupTitle: 'The vaccination',
    mandatory: true,
    hint: 'Matched against the school\'s immunisation schedule where the vaccine is on it. Anything else is recorded exactly as typed.',
  },
  {
    id: 'column:date_given',
    source: 'column',
    key: 'date_given',
    label: 'Date given',
    type: 'date',
    groupKey: 'vaccine',
    groupTitle: 'The vaccination',
    mandatory: true,
    hint: 'One record per child per vaccine per date.',
  },
  {
    id: 'column:next_due_date',
    source: 'column',
    key: 'next_due_date',
    label: 'Next due',
    type: 'date',
    groupKey: 'vaccine',
    groupTitle: 'The vaccination',
    mandatory: false,
    hint: 'The next dose, if there is one. Drives the due report.',
  },
  {
    id: 'column:notes',
    source: 'column',
    key: 'notes',
    label: 'Notes',
    type: 'multiline',
    groupKey: 'vaccine',
    groupTitle: 'The vaccination',
    mandatory: false,
  },
];

/**
 * What identifies one row among a child's own.
 *
 * A student is identified by an admission number and nothing else. A checkup
 * needs the date as well — the same child has one every year — and a vaccine
 * needs the vaccine and the date, because a child has three doses of the same
 * one. `update` matches on the whole tuple; `add` refuses a row whose tuple is
 * already on file, and says which mode to use instead.
 */
export const ATTACHED_KEYS: Record<'health' | 'immunization', readonly string[]> = {
  health: ['column:checked_on'],
  immunization: ['column:vaccine_name', 'column:date_given'],
};

/** Where an attached form's rows are written. */
export const ATTACHED_TABLES = {
  health: 'student_health_checkups',
  immunization: 'student_immunizations',
} as const;

export async function healthGroups(form: 'health' | 'immunization'): Promise<BulkGroup[]> {
  const own = form === 'health' ? CHECKUP_FIELDS : await immunizationFields();

  const fields: BulkField[] = [
    STUDENT_KEY,
    ...STUDENT_REFERENCE,
    ...own,
    ...(form === 'health' ? STUDENT_MEDICAL : []),
  ];

  const groups = new Map<string, BulkGroup>();
  for (const field of fields) {
    const group = groups.get(field.groupKey) ?? {
      key: field.groupKey,
      title: field.groupTitle,
      fields: [],
    };
    group.fields.push(field);
    groups.set(field.groupKey, group);
  }

  return [...groups.values()];
}

/**
 * The vaccine column, offered as a dropdown where the school has a schedule.
 *
 * Offered, not enforced. A school records the three doses its own schedule
 * lists and then a child arrives having had something the schedule never
 * anticipated, and a closed list would refuse to record a vaccination that
 * demonstrably happened. So the sheet suggests and the validator accepts.
 */
async function immunizationFields(): Promise<BulkField[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('immunization_schedule')
    .select('vaccine_name')
    .eq('is_active', true)
    .order('sort_order');

  const names = [...new Set((data ?? []).map((row) => row.vaccine_name).filter(Boolean))];
  if (names.length === 0) return IMMUNIZATION_FIELDS;

  return IMMUNIZATION_FIELDS.map((field) =>
    field.id === 'column:vaccine_name' ? { ...field, options: names } : field,
  );
}

/** The page grant an attached form is read and written under. */
export function pageKeyFor(form: BulkForm): 'students' | 'staff' | 'health' {
  if (form === 'staff') return 'staff';
  if (form === 'student') return 'students';
  return 'health';
}
