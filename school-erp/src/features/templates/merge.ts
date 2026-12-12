import { amountInWords, ageInYears, formatDate, fullName } from '@/lib/format';
import { renderDirectivesWithScope } from '@/features/templates/directives';
import { escapeMergeValue as escapeHtml } from '@/features/templates/escape';
import { ruleFor, type FillRules } from '@/features/templates/fill-rules';
import {
  applyFormat,
  colourApplies,
  formatAt,
  formatRanges,
  safeColour,
} from '@/features/templates/formatting';
import { withCompactAliases } from '@/features/templates/variable-aliases';
import type {
  AdmissionEnquiryRow,
  CustomFieldValues,
  DetailsBag,
  FeeReceiptRow,
  Json,
  SchoolRow,
  StaffRow,
  StudentRow,
  TemplateKind,
  TemplateMergeFieldRow,
} from '@/types/database';

/**
 * Merge-token resolution for printed documents.
 *
 * A template holds `{{token}}` placeholders. At print time we build a flat
 * `token -> value` map from the record and substitute. Tokens with no value
 * resolve to an empty string so a half-filled record still prints cleanly.
 */

function text(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

function fromDetails(details: DetailsBag, key: string): string {
  return text(details[key] as Json | undefined);
}

/** An ISO date as stored by a `date` custom field, and nothing else. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The fields a school invented, as tokens a design can print.
 *
 * ── Why these were invisible ───────────────────────────────────────────────
 * A school adds "Aadhaar number", "APAAR / PEN", "Transfer certificate number",
 * "Has a sibling here" under Settings → Custom fields, the admission form asks
 * for them, the office fills them in — and the answers land in
 * `admission_enquiries.custom_fields`, which no merge map read. So a design
 * carrying `$!{aadhaar_no}` printed a blank line, and the preview drew a TYPING
 * BOX on it: the clerk was asked to key in, by hand, onto a piece of paper, a
 * value the record was already holding. That is the re-typing the whole typed-
 * answers feature exists to end, arriving through a different door.
 *
 * Worse where the names overlap. `father_name`, `mother_name`, `category`,
 * `religion`, `nationality`, `blood_group` all exist BOTH as a fixed key read
 * from the `details` bag and as a field a school created — and the current
 * admission form writes the school's one. A record with a father's name in
 * `custom_fields` and an empty `details` printed no father at all.
 *
 * ── Why they fill rather than overwrite ────────────────────────────────────
 * The caller folds these in with `withTyped`, which fills EMPTY tokens only,
 * so a real column always wins. A school that keyed a father's name into both
 * places has two answers and only one of them is the one the register, the
 * receipt and the child's file agree with.
 *
 * Note it is `withTyped` and not a spread underneath the literal. Those look
 * equivalent and are not: a fixed key whose bag lookup came back `''` is still
 * a value and still overwrites, which is how the first attempt at this went on
 * printing a blank father for a record that had one.
 *
 * ── What is not done here ──────────────────────────────────────────────────
 * Labels and types. The definitions live in `custom_field_definitions` and this
 * function has only the values, so a `date` is recognised by its shape and a
 * boolean by its type. Loading the definitions would put a query behind every
 * merge — including a bulk run of two hundred — to improve a label that the
 * designer's own field palette already shows correctly.
 */
function customFieldValues(fields: CustomFieldValues | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fields) return out;

  for (const [key, value] of Object.entries(fields)) {
    if (value === null || value === undefined) continue;
    const token = key.toLowerCase();
    // `text()` already renders a boolean as Yes/No, which is what a `boolean`
    // custom field means on paper — a tick box printed as `true` is nobody's
    // idea of a form.
    out[token] = typeof value === 'string' && ISO_DATE.test(value) ? formatDate(value) : text(value);
  }

  return out;
}

/**
 * The whole `details` bag, each key as a token of its own name.
 *
 * ── Why every key, rather than a chosen list ────────────────────────────────
 * The literal map below names about forty tokens, and four of them RENAME the
 * detail key they read: `prev_school_name` prints as `previous_school`,
 * `prev_passing_class` as `passout_class`, `father_occupation` as
 * `occupation`, `father_income` as `annual_income`. Everything else in the bag
 * — sixty-odd fields the school arranged onto its own admission form, from the
 * father's organisation to the guardian's PIN code — had no token at all.
 *
 * So the designer's palette and the print engine disagreed in both directions.
 * The palette offered `guardian_name`, `mobile`, `father_mobile`, `aadhaar_no`
 * and `roll_no` to every school in the estate — 0364 seeds them — and this
 * function answered none of them, because the literal map never read the bag
 * they live in. Those five printed blank on every admission form ever designed,
 * and on the preview each one drew a typing box asking a clerk to key in, by
 * hand, a number the record was already holding.
 *
 * A detail key is a stable, lowercase, snake_case name the school chose on the
 * form. It is already a perfectly good token, and making it one is what lets
 * the palette be built from the form itself — see `admission-palette.ts`.
 *
 * ── Empty values are skipped, deliberately ─────────────────────────────────
 * The caller folds these in with `withTyped`, which fills EMPTY tokens only.
 * An empty string IS a value to that rule, so a blank detail would overwrite
 * nothing but would block the custom field of the same name from filling it —
 * the exact trap the note on `enquiryMergeValues` describes, one layer down.
 */
function detailTokens(details: DetailsBag): Record<string, string> {
  const out: Record<string, string> = {};

  for (const [key, value] of Object.entries(details ?? {})) {
    const rendered = text(value as Json | undefined);
    if (!rendered) continue;
    out[key.toLowerCase()] = ISO_DATE.test(rendered) ? formatDate(rendered) : rendered;
  }

  return out;
}

