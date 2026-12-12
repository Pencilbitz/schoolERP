/**
 * Stage 4 — sixteen members of staff, two schools, at the same moment.
 *
 * Stages 1-3 measured the DATA cost of each operation. This measures the thing
 * a school actually experiences: a real HTTP request for a real page, rendered
 * by the server, with a real session cookie — and a growing number of other
 * people doing the same thing in both tenants at once.
 *
 *   node --experimental-strip-types --no-warnings \
 *     --import ./scripts/acceptance/register.mjs scripts/acceptance/04-concurrency.mjs [baseUrl]
 *
 * ── How to read the numbers ────────────────────────────────────────────────
 * Saturation here does not look like errors. It looks like every request
 * succeeding and the tail stretching: requests queue in PostgREST's pool and
 * behind two burstable vCPUs rather than being refused. So the number that
 * matters is p95 at N concurrent against p95 at 1 — the multiple IS the
 * queue depth a school's next click waits behind.
 *
 * ── The leak check ────────────────────────────────────────────────────────
 * Every response body is searched for the OTHER school's name. Two tenants
 * rendering the same route in the same second is the one condition under which
 * a cache keyed on too little shows itself, and it is the failure that would
 * matter most: one school's page carrying another school's data.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { signInActor, stats, Report, pooled } from './harness.mjs';
import { loadState, recordFindings } from './state.mjs';
import { PASSWORD } from './fixture.mjs';

const BASE = process.argv[2] ?? 'http://localhost:3210';
const report = new Report('concurrency');
const state = loadState();
const KEYS = Object.keys(state.schools);

console.log(`\n══ Stage 4 — concurrency against ${BASE} ══\n`);

/* ---- is anything there? -------------------------------------------------- */
try {
  const probe = await fetch(`${BASE}/login`, { redirect: 'manual' });
  console.log(`  ${BASE}/login → ${probe.status}`);
} catch (error) {
  console.error(`  nothing is answering on ${BASE}: ${error.message}`);
  process.exit(1);
}

/* ---- everybody signs in -------------------------------------------------- */

const people = [];
for (const key of KEYS) {
  const school = state.schools[key];
  for (const person of school.staff) {
    const actor = await signInActor({
      email: person.email, password: PASSWORD, label: `${school.code}/${person.key}`, school,
    });
    actor.selectYear(school.yearOne);
    people.push({ actor, school, role: person.key });
  }
}
console.log(`  ${people.length} staff signed in across ${KEYS.length} schools\n`);

/* ---- the pages a school actually opens ----------------------------------- */

const PAGES = [
  { path: '/dashboard', who: () => true },
  { path: '/students', who: () => true },
  { path: '/attendance', who: (r) => r.startsWith('teacher') || r === 'admin' },
  { path: '/fees/collect', who: (r) => r === 'accounts' || r === 'admin' },
  { path: '/exams', who: (r) => r.startsWith('teacher') || r === 'admin' },
  { path: '/staff', who: (r) => r === 'admin' },
];

const leaks = [];

async function request(actor, school, path) {
  const started = performance.now();
  try {
    const response = await fetch(`${BASE}${path}`, {
      headers: { cookie: actor.cookieHeader() },
      redirect: 'manual',
    });
    const body = response.status < 400 ? await response.text() : '';
    const ms = performance.now() - started;

    /* The other school's name must never appear in this school's page. */
    const other = KEYS.map((k) => state.schools[k]).find((s) => s.id !== school.id);
    if (other && body.includes(other.name)) {
      leaks.push({ path, saw: other.code, inTenant: school.code, actor: actor.label });
    }

    return { ms, status: response.status, bytes: body.length };
  } catch (error) {
    return { ms: performance.now() - started, status: 0, error: error.message };
  }
}

/* ---- warm every route once, so compilation is not in the measurement ----- */

