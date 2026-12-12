/**
 * G32 — the sharding seam.
 *
 *   node scripts/ci/sharding-seam.mjs
 *
 * ── The one rule ───────────────────────────────────────────────────────────
 * **Never let one query reach two schools' data.** Past roughly three to five
 * hundred schools this product splits into several Postgres clusters, a hundred
 * schools each. Nothing is being split today; what is being protected is the
 * ABILITY to split, and a single query that assumes two schools live in one
 * database is what takes it away — quietly, and years before anybody finds out.
 *
 * ── Where the seam actually leaks ──────────────────────────────────────────
 * Not in the tables. 311 of them are `school_id` scoped with RLS and
 * `apply_tenant_rls` generates the policies, which G6 checks.
 *
 * It leaks in `SECURITY DEFINER` functions, because a definer function runs as
 * its owner and **RLS does not apply to it**. One that accepts a school id as a
 * parameter therefore trusts its caller completely — and PostgREST lets any
 * signed-in parent call any function `authenticated` may execute, with any
 * arguments they like. Passing somebody else's school id is a URL edit.
 *
 * 0287 named this and fixed it for the fee RPCs, and gave the whole codebase
 * the remedy:
 *
 *     create or replace function public.something(p_school uuid, …)
 *     …
 *     security definer
 *     as $$
 *     begin
 *       perform public.assert_tenant(p_school);   <-- this line
 *
 * `assert_tenant` refuses when a signed-in user names a school that is not
 * theirs, and returns silently for the service role, migrations and triggers —
 * none of which has a school of its own. Deriving the school from the session
 * instead (`current_school_id()`, `school_members`, `iam.…`, `auth.uid()`) is
 * equally good and is what several older functions do.
 *
 * ── Why this is a frozen list and not a ban ────────────────────────────────
 * Because 34 functions are in this shape today, and a guard that fails at HEAD
 * teaches everybody to skip it — the same reasoning `outbox-only.mjs` records.
 * So the boundary is frozen: the list below may SHRINK and may not GROW. A new
 * definer function that takes a school id and does not check it fails this
 * guard. An old one that gets its `assert_tenant` comes off the list.
 *
 * Every name on it is a real hole of some size. They are mostly configuration
 * reads — a grade scale, a letter design, a leave policy — where the leak is a
 * neighbouring school's settings rather than its children. Some are not:
 * anything on the list whose name begins `ensure_`, `set_` or `transfer_`
 * WRITES, and writes into a school of the caller's choosing.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// A path, not a URL pathname — this repo lives under a directory with a space
// in it, and `.pathname` percent-encodes it into a directory that is not there.
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/**
 * `--self-test` points the guard at its own fixtures instead of the migrations.
 *
 * A guard nobody has watched fail is a guard nobody can trust. The fixture
 * directory holds one function in the refused shape and one in the correct
 * shape, and the self-test asserts it catches the first and leaves the second
 * alone — which also proves the `assert_tenant` remedy this file recommends is
 * actually recognised.
 */
const SELF_TEST = process.argv.includes('--self-test');
const MIGRATIONS = SELF_TEST
  ? join(ROOT, 'scripts/ci/sharding-seam.fixtures')
  : join(ROOT, 'supabase/migrations');

/** A school id, by every spelling this schema uses for one. */
const SCHOOL_ARG = /\bp_school(_id)?\s+uuid/i;

/**
 * Proof that the function decided the school for itself, or checked the one it
 * was handed. Any one of these is enough.
 *
 * `is_my_school(p)` is `p = current_school_id()` for a signed-in caller (0550),
 * the non-raising form of `assert_tenant` that a view needs: a view scans before
 * it filters, so a helper it calls must answer null for another school rather
 * than raise. 0629's `exam_report_grade` gates on it.
 */
const CHECKED =
  /assert_tenant|current_school_id|current_school\b|\bis_my_school\b|school_members|is_super_admin|auth\.uid|\biam\./i;

