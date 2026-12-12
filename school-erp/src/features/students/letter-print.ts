import 'server-only';

import {
  renderTemplate,
  studentMergeValues,
  tokenLabel,
  unansweredTokens, withTyped, pageSheet } from '@/features/templates/merge';
import { overridingTokens, parseFillRules } from '@/features/templates/fill-rules';
import type { PreviewDocument } from '@/features/templates/fill-preview';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { PageSize, StudentRow } from '@/types/database';

/**
 * Rendering a student letter.
 *
 * ── Why the merge moved to the server ───────────────────────────────────────
 * It used to happen in the browser: the page sent down every active student and
 * the workspace merged the chosen one into the template. Two things followed
 * from that, and both were defects rather than trade-offs.
 *
 * The first is that the browser was handed a student list it had to be given in
 * full — no paging, no search — which is the shape the roll was deliberately
 * moved away from. The second is worse: what it was handed was the LIST's
 * columns, and the merge reads `details`, `father_name`, `mother_name`,
 * `religion` and `blood_group`, none of which were in that list. Every token
 * drawn from them was blank, and `details` being absent altogether meant the
 * merge threw the moment a student was picked. A cast — `as unknown as
 * StudentRow` — is what let that compile.
 *
 * So the record is read here, whole, next to the template, and the browser
 * never sees a student it did not ask for.
 *
 * ── Why the number is passed in and never derived ──────────────────────────
 * A letter is reprinted from its recorded number. Deriving one at print time
 * would mint a second number for a document the school has already handed over.
 */

export interface LetterTemplate {
  id: string;
  name: string;
  page_size: PageSize;
  html: string;
  /** Which of its lines may be typed on (0503). `{}` on an untouched design. */
  fill_rules: Record<string, 'never' | 'always'>;
}

export interface PrintableLetter {
  html: string;
  title: string;
}

/**
 * A line the design asks for that nothing in the record answers.
 *
 * Kept as its own name rather than folded into the preview's `FillQuestion`,
 * because the transfer certificate's own module builds these too and neither
 * should have to import the other to describe a question.
 */