/** Values available when printing an admission enquiry / application form. */
export function enquiryMergeValues(
  enquiry: AdmissionEnquiryRow,
  school: Pick<SchoolRow, 'name' | 'address' | 'phone' | 'email' | 'board'>,
  options: { today?: string; sessionName?: string | null } = {},
): Record<string, string> {
  const details = enquiry.details;
  const today = options.today ?? formatDate(new Date().toISOString().slice(0, 10));

  /*
   * The record's own answers, then the school's invented fields folded into
   * whatever is still blank.
   *
   * `withTyped` rather than a spread, and the difference is the whole bug it
   * fixes. Spreading the custom fields underneath looks equivalent and is not:
   * `father_name: fromDetails(details, 'father_name')` evaluates to `''` when
   * the details bag is empty, and `''` is a value — it overwrites. A record
   * holding "Ramesh Kumar" in `custom_fields` and nothing in `details` went on
   * printing a blank father, which is exactly the case this was written for.
   *
   * `withTyped` fills EMPTY tokens only, so a real column still always wins.
   */
  const named: Record<string, string> = {
    // Identity
    student_name: text(enquiry.student_name),
    first_name: fromDetails(details, 'first_name') || enquiry.student_name.split(' ')[0],
    middle_name: fromDetails(details, 'middle_name'),
    last_name: fromDetails(details, 'last_name'),
    dob: formatDate(enquiry.dob),
    age_as_on: text(ageInYears(enquiry.dob) ?? ''),
    gender: text(enquiry.gender),
    birth_place: fromDetails(details, 'birth_place'),
    nationality: fromDetails(details, 'nationality'),
    religion: fromDetails(details, 'religion'),
    caste: fromDetails(details, 'caste'),
    category: fromDetails(details, 'category'),
    blood_group: fromDetails(details, 'blood_group'),
    identification_marks: fromDetails(details, 'identification_marks'),
    mother_tongue: fromDetails(details, 'mother_tongue'),

    // Enrolment
    class: text(enquiry.class_applied),
    /*
      The column's own key, beside the word the literal map has always used.
      One value, two spellings — the palette offers `class_applied`, because
      that is what the form calls the field and what a school will recognise,
      and `{{class}}` goes on resolving for every design already drawn.
    */
    class_applied: text(enquiry.class_applied),
    section: text(enquiry.section),
    admission_no: text(enquiry.admission_no),
    admission_date: formatDate(enquiry.date_of_admission),
    enquiry_no: text(enquiry.enquiry_no),
    application_no: text(enquiry.application_no),
    academic_year: text(options.sessionName),

    // Contacts
    parent_name: text(enquiry.parent_name),
    father_name: fromDetails(details, 'father_name'),
    mother_name: fromDetails(details, 'mother_name'),
    phone: text(enquiry.phone),
    email: text(enquiry.email),
    address: text(enquiry.address) || fromDetails(details, 'addr_line1'),
    occupation: fromDetails(details, 'father_occupation'),
    annual_income: fromDetails(details, 'father_income'),

    /*
      The three the office works the record with. On the form — the registry
      files them under "Source & follow-up" — and until now answered by
      nothing, so a school that put "how did you hear about us" on its own
      printed form got a box asking the registrar to re-type it.
    */
    source: text(enquiry.source),
    /*
      Empty rather than `formatDate`'s em dash when there is no date. An em
      dash is a VALUE — it would print a dash on the paper and, worse, count as
      answered, so the preview would not offer a box to write the date in.
    */
    follow_up_date: enquiry.follow_up_date ? formatDate(enquiry.follow_up_date) : '',
    notes: text(enquiry.notes),

    // Previous school
    previous_school: text(enquiry.previous_school) || fromDetails(details, 'prev_school_name'),
    passout_class: fromDetails(details, 'prev_passing_class'),
    board: fromDetails(details, 'prev_board'),
    percentage: fromDetails(details, 'prev_percentage'),
    passout_year: fromDetails(details, 'prev_year'),

    // School
    school_name: text(school.name),
    school_address: text(school.address),
    school_phone: text(school.phone),
    school_email: text(school.email),
    school_board: text(school.board),
    date: today,
  };

  /*
    Three layers, and the order is the precedence the rest of the product
    already follows (see `SUPERSEDED_DETAILS`): a real column beats the
    `details` bag, and the bag beats a field the school invented under the same
    name. Each fills only what the layer above left empty.
  */
  return withTyped(
    withTyped(named, detailTokens(details)),
    customFieldValues(enquiry.custom_fields),
  );
}

/** Values available when printing a student letter (TC, bonafide, …). */
export function studentMergeValues(
  student: StudentRow,
  school: Pick<SchoolRow, 'name' | 'address' | 'phone' | 'email' | 'board'>,
  options: { today?: string; letterNo?: string | null; sessionName?: string | null } = {},
): Record<string, string> {
  const details = student.details;
  const today = options.today ?? formatDate(new Date().toISOString().slice(0, 10));

  return {
    student_name: fullName(student.first_name, student.last_name),
    first_name: text(student.first_name),
    middle_name: fromDetails(details, 'middle_name'),
    last_name: text(student.last_name),
    dob: formatDate(student.dob),
    age_as_on: text(ageInYears(student.dob) ?? ''),
    gender: text(student.gender),
    birth_place: fromDetails(details, 'birth_place'),
    nationality: fromDetails(details, 'nationality'),
    religion: text(student.religion),
    caste: fromDetails(details, 'caste'),
    category: fromDetails(details, 'category'),
    blood_group: text(student.blood_group),
    identification_marks: fromDetails(details, 'identification_marks'),
    mother_tongue: fromDetails(details, 'mother_tongue'),

    class: text(student.class_name),
    section: text(student.section),
    admission_no: text(student.admission_no),
    admission_date: formatDate(student.date_of_admission),
    academic_year: text(options.sessionName),
    letter_no: text(options.letterNo),

    parent_name: text(student.guardian_name),
    father_name: text(student.father_name),
    mother_name: text(student.mother_name),
    phone: text(student.phone ?? student.guardian_phone),
    email: text(student.email),
    address: fromDetails(details, 'addr_line1'),
    occupation: fromDetails(details, 'father_occupation'),
    annual_income: fromDetails(details, 'father_income'),

    previous_school: fromDetails(details, 'prev_school_name'),
    board: fromDetails(details, 'prev_board'),
    percentage: fromDetails(details, 'prev_percentage'),

    school_name: text(school.name),
    school_address: text(school.address),
    school_phone: text(school.phone),
    school_email: text(school.email),
    school_board: text(school.board),
    date: today,
  };
}

/**
 * Values available when printing a staff letter — experience, salary, relieving.
 *
 * Deliberately NOT a superset of the student map with the names changed. A
 * school's experience certificate asks for a designation and a date of joining;
 * a bonafide asks for a class and a father's name. Sharing one map would give
 * every staff design a `{{class}}` that always prints blank, and every letter
 * designer a list of tokens most of which do not apply to what they are
 * writing.
 */
export function staffMergeValues(
  staff: StaffRow,
  school: Pick<SchoolRow, 'name' | 'address' | 'phone' | 'email' | 'board'>,
  options: { today?: string; letterNo?: string | null; sessionName?: string | null } = {},
): Record<string, string> {
  const details = staff.details;
  const today = options.today ?? formatDate(new Date().toISOString().slice(0, 10));

  return {
    staff_name: fullName(staff.first_name, staff.last_name),
    // `{{student_name}}` has no business on a staff letter, but a school that
    // copies a design across will have typed it. It resolves to the same person
    // rather than printing a raw token on a signed certificate.
    student_name: fullName(staff.first_name, staff.last_name),
    first_name: text(staff.first_name),
    last_name: text(staff.last_name),
    employee_no: text(staff.employee_no),
    designation: text(staff.designation),
    department: text(staff.department),
    date_of_joining: formatDate(staff.date_of_joining),
    dob: formatDate(staff.dob),
    age_as_on: text(ageInYears(staff.dob) ?? ''),
    gender: text(staff.gender),
    phone: text(staff.phone),
    email: text(staff.email),

    father_name: fromDetails(details, 'father_name'),
    address: fromDetails(details, 'addr_line1'),
    qualification: fromDetails(details, 'qualification'),
    experience: fromDetails(details, 'experience'),
    blood_group: fromDetails(details, 'blood_group'),
    nationality: fromDetails(details, 'nationality'),
    marital_status: fromDetails(details, 'marital_status'),
    emergency_contact: fromDetails(details, 'emergency_contact'),

    academic_year: text(options.sessionName),
    letter_no: text(options.letterNo),

    school_name: text(school.name),
    school_address: text(school.address),
    school_phone: text(school.phone),
    school_email: text(school.email),
    school_board: text(school.board),
    date: today,
  };
}

