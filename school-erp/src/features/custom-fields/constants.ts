import type { FieldType, FormKey, Stakeholder } from '@/types/database';

/**
 * The two axes a custom field is defined on.
 *
 * A field is declared once, against the **stakeholders** whose information it
 * holds — migration 0244 made that a set, because "blood group" is a question
 * about the child and about the parent — and then **placed** on the forms that
 * ask for it. Before migration 0034 those were one column, which meant a school
 * wanting the same question at enquiry and on the student record had to define
 * it twice under two keys that nothing kept in step — and the enquiry's answer,
 * which `confirm_admission()` copies onto the new student row, was invisible on
 * the student form.
 *
 * `FORMS_FOR_STAKEHOLDER` mirrors `public.custom_field_form_allowed()` in
 * migrations 0034 and 0244. The database is the enforcing copy; this one exists so the
 * dialog can offer the right forms rather than let someone pick a combination
 * that will be refused on save. If you change one, change both.
 */

export const FIELD_TYPES: { value: FieldType; label: string; hint: string }[] = [
  { value: 'text', label: 'Short text', hint: 'A short answer on one line, such as a name, an ID number or a code.' },
  { value: 'multiline', label: 'Long text', hint: 'A longer answer over several lines, such as an address or a note.' },
  { value: 'number', label: 'Number', hint: 'Numbers you may want to add up, sort or compare.' },
  { value: 'date', label: 'Date', hint: 'A calendar date, so it can be sorted and filtered like any other date.' },
  { value: 'dropdown', label: 'Choose from a list', hint: 'A fixed list to pick from. Best choice if you want to count the answers in a report.' },
  { value: 'boolean', label: 'Yes / No', hint: 'A single tick box.' },
];

export const STAKEHOLDERS: {
  value: Stakeholder;
  label: string;
  description: string;
}[] = [
  {
    value: 'student',
    label: 'Student',
    description: 'About the child. Asked during admission and kept on the student record.',
  },
  {
    value: 'guardian',
    label: 'Parent / Guardian',
    description:
      'About the parent or guardian. It is saved on the child\'s record, in the same way as the built-in father and mother details.',
  },
  {
    value: 'staff',
    label: 'Staff',
    description: 'About an employee. Shows on the staff record only.',
  },
];

export const FORMS: {
  value: FormKey;
  label: string;
  description: string;
  /** The table whose `custom_fields` bag holds values captured here. */
  storage: 'admission_enquiries' | 'students' | 'staff';
}[] = [
  {
    value: 'enquiry',
    label: 'Enquiry form',
    description: 'The first form filled in at the front desk. Everyone answers it, so keep it short.',
    storage: 'admission_enquiries',
  },
  {
    value: 'application',
    label: 'Admission application',
    description:
      'The full form, used once an enquiry becomes an application. A field marked as compulsory here becomes compulsory at that point, not before.',
    storage: 'admission_enquiries',
  },
  {
    value: 'portal',
    label: 'Online admission form',
    description:
      'The form parents fill in themselves online. They see their own answers on the status page, so write it as a question to a parent, not as a note to the office.',
    storage: 'admission_enquiries',
  },
  {
    value: 'student',
    label: 'Student record',
    description: 'The record of a student who has joined the school.',
    storage: 'students',
  },
  {
    value: 'staff',
    label: 'Staff record',
    description: 'The record of a member of staff.',
    storage: 'staff',
  },
];

export const FORM_KEYS = FORMS.map((form) => form.value) as [FormKey, ...FormKey[]];

/**
 * `portal` sits with the admission forms for the student and the guardian and
 * nowhere near `staff`: the public form asks a family about their child and
 * themselves, and an employee question has no business on a page anyone with
 * the link can open.
 */
export const FORMS_FOR_STAKEHOLDER: Record<Stakeholder, FormKey[]> = {
  student: ['enquiry', 'application', 'portal', 'student'],
  guardian: ['enquiry', 'application', 'portal', 'student'],
  staff: ['staff'],
};

