'use server';

import { revalidatePath } from 'next/cache';

import { customFieldSchema, formLayoutSchema } from '@/features/custom-fields/schema';
import { describeError, fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/**
 * Everything a custom field touches. A field placed on the enquiry form changes
 * what the admission screens ask; one placed on the student record changes the
 * student form; and the settings page has to show the new state either way.
 */
const PATHS = ['/settings/custom-fields', '/students', '/staff', '/admission', '/apply'];

function refresh() {
  for (const path of PATHS) revalidatePath(path);
}

/**
 * Saves the definition and its placements as one decision.
 *
 * This goes through an RPC rather than two PostgREST writes because PostgREST
 * has no transaction: if the definition landed and the placements did not, the
 * result is a field that renders on no form at all — the administrator sees
 * their new field simply not appear, with nothing to tell them why.
 */
export async function saveCustomField(
  id: string | null,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = customFieldSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('settings', 'edit');
    const supabase = await createClient();
    const values = parsed.data;

    const { data, error } = await supabase.rpc('custom_field_save', {
      p_id: id,
      p_field_key: values.field_key,
      p_label: values.label,
      p_field_type: values.field_type,
      p_options: values.options,
      p_help_text: values.help_text || null,
      p_stakeholders: values.stakeholders,
      p_is_active: values.is_active,
      p_placements: values.placements,
    });

    if (error) {
      return fail(
        error.code === '23505'
          ? `The key “${values.field_key}” is already used by another field in this school.`
          : describeError(error),
      );
    }

    refresh();
    return ok({ id: data as string });
  } catch (error) {
    return failed(error, { action: 'saveCustomField' });
  }
}

/**
 * Removes the definition; the placements go with it by cascade.
 *
 * Values already captured stay in each record's bag. They stop being displayed,
 * which is what "delete" means here — reaching into three JSONB columns to strip
 * a key is a destructive rewrite of historical records that a settings change
 * has no business performing.
 */
export async function deleteCustomField(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('settings', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('custom_field_definitions').delete().eq('id', id);
    if (error) return failed(error, { action: 'deleteCustomField' });

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteCustomField' });
  }
}

/**
 * Renames a custom field from the form it happens to be arranged on.
 *
 * A custom field's name is its definition, shared by every form it appears on,
 * so this renames it everywhere — exactly as the field dialog always did. The
 * write is narrow on purpose: `custom_field_save` rewrites the definition AND
 * its placements, and the layout editor is writing those same placements in
 * the same breath, so touching only the label keeps the two from fighting over
 * which forms the field is on.
 */
export async function renameCustomField(
  id: string,
  label: string,
): Promise<ActionResult<null>> {
  const name = label.trim();
  if (!name) return fail('A field needs a name.');

  try {
    await requirePage('settings', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('custom_field_definitions')
      .update({ label: name })
      .eq('id', id);
    if (error) return failed(error, { action: 'renameCustomField' });

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'renameCustomField' });
  }
}

/**
 * Saves one form's arrangement: its sections, and the visibility, requirement,
 * label, position and section of every built-in field on it.
 *
 * Sent whole rather than field by field. Dragging one row renumbers everything
 * below it, and a partial apply would leave the form in an order nobody chose —
 * so `form_layout_save()` replaces the arrangement inside one transaction and
 * returns the layout it actually stored.
 *
 * Custom fields ride along. Their *definitions* are still owned by the field
 * dialog — this cannot create or delete a placement — but their position,
 * visibility and requirement on this form are part of the arrangement, and
 * migration 0040 folded them in so a mixed list cannot be half-applied.
 */
export async function saveFormLayout(input: unknown): Promise<ActionResult<null>> {
  const parsed = formLayoutSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('settings', 'edit');
    const supabase = await createClient();
    const { form_key, groups, builtins, custom } = parsed.data;

    const { error } = await supabase.rpc('form_layout_save', {
      p_form_key: form_key,
      p_groups: groups,
      p_builtins: builtins,
      p_custom: custom,
    });

    if (error) return failed(error, { action: 'saveFormLayout' });

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveFormLayout' });
  }
}
