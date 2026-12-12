/**
 * G13 — the master panel answers, and the tenant credential screens are gone.
 *
 * Three things moved on 2026-08-21 and none of them can be checked by `tsc`,
 * `next build` or `eslint`, because all three are runtime facts behind a login:
 *
 *   1. The panel's URL became `/master`. Its two former prefixes must still
 *      resolve, tail and all, or every link in every old ticket is dead.
 *   2. `MASTER` became the operators' sign-in code, and no school may take it.
 *   3. A school's API credentials moved into the panel. The tenant screens that
 *      held them are deleted — and "deleted" has to mean 404, not a page that
 *      still renders and then fails on save.
 *
 * Every check here signs in for real and reads the response BODY, not just the
 * status: a denied route in this app streams a meta-refresh inside a 200, so a
 * status check alone false-passes (see G1's own note on that).
 *
 * The operator it signs in as is created here and deleted at the end. The real
 * platform owner's account is never touched — changing its password to test a
 * login would be a fine way to lock somebody out of production.
 */

import { readFileSync } from 'node:fs';

import { createClient } from '@supabase/supabase-js';

const BASE = process.argv[2] ?? 'http://localhost:3000';

function env() {
  const raw = readFileSync(new URL('../../.env.local', import.meta.url), 'utf8');
  return Object.fromEntries(
    raw
      .split('\n')
      .filter((line) => line.includes('=') && !line.trimStart().startsWith('#'))
      .map((line) => {
        const i = line.indexOf('=');
        return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
      }),
  );
}

const E = env();
const PROJECT_REF = new URL(E.NEXT_PUBLIC_SUPABASE_URL).hostname.split('.')[0];

const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

/** The @supabase/ssr cookie format: base64url-prefixed JSON in 3180-byte chunks. */
function sessionCookie(session) {
  const value = 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url');
  const name = `sb-${PROJECT_REF}-auth-token`;
  const SIZE = 3180;

  if (value.length <= SIZE) return [`${name}=${value}`];
  const chunks = [];
  for (let i = 0; i * SIZE < value.length; i += 1) {
    chunks.push(`${name}.${i}=${value.slice(i * SIZE, (i + 1) * SIZE)}`);
  }
  return chunks;
}

const failures = [];
const notes = [];

