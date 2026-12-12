'use server';

import { confirmPaymentOrder } from '@/lib/payments/confirm';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Called by the payment page the moment checkout reports success.
 *
 * Public, like the payment link itself: the order id is the unguessable id in
 * the link, and nothing the browser sends is believed. What happened to the
 * order is read from the gateway with the school's keys (`confirm.ts`).
 */
export async function confirmPayment(orderId: string): Promise<{ paid: boolean }> {
  if (typeof orderId !== 'string' || !UUID.test(orderId)) return { paid: false };
  try {
    const outcome = await confirmPaymentOrder(orderId);
    return { paid: outcome.status === 'paid' };
  } catch {
    return { paid: false };
  }
}
