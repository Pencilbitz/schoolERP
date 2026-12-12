import type { FieldValues } from 'react-hook-form';

import type { ManagedField } from '@/components/shared/managed-fields';
import type { SubjectInput } from '@/features/academic-setup/schema';
import type { SubjectRow, SubjectType } from '@/types/database';

/**
 * What a school is asked when it adds a subject — asked once, wherever it is
 * asked from.
 *
 * ── Why this is not just spelled out on the Subjects screen ───────────────
 * Because it is asked from two places now. Settings › Subjects is the list a
 * school maintains, and the exam build step is where somebody realises, halfway
 * through describing the Half Yearly, that Computer Science is not on it. Being
 * sent to Settings, adding it, coming back and finding the step where they left
 * it is three screens for one answer — so the build step asks instead.
 *
 * What it must NOT do is ask a shorter version. 0126 removed the exam module's
 * parallel subject master precisely so that a subject means the same thing on a
 * timetable, in an exam and on a report card; a second, thinner "add subject"
 * form re-creates that split one field at a time. A subject added from the exam
 * screen is the same row, with the same answers, as one added from Settings —
 * which is only true for as long as there is one list of questions.
 */

export const SUBJECT_TYPE_LABELS: Record<SubjectType, string> = {
  core: 'Core',
  elective: 'Elective',
  language: 'Language',
  co_scholastic: 'Co-scholastic',
  // Attendance, behaviour, participation, life skills — §9 of the examination
  // specification (0195). Printed like a co-scholastic row; a different heading.
  non_scholastic: 'Non-scholastic',
};

export const SUBJECT_TYPE_OPTIONS = (Object.keys(SUBJECT_TYPE_LABELS) as SubjectType[]).map(
  (value) => ({ value, label: SUBJECT_TYPE_LABELS[value] }),
);

/**
 * The coarser split a school actually sorts by: scholastic or co-scholastic.
 *
 * Five types is the right granularity for a report card — Core, Elective and
 * Language print in three different places — and the wrong granularity for the
 * question a school asks while setting up: "is this one of the subjects that
 * counts, or one of the ones underneath". Every screen that shows the split
 * reads it from here, so a sixth type added later cannot land on one side by
 * accident on one screen and the other side on another.
 *
 * `non_scholastic` sits with co-scholastic on purpose: attendance, conduct and
 * life skills print in the same band of the card and never enter a total.
 */
export type SubjectKind = 'scholastic' | 'co_scholastic';

export const SUBJECT_KIND_OF: Record<SubjectType, SubjectKind> = {
  core: 'scholastic',
  elective: 'scholastic',
  language: 'scholastic',
  co_scholastic: 'co_scholastic',
  non_scholastic: 'co_scholastic',
};

export const SUBJECT_KIND_LABELS: Record<SubjectKind, string> = {
  scholastic: 'Scholastic',
  co_scholastic: 'Co-scholastic',
};

export function subjectKind(type: SubjectType): SubjectKind {
  return SUBJECT_KIND_OF[type] ?? 'scholastic';
}

/**
 * The six answers a subject carries.
 *
 * `section` is left off: on the Subjects screen these are the whole dialog and
 * a heading over all of it says nothing. A caller that mixes them with fields
 * of its own — the exam step adds "which class takes it" — sets the headings
 * itself with `inSection` below, so the two runs are told apart there and only
 * there.
 */
export const SUBJECT_FIELDS: ManagedField<SubjectInput>[] = [
  { name: 'name', label: 'Subject name', required: true, placeholder: 'Mathematics' },
  { name: 'code', label: 'Code', placeholder: 'MATH', description: 'Shown on report cards.' },
  { name: 'subject_type', label: 'Type', type: 'select', options: SUBJECT_TYPE_OPTIONS, required: true },
  { name: 'sort_order', label: 'Sort order', type: 'number', min: 0 },
  {
    name: 'is_graded',
    label: 'Counts towards totals',
    type: 'switch',
    description: 'Switch off for co-scholastic subjects that are graded but not totalled.',
    wide: true,
  },
  { name: 'is_active', label: 'Active', type: 'switch', wide: true },
];

/**
 * The same fields, filed under a heading, for a form that asks more than these.
 *
 * The constraint is `Partial<SubjectInput>` rather than `SubjectInput` because
 * a zod schema with defaults makes its own fields optional on the INPUT side —
 * the exam step's values carry `subject_type?`, which is the same field, typed
 * as the form actually holds it. What the constraint still catches is a caller
 * whose `code` is a number or whose `is_graded` is a string: a form that could
 * not populate these fields correctly will not compile against them.
 */
export function subjectFieldsIn<TValues extends FieldValues & Partial<SubjectInput>>(
  section: string,
): ManagedField<TValues>[] {
  return SUBJECT_FIELDS.map((field) => ({ ...field, section })) as ManagedField<TValues>[];
}

/** A blank subject, or the one being edited, as form values. */
export function subjectDefaults(record: SubjectRow | null): SubjectInput {
  return {
    name: record?.name ?? '',
    code: record?.code ?? '',
    subject_type: record?.subject_type ?? 'core',
    is_graded: record?.is_graded ?? true,
    is_active: record?.is_active ?? true,
    sort_order: record?.sort_order ?? 0,
  };
}
