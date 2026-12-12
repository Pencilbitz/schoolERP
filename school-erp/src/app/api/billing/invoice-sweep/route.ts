import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

import { createAdminClient } from '@/lib/supabase/server';
import { schoolToday } from '@/lib/school-time';

/**
 * The sweeper that bills every school, and then owes every partner.
 *
 * The /master billing module can always be told "raise invoices now" by an
 * operator; this route is the same work on a timer, so nobody has to remember.
 * Three steps, in the order the money moves:
 *
 *   0. `sync_tenant_usage` (0620) — rolls `message_log` into `tenant_usage`
 *      for the current month and the one before it. Not strictly needed by the
 *      invoice generator, which meters straight off `message_log`, but it is
 *      what the five screens that read `tenant_usage` have been waiting for
 *      since 0010: `record_usage` was never called from anywhere, so every one
 *      of them showed every school zero for the product's whole life.
 *   1. `generate_po_invoices` (0588, rewritten by 0620) — the purchase-order
 *      path, now emitting one line per service rather than one line. This route
 *      used to call `generate_due_invoices` (0582) instead, which 0588
 *      UNSCHEDULED precisely because running both bills the same service
 *      period twice. The cron job has been on the PO generator since 0588;
 *      this route was still on the legacy one, so the manual lever and the
 *      nightly clock were billing two different ways.
 *   2. `accrue_partner_commissions` (0603) — a share of each invoice just
 *      raised, to whoever introduced that school.
 *   3. `build_due_partner_payouts` (0617) — gathers this month's earnings into
 *      a DRAFT payout per partner. Approving and paying stay manual: a draft
 *      can be argued with, a payment cannot.
 *
 * `generate_due_invoices` is never called from here. It survives in the
 * database as the only record of how the legacy invoices were arrived at.
 *
 * Every one is idempotent, so running this hourly, daily or once a month all
 * converge to the same ledger; a sensible cron is daily.
 *
 * It is protected exactly like the five existing sweepers
 * (scripts/dispatch-sweep.mjs signs the same way):
 *
 *   BILLING_INVOICE_DISPATCH_SECRET=…          (server env, never NEXT_PUBLIC_)
 *   X-Dispatch-Timestamp: <unix seconds>
 *   X-Dispatch-Signature: hex hmac-sha256 of the timestamp
 *
 * An unset secret answers 503 and bills nobody — "not turned on yet" rather
 * than "broken", the same distinction the other sweepers make. A stranger with
 * no signature gets 401. Billing is not something an anonymous caller may start.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** How far out of step a caller's clock may be. */
const TOLERANCE_SECONDS = 300;

/**
 * The first of the month before `date`.
 *
 * Built from the date's own parts rather than by subtracting 30 days, which
 * lands in February twice out of twelve, and without `toISOString`, which in
 * IST turns local midnight into yesterday.
 */
function previousMonth(date: string): string {
  const [year, month] = date.split('-').map(Number);
  const prev = month === 1 ? { y: year - 1, m: 12 } : { y: year, m: month - 1 };
  return `${prev.y}-${String(prev.m).padStart(2, '0')}-01`;
}

export async function POST(request: Request) {
  const secret = process.env.BILLING_INVOICE_DISPATCH_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'Automatic invoicing is not configured.' }, { status: 503 });
  }

  const timestamp = request.headers.get('x-dispatch-timestamp');
  const signature = request.headers.get('x-dispatch-signature');
  if (!timestamp || !signature) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(age) || age > TOLERANCE_SECONDS) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  const expected = createHmac('sha256', secret).update(timestamp).digest('hex');
  const given = Buffer.from(signature, 'utf8');
  const want = Buffer.from(expected, 'utf8');
  if (given.length !== want.length || !timingSafeEqual(given, want)) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  // The service role, because this request carries no session — there is no
  // operator behind a scheduler. Each function below is a definer whose body
  // enforces the platform rules regardless of who calls it.
  const admin = createAdminClient();

  const today = schoolToday();

  /*
    Usage first, and the PREVIOUS month as well as this one.

    `generate_po_invoices` does not read `tenant_usage` — it counts
    `message_log` directly, so billing is correct whether this step runs or
    not. What it fixes is the reporting: the per-tenant usage screen, the
    tenant list, the school's own subscription page and two dashboards all read
    `tenant_usage`, and nothing had ever written it.

    Two months because a sweep running at 00:30 on the 1st is closing the books
    on a month that ended thirty minutes ago, and a rollup of only "this month"
    would leave that one permanently one night short. Assigning rather than
    incrementing (0620 §5) is what makes re-running it safe.
  */
  const usageMonths = [today, previousMonth(today)];
  const usage = await Promise.all(
    usageMonths.map((month) => admin.rpc('sync_tenant_usage', { p_period: month })),
  );

  /*
    Sequential, not `Promise.all`: step 2 can only owe a partner a share of an
    invoice step 1 has already raised, and step 3 can only gather what step 2
    accrued. Run together, the first night of a month would bill the school and
    owe the partner nothing until the next one.
  */
  const orders = await admin.rpc('generate_po_invoices', {
    p_as_of: today,
    p_school: null,
    p_purchase_order: null,
  });
  if (orders.error) {
    return NextResponse.json({ error: orders.error.message, step: 'purchase_orders' }, { status: 500 });
  }

  /*
    A partner failure does not fail the run.

    Invoicing a school is the part that must not be missed; working out a
    commission is arithmetic over rows that are already safely stored, and it
    is idempotent, so tomorrow night catches up. Returning 500 here would make
    a cron monitor report "billing is broken" when billing had just succeeded.
  */
  const commissions = await admin.rpc('accrue_partner_commissions', {
    p_as_of: today,
    p_partner: null,
    p_school: null,
  });

  const payouts = commissions.error
    ? { data: 0, error: null }
    : await admin.rpc('build_due_partner_payouts', { p_month: today });

  return NextResponse.json({
    // Kept as `created` for the dispatch script, which already reads this
    // field as "invoices raised".
    created: Number(orders.data ?? 0),
    /*
      Null rather than 0 when the rollup failed, so a monitor can tell "no
      school sent anything" from "the rollup did not run". A usage failure does
      not fail the run for the same reason a partner failure does not: billing
      is the part that must not be missed, and this is reporting.
    */
    usageMonthsSynced: usage.every((u) => !u.error)
      ? usage.reduce((sum, u) => sum + Number(u.data ?? 0), 0)
      : null,
    partnerCommissions: commissions.error ? null : Number(commissions.data ?? 0),
    partnerPayoutsPrepared: payouts.error ? null : Number(payouts.data ?? 0),
    ...(commissions.error ? { partnerError: commissions.error.message } : {}),
  });
}