/** Enquiry values plus the receipt-specific tokens. */
export function receiptMergeValues(
  enquiry: AdmissionEnquiryRow,
  receipt: FeeReceiptRow,
  school: Pick<SchoolRow, 'name' | 'address' | 'phone' | 'email' | 'board'>,
  options: { sessionName?: string | null } = {},
): Record<string, string> {
  const amount = Number(receipt.amount);
  return {
    ...enquiryMergeValues(enquiry, school, options),
    receipt_no: text(receipt.receipt_no),
    fee_amount: amount.toFixed(2),
    amount_words: amountInWords(amount),
    payment_mode: receipt.payment_mode.charAt(0).toUpperCase() + receipt.payment_mode.slice(1),
    payment_date: formatDate(receipt.created_at.slice(0, 10)),
    fee_for: receipt.fee_for,
  };
}

/* -------------------------------------------------------------------------- */
/* Repeating rows                                                             */
/* -------------------------------------------------------------------------- */

/**
 * A table row that repeats once per fee line.
 *
 * ── The problem ─────────────────────────────────────────────────────────────
 * A receipt's particulars table has one row per thing paid for, and how many
 * that is is not known until the receipt exists. Substitution alone cannot
 * express that, which is why every starter design shipped with a ruled, empty
 * table and a caption apologising for it.
 *
 * ── Why not `{{#each}}` … `{{/each}}` ───────────────────────────────────────
 * The usual answer is a block token: an opening marker, the repeated content,
 * a closing marker. It cannot survive this editor. CKEditor owns the table
 * structure — the author writes markers into CELLS, and the editor is free to
 * move, split, merge and re-wrap those cells; a paste, an undo, or dragging a
 * column can leave an opener in one row and its closer three rows down, or
 * inside a `<p>` the author cannot see. A template that renders correctly on
 * Tuesday and drops half a receipt on Wednesday is worse than one that never
 * repeated at all.
 *
 * ── The rule instead ────────────────────────────────────────────────────────
 * Any `<tr>` that mentions a `{{line_…}}` token is the repeating row. There is
 * nothing to open, nothing to close and nothing to keep in step: the author
 * designs ONE row the way they want every row to look, and it becomes as many
 * rows as the receipt has lines. Dragging it elsewhere still works, because the
 * rule travels inside the row.
 *
 * With no lines the row is removed rather than printed blank — the print path
 * makes sure there is always at least one, so an empty particulars table means
 * a bug rather than a receipt.
 */
const TABLE_ROW = /<tr\b[^>]*>[\s\S]*?<\/tr>/gi;

/**
 * A repeating group: every row mentioning `{{<prefix>_…}}` repeats over it.
 *
 * `line_` was the only one for three years, and one prefix is one cardinality:
 * a report card's subjects. A card that also charts the child term by term
 * needs a SECOND list of a different length in the same document — three terms
 * beside seven subjects — and there is no way to say that with one array.
 *
 * So the rule generalises rather than doubles: a group is a prefix and its
 * rows, `line` is the group every existing document already uses, and a
 * template that mentions no other prefix renders byte-for-byte as before.
 */
export type RowGroups = Record<string, Record<string, string>[]>;

/**
 * A token of this group, in EITHER spelling.
 *
 * The row rule was written when `{{…}}` was the only one there was. A design
 * written in Card Codes says `$!line_particular`, and a rule that only saw
 * braces would look at that row, find no group token in it, and print ONE
 * line on a receipt that settles nine — silently, and only on the designs a
 * school had converted.
 */
const groupToken = (prefix: string) =>
  new RegExp(
    `\\{\\{\\s*(${prefix}_[a-z0-9_]*)\\s*\\}\\}|\\$!\\{?(${prefix}_[a-z0-9_]*)\\}?`,
    'gi',
  );

function expandRows(html: string, groups: RowGroups): string {
  const patterns = Object.entries(groups).map(
    ([prefix, rows]) => [groupToken(prefix), rows] as const,
  );

  return html.replace(TABLE_ROW, (row) => {
    for (const [token, rows] of patterns) {
      token.lastIndex = 0;
      if (!token.test(row)) continue;
      // A row mentioning a group with nothing in it is removed rather than
      // printed blank — an empty ruled row is a bug that looks like a design.
      if (rows.length === 0) return '';

      return rows
        .map((values) =>
          row.replace(token, (match, braced: string | undefined, bang: string | undefined) => {
            const name = braced ?? bang ?? '';
            const value = values[name.toLowerCase()];
            /*
              An unknown token is left as written in the braced spelling and
              blanked in the Card Code one — each keeps the behaviour its own
              sigil promises, rather than the row rule inventing a third.
            */
            if (value !== undefined) return escapeHtml(value);
            return braced !== undefined ? match : '';
          }),
        )
        .join('');
    }
    return row;
  });
}

/** The attribute a row carries to say "drop me when there is nothing in me". */
export const HIDE_IF_EMPTY = 'data-hide-if-empty';

/**
 * Rows that turned out to have nothing to say.
 *
 * ── The problem this solves ───────────────────────────────────────────────
 * A repeating row disappears on its own: `expandRows` deletes a `<tr>` whose
 * group is empty. A FIXED row cannot. A card laid out with ten subject slots
 * and printed for a class that teaches six ruled four empty rows down the
 * page — and the same for an assessment column in a term nobody has sat yet.
 * Every ERP report card solves this; the templates schools arrive with do it
 * with `#if(!$s7)hide#end` on the row.
 *
 * ── Why an attribute and not a directive ──────────────────────────────────
 * A directive means a template language: parsing, nesting, an evaluation order
 * and a way to write an infinite loop into a report card. An attribute is
 * inert, survives the sanitiser, is invisible in a WYSIWYG editor, and says
 * exactly one thing. It also composes with everything already here — the row
 * is still an ordinary `<tr>` to `expandRows` and to the browser.
 *
 * Names one or more tokens, space separated. The row goes when EVERY one of
 * them is empty, so `data-hide-if-empty="subject_7_name subject_7_marks"`
 * keeps a row that has a name but no mark yet — which is a subject still being
 * marked, not a subject the class does not take.
 */
