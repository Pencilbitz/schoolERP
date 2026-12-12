import 'server-only';

import { createAdminClient } from '@/lib/supabase/server';

/**
 * Closing the payment links a family should no longer be able to pay.
 *
 * ── The hole this fills ────────────────────────────────────────────────────
 * A link is a `fee_payment_orders` row, and `payment_link` — the definer RPC
 * behind `/pay/<uuid>` — serves any row whose status is still `created`.
 * Nothing ever moved a row off `created`: not raising a newer link, not paying
 * one, not time. So every link a school had ever raised for a child stayed live
 * for ever, and the second one settling did nothing to the first.
 *
 * That is a family paying twice. It is not hypothetical — on 2026-09-04 a
 * ₹250 charge was raised twice, paid once, receipted, and the older link still
 * rendered "Pay ₹250.00" against a charge with nothing outstanding on it.
 *
 * ── Why superseding is safe, and why paying supersedes ─────────────────────
 * The office raises a link for EVERYTHING outstanding — that is what the dialog
 * says and all it can do — so a newer link is a strict superset of an older
 * one, and a payment against the older one can only ever be money the newer one
 * also asks for. On the same reasoning, a payment that settles ends every other
 * open link for that student: the card it was computed from has moved.
 *
 * ── Expired, not deleted ───────────────────────────────────────────────────
 * `expired` is a status the schema has always had and nothing wrote. The row
 * stays, with its reason, because the gateway console lists every order ever
 * raised and "why can this family not pay" is a question somebody will ask.
 *
 * Best effort by design: the caller has already done the thing that matters —
 * raised an order, or written a receipt — and neither should be undone because
 * a tidying update failed. A failure leaves a stale link, which is the world as
 * it was before this existed.
 */
export async function expireSupersededLinks(
  studentId: string,
  keepOrderId: string,
  reason: string,
): Promise<number> {
  const supabase = createAdminClient();

  const { data } = await supabase
    .from('fee_payment_orders')
    .update({ status: 'expired', failure_reason: reason })
    .eq('student_id', studentId)
    .eq('status', 'created')
    .neq('id', keepOrderId)
    .select('id');

  return data?.length ?? 0;
}
