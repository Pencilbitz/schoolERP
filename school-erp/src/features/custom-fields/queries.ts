import 'server-only';

import { resolveLayout, type ResolvedGroup } from '@/features/custom-fields/layout';
import { createClient } from '@/lib/supabase/server';
import type {
  CustomFieldCatalogRow,
  CustomFieldForForm,
  FormKey,
  FormLayout,
} from '@/types/database';

/**
 * The fields placed on one or more forms, flattened and ready to render.
 *
 * Pass more than one key when a single screen stands in for more than one form
 * — the admission record is edited through the enquiry form until it becomes an
 * application, and through both after that. Where a field appears on several,
 * the strictest requirement and the earliest position win, which the RPC
 * resolves rather than the caller.
 */
export async function getCustomFieldsForForm(forms: FormKey[]): Promise<CustomFieldForForm[]> {
  if (forms.length === 0) return [];
  const supabase = await createClient();
  const { data } = await supabase.rpc('custom_fields_for_form', { p_form_keys: forms });
  return data ?? [];
}

/** Every definition with its placements, for the settings screen. */
export async function getCustomFieldCatalog(): Promise<CustomFieldCatalogRow[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc('custom_field_catalog');
  return data ?? [];
}

/**
 * A form's stored configuration: its groups, its built-in overrides and its
 * custom fields, in one call.
 *
 * Three round trips would let a form paint with its groups but not its
 * overrides, which is a visible flash of the wrong layout on every page load.
 */
export async function getFormLayout(forms: FormKey[]): Promise<FormLayout | null> {
  if (forms.length === 0) return null;
  const supabase = await createClient();
  const { data } = await supabase.rpc('form_layout', { p_form_keys: forms });
  return (data as FormLayout | null) ?? null;
}

/**
 * The same thing, already merged onto the registry and ready to render.
 *
 * A failed fetch resolves to the shipped layout rather than to nothing: a
 * school that cannot reach its configuration should see the form as designed,
 * not an empty page. The overrides are a customisation of the form, and losing
 * them must not lose the form with them.
 */
export async function getResolvedLayout(
  form: FormKey,
  forms: FormKey[] = [form],
): Promise<ResolvedGroup[]> {
  return resolveLayout(form, await getFormLayout(forms));
}
