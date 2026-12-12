import { flattenLayout, type ResolvedField, type ResolvedGroup } from '@/features/custom-fields/layout';
import { compactSpelling, erpSpelling } from '@/features/templates/variable-aliases';
import { COMMON_GROUP, type VariableEntry } from '@/features/templates/variables';
import type { TemplateStage } from '@/types/database';

/**
 * The admission designer's palette, built from the form the school arranged.
 *
 * ── What was wrong ──────────────────────────────────────────────────────────
 * `paletteFor` hands every designer the same list: `template_merge_fields`,
 * which is one flat per-school vocabulary of 211 tokens seeded identically
 * everywhere by 0363/0364. It is not filtered by kind, and an admission record
 * can answer 44 of those tokens. The other 169 are attendance, exam 1-6, fee
 * receipt, transfer certificate and staff fields.
 *
 * That is not merely clutter. An unanswered token becomes a TYPING BOX on the
 * preview (`fillablePreviewHtml`), so a design that reached for `{{exam_1_percent}}`
 * — which the panel offered, under a heading, beside the fields that do work —
 * asked the registrar to hand-key an exam percentage onto an enquiry form. The
 * palette was advertising 169 ways to produce a form nobody can fill in.
 *
 * The mirror failure ran alongside it: the fields a school INVENTED under
 * Settings → Custom fields are resolved at print time by `customFieldValues`
 * and appeared in no palette at all. The school's own "Aadhaar number" printed
 * perfectly if you happened to type `{{aadhaar_no}}` blind, and was findable
 * nowhere.
 *
 * ── The rule ────────────────────────────────────────────────────────────────
 * An admission form may print what the admission form asks.
 *
 * So the palette is built from `resolveLayout`, the same resolver the real form
 * renders from — the school's own sections, in the school's own order, under
 * the school's own labels, including every custom field. The chip list and the
 * answerable list become one list, which is the invariant this screen has never
 * had.
 *
 * ── Why the stage matters ───────────────────────────────────────────────────
 * `enquiry` and `application` are two different forms in the registry, with
 * different fields: the application adds the name parts, religion and blood
 * group that `confirm_admission()` needs. A design carries the stage it prints
 * at, so the palette is the layout for THAT stage. A design serving both gets
 * the union, and anything the enquiry form does not ask is chipped
 * "Application only" — because a token that prints on one of a school's two
 * forms and blanks on the other is exactly the thing a designer cannot see.
 */

/** The fields a design prints that no section of the form draws an input for. */
interface FixedEntry {
  token: string;
  label: string;
}

/**
 * The school's own details, pinned to the top of every palette in the product.
 *
 * Named `COMMON_GROUP` so `groupVariables` floats it, exactly as it does for
 * the letter and report card designers. A designer moving between the two
 * screens should not have to learn where the letterhead fields went.
 */
const SCHOOL_FIELDS: FixedEntry[] = [
  { token: 'school_name', label: 'School name' },
  { token: 'school_address', label: 'School address' },
  { token: 'school_phone', label: 'School phone' },
  { token: 'school_email', label: 'School email' },
  { token: 'school_board', label: 'Board' },
  { token: 'date', label: "Today's date" },
];

const RECORD_GROUP = 'The record itself';

/**
 * Facts the record carries that nobody types into a form.
 *
 * A reference number is minted, a session is chosen from a picker that writes
 * an id rather than a name, and an age is arithmetic on a date of birth. None
 * of them is a field on the form and every one of them belongs on the paper.
 */
const RECORD_FIELDS: FixedEntry[] = [
  { token: 'enquiry_no', label: 'Enquiry number' },
  { token: 'application_no', label: 'Application number' },
  { token: 'admission_no', label: 'Admission number' },
  { token: 'admission_date', label: 'Date of admission' },
  { token: 'academic_year', label: 'Admission session' },
  { token: 'age_as_on', label: 'Age in years' },
];

/**
 * Columns whose token is not their key.
 *
 * Only two, and both for the same reason: the column holds something a design
 * cannot print. `academic_session_id` is a uuid and the paper wants the year's
 * name; `status` is the pipeline's own word, moved by the stepper rather than
 * typed, and is not on the form at all.
 */
const COLUMN_TOKENS: Record<string, string | null> = {
  academic_session_id: 'academic_year',
  status: null,
};

/**
 * Tokens the 44-field literal map has always answered under a name that is not
 * the field's own key.
 *
 * These are NOT offered as chips — the chip is the field's real key, which is
 * what the form calls it and what the school will recognise. They exist so that
 * `checkTemplate` does not report a design drawn before this change as broken:
 * every admission design in the estate says `{{class}}`, and `{{class}}` still
 * prints. See `enquiryMergeValues`, which resolves both spellings.
 */
export const ADMISSION_LEGACY_TOKENS: string[] = [
  'class',
  'student_name',
  'parent_name',
  'previous_school',
  'passout_class',
  'passout_year',
  'board',
  'percentage',
  'occupation',
  'annual_income',
  'first_name',
  'middle_name',
  'last_name',
];

/**
 * The token a form field prints under.
 *
 * A detail key and a custom field key ARE their token — `enquiryMergeValues`
 * exposes the whole `details` bag and the whole `custom_fields` bag under their
 * own names, so there is nothing to translate. Only the two columns above
 * differ, and `null` means the field cannot be printed at all.
 */
