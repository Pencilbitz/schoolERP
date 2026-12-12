import 'server-only';

import { createAdminClient } from '@/lib/supabase/server';
import type { FeePaymentOrderRow, Json } from '@/types/database';

/**
 * Turning one gateway payment into a receipt.
 *
 * ── Why this is its own module ─────────────────────────────────────────────
 * Two callers now write a receipt for an online payment, and they must write
 * the SAME receipt:
 *
 *   · `settlePayment` — the webhook, with no session and nobody to authorise;
 *   · `resolveGatewayPayment` — a clerk clearing the "paid, not receipted"
 *     list by hand, after confirming with the family.
 *
 * The second exists precisely because the first sometimes fails, so writing it
 * twice would guarantee the two drift — and the way they would drift is in the
 * fields nobody looks at until a report is wrong: the class and session the
 * receipt is filed against, the head that decides which receipt book numbers
 * it, the bank the day book splits takings by. Those are the exact three things
 * that were hard-coded null in an earlier version of the settle path and made
 * online payments invisible to class-wise collection.
 *
 * ── The service role, and what that obliges the caller to do ───────────────
 * Same rule as the rest of `lib/payments`: this runs as the service role
 * because one caller is a webhook with no session at all. It CANNOT see who is
 * asking. Every caller must have authorised its own user first — do not export
 * anything from here that takes a school id off a request body.
 *
 * ── One receipt per order, enforced here ───────────────────────────────────
 * The receipt is written first and the order is claimed second, with
 * `receipt_id is null` in the WHERE clause. Whoever wins that update owns the
 * receipt; whoever loses has theirs cancelled on the way out and is told.
 *
 * It has to be this way round because the receipt id is what the claim writes,
 * so there is nothing to claim with until the row exists. The alternative —
 * check, then write, then update — leaves a window in which two clerks both see
 * `receipt_id is null`, and two receipts for one payment is a worse problem
 * than none: the fee card shows the family has overpaid, and unpicking it takes
 * a day. See the memory in `settlePayment` about being run twice.
 */

/** What a receipt settles. Mirrors `fee_receipt_allocations`. */
export interface ReceiptAllocation {
  fee_type_id: string;
  installment_id: string | null;
  /**
   * The adhoc charge this line settles, when it is one (0271).
   *
   * Optional because the clerk-facing caller passes lines it has built itself
   * and older orders' `intent` blobs predate the field — both mean "not an
   * adhoc line", which is what null says.
   */
  adhoc_charge_id?: string | null;
  amount: number;
  /**
   * What the concession took off the part of this line being paid (0542).
   *
   * Optional for the same two reasons `adhoc_charge_id` is: the clerk-facing
   * caller builds its lines by hand, and an order raised before the field
   * existed has no concession recorded in its intent. Both mean "nothing to
   * state", which is what zero says.
   *
   * Worked out by `raiseFeeOrder` off the fee card, because this module runs as
   * the service role for a webhook with no session and must not build a card.
   */
  concession_amount?: number;
  /** The schemes that discounted this line, for the receipt to name (0542). */
  concession_names?: string[];
}

/**
 * The lines an order says it was paying, validated out of its `intent` blob.
 *
 * `intent` is jsonb written when the order was raised, so it is shaped by
 * whatever wrote it. Every field is checked rather than asserted: a malformed
 * line that reaches `fee_receipt_allocations` fails the insert and costs the
 * receipt its allocations, which the fee card then reports as money received
 * against nothing.
 */
export function allocationsFromIntent(intent: Json | null): ReceiptAllocation[] {
  const lines = Array.isArray(intent) ? intent : [];
  return lines
    .filter(
      (line): line is {
        fee_type_id: string;
        installment_id: string | null;
        adhoc_charge_id?: Json;
        amount: number;
        concession_amount?: Json;
        concession_names?: Json;
      } =>
        typeof line === 'object' &&
        line !== null &&
        typeof (line as { fee_type_id?: unknown }).fee_type_id === 'string' &&
        typeof (line as { amount?: unknown }).amount === 'number',
    )
    .map((line) => ({
      fee_type_id: line.fee_type_id,
      installment_id: line.installment_id ?? null,
      // Anything that is not a string is "no charge". An order raised before
      // the field existed simply has none, and reads as a priced line.
      adhoc_charge_id: typeof line.adhoc_charge_id === 'string' ? line.adhoc_charge_id : null,
      amount: line.amount,
      /*
       * Checked, not asserted, exactly like the field above — and for the sharper
       * reason that this one is a FIGURE printed on a receipt. Anything that is
       * not a finite number at or above zero reads as "no concession recorded",
       * which is the honest answer for every order raised before 0542.
       */
      concession_amount:
        typeof line.concession_amount === 'number' &&
        Number.isFinite(line.concession_amount) &&
        line.concession_amount > 0
          ? line.concession_amount
          : 0,
      concession_names: Array.isArray(line.concession_names)
        ? line.concession_names.filter((name): name is string => typeof name === 'string')
        : [],
    }));
}

export type ReceiptResult =
  | { ok: true; receiptId: string; allocationError: string | null }
  | { ok: false; reason: string };

