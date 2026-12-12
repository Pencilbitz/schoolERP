import { fail, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import {
  enquiryMergeValues,
  pageSheet,
  renderTemplate,
  withTyped,
} from '@/features/templates/merge';
import { loadPortalSchool } from '@/features/admission/portal/config';
import { portalStatusSchema } from '@/features/admission/portal/schema';

/**
 * The family's own copy of their form, built once for every way of handing it
 * over.
 *
 * ── Why this is not in `actions.ts` ────────────────────────────────────────
 * Because two things need it and only one of them is a server action. Reading
 * the form on screen is an action — it answers with markup, which is JSON. But
 * SAVING it is a file, and a file comes back as bytes with a
 * `Content-Disposition`, which is a route handler's job and not something a
 * server action can do. A `'use server'` module may export only async
 * functions, so a route handler importing one would be importing an action
 * boundary to get at a helper.
 *
 * Both callers therefore come here, and the important consequence is that the
 * document a parent READS and the document a parent SAVES are the same bytes
 * merged by the same code. Two builders would be two documents that disagree,
 * and the copy a family carries to the counter has to be the one the school
 * thinks it issued.
 *
 * ── What decides whether any of this happens ───────────────────────────────
 * `portal_printable`, and nothing here. The caller is anonymous — a reference
 * and a phone number, not a session — and `document_templates`, `schools` and
 * `admission_enquiries` are all denied to `anon` by RLS, correctly. So the
 * permission question is asked first, by the RPC, which checks the reference
 * against the phone, the school's setting, and whether this design applies at
 * the stage the record has actually reached. Only once it has said yes does
 * anything below read a row with the service role, and it reads exactly the
 * record the RPC named.
 */

/** What the school lets the family do with their form. */
export type PortalPdfMode = 'download' | 'preview' | 'hidden';

export interface PortalDocument {
  html: string;
  /** The design's name, as the school titled it. */
  name: string;
  /** The applicant, for the file name a parent will look for in March. */
  subject: string;
  /** The reference the school will ask for on the phone. */
  reference: string;
  mode: PortalPdfMode;
  pageSize: string;
}

/**
 * Merge this family's record onto this design.
 *
 * `standalone` decides how the page is dressed, and it is the only difference
 * between the two endings. A document being read in a tab gets a grey desk and
 * a white sheet with a shadow on it, because that is what tells a parent on a
 * phone where the page ends. A document going to the PDF renderer gets none of
 * that — the renderer draws the page boundary itself, and a drop shadow around
 * a sheet inside a sheet is how a PDF comes out looking like a screenshot of a
 * web page.
 */
export async function buildPortalDocument(
  reference: string,
  phone: string,
  templateId: string,
  code: string | undefined,
  standalone: boolean,
): Promise<ActionResult<PortalDocument>> {
  const parsed = portalStatusSchema.safeParse({ phone });
  if (!parsed.success) return invalid(parsed.error);

  const school = await loadPortalSchool(code);
  if (!school) return fail('This admission form is not available at the moment.');

  const supabase = await createClient();

  // The gate. Everything below trusts this and nothing else.
  const { data: allowed } = await supabase.rpc('portal_printable', {
    p_school_id: school.schoolId,
    p_phone: parsed.data.phone,
    p_reference: reference,
  });

  if (!allowed) return fail('No form is available to print for this application.');

  // The template has to be one this family was actually offered. A template id
  // is a value the browser sent, and the list above is what makes it a choice
  // rather than an assertion.
  const offered = (allowed.templates ?? []).find(
    (entry: { id: string }) => entry.id === templateId,
  );
  if (!offered) return fail('That form is not available for this application.');

  const admin = createAdminClient();

  const [{ data: template }, { data: record }, { data: schoolRow }, { data: answers }] =
    await Promise.all([
      admin
        .from('document_templates')
        .select('id, name, html, page_size, is_active')
        .eq('id', templateId)
        .eq('school_id', school.schoolId)
        .maybeSingle(),
      admin.from('admission_enquiries').select('*').eq('id', allowed.enquiry_id).maybeSingle(),
      admin
        .from('schools')
        .select('name, address, phone, email, board')
        .eq('id', school.schoolId)
        .maybeSingle(),
      /*
       * What the office typed onto this form for this child.
       *
       * The lines a design asks for that no column answers — an interview
       * remark, how the family heard of the school, a follow-up date — are
       * typed on the preview and kept against the pair, so the next print says
       * the same thing. They were not read here, which meant the family's copy
       * of a form was quietly a DIFFERENT DOCUMENT from the office's: same
       * design, same child, and the half-dozen lines a person had filled in
       * blank on the one the parent holds.
       *
       * Every answer on this child's admission forms, not only this design's,
       * newest first — a school that typed a remark while printing the
       * application form should not be asked for it again by the enquiry form.
       * This design's own answer wins; see the fold below.
       */
      admin
        .from('admission_form_answers')
        .select('template_id, fields, updated_at')
        .eq('school_id', school.schoolId)
        .eq('enquiry_id', allowed.enquiry_id)
        .order('updated_at', { ascending: false }),
    ]);

  if (!template || template.is_active === false || !record || !schoolRow) {
    return fail('That form could not be produced. Please call the school office.');
  }

  /*
   * A design nobody has drawn yet.
   *
   * Said plainly rather than produced: an empty template merges to an empty
   * page, and a parent who presses Download and receives a blank sheet with
   * their child's name nowhere on it has been told the school lost their
   * application. The office can see the design is empty; the family cannot.
   */
  if (!(template.html ?? '').trim()) {
    return fail(
      `“${template.name}” has not been designed yet. Please call the school office for a copy.`,
    );
  }

  const values = withTyped(
    enquiryMergeValues(record, schoolRow, { sessionName: school.sessionName }),
    typedFor(answers ?? [], templateId),
  );
  const page = pageSheet(template.page_size);

  // Sanitised with the same helper the office's print path uses. The HTML is a
  // school's own designed template, not a stranger's input — but it is stored
  // markup rendered into a page, and stored markup gets sanitised.
  const body = sanitizeTemplateHtml(renderTemplate(template.html, values));

  const desk = standalone
    ? `html,body { margin:0; padding:0; background:#f3f4f6; }
       .sheet {
         width: ${page.width}; min-height: ${page.minHeight};
         margin: 12px auto; padding: 12mm; background:#fff; box-sizing: border-box;
         box-shadow: 0 1px 4px rgba(0,0,0,.18);
       }
       @media print { body { background:#fff; } .sheet { margin:0; box-shadow:none; } }`
    : `html,body { margin:0; padding:0; background:#fff; }
       .sheet { padding: 12mm; box-sizing: border-box; }`;

  const html = [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<title>${escapeText(template.name)}</title>`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style>
      @page { size: ${template.page_size ?? 'A4'}; margin: 12mm; }
      body { font-family: Arial, Helvetica, sans-serif; color:#111; }
      table { border-collapse: collapse; }
      td,th { padding: 4px 8px; }
      img { max-width: 100%; }
      ${desk}
    </style>`,
    '</head><body>',
    `<div class="sheet">${body}</div>`,
    '</body></html>',
  ].join('');

  return ok({
    html,
    name: template.name,
    subject: record.student_name ?? 'Applicant',
    reference: allowed.reference ?? reference,
    mode: allowed.mode,
    pageSize: template.page_size ?? 'A4',
  });
}

/**
 * One set of answers for this child, this design's own winning.
 *
 * Folded oldest-first so that later writes overwrite earlier ones, then this
 * template's own row laid on top — so a remark typed once on any of a child's
 * admission forms reaches all of them, while a design whose own answer was
 * edited keeps the edit. The caller applies them with `withTyped`, which fills
 * only tokens the record left empty, so none of this can contradict a column.
 */
function typedFor(
  rows: { template_id: string; fields: unknown }[],
  templateId: string,
): Record<string, string> {
  const folded: Record<string, string> = {};

  for (const row of [...rows].reverse()) {
    if (row.template_id === templateId) continue;
    for (const [token, value] of Object.entries((row.fields ?? {}) as Record<string, string>)) {
      if (typeof value === 'string' && value.trim()) folded[token.toLowerCase()] = value;
    }
  }

  const own = rows.find((row) => row.template_id === templateId);
  for (const [token, value] of Object.entries((own?.fields ?? {}) as Record<string, string>)) {
    if (typeof value === 'string' && value.trim()) folded[token.toLowerCase()] = value;
  }

  return folded;
}

/** The document title is the only place a template name reaches raw markup. */
function escapeText(value: string): string {
  return value.replace(/[&<>"]/g, (char) =>
    char === '&' ? '&amp;' : char === '<' ? '&lt;' : char === '>' ? '&gt;' : '&quot;',
  );
}
