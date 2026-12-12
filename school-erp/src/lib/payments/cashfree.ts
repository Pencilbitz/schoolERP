import 'server-only';

import { createHmac, timingSafeEqual } from 'node:crypto';

import {
  GatewayError,
  type CreateOrderInput,
  type CreatedOrder,
  type GatewayConfig,
  type PaymentAdapter,
  type WebhookEvent,
} from '@/lib/payments/types';

/**
 * Cashfree Payments, API version 2023-08-01.
 *
 * The second adapter, which is the one that proves the interface was worth
 * having: `razorpay.ts` said "a second gateway is a sibling rather than a
 * rewrite", and this is that claim being tested. Three differences turned out
 * to matter, and all three are the kind that would be silent.
 *
 * ── 1. Rupees, not paise ────────────────────────────────────────────────────
 * Razorpay works in the smallest currency unit; Cashfree's `order_amount` is a
 * decimal number of rupees. Copying Razorpay's `paise()` conversion into this
 * file would have charged every family a hundred times their fee — and it would
 * have worked, taken the money, and produced a receipt. There is no conversion
 * here on purpose, and this paragraph is why the absence is deliberate rather
 * than an omission.
 *
 * ── 2. The order id is ours, not theirs ─────────────────────────────────────
 * Razorpay mints an order id and hands it back. Cashfree takes one from us and
 * echoes it. So `providerOrderId` is our own order uuid, which is what
 * `fee_payment_orders.provider_order_id` stores and what the webhook matches
 * on — the same column, meaning the same thing, arrived at from the opposite
 * direction.
 *
 * ── 3. The webhook is signed over timestamp + body ──────────────────────────
 * Not the body alone. The concatenation is `x-webhook-timestamp` followed by
 * the raw body, HMAC-SHA256, base64 — and the key is the CLIENT SECRET, not a
 * separately configured webhook secret as Razorpay uses. A school that leaves
 * "webhook secret" blank on a Cashfree account is therefore correctly set up,
 * which is why this falls back to `keySecret` rather than refusing.
 *
 * ── What this file will NOT do ──────────────────────────────────────────────
 * It never returns `kind: 'paid'` on anything but an exact, documented success
 * signal. Every shape it does not recognise is `ignored`, which the settle path
 * acknowledges and does nothing with. That asymmetry is deliberate: an ignored
 * real payment costs a school a manual reconciliation, and a wrongly-'paid'
 * webhook writes a receipt for money that never arrived. `settlePayment` also
 * compares the amount against the order independently, so a figure this file
 * gets wrong cannot become a receipt either.
 *
 * ── Before a school takes live money through this ───────────────────────────
 * Run one sandbox payment end to end and confirm a receipt appears. This
 * adapter is written against the published 2023-08-01 contract but has not been
 * exercised against a live Cashfree account in this repository, and a payment
 * integration is not finished until money has actually moved through it.
 */

const LIVE = 'https://api.cashfree.com/pg';
const SANDBOX = 'https://sandbox.cashfree.com/pg';
const API_VERSION = '2023-08-01';

/** How old a webhook may be and still be believed — see `verifySignature`. */
const WEBHOOK_MAX_AGE_MS = 72 * 60 * 60 * 1000;

