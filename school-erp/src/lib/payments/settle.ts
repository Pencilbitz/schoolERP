import 'server-only';

import { expireSupersededLinks } from '@/lib/payments/links';
import { writeReceiptForOrder } from '@/lib/payments/receipt';
import { createAdminClient } from '@/lib/supabase/server';
import type { WebhookEvent } from '@/lib/payments/types';
import type { Json } from '@/types/database';

/**
 * Turning a confirmed payment into money the school has.
 *
 * This runs from a webhook: no session, no tenant, no user. It uses the service
 * role because there is nobody to authorise — the authority is the gateway's
 * signature, checked by the caller before this is reached. If you are reading
 * this because you want to call it from somewhere else: don't, unless you have
 * verified a signature first.
 *
 * ── Everything here is about being run twice ────────────────────────────────
 * Gateways retry. A webhook that does not get a 200 fast enough is sent again,
 * and networks deliver duplicates on their own. Two receipts for one payment is
 * a reconciliation problem that costs a morning, so:
 *
 *   · the order row is claimed with `status = 'created'` in the WHERE clause,
 *     which makes the first writer the only writer;
 *   · a second delivery finds nothing to claim and reports success, because
 *     the payment did happen and the gateway should stop retrying;
 *   · `receipt_id` is unique, so even a race that beat the status check cannot
 *     leave two receipts attached.
 *
 * ── And about not being believed too easily ─────────────────────────────────
 * The amount is compared against what the school raised. A gateway reporting
 * ₹100 for a ₹10,000 order is a misconfiguration or an attack; either way no
 * receipt is written and the order is left for a person to look at.
 */

export type SettleResult =
  | { ok: true; outcome: 'settled' | 'already' | 'noted' }
  /**
   * Something is wrong, and `retry` says whether sending it again could ever
   * help — which the route turns into a 500 or a 200.
   *
   * The distinction is not tidiness. A gateway retries a 500 for a day and then
   * disables the endpoint for being unreliable, so answering 500 to a permanent
   * condition spends the school's ONLY webhook on a delivery that can never
   * succeed. An amount that disagrees with the order will disagree just as much
   * on the twelfth attempt; a payment for an order this system has not finished
   * writing might not.
   */
  | { ok: false; reason: string; retry: boolean };