function dropEmptyRows(html: string, values: Record<string, string>): string {
  if (!html.includes(HIDE_IF_EMPTY)) return html;

  return html.replace(TABLE_ROW, (row) => {
    const named = new RegExp(`${HIDE_IF_EMPTY}=["']([^"']+)["']`, 'i').exec(row);
    if (!named) return row;

    const tokens = named[1].split(/\s+/).filter(Boolean);
    const allEmpty = tokens.every((token) => {
      const value = values[token.toLowerCase()];
      return value === undefined || value.trim() === '';
    });

    return allEmpty ? '' : row;
  });
}

/**
 * Replace every `{{token}}` in the template.
 *
 * Unknown tokens are left in place so a designer can see which placeholder did
 * not resolve rather than silently losing it.
 *
 * `lines` expands the repeating row first, so a line's own values are in place
 * before the document-wide pass runs over what is left.
 */
/**
 * One value, as the place it sits in wants it printed.
 *
 * Case, trimming, digits and dates change the TEXT, so they run before it is
 * escaped. The colour wraps it, and only ever in a `<span>` whose one
 * declaration is a colour that `safeColour` has already vouched for — a value
 * substituted inside `src="…"` must never be able to grow a tag, and a colour
 * copied out of a design must never be able to close the style attribute and
 * open something else.
 *
 * ── Why the span is not emitted inside an attribute ────────────────────────
 * It cannot be told whether it is in one. `renderTemplate` is a string
 * substitution over the whole document and does not walk the markup the way
 * `fillablePreviewHtml` does. So the colour is applied only where the value is
 * plainly between two tags — detected by looking backwards for the nearest
 * angle bracket, which is cheap and cannot be wrong in the direction that
 * matters: a missed colour prints the value in black, an emitted one inside an
 * attribute would throw away the rest of the tag.
 */
function decorate(
  html: string,
  value: string,
  ranges: ReturnType<typeof formatRanges>,
  offset: number,
): string {
  const format = formatAt(ranges, offset);
  const shaped = applyFormat(value, format);
  const escaped = escapeHtml(shaped);

  const colour = safeColour(format.colour);
  if (!colour || !colourApplies(shaped, format.colourWhen)) return escaped;
  if (!inTextPosition(html, offset)) return escaped;

  return `<span style="color:${colour}">${escaped}</span>`;
}

/**
 * Whether this offset is between two tags rather than inside one.
 *
 * The nearest angle bracket behind it answers it: a `>` means the last tag
 * closed and we are in text; a `<` means we are still inside one, where
 * `src="{{photo_url}}"` lives. Cheap, and it cannot be wrong in the direction
 * that matters — a missed colour prints the value in black, a `<span>` emitted
 * inside an attribute makes the browser throw away the rest of the tag.
 */
function inTextPosition(html: string, offset: number): boolean {
  for (let at = offset - 1; at >= 0; at -= 1) {
    const char = html[at];
    if (char === '>') return true;
    if (char === '<') return false;
  }
  return true;
}

export function renderTemplate(
  html: string,
  values: Record<string, string>,
  lines?: Record<string, string>[],
  /** Further repeating groups by prefix — `term` on a report card. */
  groups?: RowGroups,
): string {
  const all: RowGroups = { ...(groups ?? {}) };
  if (lines) all.line = lines;

  /*
    The same context, plus the compact ERP spelling of every token in it, so
    `$!studentname` and `{{student_name}}` are one field on EVERY document
    rather than only on a report card. Resolved once here rather than per token
    — a class of 75 cards substitutes tens of thousands of them. See
    `variable-aliases.ts` for why an alias can never shadow a real key.
  */
  const resolved = withCompactAliases(values);

  /*
    Directives first, over the whole document, before anything else looks at it.

    Order matters and is not arbitrary. `#if` decides whether a piece of the
    design exists at all, so it has to run before `expandRows` counts rows and
    before any value is substituted — a condition that ran after substitution
    would be reading its own output. `#foreach` gets the same groups the row
    rule uses, so one context answers both.

    It also means `#if` sees DOCUMENT-wide values. A condition that has to be
    decided per repeated row is `data-hide-if-empty`'s job — see `dropEmptyRows`
    — and a `#foreach` carries its own per-iteration scope.
  */
  const directed = renderDirectivesWithScope(html, resolved, all);

  /*
    Anything `#set` defined joins the context, so `$!logo` further down the card
    resolves to what the line at the top built. Locals win over document values:
    a school writing `#set($x = …)` has said what `$x` is on this card, which is
    exactly the override Velocity's `#set` means.
  */
  const context =
    Object.keys(directed.locals).length > 0 ? { ...resolved, ...directed.locals } : resolved;

  const expanded =
    Object.keys(all).length > 0 ? expandRows(directed.html, all) : directed.html;

  /*
    After the groups have expanded and before anything is substituted: the
    attribute names a token, not `{{token}}`, so it reads the same either way —
    but running it after expansion means a row the group machinery already
    removed is not examined twice.
  */
  const kept = dropEmptyRows(expanded, context);

  /*
    What each PLACE in the design says about the values printed in it —
    `data-case="upper"` on a cell, `data-date` on a table. Computed once over
    the expanded markup, because the offsets have to be the ones the
    substitutions below are matching at. See `formatting.ts`.
  */
  const formats = formatRanges(kept);

  const substituted = kept.replace(
    /\{\{\s*([a-z0-9_]+)\s*\}\}/gi,
    (match, token: string, offset: number) => {
      const value = context[token.toLowerCase()];
      if (value) return decorate(kept, value, formats, offset);
      if (isAskToken(token)) return ASK_RULE;
      return value !== undefined ? escapeHtml(value) : match;
    },
  );

  /*
    `$!code` — the same values, in the Card Code spelling.

    ── Why one map and two spellings ─────────────────────────────────────────
    A Card Code is not a second source of truth; it is another way to WRITE a
    value this context already holds. Resolving both from `values` is what
    stops `$!gp1_es1_s1_om` and `{{subject_1_marks}}` ever disagreeing about
    the same child, and lets one template carry both while a school migrates.

    ── Why an unknown one renders EMPTY and not literally ────────────────────
    That is what `$!` means. In Velocity `$x` prints the reference itself when
    undefined and `$!x` — the quiet reference — prints nothing. Schools write
    the quiet form precisely so a card with a missing value prints a blank cell
    rather than plumbing, and honouring that is the whole reason the sigil has
    a `!` in it.

    It does mean a typo is invisible on the page, so `unknownCardCodes()` is
    the compensating check and is run before a template is published.

    Both `$!name` and `$!{name}` are accepted; the braced form is how Velocity
    disambiguates a code that runs into following text.
  */
  /*
    Re-scanned, not reused. The braces pass above has already replaced text,
    so every offset after the first substitution has moved — matching the
    `$!code` spelling against ranges measured on the OLD string would apply a
    cell's rule to whatever now sits at that character.
  */
  const filledFormats = formatRanges(substituted);

  const filled = substituted.replace(
    /\$!\{?([a-z][a-z0-9_]*)\}?/gi,
    (_match, token: string, offset: number) => {
      const value = context[token.toLowerCase()];
      if (!value && isAskToken(token)) return ASK_RULE;
      return value ? decorate(substituted, value, filledFormats, offset) : '';
    },
  );

  /*
    Last of all. Page numbers are counted off the FINISHED document, because
    what decides them is how many page-breaks survived — and a `#if` that
    dropped a whole page, or a `#foreach` that added three, has only just
    finished deciding that.
  */
  return numberPages(filled);
}

