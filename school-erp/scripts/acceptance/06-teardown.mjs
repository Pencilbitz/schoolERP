/**
 * Stage 6 -- remove both test tenants and every login they minted.
 *
 * ── This used to be the hardest stage in the suite ─────────────────────────
 * Before 0486, `purge_school()` could not remove any tenant that had been
 * used. A non-null `profiles.role_id` failed the cascade outright; seven delete
 * guards ignored `app.purge_tenant`, so a published exam or a linked admission
 * blocked it; `guard_enquiry_delete` refused the postgres superuser; and
 * PostgREST's 8-second `statement_timeout` cut off the cascade on a school with
 * a year of data. This file carried a workaround for each.
 *
 * 0486 fixed the product instead, so what is left is the call and an honest
 * answer. The psql fallback stays, unused in the normal case, because a
 * teardown that silently leaves a tenant behind is how probe schools
 * accumulate -- 56 of them over eighteen days, in this repository's history.
 *
 * ── Which is why this is also a test ───────────────────────────────────────
 * By the time it runs, ZZT1 holds a thousand children, a year of registers,
 * receipts, a published exam, a confirmed admission, library loans, a purchase
 * order and a settlement. Removing that through the ordinary service-role call,
 * inside the timeout, IS the proof that 0486 holds at a size worth caring
 * about -- the migration's own check only ever saw a probe school.
 *
 *   node --experimental-strip-types --no-warnings \
 *     --import ./scripts/acceptance/register.mjs scripts/acceptance/05-teardown.mjs
 */
import { admin } from './env.mjs';
import { SCHOOLS } from './fixture.mjs';
import { unlockAndPurge } from './unlock.mjs';

console.log('\n== Stage 6 -- teardown ==\n');

const codes = SCHOOLS.map((s) => s.code);
const { data: tenants } = await admin.from('schools').select('id, code, name').in('code', codes);

if (!tenants || tenants.length === 0) {
  console.log('  nothing to remove -- neither tenant is present');
} else {
  for (const school of tenants) {
    console.log(`  ${school.code}:`);

    const outcome = await unlockAndPurge(admin, school.id);
    for (const [what, error] of outcome.steps) {
      console.log(`     ${what}${error ? ` -- ${error}` : ''}`);
    }
    if (outcome.error) console.log(`     purge FAILED after ${outcome.ms} ms -- ${outcome.error}`);
    else console.log(`     purged in ${outcome.ms} ms`);
    const survived = outcome.survived;

    if (survived) {
      console.log(
        `     ${school.code} IS STILL PRESENT. Remove it with psql, which has no 8-second cap:\n` +
        `       psql "$DB" -c "select public.purge_school('${school.id}');"`,
      );
    }
  }
}

/* ---- the logins, which live in auth.users and cascade from nothing ------- */

/*
 * Swept by DOMAIN, not by a list of names.
 *
 * The first version removed the sixteen staff logins the fixture mints, read
 * from `STAFF`. It missed every PARENT login entirely: those are minted by
 * `activateGuardianAccounts` with phone-number usernames at
 * `<phone>@<school>.parent.local`, so no list this file holds could name them.
 * Forty of them had accumulated across runs before anybody counted — and
 * because the username is the parent's phone number and is unique across the
 * whole platform, the leak eventually refused to mint new ones: "The username
 * 7100000120 is already taken", on a tenant that no longer existed.
 *
 * The domains are derived from the fixture, so a school added there is swept
 * without anybody remembering to come back here.
 */
const DOMAINS = SCHOOLS.flatMap((school) => [school.domain, `${school.domain.split('.')[0]}.parent.local`]);
const belongs = (email) => DOMAINS.some((domain) => (email ?? '').toLowerCase().endsWith(`@${domain}`));

let removed = 0;
let seen = 0;
let page = 1;

/* `listUsers` pages; a single call would silently miss anybody past the first. */
for (;;) {
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
  if (error) { console.log(`  could not list logins: ${error.message}`); break; }
  const users = data?.users ?? [];
  seen += users.length;

  for (const user of users) {
    if (!belongs(user.email)) continue;
    const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
    if (deleteError) console.log(`  could not remove ${user.email}: ${deleteError.message}`);
    else removed += 1;
  }

  if (users.length < 200) break;
  page += 1;
}
console.log(`\n  ${removed} test login(s) removed, out of ${seen} accounts on the platform`);
console.log(`  (swept: ${DOMAINS.map((d) => `@${d}`).join(', ')})`);

/* ---- say plainly whether anything is left ------------------------------- */

const { data: remaining } = await admin.from('schools').select('code').in('code', codes);
if ((remaining ?? []).length > 0) {
  console.log(`\n  LEFT BEHIND: ${remaining.map((r) => r.code).join(', ')}`);
  process.exitCode = 1;
} else {
  console.log('\n  both tenants are gone');
}
