import { z } from 'zod';

import { FIELD_TYPES, FORM_KEYS, formAllowed } from '@/features/custom-fields/constants';
import type {
  CustomFieldForForm,
  CustomFieldValues,
  FieldType,
  Stakeholder,
} from '@/types/database';

const FIELD_TYPE_VALUES = FIELD_TYPES.map((t) => t.value) as [FieldType, ...FieldType[]];
const STAKEHOLDER_VALUES = ['student', 'guardian', 'staff'] as [Stakeholder, ...Stakeholder[]];
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/* -------------------------------------------------------------------------- */
/* Defining a field                                                            */
/* -------------------------------------------------------------------------- */

/** Options are edited as one-per-line text and stored as an array. */
export function parseOptionLines(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of text.split('\n')) {
    const option = line.trim();
    if (option && !seen.has(option)) {
      seen.add(option);
      out.push(option);
    }
  }
  return out;
}

export function formatOptionLines(options: string[]): string {
  return options.join('\n');
}

const placementSchema = z.object({
  form_key: z.enum(FORM_KEYS),
  is_required: z.boolean(),
  sort_order: z.number().int().min(0).max(999),
});

/**
 * A field definition together with the forms it is placed on.
 *
 * Deliberately transform-free: `zodResolver` requires `z.input` and `z.output`
 * to be the same type, and a `.transform()` or `.default()` anywhere in a form
 * schema breaks that. Option lines are split by `parseOptionLines` at the call
 * site instead.
 */
export const customFieldSchema = z
  .object({
    field_key: z
      .string()
      .trim()
      .min(2, 'A key is required')
      .max(40, 'Keys are limited to 40 characters')
      .regex(
        /^[a-z][a-z0-9_]*$/,
        'Lowercase letters, numbers and underscores; start with a letter',
      ),
    label: z.string().trim().min(1, 'A label is required').max(80),
    field_type: z.enum(FIELD_TYPE_VALUES),
    options: z.array(z.string().trim().min(1).max(80)).max(60, 'That is too many options'),
    help_text: z.string().trim().max(200, 'Keep the help text to a sentence'),
    stakeholders: z.array(z.enum(STAKEHOLDER_VALUES)),
    is_active: z.boolean(),
    placements: z.array(placementSchema),
  })
  .superRefine((value, ctx) => {
    if (value.field_type === 'dropdown' && value.options.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'Add at least one option to choose from.',
      });
    }

    if (value.stakeholders.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['stakeholders'],
        message: 'Choose at least one person this field is about.',
      });
    }

    if (value.placements.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['placements'],
        message: 'Choose at least one form. A field on no form is never asked.',
      });
    }

    const seen = new Set<string>();
    for (const placement of value.placements) {
      if (seen.has(placement.form_key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['placements'],
          message: 'That form is listed twice.',
        });
      }
      seen.add(placement.form_key);

      // Mirrors public.custom_field_form_allowed(text[], text). The database
      // refuses this too; catching it here says which form and why rather than
      // surfacing a constraint violation.
      if (value.stakeholders.length > 0 && !formAllowed(value.stakeholders, placement.form_key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['placements'],
          message: `This field cannot be added to the ${placement.form_key} form — there is nowhere to save the answer.`,
        });
      }
    }
  });

export type CustomFieldInput = z.input<typeof customFieldSchema>;

/* -------------------------------------------------------------------------- */
/* Validating the values                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Builds a schema for the *values* of a set of placed fields.
 *
 * Until this was wired in, `is_required` was decoration: the forms declared
 * `custom_fields` as an open bag of primitives, so a required field did not
 * block a save and a dropdown accepted anything the client felt like sending.
 *
 * Blank is modelled as `''` or `null` rather than as a failure of the type, and
 * requiredness is decided in one place at the end. Doing it inside each field's
 * schema goes wrong quietly for numbers, because `Number('')` is `0` — an empty
 * required number would have validated, and stored a zero nobody typed.
 */
