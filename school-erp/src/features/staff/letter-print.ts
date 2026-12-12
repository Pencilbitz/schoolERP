import 'server-only';

import {
  renderTemplate,
  staffMergeValues,
  tokenLabel,
  unansweredTokens,
  withTyped,
} from '@/features/templates/merge';
import { overridingTokens, parseFillRules } from '@/features/templates/fill-rules';
import type { PreviewDocument } from '@/features/templates/fill-preview';
import { documentSheet, type PrintableSheet } from '@/features/templates/print-sheet';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { PageSize, StaffRow } from '@/types/database';

/**
 * Rendering a staff letter — experience, salary, relieving.
 *
 * Built the same way as the students' (0083, 0084): the record is read whole on
 * the server, the design is subtracted from it to find what a person still has
 * to type, and the number is passed in rather than derived. The difference is
 * the record and the design pool, which is exactly the difference a school
 * means when it says "a letter for a teacher".
 */

export interface StaffLetterTemplate {
  id: string;
  name: string;
  page_size: PageSize;
  html: string;
  /** Which of its lines may be typed on (0503). `{}` on an untouched design. */
  fill_rules: Record<string, 'never' | 'always'>;
}

/**
 * The designs a school can issue to its staff.
 *
 * `staff_letter`, not `letter`: a picker offering a teacher's experience
 * certificate alongside a child's bonafide is a list twice as long as it should
 * be, half of it inapplicable to whoever is reading it. See 0088.
 */
export async function loadStaffLetterTemplates(): Promise<StaffLetterTemplate[]> {
  const supabase = await createClient();

  const { data } = await supabase
    .from('document_templates')
    .select('id, name, page_size, html, fill_rules')
    .eq('kind', 'staff_letter')
    .eq('is_active', true)
    .order('name');

  return (data ?? []) as StaffLetterTemplate[];
}

export async function loadStaffLetterTemplate(
  templateId: string,
): Promise<StaffLetterTemplate | null> {
  const supabase = await createClient();

  const { data } = await supabase
    .from('document_templates')
    .select('id, name, page_size, html, fill_rules')
    .eq('id', templateId)
    .eq('kind', 'staff_letter')
    .eq('is_active', true)
    .maybeSingle();

  return (data as StaffLetterTemplate | null) ?? null;
}

/**
 * Keys whose value is blank, removed.
 *
 * The merge treats "present but empty" as unanswered, which is what makes a
 * missing religion a box rather than a hole on the paper. Spreading a caller's
 * map in wholesale would defeat that for every token it happened to know the
 * name of.
 */
function withoutBlanks(values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value.trim().length > 0));
}

/** Everything the record itself can answer about one member of staff. */
async function recordValues(
  staffId: string,
): Promise<{ values: Record<string, string>; name: string } | null> {
  const supabase = await createClient();

  const [{ data: school }, { data: staff }, { data: mergeFields }] = await Promise.all([
    supabase.from('schools').select('name, address, phone, email, board').limit(1).maybeSingle(),
    // Whole, not a column list: the merge map reads across the record including
    // the `details` bag, and a partial row is what broke the students' letters.
    supabase.from('staff').select('*').eq('id', staffId).maybeSingle(),
    supabase.from('template_merge_fields').select('token, source_key'),
  ]);

  if (!staff) return null;

  const values = staffMergeValues(staff as StaffRow, {
    name: school?.name ?? 'School',
    address: school?.address ?? null,
    phone: school?.phone ?? null,
    email: school?.email ?? null,
    board: school?.board ?? null,
  });

  for (const field of mergeFields ?? []) {
    if (values[field.token] === undefined && values[field.source_key] !== undefined) {
      values[field.token] = values[field.source_key];
    }
  }

  return { values, name: fullName(staff.first_name, staff.last_name) };
}

/**
 * One staff letter as a preview: design, values and questions, unmerged.
 *
 * The same shape the students' letters hand over, and for the same reason — a
 * merged page has lost the token that says where a question's line was, and the
 * preview has to put a box on that line. Sharing the SHAPE rather than the
 * function is deliberate: what a staff letter can answer differs from what a
 * child's can, which is the whole point of there being two merge maps.
 */