/**
 * `$[page]` — which page of the printed document this is.
 *
 * ── Why it is counted and not a CSS counter ─────────────────────────────────
 * The obvious answer is `@page { @bottom-right { content: counter(page) } }`.
 * Chrome does not implement `@page` margin boxes, and headless Chrome is what
 * turns every document in this product into a PDF — so the counter would be
 * correct, standard, and invisible on paper.
 *
 * ── How the number is arrived at ────────────────────────────────────────────
 * A multi-page card is a run of blocks each carrying `page-break-after:always`.
 * The declaration sits in the opening tag's `style`, so by the time the scan
 * reaches a `$[page]` inside that block it has already counted the block's own
 * break — which makes the running total the page the token is ON, rather than
 * the one after it. A document with no breaks at all is page 1.
 *
 * Counting rather than assuming means a card whose first pages number
 * themselves by hand — which real ones do, because the early pages are fixed
 * and only the subject pages repeat — still gets the right number on the pages
 * that ask for one.
 */
const PAGE_BREAK = /page-break-after\s*:\s*always|break-after\s*:\s*page/gi;
const PAGE_TOKEN = /\$\[page\]/gi;
const BLOCK_EDGE = /<\/?(?:div|section|article)\b[^>]*>/gi;

/**
 * Which page a `$[page]` sits on.
 *
 * ── The off-by-one this is written around ───────────────────────────────────
 * A break declaration lives in its block's OPENING tag, so it is read before
 * that block's own content. Counting declarations alone therefore gives the
 * right answer for a block that declares one — it is page N and N have been
 * seen — and the wrong one for a block that does not, which is the LAST page of
 * almost every card, because nothing needs a break after it. Both pages of a
 * two-page card printed "Page 1".
 *
 * So the count is corrected by asking whether the token's own block declared
 * the last break seen. Walking the opens and closes since that break answers
 * it: if the block has closed, this token is on the page AFTER it.
 */
function pageAt(html: string, index: number): number {
  PAGE_BREAK.lastIndex = 0;
  let breaks = 0;
  let lastBreakEnd = 0;
  let match = PAGE_BREAK.exec(html);
  while (match && match.index < index) {
    breaks += 1;
    lastBreakEnd = match.index + match[0].length;
    match = PAGE_BREAK.exec(html);
  }

  if (breaks === 0) return 1;

  /*
    Did the block that declared that break close before this token? Depth goes
    negative on the close that matches the tag the break was written in — the
    opening tag itself is behind `lastBreakEnd`, so the first unmatched close is
    that block ending.
  */
  let depth = 0;
  let closed = false;
  BLOCK_EDGE.lastIndex = lastBreakEnd;
  let edge = BLOCK_EDGE.exec(html);
  while (edge && edge.index < index) {
    if (edge[0].startsWith('</')) {
      if (depth === 0) {
        closed = true;
        break;
      }
      depth -= 1;
    } else {
      depth += 1;
    }
    edge = BLOCK_EDGE.exec(html);
  }

  return closed ? breaks + 1 : breaks;
}

export function numberPages(html: string): string {
  if (!html.includes('$[page]')) return html;

  PAGE_TOKEN.lastIndex = 0;
  return html.replace(PAGE_TOKEN, (_match, offset: number) => String(pageAt(html, offset)));
}

/**
 * Typed answers fill EMPTY tokens only.
 *
 * The rule every printable in this codebase follows, and for the same reason:
 * a document that disagrees with the record about a child's date of birth is
 * one the school cannot defend at the counter it is questioned at. The place
 * to correct a date of birth is the record, where the correction also reaches
 * the receipt, the register and the child's file.
 *
 * Here rather than beside one print path because the answers a clerk types on
 * an admission form are now read back in two places — the office's own render
 * and the family's copy on the public portal — and those two merging them by
 * different rules is exactly how the paper at the counter and the PDF in the
 * parent's inbox come to disagree about the same child.
 */
export function withTyped(
  values: Record<string, string>,
  fields: Record<string, string>,
  /**
   * Tokens the DESIGN has said may be amended even when the record answers
   * them — the `always` rule of 0503, and nothing else.
   *
   * Passed in as a set rather than read from a template here, because this
   * function is also what folds a record's own `details` bag into its columns,
   * where there is no design and no rule. The exception has to be named by the
   * caller that holds the design, one field at a time; a flag meaning "let
   * everything through" would be the fill-empty-only rule deleted.
   */
  overriding: ReadonlySet<string> = EMPTY_SET,
): Record<string, string> {
  const merged = { ...values };
  for (const [token, typed] of Object.entries(fields)) {
    const key = token.toLowerCase();
    /*
      An override still has to have been TYPED. An empty answer against an
      `always` field means the clerk cleared the box, and clearing a box is not
      the same instruction as "print what the record says" — but neither is it
      a reason to blank a line the school asked to be amendable. The record's
      value stands, which is what the preview shows the moment the box empties.
    */
    if (!merged[key] || (overriding.has(key) && typed)) merged[key] = typed;
  }
  return merged;
}

const EMPTY_SET: ReadonlySet<string> = new Set();

/**
 * The questions a template asks that the record cannot answer.
 *
 * Every `{{token}}` in the design, minus the ones the merge map fills with
 * something. What is left is what a person has to type: conduct on a transfer
 * certificate, the purpose a bonafide is being issued for, the class a child
 * was promoted to — lines that have always existed on the paper and have never
 * had a column behind them.
 *
 * Deliberately not "every token the map has no key for": a key present but
 * EMPTY is the same question from the clerk's side. A student with no religion
 * recorded and a template that prints one needs the same box either way.
 *
 * The order is the order they appear in the design, so the form the clerk
 * fills reads down the certificate rather than in whatever order a hash
 * happened to iterate.
 */
