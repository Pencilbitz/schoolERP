/**
 * G16 — multi-account sign-in.
 *
 * The switcher lets one browser hold up to ten logins and move between them
 * without a password. Two things have to be true for that, and neither is
 * visible to `tsc`, to `eslint`, or to any screen you can look at:
 *
 *   1. A refresh token saved while an account was active can be REDEEMED for a
 *      session later, after a different account has been signed in over the top
 *      of it. If signing in as B quietly invalidated A's token, the switcher
 *      would work exactly once — in testing, where nobody switches back.
 *   2. Redeeming it ROTATES it. The token that was spent is retired, so a vault
 *      that saved a copy at sign-in and never updated it holds a credential the
 *      auth server has already thrown away. This is why `switchAccount()`
 *      re-saves the token it was ISSUED rather than the one it spent, and this
 *      check is what says that is necessary rather than superstition.
 *
 * Both are properties of the auth server, not of this repository, so they are
 * checked against the real one with the seeded demo logins.
 *
 * The rest is the cookie itself: ten accounts have to survive a round trip
 * through AES-256-GCM and back out of chunked cookies byte for byte, a tampered
 * value has to be REFUSED rather than half-parsed, and the whole thing has to
 * fit inside the chunks a browser will actually store. Those run against
 * `@/lib/auth/account-seal`, which exists as its own module precisely so they
 * can.
 *
 *   node --experimental-strip-types --import ./scripts/ci/alias-register.mjs \
 *     scripts/ci/account-switch.ts
 */

import { createClient } from '@supabase/supabase-js';

import {
  chunkVault,
  deriveVaultKey,
  openVault,
  sealVault,
  VAULT_MAX_CHUNKS,
  type StoredEntry,
} from '@/lib/auth/account-seal';
import { MAX_SAVED_ACCOUNTS } from '@/lib/auth/account-types';
import { dbEnv } from './db-env.mjs';

function env(): Record<string, string> {
  return dbEnv();
}