/**
 * A session lookup used as a FALLBACK for the argument, which is not a check.
 *
 * `coalesce(p_school_id, public.current_school_id())` reads, to this scan, as a
 * function that consulted the session — and it did, but only when the argument
 * was null. Hand it a school id and that id is used, unchecked, which is the
 * whole shape this guard exists to refuse. The fallback has to be removed from
 * the body BEFORE `CHECKED` is tested, or it is the proof of its own safety.
 *
 * 0540 is what this is for. `get_chat_settings(p_school_id uuid default null)`
 * sat in this exact shape from 0296 and passed G32 for a month; a signed-in
 * parent, and then the bare anon key, read a neighbouring school's chat policy
 * out of it. Two other sites share the spelling — grep `coalesce(p_school` —
 * and both are `sync_guardians_from_students`, which still passes because it
 * ALSO reads `auth.uid()`. That is a separate weakness in `CHECKED` (reading
 * the caller's own id proves nothing about the school) and deliberately not
 * changed here: widening the refusal to `auth.uid` reclassifies functions
 * across several modules at once, which is its own review rather than a side
 * effect of this one.
 *
 * The nesting in the alternation is two levels deep because both spellings
 * occur: `coalesce(p_school_id, public.current_school_id())` needs one, and
 * `coalesce(p_school_id, (select public.current_school_id()))` needs two.
 */