export function unansweredTokens(
  html: string,
  values: Record<string, string>,
  /**
   * What the design says about each of its fields (0503). Empty — the default,
   * and what every caller passed before the rules existed — means every token
   * follows `blank`, which is the behaviour this function has always had.
   */
  rules: FillRules = {},
): string[] {
  const seen = new Set<string>();
  const asked: string[] = [];
  /*
    A `data-fill` on the element beats the rule set from the designer's chip
    menu, and it beats it for THAT PLACE only. The same field can be printed
    twice on one form — once in the particulars table and once above the
    signature — and a school that wants one of them amendable and the other
    fixed can say so only here. See `formatting.ts`.
  */
  const formats = formatRanges(html);

  /*
    Both spellings. A transfer certificate asking for `$!conduct` asks the same
    question as one asking for `{{conduct}}`, and a clerk handed a form that
    omitted it would sign a certificate with a blank where the conduct goes.
  */
  /*
    EVERY occurrence is considered, not the first.

    A field can be printed twice on one form — once in the particulars table
    and once above the signature — and `data-fill` is per PLACE, so the two can
    disagree. Stopping at the first sighting meant a `data-fill="always"` lower
    down the page was never read, because an earlier plain occurrence had
    already settled the answer and marked the token seen.

    The strongest rule across the places wins, because there is ONE answer per
    token: if any place invites an answer, the answer has to be askable
    somewhere or that place can never be filled. Which places actually DRAW a
    box is decided separately, per place, by `fillablePreviewHtml`.
  */
  const strongest = new Map<string, 'never' | 'blank' | 'always'>();

  for (const match of html.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}|\$!\{?([a-z][a-z0-9_]*)\}?/gi)) {
    const token = (match[1] ?? match[2] ?? '').toLowerCase();
    if (!token) continue;

    if (!seen.has(token)) {
      seen.add(token);
      // First sighting fixes the ORDER — the form a clerk fills reads down the
      // page rather than in whatever order a map happened to iterate.
      asked.push(token);
    }

    /*
      A fill-in box is a box because that is what it was put there to be. No
      rule applies to it — `never` on an `ask_` token would be a line the
      design asks for and forbids anybody to answer, which is a blank the
      school cannot fill by any route.
    */
    const here = isAskToken(token)
      ? 'always'
      : (formatAt(formats, match.index ?? 0).fill ?? ruleFor(rules, token));

    const held = strongest.get(token);
    if (held === 'always') continue;
    if (here === 'always' || held === undefined || (held === 'never' && here === 'blank')) {
      strongest.set(token, here);
    }
  }

  return asked.filter((token) => {
    switch (strongest.get(token)) {
      case 'never':
        return false;
      case 'always':
        return true;
      default:
        return !values[token];
    }
  });
}

/**
 * The prefix that means "there is no field behind this — ask for it".
 *
 * ── Why an explicit box was needed at all ──────────────────────────────────
 * A typing box appears wherever a design names a token the record cannot
 * answer. That is a good rule and it only covers questions that happen to
 * LOOK like merge fields. A school laying out its own form wants lines that
 * were never fields: the interview panel's remark, the fee concession agreed
 * at the counter, the date a certificate was seen, the reason a late
 * application was accepted. The only way to get one was to invent a token name
 * that nothing resolves and hope nobody ever creates a field by that name —
 * at which point the box silently stops being a box and starts printing
 * somebody's data.
 *
 * `ask_` is reserved. Nothing resolves it, by rule rather than by accident, so
 * a box stays a box for good. The designer writes these rather than the school
 * typing them; see `AskBoxDialog`.
 *
 * Answers are kept in `admission_form_answers` exactly like every other typed
 * line, so a reprint says the same thing.
 */
export const ASK_PREFIX = 'ask_';

/** Whether a token is an explicit fill-in box rather than a merge field. */
export function isAskToken(token: string): boolean {
  return token.startsWith(ASK_PREFIX) && token.length > ASK_PREFIX.length;
}

/**
 * `Interview remark` → `interview_remark`, the name part of an `ask_` token.
 *
 * Deliberately lossy, and bounded. Anything that is not a letter or a digit
 * becomes an underscore, because a token is matched by `[a-z][a-z0-9_]*`
 * everywhere in the engine — a name carrying a hyphen or an apostrophe would
 * produce a box that renders on the page and resolves to nothing. Leading
 * digits go for the same reason: `$!{ask_2nd_language}` does not match the
 * pattern, so it would print as literal plumbing in the middle of the form.
 *
 * Here rather than in the dialog that calls it so that it sits beside
 * `isAskToken`, which decides what it produced is valid. One rule, one place —
 * a slug function that drifted from the matcher would mint boxes that cannot
 * be filled in.
 */
export function askSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/, '')
    .slice(0, 40);
}

/**
 * What an unanswered fill-in box prints as: a line to write on.
 *
 * ── Why underscores and not a styled rule ──────────────────────────────────
 * A `<span>` with a bottom border is the better-looking answer and it is not
 * safe here. `renderTemplate` substitutes over the whole document without
 * knowing whether a token sits in text or inside `src="…"`, and raw markup
 * dropped into an attribute does not degrade — the browser throws away the
 * rest of the tag. `fillablePreviewHtml` can tell the two apart and this
 * cannot.
 *
 * Underscores are inert in both positions, print identically on every device,
 * and are already the product's own idiom for a line to be written on — the
 * signature block in `assets.ts` has been drawing one this way since it
 * shipped.
 *
 * ── Why it is drawn at all ─────────────────────────────────────────────────
 * This is the FAMILY's copy, and the office's own paper before anyone types.
 * An `ask_` token nobody has answered is a question the school intends to ask
 * on paper — the interview remark, the date seen, the concession agreed. A
 * blank gap where a line should be reads as a design that lost a field.
 */
const ASK_RULE = '_'.repeat(16);

/**
 * A token as a person would read it: `promoted_to` is "Promoted to".
 *
 * The school named these when it designed the template, and a form that echoes
 * the raw token is a form that makes the clerk translate. No dictionary of
 * known tokens, because the tokens are the school's own and a dictionary would
 * only ever cover the ones we thought of.
 *
 * `ask_` comes off first. It is plumbing that marks the token as a fill-in box
 * and is not part of what the school called the line — a box captioned "Ask
 * interview remark" reads as an instruction to somebody rather than as the
 * name of the line it sits on.
 */
export function tokenLabel(token: string): string {
  const bare = isAskToken(token) ? token.slice(ASK_PREFIX.length) : token;
  const words = bare.replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}


/**
 * The row-scoped tokens a fee receipt understands.
 *
 * Engine features rather than school data, so they are declared here instead of
 * in `template_merge_fields`: a school cannot add a column to a receipt line by
 * inventing a token, and the four that exist are the four the allocation table
 * can actually answer. There is deliberately no `line_concession` or
 * `line_fine` — a receipt allocation records what was paid against which head
 * and instalment, and nothing else, so those would print blank on every
 * receipt ever raised.
 */