let failed = 0;
const check = (what: string, ok: boolean, why?: string) => {
  if (!ok) failed += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${what}${ok || !why ? '' : `\n      ${why}`}`);
};

console.log('G16 — multi-account sign-in\n');

/* -------------------------------------------------------------------------- */
/* The cookie                                                                  */
/* -------------------------------------------------------------------------- */

console.log('The vault survives the trip through a cookie');

const key = deriveVaultKey('a-test-secret-that-is-not-the-service-role-key');
const otherKey = deriveVaultKey('a-different-secret');

/**
 * A worst-case vault: the cap, with realistically long values in every field.
 * Refresh tokens are short, but names, school names and synthetic emails are
 * not, and the point of the size check is what a real school actually stores.
 */
const accounts: StoredEntry[] = Array.from({ length: MAX_SAVED_ACCOUNTS }, (_, index) => ({
  i: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  e: `a.very.long.username.${index}@springfield-central-senior-secondary.parent.local`,
  n: `Priyadarshini Venkataraman ${index}`,
  r: index % 2 === 0 ? 'parent' : 'teacher',
  s: `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`,
  c: `SPRINGFIELD${index}`,
  m: `Springfield Central Senior Secondary School, Branch ${index}`,
  t: `v1.${'x'.repeat(48)}${index}`,
  u: 1_770_000_000 + index,
}));

if (!key || !otherKey) {
  check('a key can be derived', false, 'deriveVaultKey() returned null for a non-empty secret.');
} else {
  const sealed = sealVault(key, accounts);
  const chunks = chunkVault(sealed);

  const reopened = openVault(key, chunks.join(''));
  check(
    `${MAX_SAVED_ACCOUNTS} accounts round-trip byte for byte`,
    JSON.stringify(reopened) === JSON.stringify(accounts),
    'What came back out of the cookie is not what went in.',
  );

  check(
    `the sealed value fits in ${VAULT_MAX_CHUNKS} chunks (needs ${chunks.length})`,
    chunks.length <= VAULT_MAX_CHUNKS,
    `A full vault needs ${chunks.length} cookies, and readVault() stops looking after ${VAULT_MAX_CHUNKS}. ` +
      'Everything past that is silently dropped, and the truncated value then fails its GCM tag — so the vault reads as EMPTY rather than short.',
  );

  check(
    'a wrong key opens nothing',
    openVault(otherKey, sealed) === null,
    'A vault sealed with one secret was readable with another.',
  );

  // Flip one character of the ciphertext body. GCM must refuse the whole value.
  const [version, iv, body] = sealed.split('.');
  const flipped = body[10] === 'A' ? 'B' : 'A';
  const tampered = `${version}.${iv}.${body.slice(0, 10)}${flipped}${body.slice(11)}`;
  check(
    'one edited character is refused, not half-parsed',
    openVault(key, tampered) === null,
    'A tampered cookie produced entries. The auth tag is not being verified.',
  );

  check(
    'a truncated cookie is refused',
    openVault(key, chunks.slice(0, -1).join('')) === null,
    'A vault missing its last chunk still opened — which would mean silent, partial account loss.',
  );

  check(
    'an empty or foreign value is refused quietly',
    openVault(key, '') === null && openVault(key, 'not-a-vault') === null,
    'Garbage in the cookie must read as an empty vault, never throw.',
  );
}

/* -------------------------------------------------------------------------- */
/* The auth server                                                             */
/* -------------------------------------------------------------------------- */

console.log('\nA saved refresh token is still a way back in');

const E = env();
const anon = () =>
  createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

const FIRST = { email: 'admin@demo.school', password: 'Demo@12345' };
const SECOND = { email: 'teacher@demo.school', password: 'Demo@12345' };

const browserA = anon();
const { data: first, error: firstError } = await browserA.auth.signInWithPassword(FIRST);

if (firstError || !first.session) {
  check(
    'the seeded admin can sign in',
    false,
    `${firstError?.message ?? 'no session'} — G16's auth half needs the demo seed. The cookie checks above still ran.`,
  );
} else {
  // This is `captureActiveAccount()`: the token is copied while the account is
  // still the active one.
  const saved = first.session.refresh_token;

  // …and this is the second account signing in over the top of it.
  const browserB = anon();
  const { data: second, error: secondError } = await browserB.auth.signInWithPassword(SECOND);
  check(
    'a second account can sign in alongside the first',
    !secondError && Boolean(second.session),
    secondError?.message,
  );

  // …and this is `switchAccount()` going back.
  const switching = anon();
  const { data: back, error: backError } = await switching.auth.refreshSession({
    refresh_token: saved,
  });

  check(
    'the token saved before that sign-in still redeems',
    !backError && Boolean(back.session),
    `${backError?.message ?? 'no session'} — if this fails, switching back to an account is impossible and the whole feature is one-way.`,
  );
  check(
    'it redeems as the right person',
    back.user?.email === FIRST.email,
    `Redeeming ${FIRST.email}'s token produced ${back.user?.email ?? 'nobody'}.`,
  );
  check(
    'redeeming rotates it',
    Boolean(back.session) && back.session?.refresh_token !== saved,
    'The token came back unchanged. If that is ever true, switchAccount() re-saving the issued token is harmless — but the reverse, assuming it does NOT rotate, silently breaks the second switch.',
  );

  const { data: bogus, error: bogusError } = await anon().auth.refreshSession({
    refresh_token: 'not-a-refresh-token',
  });
  check(
    'a dead token fails cleanly rather than throwing',
    Boolean(bogusError) && !bogus.session,
    'switchAccount() relies on getting an error back so it can drop the entry and restore the previous session.',
  );
}

console.log(
  failed === 0
    ? '\nG16: PASS — a saved login is a login you can get back to.\n'
    : `\nG16: FAIL — ${failed} rule(s) broken.\n`,
);
process.exit(failed === 0 ? 0 : 1);
