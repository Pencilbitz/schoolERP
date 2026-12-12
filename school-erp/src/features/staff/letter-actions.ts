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
import { likeOperand } from '@/lib/db/filter-text';
import { mapWithLimit } from '@/lib/db/map-with-limit';
import { createClient } from '@/lib/supabase/server';
import { fullName } from '@/lib/format';
import { documentSheet, type PrintableSheet } from '@/features/templates/print-sheet';
import {
  loadStaffIdCardDesigns,
  staffCardRun,
  staffIdCardBundle,
  staffIdCardGroups,
  staffIdCardSheet,
  staffIdCardValues,
  type StaffCardRun,
} from '@/features/staff/id-card-print';
import {
  loadStaffLetterTemplate,
  staffLetterBody,
  staffLetterHtml,
  staffLetterPreviewDocument,
} from '@/features/staff/letter-print';
import type { PreviewBundle, PreviewDocument } from '@/features/templates/fill-preview';

/**
 * Issuing letters to staff.
 *
 * The same three rules as the students' register, for the same reasons: the
 * number is minted and the row written in one call so a blocked print window
 * cannot leave a numbered certificate nobody has seen; a reissue prints under
 * the number already on the paper; and what somebody typed is kept, so the
 * reprint says what the original said.
 */

const generateSchema = z.object({
  staffId: z.uuid(),
  templateId: z.uuid(),
  fields: z.record(z.string().max(60), z.string().max(500)).default({}),
});

const batchSchema = z.object({
  templateId: z.uuid(),
  department: z.string().trim().max(80).nullable().default(null),
  staffIds: z.array(z.uuid()).min(1, 'Nobody is ticked').max(200),
  /**
   * What was typed on each person's own page, keyed by staff id — see the
   * students' batch for why this is not one map for the whole run. A relieving
   * letter's reason is about a person, and one reason for a department is a
   * department nobody left individually.
   */
  fieldsByStaff: z.record(z.uuid(), z.record(z.string().max(60), z.string().max(500))).default({}),
});

export interface StaffCandidate {
  id: string;
  name: string;
  employeeNo: string | null;
  role: string | null;
}

/*
 * The series a staff letter is numbered under, and the prefix it prints with,
 * were computed here — three initials of the design, then six of the department.
 * Both moved into the database in 0089, which numbers every document in the
 * product through one allocator: `next_series_no(school, 'staff_letter', design,
 * department)` returns the same EXP/SCIENC/001 this code did, off the same
 * counter, and a school can now change the shape of it on the numbering screen.
 */

/** Who a letter can be written for. Active staff, twenty at a time. */
export async function findStaffCandidates(input: unknown): Promise<ActionResult<StaffCandidate[]>> {
  const parsed = z
    .object({
      q: z.string().trim().max(60).default(''),
      department: z.string().trim().max(80).nullable().default(null),
    })
    .safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('staff');
    const supabase = await createClient();

    let query = supabase
      .from('staff')
      .select('id, first_name, last_name, employee_no, designation')
      .eq('status', 'active');

    if (parsed.data.department) query = query.eq('department', parsed.data.department);

    const term = (parsed.data.q).trim().slice(0, 60);
  const like = likeOperand(term);
    if (term.length >= 2) {
      query = query.or(
        [
          `first_name.ilike.${like}`,
          `last_name.ilike.${like}`,
          `employee_no.ilike.${like}`,
        ].join(','),
      );
    }

    const { data, error } = await query.order('first_name').limit(20);
    if (error) return failed(error, { action: 'findStaffCandidates' });

    return ok(
      (data ?? []).map((row) => ({
        id: row.id,
        name: fullName(row.first_name, row.last_name),
        employeeNo: row.employee_no,
        role: row.designation,
      })),
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'findStaffCandidates' });
  }
}

/** The whole department, for a bulk run. */
export async function staffBatchRoll(input: unknown): Promise<ActionResult<StaffCandidate[]>> {
  const parsed = z
    .object({ department: z.string().trim().max(80).nullable().default(null) })
    .safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('staff');
    const supabase = await createClient();

    let query = supabase
      .from('staff')
      .select('id, first_name, last_name, employee_no, designation')
      .eq('status', 'active');

    if (parsed.data.department) query = query.eq('department', parsed.data.department);

    const { data, error } = await query.order('first_name').limit(300);
    if (error) return failed(error, { action: 'staffBatchRoll' });

    return ok(
      (data ?? []).map((row) => ({
        id: row.id,
        name: fullName(row.first_name, row.last_name),
        employeeNo: row.employee_no,
        role: row.designation,
      })),
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'staffBatchRoll' });
  }
}

