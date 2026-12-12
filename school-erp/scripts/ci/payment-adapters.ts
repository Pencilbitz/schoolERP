/**
 * G15 — what a payment adapter will and will not believe.
 *
 * Every other money guard needs a database or a running server. This one needs
 * neither, because the thing it checks is pure: given some bytes and a header,
 * does this adapter say "the school has been paid"?
 *
 * That question is worth its own guard for one reason. The failure mode is not
 * an error — it is a receipt. An adapter that verifies a signature too loosely,
 * or reads a pending payment as a captured one, writes a receipt for money that
 * never arrived, and the school finds out when it reconciles. Nothing upstream
 * can catch it: the webhook route trusts `verifySignature`, and `settlePayment`
 * trusts `parseWebhook`.
 *
 * So the asymmetry every adapter is held to here is: a shape it does not
 * recognise must resolve to `ignored`, never to `paid`. An ignored real payment
 * costs somebody a manual reconciliation. A wrongly-paid one costs money.
 *
 *   node --experimental-strip-types --import ./scripts/ci/alias-register.mjs \
 *        scripts/ci/payment-adapters.ts
 */
import { createHmac } from 'node:crypto';

import type { GatewayConfig } from '../../src/lib/payments/types.ts';

const { cashfree } = await import('../../src/lib/payments/cashfree.ts');
const { razorpay } = await import('../../src/lib/payments/razorpay.ts');

let fails = 0;
const check = (ok: boolean, what: string) => {
  console.log(`  ${ok ? '✓' : '✗'} ${what}`);
  if (!ok) fails += 1;
};

console.log('G15 — payment adapters');
// Annotated, not inferred: `mode:'test'` widens to `string` in a bare object
// literal, and `GatewayConfig.mode` is `'test' | 'live'`. Without this the file
// does not type-check, and `next build` type-checks `scripts/**` too — so this
// guard was quietly failing the production build rather than only itself.
const cfg: GatewayConfig = { provider:'cashfree', mode:'test', keyId:'k', keySecret:'sekrit', webhookSecret:null, displayName:null };

const body = JSON.stringify({ type:'PAYMENT_SUCCESS_WEBHOOK',
  data:{ order:{ order_id:'ord-1', order_amount:1500 },
         payment:{ cf_payment_id:99, payment_status:'SUCCESS', payment_amount:1500 } } });
const ts = '1699999999';
const good = createHmac('sha256','sekrit').update(`${ts}${body}`).digest('base64');

const H = (sig: string, t = ts) => new Headers({ 'x-webhook-signature': sig, 'x-webhook-timestamp': t });

console.log('\nCashfree adapter');
check(cashfree.verifySignature(cfg, body, H(good)) === true, 'a correctly signed body verifies');
check(cashfree.verifySignature(cfg, body, H(good, '1700000000')) === false, 'a replayed timestamp does not');
check(cashfree.verifySignature(cfg, body+' ', H(good)) === false, 'a tampered body does not');
check(cashfree.verifySignature(cfg, body, new Headers({})) === false, 'no signature header is refused');
check(cashfree.verifySignature({...cfg, keySecret:''}, body, H(good)) === false, 'no key is refused, not trusted');

const paid = cashfree.parseWebhook(body);
check(paid.kind==='paid' && paid.amount===1500 && paid.providerOrderId==='ord-1' && paid.providerPaymentId==='99',
  'a success webhook parses to paid, in rupees');

// The dangerous shape: success type, non-success status.
const mixed = JSON.stringify({ type:'PAYMENT_SUCCESS_WEBHOOK',
  data:{ order:{order_id:'o'}, payment:{ payment_status:'PENDING' } } });
check(cashfree.parseWebhook(mixed).kind === 'ignored', 'a success type with a non-SUCCESS status is NOT treated as paid');

const failed = JSON.stringify({ type:'PAYMENT_FAILED_WEBHOOK',
  data:{ order:{order_id:'o'}, payment:{ payment_status:'FAILED', payment_message:'declined' } } });
check(cashfree.parseWebhook(failed).kind === 'failed', 'a failure webhook parses to failed');
check(cashfree.parseWebhook(JSON.stringify({type:'SOMETHING_ELSE'})).kind === 'ignored', 'an unknown shape is ignored');

/* -------------------------------------------------------------------------- */
console.log('\nRazorpay adapter');

const rzCfg = {
  provider: 'razorpay', mode: 'test' as const, keyId: 'k', keySecret: 's',
  webhookSecret: 'hooksecret', displayName: null,
};
const rzBody = JSON.stringify({
  event: 'payment.captured',
  payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1', amount: 150000 } } },
});
const rzSig = createHmac('sha256', 'hooksecret').update(rzBody).digest('hex');

