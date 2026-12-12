/**
 * G-formula — the entry grid and the database agree about a custom formula.
 *
 * ── What this protects ──────────────────────────────────────────────────────
 * A subject whose `calc_method` is `custom` is totalled TWICE: by
 * `exam_eval_formula` in Postgres, which decides what is stored and printed,
 * and by `evalFormula` in `features/exams/formula.ts`, which decides what the
 * teacher watches appear as they key. The second exists because the column
 * updates on every keystroke, before anything is saved — a server round trip
 * per cell would be slow and, worse, would show what is on FILE rather than
 * what is on SCREEN.
 *
 * Two implementations of one rule drift. When these two drift, a teacher keys a
 * class against a number that is not the number the report card will carry, and
 * nothing anywhere reports it.
 *
 * Every formula below is evaluated through both and the answers compared.
 *
 * Run: npm run ci:formula
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

import { FormulaError, customSubjectTotal, evalFormula } from '@/features/exams/formula';

const env = Object.fromEntries(
  readFileSync('.env.local', 'utf8')
    .split('\n')
    .filter((line) => line.includes('=') && !line.trim().startsWith('#'))
    .map((line) => {
      const at = line.indexOf('=');
      return [line.slice(0, at).trim(), line.slice(at + 1).trim().replace(/^['"]|['"]$/g, '')];
    }),
) as Record<string, string>;

const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

let failed = 0;
function check(ok: boolean, what: string, detail = '') {
  console.log(`  ${ok ? '✓' : '✗'} ${what}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failed += 1;
}

const VARS = { a1: 72, a2: 18, a3: 0, m1: 80, m2: 20, m3: 10 };

/** Formulas a school might plausibly write, and the shapes that break parsers. */
const CASES = [
  'a1 + a2',
  'a1 * 0.6 + a2 * 0.4',
  '(a1 + a2) / 2',
  'a1 / m1 * 100',
  '-a1 + a2',
  'a1 - -a2',
  '((a1))',
  'a1*m2/m1 + a2',
  '100 - a3',
  'a1 + a2 * 2 - a3 / 2',
  'a3 / a3',
  '2.5 * a2',
];

console.log('\n1. The same answer from both evaluators');

for (const formula of CASES) {
  const { data, error } = await sb.rpc('exam_eval_formula', { p_formula: formula, p_vars: VARS });
  if (error) {
    check(false, `${formula} — the database refused it`, error.message);
    continue;
  }

  let mine: number | null;
  try {
    mine = evalFormula(formula, VARS);
  } catch (problem) {
    check(false, `${formula} — the grid refused it`, String(problem));
    continue;
  }

  const theirs = data === null ? null : Number(data);
  const same =
    (mine === null && theirs === null) ||
    (mine !== null && theirs !== null && Math.abs(mine - theirs) < 1e-9);

  check(same, `${formula} = ${theirs === null ? 'no answer' : theirs}`, same ? '' : `grid said ${mine}`);
}

console.log('\n2. The same refusals');

/* A formula the grid accepts and the engine refuses would be the worst of the
   two: a column of numbers on screen and nothing on the card. */
for (const formula of ['a1 +', '(a1 + a2', 'a1 + a2)', 'a9 + 1', 'a1 ^ 2', '']) {
  const { error } = await sb.rpc('exam_eval_formula', { p_formula: formula, p_vars: VARS });
  let gridRefused = false;
  try {
    evalFormula(formula, VARS);
  } catch (problem) {
    gridRefused = problem instanceof FormulaError;
  }
  check(
    Boolean(error) === gridRefused,
    `“${formula || '(empty)'}” is refused by both`,
    Boolean(error) === gridRefused ? '' : `db ${error ? 'refused' : 'accepted'}, grid ${gridRefused ? 'refused' : 'accepted'}`,
  );
}

console.log('\n3. The three rules the engine applies around the evaluation');

check(
  customSubjectTotal({
    formula: 'a1 + a2',
    outOf: 100,
    components: [
      { serialNo: 1, value: 72, weight: 80, keyed: true },
      { serialNo: 2, value: 18, weight: 20, keyed: true },
    ],
  }) === 90,
  'a fully keyed child gets the formula’s answer',
);

check(
  customSubjectTotal({
    formula: 'a1 + a2',
    outOf: 100,
    components: [
      { serialNo: 1, value: 72, weight: 80, keyed: true },
      { serialNo: 2, value: null, weight: 20, keyed: false },
    ],
  }) === null,
  'one unkeyed component means no answer, not a partial one',
);

check(
  customSubjectTotal({
    formula: 'a1 * 10',
    outOf: 100,
    components: [{ serialNo: 1, value: 72, weight: 80, keyed: true }],
  }) === 100,
  'an answer above the declared range is clamped to it',
);

check(
  customSubjectTotal({
    formula: '0 - a1',
    outOf: 100,
    components: [{ serialNo: 1, value: 72, weight: 80, keyed: true }],
  }) === 0,
  'and a negative one is clamped to nought',
);

check(
  customSubjectTotal({
    formula: 'a1 +',
    outOf: 100,
    components: [{ serialNo: 1, value: 72, weight: 80, keyed: true }],
  }) === null,
  'a formula the engine would refuse previews nothing rather than a guess',
);

console.log(
  failed === 0
    ? '\nG-formula: PASS — the grid and the engine agree.'
    : `\nG-formula: FAIL — ${failed} disagreement(s).`,
);
process.exit(failed === 0 ? 0 : 1);
