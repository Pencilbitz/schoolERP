/**
 * G1 — the authenticated route smoke test.
 *
 * On 2026-08-01 every `/master/*` route returned 500 and the `/settings/roles`
 * dialog threw on open, while `tsc`, `next build` and `eslint` were all green.
 * Both were values crossing a module boundary they could not cross — a
 * runtime-only failure class, reachable only *behind* authentication. Nothing
 * in the build pipeline can find those. An authenticated request can.
 *
 * Signs in as each seeded role, builds the exact session cookie
 * `@supabase/ssr` would write, and requests every route. A route may return
 * 200, or redirect, or 404. It may not return 500, and its body may not contain
 * the two signatures those crashes left behind.
 *
 *   node scripts/ci/smoke-authenticated.mjs [baseUrl]
 *
 * Requires a server on `baseUrl` (default http://localhost:3000).
 * Exits non-zero on any 5xx or poisoned body.
 *
 * The route list is READ FROM DISK, not maintained by hand. It was maintained
 * by hand until 2026-08-03, and had drifted: it probed `/admissions`,
 * `/admissions/fees` and `/admissions/forms`, none of which have ever existed
 * under those names, while the whole admission module, six of the eight fee
 * screens and eleven settings screens were never requested at all. Every one of
 * those absences reported as a pass, because a 404 is an allowed answer. A
 * guard that silently stops covering the thing it guards is worse than no
 * guard, so the list is now derived and the exclusions are printed.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * `new URL(...).pathname` percent-encodes, and this repository's path has a
 * space in it — so every path built that way arrived as
 * `/Users/.../Deepak%20Personal/...` and `readdirSync` reported ENOENT on a
 * directory that is plainly there. `fileURLToPath` is the decoding conversion.
 */
const pathOf = (relative) => fileURLToPath(new URL(relative, import.meta.url));

import { createClient } from '@supabase/supabase-js';
import { dbEnv } from './db-env.mjs';

const BASE = process.argv[2] ?? 'http://localhost:3000';

function env() {
  return dbEnv();
}

const E = env();
const PROJECT_REF = new URL(E.NEXT_PUBLIC_SUPABASE_URL).hostname.split('.')[0];

const LOGINS = [
  { email: 'admin@demo.school', password: 'Demo@12345', label: 'admin' },
  { email: 'teacher@demo.school', password: 'Demo@12345', label: 'teacher' },
  { email: 'frontdesk@demo.school', password: 'Demo@12345', label: 'front desk' },
  { email: 'accounts@demo.school', password: 'Demo@12345', label: 'accountant' },
];

/**
 * Every route with a `page.tsx`, read off the App Router tree.
 *
 * Route groups `(name)` contribute no URL segment, so they are walked through
 * rather than into the path. Dynamic segments are excluded — there is no id to
 * put in them from here — and counted, so the gap is visible in the output
 * instead of being mistaken for coverage.
 */
const APP_DIR = pathOf('../../src/app/');

function discoverRoutes(dir = APP_DIR, segments = []) {
  const found = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      // `_private` and `@slot` folders are not routable.
      if (entry.startsWith('_') || entry.startsWith('@')) continue;
      const isGroup = /^\(.*\)$/.test(entry);
      found.push(...discoverRoutes(full, isGroup ? segments : [...segments, entry]));
    } else if (entry === 'page.tsx') {
      found.push('/' + segments.join('/'));
    }
  }
  return found;
}

/**
 * Dynamic routes whose parameter is an enumerated value, not a record id.
 *
 * `/admission/reports/[slug]` is seventeen screens behind one bracket. Treating
 * it as unreachable would leave the entire reports module unprobed for the sake
 * of a naming convention, so the slugs are read from the catalogue that defines
 * them — which also means a report added later is covered without anyone
 * remembering to come back here.
 */