export function buildCustomFieldsSchema(fields: CustomFieldForForm[]) {
  const shape: Record<string, z.ZodType> = {};
  for (const field of fields) shape[field.field_key] = valueSchema(field).optional();
  // Keys that are not placed on this form never reach here — `mergeCustomFields`
  // is what decides which of them may be written.

  return z.object(shape).superRefine((bag, ctx) => {
    for (const field of fields) {
      if (!field.is_required) continue;
      const value = bag[field.field_key];

      // A tick box is never "missing" — unticked is an answer, so required
      // means ticked rather than answered.
      const unanswered =
        field.field_type === 'boolean'
          ? value !== true
          : value === undefined || value === null || value === '';

      if (unanswered) {
        ctx.addIssue({
          code: 'custom',
          path: [field.field_key],
          message:
            field.field_type === 'boolean'
              ? `${field.label} must be ticked.`
              : `${field.label} is required.`,
        });
      }
    }
  });
}

/**
 * Blank is normalised away before the type is applied, rather than modelled as
 * another branch of a union.
 *
 * A union reports its own failure — "Invalid input" — and hides the branch
 * messages inside it, so every mistake in a custom field would have read the
 * same and named neither the field nor what was wrong with it. Mapping `''` and
 * `null` to `undefined` first means a value that is present is checked by
 * exactly one schema and gets exactly that schema's sentence.
 *
 * It also disposes of the `Number('') === 0` trap: an empty required number
 * never reaches the coercion, so it cannot validate as a zero nobody typed.
 */
function valueSchema(field: CustomFieldForForm): z.ZodType {
  const blankToUndefined = (value: unknown) =>
    value === '' || value === null ? undefined : value;

  switch (field.field_type) {
    case 'boolean':
      // Not coerced — `Boolean('false')` is true, and a tick box sends a real
      // boolean. Anything else is a client that should be told no.
      return z.boolean({ error: `${field.label} must be yes or no.` });
    case 'number':
      return z.preprocess(
        blankToUndefined,
        z.coerce
          .number({ error: `${field.label} must be a number.` })
          .finite(`${field.label} must be a number.`)
          .optional(),
      );
    case 'date':
      return z.preprocess(
        blankToUndefined,
        z
          .string({ error: `${field.label} must be a date.` })
          .regex(DATE_PATTERN, `${field.label} must be a date.`)
          .optional(),
      );
    case 'dropdown':
      return z.preprocess(
        blankToUndefined,
        (field.options.length > 0
          ? z.enum(field.options as [string, ...string[]], {
              error: `Choose one of the listed options for ${field.label}.`,
            })
          : z.string({ error: `${field.label} must be text.` })
        ).optional(),
      );
    case 'multiline':
      return z.preprocess(
        blankToUndefined,
        z
          .string({ error: `${field.label} must be text.` })
          .trim()
          .max(2000, `${field.label} is limited to 2000 characters.`)
          .optional(),
      );
    default:
      return z.preprocess(
        blankToUndefined,
        z
          .string({ error: `${field.label} must be text.` })
          .trim()
          .max(250, `${field.label} is limited to 250 characters.`)
          .optional(),
      );
  }
}

/** `{ key, message }` per failing field, for `form.setError` on the client. */
export function validateCustomFields(
  bag: unknown,
  fields: CustomFieldForForm[],
): { key: string; message: string }[] {
  if (fields.length === 0) return [];
  const parsed = buildCustomFieldsSchema(fields).safeParse(bag ?? {});
  if (parsed.success) return [];

  const first = new Map<string, string>();
  for (const issue of parsed.error.issues) {
    const key = String(issue.path[0] ?? '');
    if (key && !first.has(key)) first.set(key, issue.message);
  }
  return [...first].map(([key, message]) => ({ key, message }));
}

/** The same failures as `fieldErrors`, on the paths the forms bind to. */
export function customFieldErrors(
  bag: unknown,
  fields: CustomFieldForForm[],
): Record<string, string[]> | null {
  const issues = validateCustomFields(bag, fields);
  if (issues.length === 0) return null;
  return Object.fromEntries(issues.map(({ key, message }) => [`custom_fields.${key}`, [message]]));
}

/**
 * The values this form is allowed to write, coerced to their real types.
 *
 * Two things are load-bearing:
 *
 *  - **Only placed keys survive.** The bag arrives from the browser, so without
 *    this filter a client could write any key it liked into a JSONB column that
 *    has no schema to stop it.
 *  - **Blanks are dropped, not stored as `''`.** A key present with an empty
 *    string and a key that was never answered are the same fact, and storing
 *    both shapes means every reader has to handle both.
 *
 * Numbers come back as numbers rather than as the strings a number input
 * produces, so a value captured through the form sorts and totals the same way
 * as one written by an import.
 */
