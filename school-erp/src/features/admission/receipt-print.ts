import 'server-only';

import { ADMISSION_STAGE_LABELS } from '@/features/admission/constants';
import { parseGeneralSettings } from '@/features/fees/fee-policy';
import { receiptMergeValues, renderTemplate, tokensIn, pageSheet } from '@/features/templates/merge';
import { escapeHtml } from '@/features/templates/print-sheet';
import { amountInWords, formatCurrency } from '@/lib/format';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { createClient } from '@/lib/supabase/server';
import { unresolvedTokens } from '@/features/admission/validation';
import type { RenderedReceipt } from '@/features/admission/print-schema';
import type { AdmissionEnquiryRow, AdmissionStage, FeeReceiptRow, PageSize } from '@/types/database';
import { inFeeYear } from '@/features/fees/year-scope';

/**
 * The paper the admission counter hands an applicant.
 *
 * ── Why this is not `features/fees/receipt-print.ts` ────────────────────────
 * That module prints a STUDENT's receipt and every fact on it assumes one: an
 * admission number, the class the child is in, a head from the annual fee
 * structure, an instalment. Somebody paying a form fee has none of those — they
 * have an enquiry number, a class they have applied FOR and a named application
 * fee from 0233. `LINE_FIELDS_BY_KIND` already draws that line for the designer
 * (`line_stage` where a fee receipt has `line_installment`), and this is the
 * print path that honours it.
 *
 * ── Why there is no built-in layout to fall back on ─────────────────────────
 * The fee receipt keeps one deliberately, and 0132 argued for it: the moment a
 * school takes its first payment somebody is at the counter waiting for paper,
 * and making that wait on a designer would mean the fee module could take money
 * and not acknowledge it.
 *
 * The admission counter is the opposite case, which is why the argument does
 * not carry across. Its receipt is the FIRST document a family ever receives
 * from the school and there is no correct generic shape for it — the fee
 * receipt's own stationery is the shape this module exists to stop being used.
 * So an unconfigured school is refused rather than served a guess, and the
 * refusal happens at COLLECTION (see `collectApplicationFee`) rather than at
 * print, because discovering it after the money is in the drawer is discovering
 * it too late.
 */

export interface AdmissionReceiptLine {
  name: string;
  stage: AdmissionStage | null;
  amount: number;
}

export interface AdmissionReceiptData {
  receiptId: string;
  receiptNo: string;
  schoolId: string;
  classId: string | null;
  applicationFeeId: string | null;
  enquiry: AdmissionEnquiryRow;
  receipt: FeeReceiptRow;
  school: { name: string; address: string | null; phone: string | null; email: string | null; board: string | null };
  sessionName: string | null;
  /** From Fee Settings → General, so one change reaches every document. */
  signatoryName: string;
  signatoryRole: string;
  lines: AdmissionReceiptLine[];
  cancelled: boolean;
}

export interface AdmissionReceiptTemplate {
  id: string;
  name: string;
  page_size: PageSize;
  html: string;
}

/* -------------------------------------------------------------------------- */
/* Loading                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Everything the paper needs, read through RLS as the caller.
 *
 * Returns null for a receipt that is not an admission one. A student's fee
 * receipt id typed into this path would otherwise be rendered onto admission
 * stationery, with an enquiry number it does not have printed as blank.
 */
