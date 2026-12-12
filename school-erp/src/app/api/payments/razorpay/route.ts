import { NextResponse } from 'next/server';

import { webhookGatewaysFor } from '@/lib/payments/gateway';
import { settlePayment } from '@/lib/payments/settle';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * One Razorpay webhook for every school.
 *
 * ── Why this exists beside `/api/payments/<code>` ──────────────────────────
 * The per-school endpoint assumes one Razorpay account per school. Under the
 * EduOrbiq partner key, many schools take payments through ONE account, and a
 * Razorpay webhook belongs to an account, not to a school: every school's
 * events reach every URL registered on it. The per-school endpoint answers
 * another school's order with a 500 ("no order matches"), Razorpay retries it
 * for a day and then switches the webhook off, and from then on nobody's
 * payment becomes a receipt. Razorpay also caps an account at 30 URLs.
 *
 * So this endpoint is registered once, and the ORDER names the school.
 *
 * ── How a request is trusted ───────────────────────────────────────────────
 * The order id is read from the body BEFORE the signature is checked, only to
 * find out whose secret to check it with. Nothing is written on the strength
 * of that read:
 *
 *   1. find our order by Razorpay's order id (ids are unique across Razorpay)
 *   2. verify the signature against that school's Razorpay webhook secrets,
 *      the account the order was raised on first
 *   3. only then parse the event and settle it, for that school
 *
 * A body naming an order we never raised is acknowledged and ignored. It is
 * either another product's traffic on the same Razorpay account or noise, and
 * answering it with anything but 200 is how a shared webhook gets disabled.
 *
 * ── Status codes, as in the per-school endpoint ────────────────────────────
 *   200  understood (including ignored events and repeats), stop sending
 *   401  our order, but the signature did not verify against its school
 *   500  we failed to record something we should have; please send it again
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The Razorpay order this event is about, if it names one. Unverified. */
function orderIdIn(raw: string): string | null {
  try {
    const body = JSON.parse(raw) as {
      payload?: {
        payment?: { entity?: { order_id?: unknown } };
        order?: { entity?: { id?: unknown } };
      };
    };
    const fromPayment = body.payload?.payment?.entity?.order_id;
    if (typeof fromPayment === 'string' && fromPayment) return fromPayment;
    const fromOrder = body.payload?.order?.entity?.id;
    if (typeof fromOrder === 'string' && fromOrder) return fromOrder;
    return null;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  // Read ONCE, as text: the signature is over these exact bytes.
  const raw = await request.text();

  const providerOrderId = orderIdIn(raw);
  if (!providerOrderId) {
    // Settlement, dispute, account events and the like: nothing of ours to
    // match, and nothing the per-school endpoint would have acted on either.
    return NextResponse.json({ ok: true, outcome: 'ignored' });
  }

  const supabase = createAdminClient();
  const { data: orders, error } = await supabase
    .from('fee_payment_orders')
    .select('school_id, gateway_id')
    .eq('provider', 'razorpay')
    .eq('provider_order_id', providerOrderId)
    .limit(2);

  if (error) {
    console.error(`[payments] razorpay: order lookup failed for ${providerOrderId}`, error);
    return NextResponse.json({ error: 'lookup failed' }, { status: 500 });
  }

  if (!orders || orders.length === 0) {
    return NextResponse.json({ ok: true, outcome: 'not ours' });
  }

  // Razorpay order ids are unique, so two rows means something wrote one
  // twice. Refuse to guess which school's books this money belongs in.
  if (orders.length > 1) {
    console.error(`[payments] razorpay: ${providerOrderId} is on more than one order`);
    return NextResponse.json({ error: 'ambiguous order' }, { status: 200 });
  }

  const { school_id: schoolId, gateway_id: gatewayId } = orders[0];

  const gateways = (await webhookGatewaysFor(schoolId)).filter(
    (entry) => entry.adapter.id === 'razorpay',
  );
  // The account the order was raised on is the one Razorpay signed with.
  gateways.sort(
    (a, b) => Number(b.gatewayId === gatewayId) - Number(a.gatewayId === gatewayId),
  );

  const matched = gateways.find((entry) =>
    entry.adapter.verifySignature(entry.config, raw, request.headers),
  );

  if (!matched) {
    console.error(
      `[payments] razorpay: signature for ${providerOrderId} did not verify against any of ${gateways.length} Razorpay account(s) of school ${schoolId}`,
    );
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  let event;
  try {
    event = matched.adapter.parseWebhook(raw);
  } catch {
    console.error(`[payments] razorpay: verified webhook for ${providerOrderId} could not be parsed`);
    return NextResponse.json({ ok: true, outcome: 'unparsed' });
  }

  const result = await settlePayment(event, schoolId);

  if (!result.ok) {
    console.error(`[payments] razorpay: ${result.reason}`);
    return NextResponse.json({ error: result.reason }, { status: result.retry ? 500 : 200 });
  }

  return NextResponse.json({ ok: true, outcome: result.outcome });
}
