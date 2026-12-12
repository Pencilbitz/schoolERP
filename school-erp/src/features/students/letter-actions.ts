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
import { getAcademicYear } from '@/lib/academic-year';
import {
  letterBody,
  letterPreviewDocument,
  letterSheet,
  loadLetterTemplate,
  studentLetterHtml,
  type PrintableLetter,
} from '@/features/students/letter-print';
import type { PreviewBundle, PreviewDocument } from '@/features/templates/fill-preview';
import { fullName } from '@/lib/format';

/**
 * Issuing and reissuing student letters.
 *
 * ── Generate and print are one call ─────────────────────────────────────────
 * The number is minted, the row is written and the merged sheet comes back
 * together. Split in two, a clerk whose print window is blocked has a numbered
 * letter recorded against a child and nothing in their hand — and the register
 * would say a certificate was issued that nobody ever saw.
 *
 * ── Reissuing does not mint a second number ─────────────────────────────────
 * The register reprints from the number it recorded. A certificate the school
 * has already handed over keeps its number when it is printed again, which is
 * the entire point of recording it.
 */

const generateSchema = z.object({
  studentId: z.uuid(),
  templateId: z.uuid(),
  /**
   * What the clerk typed for the questions the record cannot answer, keyed by
   * the template token each one fills. Bounded so a template with a runaway
   * token list cannot be used to write an essay into every row.
   */
  fields: z.record(z.string().max(60), z.string().max(500)).default({}),
});

/*
 * The series and the prefix a letter is numbered under used to be computed
 * here — three initials of the design, then the class — and passed to the
 * counter. Both moved into the database in 0089, where the school can change
 * them: `next_series_no(school, 'letter', design, class)` decides how many runs
 * there are and what each number looks like, and is the same function every
 * other document in the product now takes its number from.
 */

const searchSchema = z.object({
  q: z.string().trim().max(60).default(''),
  className: z.string().trim().max(60).nullable().default(null),
  section: z.string().trim().max(20).nullable().default(null),
});

export interface LetterCandidate {
  id: string;
  name: string;
  admissionNo: string | null;
  classSection: string | null;
}

/**
 * Who this letter can be written for.
 *
 * Scoped to the year on the sidebar and to rows that have not been promoted
 * away, because a letter is written about a child as they are now. Capped at
 * twenty: this answers a search box, and a list longer than the box is a list
 * nobody reads to the end of.
 */
export async function findLetterCandidates(
  input: unknown,
): Promise<ActionResult<LetterCandidate[]>> {
  const parsed = searchSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('student_letters');
    const supabase = await createClient();
    const year = await getAcademicYear();

    let query = supabase
      .from('students')
      .select('id, first_name, last_name, admission_no, class_name, section')
      .eq('status', 'active')
      .eq('promoted', false);

    if (year.selected) query = query.eq('academic_session_id', year.selected.id);
    if (parsed.data.className) query = query.eq('class_name', parsed.data.className);
    if (parsed.data.section) query = query.eq('section', parsed.data.section);

    const term = (parsed.data.q).trim().slice(0, 60);
  const like = likeOperand(term);
    if (term.length >= 2) {
      query = query.or(
        [
          `first_name.ilike.${like}`,
          `last_name.ilike.${like}`,
          `admission_no.ilike.${like}`,
        ].join(','),
      );
    }

    const { data, error } = await query.order('first_name').limit(20);
    if (error) return failed(error, { action: 'findLetterCandidates' });

    return ok(
      (data ?? []).map((row) => ({
        id: row.id,
        name: fullName(row.first_name, row.last_name),
        admissionNo: row.admission_no,
        classSection: [row.class_name, row.section].filter(Boolean).join(' - ') || null,
      })),
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'findLetterCandidates' });
  }
}

