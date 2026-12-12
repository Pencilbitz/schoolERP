/**
 * ci:assistant — the assistant cannot read more than the person asking.
 *
 * ── Why this guard exists ──────────────────────────────────────────────────
 * The whole safety argument for the assistant is one sentence: every tool runs
 * through the CALLER'S OWN session, so RLS answers each query exactly as it
 * would for a screen that person could have opened. That sentence is true today
 * because `src/features/assistant/tools.ts` imports `createClient` and nothing
 * else — and it would stop being true the first time somebody reached for
 * `createAdminClient` to "fix" an empty result, which is exactly how a tenant
 * leak gets written: not maliciously, but while debugging.
 *
 * The same mistake has a history in this repository. `vw_staff_leave_balances`
 * was a definer view granted to anon and it published every school's ledger;
 * the fee loaders carry `{ elevated: true }` for narrow, argued reasons. Both
 * are fine where they are and would be a disaster on a path a language model
 * chooses the arguments for.
 *
 * Six checks:
 *   1. No service-role / elevated client anywhere in the assistant feature.
 *   2. Every tool that reads a school's records names the grant it belongs to.
 *   3. No tool writes a school's records.
 *   4. The route is listed in `PORTAL_API_PREFIXES`, or a parent's panel gets
 *      the portal's HTML instead of an answer.
 *   5. The learning pass never stores a looked-up figure (its prompt says so).
 *   6. The transcript tables carry an `is_super_admin()` read policy, or
 *      /master/assistant renders an empty list for ever.
 *
 * Self-test: `node scripts/ci/assistant-boundary.ts --self-test` asserts the
 * guard still fails on a fixture that breaks rule 1, because a guard nobody has
 * watched fail is a guard that may no longer be looking.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();

const FEATURE = 'src/features/assistant';
const TOOLS = join(FEATURE, 'tools.ts');
const LEARN = join(FEATURE, 'learn.ts');
const ROUTE = 'src/app/api/assistant/chat/route.ts';
const MIDDLEWARE = 'src/lib/supabase/middleware.ts';
const MIGRATION = 'supabase/migrations/0619_the_desk_gets_an_assistant.sql';

/** Files that make up the assistant's server path. */
const SERVER_FILES = [
  'agent.ts',
  'context.ts',
  'learn.ts',
  'memory.ts',
  'prompt.ts',
  'queries.ts',
  'tools.ts',
  'actions.ts',
].map((name) => join(FEATURE, name));

const failures: string[] = [];

function read(relative: string): string {
  try {
    return readFileSync(join(ROOT, relative), 'utf8');
  } catch {
    failures.push(`${relative} is missing — the assistant's path is not what this guard checks.`);
    return '';
  }
}

function fail(check: string, detail: string): void {
  failures.push(`${check}: ${detail}`);
}

/* ── 1. No privileged client on the assistant's path ──────────────────────── */

const PRIVILEGED = [
  'createAdminClient',
  'SUPABASE_SERVICE_ROLE_KEY',
  'serverEnv(',
  'elevated: true',
];

for (const file of SERVER_FILES) {
  const source = read(file);
  if (!source) continue;

  for (const needle of PRIVILEGED) {
    if (source.includes(needle)) {
      fail(
        'G1 privileged client',
        `${file} contains \`${needle}\`. The assistant must read only through the caller's own session — an elevated read answers for a school rather than for the person asking.`,
      );
    }
  }
}

/* ── 2. Every school-data tool names its grant ───────────────────────────── */

const tools = read(TOOLS);

/**
 * The tools that legitimately carry no page key, and why. Any OTHER tool
 * without `page:` or `parentPage:` is a tool reading school data with nothing
 * declaring whose data it is.
 */
const UNGATED_BY_DESIGN = new Set([
  // Re-checks `can_access()` per entity branch inside `global_search` itself.
  'search_school',
  // Reads the caller's own staff record through a `my_*` RPC.
  'my_attendance',
  'my_payslips',
  // Reads the session, not the database.
  'my_children',
  // The assistant's own notes about the caller.
  'remember',
  'forget',
  // The platform's own usage, operator-only.
  'assistant_usage',
]);

