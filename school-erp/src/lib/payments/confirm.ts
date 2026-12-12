import 'server-only';

import { webhookGatewaysFor } from '@/lib/payments/gateway';
import { settlePayment } from '@/lib/payments/settle';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * Ask the gateway about orders that are still open, and settle what it says.
 *
 * ── Why the webhook is not enough ──────────────────────────────────────────
 * On 2026-12-11 a parent paid ₹1 in the app, Razorpay captured it, and the
 * fee stayed "pending": the webhook was not registered on the account, so the
 * only message that turns money into a receipt never arrived. A webhook can
 * also be late, or switched off by the gateway after a day of failures. The
 * family has paid either way, and must not be told otherwise.
 *
 * So the open order is checked with the gateway directly: when checkout
 * reports success, and whenever the parent's pay page is opened. Whatever the
 * gateway reports goes through `settlePayment`, the same path a webhook takes,
 * so a payment confirmed both ways is receipted once (`already`).
 *
 * Nothing here trusts the browser. The caller names an order; what happened
 * to it is read from the gateway with the school's own keys.
 */

const OPEN = ['created', 'failed', 'expired'] as const;

export interface ConfirmOutcome {
  orderId: string;
  /** `paid` when this call (or an earlier one) receipted it. */
  status: 'paid' | 'open' | 'unknown';
}

async function confirmRow(row: {
  id: string;
  school_id: string;
  gateway_id: string | null;
  provider_order_id: string | null;
}): Promise<ConfirmOutcome> {
  if (!row.provider_order_id) return { orderId: row.id, status: 'unknown' };

  const gateways = await webhookGatewaysFor(row.school_id);
  const gateway =
    gateways.find((entry) => entry.gatewayId === row.gateway_id) ??
    (row.gateway_id === null ? gateways[0] : undefined);
  if (!gateway?.adapter.fetchOrderStatus) return { orderId: row.id, status: 'unknown' };

  let event;
  try {
    event = await gateway.adapter.fetchOrderStatus(gateway.config, row.provider_order_id);
  } catch (error) {
    console.error(`[payments] confirm ${row.provider_order_id}:`, error);
    return { orderId: row.id, status: 'unknown' };
  }
  if (!event) return { orderId: row.id, status: 'open' };

  const result = await settlePayment(event, row.school_id);
  if (!result.ok) {
    console.error(`[payments] confirm ${row.provider_order_id}: ${result.reason}`);
    return { orderId: row.id, status: 'unknown' };
  }
  return { orderId: row.id, status: event.kind === 'paid' ? 'paid' : 'open' };
}

/** One order, by our id. Used when checkout reports success. */
export async function confirmPaymentOrder(orderId: string): Promise<ConfirmOutcome> {
  const { data } = await createAdminClient()
    .from('fee_payment_orders')
    .select('id, school_id, gateway_id, provider_order_id, status')
    .eq('id', orderId)
    .maybeSingle();

  if (!data) return { orderId, status: 'unknown' };
  if (data.status === 'paid') return { orderId, status: 'paid' };
  if (!(OPEN as readonly string[]).includes(data.status)) return { orderId, status: 'unknown' };
  return confirmRow(data);
}

/**
 * A student's recent open orders. Used when the parent's pay page opens.
 *
 * Bounded twice, because it runs on a page load: only orders from the last
 * two days (an older one the family abandoned is not worth a gateway call on
 * every visit), and at most five of them.
 */
export async function confirmOpenOrdersFor(studentId: string): Promise<ConfirmOutcome[]> {
  const since = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const { data } = await createAdminClient()
    .from('fee_payment_orders')
    .select('id, school_id, gateway_id, provider_order_id')
    .eq('student_id', studentId)
    .in('status', [...OPEN])
    .not('provider_order_id', 'is', null)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(5);

  return Promise.all((data ?? []).map(confirmRow));
}
