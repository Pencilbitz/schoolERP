import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { resolveLayout } from '@/features/custom-fields/layout';
import { recordGroups, type OverviewGroup } from '@/features/students/overview-shape';
import { requireParentPage } from '@/lib/auth/parent-session';
import { createAdminClient } from '@/lib/supabase/server';
import type { FormLayout, LayoutCustom, LayoutGroup, LayoutBuiltin } from '@/types/database';

/**
 * A child's record for the family, arranged the way THEIR school arranged it.
 *
 * ── Why the school's layout and not a fixed list ────────────────────────────
 * Every school shapes its own student record under Settings → Form fields →
 * Student record: which fields it asks, under which headings, in what order,
 * under what names, plus custom fields of its own. The parent profile used to
 * print a dozen hard-coded facts, so a school that records a house, a bus pass
 * number or an Aadhaar of its own showed families none of it, and a field the
 * school had switched off still printed as "—". This walks the same resolved
 * layout the staff record (`recordGroups`) does, so the family sees exactly
 * the record the office keeps — minus the handful of office-only keys below.
 *
 * ── Why the admin client ───────────────────────────────────────────────────
 * The layout tables sit behind the `settings` grant, which no guardian holds,
 * and `form_layout()` is invoker-rights with no school argument. So the reads
 * are elevated — but only after `requireParentPage` has proved the caller is a
 * guardian, only for a child on THEIR login, and every read is pinned to the
 * session's own `school_id` by hand, because the service role has no RLS to
 * do it.
 *
 * Shared by `/parent/profile` and `/api/mobile/parent/profile`, so the browser
 * and the app cannot disagree about what the school holds.
 */

/**
 * Office plumbing, not facts about the child: machine codes, the fee price
 * list, the record's own active/inactive flag. A family has nothing to check
 * them against, and a fee category printed on a profile invites a call about
 * concessions the office would rather have at the counter.
 */
const OFFICE_ONLY_KEYS = new Set([
  'status',
  'fee_category_id',
  'rfid_number',
  'attendance_code',
  'transport_attendance_code',
  'serial_number',
]);

export interface ChildProfile {
  /** The school's sections, in its order; only fields with a value on file. */
  groups: OverviewGroup[];
  /** How many fields the school asks that are still blank for this child. */
  blankCount: number;
}

export async function loadMyChildsProfile(studentId: string): Promise<ChildProfile | null> {
  const session = await requireParentPage('parent_profile');
  if (!session.children.some((child) => child.id === studentId)) return null;

  const schoolId = session.schoolId;
  const admin = createAdminClient();
  /* `field_groups` and `form_field_settings` are absent from the generated
     `Database` type — everything else reads them through `form_layout()` — so
     those two selects go through an untyped view of the same client. */
  const untyped = admin as unknown as SupabaseClient;

  const [student, groups, builtins, placements] = await Promise.all([
    admin.from('students').select('*').eq('id', studentId).eq('school_id', schoolId).maybeSingle(),
    untyped
      .from('field_groups')
      .select('id, form_key, title, description, system_key, sort_order, portal_stage')
      .eq('school_id', schoolId)
      .eq('form_key', 'student'),
    untyped
      .from('form_field_settings')
      .select('form_key, source, field_key, is_visible, is_required, label_override, sort_order, group_id')
      .eq('school_id', schoolId)
      .eq('form_key', 'student'),
    admin
      .from('custom_field_placements')
      .select(
        'is_visible, is_required, sort_order, group_id, custom_field_definitions!inner(id, field_key, label, field_type, options, help_text, stakeholders, is_active)',
      )
      .eq('school_id', schoolId)
      .eq('form_key', 'student')
      .eq('custom_field_definitions.is_active', true),
  ]);

  const row = student.data as Record<string, unknown> | null;
  if (!row) return null;

  const custom: LayoutCustom[] = (placements.data ?? []).flatMap((placement) => {
    const definition = (placement as { custom_field_definitions: unknown })
      .custom_field_definitions as Omit<LayoutCustom, 'is_required' | 'is_visible' | 'sort_order' | 'group_id'> | null;
    if (!definition) return [];
    return [
      {
        id: definition.id,
        field_key: definition.field_key,
        label: definition.label,
        field_type: definition.field_type,
        options: definition.options ?? [],
        help_text: definition.help_text,
        stakeholders: definition.stakeholders,
        is_required: placement.is_required,
        is_visible: placement.is_visible,
        sort_order: placement.sort_order,
        group_id: placement.group_id,
      },
    ];
  });

  /* A failed layout read degrades to the shipped arrangement, as
     `getResolvedLayout` does for staff: the school's overrides are lost for this
     render, never the record itself. */
  const layout: FormLayout = {
    groups: (groups.data ?? []) as LayoutGroup[],
    builtins: (builtins.data ?? []) as LayoutBuiltin[],
    custom,
  };

  const sessionId = row.academic_session_id as string | null;
  const { data: year } = sessionId
    ? await admin
        .from('academic_sessions')
        .select('name')
        .eq('id', sessionId)
        .eq('school_id', schoolId)
        .maybeSingle()
    : { data: null };

  const resolved = resolveLayout('student', layout).map((group) => ({
    ...group,
    fields: group.fields.filter(
      (field) => !(field.source !== 'custom' && OFFICE_ONLY_KEYS.has(field.key)),
    ),
  }));

  const all = recordGroups(resolved, row, {
    academic_session_id: year?.name ?? null,
  });

  let blankCount = 0;
  const filled = all
    .map((group) => {
      const fields = group.fields.filter((field) => {
        if (field.value === null) blankCount += 1;
        return field.value !== null;
      });
      return { title: group.title, fields };
    })
    // A heading over nothing reads as a section that failed to load.
    .filter((group) => group.fields.length > 0);

  return { groups: filled, blankCount };
}