/**
 * Correct what was typed, and print it again.
 *
 * An edit rather than a reissue, deliberately: the number stays, because the
 * family holds a certificate carrying it and a second number would make the
 * school's register disagree with the paper in their hand. A school that needs
 * a NEW certificate issues one — and then there are two, which is the truth of
 * what happened.
 */
export async function updateLetterFields(
  letterId: string,
  fields: unknown,
): Promise<ActionResult<PrintableLetter>> {
  const parsed = z.record(z.string().max(60), z.string().max(500)).safeParse(fields);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('student_letters', 'edit');
    const supabase = await createClient();

    const { data: letter } = await supabase
      .from('issued_documents')
      .select('student_id, template_id, template_name, document_no')
      .eq('id', letterId)
      .eq('kind', 'letter')
      .maybeSingle();

    if (!letter) return fail('That letter is no longer on record.');
    if (!letter.student_id || !letter.template_id) {
      return fail('The student or the design this letter used has been removed.');
    }

    const template = await loadLetterTemplate(letter.template_id);
    if (!template) return fail(`“${letter.template_name ?? 'That design'}” is no longer active.`);

    // Printed and saved from the preview it was corrected on, so the document
    // itself does not open a print sheet. See `documentSheet`.
    const sheet = await studentLetterHtml(
      letter.student_id,
      template,
      letter.document_no,
      parsed.data,
      { autoPrint: false },
    );
    if (!sheet) return fail('That student no longer exists.');

    const { error } = await supabase
      .from('issued_documents')
      .update({ fields: parsed.data })
      .eq('id', letterId);
    if (error) return failed(error, { action: 'updateLetterFields' });

    revalidatePath('/students/letters');
    return ok(sheet);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateLetterFields' });
  }
}

/** Mint a number, record the letter, and hand back the sheet to print. */
export async function generateStudentLetter(
  input: unknown,
): Promise<ActionResult<PrintableLetter & { letterNo: string }>> {
  const parsed = generateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('student_letters', 'edit');
    const supabase = await createClient();

    // Resolved before anything is written: a school whose template has been
    // switched off should be told in one sentence, not after a number has been
    // drawn against it.
    const template = await loadLetterTemplate(parsed.data.templateId);
    if (!template) return fail('That letter design is no longer active.');
    if (template.html.trim().length === 0) {
      return fail(
        `“${template.name}” has no design yet. Lay it out under Settings → Letter templates first.`,
      );
    }

    const { data: student } = await supabase
      .from('students')
      .select('id, class_name, class_id, section, fee_category_id')
      .eq('id', parsed.data.studentId)
      .maybeSingle();

    if (!student) return fail('That student no longer exists.');

    // Per design, per class, which is how a school numbers its letters and how
    // 0007 numbered them before the counter replaced counting rows.
    //
    // The NAMES decide what the number looks like — `{code}` and `{class}` are
    // expanded from them, and the counter is keyed by them, which is what keeps
    // every school's existing letter counters counting. The IDS decide which
    // RUN issues it: a school that has pointed a named run at this design or
    // this class is matched on ids, because a class can be renamed without its
    // register starting again. See `resolve_number_series` in 0094.
    const { data: letterNo, error: numberError } = await supabase.rpc('next_series_no', {
      p_school_id: session.schoolId,
      p_doc_type: 'letter',
      p_template: template.name,
      p_class: student.class_name,
      p_fee_type: null,
      p_fee_category: student.fee_category_id,
      p_template_id: template.id,
      p_class_id: student.class_id,
    });
    if (numberError) return failed(numberError, { action: 'generateStudentLetter' });

    const sheet = await studentLetterHtml(
      student.id,
      template,
      letterNo as string,
      parsed.data.fields,
      { autoPrint: false },
    );
    if (!sheet) return fail('That student no longer exists.');

    // Written after the merge succeeded, so a template that cannot be rendered
    // does not leave a number recorded against a letter nobody can produce.
    const { error } = await supabase.from('issued_documents').insert({
      school_id: session.schoolId,
      student_id: student.id,
      kind: 'letter',
      template_id: template.id,
      template_name: template.name,
      class_name: student.class_name,
      section: student.section,
      document_no: letterNo as string,
      fields: parsed.data.fields,
      issued_by: session.userId,
    });
    if (error) return failed(error, { action: 'generateStudentLetter' });

    revalidatePath('/students/letters');
    return ok({ ...sheet, letterNo: letterNo as string });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'generateStudentLetter' });
  }
}

