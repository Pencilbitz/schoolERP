import type { ResolvedField, ResolvedGroup } from '@/features/custom-fields/layout';
import type { RegistryFieldType } from '@/features/custom-fields/registry';

/**
 * A record form, described for the phone.
 *
 * ── Why the phone is sent a description rather than a copy ─────────────────
 * The student and staff forms are not fixed: each school decides which fields
 * it asks, under which headings, in what order, under what names and which are
 * required (`form_layout`, resolved by `resolveLayout`). A form hard-coded into
 * the app would be the shipped form for every school, and the first school
 * that renamed "Guardian" or added a field of its own would find the phone
 * disagreeing with the browser. So the server resolves the layout exactly as
 * the web form does and the app draws whatever it is told.
 *
 * Saving goes back through the web's own actions — see the save routes — so
 * this file decides only what is SHOWN, never what may be written.
 */

export interface MobileOption {
  label: string;
  value: string;
}

export interface MobileFormField {
  /** `column:first_name`, `detail:father_mobile`, `custom:<field_key>`. */
  id: string;
  source: 'column' | 'detail' | 'custom';
  key: string;
  label: string;
  type: RegistryFieldType;
  required: boolean;
  wide: boolean;
  placeholder: string | null;
  /** A fixed list, when the field is a select. */
  options: MobileOption[] | null;
  /**
   * A list that depends on other fields — the sections of the chosen class,
   * the designations of the chosen department. `optionsBy` is keyed by the
   * values of `dependsOn`, joined with `|`.
   */
  dependsOn: string[] | null;
  optionsBy: Record<string, MobileOption[]> | null;
  /** Shown but not editable here (the web form disables it too). */
  readOnly: boolean;
  /** A line under the input. */
  hint: string | null;
}

export interface MobileFormGroup {
  key: string;
  title: string;
  description: string | null;
  fields: MobileFormField[];
}

export type MobileValue = string | number | boolean | null;

/** What the form route supplies for a column field the registry cannot. */
export interface ColumnChoice {
  options?: MobileOption[];
  dependsOn?: string[];
  optionsBy?: Record<string, MobileOption[]>;
  readOnly?: boolean;
  hint?: string;
}

export const fieldId = (field: Pick<ResolvedField, 'source' | 'key'>) => `${field.source}:${field.key}`;

type Bag = Record<string, unknown>;

/** The stored value behind one field, from the record row. */
export function storedValue(field: Pick<ResolvedField, 'source' | 'key'>, row: Bag | null): MobileValue {
  if (!row) return null;
  const raw =
    field.source === 'detail'
      ? ((row.details ?? {}) as Bag)[field.key]
      : field.source === 'custom'
        ? ((row.custom_fields ?? {}) as Bag)[field.key]
        : row[field.key];
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') return raw;
  return String(raw);
}

/**
 * The layout as the phone draws it, with the record's current values.
 *
 * Every field the web form would show is here, in the same group and order,
 * under the same label — including the ones nobody has filled in, which is the
 * point of a form.
 */
export function mobileForm(
  layout: readonly ResolvedGroup[],
  row: Bag | null,
  columns: Record<string, ColumnChoice>,
): { groups: MobileFormGroup[]; values: Record<string, MobileValue> } {
  const values: Record<string, MobileValue> = {};

  const groups = layout.map((group) => ({
    key: group.key,
    title: group.title,
    description: group.description ?? null,
    fields: group.fields.map((field): MobileFormField => {
      const id = fieldId(field);
      values[id] = storedValue(field, row);
      const choice = field.source === 'column' ? columns[field.key] : undefined;
      const options = choice?.options ?? (field.options?.length ? field.options : null);
      return {
        id,
        source: field.source === 'custom' ? 'custom' : field.source,
        key: field.key,
        label: field.label,
        // A column the form draws as a dropdown is a select whatever the
        // registry calls it.
        type: options || choice?.optionsBy ? 'select' : field.type,
        required: field.required,
        wide: Boolean(field.wide),
        placeholder: field.placeholder ?? null,
        options: options ? options.map((option) => ({ label: option.label, value: String(option.value) })) : null,
        dependsOn: choice?.dependsOn ?? null,
        optionsBy: choice?.optionsBy ?? null,
        readOnly: Boolean(choice?.readOnly),
        hint: choice?.hint ?? field.definition?.help_text ?? null,
      };
    }),
  }));

  return { groups, values };
}

/**
 * The web form's submit value, with the phone's edits laid over it.
 *
 * `base` is what the web form would submit untouched — every column, the whole
 * `details` bag and the whole `custom_fields` bag as stored — so a field the
 * phone never showed (a payroll figure, an answer to a question since taken off
 * the form) is sent back exactly as it was rather than blanked.
 *
 * Only fields ON the form may be changed: an edit naming anything else is
 * dropped, because the layout is the list of what this form asks and the phone
 * has no business writing past it.
 */
export function applyEdits(
  base: Bag,
  layout: readonly ResolvedGroup[],
  edits: Record<string, unknown>,
): Bag {
  const out: Bag = {
    ...base,
    details: { ...((base.details ?? {}) as Bag) },
    custom_fields: { ...((base.custom_fields ?? {}) as Bag) },
  };
  const allowed = new Map(
    layout.flatMap((group) => group.fields).map((field) => [fieldId(field), field] as const),
  );

  for (const [id, raw] of Object.entries(edits)) {
    const field = allowed.get(id);
    if (!field) continue;
    const value =
      raw === null || raw === undefined
        ? null
        : typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean'
          ? raw
          : null;
    if (field.source === 'detail') {
      (out.details as Bag)[field.key] = value === null ? '' : value;
    } else if (field.source === 'custom') {
      (out.custom_fields as Bag)[field.key] = value;
    } else {
      // Columns go through the same zod schema the web form submits to, which
      // reads '' as "not set" — never null for a text box.
      out[field.key] = value === null ? '' : typeof value === 'number' ? value : String(value);
    }
  }
  return out;
}

/**
 * The action's field errors, re-keyed to the phone's field ids.
 *
 * The actions key them by storage path — `section`, `details.father_mobile`,
 * `custom_fields.<key>` — and the phone by `source:key`.
 */
export function mobileFieldErrors(errors: Record<string, string[]> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [path, messages] of Object.entries(errors ?? {})) {
    const message = messages?.[0];
    if (!message) continue;
    if (path.startsWith('details.')) out[`detail:${path.slice(8)}`] = message;
    else if (path.startsWith('custom_fields.')) out[`custom:${path.slice(14)}`] = message;
    else out[`column:${path}`] = message;
  }
  return out;
}