const builtIn = (
  fields: { token: string; label: string }[],
  /* A card repeats over more than one thing — its subjects, its terms, its
     chart's bars — and a palette that filed all three under "per line" would
     invite `{{term_name}}` into the marks table, where it repeats over the
     wrong list and prints one term per subject. */
  category = 'Rows (repeats per line)',
): TemplateMergeFieldRow[] =>
  fields.map((field, index) => ({
    ...field,
    id: `builtin-${field.token}`,
    school_id: '',
    category,
    source_key: field.token,
    sort_order: index,
    created_at: '',
  }));

export const RECEIPT_LINE_FIELDS: TemplateMergeFieldRow[] = builtIn([
  { token: 'line_no', label: 'S.No' },
  { token: 'line_particular', label: 'Particulars (fee head)' },
  { token: 'line_installment', label: 'Instalment / month' },
  /*
   * Empty on all but the rare receipt that settles an arrear, which is the
   * point: a designed template can print it beside every row and it will show
   * only where a line closed a year other than the receipt's own (0275).
   */
  { token: 'line_session', label: 'Year settled (arrears only)' },
  /*
   * What this line was priced at and what the concession took off it (0542).
   *
   * The share belonging to the amount SETTLED rather than the whole instalment's
   * discount — the same rule the challan's pair follows, and for the reason 0535
   * gives there: a part payment whose concession column described the whole line
   * would not subtract to the figure beside it. So `line_gross` less
   * `line_concession` is `line_amount`, on a full payment and a part one alike.
   *
   * `line_concession` is blank on an undiscounted row and `line_gross` is not,
   * because a design puts the gross in a money column that must never be empty
   * and the discount in one that should be empty unless there was one.
   *
   * Zero on every receipt taken before 0542: nothing recorded the discount, so
   * the two read as the amount and a blank rather than inventing a figure.
   */
  { token: 'line_gross', label: 'Before concession' },
  { token: 'line_concession', label: 'Concession on this line' },
  /*
   * The penalty collected on this line (0064, printed since 0542).
   *
   * Recorded per line since 0064 and offered to no design until now, so a school
   * that wanted a Late fee column had to leave the penalty folded invisibly into
   * the amount. Blank where the line ran on time, which is what lets a design
   * shade the penalty row without matching on a head's NAME.
   */
  { token: 'line_fine', label: 'Late fee collected' },
  { token: 'line_amount', label: 'Amount paid (fee)' },
  /** Fee and penalty together — what this row took off the family. */
  { token: 'line_total', label: 'Line total (fee + late fee)' },
]);

/**
 * The row tokens each kind of document understands.
 *
 * Deliberately different per kind, and deliberately not a union of everything:
 * `{{line_receipt_no}}` on a due certificate has no receipt to name, and a
 * token that resolves to nothing on every document ever printed is worse than
 * a token that is absent — the first is discovered by a parent, the second by
 * whoever is designing it.
 */
export const LINE_FIELDS_BY_KIND: Partial<Record<TemplateKind, TemplateMergeFieldRow[]>> = {
  receipt: RECEIPT_LINE_FIELDS,
  /**
   * One line per named application fee the applicant's class owes (0235).
   *
   * Not `RECEIPT_LINE_FIELDS`: that row carries an instalment, which an
   * application fee has no concept of — it is paid once, at a counter, before
   * anybody is enrolled. `line_stage` is offered in its place, because a school
   * charging a form fee at the enquiry and a prospectus at the application
   * wants the receipt to say which of the two this was.
   */
  admission_receipt: builtIn([
    { token: 'line_no', label: 'S.No' },
    { token: 'line_particular', label: 'Fee name' },
    { token: 'line_stage', label: 'Collected at (step)' },
    { token: 'line_amount', label: 'Amount' },
  ]),
  // One line per subject. `line_marks` prints AB for a paper the child did not
  // sit, which is why it is a string here rather than a number.
  report_card: builtIn([
    { token: 'line_no', label: 'S.No' },
    { token: 'line_subject', label: 'Subject' },
    { token: 'line_max', label: 'Maximum marks' },
    { token: 'line_marks', label: 'Marks obtained (or AB)' },
    { token: 'line_percent', label: 'Percentage' },
    // Resolved from the subject's own grading scale since 0113 — it was offered
    // and rendered empty from 0072 until then, which is a blank column down a
    // grade-only card.
    { token: 'line_grade', label: 'Grade' },
    { token: 'line_result', label: 'Pass or fail' },
    { token: 'line_class_percent', label: "Class average in this subject" },
    /*
     * The bar, as two widths that add to a hundred — what a design draws its
     * own chart row with (0349).
     */
    { token: 'line_bar', label: 'Bar width (0-100)' },
    { token: 'line_bar_rest', label: 'Bar remainder (0-100)' },
    /*
     * The term's combined columns, by POSITION (0346). Offered here rather
     * than in `template_merge_fields` for the reason the note above gives:
     * they are an engine feature, not school data, and a design cannot invent
     * a fifth one. A term with fewer prints the unused ones blank.
     */
    { token: 'line_group_1', label: 'Combined column 1' },
    { token: 'line_group_2', label: 'Combined column 2' },
    { token: 'line_group_3', label: 'Combined column 3' },
    { token: 'line_group_4', label: 'Combined column 4' },
  ]).concat(
    /*
     * The card's other two repeating groups (0349). `expandRows` treats a
     * prefix and its rows the same way whatever the prefix is, so these repeat
     * over the year's terms and the chart's bars exactly as `line_` repeats
     * over subjects — and a row mentioning one of them must mention nothing
     * from another group, which is what the category headings say on the
     * panel.
     */
    builtIn(
      [
        { token: 'term_name', label: 'Term name' },
        { token: 'term_percent', label: 'Percentage' },
        { token: 'term_class_percent', label: 'Class average' },
        { token: 'term_grade', label: 'Grade' },
        { token: 'term_result', label: 'Pass or fail' },
        { token: 'term_rank', label: 'Rank' },
        { token: 'term_rank_of', label: 'Ranked out of' },
        { token: 'term_bar', label: 'Bar width (0-100)' },
        { token: 'term_bar_rest', label: 'Bar remainder (0-100)' },
      ],
      'Rows (repeats per term)',
    ),
    builtIn(
      [
        { token: 'bar_subject', label: 'Subject' },
        { token: 'bar_percent', label: 'Percentage' },
        { token: 'bar_class_percent', label: 'Class average' },
        { token: 'bar_grade', label: 'Grade' },
        { token: 'bar_fill', label: 'Bar width (0-100)' },
        { token: 'bar_rest', label: 'Bar remainder (0-100)' },
      ],
      'Rows (repeats per chart bar)',
    ),
  ),
  fee_paid_certificate: builtIn([
    { token: 'line_no', label: 'S.No' },
    { token: 'line_receipt_no', label: 'Receipt number' },
    { token: 'line_date', label: 'Payment date' },
    { token: 'line_particular', label: 'Paid towards' },
    { token: 'line_mode', label: 'Payment mode' },
    { token: 'line_reference', label: 'Cheque / UTR' },
    { token: 'line_amount', label: 'Amount' },
  ]),
  fee_challan: builtIn([
    { token: 'line_no', label: 'S.No' },
    { token: 'line_particular', label: 'Fee head' },
    { token: 'line_installment', label: 'Instalment' },
    /* Empty on this year's lines, and the year's name on a brought-forward
       one (0275). A slip carrying an arrear with no year on it cannot be
       reconciled against the bill the family was given. */
    { token: 'line_session', label: 'Year (arrears only)' },
    { token: 'line_due_date', label: 'Due date' },
    /*
     * What this line was priced at before a concession touched it, and what the
     * concession took off (0535).
     *
     * Both are the share belonging to the amount BEING DEMANDED rather than to
     * the whole instalment, for the reason `payableLines` gives about tax: a
     * slip asks for what is still open, and a concession column that described
     * the whole line would not subtract to the figure beside it.
     *
     * Blank on a challan issued before 0535 — those reprint from their stored
     * lines, which carry neither, exactly as a pre-0270 challan shows no tax.
     */
    { token: 'line_gross', label: 'Before concession' },
    { token: 'line_concession', label: 'Concession on this line' },
    /*
     * Filled on exactly one kind of row: a penalty carried forward from a
     * closed year, where it equals the amount (0536). A challan demands no
     * growing fine, so every other row is blank — which is what lets a design
     * shade the penalty row without matching on the head's NAME.
     */
    { token: 'line_fine', label: 'Late fee (carried forward)' },
    { token: 'line_amount', label: 'Amount payable' },
  ]),
  fee_due_certificate: builtIn([
    { token: 'line_no', label: 'S.No' },
    { token: 'line_particular', label: 'Fee head' },
    { token: 'line_installment', label: 'Instalment' },
    { token: 'line_due_date', label: 'Due date' },
    /*
     * The whole instalment, before and after its concession (0535) — NOT a
     * proportion, unlike the challan above. A due certificate states what the
     * school charged for the line, and `line_charged` is already the net of
     * these two, so the three read across as one sum.
     */
    { token: 'line_gross', label: 'Before concession' },
    { token: 'line_concession', label: 'Concession on this line' },
    { token: 'line_charged', label: 'Charged' },
    { token: 'line_paid', label: 'Paid so far' },
    { token: 'line_amount', label: 'Still due' },
    /* Beside the amount, never inside it — a fine is not part of what was
       demanded, and a design that totalled the column would quote a family a
       figure the counter may waive (0536). */
    { token: 'line_fine', label: 'Late fee today' },
  ]),
};