export const cashfree: PaymentAdapter = {
  id: 'cashfree',
  label: 'Cashfree',
  splits: true,
  /*
   * No `fetchSettlements` at all yet, so this is the honest answer rather than
   * an aspirational one: Easy Split payouts to a vendor are a separate stream,
   * and until this adapter can ask for one, a school on Cashfree keys its
   * destinations' payouts in by hand and is told so by name.
   */
  settlementsByDestination: false,

  async createOrder(config: GatewayConfig, input: CreateOrderInput): Promise<CreatedOrder> {
    const base = config.mode === 'live' ? LIVE : SANDBOX;

    /**
     * Easy Split — the fourth difference from Razorpay, and the one that could
     * have been the most expensive.
     *
     * ── Rupees here too, and `amount` not `percentage` ─────────────────────
     * `order_splits[].amount` is a decimal number of rupees, exactly like
     * `order_amount` above. Razorpay's Route transfer is in paise. Two
     * adapters, one instruction, two units — copying the transfer block across
     * would have split a hundredth of every payment to the school's account and
     * left the rest with the merchant, and it would have done it silently
     * because both calls succeed.
     *
     * The API also accepts `percentage` instead of `amount`. `amount` is used
     * because 100 percent of an order and the order's own total are the same
     * number said two ways, and only one of them survives a rounding rule
     * somebody else owns.
     *
     * ── Omitted, never empty ───────────────────────────────────────────────
     * Same reason as Razorpay: `order_splits: []` is a split order that splits
     * nothing, not an ordinary order.
     */
    const splits = input.split
      ? [{ vendor_id: input.split.providerAccountId, amount: input.amount }]
      : undefined;

    const response = await fetch(`${base}/orders`, {
      method: 'POST',
      headers: {
        'x-client-id': config.keyId,
        'x-client-secret': config.keySecret,
        'x-api-version': API_VERSION,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        // Ours, and echoed back on the webhook. See note 2 above.
        order_id: input.reference,
        // Rupees. See note 1 — this is the line that must never grow a *100.
        order_amount: input.amount,
        order_currency: 'INR',
        order_note: input.description.slice(0, 200),
        customer_details: {
          // Cashfree requires a customer id and rejects most punctuation in it.
          // The order reference is a uuid, which is unique per payment and
          // discloses nothing about the child.
          customer_id: input.reference.replace(/[^a-zA-Z0-9_-]/g, ''),
          customer_name: input.payerName,
          // Both are required by the API and a school frequently holds neither.
          // The placeholders are obviously fake so nobody mistakes one for a
          // real contact detail on a settlement report.
          customer_phone: input.payerPhone ?? '9999999999',
          customer_email: input.payerEmail ?? 'noreply@example.invalid',
        },
        ...(splits ? { order_splits: splits } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });

    const raw = await response.text();
    if (!response.ok) {
      let message = raw.slice(0, 300);
      try {
        const parsed = JSON.parse(raw) as { message?: string };
        if (parsed.message) message = parsed.message;
      } catch {
        /* the body was not JSON; the truncated text is the best we have */
      }
      // A split order fails for reasons an ordinary one cannot: the vendor is
      // not activated, or belongs to another merchant. Naming it is what makes
      // the message actionable.
      throw new GatewayError(
        input.split
          ? `Cashfree refused the order for ${input.split.label} (${input.split.providerAccountId}) — ${message}`
          : `Cashfree refused the order — ${message}`,
      );
    }

    const order = JSON.parse(raw) as {
      order_id?: string;
      payment_session_id?: string;
    };

    // The session token is what the browser SDK opens; without it there is
    // nothing to send the parent to, and a "successful" order that cannot be
    // paid is worse than a refusal.
    if (!order.payment_session_id) {
      throw new GatewayError('Cashfree did not return a payment session.');
    }

    return {
      providerOrderId: order.order_id ?? input.reference,
      checkout: {
        payment_session_id: order.payment_session_id,
        mode: config.mode === 'live' ? 'production' : 'sandbox',
        order_id: order.order_id ?? input.reference,
        name: config.displayName ?? '',
      },
    };
  },

  verifySignature(config: GatewayConfig, rawBody: string, headers: Headers): boolean {
    const sent = headers.get('x-webhook-signature');
    const timestamp = headers.get('x-webhook-timestamp');
    if (!sent || !timestamp) return false;

    // Cashfree signs with the client secret. A separately configured webhook
    // secret is honoured if a school has set one, but its absence is the normal
    // case here and must not refuse the webhook.
    const key = config.webhookSecret ?? config.keySecret;
    if (!key) return false;

    // Timestamp FIRST, then the raw body — and the raw body, never a reparse.
    // See razorpay.ts for why re-serialised JSON cannot be signed over.
    const expected = createHmac('sha256', key).update(`${timestamp}${rawBody}`).digest('base64');

    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(sent, 'utf8');
    if (a.length !== b.length) return false;
    if (!timingSafeEqual(a, b)) return false;

    /*
     * And not an old delivery sent again.
     *
     * The timestamp is inside the signature, so it cannot be changed without
     * breaking it — but a captured webhook replayed as it was still verifies.
     * Settling is idempotent, so a replay could never write a second receipt;
     * this simply stops the endpoint accepting week-old traffic at all.
     *
     * The window is wide on purpose: a gateway retries a webhook it could not
     * deliver for up to a day, and refusing a genuine retry is how a payment
     * goes unreceipted. Cashfree sends milliseconds; seconds are accepted too.
     */
    const stamp = Number(timestamp);
    if (!Number.isFinite(stamp)) return false;
    const sentAt = stamp > 1e12 ? stamp : stamp * 1000;
    return Math.abs(Date.now() - sentAt) <= WEBHOOK_MAX_AGE_MS;
  },

  parseWebhook(rawBody: string): WebhookEvent {
    const body = JSON.parse(rawBody) as {
      type?: string;
      data?: {
        order?: { order_id?: string; order_amount?: number };
        payment?: {
          cf_payment_id?: string | number;
          payment_status?: string;
          payment_amount?: number;
          payment_message?: string;
        };
        /* Cashfree's refund webhook carries the order beside it, same as Razorpay's. */
        refund?: { cf_refund_id?: string | number; refund_amount?: number; refund_status?: string };
      };
    };

    const order = body.data?.order;
    const payment = body.data?.payment;

    const common = {
      providerOrderId: order?.order_id ?? null,
      providerPaymentId:
        payment?.cf_payment_id != null ? String(payment.cf_payment_id) : null,
      // Already rupees. The settle path compares this against the order's own
      // amount, so an error here is caught rather than banked.
      amount:
        typeof payment?.payment_amount === 'number'
          ? payment.payment_amount
          : typeof order?.order_amount === 'number'
            ? order.order_amount
            : null,
    };

    // Both conditions, not either. `type` says which webhook this is and
    // `payment_status` says what happened, and a success type carrying a
    // non-SUCCESS status is a shape this adapter does not understand — which
    // means it must not be treated as money received.
    if (body.type === 'PAYMENT_SUCCESS_WEBHOOK' && payment?.payment_status === 'SUCCESS') {
      return { kind: 'paid', ...common, failureReason: null };
    }

    if (
      body.type === 'PAYMENT_FAILED_WEBHOOK' ||
      payment?.payment_status === 'FAILED' ||
      payment?.payment_status === 'USER_DROPPED'
    ) {
      return {
        kind: 'failed',
        ...common,
        failureReason: payment?.payment_message ?? 'The payment failed.',
      };
    }

    /*
     * Refunded from Cashfree's dashboard. Recorded, not acted on — the same
     * rule as Razorpay's: a refund in this product carries an approval band.
     */
    if (body.type === 'REFUND_STATUS_WEBHOOK' && body.data?.refund?.refund_status === 'SUCCESS') {
      return {
        kind: 'refunded',
        ...common,
        refundAmount:
          typeof body.data.refund.refund_amount === 'number'
            ? body.data.refund.refund_amount
            : null,
        failureReason: null,
      };
    }

    return { kind: 'ignored', ...common, failureReason: null };
  },
};