function check(ok, label, detail) {
  if (ok) notes.push(`  ok    ${label}`);
  else failures.push(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
}

/* -------------------------------------------------------------------------- */
/* 1. MASTER is reserved in the database                                       */
/* -------------------------------------------------------------------------- */

{
  const { error } = await admin.from('schools').insert({ name: 'ZZ G13 probe', code: 'MASTER' });
  check(
    Boolean(error),
    'schools.code = MASTER is refused',
    error ? undefined : 'the insert SUCCEEDED — 0145 is not in this database',
  );
  if (!error) await admin.from('schools').delete().eq('code', 'MASTER').eq('name', 'ZZ G13 probe');
}

{
  // Lower case too: the constraint upper()s, the app uppercases, and only one
  // of those is a guarantee.
  const { error } = await admin.from('schools').insert({ name: 'ZZ G13 probe', code: 'master' });
  check(Boolean(error), 'schools.code = master (lower case) is refused');
  if (!error) await admin.from('schools').delete().eq('code', 'master').eq('name', 'ZZ G13 probe');
}

{
  const { data } = await admin.rpc('school_by_code', { p_code: 'MASTER' });
  check(
    !data?.[0],
    'school_by_code("MASTER") resolves to no tenant',
    data?.[0] ? `it returned ${data[0].name}` : undefined,
  );
}

/* -------------------------------------------------------------------------- */
/* 2. A throwaway operator, and what the panel answers them                    */
/* -------------------------------------------------------------------------- */

const OPERATOR_EMAIL = `zz-g13-operator-${Date.now()}@example.invalid`;
const OPERATOR_PASSWORD = `Zz!${Math.random().toString(36).slice(2)}A9`;

const { data: created, error: createError } = await admin.auth.admin.createUser({
  email: OPERATOR_EMAIL,
  password: OPERATOR_PASSWORD,
  email_confirm: true,
});

if (createError) {
  console.error('G13 could not create its probe operator:', createError.message);
  process.exit(1);
}

const operatorId = created.user.id;

try {
  // The profile row is what `is_super_admin()` and the middleware read. A
  // trigger may already have made one; either way it must end up super_admin
  // with no school, which is exactly the shape a real operator has.
  await admin
    .from('profiles')
    .upsert(
      {
        id: operatorId,
        email: OPERATOR_EMAIL,
        full_name: 'ZZ G13 probe operator',
        role: 'super_admin',
        school_id: null,
        is_active: true,
      },
      { onConflict: 'id' },
    );

  const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  });

  const { data: signedIn, error: signInError } = await anon.auth.signInWithPassword({
    email: OPERATOR_EMAIL,
    password: OPERATOR_PASSWORD,
  });

  if (signInError || !signedIn.session) {
    console.error('G13 could not sign its probe operator in:', signInError?.message);
    process.exit(1);
  }

  const cookie = sessionCookie(signedIn.session).join('; ');

  const { data: tenant } = await admin
    .from('schools')
    .select('id, name')
    .not('code', 'like', 'zz%')
    .limit(1)
    .maybeSingle();

  async function get(path, { withCookie = true } = {}) {
    const res = await fetch(`${BASE}${path}`, {
      headers: withCookie ? { cookie } : {},
      redirect: 'manual',
    });
    const body = res.status >= 300 && res.status < 400 ? '' : await res.text();
    return { status: res.status, location: res.headers.get('location'), body };
  }

  /**
   * A rendered page, as opposed to one that merely answered.
   *
   * This app refuses a route by streaming a meta-refresh inside a 200, so
   * `status === 200` proves nothing on its own. A real render carries the
   * console shell; a refused one carries the redirect instruction instead.
   */
  function rendered(result) {
    if (result.status !== 200) return false;
    if (/http-equiv="refresh"/i.test(result.body)) return false;
    if (/Application error|Internal Server Error/i.test(result.body)) return false;
    return true;
  }

  /* ---- the panel renders at its new address ---- */

  for (const path of [
    '/master',
    '/master/tenants',
    '/master/integrations',
    '/master/plans',
    '/master/subscriptions',
    '/master/audit',
    '/master/audit?actor=everyone&days=7',
    '/master/operators',
    // The avatar menu links here from every console page. It 404'd until the
    // operators module was built, which is the kind of broken link nobody
    // reports because nobody clicks their own profile.
    '/master/operators/me',
    '/master/domains',
  ]) {
    const result = await get(path);
    check(rendered(result), `${path} renders for an operator`, `status ${result.status}`);
  }

  if (tenant) {
    for (const suffix of [
      '',
      '/integrations',
      '/payment-accounts',
      '/domains',
      '/activity',
      '/users',
      '/usage',
    ]) {
      const path = `/master/tenants/${tenant.id}${suffix}`;
      const result = await get(path);
      check(rendered(result), `${path} renders`, `status ${result.status}`);
    }
  } else {
    notes.push('  skip  per-tenant screens — no non-probe school to open');
  }

  /* ---- the old addresses still lead somewhere, tail included ---- */

  const legacy = [
    ['/console', '/master'],
    ['/console/tenants', '/master/tenants'],
    ['/schools', '/master/tenants'],
  ];

  for (const [from, to] of legacy) {
    const result = await get(from);
    const target = result.location ? new URL(result.location, BASE).pathname : null;
    check(
      result.status >= 300 && result.status < 400 && target === to,
      `${from} redirects to ${to}`,
      `status ${result.status}, went to ${target ?? '(nowhere)'}`,
    );
  }

  if (tenant) {
    const deep = `/console/tenants/${tenant.id}/subscription`;
    const result = await get(deep);
    const target = result.location ? new URL(result.location, BASE).pathname : null;
    check(
      target === `/master/tenants/${tenant.id}/subscription`,
      'a deep /console link keeps its tail',
      `went to ${target ?? '(nowhere)'}`,
    );
  }

  /* ---- the tenant credential screens are gone ---- */

  for (const path of ['/settings/integrations', '/settings/payment-accounts']) {
    const result = await get(path, { withCookie: false });
    // No session: the middleware sends anonymous traffic to /login before Next
    // ever looks for the file, so a redirect here proves nothing about whether
    // the page exists. Ask the server directly instead.
    const signedInResult = await get(path);
    const gone =
      signedInResult.status === 404 ||
      (signedInResult.status >= 300 &&
        signedInResult.status < 400 &&
        new URL(signedInResult.location, BASE).pathname === '/master');
    check(
      gone,
      `${path} no longer serves a page`,
      `status ${signedInResult.status} (anon: ${result.status})`,
    );
  }
} finally {
  await admin.from('profiles').delete().eq('id', operatorId);
  await admin.auth.admin.deleteUser(operatorId);
}

console.log(`G13 — master panel against ${BASE}`);
console.log([...notes, ...failures].join('\n'));

if (failures.length) {
  console.log(`\nG13 FAILED: ${failures.length} check(s).`);
  process.exit(1);
}
console.log('\nG13 passed.');
