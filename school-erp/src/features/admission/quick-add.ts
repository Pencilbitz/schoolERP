import { z } from 'zod';

import { LOCKED_FIELDS } from '@/features/custom-fields/registry';

/**
 * Which of the enquiry form's fields the counter's short form asks for.
 *
 * A PLAIN module: the layout editor that ticks the fields, the dialog that
 * draws them and the action that saves the choice all read this, and only a
 * module importing nothing from either side can be shared by all three.
 *
 * ── Why this is a flag on the form's own fields, not a list of its own ────
 * It started as a fixed catalogue of twelve columns kept in this file, chosen
 * on a card in Admission setup. Two things were wrong with that, and both were
 * the same thing.
 *
 * A school's enquiry form is not twelve columns. It is whatever that school
 * arranged under Settings → Form fields — its renamed labels, its own sections,
 * and its own custom questions, which is the entire point of that screen. A
 * separate catalogue could never offer a custom field, so the one question a
 * school actually invented for first contact was the one question quick add
 * could not ask.
 *
 * And it put the same decision in two places. "Which fields does the enquiry
 * form have" was answered on one screen and "which of them are quick" on
 * another, so a field added on the first simply did not exist on the second
 * until somebody thought to go and look.
 *
 * So the choice lives beside Visible and Mandatory, on the row for the field it
 * is about. A field added to the enquiry form appears there the moment it
 * exists, with a switch already next to it.
 *
 * ── Why the key is `source:key` ──────────────────────────────────────────
 * The same identity the layout editor uses for a row, and it has to be: `phone`
 * is a column and `father_mobile` is a key inside the `details` bag, and the
 * two namespaces can collide. `custom:blood_group` names a school's own field
 * by its stable key rather than by the id, so exporting a school's setup and
 * importing it elsewhere carries the choice with it.
 */

/**
 * Always on the form, and not a choice.
 *
 * The enquiry form's LOCKED fields, and for the reason they are locked there:
 * they are what makes the record a record. `student_name` is NOT NULL and
 * `enquirySchema` wants two characters of it; `class_applied` is the seat being
 * asked about; `academic_session_id` is the year the whole thing is filed
 * under. A switch that cannot be switched off is a control that lies about what
 * it does, so these three carry no switch — the layout editor already locks
 * their Visible toggle, and this is that same fact carried onto the short form.
 *
 * The admission session is the one that had to be added rather than assumed.
 * `admission_enquiries.academic_session_id` is nullable with no default and the
 * pipeline filters on it, so a short form that did not ask produced records
 * that were saved, numbered and then invisible on the screen the clerk was
 * looking at. `createEnquiry` now fills the gap server-side as a backstop, but
 * a form that takes an enquiry for next year should SAY which year it means.
 *
 * Derived from `LOCKED_FIELDS` rather than listed again, so a field locked on
 * the enquiry form cannot become one the short version quietly omits.
 */
export const QUICK_ADD_ALWAYS: readonly string[] = LOCKED_FIELDS.enquiry.map(
  (key) => `column:${key}`,
);

/** Whether a row's identity is one of the three above. */
export function isAlwaysQuickAdd(uid: string): boolean {
  return QUICK_ADD_ALWAYS.includes(uid);
}

/** The two fields that make a record followable-up. See `hasContactField`. */
export const QUICK_ADD_CONTACT_KEYS = ['column:phone', 'column:email'];

/**
 * What a school gets before it has ticked anything.
 *
 * Read WITH `QUICK_ADD_ALWAYS`, not instead of it: the short form a school gets
 * out of the box is the year, the class, the child's name and a number to ring
 * back on — the four an office writes on a pad while the telephone is still at
 * their ear. Three of those four are always there, so the only thing left to
 * default is the number.
 *
 * The date of birth is the fifth, and the only one added since. It is
 * mandatory on the enquiry form by default (see `FORM_DEFAULTS`), and a short
 * form that leaves out a mandatory field is a short form whose every save is
 * refused — `createEnquiry` applies the school's own required list whatever
 * route the record came in by. A school that makes the date optional can take
 * it off the short form too; the two switches sit on the same row.
 *
 * Everything else the enquiry form asks — the parent's name, the source, the
 * school's own questions — is one switch away under Settings → Form fields,
 * and off until somebody decides they want it. A short form is only short
 * because of what it leaves out; defaulting more of it on is a decision taken
 * away from the school that has to type it in.
 *
 * Applied when the stored list is empty, which is the sentinel 0246 defines for
 * "this school has not decided" — so quick add works on the day it ships,
 * everywhere, without a migration writing an opinion into every school's row.
 */
export const DEFAULT_QUICK_ADD_KEYS = ['column:phone', 'column:dob'];

/** The row identity the layout editor and this module both use. */
export function fieldKeyOf(field: { source: string; key: string }): string {
  return `${field.source}:${field.key}`;
}

/**
 * At least one way to reach the family.
 *
 * `enquiryFormSchema` refuses a record with neither a phone nor an email — "an
 * enquiry with neither cannot be followed up by anyone" — so a short form
 * offering neither could not save anything it collected. Stated here so the
 * editor can refuse the choice at the moment it is made, rather than letting a
 * school discover it from a clerk who cannot save.
 */
export function hasContactField(keys: readonly string[]): boolean {
  return keys.some((key) => QUICK_ADD_CONTACT_KEYS.includes(key));
}

/**
 * The stored value, made safe to build a form from.
 *
 * Defensive on purpose: this reads a jsonb column whose contents include lists
 * written by older releases and fields deleted since. A form that quietly drops
 * a field it no longer understands is recoverable; a settings screen that
 * throws is not.
 *
 * Nothing here checks that a key still names a live field — only the resolved
 * layout knows that, and it does the filtering when it draws. This is shape,
 * not existence.
 */
export function resolveQuickAddKeys(stored: unknown): string[] {
  if (!Array.isArray(stored) || stored.length === 0) return DEFAULT_QUICK_ADD_KEYS;

  const seen = new Set<string>();
  for (const entry of stored) {
    // `{key, required}` objects are what 0246 shipped for the fortnight this
    // was a catalogue of its own. Read for the key and nothing else — required
    // is now the layout's own Mandatory switch, one screen and one concept.
    const key =
      typeof entry === 'string'
        ? entry
        : entry && typeof entry === 'object' && typeof (entry as { key?: unknown }).key === 'string'
          ? (entry as { key: string }).key
          : null;
    if (!key) continue;
    // A bare column name from the very first shape, before keys were prefixed.
    seen.add(key.includes(':') ? key : `column:${key}`);
  }

  const keys = [...seen];
  return keys.length > 0 ? keys : DEFAULT_QUICK_ADD_KEYS;
}

/**
 * What the layout editor posts alongside the form it is saving.
 *
 * The contact rule is enforced HERE rather than only in the action, so the
 * editor can refuse with the same predicate the server will use. One rule, one
 * place, and the screen cannot promise something the save then rejects.
 */
export const quickAddFieldsSchema = z.object({
  fields: z
    .array(z.string().trim().min(1).max(120))
    .max(60)
    .refine(hasContactField, {
      message:
        'Tick the mobile number or the email for Quick add. An enquiry with no way to reach the family cannot be saved.',
    }),
});

export type QuickAddFieldsInput = z.input<typeof quickAddFieldsSchema>;
