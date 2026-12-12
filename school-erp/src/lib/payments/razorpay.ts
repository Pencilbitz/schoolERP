import 'server-only';

import { createHmac, timingSafeEqual } from 'node:crypto';

import {
  GatewayError,
  type CreateOrderInput,
  type CreatedOrder,
  type GatewayConfig,
  type PaymentAdapter,
  type ProviderSettlement,
  type SettlementDestination,
  type WebhookEvent,
} from '@/lib/payments/types';

/**
 * Razorpay.
 *
 * The first adapter, and the reference for the rest: everything this file
 * believes about somebody else's API is in this file, so a second gateway is a
 * sibling rather than a rewrite.
 *
 * ── Paise, not rupees ───────────────────────────────────────────────────────
 * Razorpay works in the smallest currency unit. ₹1,234.50 is 123450, and
 * sending 1234.5 would take twelve rupees off a family's bill without anybody
 * noticing until reconciliation. Converted at the boundary, in both directions,
 * and rounded rather than truncated — floating point makes 123449.99999 out of
 * a perfectly ordinary multiplication.
 *
 * ── The signature is over the raw body ──────────────────────────────────────
 * `JSON.parse` then re-stringify changes bytes: key order, whitespace, unicode
 * escaping. A signature computed over re-serialised JSON is a signature over
 * something Razorpay never sent, and it would fail for honest requests while
 * telling you nothing about dishonest ones. So the raw text goes to the HMAC
 * and only then is it parsed.
 *
 * Compared with `timingSafeEqual`, because a plain `===` on a secret-derived
 * value leaks its prefix through timing.
 */

const API = 'https://api.razorpay.com/v1';

function paise(rupees: number): number {
  return Math.round(rupees * 100);
}

function rupees(paise: number): number {
  return Math.round(paise) / 100;
}

/** Razorpay timestamps are epoch seconds; the tables store a date. */
function dayOf(epochSeconds: number): string {
  return new Date(epochSeconds * 1000).toISOString().slice(0, 10);
}

/** The provider's own words when it refuses, or the first of the body. */
function describe(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: { description?: string } };
    if (parsed.error?.description) return parsed.error.description;
  } catch {
    /* not JSON; the truncated text is the best we have */
  }
  return raw.slice(0, 300);
}

