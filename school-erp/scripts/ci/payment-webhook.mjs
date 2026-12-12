/**
 * G10 — the payment webhook.
 *
 * The webhook is the only evidence a parent actually paid. Everything else in
 * the fee module is a school telling itself what it believes; this is the one
 * place money enters the system from outside, and on 2026-08-12 it turned out
 * the middleware had been redirecting it to /login since the day it was
 * written. The handler had never run once.
 *
 * So it is now asked, over real HTTP, with real signatures:
 *
 *   node scripts/ci/payment-webhook.mjs [baseUrl] [--settle]
 *
 * ── What runs by default, and what does not ─────────────────────────────────
 * By default this asserts only the REFUSALS and the failed-payment path, all of
 * which are fully reversible — it configures a test gateway, raises orders,
 * posts at them, and removes everything.
 *
 * `--settle` additionally drives a real capture through to a receipt. That is
 * the assertion worth the most and the only one that cannot be undone: the
 * database refuses to hard-delete a receipt, by design, so the run ends by
 * soft-cancelling it and the school is left with a cancelled receipt and a
 * consumed number in its book. Correct for a one-off check, wrong for
 * something anybody might run twice before lunch — which is why it is a flag
 * and not the default.
 *
 * Verified with `--settle` on 2026-08-12: RCP0004, ₹1234.50, online, linked to
 * its order, not duplicated on retry.
 */