/**
 * The letter as it will read, before it is a letter.
 *
 * Nothing is numbered and nothing is written — see the students' equivalent.
 * Read permission is enough, because a preview is a view of a record the caller
 * may already read; issuing it is what needs `edit`.
 */
export async function staffLetterPreview(input: unknown): Promise<ActionResult<PreviewBundle>> {
  const parsed = z.object({ staffId: z.uuid(), templateId: z.uuid() }).safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('staff');

    const template = await loadStaffLetterTemplate(parsed.data.templateId);
    if (!template) return fail('That letter design is no longer active.');
    if (template.html.trim().length === 0) {
      return fail(
        `“${template.name}” has no design yet. Lay it out under Settings → Staff letters first.`,
      );
    }

    const document = await staffLetterPreviewDocument(parsed.data.staffId, template);
    if (!document) return fail('That member of staff no longer exists.');

    return ok({
      templateName: template.name,
      pageSize: template.page_size,
      documents: [document],
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'staffLetterPreview' });
  }
}

/** A whole department's run, previewed a person at a time. */
export async function staffLetterBatchPreview(
  input: unknown,
): Promise<ActionResult<PreviewBundle>> {
  const parsed = z
    .object({ templateId: z.uuid(), staffIds: z.array(z.uuid()).min(1).max(200) })
    .safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('staff');

    const template = await loadStaffLetterTemplate(parsed.data.templateId);
    if (!template) return fail('That letter design is no longer active.');
    if (template.html.trim().length === 0) return fail(`“${template.name}” has no design yet.`);

    // A few at a time, in the order they were ticked. Nothing is written here
    // and one letter's merge has nothing to do with the next one's.
    const previews = await mapWithLimit(parsed.data.staffIds, (staffId) =>
      staffLetterPreviewDocument(staffId, template),
    );
    const documents: PreviewDocument[] = previews.filter(
      (document): document is PreviewDocument => Boolean(document),
    );

    if (documents.length === 0) return fail('None of those people are on the staff any more.');

    return ok({ templateName: template.name, pageSize: template.page_size, documents });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'staffLetterBatchPreview' });
  }
}

/** Mint a number, record the letter, and hand back the sheet to print. */
export async function generateStaffLetter(
  input: unknown,
): Promise<ActionResult<PrintableSheet & { letterNo: string }>> {
  const parsed = generateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('staff', 'edit');
    const supabase = await createClient();

    const template = await loadStaffLetterTemplate(parsed.data.templateId);
    if (!template) return fail('That letter design is no longer active.');
    if (template.html.trim().length === 0) {
      return fail(
        `“${template.name}” has no design yet. Lay it out under Settings → Staff letters first.`,
      );
    }

    const { data: staff } = await supabase
      .from('staff')
      .select('id, department')
      .eq('id', parsed.data.staffId)
      .maybeSingle();

    if (!staff) return fail('That member of staff no longer exists.');

    const { data: letterNo, error: numberError } = await supabase.rpc('next_series_no', {
      p_school_id: session.schoolId,
      p_doc_type: 'staff_letter',
      p_template: template.name,
      p_class: staff.department,
      // A department is a string on the staff record rather than a row with an
      // id, so a named run claims staff letters by DESIGN only. The names still
      // decide the number and the counter, exactly as 0088 left them.
      p_fee_type: null,
      p_fee_category: null,
      p_template_id: template.id,
      p_class_id: null,
    });
    if (numberError) return failed(numberError, { action: 'generateStaffLetter' });

    // Printed and saved from the preview it was issued on, so the document does
    // not open a print sheet of its own. See `documentSheet`.
    const sheet = await staffLetterHtml(
      staff.id,
      template,
      letterNo as string,
      parsed.data.fields,
      { autoPrint: false },
    );
    if (!sheet) return fail('That member of staff no longer exists.');

    const { error } = await supabase.from('issued_documents').insert({
      school_id: session.schoolId,
      staff_id: staff.id,
      kind: 'letter',
      template_id: template.id,
      template_name: template.name,
      department: staff.department,
      document_no: letterNo as string,
      fields: parsed.data.fields,
      issued_by: session.userId,
    });
    if (error) return failed(error, { action: 'generateStaffLetter' });

    revalidatePath('/staff/letters');
    return ok({ ...sheet, letterNo: letterNo as string });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'generateStaffLetter' });
  }
}

