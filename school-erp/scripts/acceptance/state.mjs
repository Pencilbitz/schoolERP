/** Where the stages hand work to each other, and where findings accumulate. */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const STATE_PATH = fileURLToPath(new URL('./.run-state.json', import.meta.url));
export const FINDINGS_PATH = fileURLToPath(new URL('./.findings.json', import.meta.url));

export function saveState(state) {
  writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
}

export function loadState() {
  if (!existsSync(STATE_PATH)) throw new Error(`No run state at ${STATE_PATH} — run 01-provision.mjs first.`);
  return JSON.parse(readFileSync(STATE_PATH, 'utf8'));
}

/**
 * Findings live OUTSIDE the state file on purpose.
 *
 * A stage rewrites the state it was handed; findings must survive that, or the
 * only ones in the report are the last stage's. They are keyed by stage so a
 * re-run of one stage replaces its own and leaves the rest alone.
 */
export function readFindings() {
  if (!existsSync(FINDINGS_PATH)) return { stages: {} };
  return JSON.parse(readFileSync(FINDINGS_PATH, 'utf8'));
}

export function recordFindings(stage, report) {
  const all = readFindings();
  all.stages[stage] = {
    findings: report.findings,
    metrics: report.metrics,
    at: new Date().toISOString(),
  };
  writeFileSync(FINDINGS_PATH, JSON.stringify(all, null, 2));
}

export function allFindings() {
  const all = readFindings();
  return Object.entries(all.stages).flatMap(([stage, block]) =>
    block.findings.map((f) => ({ ...f, stage: f.stage ?? stage })),
  );
}