export async function writeReceiptForOrder(
  order: Pick<
    FeePaymentOrderRow,
    | 'id'
    | 'school_id'
    | 'student_id'
    | 'amount'
    | 'convenience_fee'
    | 'provider'
    | 'description'
    | 'intent'
    | 'bank_account_id'
    | 'created_by'
  >,
  options: {
    /** The gateway's payment id, printed on the receipt as the reference. */
    referenceNo: string | null;
    remark: string;
    /**
     * What the receipt settles, when it is not what the order intended.
     *
     * Null means "use the order's own intent", which is the webhook's case and
     * the ordinary one. A clerk resolving a duplicate payment passes lines of
     * their own — the family paid twice for the same instalment, so this money
     * is put against something else rather than against a line already settled.
     */
    allocations?: ReceiptAllocation[] | null;
    /** Who is writing it. Null for the webhook, which has no user. */
    createdBy?: string | null;
  },
): Promise<ReceiptResult> {
  const supabase = createAdminClient();

  const allocations = options.allocations ?? allocationsFromIntent(order.intent);
  const heads = new Set(allocations.map((line) => line.fee_type_id));

  /*
   * The year and class this receipt belongs to.
   *
   * Facts about the STUDENT, so they are read from the student rather than
   * accepted from a caller — the webhook path has nobody to trust. Both were
   * hard-coded null once, which is why online payments never reached a
   * class-mapped receipt book and never appeared in a class-wise report.
   */
  const { data: student } = await supabase
    .from('students')
    .select('academic_session_id, class_id')
    .eq('id', order.student_id)
    .maybeSingle();

  const written = await supabase
    .from('fee_receipts')
    .insert({
      school_id: order.school_id,
      student_id: order.student_id,
      academic_session_id: student?.academic_session_id ?? null,
      class_id: student?.class_id ?? null,
      fee_for: order.description ?? 'Online payment',
      /*
       * The SCHOOL's money, not what the parent was charged — see 0315.
       *
       * When the school passes the gateway's charge on, a ₹2,000 bill charges
       * the parent ₹2,047.20. The surcharge never belonged to the school, so a
       * receipt naming the total would overstate collection in every report
       * that sums receipts, and would not reconcile against the fee it settles.
       */
      amount: Number(order.amount) - Number(order.convenience_fee ?? 0),
      payment_mode: 'online',
      reference_no: options.referenceNo,
      // Where the routing said this money would land (0130), carried onto the
      // receipt so the day book can split takings by bank without joining back
      // through the order.
      bank_account_id: order.bank_account_id ?? null,
      // Exactly one head, or null — the same rule the counter applies, and what
      // decides which receipt book numbers this (0132).
      primary_fee_type_id: heads.size === 1 ? [...heads][0] : null,
      /*
       * What the school allowed on what this payment settles (0542),
       * denormalised off the lines below exactly as the counter does it.
       *
       * NOT taken off `amount`: the family paid what the family paid, and this
       * says what they would otherwise have owed. The figures come from the
       * order's intent, which `raiseFeeOrder` filled from the fee card — see
       * `ReceiptAllocation.concession_amount`.
       */
      concession_amount:
        Math.round(
          allocations.reduce((sum, line) => sum + (line.concession_amount ?? 0), 0) * 100,
        ) / 100,
      concession_names: [
        ...new Set(
          allocations
            .filter((line) => (line.concession_amount ?? 0) > 0)
            .flatMap((line) => line.concession_names ?? []),
        ),
      ],
      remark: options.remark,
      created_by: options.createdBy ?? order.created_by,
    })
    .select('id')
    .single();

  if (written.error) {
    return { ok: false, reason: written.error.message };
  }

  /*
   * The claim. `receipt_id is null` is the lock.
   *
   * A webhook retry and a clerk pressing Resolve can arrive together, and both
   * will have read an order with no receipt. Only one of these updates changes
   * a row.
   */
  const { data: claimed } = await supabase
    .from('fee_payment_orders')
    .update({ receipt_id: written.data.id })
    .eq('id', order.id)
    .is('receipt_id', null)
    .select('id')
    .maybeSingle();

  if (!claimed) {
    /*
     * Somebody else got there first. The receipt just written is cancelled
     * rather than left behind — an unattached receipt is money on the books
     * twice, which is the exact failure this lock exists to prevent.
     *
     * Cancelled, not deleted: `fee_receipts` rows are never removed in this
     * system, and a soft-deleted row is a legible trace of what happened.
     */
    await supabase
      .from('fee_receipts')
      .update({
        deleted_at: new Date().toISOString(),
        remark: 'Cancelled automatically — this payment had already been receipted.',
      })
      .eq('id', written.data.id);

    return {
      ok: false,
      reason: 'This payment was receipted by somebody else a moment ago. Reload to see it.',
    };
  }

  /*
   * What the money settles, as allocations.
   *
   * Best effort, and reported rather than thrown: a failure here leaves the
   * money receipted and unattributed, which the fee card already knows how to
   * show. Losing the whole receipt over it would be far worse — the receipt is
   * the record that the school has the money.
   */
  let allocationError: string | null = null;
  if (allocations.length > 0) {
    const { error } = await supabase.from('fee_receipt_allocations').insert(
      allocations.map((line) => ({
        school_id: order.school_id,
        receipt_id: written.data.id,
        fee_type_id: line.fee_type_id,
        installment_id: line.installment_id ?? null,
        // Null for every priced line, and the charge's own id for an adhoc one
        // — the same two fields the counter writes, so a fee card cannot tell
        // which door the money came through.
        adhoc_charge_id: line.adhoc_charge_id ?? null,
        /*
         * The year this line settles (0275).
         *
         * The student's own, which for an online payment is always right: a
         * payment link is raised off the current card, and the arrears panel —
         * the one case a receipt spans two years — is a counter-only screen.
         * Left null, these rows are filtered out of every class register that
         * reads by year, so the instalment they cleared shows open for ever.
         */
        academic_session_id: student?.academic_session_id ?? null,
        amount: line.amount,
        // The share of this line's discount belonging to what was paid (0542).
        // Zero for a family with no concession and for every order raised before
        // the field existed.
        concession_amount: line.concession_amount ?? 0,
      })),
    );
    if (error) allocationError = error.message;
  }

  return { ok: true, receiptId: written.data.id, allocationError };
}
