/**
 * G4 — audit coverage.
 *
 * ADR-I8 says every mutation goes through one audited wrapper. That is a
 * property nothing enforces on its own: an author who forgets simply produces a
 * change with no trail, and nothing fails. This measures the gap.
 *
 * Three reports:
 *
 *   1. Registered events nothing emits — either dead entries or a broken write
 *      path, and you cannot tell which from the trail alone (M16 §17).
 *   2. Mutating server actions with no audit — the coverage gap.
 *   3. Direct `recordAudit()` calls outside the wrapper — ADR-I8 says features
 *      do not write to the trail themselves.
 *
 *   node scripts/ci/audit-coverage.mjs [--strict]
 *
 * Without `--strict` this reports and exits 0: the wrapper landed in I-1 and
 * adoption is I-2 work, so failing the build today would mean shipping a red
 * guard nobody can turn green. `--strict` is turned on at the end of I-2, and
 * the number below is the thing that has to reach zero first.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const STRICT = process.argv.includes('--strict');
const ROOT = new URL('../../', import.meta.url).pathname;
const SRC = join(ROOT, 'src');

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

const files = walk(SRC);

/* ---- 1. Registered events, and which are emitted ------------------------- */

const registry = readFileSync(join(SRC, 'lib/audit/registry.ts'), 'utf8');
const registered = [...registry.matchAll(/^\s*'([a-z_]+\.[a-z_]+)':\s*\{/gm)].map((m) => m[1]);

const emitted = new Set();
for (const file of files) {
  if (file.endsWith('registry.ts')) continue;
  const src = readFileSync(file, 'utf8');
  for (const key of registered) {
    if (src.includes(`'${key}'`)) emitted.add(key);
  }
}

const unemitted = registered.filter((k) => !emitted.has(k));

/* ---- 2. Mutating server actions without an audit ------------------------- */

const gaps = [];
let audited = 0;
let mutating = 0;

for (const file of files) {
  const src = readFileSync(file, 'utf8');
  const head = src.split('\n').slice(0, 3).join('\n');
  if (!/^\s*['"]use server['"]/m.test(head)) continue;

  // `auditedBatch` is the same contract for an act touching many records at
  // once: it writes one trail row per entity rather than one per call.
  const usesWrapper = src.includes('auditedAction') || src.includes('auditedBatch');
  const usesRecordAudit = src.includes('recordAudit');

  // Every exported async function in a 'use server' module is a server action.
  // A mutation is one that writes: it guards with `edit`, revalidates, or goes
  // through the CRUD factory.
  const actions = [...src.matchAll(/^export async function (\w+)/gm)].map((m) => m[1]);
  const writes =
    /revalidatePath|createCrudActions|guardedAction|\.insert\(|\.update\(|\.delete\(|\.upsert\(/.test(src);

  if (!writes || actions.length === 0) continue;

  mutating += actions.length;
  if (usesWrapper || usesRecordAudit) {
    audited += actions.length;
  } else {
    gaps.push({ file: relative(ROOT, file), actions });
  }
}

/* ---- 3. Direct trail writes outside the wrapper -------------------------- */

const directWrites = files
  .filter((f) => {
    if (/lib\/audit(\/|\.ts)/.test(f)) return false;
    return readFileSync(f, 'utf8').includes('recordAudit(');
  })
  .map((f) => relative(ROOT, f));

/* -------------------------------------------------------------------------- */

const pct = mutating ? Math.round((audited / mutating) * 100) : 100;

console.log(
  `G4 — audit coverage · ${registered.length} registered events · ` +
    `${audited}/${mutating} mutating actions audited (${pct}%)\n`,
);

if (unemitted.length) {
  console.log(`Registered but never emitted (${unemitted.length}):`);
  console.log('  ' + unemitted.join('\n  ') + '\n');
}

if (gaps.length) {
  console.log(`Mutating modules with no audit (${gaps.length}):`);
  for (const g of gaps) {
    console.log(`  ${g.file}`);
    console.log(`      ${g.actions.length} action(s): ${g.actions.slice(0, 6).join(', ')}${g.actions.length > 6 ? ', …' : ''}`);
  }
  console.log('');
}

if (directWrites.length) {
  console.log(`Writing to the trail outside the wrapper — ADR-I8 (${directWrites.length}):`);
  console.log('  ' + directWrites.join('\n  ') + '\n');
}

const clean = unemitted.length === 0 && gaps.length === 0 && directWrites.length === 0;

if (clean) {
  console.log('G4: PASS — every mutation is audited and every event is emitted.\n');
  process.exit(0);
}

if (STRICT) {
  console.log('G4: FAIL — run without --strict to see this as a report.\n');
  process.exit(1);
}

console.log(
  'G4: REPORT (not enforcing) — the wrapper shipped in I-1; adoption is I-2.\n' +
    'Turn on --strict once the gap above is zero.\n',
);
process.exit(0);