check(
  razorpay.verifySignature(rzCfg, rzBody, new Headers({ 'x-razorpay-signature': rzSig })) === true,
  'a correctly signed body verifies',
);
check(
  razorpay.verifySignature(rzCfg, rzBody + ' ', new Headers({ 'x-razorpay-signature': rzSig })) === false,
  'a tampered body does not',
);
check(
  razorpay.verifySignature({ ...rzCfg, webhookSecret: null }, rzBody, new Headers({ 'x-razorpay-signature': rzSig })) === false,
  'an unconfigured webhook secret is refused, not waved through',
);

const rzPaid = razorpay.parseWebhook(rzBody);
// Razorpay speaks paise; this is the conversion that must survive edits.
check(rzPaid.kind === 'paid' && rzPaid.amount === 1500, 'paise are converted back to rupees');

// `payment.authorized` is money held, not taken. Crediting it would be a
// receipt for a payment that can still fail — so it reads as its own kind,
// which `settlePayment` writes on the order as a note and never as money. The
// check that matters is the one that has always mattered: not `paid`.
const rzAuthorised = razorpay.parseWebhook(JSON.stringify({
  event: 'payment.authorized',
  payload: { payment: { entity: { id: 'p', order_id: 'o', amount: 100 } } },
}));
check(
  // Both halves matter and only one of them is checkable by types: it must read
  // as its own kind, and — the guard this file exists for — it must not be the
  // kind that writes a receipt.
  rzAuthorised.kind === 'authorised',
  'an authorised-but-not-captured payment is recorded, never banked',
);

/*
 * A refund is a fact, not an instruction.
 *
 * It must never read as `paid` — that would write a receipt for money going the
 * other way — and it must carry the refunded figure apart from the payment's,
 * because a partial refund is the ordinary case.
 */
const rzRefund = razorpay.parseWebhook(JSON.stringify({
  event: 'refund.processed',
  payload: {
    payment: { entity: { id: 'pay_1', order_id: 'order_1', amount: 150000 } },
    refund: { entity: { id: 'rfnd_1', amount: 50000 } },
  },
}));
check(
  rzRefund.kind === 'refunded' && rzRefund.amount === 1500 && rzRefund.refundAmount === 500,
  'a refund is read as a refund, with the refunded figure kept apart',
);
check(
  razorpay.parseWebhook(JSON.stringify({
    event: 'refund.processed',
    payload: { payment: { entity: { id: 'p', order_id: 'o', amount: 100 } } },
  })).kind !== 'paid',
  'a refund missing its refund entity is still never read as money in',
);

/* -------------------------------------------------------------------------- */
/**
 * The rule that binds every adapter, present and future.
 *
 * Written as a loop rather than repeated per adapter so a third gateway is
 * covered the day it is registered rather than the day somebody remembers.
 */
console.log('\nEvery adapter, on garbage');

for (const adapter of [razorpay, cashfree]) {
  const shapes = [
    '{}',
    '{"event":null}',
    '{"type":"PAYMENT_SUCCESS_WEBHOOK"}',
    '{"data":{}}',
    '{"payload":{}}',
  ];
  const paidOnGarbage = shapes.some((shape) => {
    try {
      return adapter.parseWebhook(shape).kind === 'paid';
    } catch {
      // Throwing is acceptable — the route catches it and answers 200
      // 'unparsed'. Claiming payment is not.
      return false;
    }
  });
  check(!paidOnGarbage, `${adapter.id}: no malformed body is ever read as paid`);

  const unsigned = adapter.verifySignature(
    { provider: adapter.id, mode: 'test', keyId: 'k', keySecret: '', webhookSecret: null, displayName: null },
    '{}',
    new Headers({}),
  );
  check(unsigned === false, `${adapter.id}: an unsigned body with no key configured is refused`);
}

/**
 * Settlement reads — the OTHER way an adapter can lose money quietly.
 *
 * Nothing above this line involves the network, and this section still does
 * not: `fetch` is replaced by a recorder, so what is checked is the pair of
 * questions an adapter answers about a payout report — whose payouts did you
 * ask for, and which of our payments did you say were in them.
 *
 * Both have a silent failure mode, and 0310's split settlement introduced both:
 *
 *   · Asked the MERCHANT account for every stream. A linked account's payouts
 *     live behind `X-Razorpay-Account`, so transport money that had been
 *     correctly split out at order time was never reconciled at all — and the
 *     merchant payouts that WERE imported got the transport bank's name nowhere
 *     near them.
 *
 *   · Read only `type: 'payment'` recon rows. In a linked account's report the
 *     money arrives as a `transfer`, so every row was skipped and the payout
 *     matched none of our payments — a reconciliation screen reporting a payout
 *     with nothing in it, for ever.
 *
 * Neither shows up as an error. They show up as money the school cannot
 * account for, weeks later.
 */
console.log('\nRazorpay settlement reads');

const rzp: GatewayConfig = {
  provider: 'razorpay', mode: 'test', keyId: 'rzp_test_k', keySecret: 'sekrit',
  webhookSecret: null, displayName: null,
};

/** 2026-09-20T00:00:00Z — the day every fixture payout lands on. */
const SETTLED_AT = 1789862400;

type Call = { url: string; account: string | null };