console.log('  warming routes…');
for (const page of PAGES) {
  const someone = people.find((p) => page.who(p.role));
  if (someone) await request(someone.actor, someone.school, page.path);
}

/* ---- the ramp ------------------------------------------------------------ */

const LEVELS = [1, 2, 4, 8, 16];
const results = {};

for (const level of LEVELS) {
  /* One unit of work = one person opening one page they are entitled to. */
  const work = [];
  for (const page of PAGES) {
    for (const person of people) {
      if (page.who(person.role)) work.push({ person, page });
    }
  }
  /* Same total work at every level; only how much runs at once changes. */
  const sample = work.slice(0, 48);

  const started = performance.now();
  const timings = await pooled(sample, level, async ({ person, page }) =>
    request(person.actor, person.school, page.path),
  );
  const wall = performance.now() - started;

  const ok = timings.filter((t) => t.status > 0 && t.status < 500);
  const failed = timings.filter((t) => t.status === 0 || t.status >= 500);
  const s = stats(ok.map((t) => t.ms));

  results[level] = { ...s, requests: timings.length, failed: failed.length, wallMs: +wall.toFixed(0) };
  console.log(
    `  ${String(level).padStart(2)} at once: p50 ${String(s.p50).padStart(7)}ms  ` +
    `p95 ${String(s.p95).padStart(7)}ms  max ${String(s.max).padStart(7)}ms  ` +
    `${ok.length}/${timings.length} ok  wall ${(wall / 1000).toFixed(1)}s`,
  );
  if (failed.length > 0) {
    const codes = [...new Set(failed.map((f) => f.status || f.error))];
    report.finding('major', `${failed.length} of ${timings.length} requests failed at ${level} concurrent`,
      `statuses: ${codes.join(', ')}`);
  }
}

/* ---- per page, at full load ---------------------------------------------- */

console.log('\n  per page, 16 at once:');
const perPage = {};
for (const page of PAGES) {
  const eligible = people.filter((p) => page.who(p.role));
  const timings = await pooled(eligible, 16, async (person) =>
    request(person.actor, person.school, page.path),
  );
  const ok = timings.filter((t) => t.status > 0 && t.status < 500);
  perPage[page.path] = { ...stats(ok.map((t) => t.ms)), readers: eligible.length };
  console.log(`    ${page.path.padEnd(18)} p50 ${String(perPage[page.path].p50).padStart(7)}ms  p95 ${String(perPage[page.path].p95).padStart(7)}ms  (${eligible.length} readers)`);
}

/* ---- verdicts ------------------------------------------------------------ */

const base = results[1]?.p95 ?? 0;
const loaded = results[16]?.p95 ?? 0;
const multiple = base > 0 ? +(loaded / base).toFixed(1) : null;
console.log(`\n  p95 at 16 concurrent is ${multiple}× the p95 at 1 (${base}ms → ${loaded}ms)`);

report.metric('ramp', results);
report.metric('perPage', perPage);
report.metric('p95_multiple_at_16', multiple);

if (leaks.length > 0) {
  report.finding('blocker', 'One school\'s page carried another school\'s name',
    leaks.slice(0, 5).map((l) => `${l.actor} opened ${l.path} and the body contained ${l.saw}`).join('\n'),
    { count: leaks.length });
} else {
  report.finding('info', 'No cross-tenant bleed under concurrent load',
    `Every response body for ${PAGES.length} routes, across ${people.length} staff in ` +
    `${KEYS.length} tenants rendering at the same time, was searched for the other school's ` +
    'name. None contained it.');
}

const MEASURE_PATH = fileURLToPath(new URL('./.concurrency.json', import.meta.url));
writeFileSync(MEASURE_PATH, JSON.stringify({ base: BASE, levels: results, perPage, leaks }, null, 2));
console.log(`\nmeasurements → ${MEASURE_PATH}`);

recordFindings('concurrency', report);
console.log(`findings: ${report.findings.length} (${report.blockers.length} blocker)`);
