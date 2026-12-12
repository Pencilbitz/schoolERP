'use server';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import {
  admissionReceiptSchema,
  type AdmissionReceiptRender,
} from '@/features/admission/print-schema';
import {
  admissionReceiptHtml,
  loadAdmissionReceipt,
  loadAdmissionReceiptTemplate,
} from '@/features/admission/receipt-print';
import { validateForPrint } from '@/features/admission/validation';

/**
 * Reprint or download the receipt the counter issued.
 *
 * ── Why `print` is its own grant ────────────────────────────────────────────
 * The same line `renderAdmissionDocument` and `renderFeeReceipt` draw: somebody
 * who may READ the fee tab is not thereby entitled to produce a signed-looking
 * receipt from it. A receipt is the school's acknowledgement that money was
 * taken, and a second copy of one is exactly what a dispute is settled with.
 *
 * ── Why an unconfigured school is refused here too ──────────────────────────
 * `collectApplicationFee` already refuses to take money without a design, so in
 * a well-behaved school this branch never fires. It is here for the ones that
 * are not: receipts collected before 0245 exist, and a school can switch its
 * only design off, or map every design to a class this applicant is not in,
 * at any moment after the money was taken. Saying so plainly — with the screen
 * to go and fix it on — beats handing over a blank page.
 *
 * ── Why "not configured" comes back as ok(), not fail() ─────────────────────
 * Both blocked states are things the school can put right, and the counter
 * needs to be TOLD HOW rather than shown a red toast that is gone in four
 * seconds. Returned as a discriminated status so the dialog picks its
 * instructions off a union rather than off the wording of an error string —
 * which would silently show the wrong steps the first time somebody reworded
 * a message. Real failures (no such receipt, no grant) stay `fail()`, because
 * none of those have steps anybody here can follow.
 */
export async function renderAdmissionReceipt(
  input: unknown,
): Promise<ActionResult<AdmissionReceiptRender>> {
  const parsed = admissionReceiptSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('admission_fees', 'print');

    const data = await loadAdmissionReceipt(parsed.data.receiptId);
    // Out of scope reads as not found, deliberately. A 403 would confirm the
    // receipt exists, which leaks that a child applied here (§21.3).
    if (!data) return fail('That receipt was not found.');

    /**
     * The record is checked before a byte is rendered.
     *
     * Unlike the form print path there is no "print anyway": a form with a
     * blank field is sometimes genuinely wanted — a duplicate for the office —
     * whereas a receipt is a financial document, and one that cannot name who
     * paid or what class they applied for is not a weaker receipt, it is an
     * unusable one.
     */
    const issues = validateForPrint(
      data.enquiry as unknown as Record<string, unknown>,
      'admission_receipt',
    );
    if (issues.length > 0) {
      return ok({
        status: 'incomplete_record',
        missing: issues.map((issue) => issue.label),
      });
    }

    const template = await loadAdmissionReceiptTemplate(
      data.schoolId,
      data.classId,
      data.applicationFeeId,
    );

    if (!template) {
      return ok({
        status: 'not_configured',
        className: data.enquiry.class_applied,
        // What the receipt was actually taken for, so the dialog can send the
        // clerk to the right design rather than to the gallery in general.
        feeName: data.lines[0]?.name ?? null,
      });
    }

    return ok({
      status: 'ready',
      ...admissionReceiptHtml(data, template, { autoPrint: parsed.data.mode === 'print' }),
    });
  } catch (error) {
    return failed(error, { action: 'renderAdmissionReceipt' });
  }
}