/* -------------------------------------------------------------------------- */
/* Previews                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The letter as it will read, before it is a letter.
 *
 * ── Why this is a separate call from generating ────────────────────────────
 * Generating mints a number and writes a row. A preview must not: a clerk who
 * opens one to check the wording and closes it again has not issued anything,
 * and a register that counts abandoned previews as certificates is a register
 * that cannot answer how many were issued this month.
 *
 * ── Why it hands over the template and not the merged page ─────────────────
 * The browser has to put a text box on the line a question fills, and a merged
 * page no longer says where that line was. It gets the design, the values and
 * the questions; it does not get anything about a child it did not ask for.
 */
export async function letterPreview(input: unknown): Promise<ActionResult<PreviewBundle>> {
  const parsed = z.object({ studentId: z.uuid(), templateId: z.uuid() }).safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('student_letters');

    const template = await loadLetterTemplate(parsed.data.templateId);
    if (!template) return fail('That letter design is no longer active.');
    if (template.html.trim().length === 0) {
      return fail(
        `“${template.name}” has no design yet. Lay it out under Settings → Letter templates first.`,
      );
    }

    const document = await letterPreviewDocument(parsed.data.studentId, template);
    if (!document) return fail('That student no longer exists.');

    return ok({
      templateName: template.name,
      pageSize: template.page_size,
      documents: [document],
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'letterPreview' });
  }
}

/** The same, for a letter already issued — carrying its number and its answers. */
export async function issuedLetterPreview(
  letterId: string,
): Promise<ActionResult<PreviewBundle>> {
  try {
    await requirePage('student_letters');
    const supabase = await createClient();

    const { data: letter } = await supabase
      .from('issued_documents')
      .select('student_id, template_id, template_name, document_no, fields')
      .eq('id', letterId)
      .eq('kind', 'letter')
      .maybeSingle();

    if (!letter) return fail('That letter is no longer on record.');
    if (!letter.student_id || !letter.template_id) {
      return fail('The student or the design this letter used has been removed.');
    }

    const template = await loadLetterTemplate(letter.template_id);
    if (!template) return fail(`“${letter.template_name ?? 'That design'}” is no longer active.`);

    const document = await letterPreviewDocument(
      letter.student_id,
      template,
      (letter.fields ?? {}) as Record<string, string>,
      letter.document_no,
    );
    if (!document) return fail('That student no longer exists.');

    return ok({
      templateName: template.name,
      pageSize: template.page_size,
      documents: [document],
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'issuedLetterPreview' });
  }
}

/**
 * A whole run, previewed a child at a time.
 *
 * Every child in the run is merged, not just the first. The questions a design
 * asks are asked OF THE RECORD — a class where half have a religion recorded
 * and half do not gets a box on half the pages — so one page cannot stand for
 * forty. It is also the point of stepping through: conduct is a sentence about
 * a child, and typing it once for a class is what this replaces.
 *
 * Capped at the same 200 the run itself is capped at, so the preview cannot be
 * asked to merge more documents than could ever be issued from it.
 */
