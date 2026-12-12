/**
 * G5 — the permission contract test.
 *
 * ADR-I7 says the database is the authority and the application mirrors it. That
 * is a promise nothing enforces on its own: `can()` in TypeScript and
 * `iam.can()` in Postgres are two implementations of one rule, written months
 * apart, edited by different hands. This asserts they agree.
 *
 * Four checks, in increasing order of what they'd catch:
 *
 *   1. Vocabulary — the 12 actions and 10 scopes in `src/lib/auth/iam.ts` are
 *      exactly the rows in `iam.actions` / `iam.scopes`, in the same order.
 *      Scope order is load-bearing: `breadth` decides which grant wins.
 *   2. Legacy mapping — `RESOURCE_FOR_PAGE` matches `iam.resources.
 *      legacy_page_key` exactly, both directions. A page that maps to the wrong
 *      node silently grants the wrong thing.
 *   3. Grant expansion — for every (role, page, action) the old matrix knows,
 *      `can_do()` and the migrated grants agree. This is the migration's own
 *      assertion, re-run so a later hand-edit cannot break it unnoticed.
 *   4. End-to-end — sign in as each seeded role, ask the database `iam_can()`
 *      and the TypeScript `iamCanLegacy()` the same question through the real
 *      auth path, and compare. This is the one that exercises RLS, the compiled
 *      snapshot and the session shape rather than the tables underneath them.
 *
 *   node scripts/ci/contract-permissions.mjs
 *
 * Exits non-zero on any disagreement.
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { dbEnv } from './db-env.mjs';

/* -------------------------------------------------------------------------- */
/* Config                                                                      */
/* -------------------------------------------------------------------------- */

function env() {
  return dbEnv();
}

const E = env();
const URL_ = E.NEXT_PUBLIC_SUPABASE_URL;
const ANON = E.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = E.SUPABASE_SERVICE_ROLE_KEY;

const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });

/**
 * Seeded logins from scripts/seed-demo.mjs. The point of testing through real
 * sign-ins rather than service-role queries is that RLS, the compiled snapshot
 * and the session assembly are all in the path — which is where the two live
 * crashes of 2026-08-01 hid.
 */
const LOGINS = [
  { email: 'admin@demo.school', password: 'Demo@12345' },
  { email: 'teacher@demo.school', password: 'Demo@12345' },
  { email: 'frontdesk@demo.school', password: 'Demo@12345' },
  { email: 'accounts@demo.school', password: 'Demo@12345' },
];

/* -------------------------------------------------------------------------- */
/* The application-side model, mirrored here.                                  */
/*                                                                             */
/* Duplicated rather than imported because this script runs under plain node    */
/* with no TypeScript and no path aliases. Check 1 and check 2 exist precisely  */
/* to catch this copy drifting from src/lib/auth/iam.ts — and check 2 reads the */
/* real source file rather than trusting the copy below.                        */
/* -------------------------------------------------------------------------- */

const IAM_ACTIONS = [
  'view', 'create', 'edit', 'delete', 'approve', 'reject',
  'export', 'import', 'print', 'share', 'configure', 'invoke',
];

const IAM_SCOPES = [
  'all', 'trust', 'school', 'campus', 'branch',
  'department', 'class', 'assigned', 'own', 'none',
];

const IAM_ACTION_FOR_LEGACY = {
  view: 'view', edit: 'edit', approve: 'approve', export: 'export', print: 'print',
};

/** Parse RESOURCE_FOR_PAGE straight out of the TypeScript source. */
function resourceForPageFromSource() {
  const src = readFileSync(new URL('../../src/lib/auth/iam.ts', import.meta.url), 'utf8');
  const block = src.match(
    /export const RESOURCE_FOR_PAGE:[^=]*=\s*\{([\s\S]*?)\n\};/,
  );
  if (!block) throw new Error('Could not find RESOURCE_FOR_PAGE in src/lib/auth/iam.ts');

  const map = {};
  for (const line of block[1].split('\n')) {
    const m = line.match(/^\s*(\w+):\s*'([^']+)'/);
    if (m) map[m[1]] = m[2];
  }
  return map;
}

/**
 * Mirrors `iamCanLegacy()`.
 *
 * Only `super_admin` short-circuits here. School administrators were removed
 * from the bypass by migration 0031 and now resolve from real wildcard grants —
 * while `legacyCan()` below KEEPS the admin bypass, because can_access() still
 * has it. That asymmetry is the point: for an administrator, legacy answers
 * true from a string comparison and IAM must answer true from the compiled
 * grants, so check 4 now genuinely tests whether the seeding was complete
 * instead of comparing two short-circuits to each other.
 */