export function normaliseCustomFields(
  bag: unknown,
  fields: CustomFieldForForm[],
): CustomFieldValues {
  const parsed = buildCustomFieldsSchema(fields).safeParse(bag ?? {});
  const source: Record<string, unknown> = parsed.success
    ? (parsed.data as Record<string, unknown>)
    : ((bag ?? {}) as Record<string, unknown>);

  const out: CustomFieldValues = {};
  for (const field of fields) {
    const value = source[field.field_key];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[field.field_key] = value;
    }
  }
  return out;
}

/**
 * Folds this form's answers into the bag already on the record.
 *
 * A student's bag can hold answers captured at enquiry by fields that are not
 * placed on the student form — `confirm_admission()` copies the whole bag
 * across. Replacing the column with what one form submitted would delete them,
 * silently, on the first unrelated edit.
 */
export function mergeCustomFields(
  existing: CustomFieldValues | null | undefined,
  incoming: unknown,
  fields: CustomFieldForForm[],
): CustomFieldValues {
  const merged: CustomFieldValues = { ...(existing ?? {}) };
  const answered = normaliseCustomFields(incoming, fields);

  // Every placed field is cleared first, so unticking a box or emptying a text
  // field removes the value rather than leaving the previous answer behind.
  for (const field of fields) delete merged[field.field_key];
  return { ...merged, ...answered };
}

/* -------------------------------------------------------------------------- */
/* Form layout                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * What the settings screen submits for one form.
 *
 * The unit of work is the form, not the field. Moving one field renumbers its
 * neighbours, and half a reorder is a layout nobody asked for — so the whole
 * arrangement is sent and `form_layout_save()` applies it in one transaction.
 */
const layoutGroupSchema = z.object({
  /** Absent for a group being created in this same save. */
  id: z.union([z.uuid(), z.literal('')]).optional(),
  /**
   * A client-side handle so a field created in the same payload can point at a
   * group that has no id yet. The RPC maps it to the real id before writing the
   * field rows.
   */
  ref: z.string().max(64).optional(),
  title: z.string().trim().min(1, 'Give the section a name').max(80),
  description: z.string().trim().max(200).optional(),
  system_key: z.string().max(64).optional(),
  sort_order: z.number().int().min(0).max(100_000),
  /**
   * Which step of the public form this section is asked at (0248). Sent for
   * every form because the editor is one component; the database ignores it
   * everywhere but `portal`, where a value other than `application` means the
   * first step.
   */
  portal_stage: z.enum(['enquiry', 'application']).optional(),
});

const layoutBuiltinSchema = z
  .object({
    source: z.enum(['column', 'detail']),
    field_key: z.string().trim().min(1).max(120),
    is_visible: z.boolean(),
    is_required: z.boolean(),
    label_override: z.string().trim().max(80).optional(),
    sort_order: z.number().int().min(0).max(100_000),
    group_id: z.union([z.uuid(), z.literal('')]).optional(),
    group_ref: z.string().max(64).optional(),
  })
  // Mirrors the database trigger. Caught here so the administrator is told which
  // field is wrong, rather than shown one exception for the whole form.
  .refine((field) => !(field.is_required && !field.is_visible), {
    message: 'A hidden field cannot also be compulsory, because the form could never be submitted.',
    path: ['is_required'],
  });

const layoutCustomSchema = z
  .object({
    field_id: z.uuid(),
    is_visible: z.boolean(),
    is_required: z.boolean(),
    sort_order: z.number().int().min(0).max(100_000),
    group_id: z.union([z.uuid(), z.literal('')]).optional(),
    group_ref: z.string().max(64).optional(),
  })
  .refine((field) => !(field.is_required && !field.is_visible), {
    message: 'A hidden field cannot also be compulsory, because the form could never be submitted.',
    path: ['is_required'],
  });

export const formLayoutSchema = z.object({
  form_key: z.enum(['enquiry', 'application', 'student', 'staff', 'portal']),
  groups: z.array(layoutGroupSchema).max(40),
  builtins: z.array(layoutBuiltinSchema).max(400),
  custom: z.array(layoutCustomSchema).max(200),
});

export type FormLayoutInput = z.infer<typeof formLayoutSchema>;