const KNOWN_DYNAMIC = {
  // A code that resolves to no school. The page must answer with the "not open"
  // screen; rendering it is the thing under test, not finding a tenant.
  '/apply/s/[code]': () => ['/apply/s/SMOKE-NO-SUCH-SCHOOL'],
  '/apply/s/[code]/status': () => ['/apply/s/SMOKE-NO-SUCH-SCHOOL/status'],
  '/apply/s/[code]/login': () => ['/apply/s/SMOKE-NO-SUCH-SCHOOL/login'],
  '/apply/s/[code]/me': () => ['/apply/s/SMOKE-NO-SUCH-SCHOOL/me'],
  // No such order. The page must answer with "this link is no longer open",
  // which is the render under test — finding a live order is not.
  '/pay/[order]': () => ['/pay/00000000-0000-0000-0000-0000000000ff'],
  '/settings/custom-fields/[entity]': () => {
    const src = readFileSync(
      pathOf('../../src/app/(dashboard)/settings/custom-fields/[entity]/page.tsx'),
      'utf8',
    );
    const map = src.match(/const FILTER: Record<string, string> = \{([\s\S]*?)\};/)?.[1] ?? '';
    return [...map.matchAll(/^\s*(\w+):/gm)].map((m) => `/settings/custom-fields/${m[1]}`);
  },
  '/settings/form-fields/[form]': () => {
    const src = readFileSync(
      pathOf('../../src/features/custom-fields/constants.ts'),
      'utf8',
    );
    const forms = src.match(/export const FORMS:[\s\S]*?\n\];/)?.[0] ?? '';
    return [...forms.matchAll(/^\s*value: '([a-z_]+)',/gm)].map(
      (m) => `/settings/form-fields/${m[1]}`,
    );
  },
  '/admission/reports/[slug]': () => {
    const src = readFileSync(
      pathOf('../../src/features/admission/reports/definitions.ts'),
      'utf8',
    );
    return [...src.matchAll(/^\s*slug: '([a-z-]+)',/gm)].map(
      (match) => `/admission/reports/${match[1]}`,
    );
  },
};

/**
 * Dynamic routes that need a real record, fetched from the database.
 *
 * These are the most complex screens in the application — the fee card resolves
 * a structure, a category, every concession and every allocation; the structure
 * grid resolves a class AND a category — and until 2026-08-12 not one of them
 * was requested by this guard. They were counted as "not covered", which is
 * honest and completely useless: the crash class G1 exists to catch is exactly
 * the kind that only appears once a page has a record to render.
 *
 * Ids are scoped to the seeded demo school, so the pages render rather than
 * 404. An id from another tenant would be answered by RLS with nothing, and a
 * 404 is an allowed answer here — it would report as covered while probing an
 * empty screen.
 */
const ID_ROUTES = {
  '/students/[id]': { table: 'students', scoped: true },
  '/students/[id]/fees': { table: 'students', scoped: true },
  '/staff/[id]': { table: 'staff', scoped: true },
  '/admission/[id]': { table: 'admission_enquiries', scoped: true },
  '/fees/types/[id]': { table: 'fee_types', scoped: true },
  '/fees/categories/[id]': { table: 'student_fee_categories', scoped: true },
  '/fees/concessions/[id]': { table: 'fee_concessions', scoped: true },
  '/fees/fines/[id]': { table: 'fee_fines', scoped: true },
  '/fees/schedules/[id]': { table: 'fee_schedules', scoped: true },
  '/fees/structures/[classId]': { table: 'classes', scoped: true },
  '/exams/[id]': { table: 'exams', scoped: true },
  // The examination setup screen — mapped subjects and their activities. Added
  // with EX-1: it is the first exams page that renders from four joined tables,
  // which is the shape that fails at render rather than at compile.
  '/exams/[id]/setup': { table: 'exams', scoped: true },
  '/exams/[id]/remarks': { table: 'exams', scoped: true },
  '/exams/[id]/publish': { table: 'exams', scoped: true },
  '/settings/letter-templates/[id]': { table: 'document_templates', scoped: true },
  '/settings/admission-forms/[id]': { table: 'document_templates', scoped: true },
};

/** The two-parameter one, which needs a class and a category together. */
const PAIR_ROUTE = '/fees/structures/[classId]/[categoryId]';

const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const { data: seedProfile } = await admin
  .from('profiles')
  .select('school_id')
  .eq('email', LOGINS[0].email)
  .maybeSingle();
const SCHOOL = seedProfile?.school_id ?? null;

const RESOLVED = [];
const UNRESOLVED = [];

for (const [pattern, spec] of Object.entries(ID_ROUTES)) {
  let query = admin.from(spec.table).select('id').limit(1);
  if (spec.scoped && SCHOOL) query = query.eq('school_id', SCHOOL);
  const { data } = await query.maybeSingle();
  if (data?.id) RESOLVED.push(pattern.replace(/\[[^\]]+\]/, data.id));
  // No row is not a failure — a school with no staff yet has nothing to show —
  // but it IS a gap, and a gap that is not printed is indistinguishable from
  // coverage.
  else UNRESOLVED.push(`${pattern} (no row in ${spec.table})`);
}

