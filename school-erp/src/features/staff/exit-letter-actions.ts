'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import {
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import type { PreviewBundle } from '@/features/templates/fill-preview';
import type { PrintableSheet } from '@/features/templates/print-sheet';
import { exitLetterValues, loadExitSubject } from '@/features/staff/exit-letter';
import { STAFF_EXIT_STARTERS } from '@/features/staff/exit-letter-starters';
import {
  loadStaffLetterTemplate,
  staffLetterHtml,
  staffLetterPreviewDocument,
} from '@/features/staff/letter-print';

/**
 * The letters that come out of a resignation.
 *
 * ── Why these are not `letter-actions.ts` ───────────────────────────────────
 * They issue the same kind of document through the same numbering and into the
 * same register, and they are still a different job. A staff letter is written
 * ABOUT a person; an exit letter is written about a person's DEPARTURE, and the
 * departure is a row with its own state — a relieving letter issued for
 * somebody who has not been relieved is a false statement on school letterhead,
 * and nothing in the general letters screen is in a position to notice.
 *
 * So the state check lives here, next to the merge that needs the same row.
 *
 * ── What is shared, deliberately ───────────────────────────────────────────
 * Everything after that: the same designs, the same `next_series_no`, the same
 * `issued_documents` row, the same preview shape. A relieving letter issued
 * from here appears in Staff → Letters and reprints from there like any other,
 * which is the point — an office that has issued one has one register to look
 * in, not two.
 */

const previewSchema = z.object({ exitId: z.uuid(), templateId: z.uuid() });

const issueSchema = z.object({
  exitId: z.uuid(),
  templateId: z.uuid(),
  fields: z.record(z.string().max(60), z.string().max(500)).default({}),
});

/**
 * Whether an exit is far enough along for a given design, and why not.
 *
 * ── Why the rule is matched on the design's NAME ───────────────────────────
 * Because the design belongs to the school the moment it is created, and may be
 * renamed, reworded or replaced. There is no column saying "this one is a
 * relieving letter", and inventing one would make every school's own letters
 * second-class — a school that writes its own three would find them ungoverned
 * while ours were governed. A renamed design simply stops being recognised and
 * falls to the general rule, which is the safe direction to fail: the school
 * chose the words on it and knows when it issues it.
 *
 * ── The three rules ────────────────────────────────────────────────────────
 * A refused resignation gets nothing at all — there is no departure to write
 * about. Our two relieving-flavoured designs state that somebody has been
 * relieved of their duties, so they wait for that to be true. The acceptance
 * letter states that the management has accepted a resignation, so it waits for
 * somebody to have accepted it; issuing it off a request nobody has decided is
 * the school committing itself in writing to a decision it has not taken.
 */
function stateRefusal(templateName: string, status: string): string | null {
  if (status === 'rejected') {
    return 'This resignation was refused, so there is nothing to issue a letter about.';
  }

  const starter = STAFF_EXIT_STARTERS.find((entry) => entry.name === templateName);
  if (!starter) return null;

  if (starter.from === 'relieved' && status !== 'relieved') {
    return status === 'approved'
      ? `“${templateName}” states that somebody has been relieved of their duties. Relieve them first — the button is on this row — and the letter will say a true thing.`
      : 'A letter of this kind is issued after somebody has been relieved. This resignation has not even been approved yet.';
  }

  if (starter.from === 'approved' && status === 'requested') {
    return `“${templateName}” says the management has accepted this resignation. Nobody has decided it yet.`;
  }

  return null;
}

/**
 * The letter as it will read, with the resignation merged in.
 *
 * Nothing is numbered and nothing is written. Read permission is enough — this
 * is a view of two records the caller may already read.
 */
export async function staffExitLetterPreview(input: unknown): Promise<ActionResult<PreviewBundle>> {
  const parsed = previewSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('staff');

    const subject = await loadExitSubject(parsed.data.exitId);
    if (!subject) return fail('That resignation is no longer on record.');

    const template = await loadStaffLetterTemplate(parsed.data.templateId);
    if (!template) return fail('That letter design is no longer active.');
    if (template.html.trim().length === 0) {
      return fail(
        `“${template.name}” has no design yet. Lay it out under Settings → Staff letters first.`,
      );
    }

    const refusal = stateRefusal(template.name, subject.exit.status);
    if (refusal) return fail(refusal);

    const document = await staffLetterPreviewDocument(
      subject.staffId,
      template,
      // What was typed the last time a letter was issued for this exit. A
      // school issuing an acceptance and then a relieving letter answers
      // "Conduct" once; the second preview opens with it already filled in.
      (subject.exit.certificate_fields ?? {}) as Record<string, string>,
      null,
      exitLetterValues(subject),
    );
    if (!document) return fail('That member of staff no longer exists.');

    return ok({
      templateName: template.name,
      pageSize: template.page_size,
      documents: [document],
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'staffExitLetterPreview' });
  }
}

/**
 * Number it, record it, and hand the markup back to the preview.
 *
 * One call does the minting, the register row and the merge — the same
 * discipline as every other issue path, so a blocked print window cannot leave
 * a numbered certificate nobody has seen.
 *
 * What was typed is kept twice on purpose: on `issued_documents.fields`, which
 * is what a reprint reads, and on `staff_exits.certificate_fields`, which is
 * what the NEXT letter about this departure opens with. They answer different
 * questions and neither can be derived from the other.
 */
