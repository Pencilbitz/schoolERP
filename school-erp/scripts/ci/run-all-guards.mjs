/**
 * Every guard, and a summary — rather than a chain that stops at the first red.
 *
 * `npm run ci` is `lint && tsc && <45 guards>`, joined with `&&`. Two
 * consequences, both of which hid information rather than surfacing it:
 *
 *   1. lint fails on pre-existing errors, so NO guard ran at all. Not one. The
 *      45 gates the project built for itself had never executed in a single
 *      command.
 *   2. Even past lint, the first red guard stops the other 44. A chain reports
 *      "something is wrong"; it cannot report WHAT, or how much is right.
 *
 * This runs all of them, always, and prints a summary. It exits non-zero if any
 * failed, so it is still usable as a gate — but a developer reading the output
 * learns "38 of 45 pass, and here are the 7" instead of "ci failed".
 *
 *   node scripts/ci/run-all-guards.mjs            every guard in package.json
 *   node scripts/ci/run-all-guards.mjs --quick    skip the slow ones
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

/*
 * Taken from the `ci` chain rather than from every `ci:*` key, so this stays in
 * step with what the project considers its gate. `ci:smoke` is deliberately not
 * in that chain — it needs a running server and takes ten minutes.
 */
const guards = pkg.scripts.ci
  .split('&&')
  .map((step) => step.trim().replace(/^npm run /, ''))
  .filter((step) => step.startsWith('ci:'));

/*
 * Guards that reach the network or the database. Each reads `CI_ENV_FILE`
 * (default `.env.local`) through `db-env.mjs`; the ones that write fixtures
 * refuse the production project. `--quick` is the offline set.
 */
const SLOW = new Set([
  'ci:contract', 'ci:scope', 'ci:counter', 'ci:leaving', 'ci:migrations', 'ci:rollups',
  'ci:accounts', 'ci:numbering', 'ci:series', 'ci:parent', 'ci:exams', 'ci:senders',
]);

const quick = process.argv.includes('--quick');
const run = quick ? guards.filter((g) => !SLOW.has(g)) : guards;

console.log(`\nRunning ${run.length} guard(s)${quick ? ' (--quick: network guards skipped)' : ''}\n`);

const failed = [];
for (const guard of run) {
  process.stdout.write(`  ${guard.padEnd(22)}`);
  const started = Date.now();
  /*
   * On Windows `npm` is `npm.cmd`, which only a shell can resolve. One command
   * string rather than args + `shell: true`, which Node 24 deprecates (DEP0190);
   * the guard names come from package.json, not from input.
   */
  const result =
    process.platform === 'win32'
      ? spawnSync(`npm run ${guard}`, { encoding: 'utf8', shell: true })
      : spawnSync('npm', ['run', guard], { encoding: 'utf8' });
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  const ok = result.status === 0;
  if (!ok) failed.push({ guard, output: `${result.stdout ?? ''}${result.stderr ?? ''}` });
  console.log(`${ok ? 'pass' : 'FAIL'}  ${secs}s`);
}

console.log(`\n  ${run.length - failed.length} of ${run.length} pass\n`);

for (const { guard, output } of failed) {
  /* The guards print their own reasons; surface just those lines. */
  const reasons = output
    .split('\n')
    .filter((line) => /✗|FAIL —|disagree/.test(line))
    .slice(0, 4);
  console.log(`  ${guard}`);
  for (const line of reasons) console.log(`      ${line.trim()}`);
  if (!reasons.length) console.log('      (no reason printed — see the guard’s own output)');
}

if (failed.length) {
  console.log(`\n${failed.length} guard(s) failed.\n`);
  process.exit(1);
}
console.log('Every guard passed.\n');