{
  const scope = (query) => (SCHOOL ? query.eq('school_id', SCHOOL) : query);
  const [{ data: klass }, { data: category }] = await Promise.all([
    scope(admin.from('classes').select('id')).limit(1).maybeSingle(),
    scope(admin.from('student_fee_categories').select('id')).limit(1).maybeSingle(),
  ]);
  if (klass?.id && category?.id) {
    RESOLVED.push(`/fees/structures/${klass.id}/${category.id}`);
  } else {
    UNRESOLVED.push(`${PAIR_ROUTE} (needs a class and a category)`);
  }
}

const DISCOVERED = [...new Set(discoverRoutes())].sort();
const EXPANDED = Object.entries(KNOWN_DYNAMIC)
  .filter(([pattern]) => DISCOVERED.includes(pattern))
  .flatMap(([, expand]) => expand());

const DYNAMIC = DISCOVERED.filter(
  (route) =>
    route.includes('[') &&
    !(route in KNOWN_DYNAMIC) &&
    !(route in ID_ROUTES) &&
    route !== PAIR_ROUTE,
);
const STATIC = [
  ...DISCOVERED.filter((route) => !route.includes('[')),
  ...EXPANDED,
  ...RESOLVED,
].sort();

/** `/master/*` and its two former prefixes (`/console/*`, `/schools`) are
 *  super-admin-only; there is no seeded super admin to sign in as, so they are
 *  listed as uncovered rather than probed. */
const isSuperRoute = (route) =>
  route === '/schools' ||
  route === '/master' ||
  route.startsWith('/master/') ||
  route === '/console' ||
  route.startsWith('/console/');

const SUPER_ONLY = STATIC.filter(isSuperRoute);
const ROUTES = STATIC.filter((route) => !isSuperRoute(route));

/**
 * The public admission portal, which is the one part of this application that
 * must work with NO session at all.
 *
 * Probing it only while signed in would miss the failure that matters most: a
 * middleware change that starts bouncing parents to /login. So these are
 * requested a second time with no cookie, and a redirect is a failure there —
 * unlike everywhere else, where being sent somewhere is the correct answer.
 */
const PORTAL_ROUTES = ROUTES.filter(
  (route) =>
    route === '/apply' ||
    route.startsWith('/apply/') ||
    // Added 2026-08-12. `/pay` was not in the middleware's public list, so every
    // payment link a school sent a parent answered with a login screen. The
    // feature worked perfectly for everybody who did not need it, and nothing
    // here asked the one question that would have found it.
    route.startsWith('/pay/'),
);

/**
 * The signatures the two 2026-08-01 crashes left in the response body. A 200
 * that contains either is still a failure — Next renders an error boundary with
 * a 200 in some configurations, so status alone is not enough.
 */
const POISON = [
  'is not a function',
  'not a Zod schema',
  'client-reference',
  'Cannot read properties of undefined',
];

/**
 * Build the session cookie exactly as @supabase/ssr does: base64url-prefixed
 * JSON, split into 3180-byte chunks across `sb-<ref>-auth-token.<n>`.
 */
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

/**
 * The endpoints that are called by a machine, not a person.
 *
 * A webhook arrives from the gateway's infrastructure with no cookie, because
 * it is not a browser. Until 2026-08-12 the middleware redirected it to /login,
 * so the handler never ran: a family would be charged, the gateway would record
 * a success, and the school's screen would still show the fee outstanding. That
 * is not a bug anybody finds from inside the application — it is found by a
 * parent holding a bank statement.
 *
 * A redirect is the failure being checked for. 401 is the CORRECT answer to an
 * unsigned request and is what a healthy webhook returns here: the handler
 * verifies an HMAC over the raw body, and a session was never what protected
 * it.
 */
const PUBLIC_APIS = [
  { path: '/api/payments/G1-SMOKE-NO-SUCH-SCHOOL', method: 'POST' },
  /**
   * The scheduled-campaign sweeper, added 2026-08-20 — and it belongs here for
   * the reason the list exists. It was NOT in the middleware's public prefixes
   * when it was written, so an unsigned request was redirected to /login and
   * followed to a 200. A cron would have reported success every night while not
   * one scheduled message went out. 401 is the correct answer to an unsigned
   * call; a redirect is the failure being checked for.
   */
  { path: '/api/communication/dispatch', method: 'POST' },
  // The mobile face-attendance ingest (`/api/attendance/face`) stood here until
  // 0646 retired it: a face is now checked on the server by `verify_face` and
  // punched by `face_punch`, both called with the person's own session, so
  // there is no machine endpoint left to answer 401.
];

let failures = 0;
const report = [];

/* ---- The machine-facing endpoints, as a gateway ------------------------- */

