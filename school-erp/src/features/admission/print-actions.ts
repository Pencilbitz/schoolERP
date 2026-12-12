'use server';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { createClient } from '@/lib/supabase/server';
import {
  bulkPreviewSchema,
  bulkPrintSchema,
  previewDocumentSchema,
  printDocumentSchema,
  type RenderedDocument,
} from '@/features/admission/print-schema';
import { admissionAnswerShapes, type AnswerShape } from '@/features/templates/admission-palette';
import { overridingTokens, parseFillRules } from '@/features/templates/fill-rules';
import { getResolvedLayout } from '@/features/custom-fields/queries';
import { tokenLabel, unansweredTokens } from '@/features/templates/merge';
import type { PreviewBundle, PreviewDocument } from '@/features/templates/fill-preview';
import { unresolvedTokens, validateForPrint } from '@/features/admission/validation';
import type { PageSize } from '@/types/database';
import {
  allTokensIn,
  enquiryMergeValues,
  PAGE_SIZE_CSS,
  renderTemplate,
  withTyped,
} from '@/features/templates/merge';

/**
 * Rendering a designed template against a real admission record.
 *
 * Three corrections to the Flutter reference's flow, per
 * docs/architecture/admission/14-form-designer.md §14.8:
 *
 *   1. **Server-side.** The reference merges in the browser, which means the
 *      browser is handed every merge value for the record regardless of what
 *      the user may see. Here the record is read through RLS as the caller, so
 *      the values are the ones they are permitted to have, and the print is
 *      auditable.
 *   2. **Validated first.** A document is checked for the fields it cannot go
 *      out without before a single byte is rendered. Printing 200 offer letters
 *      addressed to a blank name is not recoverable by editing the record
 *      afterwards.
 *   3. **Bulk.** One document with a page break between records. The reference
 *      prints one at a time, which is unusable at season volume.
 */

/**
 * How a merged admission form is drawn.
 *
 * Split out from the page rules because the preview needs exactly these and
 * none of the others: it is not printing, so `@page` and the page-break rule
 * mean nothing to it, but the typeface and the cell padding decide whether a
 * form that fits on one page in the preview still fits when it comes out of
 * the printer. Two copies of these three lines would eventually differ by a
 * pixel, and the way a school would find out is a form a line longer than the
 * one they approved.
 */
const BODY_CSS = [
  'font-family: Arial, Helvetica, sans-serif;',
  'color: #111;',
].join(' ');

const TABLE_CSS = 'td,th { padding: 4px 8px; }';

/**
 * The same two rules, as the preview takes them.
 *
 * Bare declarations and bare selectors, nested into the preview's own page box
 * by the component that draws it — see `PreviewBundle.documentCss`.
 */
const PREVIEW_CSS = `${BODY_CSS} ${TABLE_CSS}`;

/** Page rules from §14.8. Inlined into the print document. */
function printCss(pageSize: string): string {
  return [
    `@page { size: ${pageSize}; margin: 12mm; }`,
    'html,body { margin:0; padding:0; }',
    `body { ${BODY_CSS} padding:12mm; }`,
    'table { border-collapse: collapse; }',
    TABLE_CSS,
    'img { max-width: 100%; }',
    '.page + .page { page-break-before: always; }',
  ].join('\n');
}

interface Loaded {
  template: {
    id: string;
    name: string;
    html: string;
    page_size: string;
    kind: string;
    stage: string | null;
    /** Which lines may be typed on (0503). Unknown until `parseFillRules`. */
    fill_rules?: unknown;
  };
  school: { name: string; address: string | null; phone: string | null; email: string | null; board: string | null };
}

async function loadTemplate(templateId: string): Promise<ActionResult<Loaded>> {
  const supabase = await createClient();

  const [{ data: template }, { data: school }] = await Promise.all([
    supabase
      .from('document_templates')
      .select('id, name, html, page_size, kind, stage, is_active, fill_rules')
      .eq('id', templateId)
      .maybeSingle(),
    supabase.from('schools').select('name, address, phone, email, board').limit(1).maybeSingle(),
  ]);

  if (!template) return fail('That template no longer exists.');
  if (template.is_active === false) {
    return fail(`“${template.name}” is switched off. Turn it back on in Settings to print it.`);
  }
  if (!school) return fail('School details are not set up yet.');

  return ok({ template, school });
}

