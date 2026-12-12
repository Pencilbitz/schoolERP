import 'server-only';

import { getCustomFieldsForForm } from '@/features/custom-fields/queries';
import { customFieldErrors, mergeCustomFields } from '@/features/custom-fields/schema';
import type { CustomFieldValues, FormKey } from '@/types/database';

/**
 * What a form is allowed to write into a record's `custom_fields` bag.
 *
 * Three separate problems, one place:
 *
 *  1. **The rules are enforced.** `is_required` used to be decoration — the row
 *     schemas declared `custom_fields` as an open bag of primitives, so nothing
 *     stopped a save with a mandatory field empty or a dropdown set to a value
 *     that was never an option.
 *
 *  2. **Unknown keys are refused.** The bag arrives from the browser into a
 *     JSONB column with no shape of its own. Only keys placed on the form being
 *     saved survive.
 *
 *  3. **Other forms' answers are kept.** A student's bag holds answers captured
 *     at enquiry — `confirm_admission()` copies the whole thing across — and
 *     those fields may not be on the student form at all. Writing the submitted
 *     bag over the column would delete them on the first unrelated edit, with no
 *     error and nothing in the record to show what was lost.
 *
 * The definitions are read here rather than taken from the caller so that the
 * requirement enforced is the one configured now, not one a stale page told the
 * browser about ten minutes ago.
 */
export async function resolveCustomFields(
  forms: FormKey[],
  incoming: unknown,
  existing?: CustomFieldValues | null,
): Promise<
  { ok: true; values: CustomFieldValues } | { ok: false; fieldErrors: Record<string, string[]> }
> {
  const fields = await getCustomFieldsForForm(forms);
  if (fields.length === 0) return { ok: true, values: existing ?? {} };

  const fieldErrors = customFieldErrors(incoming, fields);
  if (fieldErrors) return { ok: false, fieldErrors };

  return { ok: true, values: mergeCustomFields(existing, incoming, fields) };
}