export async function staffLetterPreviewDocument(
  staffId: string,
  template: StaffLetterTemplate,
  saved: Record<string, string> = {},
  documentNo: string | null = null,
  /**
   * Facts about this letter that are not on the staff record.
   *
   * A relieving letter's last working day lives on the resignation, not on the
   * person — see `exit-letter.ts`. Passed in rather than looked up here because
   * `staff/letters` issues the same designs with no exit behind them, and a
   * lookup would make every ordinary letter pay for a row it does not have.
   *
   * Empty strings are dropped on the way in: a token left blank by the caller
   * must stay a QUESTION, and `{ relieved_on: '' }` would otherwise satisfy
   * `unansweredTokens` and print a letter with a gap where a date belongs.
   */
  extra: Record<string, string> = {},
): Promise<PreviewDocument | null> {
  const base = await recordValues(staffId);
  if (!base) return null;

  const values = {
    ...base.values,
    ...withoutBlanks(extra),
    letter_no: documentNo ?? base.values.letter_no ?? '',
  };
  const answered: Record<string, string> = { ...values, letter_no: values.letter_no || '—' };

  return {
    key: staffId,
    subject: base.name,
    documentNo,
    html: sanitizeTemplateHtml(template.html),
    values: answered,
    // The design's `always` tokens, so a `data-fill="never"` place resolves by
    // the same rule the print path uses rather than showing the record's answer
    // where the paper will carry the typed one.
    overriding: [...overridingTokens(parseFillRules(template.fill_rules))],
    questions: unansweredTokens(template.html, answered, parseFillRules(template.fill_rules)).map((token) => ({
      token,
      label: tokenLabel(token),
      value: saved[token] ?? answered[token] ?? '',
    })),
  };
}

/** The merged body of one letter, without the page around it. */
export async function staffLetterBody(
  staffId: string,
  template: StaffLetterTemplate,
  letterNo: string | null,
  fields: Record<string, string> = {},
  /** See `staffLetterPreviewDocument` — the exit's own facts, when there is one. */
  extra: Record<string, string> = {},
): Promise<{ body: string; name: string } | null> {
  const base = await recordValues(staffId);
  if (!base) return null;

  const values: Record<string, string> = {
    ...base.values,
    ...withoutBlanks(extra),
    letter_no: letterNo ?? '',
  };

  /*
    Typed values fill EMPTY tokens only — unless the design has marked a field
    `always` (0503), which is a school saying, one field at a time, that this
    line may be amended on the paper being handed over.

    This was a hand-rolled loop here, and in two other print paths, each with
    its own copy of the same comment. `withTyped` is the one implementation of
    the rule, and the rule now has an exception — three copies of an exception
    is how a certificate and a letter come to disagree about whether a clerk
    may correct a line.
  */
  const merged = withTyped(values, fields, overridingTokens(parseFillRules(template.fill_rules)));

  // Sanitised again here, not only on save: the copy in the database is only as
  // safe as the last thing that wrote it.
  return {
    body: renderTemplate(sanitizeTemplateHtml(template.html), merged),
    name: base.name,
  };
}

/** One staff letter, merged and ready to print. */
export async function staffLetterHtml(
  staffId: string,
  template: StaffLetterTemplate,
  letterNo: string | null,
  fields: Record<string, string> = {},
  /** See `documentSheet` for why the self-printing script is optional. */
  options: { autoPrint?: boolean } = {},
  /** See `staffLetterPreviewDocument` — the exit's own facts, when there is one. */
  extra: Record<string, string> = {},
): Promise<PrintableSheet | null> {
  const merged = await staffLetterBody(staffId, template, letterNo, fields, extra);
  if (!merged) return null;

  return documentSheet(
    [merged.body],
    template.page_size,
    `${template.name}${letterNo ? ` ${letterNo}` : ''} — ${merged.name}`,
    options,
  );
}