const FALLBACK_NOT_CHECK =
  /coalesce\s*\(\s*p_school(?:_id)?\s*,\s*(?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/gi;

/**
 * The list is not one thing, and reading it as one sends the next session at the
 * wrong names. Measured by reading all of them on 2026-09-17:
 *
 *   PORTAL     the public admission portal. `anon` calls these with a school id
 *              taken from a public URL — that IS the design, and `assert_tenant`
 *              exempts `anon`, so adding it would neither break them nor protect
 *              them. Whether the portal's own model is sound is a separate
 *              review; it is not this guard's question.
 *   SEED       run once when a school is created, by the service role. Guarding
 *              them would refuse the one caller they have.
 *   DELEGATES  passes the school straight to `next_series_no`, which HAS called
 *              `assert_tenant` since 0287. A cross-school call already raises one
 *              level down. They are on the list because a text scan cannot see
 *              through a delegation.
 *   READER     genuinely unguarded, and `stable` — it leaks another school's
 *              configuration (a grade scale, a letter design, a leave policy),
 *              never a write. The remaining real work.
 *
 * The WRITERS are gone: 0463 guarded the four that could put a row in somebody
 * else's school, and the count went 59 → 55.
 */
const CATEGORY = {
  portal: /^portal_|^school_session_token$|^school_takes_payments_online$/,
  seed: /^seed_|^purge_school$/,
  delegates: /^next_(admission_number|fee_challan_no|fee_targeted_no|tc_no|series_no)$|^preview_series_no$/,
};

function categoryOf(name) {
  for (const [label, pattern] of Object.entries(CATEGORY)) if (pattern.test(name)) return label;
  return 'reader';
}

/**
 * The 34 still in this shape — and NONE of them is a reader any more. SHRINK ONLY: take a name off the day its function
 * calls `assert_tenant`, and never add one.
 *
 * It began at 59 on 2026-09-17 and lost four the same day — 0463 guarded the
 * ones that WRITE: `next_document_no`, `next_fee_receipt_no`, `record_face_punch`
 * and `suppress_mail_address`. The guard reported them as "came off the list"
 * before this comment was edited, which is the mechanism working.
 *
 * Cross-checked against the live catalogue the same day, which reports 57 by
 * the same rule plus one this scan cannot see — an EXECUTE grant. The five the
 * scan reports and the database does not (`claim_outbox_batch` among them) are
 * granted to the service role only, so no signed-in user can reach them. They
 * stay on the list: over-reporting a function nobody can call is the safe
 * direction for a guard, and the day somebody grants it to `authenticated` the
 * list is already right.
 */
const FROZEN = new Set([
  'next_admission_number', 'next_fee_challan_no',
  'next_fee_targeted_no', 'next_tc_no',
  'portal_application_form', 'portal_applications_by_phone',
  'portal_apply', 'portal_config', 'portal_enquiry_form', 'portal_enquiry_status',
  'portal_field_stage', 'portal_form_layout', 'portal_issue_credential_raw',
  'portal_journey', 'portal_notice_board', 'portal_printable', 'portal_record_document',
  'portal_requires_approval', 'portal_school_card', 'portal_sign_in', 'portal_submit_application',
  'portal_submit_enquiry', 'portal_update_enquiry', 'school_session_token', 'school_takes_payments_online',
  'seed_certificate_no_token', 'seed_report_card_tokens', 'seed_school_defaults',
  'seed_school_starter_templates', 'seed_school_starting_roles', 'seed_signatory_tokens',
  'seed_template_merge_fields', 'seed_template_merge_fields_extra', 'seed_tenant_settings',
  ]);

/* -------------------------------------------------------------------------- */

/**
 * Every function definition in the migrations, last one winning.
 *
 * A function is defined and redefined across many files — `grade_for` three
 * times — and only the last definition is what the database holds. Reading the
 * files in name order and overwriting reproduces that, which is why this can be
 * a text scan rather than a database connection: the migrations ARE the
 * catalogue, applied in order.
 */
/**
 * Functions no signed-in user can call, because a migration took EXECUTE away.
 *
 * A definer function PostgREST will not run for `anon` or `authenticated` is not
 * a hole, whatever its body does — 0465 closed `purge_school` that way and 0472
 * closed four internal helpers, none of which grew an `assert_tenant`.
 *
 * ── Why this is a hand-written list and not parsed ─────────────────────────
 * It WAS parsed, for about ten minutes. Reading `revoke … from …` out of the
 * migrations looked clean and quietly removed `grade_for`, `leave_day_class`,
 * `exam_default_term`, `next_admission_number` and `seed_tenant_settings` from
 * this guard's output — every one of which `has_function_privilege` says is
 * still callable by `authenticated` today. The migrations revoke from `public`
 * and then grant back, in shapes a regex does not follow.
 *
 * **A guard that under-reports is worse than one that over-reports**, and this
 * file already says so about service-role-only functions. So the list is
 * explicit, and every name on it was checked against the live catalogue on
 * 2026-09-17:
 *
 *     select has_function_privilege('authenticated', oid, 'EXECUTE')
 *       or   has_function_privilege('anon', oid, 'EXECUTE')
 *     from pg_proc where proname = '<name>';   -- must be false
 *
 * Verify the same way before adding one.
 */
const revoked = new Set([
  'admission_form_for',            // 0472
  // 0530 revoked it from public, anon AND authenticated and granted only
  // service_role, which `src/features/communication/actions.ts` calls it as.
  // It was never a hole; this guard was crying wolf at it, which is the cost
  // the header accepts for not parsing grants. ACL checked 2026-09-29:
  // {postgres=X/postgres,service_role=X/postgres} — nothing else in it.
  'cancel_queued_messages',
  'claim_outbox_batch',            // service role only, always was
  'ensure_parent_role_unchecked',  // revoked before today
  'leave_day_class',               // 0473 — 0 app callers; 5 definer callers
  'payroll_days',                  // 0472
  'payroll_round',                 // 0472
  'purge_school',                  // 0465 — it had NO authorisation check at all
  // 0544 — trigger-only. This guard refused its first draft, which granted
  // `authenticated`: definer, takes a school id, uses it unchecked, and WRITES
  // (it archives class chat groups). The grant is gone rather than an
  // `assert_tenant` added, because its only caller is a trigger — authorised by
  // the function owner, not by these grants — and `assert_tenant` has no
  // super-admin exemption, so it would have broken the year turning for one.
  // Checked 2026-09-29: has_function_privilege is false for anon and
  // authenticated, true for service_role.
  'reconcile_class_chat_groups',
  // 0545 revoked these two. They had NO revoke from the day they were written
  // (0535/0536), so their ACL was the untouched Supabase default — PUBLIC and
  // anon included — on definer functions that take a school id and WRITE
  // template tokens into it. Their only callers `perform` them from inside
  // 0535/0536's own definer functions, so the grants were never needed.
  // Checked 2026-09-29 after applying: anon and authenticated both false,
  // service_role true, and an `authenticated` caller now gets
  // "permission denied for function seed_fee_concession_tokens".
  'seed_fee_balance_tokens',
  'seed_fee_concession_tokens',
  // 0547 — trigger-only, and the only other caller is the migration's own
  // backfill loop. Definer, takes a school id and writes the help desk's
  // default queues, statuses and response targets into it, so the grant is
  // gone rather than an `assert_tenant` added: the trigger fires while a
  // school is being CREATED, when the creator's own `current_school_id()` is
  // not yet the school being seeded, and `assert_tenant` would refuse the one
  // caller it has. 0547's own verification block asserts
  // has_function_privilege is false for anon and authenticated and true for
  // service_role, so this list cannot drift from the database silently.
  'ensure_ticket_defaults_unchecked',
  'series_single_head',            // 0472
  /*
   * 0597 — the first three of these six answered the ANON key, not merely
   * `authenticated`. Proven against the live project with the key out of the
   * client bundle: `POST /rest/v1/rpc/generate_due_invoices` and
   * `.../generate_po_invoices` both returned 200, and both read
   * `p_school => null` as EVERY SCHOOL, so an unauthenticated request could
   * raise platform billing across the estate.
   *
   * The lesson for the next reader of this list, and the reason these are
   * grouped rather than filed one per line: 0588 had ALREADY tried to close
   * `generate_due_invoices` with
   *
   *     revoke all on function … from public, authenticated;
   *
   * Supabase's default privileges grant EXECUTE to `anon`, `authenticated` and
   * `service_role` BY NAME, never through `PUBLIC`. So `from public` removes
   * nothing that was ever there, and naming one of the two roles leaves the
   * other holding the grant. 0558 and 0566 made the mirror-image mistake —
   * `from public, anon`, leaving `authenticated`. A revoke must name all three.
   *
   * Revoked rather than given an `assert_tenant`, per the header's rule, and
   * for a reason checked before writing: the three billing/onboarding functions
   * have exactly one caller each and all go through `createAdminClient()`, so
   * an `assert_tenant` would refuse the service-role cron that is meant to run
   * them; the other three have no application caller at all and are reached
   * only from inside other definer functions, where the privilege check falls
   * to the owner.
   *
   * ACL checked 2026-11-25, after applying 0597 — all six are
   * {postgres=X/postgres,service_role=X/postgres} and nothing else, and anon
   * now gets "permission denied for function generate_due_invoices" where it
   * previously got a 200. 0597's own verification block asserts the same thing
   * in both directions, so this list cannot drift from the database silently.
   */
  /*
   * 0614 — the same mistake as the six below, made the other way round, by a
   * different session on the same afternoon.
   *
   * 0603 wrote `revoke all on function … from anon, authenticated;` and the ACL
   * still read `=X/postgres | postgres=X | service_role=X`. That first entry has
   * an EMPTY grantee, which in `proacl` means PUBLIC — and every role is a
   * member of PUBLIC, so naming the two roles took nothing away. Proven with
   * the anon key: `POST /rest/v1/rpc/accrue_partner_commissions` answered 200,
   * on a SECURITY DEFINER function that writes a share of every invoice into
   * `platform_partner_commissions`.
   *
   * So the rule is now stated in both directions: a revoke must name `public`,
   * `anon` AND `authenticated`. 0597 missed `anon`; 0603 missed `public`.
   *
   * Revoked rather than given an `assert_tenant`: all three callers are
   * service-role (two `createAdminClient()` call sites and the pg_cron job in
   * 0604), and an `assert_tenant` would refuse every one of them.
   *
   * ACL checked 2026-11-25 after applying 0614 — `postgres=X/postgres |
   * service_role=X/postgres` and nothing else, and the anon key now gets 401
   * where it previously got 200. 0614's own verification block asserts the same
   * through `has_function_privilege`, which resolves PUBLIC membership and is
   * therefore the question the revoke line cannot answer.
   */
  'accrue_partner_commissions',
  'generate_due_invoices',
  'generate_po_invoices',
  'complete_application_provisioning',
  'normalise_class_schedule_mappings',
  'seed_template_merge_fields_0566',
  'transport_fee_head_name',
]);

function currentDefinitions() {
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
  const byName = new Map();

  for (const file of files) {
    const sql = readFileSync(join(MIGRATIONS, file), 'utf8');


    const starts = [...sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z0-9_]+)\s*\(/gi)];

    for (const match of starts) {
      const from = match.index;

      /*
       * The header is the argument list, balanced — a default of
       * `now()` or `'x'::uuid` inside it must not be read as the end.
       */
      let depth = 0;
      let cursor = sql.indexOf('(', from);
      const argsFrom = cursor;
      for (; cursor < sql.length; cursor += 1) {
        if (sql[cursor] === '(') depth += 1;
        else if (sql[cursor] === ')') {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      const args = sql.slice(argsFrom, cursor + 1);

      /*
       * The body is what lies between the dollar quotes, and NOTHING else.
       *
       * Slicing to the next `create function` instead — which is what this did
       * first — swept in the trailing `comment on function`, the `grant`, and
       * whatever statement followed. Any of those mentioning `iam.` or a tenant
       * was enough to mark an unchecked function checked, and twelve real holes
       * read as safe. The body test has to see the body.
       */
      const tagMatch = /\bas\s+(\$[a-z_]*\$)/i.exec(sql.slice(cursor));
      if (!tagMatch) continue;
      const tag = tagMatch[1];
      const bodyFrom = cursor + tagMatch.index + tagMatch[0].length;
      const bodyTo = sql.indexOf(tag, bodyFrom);
      if (bodyTo === -1) continue;

      const header = sql.slice(from, bodyFrom);
      byName.set(match[1].toLowerCase(), {
        name: match[1].toLowerCase(),
        file,
        args,
        header,
        body: sql.slice(bodyFrom, bodyTo),
      });
    }
  }
  return [...byName.values()];
}

function violations(definitions) {
  return definitions.filter(({ name, header, args, body }) => {
    // Unreachable by a signed-in user, so not a hole — see `revoked`.
    if (revoked.has(name)) return false;
    if (!/security\s+definer/i.test(header)) return false;
    // The argument list only: a school id used in the BODY is the normal way a
    // CHECKED function works, and reading that as a parameter inverts the test.
    if (!SCHOOL_ARG.test(args)) return false;
    // A fallback is not a check — see FALLBACK_NOT_CHECK. Stripped rather than
    // matched around, so a body that ALSO checks somewhere else still passes on
    // the strength of that other check.
    return !CHECKED.test(body.replace(FALLBACK_NOT_CHECK, ' <fallback> '));
  });
}

const definitions = currentDefinitions();
const found = violations(definitions);
const names = new Set(found.map((v) => v.name));

console.log('\nG32 — the sharding seam\n');
console.log(`  ${definitions.length} function definition(s) read from ${MIGRATIONS.replace(ROOT, '')}`);

const fresh = [...names]
  .filter((name) => SELF_TEST || !FROZEN.has(name))
  .sort();
const fixed = [...FROZEN].filter((name) => !names.has(name)).sort();

let problems = 0;

if (fresh.length > 0) {
  problems += fresh.length;
  console.log(`\n  ✗ ${fresh.length} definer function(s) take a school id and never check it:\n`);
  for (const name of fresh) {
    const where = found.find((v) => v.name === name);
    console.log(`      ${name}()   ${where.file}`);
  }
  console.log(`
      A SECURITY DEFINER function runs as its owner, so RLS does not apply to
      it, and any signed-in user may call it with any arguments. Add

          perform public.assert_tenant(p_school);

      as its first statement — or derive the school from the session instead of
      taking it as a parameter. See migration 0287.`);
} else {
  console.log('  ✓ no new definer function takes a school id unchecked.');
}

if (fixed.length > 0) {
  console.log(`\n  ✓ ${fixed.length} came off the list since it was frozen: ${fixed.join(', ')}`);
  console.log('      Delete them from FROZEN in this file — the list may only shrink.');
}

const tally = {};
for (const name of names) {
  const label = categoryOf(name);
  tally[label] = (tally[label] ?? 0) + 1;
}
console.log(`\n  ${names.size} unchecked function(s) in total; ${FROZEN.size} are frozen and known:`);
for (const label of ['reader', 'delegates', 'portal', 'seed']) {
  if (!tally[label]) continue;
  const why = {
    reader: 'UNEXPECTED — every reader was guarded by 0474; investigate a new one',
    delegates: 'pass the school to next_series_no, which HAS been guarded since 0287',
    portal: 'the public admission portal; anon calls them by design',
    seed: 'run once at school creation, by the service role',
  }[label];
  console.log(`      ${String(tally[label]).padStart(2)}  ${label.padEnd(10)} ${why}`);
}
console.log('');

if (SELF_TEST) {
  const checks = [
    [names.has('leak_another_schools_marks'), 'the unchecked fixture is caught'],
    [!names.has('my_own_schools_marks'), 'the fixture that calls assert_tenant is left alone'],
    // 0540. Without the FALLBACK_NOT_CHECK strip the first of these passes the
    // guard on the strength of the `current_school_id()` in its own fallback,
    // which is how a real hole hid for a month.
    [names.has('leak_via_a_coalesce_fallback'), 'a coalesce FALLBACK is not read as a check'],
    [!names.has('my_own_schools_marks_defaulted'), 'a defaulted school that IS asserted is left alone'],
  ];
  for (const [ok, what] of checks) console.log(`  ${ok ? '✓' : '✗'} ${what}`);
  const pass = checks.every(([ok]) => ok);
  console.log(pass ? '\nG32 self-test: PASS\n' : '\nG32 self-test: FAIL\n');
  process.exit(pass ? 0 : 1);
}

if (problems > 0) {
  console.log(`G32: FAIL — ${problems} new violation(s).\n`);
  process.exit(1);
}
console.log('G32: PASS — the seam is where it was.\n');