/** Print a staff letter the school has already issued, under its own number. */
export async function reprintStaffLetter(letterId: string): Promise<ActionResult<PrintableSheet>> {
  try {
    await requirePage('staff', 'print');
    const supabase = await createClient();

    const { data: letter } = await supabase
      .from('issued_documents')
      .select('staff_id, template_id, template_name, document_no, fields')
      .eq('id', letterId)
      .eq('kind', 'letter')
      .maybeSingle();

    if (!letter) return fail('That letter is no longer on record.');
    if (!letter.staff_id) return fail('That letter was not issued to a member of staff.');
    if (!letter.template_id) {
      return fail('The design this letter used has been removed, so it cannot be remade.');
    }

    const template = await loadStaffLetterTemplate(letter.template_id);
    if (!template) {
      return fail(`“${letter.template_name ?? 'That design'}” is no longer active.`);
    }

    const sheet = await staffLetterHtml(
      letter.staff_id,
      template,
      letter.document_no,
      (letter.fields ?? {}) as Record<string, string>,
      // Printed from a frame on the register, and the same string is what
      // Download saves. See `documentSheet`.
      { autoPrint: false },
    );
    if (!sheet) return fail('That member of staff no longer exists.');

    return ok(sheet);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reprintStaffLetter' });
  }
}

/**
 * One design, one department, many people — numbered individually, printed as
 * one document.
 */
export async function generateStaffLetterBatch(
  input: unknown,
): Promise<ActionResult<PrintableSheet & { count: number }>> {
  const parsed = batchSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('staff', 'edit');
    const supabase = await createClient();

    const template = await loadStaffLetterTemplate(parsed.data.templateId);
    if (!template) return fail('That letter design is no longer active.');
    if (template.html.trim().length === 0) {
      return fail(`“${template.name}” has no design yet.`);
    }

    const { data: people } = await supabase
      .from('staff')
      .select('id, first_name, last_name, department')
      .in('id', parsed.data.staffIds);

    if (!people?.length) return fail('None of those people are on the staff any more.');

    const ordered = parsed.data.staffIds
      .map((id) => people.find((row) => row.id === id))
      .filter((row): row is NonNullable<typeof row> => Boolean(row));

    const bodies: string[] = [];
    const rows = [];

    for (const person of ordered) {
      const { data: letterNo, error: numberError } = await supabase.rpc('next_series_no', {
        p_school_id: session.schoolId,
        p_doc_type: 'staff_letter',
        p_template: template.name,
        p_class: person.department,
        p_fee_type: null,
        p_fee_category: null,
        p_template_id: template.id,
        p_class_id: null,
      });
      if (numberError) return failed(numberError, { action: 'generateStaffLetterBatch' });

      const fields = parsed.data.fieldsByStaff[person.id] ?? {};
      const merged = await staffLetterBody(person.id, template, letterNo as string, fields);
      if (!merged) continue;

      bodies.push(merged.body);
      rows.push({
        school_id: session.schoolId,
        staff_id: person.id,
        kind: 'letter' as const,
        template_id: template.id,
        template_name: template.name,
        department: person.department,
        document_no: letterNo as string,
        fields,
        issued_by: session.userId,
      });
    }

    if (rows.length === 0) return fail('Nothing could be merged for those people.');

    const scope = parsed.data.department ?? 'All staff';

    const { data: batch, error: batchError } = await supabase
      .from('document_batches')
      .insert({
        school_id: session.schoolId,
        subject_type: 'staff',
        kind: 'letter',
        template_id: template.id,
        template_name: template.name,
        scope_label: scope,
        count: rows.length,
        created_by: session.userId,
      })
      .select('id')
      .single();
    if (batchError) return failed(batchError, { action: 'generateStaffLetterBatch' });

    const { error } = await supabase
      .from('issued_documents')
      .insert(rows.map((row) => ({ ...row, batch_id: batch.id })));
    if (error) return failed(error, { action: 'generateStaffLetterBatch' });

    revalidatePath('/staff/letters');
    return ok({
      ...documentSheet(
        bodies,
        template.page_size,
        `${template.name} — ${scope} (${rows.length})`,
        { autoPrint: false },
      ),
      count: rows.length,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'generateStaffLetterBatch' });
  }
}