export async function loadAdmissionReceipt(
  receiptId: string,
): Promise<AdmissionReceiptData | null> {
  const supabase = await createClient();

  const { data: receipt } = await supabase
    .from('fee_receipts')
    .select('*')
    .eq('id', receiptId)
    .maybeSingle();

  if (!receipt || !receipt.enquiry_id) return null;

  const [{ data: enquiry }, { data: school }, { data: settings }] = await Promise.all([
    supabase.from('admission_enquiries').select('*').eq('id', receipt.enquiry_id).maybeSingle(),
    supabase
      .from('schools')
      .select('name, address, phone, email, board')
      .eq('id', receipt.school_id)
      .maybeSingle(),
    inFeeYear(
      supabase.from('fee_settings').select('options').eq('school_id', receipt.school_id),
      receipt.academic_session_id,
    ).maybeSingle(),
  ]);

  if (!enquiry || !school) return null;

  const [{ data: sessionRow }, { data: fee }] = await Promise.all([
    receipt.academic_session_id
      ? supabase
          .from('academic_sessions')
          .select('name')
          .eq('id', receipt.academic_session_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    receipt.application_fee_id
      ? supabase
          .from('application_fees')
          .select('name, collect_at_stage')
          .eq('id', receipt.application_fee_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  /**
   * Fee Settings → General is where the school's signatory is written, and the
   * designer offers `{{signatory_name}}` on every kind (0066) including this
   * one. Reading it here rather than inventing a second place to set it: a
   * school that can name its signatory on two screens has two signatories, and
   * the one on the paper is whichever screen was edited last.
   */
  const general = parseGeneralSettings(settings?.options);

  const amount = Number(receipt.amount);

  return {
    receiptId: receipt.id,
    receiptNo: receipt.receipt_no ?? '—',
    schoolId: receipt.school_id,
    classId: receipt.class_id,
    applicationFeeId: receipt.application_fee_id,
    enquiry: enquiry as AdmissionEnquiryRow,
    receipt: receipt as FeeReceiptRow,
    school,
    sessionName: sessionRow?.name ?? null,
    signatoryName: general.signatory_name,
    signatoryRole: general.signatory_role,
    /**
     * One line, named.
     *
     * A receipt written since 0245 names the application fee it settled, so the
     * particulars row can say "Prospectus · collected at Application" rather
     * than repeating the amount twice. One written before it can only say what
     * the clerk typed into `fee_for` — printed as-is rather than left blank,
     * because a receipt reprinted years later must still show what it was for.
     */
    lines: [
      {
        name: fee?.name?.trim() || receipt.fee_for,
        stage: (fee?.collect_at_stage as AdmissionStage | null) ?? null,
        amount,
      },
    ],
    // A cancelled receipt still prints, marked. Refusing would leave an office
    // unable to show a family the copy of something that was reversed.
    cancelled: Boolean(receipt.deleted_at),
  };
}

/**
 * The design this receipt prints on, or null if the school has not made one.
 *
 * The rule lives in SQL and this asks it rather than restating it — the same
 * argument `loadReceiptTemplate` makes on the fees side. Here it matters for a
 * different reason: the collection gate and the print path must agree about
 * what "configured" means, or a school passes the gate, takes the money, and
 * then cannot print what it just promised.
 */
export async function loadAdmissionReceiptTemplate(
  schoolId: string,
  classId: string | null,
  applicationFeeId: string | null,
): Promise<AdmissionReceiptTemplate | null> {
  const supabase = await createClient();

  const { data: templateId, error } = await supabase.rpc('admission_receipt_template_for', {
    p_school_id: schoolId,
    p_class_id: classId,
    p_application_fee: applicationFeeId,
  });

  if (error || !templateId) return null;

  const { data: template } = await supabase
    .from('document_templates')
    .select('id, name, page_size, html')
    .eq('id', templateId)
    .maybeSingle();

  return template ? (template as AdmissionReceiptTemplate) : null;
}

/* -------------------------------------------------------------------------- */
/* Rendering                                                                  */
/* -------------------------------------------------------------------------- */

/** Document-wide token values for a designed admission receipt. */
function templateValues(data: AdmissionReceiptData): Record<string, string> {
  const amount = Number(data.receipt.amount);

  return {
    // `receiptMergeValues` is the shared answer to "what does an enquiry plus a
    // receipt resolve to". It was written for this path in 0235 and had no
    // caller until now; the tokens below are the ones it does not carry.
    ...receiptMergeValues(data.enquiry, data.receipt, data.school, {
      sessionName: data.sessionName,
    }),

    // `fee_amount` off `receiptMergeValues` is a bare `toFixed(2)`. A receipt is
    // read by a parent, not by a spreadsheet, so it is grouped here the way
    // every other printed amount in this system is.
    fee_amount: formatCurrency(amount),
    total_amount: formatCurrency(amount),
    total_words: amountInWords(amount),
    amount_words: amountInWords(amount),

    reference_no: data.receipt.reference_no ?? '',
    remark: data.receipt.remark ?? '',
    line_count: String(data.lines.length),

    signatory_name: data.signatoryName,
    signatory_role: data.signatoryRole,

    // The address the family gave on the enquiry. `student_address` as well as
    // `address` because 0066 added the first to the palette and a design built
    // from the palette would otherwise print the raw token.
    student_address: data.enquiry.address ?? '',
  };
}

/**
 * One set of values per particulars row.
 *
 * `line_stage` rather than `line_installment` — an application fee is paid once
 * at a counter, and what varies is WHICH step of the pipeline it was taken at
 * (0235). A fee with no stage prints an em dash rather than the raw token: a
 * school that has not said when it collects has still collected.
 */
function templateLines(data: AdmissionReceiptData): Record<string, string>[] {
  return data.lines.map((line, index) => ({
    line_no: String(index + 1),
    line_particular: line.name,
    line_stage: line.stage ? ADMISSION_STAGE_LABELS[line.stage] : '—',
    line_amount: formatCurrency(line.amount),
  }));
}

/**
 * Render the school's own design onto a printable page.
 *
 * `autoPrint` is the difference between the two buttons the counter is offered.
 * Print opens a window that raises the browser's print dialog on load; Download
 * hands back the same document as a file to keep, and a file that printed
 * itself the moment it was opened would be unusable as one.
 *
 * Sanitised again on the way out, not only on the way in: the row could have
 * been written by something that is not the designer — a restored backup, a
 * direct SQL fix — and markup cleaned at one end only is markup that eventually
 * executes.
 */
export function admissionReceiptHtml(
  data: AdmissionReceiptData,
  template: AdmissionReceiptTemplate,
  options: { autoPrint: boolean },
): RenderedReceipt {
  const title = `Receipt ${data.receiptNo}`;
  const sheet = pageSheet(template.page_size);
  const clean = sanitizeTemplateHtml(template.html);

  const values = templateValues(data);
  const body = renderTemplate(clean, values, templateLines(data));

  /**
   * Deliberately almost nothing. The design carries its own styling inline and
   * a stylesheet here would silently override what the school laid out. The
   * page box and the cancelled stamp are the two things a design cannot
   * express: one is a print concern, and the other must not be removable by
   * editing the design.
   */
  const css = [
    `@page { size: ${sheet.width} ${sheet.minHeight}; margin: 8mm; }`,
    '* { box-sizing: border-box; }',
    'body { margin: 0; font: 12px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; }',
    '.void { text-align: center; font-size: 34px; font-weight: 800; color: rgba(200,0,0,.22);',
    '        letter-spacing: .1em; margin: 4mm 0; }',
  ].join('\n');

  return {
    title,
    templateName: template.name,
    filename: downloadName(data),
    /**
     * `line_…` tokens are excluded: they are answered by the repeating row, not
     * by `values`, so reporting them would flag every design that HAS a
     * particulars table — which is every design worth printing.
     */
    unresolved: unresolvedTokens(
      tokensIn(clean).filter((token) => !token.startsWith('line_')),
      values,
    ),
    html: [
      '<!doctype html><html><head><meta charset="utf-8">',
      `<title>${escapeHtml(title)}</title>`,
      `<style>${css}</style>`,
      '</head><body>',
      data.cancelled ? '<div class="void">CANCELLED</div>' : '',
      body,
      options.autoPrint
        ? '<script>window.addEventListener("load",function(){window.print();});</script>'
        : '',
      '</body></html>',
    ].join('\n'),
  };
}

/**
 * What the downloaded file is called.
 *
 * The receipt number and the applicant's name, because a folder of
 * `receipt.pdf` overwriting itself is what a counter ends up with otherwise.
 * Everything outside a conservative set is replaced rather than stripped, so
 * two different names cannot collapse into the same filename.
 */
function downloadName(data: AdmissionReceiptData): string {
  const safe = (value: string) =>
    value
      .normalize('NFKD')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40);

  const parts = [safe(data.receiptNo) || 'receipt', safe(data.enquiry.student_name)].filter(Boolean);
  return `${parts.join('_')}.pdf`;
}