export const razorpay: PaymentAdapter = {
  id: 'razorpay',
  label: 'Razorpay',
  splits: true,
  // Route payouts are a per-linked-account stream, asked for with the account's
  // id in a header. See `fetchSettlements`.
  settlementsByDestination: true,

  async createOrder(config: GatewayConfig, input: CreateOrderInput): Promise<CreatedOrder> {
    const auth = Buffer.from(`${config.keyId}:${config.keySecret}`).toString('base64');

    /**
     * Razorpay Route — the transfer that puts the money in the school's own
     * account rather than in the merchant's.
     *
     * ── Why the transfer is attached to the ORDER, not made afterwards ──────
     * Route offers both. A transfer created after capture is a second API call
     * that can fail on its own, leaving a captured payment sitting in the
     * merchant balance with nothing to say it was meant to move — and the
     * webhook that would tell us has already been answered 200. Attaching it to
     * the order makes it part of the same atomic thing the parent authorises:
     * either the payment and its destination both exist, or neither does.
     *
     * ── The amount is the FULL order, in paise ─────────────────────────────
     * 100% to the mapped account, which is what a school fee is — see
     * SplitInstruction. `paise()` again, and for the same reason it exists at
     * all: sending rupees here would transfer a hundredth of the payment and
     * leave the rest in the merchant balance, which reconciles as a shortfall
     * rather than as an error.
     *
     * ── on_hold: false ─────────────────────────────────────────────────────
     * Explicit rather than defaulted. `on_hold: true` is Route's mechanism for
     * holding a transfer back for a marketplace's own reasons, and money held
     * at Razorpay looks identical to money settled until the school reads its
     * statement. A school fee has no reason to be held.
     */
    const transfers = input.split
      ? [
          {
            account: input.split.providerAccountId,
            amount: paise(input.amount),
            currency: 'INR',
            on_hold: false,
            notes: { reference: input.reference, destination: input.split.label },
          },
        ]
      : undefined;

    const response = await fetch(`${API}/orders`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${auth}`,
        'content-type': 'application/json',
        // Partner-connected: the order is raised ON the school's account.
        ...(config.accountId ? { 'x-razorpay-account': config.accountId } : {}),
      },
      body: JSON.stringify({
        amount: paise(input.amount),
        currency: 'INR',
        // Our own id travels with the order, so a payment that arrives without
        // a usable order reference can still be traced back by hand.
        receipt: input.reference,
        notes: { reference: input.reference, student: input.payerName },
        // Omitted entirely when there is no destination. An empty array is not
        // the same as no key: Razorpay reads `transfers: []` as "transfer
        // nothing", which is a Route order that settles to the merchant and
        // costs the school the Route fee for the privilege.
        ...(transfers ? { transfers } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });

    const raw = await response.text();
    if (!response.ok) {
      let message = raw.slice(0, 300);
      try {
        const parsed = JSON.parse(raw) as { error?: { description?: string } };
        if (parsed.error?.description) message = parsed.error.description;
      } catch {
        /* the body was not JSON; the truncated text is the best we have */
      }
      // A Route order fails for reasons an ordinary order cannot: the linked
      // account is not activated, or its id belongs to another merchant. Naming
      // the destination is what turns "Razorpay refused the order" into
      // something an operator can act on.
      throw new GatewayError(
        input.split
          ? `Razorpay refused the order for ${input.split.label} (${input.split.providerAccountId}) — ${message}`
          : `Razorpay refused the order — ${message}`,
      );
    }

    const order = JSON.parse(raw) as { id?: string };
    if (!order.id) throw new GatewayError('Razorpay did not return an order id.');

    return {
      providerOrderId: order.id,
      checkout: {
        key: config.keyId,
        order_id: order.id,
        amount: String(paise(input.amount)),
        currency: 'INR',
        name: config.displayName ?? '',
        description: input.description,
        prefill_name: input.payerName,
        prefill_contact: input.payerPhone ?? '',
        prefill_email: input.payerEmail ?? '',
        // Checkout must open on the same account the order was raised on, or
        // Razorpay cannot find the order. Only present for partner accounts.
        ...(config.accountId ? { account_id: config.accountId } : {}),
      },
    };
  },

  verifySignature(config: GatewayConfig, rawBody: string, headers: Headers): boolean {
    const sent = headers.get('x-razorpay-signature');
    // No secret configured means nothing can be verified, and an unverifiable
    // webhook is refused rather than trusted. A school that has not set the
    // webhook secret has not finished setting up payments.
    if (!sent || !config.webhookSecret) return false;

    const expected = createHmac('sha256', config.webhookSecret).update(rawBody).digest('hex');

    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(sent, 'utf8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  },

  parseWebhook(rawBody: string): WebhookEvent {
    const body = JSON.parse(rawBody) as {
      event?: string;
      payload?: {
        payment?: {
          entity?: {
            id?: string;
            order_id?: string;
            amount?: number;
            error_description?: string;
          };
        };
        /*
         * A refund event carries BOTH entities — `contains: ['refund',
         * 'payment']` — which is what makes it matchable at all: the refund
         * itself names only the payment, and the order id this system files
         * everything under is on the payment beside it.
         */
        refund?: {
          entity?: {
            id?: string;
            amount?: number;
            speed_processed?: string;
          };
        };
      };
    };

    const entity = body.payload?.payment?.entity;
    const common = {
      providerOrderId: entity?.order_id ?? null,
      providerPaymentId: entity?.id ?? null,
      amount: typeof entity?.amount === 'number' ? rupees(entity.amount) : null,
    };

    if (body.event === 'payment.captured') {
      return { kind: 'paid', ...common, failureReason: null };
    }
    if (body.event === 'payment.failed') {
      return {
        kind: 'failed',
        ...common,
        failureReason: entity?.error_description ?? 'The payment failed.',
      };
    }

    /*
     * Authorised, not captured. Deliberately NOT read as money — the school has
     * nothing until capture — but no longer thrown away either: on a merchant
     * account with auto-capture off this is the last thing anybody hears about
     * a payment the family believes they made.
     */
    if (body.event === 'payment.authorized') {
      return { kind: 'authorised', ...common, failureReason: null };
    }

    /*
     * A refund made in Razorpay's own dashboard. Recorded against the order so
     * the school can see it; it does not touch the receipt, because a refund
     * here is a request that passes an approval band (0280) and a webhook is
     * not an approver.
     */
    if (body.event === 'refund.processed' || body.event === 'refund.created') {
      const refund = body.payload?.refund?.entity;
      return {
        kind: 'refunded',
        ...common,
        refundAmount: typeof refund?.amount === 'number' ? rupees(refund.amount) : null,
        failureReason: null,
      };
    }

    // Everything else — disputes, settlement events, subscriptions — is
    // acknowledged and ignored.
    return { kind: 'ignored', ...common, failureReason: null };
  },

  /**
   * What Razorpay holds for one order: `GET /orders/{id}/payments`.
   *
   * A captured payment wins over any number of failed attempts on the same
   * order (a family often fails once before paying). Read-only: nothing is
   * created or moved at Razorpay.
   */
  async fetchOrderStatus(config, providerOrderId) {
    const auth = Buffer.from(`${config.keyId}:${config.keySecret}`).toString('base64');
    const response = await fetch(`${API}/orders/${encodeURIComponent(providerOrderId)}/payments`, {
      headers: {
        authorization: `Basic ${auth}`,
        ...(config.accountId ? { 'x-razorpay-account': config.accountId } : {}),
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      throw new GatewayError(`Razorpay could not report on ${providerOrderId} (${response.status}).`);
    }

    const body = (await response.json()) as {
      items?: {
        id?: string;
        order_id?: string;
        amount?: number;
        status?: string;
        error_description?: string | null;
      }[];
    };
    const items = body.items ?? [];
    const toEvent = (
      kind: 'paid' | 'authorised' | 'failed',
      item: (typeof items)[number],
    ) => ({
      kind,
      providerOrderId,
      providerPaymentId: item.id ?? null,
      amount: typeof item.amount === 'number' ? rupees(item.amount) : null,
      failureReason: kind === 'failed' ? (item.error_description ?? 'The payment failed.') : null,
    });

    const captured = items.find((item) => item.status === 'captured');
    if (captured) return toEvent('paid', captured);
    const authorised = items.find((item) => item.status === 'authorized');
    if (authorised) return toEvent('authorised', authorised);
    const failed = items.find((item) => item.status === 'failed');
    if (failed) return toEvent('failed', failed);
    return null;
  },

  /**
   * The payouts Razorpay made into the school's bank in a window.
   *
   * ── Two calls, because one of them answers a different question ────────────
   * `/settlements` lists the payouts: their id, their UTR, what was deducted
   * and what arrived. It does NOT say which payments each one carried, and
   * "which of my payments is in this ₹80,322" is the question the settlements
   * screen exists to answer. That comes from the recon report, which is indexed
   * by DAY — so it is fetched once per day that a payout landed on, and never
   * per payout, which would fetch the same day repeatedly.
   *
   * ── Rupees at the boundary ────────────────────────────────────────────────
   * Everything here is paise. Converted once, on the way out, so nothing
   * downstream has to know that.
   *
   * ── One account per call, named in a header ───────────────────────────────
   * A school running Route has SEVERAL payout streams on one set of
   * credentials: the merchant account's own, and one per linked account. They
   * are different money going to different banks under different UTRs, and
   * `/settlements` answers for exactly one of them — whichever
   * `X-Razorpay-Account` names, the merchant itself when nothing does.
   *
   * This is the half of 0310 that was missing. Transport fees split out to the
   * transport account were collected correctly and then never reconciled: the
   * importer only ever asked the merchant account, which does not report
   * another account's payouts, so every one of those payments sat in "awaiting
   * settlement" for ever and the transport bank's statement had nothing in this
   * system to match against.
   */
  async fetchSettlements(
    config,
    from,
    to,
    destination?: SettlementDestination | null,
  ): Promise<ProviderSettlement[]> {
    const auth = Buffer.from(`${config.keyId}:${config.keySecret}`).toString('base64');
    const headers: Record<string, string> = { authorization: `Basic ${auth}` };

    /*
     * Whose payouts we are asking about.
     *
     * The same credentials throughout — a linked account has none of its own,
     * which is the entire point of Route — so the header is the only thing that
     * distinguishes "the school's transport payouts" from "the merchant's".
     */
    /*
     * A partner-connected school is reached through the same header, so its
     * own payouts are asked for by its account id. A Route linked account
     * under a partner-connected school is still named by its own id; whether
     * Razorpay answers that under a partner key is unverified (see 0721).
     */
    const account = destination?.providerAccountId ?? config.accountId ?? null;
    if (account) headers['x-razorpay-account'] = account;

    // Which stream this is, for any message a bursar has to act on.
    const whose = destination ? `${destination.name} (${destination.providerAccountId})` : 'the merchant account';

    // Razorpay takes epoch SECONDS. `to` is stretched to the end of its day for
    // the same reason the console's date filters are: a bursar asking for "up
    // to the 4th" means the whole of the 4th.
    const fromEpoch = Math.floor(new Date(`${from}T00:00:00.000Z`).getTime() / 1000);
    const toEpoch = Math.floor(new Date(`${to}T23:59:59.999Z`).getTime() / 1000);

    const listed = await fetch(
      `${API}/settlements?from=${fromEpoch}&to=${toEpoch}&count=100`,
      { headers, signal: AbortSignal.timeout(20_000) },
    );
    const listedRaw = await listed.text();
    if (!listed.ok) {
      // Named, because the two failures need different people: the merchant
      // account refusing is a credential problem, and a linked account refusing
      // is usually Route not being enabled or the id belonging to somebody
      // else's merchant.
      throw new GatewayError(
        `Razorpay refused the settlements request for ${whose} — ${describe(listedRaw)}`,
      );
    }

    const body = JSON.parse(listedRaw) as {
      items?: {
        id?: string;
        amount?: number;
        fees?: number;
        tax?: number;
        utr?: string;
        status?: string;
        created_at?: number;
      }[];
    };
    const items = body.items ?? [];
    if (items.length === 0) return [];

    /*
     * Which payments went into which payout, one call per settled day.
     *
     * Best effort on purpose: a recon report that will not load must not lose
     * the payouts themselves. The screen degrades to "we know the payout
     * arrived, we cannot yet say which payments were in it", which is the state
     * every school was in before this existed.
     */
    const days = new Set(
      items
        .map((row) => (row.created_at ? dayOf(row.created_at) : null))
        .filter((day): day is string => day !== null),
    );
    const carried = new Map<string, string[]>();
    /** Our own order ids, from the notes we attached to the transfer. */
    const referenced = new Map<string, string[]>();

    const push = (bag: Map<string, string[]>, key: string, value: string) => {
      const list = bag.get(key) ?? [];
      // A payment can appear twice in one day's report — once as the payment and
      // once as the transfer it funded — and a duplicate would be counted as a
      // second matched payment on a screen that reports how many matched.
      if (!list.includes(value)) list.push(value);
      bag.set(key, list);
    };

    for (const day of days) {
      const [year, month, date] = day.split('-');
      try {
        const recon = await fetch(
          `${API}/settlements/recon/combined?year=${year}&month=${month}&day=${date}&count=1000`,
          { headers, signal: AbortSignal.timeout(30_000) },
        );
        if (!recon.ok) continue;
        const parsed = JSON.parse(await recon.text()) as {
          items?: {
            entity_id?: string;
            type?: string;
            settlement_id?: string;
            payment_id?: string;
            notes?: Record<string, unknown> | null;
          }[];
        };
        for (const entry of parsed.items ?? []) {
          if (!entry.settlement_id) continue;

          /*
           * ── The two kinds of row that are the same money ──────────────────
           * In the MERCHANT account's report a collection is a `payment` and
           * `entity_id` is the `pay_XXXX` our orders store.
           *
           * In a LINKED account's report the same money arrives as a
           * `transfer`: `entity_id` is a `trf_XXXX` this system has never heard
           * of, and the payment that funded it is named in `payment_id`. Reading
           * only `type === 'payment'` is why a destination's payout matched
           * nothing — every row in that report is a transfer.
           *
           * Nothing else is taken. A `refund` row also carries a `payment_id`,
           * and stamping its payout onto the payment would say the fee settled
           * on the day the money went back.
           */
          if (entry.type === 'payment' && entry.entity_id) {
            push(carried, entry.settlement_id, entry.entity_id);
          } else if (entry.type === 'transfer') {
            if (entry.payment_id) push(carried, entry.settlement_id, entry.payment_id);

            /*
             * The reference we put in the transfer's notes at order time.
             *
             * Kept because `payment_id` is not guaranteed on a transfer row in
             * every Route report, and a payout that names only transfers we
             * cannot resolve is a payout the bursar reconciles by hand. This is
             * our own id, so it needs no lookup table — see `orderReferences`.
             */
            const reference = entry.notes?.reference;
            if (typeof reference === 'string' && reference.trim() !== '') {
              push(referenced, entry.settlement_id, reference.trim());
            }
          }
        }
      } catch {
        /* the payouts are still worth having; see above */
      }
    }

    return items
      .filter((row): row is { id: string } & typeof row => typeof row.id === 'string')
      .map((row) => {
        const net = rupees(row.amount ?? 0);
        const fee = rupees(row.fees ?? 0);
        const tax = rupees(row.tax ?? 0);
        return {
          providerSettlementId: row.id,
          utr: row.utr ?? null,
          /*
           * Razorpay reports the NET and what it took. The gross is the sum,
           * and it is computed here rather than left at zero because the
           * settlements screen compares gross against the payments this system
           * says were in the payout — a zero would read as a total mismatch.
           */
          gross: Math.round((net + fee + tax) * 100) / 100,
          fee,
          tax,
          net,
          settledOn: row.created_at ? dayOf(row.created_at) : null,
          status:
            row.status === 'processed' || row.status === 'failed' || row.status === 'reversed'
              ? row.status
              : 'pending',
          paymentIds: carried.get(row.id) ?? [],
          orderReferences: referenced.get(row.id) ?? [],
        };
      });
  },
};