export async function letterBatchPreview(input: unknown): Promise<ActionResult<PreviewBundle>> {
  const parsed = z
    .object({ templateId: z.uuid(), studentIds: z.array(z.uuid()).min(1).max(200) })
    .safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('student_letters');

    const template = await loadLetterTemplate(parsed.data.templateId);
    if (!template) return fail('That letter design is no longer active.');
    if (template.html.trim().length === 0) {
      return fail(
        `“${template.name}” has no design yet. Lay it out under Settings → Letter templates first.`,
      );
    }

    /*
     * A few at a time, and still in the order they were ticked.
     *
     * Nothing here is written — this is the preview — and one student's letter
     * has nothing to do with the next one's, so a class of forty was forty
     * rounds of latency for no reason (SCALE-PLAN.md SESSION K).
     */
    const previews = await mapWithLimit(parsed.data.studentIds, (studentId) =>
      letterPreviewDocument(studentId, template),
    );
    // A child removed from the roll between ticking and previewing is dropped
    // rather than fatal: the run is still worth showing for the other thirty.
    const documents: PreviewDocument[] = previews.filter(
      (document): document is PreviewDocument => Boolean(document),
    );

    if (documents.length === 0) return fail('None of those students are on the roll any more.');

    return ok({ templateName: template.name, pageSize: template.page_size, documents });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'letterBatchPreview' });
  }
}

/* -------------------------------------------------------------------------- */
/* Bulk runs                                                                   */
/* -------------------------------------------------------------------------- */

const answerSchema = z.record(z.string().max(60), z.string().max(500));

const batchSchema = z.object({
  templateId: z.uuid(),
  className: z.string().trim().min(1, 'Pick a class').max(60),
  sections: z.array(z.string().trim().max(20)).max(20).default([]),
  studentIds: z.array(z.uuid()).min(1, 'Nobody is ticked').max(200),
  /**
   * What was typed on each child's own page, keyed by student id.
   *
   * It used to be one map for the whole run — conduct typed once and printed on
   * forty certificates. That is a sentence about a child, and saying the same
   * one about forty of them is the thing a class teacher would never write by
   * hand. The preview steps through the run precisely so each of these can
   * differ, and carries the previous answer forward as a default so the common
   * case — the same purpose on every letter — is still one piece of typing.
   */
  fieldsByStudent: z.record(z.uuid(), answerSchema).default({}),
});

/** The roll a bulk run is picked from: everyone, ticked or not. */
export async function letterBatchRoll(input: unknown): Promise<ActionResult<LetterCandidate[]>> {
  const parsed = z
    .object({
      className: z.string().trim().max(60),
      sections: z.array(z.string().trim().max(20)).max(20).default([]),
    })
    .safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('student_letters');
    const supabase = await createClient();
    const year = await getAcademicYear();

    let query = supabase
      .from('students')
      .select('id, first_name, last_name, admission_no, class_name, section')
      .eq('status', 'active')
      .eq('promoted', false)
      .eq('class_name', parsed.data.className);

    if (year.selected) query = query.eq('academic_session_id', year.selected.id);
    if (parsed.data.sections.length) query = query.in('section', parsed.data.sections);

    const { data, error } = await query.order('section').order('first_name').limit(300);
    if (error) return failed(error, { action: 'letterBatchRoll' });

    return ok(
      (data ?? []).map((row) => ({
        id: row.id,
        name: fullName(row.first_name, row.last_name),
        admissionNo: row.admission_no,
        classSection: [row.class_name, row.section].filter(Boolean).join(' - ') || null,
      })),
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'letterBatchRoll' });
  }
}

/**
 * One design, one class, many children — numbered individually, printed as one
 * document.
 *
 * ── Why every letter still gets its own number ─────────────────────────────
 * A bulk run is a convenience for the person at the printer, not a different
 * kind of certificate. Each child's paper carries a number the register can
 * find on its own, or the school cannot answer "which one did you give Aarav?"
 * without first remembering which day it was printed.
 *
 * ── Why the run is recorded ────────────────────────────────────────────────
 * So the bundle can be handed over again as a bundle. Reprinting forty letters
 * one row at a time is forty print dialogs.
 *
 * ── Why there is no queue ──────────────────────────────────────────────────
 * The reference product shows Queue → In Progress → Generated, which is the
 * shape of a background worker. Merging forty letters costs about one database
 * round trip each, so this returns the document. Three lights that go green in
 * the same tick would be a picture of work nobody is doing.
 */
