import 'server-only';

import { renderTemplate, pageSheet } from '@/features/templates/merge';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { documentValues, padAdmissionNo } from '@/features/fees/fee-policy';
import { amountInWords, formatCurrency, formatDate } from '@/lib/format';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { createClient } from '@/lib/supabase/server';
import type { PageSize } from '@/types/database';

/**
 * The paper a family is handed when they leave money with the school (0283).
 *
 * ── Why the fee receipt cannot do this job ─────────────────────────────────
 * Its whole layout says which instalments were paid — that is what a fee
 * receipt IS — and a deposit deliberately settles none of them. A parent handed
 * one for a deposit has been told something untrue by a document with the
 * school's name on it, and nine months later, when they come to spend the
 * balance, the only paper they hold says they have already paid their fees.
 *
 * ── The token that makes it worth printing ─────────────────────────────────
 * `{{wallet_balance}}`. A family leaving ₹60,000 wants a document saying the
 * school now holds ₹60,000 for them; what today's payment WAS is the thing the
 * fee receipt could already say, and it was the wrong thing to say.
 *
 * The balance is read at print time and not stored on the receipt, which is a
 * deliberate difference from `{{held_amount}}`. Held is a fact about this
 * transaction and never moves; the balance is a fact about the family TODAY,
 * and a reprint six months later should say what they have now — not what they
 * had the afternoon they deposited, which is a figure that would quietly stop
 * being true the first time they spent any of it.
 *
 * ── Why printing is a READ ─────────────────────────────────────────────────
 * `reversal-print` makes the same argument. The deposit happened when the
 * receipt was written and `wallet_no` was stamped by a trigger then, so the
 * paper reports a fact that already exists: printing it twice is reprinting,
 * not re-issuing, and nothing here writes.
 */

