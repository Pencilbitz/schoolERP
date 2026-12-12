/**
 * G — a school may claim a sender, and may not declare one verified.
 *
 * ── Why this is a guard and not a unit test ───────────────────────────────
 * Everything it checks is enforced by the DATABASE: two row policies and the
 * `mail_identities_guard` trigger (0528). None of that is reachable from a unit
 * test, which has no Postgres, and a mocked version would assert that the mock
 * behaves — the one thing nobody doubts.
 *
 * ── What it is defending ──────────────────────────────────────────────────
 * `lib/messaging/send.ts` chooses the SES envelope From by asking
 * `mail_identities` for rows that are this school's (or the platform's) AND
 * `verified = true`. Every tenancy promise in §7 rests on two facts about that
 * table: a school cannot write another school's row, and a school cannot write
 * the `verified` column at all. The second is the sharp one — a school admin
 * able to set it could claim any address and send as any school, and the
 * sender resolution would be doing exactly what it was told.
 *
 * Row policies cannot restrict a column, so the trigger is what enforces it and
 * this is what proves the trigger is still there. It signs in as a REAL school
 * admin rather than using the service role, because the service role bypasses
 * both mechanisms and would pass this file while the product was wide open.
 *
 *   npm run ci:senders
 */
import { createClient } from '@supabase/supabase-js';
import { dbEnvForFixtures } from './db-env.mjs';

const env = dbEnvForFixtures('sender isolation');

const URL_ = env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const admin = createClient(URL_, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const PROBE = 'ci-senders-probe';
let failures = 0;

function check(ok, label, detail = '') {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

async function cleanup() {
  await admin.from('mail_identities').delete().like('identity', `${PROBE}%`);
}

const anon = createClient(URL_, ANON, { auth: { persistSession: false } });
const { data: signIn, error: signInError } = await anon.auth.signInWithPassword({
  email: 'admin@demo.school',
  password: 'Demo@12345',
});

if (signInError) {
  // Not a pass. A guard that cannot sign in has checked nothing, and saying so
  // is the difference between "secure" and "unverified".
  console.log(`  ✗ could not sign in as the demo school admin — ${signInError.message}`);
  console.log('\n✗ sender isolation UNVERIFIED');
  process.exit(1);
}

const user = createClient(URL_, ANON, {
  auth: { persistSession: false },
  global: { headers: { Authorization: `Bearer ${signIn.session.access_token}` } },
});

const { data: mine } = await admin.from('schools').select('id').eq('code', 'DEMO01').single();

/*
 * The second school is whichever one is NOT the signed-in tenant, rather than a
 * named fixture.
 *
 * This asked for `code = 'DEV'` and used `.single()`. DEV was purged, so `other`
 * came back null and the guard died on `other.id` with
 *
 *     TypeError: Cannot read properties of null (reading 'id')
 *
 * three checks in — AFTER printing three ticks. So it read as a crash in the
 * middle of a passing run rather than as a missing fixture, and the two checks
 * that actually matter (a sender cannot be claimed for another school, and no
 * other school's identity is readable) had not run at all. A cross-tenant test
 * needs *some* other tenant; it does not care which.
 */
const { data: other } = await admin
  .from('schools')
  .select('id, code')
  .neq('id', mine.id)
  .order('code')
  .limit(1)
  .maybeSingle();

if (!other) {
  console.error(
    '\n✗ only one school exists, so cross-tenant isolation cannot be tested.\n' +
      '  Seed another tenant (node scripts/seed-10-demo-schools.mjs) and re-run —\n' +
      '  not seed-demo.mjs, which rebuilds DEMO01, the tenant this guard signs in as.',
  );
  process.exit(1);
}

await cleanup();
console.log('sender isolation, as a real school admin (DEMO01)\n');

/* 1. Claiming is allowed; declaring verified is not. */
const claimed = await user
  .from('mail_identities')
  .insert({
    school_id: mine.id,
    identity: `${PROBE}-own@demo.invalid`,
    identity_type: 'email',
    verified: true,
  })
  .select('id, verified')
  .single();

check(!claimed.error, 'a school admin may claim a sender for its own school', claimed.error?.message);
check(
  claimed.data?.verified === false,
  'the claim is stored UNVERIFIED however it was asked for',
  claimed.data ? `stored verified=${claimed.data.verified}` : '',
);

/* 2. Nor by updating it afterwards. */
if (claimed.data) {
  const flipped = await user
    .from('mail_identities')
    .update({ verified: true })
    .eq('id', claimed.data.id)
    .select('verified')
    .single();
  check(
    flipped.data?.verified === false,
    'an update cannot flip verified true',
    flipped.data ? `stored verified=${flipped.data.verified}` : (flipped.error?.message ?? ''),
  );
}

/* 3. Another school's row is out of reach. */
const foreign = await user
  .from('mail_identities')
  .insert({ school_id: other.id, identity: `${PROBE}-other@dev.invalid`, identity_type: 'email' })
  .select('id')
  .single();
check(Boolean(foreign.error), 'a sender cannot be claimed for another school');

/* 4. And so is the platform-wide kind every tenant sends on. */
const platform = await user
  .from('mail_identities')
  .insert({ school_id: null, identity: `${PROBE}-platform@x.invalid`, identity_type: 'email' })
  .select('id')
  .single();
check(Boolean(platform.error), 'a platform-wide sender cannot be claimed by a school');

/* 5. Reading is scoped the same way the SENDER resolves. */
const visible = await user.from('mail_identities').select('identity, school_id');
const leaked = (visible.data ?? []).filter(
  (row) => row.school_id !== null && row.school_id !== mine.id,
);
check(leaked.length === 0, 'no other school\'s identity is readable', leaked.map((r) => r.identity).join(', '));

await cleanup();

console.log(`\n${failures === 0 ? '✓ sender isolation holds' : `✗ ${failures} sender isolation failure(s)`}`);
process.exit(failures === 0 ? 0 : 1);