export async function settlePayment(
  event: WebhookEvent,
  /** The school the webhook URL named and whose secret verified it. */
  schoolId: string,
): Promise<SettleResult> {
  if (!event.providerOrderId) {
    // Acknowledged, not retried: an event with no order reference is one we can
    // never match, and asking the gateway to keep sending it helps nobody.
    return { ok: true, outcome: 'noted' };
  }

  const supabase = createAdminClient();

  const { data: order } = await supabase
    .from('fee_payment_orders')
    .select('*')
    .eq('provider_order_id', event.providerOrderId)
    // Only this school's orders. A webhook is verified with one school's
    // secret; it may settle that school's orders and no other's, whatever
    // order id it carries.
    .eq('school_id', schoolId)
    .maybeSingle();

  if (!order) {
    // A payment for an order this system never raised. Reported as a failure so
    // it is visible in the route's logs — money has moved and the school cannot
    // attribute it, which somebody needs to know about. Retried, because the
    // one benign way to get here is a delivery that overtook our own write.
    return { ok: false, reason: `No order matches ${event.providerOrderId}.`, retry: true };
  }

  if (event.kind === 'failed') {
    await supabase
      .from('fee_payment_orders')
      .update({
        status: 'failed',
        provider_payment_id: event.providerPaymentId,
        failure_reason: event.failureReason,
        last_event: event as unknown as Json,
      })
      .eq('id', order.id)
      .eq('status', 'created');
    return { ok: true, outcome: 'noted' };
  }

  /*
   * Authorised, not captured.
   *
   * No money and no receipt — but written down, because on an account with
   * auto-capture off this is where every payment ends up and the silence is
   * indistinguishable from a family who never paid. The note goes on the order
   * so it shows under the row's status on the gateway console.
   *
   * Guarded on `status = 'created'`: the capture event may well arrive first,
   * and a note must never be allowed to talk over a settled payment.
   */
  if (event.kind === 'authorised') {
    await supabase
      .from('fee_payment_orders')
      .update({
        provider_payment_id: event.providerPaymentId,
        failure_reason:
          'Authorised at the gateway but not captured. The family has been charged nothing yet — capture it at the gateway, or switch auto-capture on for this account.',
        last_event: event as unknown as Json,
      })
      .eq('id', order.id)
      .eq('status', 'created');
    return { ok: true, outcome: 'noted' };
  }

  /*
   * Refunded at the gateway, by somebody in the provider's dashboard.
   *
   * Recorded against the order and nowhere else. It deliberately does NOT
   * cancel the receipt or raise a refund voucher: a refund in this product is
   * drawn against a receipt and passes an approval band (0280), and a webhook
   * is not an approver. What this buys the school is knowing it happened.
   */
  if (event.kind === 'refunded') {
    const sent = event.refundAmount ?? event.amount;
    await supabase
      .from('fee_payment_orders')
      .update({
        failure_reason: `Refunded at the gateway${sent != null ? ` — ₹${sent.toFixed(2)}` : ''}. The receipt still stands; raise a refund against it if the money is genuinely going back.`,
        last_event: event as unknown as Json,
      })
      .eq('id', order.id);
    return { ok: true, outcome: 'noted' };
  }

  if (event.kind !== 'paid') return { ok: true, outcome: 'noted' };

  if (order.status === 'paid') {
    if (order.receipt_id) return { ok: true, outcome: 'already' };

    /*
     * Paid, and the receipt never landed — a redelivery after a failed write.
     * This is the retry the failure branch below asks the gateway for, so it
     * has to actually try again. `writeReceiptForOrder` claims `receipt_id`
     * uniquely, so a clerk clearing the same order from the "paid, not
     * receipted" screen at the same moment cannot produce a second receipt.
     */
    const again = await writeReceiptForOrder(order, {
      referenceNo: order.provider_payment_id ?? event.providerPaymentId,
      remark: `Paid online via ${order.provider}.`,
    });
    if (!again.ok) {
      // Still on the clerk's screen; another delivery would fail the same way.
      return { ok: false, reason: `Receipt still could not be written for ${event.providerOrderId}.`, retry: false };
    }
    await supabase
      .from('fee_payment_orders')
      .update({ failure_reason: null })
      .eq('id', order.id);
    return { ok: true, outcome: 'already' };
  }

  // The school raised this figure; the gateway is reporting one. They must
  // agree to the paisa.
  if (event.amount !== null && Math.abs(Number(order.amount) - event.amount) > 0.009) {
    await supabase
      .from('fee_payment_orders')
      .update({
        failure_reason: `Gateway reported ${event.amount} against an order for ${order.amount}.`,
        last_event: event as unknown as Json,
      })
      .eq('id', order.id);
    return {
      ok: false,
      reason: `Amount mismatch on ${event.providerOrderId}: order ${order.amount}, gateway ${event.amount}.`,
      // Never retried. The figures cannot come to agree by being sent again,
      // and a day of 500s is how a school loses its webhook.
      retry: false,
    };
  }

  // Claim the order. The status filter is the lock: whichever delivery gets
  // here first is the one that writes the receipt.
  //
  // `failed` and `expired` are claimable too, because the gateway can still
  // take money on them:
  //   · a declined UPI attempt marks the order `failed`, and the parent retries
  //     on the SAME gateway order — Razorpay and Cashfree both allow it;
  //   · `expireSupersededLinks` marks an order `expired` while the parent may
  //     still have its checkout open, and pays it.
  // Claiming only `created` dropped those payments with a 200 and no receipt —
  // the family charged, the fee card still showing it due, and nothing on the
  // "paid, not receipted" screen. The money is real; it gets a receipt.
  const claimed = await supabase
    .from('fee_payment_orders')
    .update({
      status: 'paid',
      provider_payment_id: event.providerPaymentId,
      settled_at: new Date().toISOString(),
      // A retried order still carries the earlier attempt's decline reason.
      failure_reason: null,
      last_event: event as unknown as Json,
    })
    .eq('id', order.id)
    .in('status', ['created', 'failed', 'expired'])
    .select('id')
    .maybeSingle();

  if (!claimed.data) {
    // Somebody else claimed it between the read and the write. The payment is
    // recorded; this delivery has nothing left to do.
    return { ok: true, outcome: 'already' };
  }

  /*
   * The receipt itself is written by `writeReceiptForOrder`, shared with the
   * clerk-facing path that clears the "paid, not receipted" list.
   *
   * It was inline here until that second caller existed. Two copies would have
   * drifted in exactly the fields nobody reads until a report is wrong — the
   * class and session the receipt is filed against, the head that decides its
   * receipt book, the bank the day book splits by.
   */
  const receipt = await writeReceiptForOrder(order, {
    referenceNo: event.providerPaymentId,
    remark: `Paid online via ${order.provider}.`,
  });

  if (!receipt.ok) {
    // The money is real and the receipt is not. Left as 'paid' with the reason
    // recorded rather than rolled back to 'created', because rolling back would
    // invite the next retry to charge nothing and write nothing while the
    // school still has the money. The order now shows on the "paid, not
    // receipted" screen, which is what that screen is for.
    await supabase
      .from('fee_payment_orders')
      .update({ failure_reason: `Paid, but the receipt failed: ${receipt.reason}` })
      .eq('id', order.id);
    return {
      ok: false,
      reason: `Receipt could not be written for ${event.providerOrderId}.`,
      // Worth another delivery: the order is already marked paid, so a retry
      // that succeeds writes the missing receipt and one that does not costs
      // nothing. Failing that, the clerk's "paid, not receipted" list has it.
      retry: true,
    };
  }

  if (receipt.allocationError) {
    await supabase
      .from('fee_payment_orders')
      .update({
        failure_reason: `Receipt written; what it settles could not be recorded: ${receipt.allocationError}`,
      })
      .eq('id', order.id);
  }

  /*
   * Every other link this family holds is now stale.
   *
   * The order that just settled was raised for everything outstanding, so an
   * older one asks for money this payment has already covered — and it stays
   * payable at the gateway until something says otherwise. Last, and not
   * awaited for anything: the receipt is written either way.
   */
  await expireSupersededLinks(
    order.student_id,
    order.id,
    'Closed automatically — another payment settled what this link was raised for.',
  );

  return { ok: true, outcome: 'settled' };
}
