/**
 * G33 — a rollup and the query it replaced still agree.
 *
 * ── The rule ────────────────────────────────────────────────────────────────
 * SCALE-PLAN, SESSION N. Three dashboards stopped counting their own tables and
 * started reading pre-aggregated ones:
 *
 *     attendance_day_rollup     0460-0462   the trend, 3,710 raw rows -> 33
 *     exam_marks_rollup         0466-0467   eight aggregate scans -> one read
 *     fee_collection_rollup     0468-0469   ten scans of fee_receipts -> one
 *
 * Each was proved against its live query before it shipped — 326 of 326 rows,
 * 128 of 128 groups, twelve of twelve dashboard keys, money to the paisa. **That
 * proof was a moment. This makes it a standing one.**
 *
 * ── Why a rollup needs a guard the original query did not ──────────────────
 * Because it can drift in two directions and neither of them raises anything.
 *
 *   1. The REFRESH changes. Somebody adds a status to `attendance`, or a filter
 *      to what counts as a graded mark, and updates the dashboard — the rollup
 *      goes on summing yesterday's definition.
 *   2. The READ changes. A clause is added to a dashboard and computed live
 *      because that is easier, and now one number on the page is as of now while
 *      the ones beside it are as of last night.
 *
 * Both produce a plausible figure. Neither produces an error. The only thing
 * that catches them is asking both sides the same question and comparing.
 *
 * ── Why it talks to the database ───────────────────────────────────────────
 * Because the claim is about DATA, not about code shape. A static scan can tell
 * you a dashboard reads a rollup table; it cannot tell you the two agree. So
 * this is one of the guards that needs a connection — and, unlike `ci:counter`,
 * it says SKIPPED rather than PASS when it cannot get one.
 *
 *   node scripts/ci/rollup-parity.mjs
 *
 * ── What it checks, and what it does not ──────────────────────────────────
 * The comparison is bounded to the window each dashboard actually reads — 45
 * days for attendance, 400 for fees, all exams. **A rollup row older than its
 * window is not compared**, which was found by injecting a drift into an old row
 * and watching this pass. That is the right trade — an old row cannot reach any
 * screen, and widening the window turns a guard into a full-table join on every
 * CI run — but it means a PASS is a statement about what a dashboard can show,
 * not about every row that exists.
 *
 * ── Reading a failure ──────────────────────────────────────────────────────
 * The rollup is NEVER the system of record — `attendance`, `exam_marks` and
 * `fee_receipts` are — so the fix is always to correct the refresh and re-run
 * it, never to bend the live query until it matches.
 */
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dbEnv } from './db-env.mjs';

// A path, not a URL pathname — this repo lives under a directory with a space.
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ENV_FILE = process.env.CI_ENV_FILE || '.env.local';
const ENV = isAbsolute(ENV_FILE) ? ENV_FILE : join(ROOT, ENV_FILE);

function skip(why) {
  console.log('\nG33 — rollup parity\n');
  console.log(`  ! ${why}`);
  console.log('\nG33: SKIPPED — not a pass.\n');
  process.exit(0);
}

if (!existsSync(ENV)) skip(`${ENV_FILE} is missing, so there is no database to ask.`);

const env = dbEnv();

const URL_BASE = env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;

if (!URL_BASE || !KEY) {
  skip(`NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing from ${ENV_FILE}.`);
}

/**
 * The comparison itself lives in `public.rollup_parity()` (0478), not here.
 *
 * The lazy way to let a guard run three joins the application never runs is an
 * RPC that executes whatever SQL it is handed — a remote code execution hole
 * wearing a helpful name, service-role-only or not. So the SQL lives in one
 * read-only function that can do nothing else, and this reads its three rows.
 *
 * Asked over PostgREST rather than a Postgres socket, because `ci:pooling`
 * forbids a direct socket anywhere in this repository and a guard is not an
 * exception to the rule it is guarding.
 */
async function parity() {
  const res = await fetch(`${URL_BASE}/rest/v1/rpc/rollup_parity`, {
    method: 'POST',
    headers: {
      apikey: KEY,
      Authorization: `Bearer ${KEY}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

console.log('\nG33 — rollup parity\n');

let problems = 0;

try {
  const rows = await parity();

  if (!Array.isArray(rows) || rows.length === 0) {
    console.log('  ✗ rollup_parity() returned nothing — is migration 0478 applied?');
    problems += 1;
  }

  for (const row of Array.isArray(rows) ? rows : []) {
    const count = Number(row.disagreements ?? 0);
    if (count === 0) {
      console.log(`  ✓ ${row.check_name}`);
    } else {
      problems += 1;
      console.log(`  ✗ ${row.check_name} — ${count} group(s) disagree with the source table`);
    }
  }
} catch (error) {
  // Named, never swallowed: a parity guard that could not reach the database has
  // not passed, and must not be allowed to read as though it had.
  console.log(`  ✗ could not ask the database: ${error.message}`);
  problems += 1;
}

if (problems > 0) {
  console.log(`
      A rollup and the table it summarises have drifted apart. The rollup is
      NEVER the system of record, so the fix is to correct the refresh and run
      it — never to bend the live query until it matches:

          select public.refresh_attendance_rollups(45);
          select public.refresh_exam_rollups();
          select public.refresh_fee_rollups(400);

      If a refresh does not close the gap, its definition and the dashboard's
      have diverged. SCALE-PLAN SESSION N records what each counter means.
`);
  console.log(`G33: FAIL — ${problems} rollup(s) disagree.\n`);
  // exitCode, not exit(): exiting straight after a fetch trips a libuv
  // assertion on Windows and the run ends 127 instead of 1.
  process.exitCode = 1;
} else {
  console.log('\nG33: PASS — every rollup still agrees with the table it summarises.\n');
}