export interface LetterQuestion {
  token: string;
  label: string;
  value: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * The letter designs a school can issue.
 *
 * `transfer_certificate` is a different `kind` and is deliberately not here:
 * a TC is issued by the exit process, which is the only path that checks the
 * balance and records why it was issued over one. A second door to the same
 * document would be a door with no lock on it.
 */
export async function loadLetterTemplates(): Promise<LetterTemplate[]> {
  const supabase = await createClient();

  const { data } = await supabase
    .from('document_templates')
    .select('id, name, page_size, html, fill_rules')
    .eq('kind', 'letter')
    .eq('is_active', true)
    .order('name');

  return (data ?? []) as LetterTemplate[];
}

export async function loadLetterTemplate(templateId: string): Promise<LetterTemplate | null> {
  const supabase = await createClient();

  const { data } = await supabase
    .from('document_templates')
    .select('id, name, page_size, html, fill_rules')
    .eq('id', templateId)
    .eq('kind', 'letter')
    .eq('is_active', true)
    .maybeSingle();

  return (data as LetterTemplate | null) ?? null;
}

/**
 * Everything the record itself can answer about one child.
 *
 * Split out from the rendering because two callers need the same map for two
 * different purposes: printing merges it into the design, and the preview
 * subtracts it from the design to work out what is left for a person to type.
 * Computed twice from two copies, those two would disagree — and the way they
 * would disagree is a box that is not offered for a line that prints blank.
 *
 * The school's own merge fields are resolved after the built-in map, and only
 * into tokens it does not already answer: a school renaming a token must not be
 * able to shadow `{{student_name}}` with something else.
 */
async function recordValues(
  studentId: string,
): Promise<{ values: Record<string, string>; name: string } | null> {
  const supabase = await createClient();

  const [{ data: school }, { data: student }, { data: mergeFields }] = await Promise.all([
    supabase.from('schools').select('name, address, phone, email, board').limit(1).maybeSingle(),
    // Whole, not a column list: `studentMergeValues` reads across the record,
    // including the `details` bag, and a partial row is what broke this before.
    supabase.from('students').select('*').eq('id', studentId).maybeSingle(),
    supabase.from('template_merge_fields').select('token, source_key'),
  ]);

  if (!student) return null;

  const { data: session } = student.academic_session_id
    ? await supabase
        .from('academic_sessions')
        .select('name')
        .eq('id', student.academic_session_id)
        .maybeSingle()
    : { data: null };

  const values = studentMergeValues(
    student as StudentRow,
    {
      name: school?.name ?? 'School',
      address: school?.address ?? null,
      phone: school?.phone ?? null,
      email: school?.email ?? null,
      board: school?.board ?? null,
    },
    { sessionName: session?.name ?? null },
  );

  for (const field of mergeFields ?? []) {
    if (values[field.token] === undefined && values[field.source_key] !== undefined) {
      values[field.token] = values[field.source_key];
    }
  }

  return { values, name: fullName(student.first_name, student.last_name) };
}

/**
 * One letter as a preview: the design, the values, and the questions together.
 *
 * Deliberately NOT the merged HTML. The preview has to be able to put a box on
 * the line a question fills, and a merged body has already lost the token that
 * says where that line was. So the browser is handed the same three things the
 * merge itself takes — sanitised design, resolved values, unanswered tokens —
 * and draws from them.
 *
 * The number is shown as a dash rather than left blank. A letter is numbered by
 * the counter at the moment it is issued, so there is genuinely nothing to show
 * yet; an empty line there reads as a design with a missing field, and a box
 * would invite somebody to type a number the register then disagrees with.
 */
export async function letterPreviewDocument(
  studentId: string,
  template: LetterTemplate,
  saved: Record<string, string> = {},
  documentNo: string | null = null,
): Promise<PreviewDocument | null> {
  const base = await recordValues(studentId);
  if (!base) return null;

  const values = { ...base.values, letter_no: documentNo ?? base.values.letter_no ?? '' };
  const answered: Record<string, string> = { ...values, letter_no: values.letter_no || '—' };

  return {
    key: studentId,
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

/**
 * The merged body of one letter — no page wrapper, no print script.
 *
 * Separate from the sheet around it because a bundle of forty is forty of
 * these and one wrapper, not forty documents a browser cannot print in one
 * pass. The single-letter case builds the same wrapper around one body, so a
 * bonafide printed alone and the same bonafide printed in a class run are the
 * same markup — which is what stops the bundle quietly drifting from the one
 * the office checked.
 */
export async function letterBody(
  studentId: string,
  template: LetterTemplate,
  letterNo: string | null,
  fields: Record<string, string> = {},
): Promise<{ body: string; name: string } | null> {
  const base = await recordValues(studentId);
  if (!base) return null;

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
  const values = withTyped(
    { ...base.values, letter_no: letterNo ?? '' },
    fields,
    overridingTokens(parseFillRules(template.fill_rules)),
  );

  // Sanitised again here, not only on save. Every other print path in this
  // product does the same: the copy in the database is only as safe as the last
  // thing that wrote it.
  return {
    body: renderTemplate(sanitizeTemplateHtml(template.html), values),
    name: base.name,
  };
}

/**
 * One printable document holding one letter or forty.
 *
 * Each body sits in its own page box and every one but the last breaks after
 * it, so a class run comes out as a class run rather than as forty letters
 * flowing into each other.
 */
export function letterSheet(
  bodies: string[],
  template: LetterTemplate,
  title: string,
  /** See `documentSheet` for why the self-printing script is optional. */
  { autoPrint = true }: { autoPrint?: boolean } = {},
): PrintableLetter {
  const sheet = pageSheet(template.page_size);

  return {
    title,
    html: [
      '<!doctype html><html><head><meta charset="utf-8">',
      `<title>${escapeHtml(title)}</title>`,
      `<style>@page { size: ${sheet.width} ${sheet.minHeight}; margin: 12mm; }`,
      ' * { box-sizing: border-box; }',
      ' body { margin: 0; font: 12px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; }',
      ' .letter { break-after: page; page-break-after: always; }',
      ' .letter:last-child { break-after: auto; page-break-after: auto; }</style>',
      '</head><body>',
      ...bodies.map((body) => `<section class="letter">${body}</section>`),
      autoPrint ? '<script>window.addEventListener("load",function(){window.print();});</script>' : '',
      '</body></html>',
    ].join('\n'),
  };
}

/** One letter, merged and ready to print. */
export async function studentLetterHtml(
  studentId: string,
  template: LetterTemplate,
  letterNo: string | null,
  /**
   * What was typed for the questions the record cannot answer.
   *
   * These fill EMPTY tokens only. A typed value cannot overwrite one the record
   * answers: a certificate that disagrees with the roll about a child's class
   * is one the school cannot defend, and the place to correct a class is the
   * child's record — where the correction also reaches the register, the fee
   * card and next year's list.
   */
  fields: Record<string, string> = {},
  /** See `documentSheet` for why the self-printing script is optional. */
  options: { autoPrint?: boolean } = {},
): Promise<PrintableLetter | null> {
  const merged = await letterBody(studentId, template, letterNo, fields);
  if (!merged) return null;

  return letterSheet(
    [merged.body],
    template,
    `${template.name}${letterNo ? ` ${letterNo}` : ''} — ${merged.name}`,
    options,
  );
}
