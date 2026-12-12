import {
  BUILTIN_FIELDS,
  SYSTEM_GROUPS,
  isAlwaysRequired,
  isLocked,
  type RegistryField,
  type RegistryFieldType,
} from '@/features/custom-fields/registry';
import type { Option } from '@/components/shared/form-fields';
import type {
  FieldSource,
  FormKey,
  FormLayout,
  LayoutCustom,
  LayoutGroup,
  PortalStage,
} from '@/types/database';

/**
 * Turns the registry plus a school's overrides into the thing a form renders.
 *
 * The merge is one-directional and total: the registry says what fields exist,
 * the overrides say what a school changed about them, and anything unmentioned
 * keeps its shipped value. That is what makes `form_field_settings` safe to keep
 * sparse — an empty override set produces exactly the form as designed.
 *
 * Nothing here is authorisation. `resolveLayout` decides what a form *shows*;
 * whether a hidden field may still be written is decided on the server, by the
 * action that saves the record. A layout is a presentation decision and must
 * never be the only thing standing between a caller and a column.
 */

export interface ResolvedField {
  /** Stable identity within a form: source and key together. */
  source: FieldSource | 'custom';
  key: string;
  label: string;
  type: RegistryFieldType;
  required: boolean;
  order: number;
  /** Cannot be hidden — the settings screen greys its switch. */
  locked: boolean;
  /** Rendering hints, carried from the registry for built-in detail fields. */
  options?: Option[];
  placeholder?: string;
  wide?: boolean;
  /** Present only for custom fields; carries options and help text. */
  definition?: LayoutCustom;
}

export interface ResolvedGroup {
  /** `system_key` for a shipped section, otherwise the database id. */
  key: string;
  title: string;
  description?: string;
  order: number;
  fields: ResolvedField[];
  /**
   * Which step of the public form this section is asked at (0248).
   *
   * Only the portal form reads it. Every section defaults to `enquiry`, so a
   * school that has never opened the control gets the single screen it had —
   * the second step exists exactly when a school has put something in it.
   */
  portalStage: PortalStage;
}

const EMPTY_LAYOUT: FormLayout = { groups: [], builtins: [], custom: [] };

/**
 * Groups, with a school's renames and reorders applied.
 *
 * A stored group matching a shipped one by `system_key` *replaces* it rather
 * than sitting beside it — otherwise renaming "Personal" to "Identity" would
 * leave the school looking at both, with the fields in the one they did not
 * rename.
 */
function resolveGroups(form: FormKey, stored: LayoutGroup[]) {
  const bySystemKey = new Map(
    stored.filter((group) => group.system_key).map((group) => [group.system_key!, group]),
  );

  const shipped: ResolvedGroup[] = SYSTEM_GROUPS[form].map((group, index) => {
    const override = bySystemKey.get(group.key);
    return {
      key: group.key,
      title: override?.title ?? group.title,
      description: override?.description ?? group.description,
      order: override?.sort_order ?? (index + 1) * 10,
      fields: [],
      // The school's stored answer wins; the shipped one is what an untouched
      // form does. `?? group.stage ?? 'enquiry'` and not `?? 'enquiry'`: the
      // latter is what made the second step invisible for every school that had
      // never opened the settings screen.
      portalStage: override?.portal_stage ?? group.stage ?? 'enquiry',
    };
  });

  // Groups a school added itself. Ordered after the shipped ones unless they
  // were given a position that says otherwise.
  const added: ResolvedGroup[] = stored
    .filter((group) => !group.system_key)
    .map((group) => ({
      key: group.id,
      title: group.title,
      description: group.description ?? undefined,
      order: group.sort_order,
      fields: [],
      portalStage: group.portal_stage ?? 'enquiry',
    }));

  return [...shipped, ...added];
}

/**
 * Where a field lands. `group_id` wins when a school has moved the field; the
 * shipped section is the fallback. A `group_id` pointing at a group that no
 * longer exists falls back too, rather than dropping the field off the form —
 * `on delete set null` normally prevents this, but a layout is also assembled
 * from payloads the database did not vet.
 */
function groupKeyFor(
  stored: LayoutGroup[],
  groupId: string | null,
  fallback: string,
): string {
  if (!groupId) return fallback;
  const group = stored.find((candidate) => candidate.id === groupId);
  if (!group) return fallback;
  return group.system_key ?? group.id;
}