/*
 * ── Every admission form prints at every step ──────────────────────────────
 *
 * There was an `appliesToStage()` here — `stage === 'both' || stage ===
 * templateStageFor(status)` — ported verbatim from the Flutter reference, on
 * the reasoning that an application form printed against a record still at
 * enquiry comes out half blank.
 *
 * The premise is true and the conclusion did not survive the office. A
 * registrar hands a walk-in the application form to take away and fill in at
 * home; prints an enquiry slip for the file months after the child has been
 * admitted; re-issues a form a parent has lost, at whatever step the record
 * has since reached. The filter answered all three by not listing the form —
 * not refusing it, not explaining, simply not showing it — and the fix at the
 * counter was Word.
 *
 * Nothing that protected anybody has been given up. The blank lines are still
 * named: `unresolvedTokens` warns by token after the merge, and a record
 * missing a field the design cannot go out without still stops at "not ready"
 * with the fields listed and a deliberate second click to override. What has
 * changed is who decides — the clerk holding the paper, rather than a column
 * set when the design was drawn.
 *
 * `stage` survives as a LABEL: the menu still says which step a form belongs
 * to, because that is genuinely useful. It no longer decides.
 */

/**
 * What was typed the last time these forms were printed.
 *
 * Read for the whole set at once rather than per record: a bulk preview of two
 * hundred applicants would otherwise be two hundred round trips before the
 * first page is drawn.
 */
async function savedAnswers(
  enquiryIds: string[],
  templateId: string,
): Promise<Map<string, Record<string, string>>> {
  const supabase = await createClient();

  /*
   * Every answer on each child's admission forms, not only this design's.
   *
   * It read `.eq('template_id', templateId)`, which is right about where an
   * answer is FILED and wrong about what a clerk has already told us. The
   * lines these boxes ask for are facts about the child — how the family heard
   * of the school, what the interview panel said, when to follow up — and a
   * registrar who typed one while producing the application form was asked for
   * it again, blank, by the enquiry form for the same child ten seconds later.
   * That is the re-typing this feature exists to end.
   *
   * This design's own answer still wins where both exist; see the fold below.
   */
  const { data } = await supabase
    .from('admission_form_answers')
    .select('enquiry_id, template_id, fields, updated_at')
    .in('enquiry_id', enquiryIds)
    .order('updated_at', { ascending: true });

  const byEnquiry = new Map<string, Record<string, string>>();

  // Oldest first, so a later write overwrites an earlier one …
  for (const row of data ?? []) {
    if (row.template_id === templateId) continue;
    const held = byEnquiry.get(row.enquiry_id) ?? {};
    for (const [token, value] of Object.entries((row.fields ?? {}) as Record<string, string>)) {
      if (typeof value === 'string' && value.trim()) held[token.toLowerCase()] = value;
    }
    byEnquiry.set(row.enquiry_id, held);
  }

  // … and this design's own row last, because an answer edited ON this form is
  // this form's answer. An empty one is kept as empty: a clerk who cleared a
  // remark that was wrong has to see it stay cleared, which is why this pass
  // does not skip blanks the way the carry-over above does.
  for (const row of data ?? []) {
    if (row.template_id !== templateId) continue;
    byEnquiry.set(row.enquiry_id, {
      ...(byEnquiry.get(row.enquiry_id) ?? {}),
      ...Object.fromEntries(
        Object.entries((row.fields ?? {}) as Record<string, string>).map(([token, value]) => [
          token.toLowerCase(),
          value,
        ]),
      ),
    });
  }

  return byEnquiry;
}

/**
 * Keep what was typed, so the next print of this form says the same thing.
 *
 * Upserted on the pair rather than inserted: printing a form again is the same
 * piece of paper being reprinted, not a second document, and a school that
 * corrects an interview remark wants the correction to BE the answer rather
 * than to sit next to the old one.
 *
 * A failure here is deliberately not fatal to the print. The clerk is standing
 * at a counter with a family in front of them; handing them the form and losing
 * the remark is recoverable, and refusing to print because a bookkeeping row
 * would not save is not.
 */