if (tools) {
  const blocks = tools.split(/\n  \{\n/).slice(1);
  let checked = 0;

  for (const block of blocks) {
    const name = /name: '([a-z_]+)'/.exec(block)?.[1];
    if (!name) continue;
    checked += 1;

    const gated = block.includes('page:') || block.includes('parentPage:');
    if (!gated && !UNGATED_BY_DESIGN.has(name)) {
      fail(
        'G2 ungated tool',
        `\`${name}\` declares neither \`page\` nor \`parentPage\`. Add the grant that owns its data, or add it to UNGATED_BY_DESIGN in this guard with the reason.`,
      );
    }
  }

  if (checked < 10) {
    fail(
      'G2 ungated tool',
      `only ${checked} tools were parsed out of tools.ts — the file's shape changed and this guard is no longer reading it. Fix the parser.`,
    );
  }
}

/* ── 3. No tool writes a school's records ────────────────────────────────── */

if (tools) {
  /*
    `.insert(`, `.update(`, `.delete(` and `.upsert(` are all forbidden in the
    tool file. The two writes the assistant is allowed — a note it keeps about
    the person — go through `rememberFact`/`forgetFact` in `memory.ts`, which
    touch `assistant_memories` and nothing else. Keeping the write out of this
    file is what makes the rule checkable at all.
  */
  for (const verb of ['.insert(', '.update(', '.delete(', '.upsert(']) {
    if (tools.includes(verb)) {
      fail(
        'G3 read-only tools',
        `tools.ts contains \`${verb}\`. The assistant does not change a school's records; a write belongs behind a screen with a confirmation, not behind a sentence somebody typed.`,
      );
    }
  }
}

/* ── 4. The route is reachable from the portals ──────────────────────────── */

const middleware = read(MIDDLEWARE);
if (middleware) {
  const list = /const PORTAL_API_PREFIXES = \[([\s\S]*?)\];/.exec(middleware)?.[1] ?? '';
  if (!list.includes("'/api/assistant/chat'")) {
    fail(
      'G4 portal reachability',
      "`/api/assistant/chat` is not in PORTAL_API_PREFIXES. Without it a parent's fetch is answered with a 307 to /parent and the panel receives HTML at 200 — the failure that broke every Download button in both portals.",
    );
  }
}

const route = read(ROUTE);
if (route && !route.includes("runtime = 'nodejs'")) {
  fail(
    'G4 portal reachability',
    "the route does not pin `runtime = 'nodejs'`. It reads cookies and reaches Postgres through them; the edge runtime cannot.",
  );
}

/* ── 5. The learning pass refuses to cache school data ──────────────────── */

const learn = read(LEARN);
if (learn) {
  const sayings = ['NEVER keep', 'looked up', 'goes stale|become|becomes'];
  const missing = sayings.filter((saying) => !new RegExp(saying).test(learn));
  if (missing.length > 0) {
    fail(
      'G5 learning scope',
      'learn.ts no longer tells the extraction pass to refuse looked-up figures. A stored fee balance becomes a confident wrong answer the next day.',
    );
  }
  if (!/KEEP_ABOVE\s*=\s*0\.[5-9]/.test(learn)) {
    fail(
      'G5 learning scope',
      'the confidence floor for keeping a note has dropped below 0.5. A low bar fills a person\'s notes with things they said once.',
    );
  }
}

/* ── 6. The console can actually read the transcript ────────────────────── */

const migration = read(MIGRATION);
if (migration) {
  for (const table of [
    'assistant_threads',
    'assistant_messages',
    'assistant_memories',
    'assistant_feedback',
  ]) {
    const policy = new RegExp(
      `create policy ${table}_read on public\\.${table}[\\s\\S]{0,240}?is_super_admin\\(\\)`,
    );
    if (!policy.test(migration)) {
      fail(
        'G6 console read',
        `${table} has no read policy admitting \`is_super_admin()\`. Operators hold \`school_id = null\`, so without it /master/assistant renders an empty list in every tenant and nobody can diagnose a wrong answer.`,
      );
    }
  }

  if (!migration.includes('security_invoker = true')) {
    fail(
      'G6 console read',
      '`vw_assistant_usage` is not declared `security_invoker`. A definer view over these tables would publish every school\'s transcript to anybody granted the view.',
    );
  }
}

/* ── Self-test ───────────────────────────────────────────────────────────── */

if (process.argv.includes('--self-test')) {
  const broken = "import { createAdminClient } from '@/lib/supabase/server';";
  const caught = PRIVILEGED.some((needle) => broken.includes(needle));

  if (!caught) {
    console.error('✗ ci:assistant self-test failed: rule 1 no longer catches createAdminClient.');
    process.exit(1);
  }
  console.log('  ✓ self-test: rule 1 still catches a privileged client.\n');
}

/* ── Verdict ─────────────────────────────────────────────────────────────── */

if (failures.length > 0) {
  console.error('\n✗ ci:assistant\n');
  for (const line of failures) console.error(`  • ${line}\n`);
  process.exit(1);
}

console.log('✓ ci:assistant — the assistant reads only what the asker can, through their own session.');
