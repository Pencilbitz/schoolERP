'use server';

import { failed, ok, type ActionResult } from '@/lib/actions/result';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { getResolvedLayout } from '@/features/custom-fields/queries';
import { flattenLayout } from '@/features/custom-fields/layout';
import { fieldKeyOf, isAlwaysQuickAdd, resolveQuickAddKeys } from '@/features/admission/quick-add';
import { ENQUIRY_SOURCES, GENDERS } from '@/features/admission/constants';
import { titleCase } from '@/lib/format';

/**
 * The short form, assembled from the enquiry form the school actually arranged.
 *
 * ── Why the fields are resolved here and not listed in the client ─────────
 * The school's choice is a list of `source:key` strings, and a string is not a
 * form. What each one MEANS — its label after the school renamed it, its type,
 * a custom field's options, whether it is mandatory — lives in the resolved
 * layout, and resolving that is a database read. Doing it here means the dialog
 * receives fields it can draw rather than keys it would have to interpret, and
 * means a field renamed under Form fields is renamed on the short form the
 * moment it is saved.
 *
 * ── Why a key with no field is dropped rather than reported ───────────────
 * A school can delete a custom field that the short form still names. That is
 * not an error to put in front of a clerk taking a telephone call — the form is
 * simply one question shorter, and the switch it came from no longer exists on
 * the settings screen either. `student_name` is added unconditionally for the
 * same reason it is locked everywhere else: there is no enquiry without it.
 */

/**
 * Option lists the registry does not carry.
 *
 * `source` and `gender` are `type: 'select'` in the registry with no options on
 * them — the long form supplies both from its own constants, as slots. The
 * layout therefore resolves them as selects with nothing to select, and the
 * short form drew "Nothing set up yet" over a list of six perfectly good
 * answers. Supplied here, from the same constants the long form uses, so the
 * two forms offer the same words.
 */
const COLUMN_OPTIONS: Record<string, { label: string; value: string }[]> = {
  source: ENQUIRY_SOURCES.map((value) => ({ label: titleCase(value), value })),
  gender: GENDERS.map((value) => ({ label: value, value })),
};

export interface QuickAddFormField {
  /** `source:key`, the identity the layout editor ticks. */
  uid: string;
  source: 'column' | 'detail' | 'custom';
  key: string;
  label: string;
  type: string;
  required: boolean;
  /** For `select` fields, including a school's own. */
  options: { label: string; value: string }[];
  /** A textarea rather than an input — an address, a note. */
  wide: boolean;
}

export interface QuickAddForm {
  fields: QuickAddFormField[];
  /** Class names as `admission_enquiries.class_applied` stores them: text. */
  classes: string[];
  sectionsByClass: Record<string, string[]>;
  /**
   * The years a record may be filed under, newest first.
   *
   * An id list rather than names, because `academic_session_id` is a foreign
   * key — the one field on this form whose value is not the words somebody
   * said.
   */
  sessions: { id: string; name: string }[];
  /**
   * The year the form opens on.
   *
   * The year currently on screen, because that is the one the pipeline behind
   * this dialog is filtering by: a record filed under any other year is saved
   * and then not in the list the clerk is looking at. They can still change it
   * — a school taking next year's admissions while this year runs does exactly
   * that — but the default should not make a record disappear.
   */
  defaultSessionId: string | null;
}

export async function quickAddForm(): Promise<ActionResult<QuickAddForm>> {
  try {
    await requirePage('admissions');
    const supabase = await createClient();

    const [{ data: settings }, layout, year] = await Promise.all([
      supabase.from('admission_settings').select('quick_add_fields').maybeSingle(),
      // The enquiry form as this school arranged it — its renames, its own
      // sections, its own questions.
      getResolvedLayout('enquiry'),
      getAcademicYear(),
    ]);

    const chosen = new Set(resolveQuickAddKeys(settings?.quick_add_fields));
    const byUid = new Map(flattenLayout(layout).map((field) => [fieldKeyOf(field), field]));

    const fields: QuickAddFormField[] = [];

    /** The order is the school's own arrangement, not the order it was ticked. */
    for (const [uid, field] of byUid) {
      const isName = field.source === 'column' && field.key === 'student_name';
      // The year, the class and the name are on every short form and carry no
      // switch — see `QUICK_ADD_ALWAYS`.
      if (!isAlwaysQuickAdd(uid) && !chosen.has(uid)) continue;
      // A field the school has hidden from the enquiry form cannot be on the
      // short version of it. The editor drops the tick when Visible goes off,
      // but a layout changed by any other route must not reintroduce it.
      fields.push({
        uid,
        source: field.source,
        key: field.key,
        label: field.label,
        type: field.type,
        // The name is required by `enquirySchema` whatever the layout says, and
        // the long form marks it so for the same reason.
        required: isName || field.required,
        options:
          field.options ??
          field.definition?.options?.map((value) => ({ label: value, value })) ??
          (field.source === 'column' ? (COLUMN_OPTIONS[field.key] ?? []) : []),
        wide: field.wide === true || field.type === 'multiline',
      });
    }

    /* ---- The two dropdowns that read live data ---------------------------- */

    // Newest first, the order the long form's picker offers them in. Every year
    // the school has, not only the one that is open for admissions: a walk-in
    // asking about the year already running is an enquiry like any other.
    const sessions = year.years.map((row) => ({ id: row.id, name: row.name }));

    const sessionId = year.selected?.id ?? null;
    if (!sessionId) {
      return ok({ fields, classes: [], sectionsByClass: {}, sessions, defaultSessionId: null });
    }

    const { data: classes } = await supabase
      .from('classes')
      .select('id, name')
      .eq('academic_session_id', sessionId)
      .order('sort_order')
      .order('name');

    const ids = (classes ?? []).map((row) => row.id);
    const { data: sections } = ids.length
      ? await supabase.from('sections').select('name, class_id').in('class_id', ids).order('name')
      : { data: [] };

    // Keyed by NAME, because the form posts the class as the text a parent
    // said — the same thing the long form does. Keying by id here would mean
    // the dialog holding a second identifier it never sends.
    const nameById = new Map((classes ?? []).map((row) => [row.id, row.name]));
    const sectionsByClass: Record<string, string[]> = {};
    for (const row of sections ?? []) {
      const className = nameById.get(row.class_id);
      if (!className) continue;
      sectionsByClass[className] = [...(sectionsByClass[className] ?? []), row.name];
    }

    return ok({
      fields,
      classes: (classes ?? []).map((row) => row.name),
      sectionsByClass,
      sessions,
      defaultSessionId: sessionId,
    });
  } catch (error) {
    return failed(error, { action: 'ids' });
  }
}
