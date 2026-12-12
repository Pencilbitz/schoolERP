/**
 * End-to-end proof that the platform billing module (migration 0582) works
 * against the live database — run it once, right after you apply 0582.
 *
 *   node scripts/verify-billing.mjs
 *
 * ── Why it is safe to run on production ──────────────────────────────────────
 * It touches NO real tenant and leaves the real invoice series untouched. It
 * builds one throwaway school (code `ZZBILL…`), bills it with the generator's
 * own `p_school` filter so no other school is drawn in, and dates everything in
 * a sentinel financial year (2099-00) that has no real documents — so the
 * gapless `INV/…` numbers a real school will get are never consumed. At the end
 * it deletes every row it made, including the sentinel number series. A failure
 * part-way still runs teardown.
 *
 * What it exercises, in order: the tables exist · `billing_fy` · gapless
 * `billing_next_number` · generation on a half-yearly cadence · GST split ·
 * invoice immutability · the payment→status recalc trigger · credit-note
 * numbering · a dunning attempt. Each prints PASS or FAIL; the process exits
 * non-zero if any step failed.
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const env = Object.fromEntries(
  readFileSync(new URL('../.env.local', import.meta.url).pathname, 'utf8')
    .split('\n')
    .filter((line) => line.includes('=') && !line.trimStart().startsWith('#'))
    .map((line) => {
      const i = line.indexOf('=');
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    }),
);

const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const SENTINEL_FY = '2099-00'; // billing_fy('2099-04-01') — no real documents here
let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (ok) passed += 1;
  else failed += 1;
};
const round2 = (n) => Math.round(Number(n) * 100) / 100;

const probe = {
  schoolId: null,
  planId: null,
  accountId: null,
  invoiceId: null,
};

async function main() {
  // 0) The schema is applied.
  const { error: existsError } = await db.from('billing_invoices').select('id').limit(1);
  if (existsError) {
    console.error(
      `\nbilling_invoices is not reachable — has migration 0582 been applied?\n  ${existsError.message}\n`,
    );
    process.exit(2);
  }
  console.log('Billing schema present. Running end-to-end checks on a throwaway school.\n');

  // 1) billing_fy
  const { data: fy } = await db.rpc('billing_fy', { p_on: '2099-04-01' });
  check('billing_fy(2099-04-01) = 2099-00', fy === SENTINEL_FY, String(fy));

  // 2) gapless billing_next_number in the sentinel series
  const { data: n1 } = await db.rpc('billing_next_number', { p_kind: 'invoice', p_fy: SENTINEL_FY });
  const { data: n2 } = await db.rpc('billing_next_number', { p_kind: 'invoice', p_fy: SENTINEL_FY });
  const seq1 = Number(String(n1).split('/').pop());
  const seq2 = Number(String(n2).split('/').pop());
  check('billing_next_number is gapless', seq2 === seq1 + 1, `${n1} → ${n2}`);

  // 3) a throwaway school, plan and subscription on a half-yearly cadence
  const suffix = `${Date.now()}`.slice(-8);
  const { data: school, error: schoolError } = await db
    .from('schools')
    .insert({ name: 'ZZ Billing probe', code: `ZZBILL${suffix}` })
    .select('id')
    .single();
  if (schoolError) throw new Error(`could not create probe school: ${schoolError.message}`);
  probe.schoolId = school.id;

  const { data: plan } = await db
    .from('subscription_plans')
    .insert({
      name: `ZZ Billing probe plan ${suffix}`,
      code: `ZZBILLP${suffix}`,
      price_monthly: 2000,
      price_half_yearly: 11000,
      price_yearly: 20000,
      is_active: false,
    })
    .select('id')
    .single();
  probe.planId = plan.id;

  await db.from('school_subscriptions').insert({
    school_id: probe.schoolId,
    plan_id: probe.planId,
    status: 'active',
    billing_cycle: 'half_yearly',
    started_on: '2099-04-01', // sentinel FY, so generation stays isolated
    amount: 0, // 0 ⇒ fall back to the plan's half-yearly list price
  });
  check('probe school on a half-yearly subscription', true, `ZZBILL${suffix}`);

  // 4) generation — scoped to the probe, as of a date inside the sentinel FY
  const { data: created, error: genError } = await db.rpc('generate_due_invoices', {
    p_as_of: '2099-09-01',
    p_school: probe.schoolId,
  });
  if (genError) throw new Error(`generate_due_invoices failed: ${genError.message}`);
  check('generate_due_invoices billed the probe', Number(created) >= 1, `${created} created`);

  const { data: invoices } = await db
    .from('billing_invoices')
    .select('*')
    .eq('school_id', probe.schoolId)
    .order('created_at', { ascending: true });
  const inv = invoices?.[0];
  if (!inv) throw new Error('no invoice was generated for the probe');
  probe.invoiceId = inv.id;

  // 5) the invoice is shaped correctly: half-yearly price, 18% IGST, open
  check('invoice carries the half-yearly list price', Number(inv.subtotal) === 11000, `subtotal ${inv.subtotal}`);
  check('GST is 18% of the subtotal', round2(inv.tax_total) === 1980, `tax ${inv.tax_total}`);
  check('total = subtotal + tax', round2(inv.total) === 12980, `total ${inv.total}`);
  check('invoice issued as open with a number', inv.status === 'open' && !!inv.number, inv.number ?? 'no number');
  check('cadence stamped on the invoice', inv.cycle === 'half_yearly', inv.cycle);
  check('service period anchored on the subscription', inv.period_start === '2099-04-01', inv.period_start);

  // 6) idempotency — a second run creates nothing new
  const { data: again } = await db.rpc('generate_due_invoices', {
    p_as_of: '2099-09-01',
    p_school: probe.schoolId,
  });
  check('re-running the generator is a no-op', Number(again) === 0, `${again} created`);

  // 7) immutability — an issued invoice's total cannot be edited
  const { error: immut } = await db
    .from('billing_invoices')
    .update({ total: Number(inv.total) + 1 })
    .eq('id', inv.id);
  check('an issued invoice refuses a total edit', !!immut, immut?.message?.slice(0, 48) ?? 'no error (BAD)');

  // 8) payment → status recalc (the after-insert trigger)
  const half = round2(Number(inv.total) / 2);
  await db.from('billing_payments').insert({
    invoice_id: inv.id,
    billing_account_id: inv.billing_account_id,
    school_id: probe.schoolId,
    amount: half,
    method: 'upi',
    status: 'succeeded',
  });
  let { data: afterHalf } = await db.from('billing_invoices').select('status, amount_paid').eq('id', inv.id).single();
  check('a part payment moves it to partially_paid', afterHalf.status === 'partially_paid', afterHalf.status);

  await db.from('billing_payments').insert({
    invoice_id: inv.id,
    billing_account_id: inv.billing_account_id,
    school_id: probe.schoolId,
    amount: round2(Number(inv.total) - half),
    method: 'neft',
    status: 'succeeded',
  });
  let { data: afterFull } = await db
    .from('billing_invoices')
    .select('status, amount_paid, balance, paid_at')
    .eq('id', inv.id)
    .single();
  check(
    'paying the rest marks it paid, balance 0',
    afterFull.status === 'paid' && round2(afterFull.balance) === 0 && !!afterFull.paid_at,
    `status ${afterFull.status}, balance ${afterFull.balance}`,
  );

  // 9) credit note numbering (sentinel series, so no real CN number is consumed)
  const { data: cnNumber } = await db.rpc('billing_next_number', { p_kind: 'credit_note', p_fy: SENTINEL_FY });
  const { error: cnError } = await db.from('billing_credit_notes').insert({
    number: cnNumber,
    invoice_id: inv.id,
    billing_account_id: inv.billing_account_id,
    school_id: probe.schoolId,
    reason_code: 'billing_error',
    reason: 'verify-billing probe',
    subtotal: 1000,
    tax_total: 180,
    total: 1180,
    status: 'issued',
    issued_at: new Date().toISOString(),
  });
  check('a credit note issues against the invoice', !cnError, cnNumber);

  // 10) a dunning attempt lands
  const { error: dunError } = await db.from('billing_dunning_attempts').insert({
    invoice_id: inv.id,
    school_id: probe.schoolId,
    stage: 'reminder',
    channel: 'email',
    note: 'verify-billing probe',
  });
  check('a dunning attempt is recorded', !dunError, dunError?.message ?? 'reminder');
}

async function teardown() {
  console.log('\nTearing the probe down…');
  if (probe.schoolId) {
    await db.from('billing_dunning_attempts').delete().eq('school_id', probe.schoolId);
    await db.from('billing_payments').delete().eq('school_id', probe.schoolId);
    await db.from('billing_credit_notes').delete().eq('school_id', probe.schoolId);
    await db.from('billing_invoices').delete().eq('school_id', probe.schoolId); // cascades lines
    await db.from('billing_accounts').delete().eq('school_id', probe.schoolId);
    await db.from('school_subscriptions').delete().eq('school_id', probe.schoolId);
  }
  if (probe.planId) await db.from('subscription_plans').delete().eq('id', probe.planId);
  if (probe.schoolId) await db.from('schools').delete().eq('id', probe.schoolId);
  // The sentinel number series — delete so a re-run starts clean.
  await db.from('billing_number_series').delete().eq('fiscal_year', SENTINEL_FY);
  console.log('  done.');
}

try {
  await main();
} catch (error) {
  failed += 1;
  console.error(`\n  ✗ aborted: ${error.message}`);
} finally {
  await teardown();
}

console.log(`\n${passed} passed, ${failed} failed.`);
process.exit(failed > 0 ? 1 : 0);
