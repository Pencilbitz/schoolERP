import type { ResolvedField, ResolvedGroup } from '@/features/custom-fields/layout';
import type { CustomFieldForForm } from '@/types/database';

/**
 * One screen of the public form.
 *
 * A step IS a section. The school already arranges the form into sections and
 * already names them, so making a section a step means the thing the school
 * laid out is exactly the thing the parent walks through — rather than a second
 * arrangement, in a second screen, that can drift out of step with the first.
 *
 * A form with one section is one screen with no ladder and no "next" button,
 * which is the shipped arrangement and must stay that way: three questions
 * spread over three taps is worse than three questions.
 */
export interface FormStep {
  key: string;
  title: string;
  description?: string;
  groups: ResolvedGroup[];
}

export function stepsFrom(groups: ResolvedGroup[]): FormStep[] {
  return groups.map((group) => ({
    key: group.key,
    title: group.title,
    description: group.description,
    groups: [group],
  }));
}

/**
 * The form paths one step owns, so `trigger` can validate that step and only
 * that step.
 *
 * Validating the whole form on every "next" is what produces the form that
 * refuses to advance from page one because of a required box on page three —
 * a box the parent has not been shown and cannot find.
 */
export function pathsOf(step: FormStep): string[] {
  return step.groups.flatMap((group) => group.fields.map(pathOfField));
}

export function pathOfField(field: ResolvedField): string {
  return field.source === 'custom' ? `custom_fields.${field.key}` : field.key;
}

/**
 * The custom fields on one step, in the shape `checkCustomFields` wants.
 *
 * Assembled from the layout rather than fetched separately: the layout is what
 * the parent was actually shown, and a rule taken from anywhere else is a rule
 * about a different form.
 */
export function customFieldsOf(step: FormStep): CustomFieldForForm[] {
  return step.groups
    .flatMap((group) => group.fields)
    .filter((field) => field.source === 'custom' && field.definition)
    .map((field) => field.definition!)
    .map((definition) => ({
      id: definition.id,
      field_key: definition.field_key,
      label: definition.label,
      field_type: definition.field_type,
      options: definition.options,
      help_text: definition.help_text,
      stakeholders: definition.stakeholders,
      is_required: definition.is_required,
      sort_order: definition.sort_order,
    }));
}

/**
 * The application form as a PARENT should see it.
 *
 * The layout is the office's — one arrangement, rendered by both — but three
 * kinds of field on it are not the family's to fill in:
 *
 *   the record's identity   `student_name`, `class_applied`, `phone` and the
 *                           session. The database refuses to change them from
 *                           the public door (0247), so they are printed above
 *                           the form as text instead of drawn as inputs.
 *
 *   the office's own notes  `source` is how the school found the family, and
 *                           `follow_up_date` and `status` are how it works the
 *                           record. Asking a parent to fill those in is asking
 *                           them to do the registrar's job.
 *
 * Dropping the fields is not enough on its own: a section left holding none of
 * them must go too, or the parent walks through a step called "Source &
 * follow-up" with nothing on it, which reads as a page that failed to load.
 */
const OFFICE_ONLY = new Set([
  'student_name',
  'class_applied',
  'phone',
  'academic_session_id',
  'source',
  'follow_up_date',
  'status',
]);

export function parentFacingLayout(groups: ResolvedGroup[]): ResolvedGroup[] {
  return groups
    .map((group) => ({
      ...group,
      fields: group.fields.filter(
        (field) => !(field.source === 'column' && OFFICE_ONLY.has(field.key)),
      ),
    }))
    .filter((group) => group.fields.length > 0);
}