/**
 * Hand a whole run over again, as one document.
 *
 * The students' register has had this since bulk runs existed; the staff one
 * recorded its batches in `document_batches` and then had no screen that could
 * read them back, so a department's twelve experience certificates could only
 * be reprinted twelve times, one row at a time, through twelve print sheets.
 *
 * Merged again from the records rather than stored as a file — a corrected
 * spelling comes through on the reprint — and the one thing that must NOT
 * change, each letter's own number, is read back rather than reallocated. So a
 * reprinted bundle is the SAME twelve certificates, not twelve new ones.
 */
export async function reprintStaffLetterBatch(batchId: string): Promise<ActionResult<PrintableSheet>> {
  try {
    await requirePage('staff', 'print');
    const supabase = await createClient();

    const { data: batch } = await supabase
      .from('document_batches')
      .select('id, template_id, template_name, scope_label')
      .eq('id', batchId)
      .eq('subject_type', 'staff')
      .maybeSingle();

    if (!batch) return fail('That run is no longer on record.');
    if (!batch.template_id) {
      return fail('The design this run used has been removed, so it cannot be remade.');
    }

    const template = await loadStaffLetterTemplate(batch.template_id);
    if (!template) return fail(`“${batch.template_name ?? 'That design'}” is no longer active.`);

    const { data: documents } = await supabase
      .from('issued_documents')
      .select('staff_id, document_no, fields')
      .eq('batch_id', batchId)
      .order('document_no');

    const bodies: string[] = [];
    for (const document of documents ?? []) {
      if (!document.staff_id) continue;
      const merged = await staffLetterBody(
        document.staff_id,
        template,
        document.document_no,
        (document.fields ?? {}) as Record<string, string>,
      );
      if (merged) bodies.push(merged.body);
    }

    if (bodies.length === 0) {
      return fail('Everybody in this run has since been removed from the staff.');
    }

    return ok(
      documentSheet(
        bodies,
        template.page_size,
        `${batch.template_name ?? 'Letters'} — ${batch.scope_label ?? ''} (${bodies.length})`,
        // Printed from a frame on the register, and the same string is what
        // Download saves. See `documentSheet`.
        { autoPrint: false },
      ),
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reprintStaffLetterBatch' });
  }
}

/* -------------------------------------------------------------------------- */
/* Identity cards                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Print staff cards, one or a department's worth, as a sheet.
 *
 * On `print`, not `edit`: nothing is written. A card is a rendering of the
 * record rather than a record of its own, and reprinting a lost card is not an
 * event the school needs a row for — the same call the students' cards make.
 */
/**
 * How many staff cards one bulk run may lay out.
 *
 * Smaller than the students' six hundred for the only reason that matters: no
 * staffroom is that size, so a run asking for more of them is a mistake rather
 * than a school.
 */
const STAFF_BULK_LIMIT = 400;

/**
 * What stops a run that spans designs of different SHAPES.
 *
 * A staff card is mapped by department (0533), so one run may print on two
 * designs — and that is fine while they agree on the paper, because a bundle
 * is one document with one `@page` rule. Two designs on different paper cannot
 * share a document at all: whichever is used, half the cards come out the
 * wrong size, and the office finds that with a guillotine. Refused with both
 * names, because the way out is to print them as two runs.
 */
function paperClash(designs: { name: string; page_size: string }[]): string | null {
  const papers = [...new Set(designs.map((design) => design.page_size))];
  if (papers.length < 2) return null;

  const named = designs
    .map((design) => `“${design.name}” (${design.page_size})`)
    .join(' and ');

  return (
    `This run spans ${named}, which cannot go in one document — the paper size ` +
    'belongs to the whole document, not to a page of it. Print one department ' +
    'at a time, or put both designs on the same page size.'
  );
}

/** The sentence for departments no design reaches. */
function unservedNote(unserved: string[]): string {
  const named = unserved.map((name) => `“${name}”`).join(', ');
  return (
    `No staff identity card is mapped to ${named}, and no design is left unmapped ` +
    'to serve them. Map a design to them under Settings → Staff identity card, ' +
    'or leave one design mapped to no department at all — that one prints for everybody.'
  );
}

const staffCardBundleSchema = z.object({
  departments: z.array(z.string().trim().min(1)).min(1, 'Pick at least one department.').max(100),
  skipWithoutPhoto: z.boolean().default(false),
});

/**
 * The whole staffroom's cards in one run, one department per sheet.
 *
 * Departments are named and the people behind them resolved server-side, for
 * the same reasons the students' bulk run works that way — and the document
 * comes out already sorted into the bundles each head of department is handed.
 */
export async function printStaffIdCardBundle(input: {
  departments: string[];
  skipWithoutPhoto?: boolean;
}): Promise<
  ActionResult<{
    html: string;
    title: string;
    count: number;
    /* The design's own paper, so the preview desk and the PDF agree. */
    pageSize: string;
    groups: { label: string; count: number }[];
  }>
> {
  try {
    await requirePage('staff', 'print');

    const parsed = staffCardBundleSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const book = await loadStaffIdCardDesigns();
    if (book.designs.length === 0) {
      return fail(
        'No staff identity card has been designed yet. Design one under Settings → Staff identity card.',
      );
    }

    const run = await staffIdCardGroups({
      departments: parsed.data.departments,
      skipWithoutPhoto: parsed.data.skipWithoutPhoto,
      book,
    });

    // Said before the count, because a department nobody's design reaches
    // contributes nothing to it — and "there is nothing to print" would be the
    // wrong answer to "which design does the kitchen use?".
    if (run.unserved.length > 0) return fail(unservedNote(run.unserved));

    const clash = paperClash(run.designs);
    if (clash) return fail(clash);

    const groups = run.groups;
    const count = groups.reduce((total, group) => total + group.cards.length, 0);
    if (count === 0) {
      return fail(
        parsed.data.skipWithoutPhoto
          ? 'Nobody in those departments has a photograph on file, so there is nothing to print.'
          : 'No active member of staff is in those departments.',
      );
    }
    if (count > STAFF_BULK_LIMIT) {
      return fail(
        `That is ${count} cards. Print at most ${STAFF_BULK_LIMIT} in one run — choose fewer departments.`,
      );
    }

    const title =
      groups.length === 1
        ? `Staff identity cards — ${groups[0].label}`
        : `Staff identity cards — ${groups.length} departments, ${count} cards`;

    // No self-printing script: the sheet is shown in the preview's frame first,
    // and Print there hands the identical markup to `printHtml` while Download
    // saves it. A document that raised a print dialog on load would raise one
    // behind the preview, and again every time a school opened the saved file.
    /*
      The first design is the bundle's own — its paper is the document's, and
      `paperClash` above has already established that every other design in the
      run agrees with it. Each group still carries its own markup, so a run
      covering two departments on two designs prints each on its own.
    */
    return ok({
      ...staffIdCardBundle(groups, run.designs[0], title, { autoPrint: false }),
      groups: groups.map((group) => ({ label: group.label, count: group.cards.length })),
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'printStaffIdCardBundle' });
  }
}

export async function printStaffIdCards(
  staffIds: string[],
): Promise<
  ActionResult<{ html: string; title: string; count: number; pageSize: string }>
> {
  try {
    await requirePage('staff', 'print');

    if (staffIds.length === 0) return fail('Pick at least one person.');
    // A bound on how long one request may sit there, not a guess about how big
    // a staffroom is.
    if (staffIds.length > 200) {
      return fail('Print at most 200 cards at a time — that is twenty sheets.');
    }

    // Resolved BEFORE the people are read: a school with no design should be
    // told so in one sentence rather than after a wait.
    const book = await loadStaffIdCardDesigns();
    if (book.designs.length === 0) {
      return fail(
        'No staff identity card has been designed yet. Design one under Settings → Staff identity card.',
      );
    }

    const cards = await staffIdCardValues(staffIds);
    if (cards.length === 0) return fail('Those people are no longer on the staff.');

    /*
      Which design each of these people prints on (0533).

      A selection is usually one department and therefore one design, and that
      case is laid out exactly as it always was — a flat sheet, in the order
      the screen asked for. A selection spanning departments that a school has
      given different cards is the case this exists for: it becomes a bundle, a
      department to a sheet, each on its own design.
    */
    const run: StaffCardRun = staffCardRun(cards, book);
    if (run.unserved.length > 0) return fail(unservedNote(run.unserved));

    const clash = paperClash(run.designs);
    if (clash) return fail(clash);

    const title =
      cards.length === 1 ? `Identity card — ${cards[0].name}` : `Staff identity cards — ${cards.length}`;

    // No self-printing script: the sheet is shown in the preview's frame first,
    // and Print there hands the identical markup to `printHtml` while Download
    // saves it. A document that raised a print dialog on load would raise one
    // behind the preview, and again every time a school opened the saved file.
    if (run.designs.length > 1) {
      return ok(staffIdCardBundle(run.groups, run.designs[0], title, { autoPrint: false }));
    }

    return ok(staffIdCardSheet(cards, run.designs[0], title, { autoPrint: false }));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'printStaffIdCards' });
  }
}