import { readFileSync } from 'node:fs';
import { createHmac, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';

const args = process.argv.slice(2);
const SETTLE = args.includes('--settle');
const BASE = args.find((a) => a.startsWith('http')) ?? 'http://localhost:3000';

const E = Object.fromEntries(
  readFileSync(new URL('../../.env.local', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
);
const svc = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

let failed = 0;
const check = (what, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${what}${ok || !detail ? '' : `\n      ${detail}`}`);
};

const SECRET = `g10-${randomUUID()}`;
const AMOUNT = 1234.5;
const TAG = 'G10 webhook verification';

const { data: school } = await svc.from('schools').select('id, code').limit(1).single();
const { data: student } = await svc
  .from('students')
  .select('id, first_name')
  .eq('school_id', school.id)
  .limit(1)
  .single();

console.log(`G10 — payment webhook against ${BASE}`);
console.log(`${school.code} · ₹${AMOUNT} · ${SETTLE ? 'including a real capture (--settle)' : 'refusals only — pass --settle to drive a capture through to a receipt'}\n`);

/**
 * A school that has already configured payments is left alone. Overwriting a
 * live gateway to run a test would be a spectacular way to break the thing
 * being tested.
 */
const { count: already } = await svc
  .from('payment_gateways')
  .select('id', { count: 'exact', head: true })
  .eq('school_id', school.id)
  .is('archived_at', null);

if (already !== 0) {
  console.log('  — a payment gateway is already configured; not overwriting it. Nothing checked.\n');
  process.exit(0);
}

/*
 * Written to `payment_gateways`, not `school_integrations`.
 *
 * Since 0130 a school may run several merchant accounts and the application
 * reads them from here — `school_integrations` was migrated across once and is
 * no longer consulted by the payment path. A test that configured the old table
 * would verify against a gateway list the server never sees, and every refusal
 * below would pass for the wrong reason.
 */
const { data: testGateway, error: setupError } = await svc
  .from('payment_gateways')
  .insert({
    school_id: school.id,
    name: 'ZZ G10 probe',
    provider: 'razorpay',
    mode: 'test',
    is_active: true,
    config: { key_id: 'rzp_test_G10', mode: 'test' },
    secrets: { key_secret: 'g10-key-secret', webhook_secret: SECRET },
  })
  .select('id')
  .single();
if (setupError) {
  console.error(`✗ could not configure a test gateway: ${setupError.message}`);
  process.exit(1);
}

const orders = [];

/**
 * Probe order ids are unique per run.
 *
 * They were fixed strings, which worked while the guard deleted its orders on
 * the way out. Since 0126 a payment order cannot be deleted at all — an order
 * the gateway may still settle has to stay findable — so the cleanup expires
 * them instead and the rows remain. `unique (school_id, provider_order_id)`
 * does not care about status, so a second run collided on the first insert and
 * the whole guard died before checking anything.
 *
 * Tagged with the pid, exactly as CODE is, so runs cannot collide with each
 * other either.
 */
const oid = (name) => `order_G10_${name}_${process.pid}`;

async function raise(providerOrderId) {
  const { data, error } = await svc
    .from('fee_payment_orders')
    .insert({
      school_id: school.id,
      student_id: student.id,
      provider: 'razorpay',
      provider_order_id: providerOrderId,
      amount: AMOUNT,
      description: TAG,
    })
    .select('id')
    .single();
  if (error) throw new Error(`order insert: ${error.message}`);
  orders.push(data.id);
  return data;
}

const body = (event, orderId, paise, extra = {}) =>
  JSON.stringify({
    event,
    payload: { payment: { entity: { id: `pay_${orderId}`, order_id: orderId, amount: paise, ...extra } } },
  });

const post = (raw, { secret = SECRET, code = school.code } = {}) =>
  fetch(`${BASE}/api/payments/${code}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-razorpay-signature': createHmac('sha256', secret).update(raw).digest('hex'),
    },
    body: raw,
  });

let receiptId = null;

try {
  console.log('What it must refuse');

  {
    const res = await post(body('payment.captured', oid('BADSIG'), AMOUNT * 100), {
      secret: 'not-the-secret',
    });
    check('a body signed with the wrong secret', res.status === 401, `got ${res.status}`);
  }

  {
    const res = await post(body('payment.captured', oid('NOSCHOOL'), AMOUNT * 100), {
      code: 'G10-NO-SUCH-SCHOOL',
    });
    // Same answer as a bad signature on purpose: a different one would make
    // this endpoint a way to enumerate school codes.
    check('an unknown school, indistinguishably', res.status === 401, `got ${res.status}`);
  }

  {
    const order = await raise(oid('MISMATCH'));
    const res = await post(body('payment.captured', oid('MISMATCH'), 100));
    const { data: after } = await svc
      .from('fee_payment_orders')
      .select('status, receipt_id')
      .eq('id', order.id)
      .single();
    check(
      'a gateway reporting ₹1 against a ₹1,234.50 order — no receipt, order left for a person',
      after.status !== 'paid' && after.receipt_id === null,
      `http=${res.status} status=${after.status} receipt=${after.receipt_id}`,
    );
    /*
     * And answered 200, not 500.
     *
     * The refusal is permanent — the two figures cannot come to agree by being
     * sent again — so asking for a retry buys nothing and costs the endpoint: a
     * gateway retries a 500 for a day and then disables a webhook that keeps
     * failing. That webhook is the only way any of this school's money becomes
     * a receipt.
     */
    check(
      'and asks the gateway to STOP, because the figures can never come to agree',
      res.status === 200,
      `got ${res.status}`,
    );
  }

  {
    const res = await post(body('payment.captured', oid('UNKNOWN'), AMOUNT * 100));
    check(
      'a payment for an order this system never raised is not silently accepted',
      res.status >= 400,
      `got ${res.status}`,
    );
  }

  console.log('\nWhat it must accept');

  {
    const order = await raise(oid('FAILED'));
    const res = await post(
      body('payment.failed', oid('FAILED'), AMOUNT * 100, { error_description: 'card declined' }),
    );
    const { data: after } = await svc
      .from('fee_payment_orders')
      .select('status, failure_reason')
      .eq('id', order.id)
      .single();
    check(
      'a failed payment is recorded with its reason, and acknowledged so the gateway stops retrying',
      res.status === 200 && after.status === 'failed' && after.failure_reason === 'card declined',
      `http=${res.status} status=${after.status} reason=${after.failure_reason}`,
    );
  }

  if (!SETTLE) {
    console.log('\n  — the capture path is not run without --settle: it writes a receipt, and');
    console.log('    receipts cannot be deleted, only cancelled.');
  } else {
    const order = await raise(oid('PAID'));
    const res = await post(body('payment.captured', oid('PAID'), AMOUNT * 100));
    const { data: after } = await svc
      .from('fee_payment_orders')
      .select('status, receipt_id, provider_payment_id, settled_at')
      .eq('id', order.id)
      .single();
    receiptId = after.receipt_id;

    check('the order is marked paid', res.status === 200 && after.status === 'paid', `http=${res.status} status=${after.status}`);
    check('a receipt was written and linked to the order', Boolean(after.receipt_id));
    check('the gateway payment id was kept', after.provider_payment_id === `pay_${oid('PAID')}`);
    check('it is stamped with when it settled', Boolean(after.settled_at));

    if (after.receipt_id) {
      const { data: receipt } = await svc
        .from('fee_receipts')
        .select('receipt_no, amount, payment_mode, student_id, reference_no')
        .eq('id', after.receipt_id)
        .single();
      check('for the amount the school raised', Number(receipt.amount) === AMOUNT, String(receipt.amount));
      check('against the right student', receipt.student_id === student.id);
      check('recorded as an online payment', receipt.payment_mode === 'online', receipt.payment_mode);
      check('numbered by the database', Boolean(receipt.receipt_no), String(receipt.receipt_no));
      console.log(`      → ${receipt.receipt_no}  ₹${receipt.amount}  ref ${receipt.reference_no ?? '—'}`);
    }

    // Gateways retry. Two receipts for one payment costs somebody a morning.
    const before = await svc
      .from('fee_receipts')
      .select('id', { count: 'exact', head: true })
      .eq('student_id', student.id);
    const again = await post(body('payment.captured', oid('PAID'), AMOUNT * 100));
    const now = await svc
      .from('fee_receipts')
      .select('id', { count: 'exact', head: true })
      .eq('student_id', student.id);
    check(
      'a retried delivery is acknowledged and writes no second receipt',
      again.status === 200 && before.count === now.count,
      `http=${again.status} ${before.count} -> ${now.count}`,
    );
  }
} finally {
  console.log('\nCleaning up');

  if (receiptId) {
    const { error } = await svc
      .from('fee_receipts')
      .update({
        deleted_at: new Date().toISOString(),
        remark: 'Automated verification of the payment webhook — not a real payment.',
      })
      .eq('id', receiptId);
    check('the verification receipt is cancelled — receipts are never hard-deleted', !error, error?.message);
  }

  if (orders.length > 0) {
    /*
     * Expired, not deleted.
     *
     * 0126 refuses a DELETE on `fee_payment_orders` outright, and the reason is
     * the one this guard exists to protect: an order the gateway may still
     * settle has to stay findable. So the probe rows are retired the way a real
     * abandoned order is, which also exercises the guard rather than working
     * around it.
     */
    const { error } = await svc
      .from('fee_payment_orders')
      .update({ status: 'expired', failure_reason: 'G10 probe' })
      .in('id', orders);
    check(`${orders.length} test order(s) expired`, !error, error?.message);

    const refused = await svc.from('fee_payment_orders').delete().in('id', orders).select('id');
    check(
      'and deleting one is refused by the database',
      refused.error !== null && /never deleted/i.test(refused.error?.message ?? ''),
      refused.error?.message ?? 'the delete was allowed',
    );
  }

  const { error } = await svc.from('payment_gateways').delete().eq('id', testGateway.id);
  const { count } = await svc
    .from('payment_gateways')
    .select('id', { count: 'exact', head: true })
    .eq('id', testGateway.id);
  check('the test gateway configuration removed', !error && count === 0, error?.message ?? `${count} left`);
}

console.log(
  failed === 0
    ? '\nG10: PASS — money can only enter through a signature this school owns.\n'
    : `\nG10: FAIL — ${failed} check(s) broken.\n`,
);
process.exit(failed === 0 ? 0 : 1);