/** Every token a template references, for the "unresolved tokens" warning. */
export function tokensIn(html: string): string[] {
  const matches = html.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi);
  return [...new Set([...matches].map((match) => match[1].toLowerCase()))];
}

/** Every token a template references, in either spelling. */
export function allTokensIn(html: string): string[] {
  const matches = html.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}|\$!\{?([a-z][a-z0-9_]*)\}?/gi);
  return [
    ...new Set([...matches].map((match) => (match[1] ?? match[2] ?? '').toLowerCase())),
  ].filter(Boolean);
}

/**
 * The paper, by name.
 *
 * The landscape entries (0353) are the portrait ones with the two figures
 * swapped, which is all landscape is — but they have to be listed, because
 * `documentSheet` writes `@page { size: <width> <height> }` from these two
 * values and a caller that only knew "A4" would print a wide card down a
 * narrow page and cut half the columns off.
 */
export const PAGE_SIZE_CSS: Record<string, { width: string; minHeight: string }> = {
  A4: { width: '210mm', minHeight: '297mm' },
  A5: { width: '148mm', minHeight: '210mm' },
  A6: { width: '105mm', minHeight: '148mm' },
  Letter: { width: '216mm', minHeight: '279mm' },
  'A4 Landscape': { width: '297mm', minHeight: '210mm' },
  'A5 Landscape': { width: '210mm', minHeight: '148mm' },
  'Letter Landscape': { width: '279mm', minHeight: '216mm' },
  // CR80, the identity-card blank. Listed because `documentSheet` and the card
  // sheet both write `@page { size: <width> <height> }` from this table — a
  // size that is not here prints A4 however it is stored.
  'ID Card': { width: '54mm', minHeight: '86mm' },
  'ID Card Landscape': { width: '86mm', minHeight: '54mm' },
};

/**
 * Sizes that are ONE CARD rather than a sheet of them.
 *
 * The card sheet reads this to decide whether to lay a grid with cut guides and
 * an 8mm margin, or one card per page filling the paper — a school feeding
 * blanks through a card printer has nothing to cut and no margin to spare, and
 * 8mm off 54mm is a sixth of the card.
 */
export const CARD_PAGE_SIZES = new Set(['ID Card', 'ID Card Landscape']);

/**
 * A size a school typed itself — `215mm x 330mm`.
 *
 * ── Why a free form and not more named entries ──────────────────────────────
 * The named list is the paper a stationer sells. Schools print report cards on
 * what their press cuts: legal, foolscap, a 9×12 card, a long landscape strip
 * for a consolidated grid. Adding a name per size is a list that is always one
 * school short, and every one of them needs a migration.
 *
 * Read as `<width> x <height>`, in mm or cm or in. Orientation is not a flag:
 * a wide page is a page whose first figure is the larger, exactly as the
 * landscape entries above are the portrait ones with the figures swapped.
 */
const CUSTOM_SIZE = /^\s*(\d+(?:\.\d+)?)\s*(mm|cm|in)?\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(mm|cm|in)?\s*$/i;

/**
 * The paper a document prints on, named or typed.
 *
 * Every print path used to write `pageSheet(size)`,
 * which silently turned anything unrecognised into A4 — so a custom size could
 * never be honoured however it was stored. This is the one place that decides,
 * and the fallback is still A4 for a value nobody can read.
 */
export function pageSheet(size: string | null | undefined): { width: string; minHeight: string } {
  const named = size ? PAGE_SIZE_CSS[size] : undefined;
  if (named) return named;

  const custom = size ? CUSTOM_SIZE.exec(size) : null;
  if (custom) {
    /* One unit for both figures — a page 215mm by 13in is a typo, not a page,
       and honouring it would print something nobody asked for. */
    const unit = (custom[2] ?? custom[4] ?? 'mm').toLowerCase();
    return { width: `${custom[1]}${unit}`, minHeight: `${custom[3]}${unit}` };
  }

  return PAGE_SIZE_CSS.A4;
}