const apiResults = [];
for (const { path, method } of PUBLIC_APIS) {
  try {
    const res = await fetch(BASE + path, {
      method,
      redirect: 'manual',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    if (res.status >= 300 && res.status < 400) {
      apiResults.push(
        `  ✗ ${res.status} ${method} ${path} — redirected to ${res.headers.get('location')}. ` +
          'A webhook has no session to send it to; the handler never runs.',
      );
    } else if (res.status >= 500) {
      apiResults.push(`  ✗ ${res.status} ${method} ${path}`);
    } else {
      apiResults.push(null);
    }
  } catch (error) {
    apiResults.push(`  ✗ ${method} ${path} — ${error.message}`);
  }
}

{
  const bad = apiResults.filter(Boolean);
  failures += bad.length;
  report.push(
    `\nthe gateway (no session, unsigned)\n` +
      `  ${bad.length === 0 ? '✓' : '✗'} ${apiResults.length - bad.length}/${apiResults.length} webhook(s) reach their handler` +
      (bad.length ? '\n' + bad.join('\n') : ''),
  );
}


/* ---- The portal, as the public ------------------------------------------- */

const portalResults = [];
for (const route of PORTAL_ROUTES) {
  try {
    const res = await fetch(BASE + route, { redirect: 'manual' });
    if (res.status >= 300) {
      portalResults.push(`  ✗ ${res.status} ${route} — a parent with no account was redirected`);
      failures += 1;
      continue;
    }
    const body = await res.text();
    const poisoned = POISON.find((p) => body.includes(p)) ?? null;
    if (poisoned) {
      portalResults.push(`  ✗ 200 ${route} — body contains "${poisoned}"`);
      failures += 1;
      continue;
    }
    portalResults.push(null);
  } catch (e) {
    portalResults.push(`  ✗ ${route} — ${e.message}`);
    failures += 1;
  }
}

const portalBad = portalResults.filter(Boolean);
report.push(
  `\nthe public (no session at all)\n` +
    `  ${portalBad.length === 0 ? '✓' : '✗'} ${portalResults.length - portalBad.length}/${portalResults.length} portal routes reachable` +
    (portalBad.length ? '\n' + portalBad.join('\n') : ''),
);

/* ---- Every seeded role --------------------------------------------------- */

for (const login of LOGINS) {
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  });

  const { data, error } = await supabase.auth.signInWithPassword({
    email: login.email,
    password: login.password,
  });

  if (error || !data.session) {
    report.push(`\n${login.label} (${login.email})\n  ✗ sign in: ${error?.message ?? 'no session'}`);
    failures += 1;
    continue;
  }

  const cookie = sessionCookie(data.session).join('; ');
  const results = [];

  for (const route of ROUTES) {
    let status = 0;
    let poisoned = null;
    try {
      const res = await fetch(BASE + route, {
        headers: { cookie },
        redirect: 'manual',
      });
      status = res.status;
      if (status < 400) {
        const body = await res.text();
        poisoned = POISON.find((p) => body.includes(p)) ?? null;
      }
    } catch (e) {
      status = -1;
      poisoned = e.message;
    }

    const bad = status >= 500 || status === -1 || poisoned;
    if (bad) {
      failures += 1;
      results.push(`  ✗ ${status} ${route}${poisoned ? ` — body contains "${poisoned}"` : ''}`);
    } else {
      results.push(null);
    }
  }

  const bad = results.filter(Boolean);
  const ok = results.length - bad.length;
  report.push(
    `\n${login.label} (${login.email})\n` +
      `  ${bad.length === 0 ? '✓' : '✗'} ${ok}/${results.length} routes healthy` +
      (bad.length ? '\n' + bad.join('\n') : ''),
  );

  await supabase.auth.signOut({ scope: 'local' }); // this session only, not every device
}

console.log('G1 — authenticated route smoke test against ' + BASE);
console.log(
  `${ROUTES.length} route(s) probed per login, discovered from src/app, ` +
    `plus ${PORTAL_ROUTES.length} portal route(s) with no session.\n` +
    `${RESOLVED.length} of them dynamic, resolved to a real record.\n` +
      `Not covered: ${DYNAMIC.length} dynamic (no id to put in them) · ` +
      `${SUPER_ONLY.length} super-admin-only (no seeded login)` +
      (UNRESOLVED.length ? ` · ${UNRESOLVED.length} unresolved: ${UNRESOLVED.join(', ')}` : '') +
      '.',
);
console.log(report.join('\n'));
console.log(
  failures === 0
    ? '\nG1: PASS — no 5xx and no poisoned bodies behind auth.\n'
    : `\nG1: FAIL — ${failures} problem(s).\n`,
);
process.exit(failures === 0 ? 0 : 1);