async function keepAnswers(
  schoolId: string,
  userId: string,
  templateId: string,
  byEnquiry: Record<string, Record<string, string>>,
): Promise<void> {
  const rows = Object.entries(byEnquiry)
    // A design that asks nothing has nothing to keep. An empty ANSWER is kept,
    // though, and that is not the same thing: a clerk who clears a remark that
    // was wrong has to see it stay cleared on the next print, and skipping the
    // write because everything came back blank would leave the old text in the
    // table to reappear a week later.
    .filter(([, fields]) => Object.keys(fields).length > 0)
    .map(([enquiryId, fields]) => ({
      school_id: schoolId,
      enquiry_id: enquiryId,
      template_id: templateId,
      fields,
      updated_by: userId,
    }));

  if (rows.length === 0) return;

  const supabase = await createClient();
  await supabase
    .from('admission_form_answers')
    .upsert(rows, { onConflict: 'enquiry_id,template_id' });
}

/**
 * One admission form as a preview: the design, the values, and the questions.
 *
 * ── Why admission forms did not have this ──────────────────────────────────
 * Letters and transfer certificates have asked for their unanswerable lines
 * since 0083. Admission forms never did: a token the record could not fill
 * printed as the literal text `{{interview_remarks}}` in the middle of an
 * application form, and the only warning was a toast counting how many had
 * done so — after the paper was already in the printer. The registrar's fix
 * was a pen, or Word.
 *
 * ── Why it needs only the read grant ───────────────────────────────────────
 * `print` gates producing the document. Looking at one on screen is looking at
 * a record the caller may already read, and requiring the print grant here
 * would mean a counter clerk could not check what a form says before asking
 * somebody who can print it to print it.
 */
export async function previewAdmissionDocument(
  input: unknown,
): Promise<ActionResult<PreviewBundle>> {
  const parsed = previewDocumentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('admissions');
    const supabase = await createClient();

    const loaded = await loadTemplate(parsed.data.templateId);
    if (!loaded.ok) return loaded;
    const { template, school } = loaded.data;

    const { data: enquiry } = await supabase
      .from('admission_enquiries')
      .select('*')
      .eq('id', parsed.data.enquiryId)
      .maybeSingle();

    // Out of scope reads as not found, as it does on the print path — a 403
    // would confirm that a child applied here (§21.3).
    if (!enquiry) return fail('That record was not found.');

    const saved = (await savedAnswers([enquiry.id], template.id)).get(enquiry.id) ?? {};

    return ok({
      templateName: template.name,
      pageSize: template.page_size as PageSize,
      documentCss: PREVIEW_CSS,
      documents: [
        previewFor(
          enquiry,
          school,
          template,
          saved,
          await answerShapes(template.kind),
          await sessionNames([enquiry.academic_session_id]),
        ),
      ],
    });
  } catch (error) {
    return failed(error, { action: 'saved' });
  }
}

/** The same, for a run — every applicant merged, to be stepped through. */
export async function previewAdmissionDocumentBulk(
  input: unknown,
): Promise<ActionResult<PreviewBundle>> {
  const parsed = bulkPreviewSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('admissions');
    const supabase = await createClient();

    const loaded = await loadTemplate(parsed.data.templateId);
    if (!loaded.ok) return loaded;
    const { template, school } = loaded.data;

    const { data: rows } = await supabase
      .from('admission_enquiries')
      .select('*')
      .in('id', parsed.data.enquiryIds);

    if (!rows || rows.length === 0) return fail('None of those records were found.');

    const saved = await savedAnswers(
      rows.map((row) => row.id),
      template.id,
    );

    // Merged in the order they were ticked, so stepping through the preview and
    // reading down the printed bundle are the same journey.
    const shapes = await answerShapes(template.kind);
    const sessions = await sessionNames(rows.map((row) => row.academic_session_id));

    const documents: PreviewDocument[] = [];
    for (const id of parsed.data.enquiryIds) {
      const enquiry = rows.find((row) => row.id === id);
      if (!enquiry) continue;
      documents.push(
        previewFor(enquiry, school, template, saved.get(enquiry.id) ?? {}, shapes, sessions),
      );
    }

    // Only reachable now if every id given was for a record that no longer
    // exists — the stage no longer excludes anybody. Said plainly rather than
    // in terms of a stage that is not deciding anything.
    if (documents.length === 0) {
      return fail('None of those records could be found.');
    }

    return ok({
      templateName: template.name,
      pageSize: template.page_size as PageSize,
      documentCss: PREVIEW_CSS,
      documents,
    });
  } catch (error) {
    return failed(error, { action: 'previewAdmissionDocumentBulk' });
  }
}