function withFetch(
  recon: Record<string, unknown>[],
  run: (calls: Call[]) => Promise<void>,
): Promise<void> {
  const calls: Call[] = [];
  const real = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers as HeadersInit);
    calls.push({ url, account: headers.get('x-razorpay-account') });

    const body = url.includes('/recon/combined')
      ? { items: recon }
      : {
          items: [
            {
              id: 'setl_G15', amount: 300_000, fees: 5_000, tax: 900,
              utr: 'UTRG15', status: 'processed', created_at: SETTLED_AT,
            },
          ],
        };

    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof globalThis.fetch;

  return run(calls).finally(() => {
    globalThis.fetch = real;
  });
}

check(razorpay.settlementsByDestination === true, 'razorpay declares it can read one destination');
check(cashfree.settlementsByDestination === false, 'cashfree does not claim what it has not wired up');

// 1. Whose payouts.
await withFetch([], async (calls) => {
  await razorpay.fetchSettlements!(rzp, '2026-09-01', '2026-09-30');
  check(
    calls.every((call) => call.account === null),
    'the merchant account is asked for without an account header',
  );
});

await withFetch([], async (calls) => {
  await razorpay.fetchSettlements!(rzp, '2026-09-01', '2026-09-30', {
    providerAccountId: 'acc_DEMOTransport01',
    name: 'Transport A/C — Route',
  });
  check(
    calls.length > 0 && calls.every((call) => call.account === 'acc_DEMOTransport01'),
    'a destination is asked for with its own id in the header',
  );
});

// 2. What the payout carried — the merchant's report names payments.
await withFetch(
  [{ entity_id: 'pay_MERCHANT', type: 'payment', settlement_id: 'setl_G15' }],
  async () => {
    const [payout] = await razorpay.fetchSettlements!(rzp, '2026-09-01', '2026-09-30');
    check(payout.paymentIds.includes('pay_MERCHANT'), 'a payment row is matched by its own id');
    check(
      payout.gross === 3059 && payout.net === 3000 && payout.fee === 50 && payout.tax === 9,
      'paise become rupees, and the gross is the sum of what arrived and what was kept',
    );
  },
);

// 3. ...and a destination's report names transfers. This is the regression.
await withFetch(
  [
    {
      entity_id: 'trf_SPLIT', type: 'transfer', settlement_id: 'setl_G15',
      payment_id: 'pay_SPLIT',
      notes: { reference: '7a2b14c2-0f96-4e7b-8472-50911621c128', destination: 'Transport A/C' },
    },
  ],
  async () => {
    const [payout] = await razorpay.fetchSettlements!(rzp, '2026-09-01', '2026-09-30', {
      providerAccountId: 'acc_DEMOTransport01',
      name: 'Transport A/C — Route',
    });
    check(
      payout.paymentIds.includes('pay_SPLIT'),
      'a transfer row resolves to the payment that funded it',
    );
    check(
      payout.orderReferences.includes('7a2b14c2-0f96-4e7b-8472-50911621c128'),
      'and to our own order id, out of the notes the split carried',
    );
  },
);

// 4. A refund also carries a payment_id. Reading it would date the fee's
//    settlement to the day the money went back.
await withFetch(
  [
    { entity_id: 'rfnd_X', type: 'refund', settlement_id: 'setl_G15', payment_id: 'pay_REFUNDED' },
    { entity_id: 'adj_X', type: 'adjustment', settlement_id: 'setl_G15', payment_id: 'pay_HELD' },
  ],
  async () => {
    const [payout] = await razorpay.fetchSettlements!(rzp, '2026-09-01', '2026-09-30');
    check(
      !payout.paymentIds.includes('pay_REFUNDED') && !payout.paymentIds.includes('pay_HELD'),
      'a refund or an adjustment is never read as a payment that settled',
    );
  },
);

// 5. One payout naming the same payment twice is one matched payment.
await withFetch(
  [
    { entity_id: 'pay_BOTH', type: 'payment', settlement_id: 'setl_G15' },
    { entity_id: 'trf_BOTH', type: 'transfer', settlement_id: 'setl_G15', payment_id: 'pay_BOTH' },
  ],
  async () => {
    const [payout] = await razorpay.fetchSettlements!(rzp, '2026-09-01', '2026-09-30');
    check(
      payout.paymentIds.filter((id) => id === 'pay_BOTH').length === 1,
      'a payment named as both a payment and a transfer is listed once',
    );
  },
);

// 6. The declared capability has to mean something.
for (const adapter of [razorpay, cashfree]) {
  check(
    !adapter.settlementsByDestination || typeof adapter.fetchSettlements === 'function',
    `${adapter.id}: claiming per-destination payouts implies being able to fetch any`,
  );
}

console.log(
  fails === 0
    ? '\nG15: PASS — an adapter only reports money it can prove arrived.\n'
    : `\nG15: FAIL — ${fails} check(s) broken.\n`,
);
process.exit(fails === 0 ? 0 : 1);