/** What the wallet receipt needs. */
export interface WalletReceiptDocument {
  /** The deposit receipt's own number — WAL0007. */
  walletNo: string | null;
  /** The fee receipt number the same row also carries — RCP0043. */
  receiptNo: string | null;
  studentId: string;
  classId: string | null;
  studentName: string;
  admissionNo: string | null;
  fatherName: string | null;
  className: string | null;
  section: string | null;
  /** What was handed over. */
  amount: number;
  /** Of that, what is being held. Equal to `amount` on a pure deposit. */
  held: number;
  /** What the family has on account now — read at print time, see above. */
  balance: number;
  paymentMode: string | null;
  referenceNo: string | null;
  /** The day the money arrived, which the clerk may have back-dated (0277). */
  paidOn: string;
  remark: string | null;
  sessionName: string | null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * One deposit, assembled.
 *
 * Returns null when the receipt is not a deposit — cancelled, or a payment that
 * merely kept its change. Both are refusals the caller turns into a sentence,
 * because printing either would produce a document asserting something the row
 * does not say.
 */
export async function loadWalletReceipt(
  receiptId: string,
): Promise<WalletReceiptDocument | null> {
  const supabase = await createClient();

  const { data: receipt } = await supabase
    .from('fee_receipts')
    .select(
      'id, wallet_no, receipt_no, student_id, class_id, amount, wallet_credit, payment_mode, reference_no, paid_on, remark, deleted_at, academic_session_id',
    )
    .eq('id', receiptId)
    .maybeSingle();

  if (!receipt || !receipt.student_id) return null;
  if (receipt.deleted_at) return null;

  /*
   * A pure deposit only. `wallet_credit = amount` is the same test
   * `assign_wallet_no` uses to decide whether to stamp a number at all, so a
   * receipt that reaches here without one is a receipt this document was never
   * meant for — and the two tests agreeing is what keeps that true.
   */
  const amount = Number(receipt.amount) || 0;
  const held = Number(receipt.wallet_credit) || 0;
  if (held <= 0 || Math.round(held * 100) !== Math.round(amount * 100)) return null;

  const [{ data: student }, { data: wallet }, { data: session }] = await Promise.all([
    supabase
      .from('students')
      .select('first_name, last_name, admission_no, father_name, class_name, section')
      .eq('id', receipt.student_id)
      .maybeSingle(),
    supabase
      .from('student_fee_wallets')
      .select('balance_amount')
      .eq('student_id', receipt.student_id)
      .maybeSingle(),
    receipt.academic_session_id
      ? supabase
          .from('academic_sessions')
          .select('name')
          .eq('id', receipt.academic_session_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  return {
    walletNo: receipt.wallet_no,
    receiptNo: receipt.receipt_no,
    studentId: receipt.student_id,
    classId: receipt.class_id,
    studentName: student
      ? [student.first_name, student.last_name].filter(Boolean).join(' ')
      : 'Unknown',
    admissionNo: student?.admission_no ?? null,
    fatherName: student?.father_name ?? null,
    className: student?.class_name ?? null,
    section: student?.section ?? null,
    amount,
    held,
    balance: Number(wallet?.balance_amount) || 0,
    paymentMode: receipt.payment_mode,
    referenceNo: receipt.reference_no,
    paidOn: receipt.paid_on,
    remark: receipt.remark,
    sessionName: (session as { name: string } | null)?.name ?? null,
  };
}

/** The design for this student's class, by the rule every fee document follows. */
export async function loadWalletReceiptTemplate(
  schoolId: string,
  classId: string | null,
): Promise<{ name: string; page_size: PageSize; html: string } | null> {
  const supabase = await createClient();

  const { data: id } = await supabase.rpc('fee_document_template_for', {
    p_school_id: schoolId,
    p_class_id: classId,
    p_kind: 'fee_wallet_receipt',
  });

  if (!id) return null;

  const { data } = await supabase
    .from('document_templates')
    .select('name, page_size, html')
    .eq('id', id)
    .maybeSingle();

  return data ?? null;
}

/**
 * The merged body.
 *
 * `{{receipt_no}}` resolves to the FEE receipt number and `{{wallet_no}}` to
 * the deposit's own, which is the one place this document differs from the
 * reversal papers: those carry one number under three token names, because
 * there is only ever one number for them to mean. Here there are genuinely two,
 * they mean different things, and a design that quoted the wrong one would send
 * a parent to the counter with a number nobody could find in the wallet
 * register.
 *
 * `{{amount}}` and `{{held_amount}}` are the same figure on a pure deposit, and
 * both are filled — a school copying a fee receipt layout into this design
 * should get a working document rather than a raw token on a paper a parent is
 * already holding.
 */
export async function walletReceiptBody(
  doc: WalletReceiptDocument,
  schoolId: string,
  template: { name: string; page_size: PageSize; html: string },
): Promise<string> {
  const supabase = await createClient();

  const [{ data: school }, policy, { data: student }] = await Promise.all([
    supabase.from('schools').select('name, address').eq('id', schoolId).maybeSingle(),
    loadFeePolicy(schoolId),
    supabase.from('students').select('details').eq('id', doc.studentId).maybeSingle(),
  ]);

  const values: Record<string, string> = {
    ...documentValues(policy.general, (student as { details: unknown } | null)?.details ?? null),
    school_name: (school as { name: string } | null)?.name ?? '',
    school_address: (school as { address: string | null } | null)?.address ?? '',
    academic_year: doc.sessionName ?? '',
    wallet_no: doc.walletNo ?? '—',
    receipt_no: doc.receiptNo ?? '',
    document_no: doc.walletNo ?? doc.receiptNo ?? '—',
    issue_date: formatDate(doc.paidOn),
    receipt_date: formatDate(doc.paidOn),
    payment_date: formatDate(doc.paidOn),
    student_name: doc.studentName,
    admission_no: padAdmissionNo(doc.admissionNo, policy.general.admission_no_padding),
    father_name: doc.fatherName ?? '',
    class: doc.className ?? '',
    section: doc.section ?? '',
    payment_mode: doc.paymentMode ?? '',
    reference_no: doc.referenceNo ?? '',
    amount: formatCurrency(doc.amount),
    fee_amount: formatCurrency(doc.amount),
    held_amount: formatCurrency(doc.held),
    wallet_balance: formatCurrency(doc.balance),
    amount_words: amountInWords(doc.amount),
    reason: doc.remark ?? '',
  };

  // Sanitised at render as well as at save, on `saveReceiptDesign`'s reasoning:
  // the row could have been written by something that is not the designer — a
  // restored backup, a direct SQL fix, a future importer.
  return renderTemplate(sanitizeTemplateHtml(template.html), values);
}

/** The whole printable document, ready for a print window. */
export async function walletReceiptHtml(
  doc: WalletReceiptDocument,
  schoolId: string,
  template: { name: string; page_size: PageSize; html: string },
): Promise<{ title: string; html: string }> {
  const body = await walletReceiptBody(doc, schoolId, template);
  const sheet = pageSheet(template.page_size);
  const heading = `Wallet deposit receipt ${doc.walletNo ?? ''}`.trim();

  return {
    title: `${heading} — ${doc.studentName}`,
    html: [
      '<!doctype html><html><head><meta charset="utf-8">',
      `<title>${escapeHtml(heading)}</title>`,
      `<style>@page { size: ${sheet.width} ${sheet.minHeight}; margin: 8mm; }` +
        ' * { box-sizing: border-box; }' +
        ' body { margin: 0; font: 12px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; }</style>',
      '</head><body>',
      body,
      '<script>window.addEventListener("load",function(){window.print();});</script>',
      '</body></html>',
    ].join('\n'),
  };
}