export async function issueStaffExitLetter(
  input: unknown,
): Promise<ActionResult<PrintableSheet & { letterNo: string }>> {
  const parsed = issueSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('staff', 'edit');
    const supabase = await createClient();

    const subject = await loadExitSubject(parsed.data.exitId);
    if (!subject) return fail('That resignation is no longer on record.');

    const template = await loadStaffLetterTemplate(parsed.data.templateId);
    if (!template) return fail('That letter design is no longer active.');
    if (template.html.trim().length === 0) {
      return fail(
        `“${template.name}” has no design yet. Lay it out under Settings → Staff letters first.`,
      );
    }

    const refusal = stateRefusal(template.name, subject.exit.status);
    if (refusal) return fail(refusal);

    const { data: letterNo, error: numberError } = await supabase.rpc('next_series_no', {
      p_school_id: session.schoolId,
      p_doc_type: 'staff_letter',
      p_template: template.name,
      p_class: subject.department,
      p_fee_type: null,
      p_fee_category: null,
      p_template_id: template.id,
      p_class_id: null,
    });
    if (numberError) return failed(numberError, { action: 'issueStaffExitLetter' });

    const sheet = await staffLetterHtml(
      subject.staffId,
      template,
      letterNo as string,
      parsed.data.fields,
      // Printed and saved from the preview it was issued on, so the document
      // does not open a print sheet of its own. See `documentSheet`.
      { autoPrint: false },
      exitLetterValues(subject),
    );
    if (!sheet) return fail('That member of staff no longer exists.');

    const { error } = await supabase.from('issued_documents').insert({
      school_id: session.schoolId,
      staff_id: subject.staffId,
      kind: 'letter',
      template_id: template.id,
      template_name: template.name,
      department: subject.department,
      document_no: letterNo as string,
      fields: parsed.data.fields,
      issued_by: session.userId,
    });
    if (error) return failed(error, { action: 'issueStaffExitLetter' });

    /*
     * Blanks are not answers.
     *
     * A design that asks four questions and gets one typed answer sends three
     * empty strings, and carrying those forward would file "the clerk left
     * qualification blank" as if it were a decision — the next letter would open
     * with an empty box that has been pre-answered with nothing, which is
     * indistinguishable from an unasked question and stops the record ever
     * filling it in. `issued_documents.fields` keeps them: that is a record of
     * what this letter said, and it said nothing there.
     *
     * Best effort, and deliberately not fatal: the letter is issued and in the
     * clerk's hand. Failing the whole call because a convenience for the NEXT
     * letter could not be saved would mean re-issuing a numbered document.
     */
    const answered = Object.fromEntries(
      Object.entries(parsed.data.fields).filter(([, value]) => value.trim().length > 0),
    );

    if (Object.keys(answered).length > 0) {
      await supabase
        .from('staff_exits')
        .update({
          certificate_fields: {
            ...((subject.exit.certificate_fields ?? {}) as Record<string, string>),
            ...answered,
          },
        })
        .eq('id', subject.exit.id);
    }

    revalidatePath('/staff/exits');
    revalidatePath('/staff/letters');
    return ok({ ...sheet, letterNo: letterNo as string });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'issueStaffExitLetter' });
  }
}

/**
 * Put the three sample designs into the school's own gallery.
 *
 * ── Why this exists on the exits register ──────────────────────────────────
 * Because that is where somebody discovers they are missing. The register's
 * only offer used to be a link to Staff → Letters, which on a school that had
 * never opened the designer is an empty gallery and a CKEditor page — an hour's
 * work, in front of a teacher waiting at the counter for a relieving letter.
 *
 * One press, three designs, immediately issuable and immediately editable. They
 * are ordinary templates from that moment: renamed, reworded and versioned like
 * anything the school laid out itself.
 *
 * ── Why it skips rather than refuses ───────────────────────────────────────
 * A school that added the samples, renamed "Relieving Letter" and pressed the
 * button again should get the two it is missing, not an error about the one it
 * has. Names already taken are left exactly as they are — nothing here
 * overwrites a design somebody has edited.
 */
export async function addStaffExitLetterSamples(): Promise<ActionResult<{ added: string[] }>> {
  try {
    const session = await requirePage('staff', 'edit');
    const supabase = await createClient();

    const { data: existing } = await supabase
      .from('document_templates')
      .select('name')
      .eq('kind', 'staff_letter');

    const taken = new Set((existing ?? []).map((row) => row.name));
    const wanted = STAFF_EXIT_STARTERS.filter((starter) => !taken.has(starter.name));

    if (wanted.length === 0) {
      return fail('The school already has all three of these designs.');
    }

    const { error } = await supabase.from('document_templates').insert(
      wanted.map((starter) => ({
        school_id: session.schoolId,
        kind: 'staff_letter' as const,
        name: starter.name,
        page_size: 'A4' as const,
        // Sanitised on the way in like any other save: what the designer will
        // open is exactly what was stored, not a richer thing that renders
        // differently the first time somebody edits it.
        html: sanitizeTemplateHtml(starter.html),
        is_active: true,
      })),
    );
    if (error) return failed(error, { action: 'addStaffExitLetterSamples' });

    revalidatePath('/staff/exits');
    revalidatePath('/staff/letters');
    revalidatePath('/settings/staff-letters');
    return ok({ added: wanted.map((starter) => starter.name) });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'addStaffExitLetterSamples' });
  }
}
