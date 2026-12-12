import 'server-only';

import { flattenLayout } from '@/features/custom-fields/layout';
import { getResolvedLayout } from '@/features/custom-fields/queries';
import type { FormKey } from '@/types/database';

/**
 * Enforces the requirements a school added to *built-in* fields.
 *
 * `resolveCustomFields` already does this for a school's own fields. This is
 * the other half: "date of birth is mandatory here" is a row, not part of
 * `studentSchema`, so zod cannot carry it — the schemas are module constants
 * shared by every tenant in the deployment.
 *
 * `checkRequiredFields` runs the same test in the browser. That one is a
 * courtesy; this is the one that holds, because the browser belongs to whoever
 * is using it and a server action is reachable without ever loading the form.
 *
 * The layout is read here rather than taken from the caller, so the requirement
 * enforced is the one configured now — not the one a page open since this
 * morning told the browser about.
 *
 * Returns field errors in the shape `fail()` already understands, so a missing
 * answer lands on its own input rather than in a banner.
 */
export async function enforceRequiredFields(
  form: FormKey,
  values: Record<string, unknown>,
  forms: FormKey[] = [form],
): Promise<{ ok: true } | { ok: false; fieldErrors: Record<string, string[]> }> {
  const layout = await getResolvedLayout(form, forms);

  const details = (values.details ?? {}) as Record<string, unknown>;
  const fieldErrors: Record<string, string[]> = {};

  for (const field of flattenLayout(layout)) {
    // Custom fields are `resolveCustomFields`' job, and it also applies their
    // type rules. Checking them here too would report one empty box twice.
    if (!field.required || field.source === 'custom') continue;

    const value = field.source === 'detail' ? details[field.key] : values[field.key];
    if (!isBlank(value)) continue;

    // The path the browser binds the input on, so the message lands on it.
    const path = field.source === 'detail' ? `details.${field.key}` : field.key;
    fieldErrors[path] = [`${field.label} is required.`];
  }

  return Object.keys(fieldErrors).length === 0 ? { ok: true } : { ok: false, fieldErrors };
}

/**
 * What counts as unanswered. `false` answers a tick box and `0` answers a
 * number, so neither is blank — only an absent value or an empty string is.
 */
function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
}
