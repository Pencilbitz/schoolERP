import type { FieldValues, Path, UseFormReturn } from 'react-hook-form';

import { validateCustomFields } from '@/features/custom-fields/schema';
import type { CustomFieldForForm } from '@/types/database';

/**
 * Runs the custom fields' own rules and puts any failures on their inputs.
 *
 * They cannot live in the form's resolver: the schema is built from rows read at
 * request time, and the base schemas (`enquiryFormSchema`, `studentSchema`,
 * `staffSchema`) are module constants shared by every school. So this runs as
 * the first thing inside the submit handler, which is also where the base schema
 * has just finished — same moment, same behaviour, one place to look.
 *
 * The server checks the same rules against the same definitions. This exists so
 * the answer arrives before a round trip, not instead of one.
 *
 * Returns `true` when the form may go on to save.
 */
export function checkCustomFields<TValues extends FieldValues>(
  form: UseFormReturn<TValues>,
  fields: CustomFieldForForm[],
): boolean {
  if (fields.length === 0) return true;

  // Clear first: a message left over from the previous attempt reads as a fresh
  // failure and is the reason a form appears to reject a value it just accepted.
  for (const field of fields) {
    form.clearErrors(`custom_fields.${field.field_key}` as Path<TValues>);
  }

  const issues = validateCustomFields(
    form.getValues('custom_fields' as Path<TValues>),
    fields,
  );

  issues.forEach(({ key, message }, index) => {
    form.setError(
      `custom_fields.${key}` as Path<TValues>,
      { type: 'custom-field', message },
      // Focus the first one only — focusing each in turn lands on the last.
      index === 0 ? { shouldFocus: true } : undefined,
    );
  });

  return issues.length === 0;
}