export const FORM_LABELS = Object.fromEntries(
  FORMS.map((form) => [form.value, form.label]),
) as Record<FormKey, string>;

export const STAKEHOLDER_LABELS = Object.fromEntries(
  STAKEHOLDERS.map((s) => [s.value, s.label]),
) as Record<Stakeholder, string>;

export const FIELD_TYPE_LABELS = Object.fromEntries(
  FIELD_TYPES.map((t) => [t.value, t.label]),
) as Record<FieldType, string>;

/**
 * The forms a field about these people may be asked on: every form allowed for
 * any one of them, in the order `FORMS` declares so the dialog never reshuffles
 * as boxes are ticked.
 *
 * Mirrors `public.custom_field_form_allowed(text[], text)` from 0244, which is
 * a union for the same reason: a field about the student and about the employee
 * belongs on the admission forms *and* on the staff record.
 */
export function formsForStakeholders(stakeholders: Stakeholder[]): FormKey[] {
  const allowed = new Set(stakeholders.flatMap((s) => FORMS_FOR_STAKEHOLDER[s] ?? []));
  return FORMS.map((form) => form.value).filter((key) => allowed.has(key));
}

export function formAllowed(stakeholders: Stakeholder[], form: FormKey): boolean {
  return stakeholders.some((s) => FORMS_FOR_STAKEHOLDER[s]?.includes(form));
}

/**
 * Which placements an admission record renders at a given stage.
 *
 * One row in `admission_enquiries` is edited through what a school thinks of as
 * two forms. Until it becomes an application it shows the enquiry's fields only;
 * from then on it shows both, which is what makes "required on the application"
 * mean anything.
 */
export function formsForStage(stage: string | null | undefined): FormKey[] {
  return stage && stage !== 'enquiry' ? ['enquiry', 'application'] : ['enquiry'];
}

/**
 * The forms an answer travels to, and therefore has to be asked on as well.
 *
 * A placement is what makes a question visible, and the record a question is
 * asked about outlives the form it was asked on. `confirm_admission()` copies
 * the whole `custom_fields` bag from the enquiry onto the new student row — so
 * the answer is already there, in the column, on the day the child joins. If
 * the field is not placed on the student record, nothing shows it: the student
 * form does not draw the input, the student reports cannot offer the column,
 * and the bulk-upload catalogue does not list it. The school sees a question it
 * asked every family, answered by every family, and an empty student record.
 *
 * That is what every custom field in this database was: seventeen questions
 * placed on the online form and nowhere else, whose answers arrived on the
 * student row and could not be read back from any screen.
 *
 * The chain runs the way the record does — a parent types online, the office
 * works the enquiry, the enquiry becomes an application, the application
 * becomes a student — so each form carries every form downstream of it. This is
 * a *default*, applied when a form is ticked and always removable: an enquiry
 * question that is genuinely about the enquiry ("how did you hear about us")
 * has no business on the student record, and unticking it is one click.
 *
 * Mirrors nothing in the database on purpose. The guard there decides what a
 * placement is *allowed* to be; this decides what it should be unless somebody
 * says otherwise.
 */
export const CARRIES_ANSWER_TO: Record<FormKey, FormKey[]> = {
  portal: ['enquiry', 'application', 'student'],
  enquiry: ['application', 'student'],
  application: ['student'],
  student: [],
  staff: [],
};

/**
 * The follow-on forms for one placement, filtered to those that can actually
 * hold the answer — a staff-only question has nowhere downstream to go.
 */
export function formsCarryingAnswer(form: FormKey, stakeholders: Stakeholder[]): FormKey[] {
  return CARRIES_ANSWER_TO[form].filter((key) => formAllowed(stakeholders, key));
}

/** A form plus everything its answers travel to: what a new field starts on. */
export function placementChain(form: FormKey): FormKey[] {
  return [form, ...CARRIES_ANSWER_TO[form]];
}