/**
 * The school's own shape for every question an admission form can ask.
 *
 * Loaded once per preview rather than per applicant: a bulk run of two hundred
 * would otherwise re-read the same two layouts two hundred times to draw the
 * same boxes.
 *
 * Empty for a letter or a certificate, which have no form behind them — those
 * keep the plain text box they have always had.
 */
async function answerShapes(kind: string): Promise<Map<string, AnswerShape>> {
  if (kind !== 'admission') return new Map();

  const [enquiry, application] = await Promise.all([
    getResolvedLayout('enquiry'),
    getResolvedLayout('application'),
  ]);

  return admissionAnswerShapes(enquiry, application);
}

/**
 * A dropdown's answer has to be one of its choices.
 *
 * ── Why the browser drawing a `<select>` is not enough ─────────────────────
 * The preview now asks a dropdown field with the school's own list of values,
 * and a `<select>` cannot produce anything outside it. But the answers arrive
 * as a plain `token -> string` map on a server action, and `formAnswerSchema`
 * checks only that they are strings under 500 characters. So the constraint
 * held for every person using the screen and for nobody bypassing it — which
 * is the only caller it needed to hold for.
 *
 * These answers are not cosmetic. They are stored against the child in
 * `admission_form_answers`, carried onto every later print of every form, and
 * handed to the family on their own copy from the portal. A Category reading
 * "OCB" outlives the afternoon it was typed.
 *
 * Refused rather than dropped. Silently printing a form with the field blank
 * would hand over a document that is missing a line nobody was told about.
 */
function offOptionAnswers(
  fields: Record<string, string>,
  shapes: Map<string, AnswerShape>,
): string[] {
  const wrong: string[] = [];

  for (const [token, value] of Object.entries(fields)) {
    if (!value) continue;

    const shape = shapes.get(token.toLowerCase());
    if (shape?.type !== 'select' || !shape.options?.length) continue;
    if (shape.options.some((option) => option.value === value)) continue;

    wrong.push(
      `“${tokenLabel(token)}” must be one of: ${shape.options.map((option) => option.label).join(', ')}.`,
    );
  }

  return wrong;
}

/**
 * The name of each record's admission session — "2026-2027", not a uuid.
 *
 * ── Why this was missing ───────────────────────────────────────────────────
 * `enquiryMergeValues` has always taken `sessionName` as an option, and two of
 * its three callers passed it: the family's copy from the portal, and the
 * admission receipt. This path — the OFFICE's own print of the very same form
 * — never did, so `{{academic_year}}` came out blank here and filled on the
 * parent's copy of the identical design. Two documents, one child, one design,
 * disagreeing about which year is being applied for.
 *
 * It stayed invisible because the field palette offered two hundred tokens
 * regardless of what an admission record could answer, so one more blank line
 * looked like all the others. The palette is the form now, `academic_year` is
 * on it, and a field the palette offers has to print.
 *
 * One query for the whole run, keyed by id: a bulk print of two hundred
 * applicants spans at most a couple of sessions.
 */
async function sessionNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0) return new Map();

  const supabase = await createClient();
  const { data } = await supabase.from('academic_sessions').select('id, name').in('id', wanted);

  return new Map((data ?? []).map((row) => [row.id, row.name]));
}

/** One applicant's preview page, built the same way in both preview paths. */
function previewFor(
  enquiry: Parameters<typeof enquiryMergeValues>[0],
  school: Loaded['school'],
  template: Loaded['template'],
  saved: Record<string, string>,
  shapes: Map<string, AnswerShape>,
  sessions: Map<string, string>,
): PreviewDocument {
  const values = enquiryMergeValues(enquiry, school, {
    sessionName: sessions.get(enquiry.academic_session_id ?? '') ?? null,
  });
  const rules = parseFillRules(template.fill_rules);
  const safeTemplate = sanitizeTemplateHtml(template.html);

  return {
    key: enquiry.id,
    subject: enquiry.student_name,
    // An admission form carries the applicant's own number rather than one
    // minted for the document: it is printed, not issued.
    documentNo: enquiry.application_no ?? enquiry.enquiry_no,
    html: safeTemplate,
    values,
    // Which tokens the design lets a typed answer beat the record on, so the
    // preview resolves a `data-fill="never"` place by the same rule the print
    // path will. See `fillablePreviewHtml`.
    overriding: [...overridingTokens(rules)],
    questions: unansweredTokens(safeTemplate, values, rules).map((token) => {
      const shape = shapes.get(token);
      return {
        token,
        label: tokenLabel(token),
        /*
          What was typed last time, else what the RECORD says — which is only
          ever something for an `always` field, and is the whole point of one:
          the box opens holding the recorded value, so it is amended rather
          than re-keyed from nothing by somebody reading it off the screen
          behind the dialog.
        */
        value: saved[token] ?? values[token] ?? '',
        /*
          The shape the school gave this field on its own form, where it gave
          one. A token the form does not carry — a declaration's `signed_on`,
          an `ask_` box the designer invented — has no shape and stays the
          plain text box it has always been.
        */
        ...(shape ? { type: shape.type, options: shape.options } : {}),
      };
    }),
  };
}