export async function generateLetterBatch(
  input: unknown,
): Promise<ActionResult<PrintableLetter & { count: number }>> {
  const parsed = batchSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('student_letters', 'edit');
    const supabase = await createClient();

    const template = await loadLetterTemplate(parsed.data.templateId);
    if (!template) return fail('That letter design is no longer active.');
    if (template.html.trim().length === 0) {
      return fail(
        `“${template.name}” has no design yet. Lay it out under Settings → Letter templates first.`,
      );
    }

    const { data: students } = await supabase
      .from('students')
      .select('id, first_name, last_name, class_name, class_id, section, fee_category_id')
      .in('id', parsed.data.studentIds);

    if (!students?.length) return fail('None of those students are on the roll any more.');

    // Merged in the order they were ticked, which is roll order, so the bundle
    // comes out in the order the class teacher hands it out.
    const ordered = parsed.data.studentIds
      .map((id) => students.find((row) => row.id === id))
      .filter((row): row is NonNullable<typeof row> => Boolean(row));

    const bodies: string[] = [];
    const rows = [];

    /*
     * Numbered first, strictly in order; then the bodies, a few at a time.
     *
     * `next_series_no` moves the school's letter counter, so the order these
     * calls happen in IS the order the numbers come out in, and the bundle is
     * handed out in roll order. Merging a letter is several reads and depends
     * on nothing but its own student and its own number, so that half runs
     * together once every number is settled.
     */
    const numbers: string[] = [];
    for (const student of ordered) {
      const { data: letterNo, error: numberError } = await supabase.rpc('next_series_no', {
        p_school_id: session.schoolId,
        p_doc_type: 'letter',
        p_template: template.name,
        p_class: student.class_name,
        p_fee_type: null,
        p_fee_category: student.fee_category_id,
        p_template_id: template.id,
        p_class_id: student.class_id,
      });
      if (numberError) return failed(numberError, { action: 'generateLetterBatch' });
      numbers.push(letterNo as string);
    }

    const mergedAll = await mapWithLimit(ordered, (student, index) =>
      letterBody(
        student.id,
        template,
        numbers[index],
        parsed.data.fieldsByStudent[student.id] ?? {},
      ),
    );

    for (const [index, student] of ordered.entries()) {
      const letterNo = numbers[index];
      const merged = mergedAll[index];
      const fields = parsed.data.fieldsByStudent[student.id] ?? {};
      // A number already burnt on a letter whose body cannot be built is left
      // burnt, exactly as it was before: the counter moved, and pretending it
      // did not is how two letters come to share a number.
      if (!merged) continue;

      bodies.push(merged.body);
      rows.push({
        school_id: session.schoolId,
        student_id: student.id,
        kind: 'letter' as const,
        template_id: template.id,
        template_name: template.name,
        class_name: student.class_name,
        section: student.section,
        document_no: letterNo as string,
        fields,
        issued_by: session.userId,
      });
    }

    if (rows.length === 0) return fail('Nothing could be merged for those students.');

    const scope = parsed.data.sections.length
      ? `${parsed.data.className} - ${parsed.data.sections.join(', ')}`
      : parsed.data.className;

    const { data: batch, error: batchError } = await supabase
      .from('document_batches')
      .insert({
        school_id: session.schoolId,
        subject_type: 'student',
        kind: 'letter',
        template_id: template.id,
        template_name: template.name,
        scope_label: scope,
        count: rows.length,
        created_by: session.userId,
      })
      .select('id')
      .single();
    if (batchError) return failed(batchError, { action: 'generateLetterBatch' });

    const { error } = await supabase
      .from('issued_documents')
      .insert(rows.map((row) => ({ ...row, batch_id: batch.id })));
    if (error) return failed(error, { action: 'generateLetterBatch' });

    revalidatePath('/students/letters');
    return ok({
      ...letterSheet(bodies, template, `${template.name} — ${scope} (${rows.length})`, {
        autoPrint: false,
      }),
      count: rows.length,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'generateLetterBatch' });
  }
}