export function resolveLayout(
  form: FormKey,
  layout: FormLayout | null | undefined,
): ResolvedGroup[] {
  const source = layout ?? EMPTY_LAYOUT;
  const groups = resolveGroups(form, source.groups);
  const byKey = new Map(groups.map((group) => [group.key, group]));

  const overrides = new Map(
    source.builtins.map((builtin) => [`${builtin.source}:${builtin.field_key}`, builtin]),
  );

  for (const field of BUILTIN_FIELDS[form]) {
    const override = overrides.get(`${field.source}:${field.key}`);
    const locked = isLocked(form, field.source, field.key);
    const mustAnswer = isAlwaysRequired(form, field.source, field.key);

    // A locked field is visible whatever the row says. The database refuses to
    // store `is_visible = false` for one, but a stale row written before a field
    // was locked must not take the form down with it.
    //
    // `field.hidden` is the SHIPPED answer — what this form asks before anybody
    // arranges it (see `FORM_DEFAULTS`). A school's own row beats it in both
    // directions: switching a shipped-off field on is as much a decision as
    // switching a shipped-on field off, and a stored `is_visible = true` must
    // not be quietly overruled by a default that changed after it was written.
    const visible = override ? override.is_visible : !field.hidden;
    if (!visible && !locked) continue;

    const groupKey = groupKeyFor(source.groups, override?.group_id ?? null, field.systemGroup);
    const target = byKey.get(groupKey) ?? byKey.get(field.systemGroup);
    if (!target) continue;

    target.fields.push({
      source: field.source,
      key: field.key,
      label: override?.label_override ?? field.label,
      type: field.type,
      // An always-required field ignores the stored answer in one direction
      // only: a school may not relax it. `form_field_always_required()` coerces
      // the row on write, and this is what makes a row written before the rule
      // existed — or by anything that is not the settings screen — harmless.
      required: mustAnswer || (override?.is_required ?? field.required ?? false),
      order: override?.sort_order ?? field.order,
      locked,
      options: field.options,
      placeholder: field.placeholder,
      wide: field.wide,
    });
  }

  for (const custom of source.custom) {
    if (!custom.is_visible) continue;

    // A custom field with no group falls into the form's first section rather
    // than nowhere. Its placement said it belongs on this form; a missing group
    // is a configuration gap, not an instruction to hide it.
    const groupKey = groupKeyFor(source.groups, custom.group_id, groups[0]?.key ?? '');
    const target = byKey.get(groupKey) ?? groups[0];
    if (!target) continue;

    target.fields.push({
      source: 'custom',
      key: custom.field_key,
      label: custom.label,
      type: customFieldType(custom.field_type),
      required: custom.is_required,
      order: custom.sort_order,
      locked: false,
      options: custom.options.map((option) => ({ label: option, value: option })),
      wide: custom.field_type === 'multiline',
      definition: custom,
    });
  }

  return groups
    .map((group) => ({
      ...group,
      fields: group.fields.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label)),
    }))
    // A heading over nothing is worse than no heading: it reads as a section
    // that failed to load.
    .filter((group) => group.fields.length > 0)
    .sort((a, b) => a.order - b.order);
}

/** The custom-field type vocabulary, mapped onto the registry's. */
function customFieldType(type: LayoutCustom['field_type']): RegistryFieldType {
  return type === 'dropdown' ? 'select' : type;
}

/**
 * Every field a form will render, flat — for the server, which needs to know
 * what was asked without caring how it was arranged.
 */
export function flattenLayout(groups: ResolvedGroup[]): ResolvedField[] {
  return groups.flatMap((group) => group.fields);
}

/**
 * The keys a form requires, split by where the value lives.
 *
 * This is what an action checks on submit. Requiring a field in the browser and
 * not on the server means the requirement holds for everybody except the person
 * who bypasses the browser — which is the only person it needed to hold for.
 */
export function requiredKeys(groups: ResolvedGroup[]) {
  const required = flattenLayout(groups).filter((field) => field.required);
  return {
    columns: required.filter((field) => field.source === 'column').map((field) => field.key),
    details: required.filter((field) => field.source === 'detail').map((field) => field.key),
    custom: required.filter((field) => field.source === 'custom').map((field) => field.key),
  };
}

/** The registry entry for a field, or undefined if it is not one we ship. */
export function builtinKeys(form: FormKey): Map<string, RegistryField> {
  return new Map(
    BUILTIN_FIELDS[form].map((field) => [`${field.source}:${field.key}`, field]),
  );
}

/**
 * The public form, split into the two steps a school arranged it into (0248).
 *
 * A section with nothing in it is already dropped by `resolveLayout`, so an
 * empty second step means the school genuinely asks everything up front — which
 * is the shipped arrangement and must render as one screen with no gate and no
 * "continue later" language anywhere near it.
 */
export function splitPortalStages(groups: ResolvedGroup[]) {
  return {
    enquiry: groups.filter((group) => group.portalStage !== 'application'),
    application: groups.filter((group) => group.portalStage === 'application'),
  };
}