export async function renderAdmissionDocument(
  input: unknown,
): Promise<ActionResult<RenderedDocument>> {
  const parsed = printDocumentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    // `print` is its own grant. Someone who may read a record is not thereby
    // allowed to produce a signed-looking document from it.
    const session = await requirePage('admissions', 'print');
    const supabase = await createClient();

    const loaded = await loadTemplate(parsed.data.templateId);
    if (!loaded.ok) return loaded;
    const { template, school } = loaded.data;

    const { data: enquiry } = await supabase
      .from('admission_enquiries')
      .select('*')
      .eq('id', parsed.data.enquiryId)
      .maybeSingle();

    // Out of scope reads as not found, deliberately — a 403 would confirm the
    // record exists, which leaks that a child applied here (§21.3).
    if (!enquiry) return fail('That record was not found.');

    const issues = validateForPrint(enquiry as unknown as Record<string, unknown>, template.kind);
    if (issues.length > 0 && !parsed.data.force) {
      return fail(
        `This record is not ready to print: ${issues.map((i) => i.message).join(' ')}`,
        Object.fromEntries(issues.map((i) => [i.field, [i.message]])),
      );
    }

    const offOption = offOptionAnswers(parsed.data.fields, await answerShapes(template.kind));
    if (offOption.length > 0) return fail(offOption.join(' '));

    const sessions = await sessionNames([enquiry.academic_session_id]);
    const values = withTyped(
      enquiryMergeValues(enquiry, school, {
        sessionName: sessions.get(enquiry.academic_session_id ?? '') ?? null,
      }),
      parsed.data.fields,
      overridingTokens(parseFillRules(template.fill_rules)),
    );
    // Sanitised on render as well as on save: templates designed before the
    // sanitiser existed are already in the database, and a check that only runs
    // on the write path does nothing about them.
    const safeTemplate = sanitizeTemplateHtml(template.html);
    const body = renderTemplate(safeTemplate, values);
    /*
     * Both spellings, deliberately.
     *
     * This read `tokensIn`, which sees only `{{token}}`. Every admission form
     * a school has actually designed in this product is written in the Card
     * Code spelling — `$!{student_name}` — because that is what the designer's
     * own field palette inserts. So the count was always nought, the warning
     * never fired, and a form printed with six empty lines on it said nothing
     * at all. `$!` renders unknown tokens as blank by design, which is why
     * this warning is the only thing that would ever have told anyone.
     */
    const unresolved = unresolvedTokens(allTokensIn(safeTemplate), values);

    // After the merge succeeded, so a design that cannot be rendered does not
    // leave answers filed against a form nobody could produce.
    await keepAnswers(session.schoolId, session.userId, template.id, {
      [enquiry.id]: parsed.data.fields,
    });

    return ok({
      html: wrapForPrint(body, template.page_size, template.name, false),
      pageSize: template.page_size,
      templateName: template.name,
      skipped: [],
      unresolved,
      count: 1,
    });
  } catch (error) {
    return failed(error, { action: 'renderAdmissionDocument' });
  }
}

