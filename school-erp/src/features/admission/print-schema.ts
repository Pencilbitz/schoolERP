import { z } from 'zod';

/**
 * Schemas for the admission print/download path.
 *
 * In its own module, not in `actions.ts`. That file is `'use server'`, which may
 * export only async functions — a Zod schema exported from it reaches the client
 * as `undefined`, and `zodResolver(undefined)` throws when the dialog mounts.
 * This codebase has shipped that crash twice; see
 * docs/architecture/iam/00-README.md §0.6.
 */

/**
 * What a person typed on the preview, keyed by the template token it fills.
 *
 * Bounded the same way the letters' answers are: a design with a runaway token
 * list must not become a way to write an essay onto every applicant's record.
 */
export const formAnswerSchema = z.record(z.string().max(60), z.string().max(500));

export const printDocumentSchema = z.object({
  enquiryId: z.uuid(),
  templateId: z.uuid(),
  /** Ignore the completeness check and print anyway. Requires the export grant. */
  force: z.boolean().default(false),
  fields: formAnswerSchema.default({}),
});

export const previewDocumentSchema = z.object({
  enquiryId: z.uuid(),
  templateId: z.uuid(),
});

export const bulkPrintSchema = z.object({
  enquiryIds: z.array(z.uuid()).min(1, 'Select at least one record').max(200, 'Print at most 200 at a time'),
  templateId: z.uuid(),
  force: z.boolean().default(false),
  /**
   * The answers typed on each applicant's own page, keyed by enquiry id.
   *
   * Per record rather than one map for the batch, because the preview steps
   * through a bulk print one applicant at a time and the whole point of doing
   * so is that an interview remark is about a child.
   */
  fieldsByEnquiry: z.record(z.uuid(), formAnswerSchema).default({}),
});

export const bulkPreviewSchema = z.object({
  enquiryIds: z.array(z.uuid()).min(1, 'Select at least one record').max(200, 'Preview at most 200 at a time'),
  templateId: z.uuid(),
});

/**
 * Reprinting a receipt the counter has already issued.
 *
 * `mode` is not cosmetic. Print returns a document that raises the browser's
 * print dialog on load; Download returns the same document without that script,
 * because a file that printed itself the moment it was opened is unusable as a
 * file. The server decides, so the two paths cannot drift into rendering
 * different paper.
 */
export const admissionReceiptSchema = z.object({
  receiptId: z.uuid(),
  mode: z.enum(['print', 'download']).default('print'),
});

export type AdmissionReceiptInput = z.input<typeof admissionReceiptSchema>;

/* -------------------------------------------------------------------------- */
/* What a receipt render can come back as                                     */
/* -------------------------------------------------------------------------- */

/** A receipt merged onto the school's own design, ready to print or save. */
export interface RenderedReceipt {
  html: string;
  title: string;
  /** Suggested filename for the download path. Safe for every filesystem. */
  filename: string;
  templateName: string;
  /** Tokens the design asked for that this receipt could not fill. */
  unresolved: string[];
}

/**
 * The three ways a receipt render ends — as DATA, not as an error.
 *
 * "No design has been set up" and "this record is missing a field" are not
 * failures of the request: they are states the school is in, each with its own
 * fix, and the counter needs to be shown the fix rather than a red toast that
 * disappears in four seconds. Modelled as a union so the dialog cannot render
 * the wrong instructions for the wrong cause — a string match on the error
 * message would, the first time somebody rewords one.
 *
 * Genuine failures — no such receipt, no `print` grant, a database that is down
 * — still come back as `fail()`, because none of those have steps a clerk can
 * follow.
 */
export type AdmissionReceiptRender =
  | ({ status: 'ready' } & RenderedReceipt)
  | {
      status: 'not_configured';
      /** Named so the dialog can say WHICH class and fee found no design. */
      className: string | null;
      feeName: string | null;
    }
  | {
      status: 'incomplete_record';
      /** Human phrases — "the applicant's name" — not column names. */
      missing: string[];
    };

export type PrintDocumentInput = z.input<typeof printDocumentSchema>;

/** What the server returns for a print request. */
export interface RenderedDocument {
  html: string;
  pageSize: string;
  templateName: string;
  /** Records that were skipped, with why. Bulk print never silently drops one. */
  skipped: { id: string; name: string; reasons: string[] }[];
  /** Tokens the template asked for that no record could fill. */
  unresolved: string[];
  count: number;
}
