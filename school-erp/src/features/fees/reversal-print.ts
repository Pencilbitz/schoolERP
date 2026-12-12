import 'server-only';

import { renderTemplate, pageSheet } from '@/features/templates/merge';
import { MODE_LABELS } from '@/features/fees/collection-rules';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { documentValues, padAdmissionNo } from '@/features/fees/fee-policy';
import { REVERSALS, type ReversalKind } from '@/features/fees/reversal-starters';
import { amountInWords, formatCurrency, formatDate } from '@/lib/format';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { createClient } from '@/lib/supabase/server';
import type { PageSize } from '@/types/database';

/**
 * The two papers a fees counter hands over when money goes the other way.
 *
 * ── Why one module for both ────────────────────────────────────────────────
 * A cancellation note and a refund voucher answer the same eight questions —
 * which family, which receipt, how much came off, why, who signed, when. They
 * differ in the verb and in which register they are numbered from, and nothing
 * else. Two modules would be two copies of the same merge map, and the copy
 * that got a bug fix would not be the one printing.
 *
 * ── Why printing is a READ here, unlike a challan ──────────────────────────
 * Issuing a challan writes a row, because a challan is a demand that did not
 * exist until somebody printed it — the number has to be minted at print time
 * or two prints would claim to be the same demand. Neither of these is like
 * that. A cancellation happened when the receipt was cancelled and its number
 * was stamped by a trigger then (0276); a refund happened when the refund row
 * was written and `refund_no` was stamped then (0067/0094). The paper is a
 * report of a fact that already exists, so printing it twice is reprinting,
 * not re-issuing, and nothing here writes.
 *
 * That is also why there is no "reprint" variant: every print IS a reprint.
 *
 * ── What is deliberately absent ────────────────────────────────────────────
 * There are no `{{line_…}}` rows. A cancellation voids a receipt whole — the
 * module has no partial cancellation and should not imply one — and a refund's
 * own lines are in `fee_refund_allocations`, which reopen instalments rather
 * than describing what the family is being handed. A voucher that itemised the
 * instalments it reopens would read as a bill.
 */

/** What either document needs, whichever of the two it is. */
export interface ReversalDocument {
  kind: ReversalKind;
  /** The note's or the voucher's own number. Null on a row that predates 0276. */
  documentNo: string | null;
  studentId: string | null;
  classId: string | null;
  studentName: string;
  admissionNo: string | null;
  fatherName: string | null;
  className: string | null;
  section: string | null;
  /** The receipt this reverses, which both documents quote. */
  receiptNo: string | null;
  receiptDate: string | null;
  paymentMode: string | null;
  referenceNo: string | null;
  /**
   * How the money originally arrived, part by part (0317).
   *
   * Empty on nearly every reversal, and empty means what it always meant: the
   * receipt arrived entirely as `paymentMode` says. On a split it matters more
   * here than anywhere else — a cancellation note is the school's account of
   * money it has stopped claiming, and "cancelled: ₹10,000, paid by cheque"
   * over a payment that was ₹2,000 in cash tells the person handing the money
   * back the wrong thing to hand back.
   *
   * `paymentMode` and `referenceNo` above are still filled, with the largest
   * part, so a school's existing note design keeps printing exactly as it did.
   */
  tenders: { mode: string; label: string; amount: number; reference: string | null }[];
  amount: number;
  reason: string;
  approvedBy: string | null;
  decidedOn: string | null;
  /** Set only on a bounce, which is a cancellation the school did not choose. */
  bounced: boolean;
  /**
   * The year the money was taken in, not the year the paper is printed.
   *
   * A refund settled in June against last year's receipt belongs on last year's
   * head, and a note that printed today's session would file the reversal in
   * the wrong book — which is the same rule 0275 applies to a refund's own
   * allocations.
   */
  sessionName: string | null;
}

/**
 * How one receipt arrived, part by part (0317). Empty for nearly all of them.
 *
 * Its own round trip rather than a join on the receipt query above, because the
 * answer is empty on almost every reversal and the query it would complicate is
 * the one that decides whether the document may be produced at all.
 */
