/**
 * Runs every stage in this folder, in order, against one tenant.
 *
 *   node scripts/seed-running-school/run-all.mjs            # DEMOSCH01
 *   SCHOOL=DEMOSCH02 node scripts/seed-running-school/run-all.mjs
 *
 * Each stage skips what it has already seeded, so this is safe to re-run after
 * a failure: it picks up where the last run stopped.
 */
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const stages = readdirSync(here)
  .filter((f) => /^\d{2}-.+\.mjs$/.test(f))
  .sort();

for (const stage of stages) {
  console.log(`\n════ ${stage} ════`);
  const started = Date.now();
  const run = spawnSync(process.execPath, [`${here}${stage}`], { stdio: 'inherit', env: process.env });
  if (run.status !== 0) {
    console.error(`\n✗ ${stage} failed (exit ${run.status}) — fix it and re-run; finished stages will be skipped.`);
    process.exit(run.status ?? 1);
  }
  console.log(`✓ ${stage} in ${((Date.now() - started) / 1000).toFixed(0)}s`);
}