/** Hand the same bundle over again, under the numbers it went out with. */
export async function reprintLetterBatch(batchId: string): Promise<ActionResult<PrintableLetter>> {
  try {
    await requirePage('student_letters', 'print');
    const supabase = await createClient();

    const { data: batch } = await supabase
      .from('document_batches')
      .select('id, template_id, template_name, scope_label')
      .eq('id', batchId)
      .maybeSingle();

    if (!batch) return fail('That run is no longer on record.');
    if (!batch.template_id) {
      return fail('The design this run used has been removed, so it cannot be remade.');
    }

    const template = await loadLetterTemplate(batch.template_id);
    if (!template) return fail(`“${batch.template_name ?? 'That design'}” is no longer active.`);

    const { data: documents } = await supabase
      .from('issued_documents')
      .select('student_id, document_no, fields')
      .eq('batch_id', batchId)
      .order('document_no');

    // Reprinting a whole run: every letter is merged from a row that already
    // exists, so nothing is written and nothing depends on order beyond the
    // page order, which `mapWithLimit` preserves.
    const remerged = await mapWithLimit(documents ?? [], (document) =>
      document.student_id
        ? letterBody(
            document.student_id,
            template,
            document.document_no,
            (document.fields ?? {}) as Record<string, string>,
          )
        : Promise.resolve(null),
    );
    const bodies: string[] = remerged
      .filter((merged): merged is NonNullable<typeof merged> => Boolean(merged))
      .map((merged) => merged.body);

    if (bodies.length === 0) return fail('Every student in this run has since been removed.');

    return ok(
      letterSheet(
        bodies,
        template,
        `${batch.template_name ?? 'Letters'} — ${batch.scope_label ?? ''} (${bodies.length})`,
        { autoPrint: false },
      ),
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reprintLetterBatch' });
  }
}

/**
 * Print a letter the school has already issued.
 *
 * Merged again from the record rather than stored as a file: a school that
 * corrects a spelling wants the reprint to carry the correction, and the one
 * thing that must NOT change — the number — is the one thing that is read back
 * rather than recomputed.
 */
export async function reprintStudentLetter(
  letterId: string,
): Promise<ActionResult<PrintableLetter>> {
  try {
    await requirePage('student_letters', 'print');
    const supabase = await createClient();

    const { data: letter } = await supabase
      .from('issued_documents')
      .select('id, student_id, template_id, template_name, document_no, fields')
      .eq('id', letterId)
      .eq('kind', 'letter')
      .maybeSingle();

    if (!letter) return fail('That letter is no longer on record.');
    if (!letter.student_id) {
      return fail('The student this letter was issued to has been removed, so it cannot be remade.');
    }
    if (!letter.template_id) {
      return fail('The design this letter used has been removed, so it cannot be remade.');
    }

    const template = await loadLetterTemplate(letter.template_id);
    if (!template) {
      return fail(
        `“${letter.template_name ?? 'That design'}” is no longer active, so this letter cannot be remade.`,
      );
    }

    // The values typed when it was issued come back with it: a reissue re-merges
    // the record, so a corrected spelling comes through, but the conduct the
    // head wrote and the number it went out under are read back rather than
    // asked for again.
    const sheet = await studentLetterHtml(
      letter.student_id,
      template,
      letter.document_no,
      (letter.fields ?? {}) as Record<string, string>,
      // Printed from a frame on the register, and the same string is what
      // Download saves. See `documentSheet`.
      { autoPrint: false },
    );
    if (!sheet) return fail('That student no longer exists.');

    return ok(sheet);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reprintStudentLetter' });
  }
}