export function tokenForAdmissionField(field: ResolvedField): string | null {
  if (field.source === 'column') {
    const mapped = COLUMN_TOKENS[field.key];
    return mapped === undefined ? field.key : mapped;
  }
  return field.key;
}

function entryOf(token: string, label: string, category: string, note?: string): VariableEntry {
  return {
    token,
    alias: compactSpelling(token),
    erp: erpSpelling(token),
    label,
    category,
    builtIn: false,
    note,
  };
}

/**
 * Everything an admission design of this stage can print.
 *
 * Ordered the way the form is: the school's sections in the school's order,
 * then the record's own numbers, then the letterhead — which `groupVariables`
 * lifts back to the top, because it is the one group every design uses.
 *
 * Deduplicated by token, first occurrence winning, so a field a school has
 * placed on the form beats the fixed entry of the same name. `first_name` is
 * the case that makes this matter: it is a detail field on the application
 * form and derived from the student's name on the enquiry form, and the
 * school's own label for it must survive.
 */
export function admissionPalette(
  stage: TemplateStage | null,
  enquiry: ResolvedGroup[],
  application: ResolvedGroup[],
): VariableEntry[] {
  const entries: VariableEntry[] = [];
  const seen = new Set<string>();

  const push = (entry: VariableEntry) => {
    if (seen.has(entry.token)) return;
    seen.add(entry.token);
    entries.push(entry);
  };

  /*
    Which layout, and what a field missing from the other one has to be told
    about. A design fixed to one stage has one form and no caveat; a design
    serving both prints against records at either step, so a field the enquiry
    form does not ask comes out blank on half of them.
  */
  const primary = stage === 'enquiry' ? enquiry : application;
  const enquiryTokens = new Set(
    flattenLayout(enquiry)
      .map(tokenForAdmissionField)
      .filter((token): token is string => token !== null),
  );

  for (const group of primary) {
    for (const field of group.fields) {
      const token = tokenForAdmissionField(field);
      if (!token) continue;
      const note =
        stage === 'both' && !enquiryTokens.has(token)
          ? 'Application only — blank on an enquiry-step record'
          : undefined;
      push(entryOf(token, field.label, group.title, note));
    }
  }

  for (const field of RECORD_FIELDS) push(entryOf(field.token, field.label, RECORD_GROUP));
  for (const field of SCHOOL_FIELDS) push(entryOf(field.token, field.label, COMMON_GROUP));

  return entries;
}

/* -------------------------------------------------------------------------- */
/* How a question is ASKED, when the record cannot answer it                   */
/* -------------------------------------------------------------------------- */

/**
 * The form's own shape for each token, for the boxes drawn on the preview.
 *
 * ── Why the print path needs the layout too ────────────────────────────────
 * A token the record cannot fill becomes a control on the preview
 * (`fillablePreviewHtml`), and every one of them used to be `<input
 * type="text">`. So a school that defined Category as a dropdown of four
 * values, and put it on its own admission form, was handed a blank box: the
 * answer that reached the paper was whatever was spelt that afternoon, against
 * a field whose entire purpose is that it has four values. The same blank box
 * asked for dates, which the record prints as `dd MMM yyyy` and a clerk types
 * however they like, so one form went out carrying two date formats.
 *
 * The school already answered "how is this asked" when it arranged the form.
 * This reads that answer rather than inventing a second one.
 *
 * Both stages are folded in, application last. They agree about every field
 * they share — the application form IS the enquiry form plus four sections —
 * and a design may be printed against a record at either step, so narrowing to
 * one would leave the other's fields shapeless.
 */
export interface AnswerShape {
  type: 'text' | 'multiline' | 'number' | 'date' | 'tel' | 'email' | 'select';
  /** The only accepted answers, for a `select`. Absent means anything. */
  options?: { label: string; value: string }[];
}

/**
 * A tick box is a dropdown of two, on paper.
 *
 * `boolean` is a switch on the screen and has no switch to be on a printed
 * form. `text()` in the merge engine already renders a stored boolean as
 * Yes/No, so these are the two spellings the record itself would print — a
 * third would put "Y" on a form beside a record that says "Yes".
 */
const YES_NO = [
  { label: 'Yes', value: 'Yes' },
  { label: 'No', value: 'No' },
];

function shapeOf(field: ResolvedField): AnswerShape {
  if (field.type === 'boolean') return { type: 'select', options: YES_NO };

  if (field.type === 'select') {
    /*
      A select with no options is not a dropdown, it is a box. `class_applied`
      and `academic_session_id` are typed `select` because the SCREEN fills
      them from the database — the registry carries no list for them, and
      offering an empty dropdown would be offering a control with no way to
      answer it.
    */
    const options = (field.options ?? []).map((option) => ({
      label: option.label,
      value: String(option.value),
    }));
    return options.length > 0 ? { type: 'select', options } : { type: 'text' };
  }

  return { type: field.type };
}

export function admissionAnswerShapes(...forms: ResolvedGroup[][]): Map<string, AnswerShape> {
  const shapes = new Map<string, AnswerShape>();

  for (const groups of forms) {
    for (const field of flattenLayout(groups)) {
      const token = tokenForAdmissionField(field);
      if (token) shapes.set(token, shapeOf(field));
    }
  }

  return shapes;
}
