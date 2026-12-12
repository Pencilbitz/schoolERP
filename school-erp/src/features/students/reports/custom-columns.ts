import type { CustomFieldForForm } from '@/types/database';

/**
 * How the report builder names one of the school's own questions.
 *
 * The column catalogue is a flat list of ids, and a custom field's key is the
 * school's to choose — this database already has fields keyed `religion`,
 * `blood_group`, `father_name` and `mother_name`, every one of them the id of a
 * built-in column in the same list. Unprefixed, ticking the school's "Religion"
 * question would have returned `students.religion`: a different answer to a
 * different question, with nothing on screen to say so.
 *
 * The colon cannot occur in a built-in id, so `custom:` splits the two
 * namespaces for good, on the client that offers the column and on the server
 * that fills it.
 */
export const CUSTOM_PREFIX = 'custom:';

export function customColumnId(fieldKey: string): string {
  return `${CUSTOM_PREFIX}${fieldKey}`;
}

/** The field key behind a column id, or `null` for a built-in column. */
export function customColumnKey(id: string): string | null {
  return id.startsWith(CUSTOM_PREFIX) ? id.slice(CUSTOM_PREFIX.length) : null;
}

/**
 * The "Custom Fields" section of the column picker, built from what the school
 * actually asks.
 *
 * It used to be five invented ids — `special_needs`, `ncc_cadet`, `social_id`,
 * `student_hobbies`, `roll_no` — that no school ever defined and that resolved
 * to an empty column apiece. A school that had added its own questions could
 * not report on them at all, which is most of what a custom field is for.
 *
 * Empty when the school has placed no fields on the student record: a heading
 * over nothing is worse than no heading.
 */
export function customFieldColumns(fields: CustomFieldForForm[]) {
  return fields.map((field) => ({ id: customColumnId(field.field_key), label: field.label }));
}
