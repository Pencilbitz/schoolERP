'use server';

import { revalidatePath } from 'next/cache';

import { presetFor } from '@/features/admission/portal/board-presets';
import { getCustomFieldCatalog, getFormLayout } from '@/features/custom-fields/queries';
import { SYSTEM_GROUPS } from '@/features/custom-fields/registry';
import { fail, failed, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { LayoutGroup, PortalStage } from '@/types/database';

/**
 * Laying a board's admission paperwork over the school's own public form.
 *
 * ── The rule this whole action is built around ─────────────────────────────
 * NOTHING IS REMOVED. A school that has spent an afternoon arranging its form
 * and then presses "apply the CBSE set" gets the CBSE questions added to what
 * it has — its renames, its ordering and its own sections untouched. A settings
 * action that discards work in order to arrive at a tidy state is one nobody
 * presses twice.
 *
 * That is also why the whole layout has to be rebuilt and re-sent rather than
 * the new fields simply appended: `form_layout_save` replaces a form's
 * arrangement in one transaction and DELETES any section missing from the
 * payload. So the payload starts as everything that is already there.
 *
 * ── Two round trips, in this order ─────────────────────────────────────────
 *   1. Each field's DEFINITION, through `custom_field_save`, which is what
 *      creates it and places it on the portal form. A definition already
 *      carrying the same key is updated rather than duplicated — pressing this
 *      twice must leave one "Aadhaar number", not two.
 *   2. The ARRANGEMENT, through `form_layout_save`: which section each field
 *      sits in, which step that section is asked at, and what is required.
 *
 * The order matters. A placement cannot be arranged before it exists, and
 * `form_layout_save` deliberately refuses to create placements — that decision
 * belongs to the field's own dialog, which is what step 1 is calling.
 */

/** What was applied, so the screen can say so in numbers rather than in praise. */
export interface PresetOutcome {
  board: string;
  fieldsAdded: number;
  fieldsUpdated: number;
  sectionsAdded: number;
}

export async function applyBoardPreset(board: string): Promise<ActionResult<PresetOutcome>> {
  const preset = presetFor(board);
  if (!preset) {
    return fail(`There is no ready-made question set for ${board}. Add the fields you need by hand.`);
  }

  try {
    await requirePage('settings', 'edit');
    const supabase = await createClient();

    const [layout, catalog] = await Promise.all([
      getFormLayout(['portal']),
      getCustomFieldCatalog(),
    ]);

    /* ---- 1. The definitions -------------------------------------------- */
    const byKey = new Map(catalog.map((entry) => [entry.field_key, entry]));
    const ids = new Map<string, string>();
    let added = 0;
    let updated = 0;

    for (const field of preset.fields) {
      const existing = byKey.get(field.key);

      // Placements this field already has elsewhere are carried through. A
      // school asking "mother tongue" on the student record too must not lose
      // it there because the portal preset was applied.
      const otherPlacements = (existing?.placements ?? [])
        .filter((placement) => placement.form_key !== 'portal')
        .map((placement) => ({
          form_key: placement.form_key,
          is_required: placement.is_required,
          sort_order: placement.sort_order,
        }));

      const { data, error } = await supabase.rpc('custom_field_save', {
        p_id: existing?.id ?? null,
        p_field_key: field.key,
        // A school that renamed this question keeps its own words. The preset
        // proposes a label; it does not correct one somebody already chose.
        p_label: existing?.label ?? field.label,
        p_field_type: field.type,
        p_options: existing?.options?.length ? existing.options : (field.options ?? []),
        p_help_text: existing?.help_text ?? field.help ?? null,
        p_stakeholders: field.stakeholders,
        p_is_active: true,
        p_placements: [
          ...otherPlacements,
          { form_key: 'portal' as const, is_required: field.required, sort_order: 0 },
        ],
      });

      if (error) return failed(error, { action: 'otherPlacements' });

      ids.set(field.key, data as string);
      if (existing) updated += 1;
      else added += 1;
    }

    /* ---- 2. The arrangement --------------------------------------------- */
    const stored: LayoutGroup[] = layout?.groups ?? [];
    const bySystemKey = new Map(
      stored.filter((group) => group.system_key).map((group) => [group.system_key!, group]),
    );

    // Everything the school already has, in the order it already has it: the
    // shipped sections first (with any renames applied), then its own.
    const groups: {
      ref: string;
      id?: string;
      systemKey?: string;
      title: string;
      stage: PortalStage;
    }[] = [
      ...SYSTEM_GROUPS.portal.map((group) => {
        const override = bySystemKey.get(group.key);
        return {
          ref: group.key,
          id: override?.id,
          systemKey: group.key,
          title: override?.title ?? group.title,
          stage: override?.portal_stage ?? ('enquiry' as PortalStage),
        };
      }),
      ...stored
        .filter((group) => !group.system_key)
        .map((group) => ({
          ref: group.id,
          id: group.id,
          title: group.title,
          stage: group.portal_stage ?? ('enquiry' as PortalStage),
        })),
    ];

    const findGroup = (title: string) =>
      groups.find((group) => group.title.trim().toLowerCase() === title.trim().toLowerCase());

    let sectionsAdded = 0;
    for (const section of preset.sections) {
      const existing = findGroup(section.title);
      if (existing) {
        // A section the school already has keeps the step the SCHOOL put it at.
        // The preset's opinion about where a question belongs is a starting
        // point, and this school has already moved past the start.
        continue;
      }
      groups.push({
        ref: `preset:${slug(section.title)}`,
        title: section.title,
        stage: section.stage,
      });
      sectionsAdded += 1;
    }

    const groupRefFor = (title: string) => {
      const group = findGroup(title);
      // `group_id` when it exists, `group_ref` when the section is being created
      // in this same payload — `form_layout_save` maps the ref to the real id
      // before it writes any field row.
      return group?.id ? { group_id: group.id } : { group_ref: group?.ref ?? '' };
    };

    /* Built-ins: the preset's opinion merged onto the school's own. */
    const overrides = new Map(
      (layout?.builtins ?? []).map((entry) => [`${entry.source}:${entry.field_key}`, entry]),
    );
    const wanted = new Map(preset.builtins.map((entry) => [entry.key, entry]));

    let order = 0;
    const builtins = [...new Set([...overrides.keys(), ...wanted.keys()].map(asColumnKey))]
      .filter(Boolean)
      .map((key) => {
        const override = overrides.get(`column:${key}`);
        const want = wanted.get(key);

        return {
          source: 'column' as const,
          field_key: key,
          // A field the school hid stays hidden unless the preset needs it.
          is_visible: want ? true : (override?.is_visible ?? true),
          // Requirements only ever tighten here. Relaxing one a school set
          // would be this action overruling a decision it was not asked about.
          is_required: (override?.is_required ?? false) || (want?.required ?? false),
          ...(override?.label_override ? { label_override: override.label_override } : {}),
          sort_order: (order += 10),
          ...(want && !override?.group_id
            ? groupRefFor(want.section)
            : override?.group_id
              ? { group_id: override.group_id }
              : {}),
        };
      });

    const custom = preset.fields.map((field) => ({
      field_id: ids.get(field.key)!,
      is_visible: true,
      is_required: field.required,
      sort_order: (order += 10),
      ...groupRefFor(field.section),
    }));

    const { error } = await supabase.rpc('form_layout_save', {
      p_form_key: 'portal',
      p_groups: groups.map((group, index) => ({
        ...(group.id ? { id: group.id } : { ref: group.ref }),
        title: group.title,
        ...(group.systemKey ? { system_key: group.systemKey } : {}),
        portal_stage: group.stage,
        sort_order: (index + 1) * 10,
      })),
      p_builtins: builtins,
      p_custom: custom,
    });

    if (error) return failed(error, { action: 'groupRefFor' });

    revalidatePath('/settings/form-fields/portal');
    revalidatePath('/settings/custom-fields');
    revalidatePath('/apply');

    return ok({
      board: preset.board,
      fieldsAdded: added,
      fieldsUpdated: updated,
      sectionsAdded,
    });
  } catch (error) {
    return failed(error, { action: 'groupRefFor' });
  }
}

/** `column:phone` and `phone` both name the same built-in. */
function asColumnKey(key: string): string {
  if (key.startsWith('column:')) return key.slice('column:'.length);
  return key.includes(':') ? '' : key;
}

function slug(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