function iamCanLegacy(role, compiled, page, action, resourceForPage) {
  if (role === 'super_admin') return true;
  const path = resourceForPage[page];
  if (!path) return false;
  if (!compiled.has(`${path} view`)) return false;
  return compiled.has(`${path} ${IAM_ACTION_FOR_LEGACY[action]}`);
}

/* -------------------------------------------------------------------------- */
/* Harness                                                                     */
/* -------------------------------------------------------------------------- */

let failures = 0;
const lines = [];

function check(name, ok, detail) {
  lines.push(`  ${ok ? '✓' : '✗'} ${name}`);
  if (!ok) {
    failures += 1;
    if (detail) lines.push(String(detail).split('\n').map((l) => `      ${l}`).join('\n'));
  }
}

function section(title) {
  lines.push(`\n${title}`);
}

/* -------------------------------------------------------------------------- */
/* 1. Vocabulary                                                               */
/* -------------------------------------------------------------------------- */

section('1. Vocabulary');

const { data: dbActions, error: actionsError } = await admin.rpc('iam_vocabulary');
if (actionsError) {
  check('iam_vocabulary() is callable', false, actionsError.message);
} else {
  const acts = dbActions.filter((r) => r.kind === 'action').map((r) => r.value);
  const scopes = dbActions.filter((r) => r.kind === 'scope').map((r) => r.value);

  check(
    `12 actions match, in order (${acts.length} in db)`,
    JSON.stringify(acts) === JSON.stringify(IAM_ACTIONS),
    `db : ${acts.join(', ')}\nts : ${IAM_ACTIONS.join(', ')}`,
  );
  check(
    `10 scopes match, in breadth order (${scopes.length} in db)`,
    JSON.stringify(scopes) === JSON.stringify(IAM_SCOPES),
    `db : ${scopes.join(', ')}\nts : ${IAM_SCOPES.join(', ')}`,
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Legacy mapping                                                           */
/* -------------------------------------------------------------------------- */

section('2. Legacy page → resource mapping');

const resourceForPage = resourceForPageFromSource();
const { data: dbMap, error: mapError } = await admin.rpc('iam_legacy_map');

if (mapError) {
  check('iam_legacy_map() is callable', false, mapError.message);
} else {
  const fromDb = Object.fromEntries(dbMap.map((r) => [r.legacy_page_key, r.path]));
  const tsKeys = Object.keys(resourceForPage).sort();
  const dbKeys = Object.keys(fromDb).sort();

  check(
    `every page key is mapped on both sides (${tsKeys.length} ts / ${dbKeys.length} db)`,
    JSON.stringify(tsKeys) === JSON.stringify(dbKeys),
    `only in ts: ${tsKeys.filter((k) => !dbKeys.includes(k)).join(', ') || '—'}\n` +
      `only in db: ${dbKeys.filter((k) => !tsKeys.includes(k)).join(', ') || '—'}`,
  );

  const wrong = tsKeys.filter((k) => fromDb[k] && fromDb[k] !== resourceForPage[k]);
  check(
    'every page key points at the same node on both sides',
    wrong.length === 0,
    wrong.map((k) => `${k}: ts=${resourceForPage[k]} db=${fromDb[k]}`).join('\n'),
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Grant expansion                                                          */
/* -------------------------------------------------------------------------- */

section('3. Grant expansion (can_do vs migrated grants)');

const { data: matrix, error: matrixError } = await admin.rpc('iam_contract_matrix');
if (matrixError) {
  check('iam_contract_matrix() is callable', false, matrixError.message);
} else {
  const bad = matrix.filter((r) => r.legacy_says !== r.iam_says);
  check(
    `${matrix.length} (role, page, action) tuples agree ` +
      `[${matrix.filter((r) => r.legacy_says).length} granted]`,
    bad.length === 0,
    bad
      .slice(0, 20)
      .map((r) => `${r.role_name} · ${r.page_key} · ${r.action}: legacy=${r.legacy_says} iam=${r.iam_says}`)
      .join('\n'),
  );
}

/* -------------------------------------------------------------------------- */
/* 4. End to end, through a real sign-in                                       */
/* -------------------------------------------------------------------------- */

section('4. End-to-end per role (real sign-in, RLS in path)');

const LEGACY_ACTIONS = ['view', 'edit', 'approve', 'export', 'print'];
const pages = Object.keys(resourceForPage);

for (const login of LOGINS) {
  const user = createClient(URL_, ANON, { auth: { persistSession: false } });
  const { data: auth, error: signInError } = await user.auth.signInWithPassword(login);

  if (signInError || !auth?.user) {
    check(`${login.email}: sign in`, false, signInError?.message ?? 'no user returned');
    continue;
  }

  const [{ data: profile }, { data: compiledPayload, error: compiledError }] = await Promise.all([
    user.from('profiles').select('role, role_id').eq('id', auth.user.id).maybeSingle(),
    user.rpc('iam_my_permissions'),
  ]);

  if (compiledError) {
    check(`${login.email}: iam_my_permissions()`, false, compiledError.message);
    await user.auth.signOut({ scope: 'local' }); // this session only, not every device
    continue;
  }

  // { path: { action: scope } } since migration 0032 — one row, so it cannot be
  // truncated by the 1000-row cap that silently halved an administrator's map.
  const compiled = new Set(
    Object.entries(compiledPayload ?? {}).flatMap(([path, actions]) =>
      Object.keys(actions ?? {}).map((action) => `${path} ${action}`),
    ),
  );

  // Legacy answer, computed from the same table getSession() reads.
  const { data: grants } = await user
    .from('role_permissions')
    .select('page_key, can_view, can_edit, can_approve, can_export, can_print')
    .eq('role_id', profile.role_id);

  const legacyMap = Object.fromEntries(
    (grants ?? []).map((g) => [
      g.page_key,
      { view: g.can_view, edit: g.can_edit, approve: g.can_approve, export: g.can_export, print: g.can_print },
    ]),
  );

  const legacyCan = (page, action) => {
    if (profile.role === 'admin' || profile.role === 'super_admin') return true;
    const g = legacyMap[page];
    if (g?.view !== true) return false;
    return action === 'view' ? true : g[action] === true;
  };

  const disagreements = [];
  let dbCalls = 0;

  for (const page of pages) {
    for (const action of LEGACY_ACTIONS) {
      const legacy = legacyCan(page, action);
      const ts = iamCanLegacy(profile.role, compiled, page, action, resourceForPage);
      if (legacy !== ts) {
        disagreements.push(`${page}.${action}: legacy=${legacy} ts=${ts}`);
      }
    }
  }

  // Spot-check the database gate itself on the granted set, so `iam_can()` is
  // exercised and not just the snapshot it reads.
  for (const page of pages) {
    const path = resourceForPage[page];
    const expected = iamCanLegacy(profile.role, compiled, page, 'view', resourceForPage);
    const { data: dbSays, error } = await user.rpc('iam_can', {
      p_path: path,
      p_action: 'view',
    });
    dbCalls += 1;
    if (error) {
      disagreements.push(`${page}.view: iam_can() errored: ${error.message}`);
    } else if (dbSays !== expected) {
      disagreements.push(`${page}.view: db=${dbSays} ts=${expected}`);
    }
  }

  check(
    `${login.email} (${profile.role}) · ${pages.length * LEGACY_ACTIONS.length} tuples ` +
      `+ ${dbCalls} iam_can() calls · ${compiled.size} compiled rows`,
    disagreements.length === 0,
    disagreements.slice(0, 20).join('\n'),
  );

  await user.auth.signOut({ scope: 'local' }); // this session only, not every device
}

/* -------------------------------------------------------------------------- */
/* 5. Shadow log — must be empty before the I-2 flag flip                      */
/* -------------------------------------------------------------------------- */

section('5. Shadow disagreements recorded from real traffic');

const { data: shadow, error: shadowError } = await admin.rpc('iam_shadow_report');
if (shadowError) {
  check('iam_shadow_report() is callable', false, shadowError.message);
} else {
  check(
    `shadow log is empty (${shadow.length} distinct disagreements)`,
    shadow.length === 0,
    shadow
      .slice(0, 20)
      .map((r) => `${r.role_text} · ${r.resource_path}.${r.action}: legacy=${r.legacy_says} iam=${r.iam_says} ×${r.hits}`)
      .join('\n'),
  );
}

/* -------------------------------------------------------------------------- */

console.log(lines.join('\n'));
console.log(
  failures === 0
    ? '\nG5 contract: PASS — the database and the application agree.\n'
    : `\nG5 contract: FAIL — ${failures} check(s) disagreed.\n`,
);
process.exit(failures === 0 ? 0 : 1);
