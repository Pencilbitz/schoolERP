import type { FieldValues, Path, UseFormReturn } from 'react-hook-form';

import { flattenLayout, type ResolvedGroup } from '@/features/custom-fields/layout';

/**
 * Enforces the requirements a school added to built-in fields.
 *
 * These cannot live in the form's resolver. `studentSchema` and friends are
 * module constants shared by every school in the deployment, while "date of
 * birth is mandatory here" is a row read at request time. Baking it into the
 * shared schema would apply one school's rule to all of them.
 *
 * So it runs at the top of the submit handler, next to `checkCustomFields`,
 * which exists for the same reason. Both are a courtesy: the server checks the
 * same requirements against the same rows, and that is the check that counts.
 * This one is here so a parent is told before a round trip, not instead of one.
 *
 * Only fields the layout actually renders are checked. A hidden field cannot be
 * required — the database refuses that combination — but a stale layout in an
 * open tab could still carry one, and failing on an input nobody can see is a
 * form that cannot be submitted and cannot say why.
 *
 * Returns `true` when the form may go on to save.
 */
export function checkRequiredFields<TValues extends FieldValues>(
  form: UseFormReturn<TValues>,
  layout: ResolvedGroup[],
  detailPrefix = 'details',
): { ok: boolean; firstKey?: string; firstSource?: string } {
  const required = flattenLayout(layout).filter(
    // Custom fields are checked by `checkCustomFields`, which also applies
    // their type rules. Checking them here too would show the same field two
    // messages for one empty box.
    (field) => field.required && field.source !== 'custom',
  );

  for (const field of required) {
    form.clearErrors(pathOf(field.source, field.key, detailPrefix) as Path<TValues>);
  }

  let first: { key: string; source: string } | undefined;

  for (const field of required) {
    const path = pathOf(field.source, field.key, detailPrefix) as Path<TValues>;
    if (!isBlank(form.getValues(path))) continue;

    form.setError(
      path,
      { type: 'required-here', message: `${field.label} is required.` },
      // Focus the first only — focusing each in turn lands on the last.
      first ? undefined : { shouldFocus: true },
    );
    first ??= { key: field.key, source: field.source };
  }

  return { ok: !first, firstKey: first?.key, firstSource: first?.source };
}

function pathOf(source: string, key: string, detailPrefix: string) {
  return source === 'detail' ? `${detailPrefix}.${key}` : key;
}

/**
 * What counts as unanswered.
 *
 * `false` is an answer to a tick box and `0` is an answer to a number, so
 * neither is blank. Only an absent value or an empty string is.
 */
function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
}