async function tenderLegs(
  receiptId: string,
): Promise<{ mode: string; label: string; amount: number; reference: string | null }[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('fee_receipt_tenders')
    .select('seq, payment_mode, amount, reference_no')
    .eq('receipt_id', receiptId)
    .order('seq');

  return (data ?? []).map((leg) => ({
    mode: leg.payment_mode,
    label: MODE_LABELS[leg.payment_mode] ?? leg.payment_mode,
    amount: Number(leg.amount),
    reference: leg.reference_no,
  }));
}

/** The parts of a split payment, in one line (0317). */
function describeTenders(
  legs: { label: string; amount: number; reference: string | null }[],
): string {
  return legs
    .map((leg) =>
      leg.reference
        ? `${leg.label} ${formatCurrency(leg.amount)} · ${leg.reference}`
        : `${leg.label} ${formatCurrency(leg.amount)}`,
    )
    .join(' · ');
}

/** The session a reversal belongs to: the one the receipt was taken in. */
async function sessionNameOf(sessionId: string | null): Promise<string | null> {
  if (!sessionId) return null;

  const supabase = await createClient();
  const { data } = await supabase
    .from('academic_sessions')
    .select('name')
    .eq('id', sessionId)
    .maybeSingle();

  return (data as { name: string } | null)?.name ?? null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** The name on a profile, for the "cancelled by" and "approved by" lines. */
async function nameOf(userId: string | null): Promise<string | null> {
  if (!userId) return null;

  const supabase = await createClient();
  const { data } = await supabase
    .from('profiles')
    .select('full_name')
    .eq('id', userId)
    .maybeSingle();

  return (data as { full_name: string | null } | null)?.full_name ?? null;
}

/** The student's half of either document, which both read the same way. */
async function studentFacts(studentId: string | null) {
  if (!studentId) {
    return { name: 'Student', admissionNo: null, fatherName: null, className: null, section: null };
  }

  const supabase = await createClient();

  /*
   * The class is read off the STUDENT, not through a join to `classes`.
   *
   * `classes` has a name and no section — the section a child is actually in is
   * denormalised onto the student as `class_name`/`section`, which is what
   * `receipt-print.ts` has always read. An embedded `classes(name, section)`
   * asks for a column that does not exist, so PostgREST returns nothing at all
   * and the whole row comes back null: the note then prints "Student" with a
   * blank admission number, which is how this was caught.
   */
  const { data } = await supabase
    .from('students')
    .select('first_name, last_name, admission_no, father_name, class_name, section')
    .eq('id', studentId)
    .maybeSingle();

  const row = data as {
    first_name: string | null;
    last_name: string | null;
    admission_no: string | null;
    father_name: string | null;
    class_name: string | null;
    section: string | null;
  } | null;

  return {
    name: [row?.first_name, row?.last_name].filter(Boolean).join(' ').trim() || 'Student',
    admissionNo: row?.admission_no ?? null,
    fatherName: row?.father_name ?? null,
    className: row?.class_name ?? null,
    section: row?.section ?? null,
  };
}

/* -------------------------------------------------------------------------- */
/* Loading one of each                                                        */
/* -------------------------------------------------------------------------- */

/**
 * A cancelled receipt, as the note that explains it.
 *
 * Returns null while the receipt is LIVE. A cancellation note for a receipt
 * that still stands is a document asserting something untrue, and the print
 * path must refuse to produce one rather than print it with the fields blank.
 */
export async function loadCancellation(receiptId: string): Promise<ReversalDocument | null> {
  const supabase = await createClient();

  const { data } = await supabase
    .from('fee_receipts')
    .select(
      'id, receipt_no, cancellation_no, amount, remark, payment_mode, reference_no, created_at, ' +
        'deleted_at, deleted_by, bounced_at, student_id, class_id, academic_session_id',
    )
    .eq('id', receiptId)
    .maybeSingle();

  const row = data as {
    id: string;
    receipt_no: string | null;
    cancellation_no: string | null;
    amount: number;
    remark: string | null;
    payment_mode: string | null;
    reference_no: string | null;
    created_at: string;
    deleted_at: string | null;
    deleted_by: string | null;
    bounced_at: string | null;
    student_id: string | null;
    class_id: string | null;
    academic_session_id: string | null;
  } | null;

  if (!row || !row.deleted_at) return null;

  const student = await studentFacts(row.student_id);

  return {
    kind: 'fee_cancellation_note',
    documentNo: row.cancellation_no,
    studentId: row.student_id,
    classId: row.class_id,
    studentName: student.name,
    admissionNo: student.admissionNo,
    fatherName: student.fatherName,
    className: student.className,
    section: student.section,
    receiptNo: row.receipt_no,
    receiptDate: row.created_at,
    paymentMode: row.payment_mode,
    referenceNo: row.reference_no,
    tenders: await tenderLegs(row.id),
    amount: Number(row.amount) || 0,
    /*
     * A bounce writes its own reason and the school never typed one, so saying
     * "no reason recorded" there would be a reproach for something nobody did.
     * The remark is the reason on an ordinary cancellation — `cancelFeeReceipt`
     * writes the clerk's words into it.
     */
    reason: row.bounced_at
      ? row.remark || 'Cheque returned unpaid by the bank.'
      : row.remark || 'No reason recorded.',
    approvedBy: await nameOf(row.deleted_by),
    decidedOn: row.deleted_at,
    bounced: row.bounced_at !== null,
    sessionName: await sessionNameOf(row.academic_session_id),
  };
}

/**
 * A refund, as the voucher that pays it.
 *
 * Returns null on a refund that has not been approved. A voucher is an
 * instruction to hand money over; printing one for a request nobody has signed
 * is how a counter pays out on a refund that was later rejected.
 */
export async function loadRefundVoucher(refundId: string): Promise<ReversalDocument | null> {
  const supabase = await createClient();

  const { data } = await supabase
    .from('fee_refunds')
    .select(
      'id, refund_no, amount, reason, mode, reference_no, status, decided_by, decided_at, ' +
        'requested_at, student_id, class_id, receipt_id, academic_session_id',
    )
    .eq('id', refundId)
    .maybeSingle();

  const row = data as {
    refund_no: string | null;
    amount: number;
    reason: string;
    mode: string | null;
    reference_no: string | null;
    status: string;
    decided_by: string | null;
    decided_at: string | null;
    requested_at: string;
    student_id: string;
    class_id: string | null;
    receipt_id: string;
    academic_session_id: string | null;
  } | null;

  if (!row || row.status !== 'approved') return null;

  const [student, { data: receipt }] = await Promise.all([
    studentFacts(row.student_id),
    supabase
      .from('fee_receipts')
      .select('receipt_no, created_at')
      .eq('id', row.receipt_id)
      .maybeSingle(),
  ]);

  const against = receipt as { receipt_no: string | null; created_at: string } | null;

  return {
    kind: 'fee_refund_voucher',
    documentNo: row.refund_no,
    studentId: row.student_id,
    classId: row.class_id,
    studentName: student.name,
    admissionNo: student.admissionNo,
    fatherName: student.fatherName,
    className: student.className,
    section: student.section,
    receiptNo: against?.receipt_no ?? null,
    receiptDate: against?.created_at ?? null,
    // The mode the money is going back BY, which is the useful fact on a
    // voucher — not the mode it came in by, which the receipt already states.
    paymentMode: row.mode,
    referenceNo: row.reference_no,
    /*
     * Deliberately empty on a refund voucher. `paymentMode` here is how the
     * school is PAYING THE MONEY BACK, which is a decision made when the
     * voucher is raised and has nothing to do with how the family originally
     * paid — a cheque refund against a part-cash receipt is ordinary. Listing
     * the receipt's legs beside it would read as an instruction to hand back
     * ₹2,000 in cash, which is exactly what the voucher is not saying.
     */
    tenders: [],
    amount: Number(row.amount) || 0,
    reason: row.reason,
    approvedBy: await nameOf(row.decided_by),
    decidedOn: row.decided_at ?? row.requested_at,
    bounced: false,
    sessionName: await sessionNameOf(row.academic_session_id),
  };
}

/* -------------------------------------------------------------------------- */
/* The design, and the merge                                                  */
/* -------------------------------------------------------------------------- */

/** The design for this student's class, by the same rule a receipt follows. */
export async function loadReversalTemplate(
  schoolId: string,
  classId: string | null,
  kind: ReversalKind,
): Promise<{ name: string; page_size: PageSize; html: string } | null> {
  const supabase = await createClient();

  const { data: id } = await supabase.rpc('fee_document_template_for', {
    p_school_id: schoolId,
    p_class_id: classId,
    p_kind: kind,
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
 * The merged body, without the document around it.
 *
 * Both number tokens are filled on both kinds — `{{cancellation_no}}` and
 * `{{refund_no}}` resolve to this document's own number whichever it is. A
 * school that copies its voucher layout into a note, or the other way round,
 * should get a working document rather than a raw token on a paper somebody is
 * holding; there is only ever one number here for either to mean.
 */
export async function reversalBody(
  doc: ReversalDocument,
  schoolId: string,
  template: { name: string; page_size: PageSize; html: string },
): Promise<string> {
  const supabase = await createClient();

  const [{ data: school }, policy, { data: student }] = await Promise.all([
    supabase.from('schools').select('name, address').eq('id', schoolId).maybeSingle(),
    loadFeePolicy(schoolId),
    doc.studentId
      ? supabase.from('students').select('details').eq('id', doc.studentId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const number = doc.documentNo ?? '—';

  const values: Record<string, string> = {
    ...documentValues(policy.general, (student as { details: unknown } | null)?.details ?? null),
    school_name: (school as { name: string } | null)?.name ?? '',
    school_address: (school as { address: string | null } | null)?.address ?? '',
    academic_year: doc.sessionName ?? '',
    // Both tokens, one number — see the note above.
    cancellation_no: number,
    refund_no: number,
    document_no: number,
    issue_date: formatDate(doc.decidedOn),
    student_name: doc.studentName,
    admission_no: padAdmissionNo(doc.admissionNo, policy.general.admission_no_padding),
    father_name: doc.fatherName ?? '',
    class: doc.className ?? '',
    section: doc.section ?? '',
    receipt_no: doc.receiptNo ?? '',
    receipt_date: formatDate(doc.receiptDate),
    payment_mode: doc.paymentMode ?? '',
    reference_no: doc.referenceNo ?? '',
    /*
     * How the receipt being reversed originally arrived (0317). The same pair
     * the fee receipt carries and for the same reasons — see `templateValues`
     * in `receipt-print.ts`: `payment_modes` is the breakdown and is blank on a
     * single-mode receipt, `payment_summary` is never blank and is what the
     * starter design below puts in its "Paid by" cell.
     *
     * It matters more on this document than on any other. A cancellation note
     * is the school's account of money it has stopped claiming, and "₹10,000,
     * paid by cheque" over a payment that was ₹2,000 in cash tells whoever is
     * handing it back the wrong thing to hand back.
     */
    payment_modes: doc.tenders.length > 0 ? describeTenders(doc.tenders) : '',
    payment_summary:
      doc.tenders.length > 0
        ? describeTenders(doc.tenders)
        : [doc.paymentMode, doc.referenceNo].filter(Boolean).join(' · '),
    amount: formatCurrency(doc.amount),
    amount_words: amountInWords(doc.amount),
    reason: doc.reason,
    approved_by: doc.approvedBy ?? '',
    decided_on: formatDate(doc.decidedOn),
  };

  // Sanitised at render as well as at save, on `saveReceiptDesign`'s reasoning:
  // the row could have been written by something that is not the designer — a
  // restored backup, a direct SQL fix, a future importer.
  return renderTemplate(sanitizeTemplateHtml(template.html), values);
}

export interface PrintableReversal {
  title: string;
  html: string;
}

/** The whole printable document, ready for a print window. */
export async function reversalHtml(
  doc: ReversalDocument,
  schoolId: string,
  template: { name: string; page_size: PageSize; html: string },
): Promise<PrintableReversal> {
  const body = await reversalBody(doc, schoolId, template);
  const sheet = pageSheet(template.page_size);
  const label = REVERSALS[doc.kind].name;
  const heading = `${label} ${doc.documentNo ?? ''}`.trim();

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