export async function renderAdmissionDocumentBulk(
  input: unknown,
): Promise<ActionResult<RenderedDocument>> {
  const parsed = bulkPrintSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admissions', 'print');
    const supabase = await createClient();

    const loaded = await loadTemplate(parsed.data.templateId);
    if (!loaded.ok) return loaded;
    const { template, school } = loaded.data;

    const { data: rows } = await supabase
      .from('admission_enquiries')
      .select('*')
      .in('id', parsed.data.enquiryIds);

    if (!rows || rows.length === 0) return fail('None of those records were found.');

    const safeTemplate = sanitizeTemplateHtml(template.html);
    // Both spellings — see `renderAdmissionDocument` for why `tokensIn` alone
    // silently reported nothing on every design a school has ever drawn here.
    const tokens = allTokensIn(safeTemplate);

    /*
      Every applicant's answers checked before the first page is drawn, rather
      than per record inside the loop. An off-list answer cannot come from the
      preview, so it is a malformed request and not a data-readiness problem —
      printing the other hundred and ninety-nine and reporting this one as
      "skipped" would file it beside "missing date of birth", which a registrar
      can act on and this is not.
    */
    const shapes = await answerShapes(template.kind);
    const sessions = await sessionNames(rows.map((row) => row.academic_session_id));
    const overriding = overridingTokens(parseFillRules(template.fill_rules));
    const offOption = Object.values(parsed.data.fieldsByEnquiry).flatMap((fields) =>
      offOptionAnswers(fields, shapes),
    );
    if (offOption.length > 0) return fail([...new Set(offOption)].join(' '));

    const pages: string[] = [];
    const printed: string[] = [];
    const skipped: RenderedDocument['skipped'] = [];
    const unresolved = new Set<string>();

    for (const enquiry of rows) {
      const reasons: string[] = [];

      if (!parsed.data.force) {
        for (const issue of validateForPrint(
          enquiry as unknown as Record<string, unknown>,
          template.kind,
        )) {
          reasons.push(`missing ${issue.label}`);
        }
      }

      if (reasons.length > 0) {
        skipped.push({ id: enquiry.id, name: enquiry.student_name, reasons });
        continue;
      }

      const values = withTyped(
        enquiryMergeValues(enquiry, school, {
          sessionName: sessions.get(enquiry.academic_session_id ?? '') ?? null,
        }),
        parsed.data.fieldsByEnquiry[enquiry.id] ?? {},
        overriding,
      );
      for (const token of unresolvedTokens(tokens, values)) unresolved.add(token);
      pages.push(`<div class="page">${renderTemplate(safeTemplate, values)}</div>`);
      printed.push(enquiry.id);
    }

    // Every skipped record is reported. A bulk print that silently drops eleven
    // of forty hall tickets is discovered at the exam hall.
    if (pages.length === 0) {
      return fail(
        `Nothing could be printed. ${skipped.length} record(s) were not ready: ` +
          skipped.map((s) => `${s.name} (${s.reasons.join(', ')})`).join('; '),
      );
    }

    // Only for the records that actually printed: a form skipped for being at
    // the wrong stage has no answers to keep, and filing them would mean the
    // day it IS printed it arrives pre-filled from a print that never happened.
    await keepAnswers(
      session.schoolId,
      session.userId,
      template.id,
      Object.fromEntries(
        printed.map((id) => [id, parsed.data.fieldsByEnquiry[id] ?? {}]),
      ),
    );

    return ok({
      html: wrapForPrint(pages.join('\n'), template.page_size, template.name, false),
      pageSize: template.page_size,
      templateName: template.name,
      skipped,
      unresolved: [...unresolved],
      count: pages.length,
    });
  } catch (error) {
    return failed(error, { action: 'renderAdmissionDocumentBulk' });
  }
}

/**
 * Wrap merged markup in a printable document.
 *
 * The only script is the print call itself, so a CSP forbidding everything else
 * still permits this window to do its one job.
 */
function wrapForPrint(
  body: string,
  pageSize: string,
  title: string,
  /**
   * Whether the document prints itself on load.
   *
   * False for everything the preview drives, which is now every form: it is
   * printed from a hidden frame on the page it was filled in on, and the same
   * string is what Download saves. A saved form that opens the print sheet
   * every time it is double-clicked is not a file a school can keep.
   */
  autoPrint = true,
): string {
  const size = PAGE_SIZE_CSS[pageSize] ? pageSize : 'A4';
  const safeTitle = title.replace(/[<>&"]/g, '');
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<title>${safeTitle}</title>`,
    `<style>${printCss(size)}</style>`,
    '</head><body>',
    body,
    autoPrint ? '<script>window.addEventListener("load",function(){window.print();});</script>' : '',
    '</body></html>',
  ].join('\n');
}
