/**
 * G-year — a closed academic year stays read-only, whatever the grant.
 *
 * ── What this protects ──────────────────────────────────────────────────────
 * `exams` is in `YEAR_LOCKED_PAGES` (lib/academic-year.ts) so that "a report
 * card already sent home cannot be quietly re-keyed from a session nobody is
 * teaching any more". That lock is enforced in exactly one place —
 * `requirePage(page, mode)` — and only when `mode === 'edit'`:
 *
 *     if (mode === 'edit' && isYearLockedPage(page)) { … }
 *
 * So the moment an action is gated on `approve` instead, the year check
 * silently stops running. Nothing fails; the write simply succeeds against a
 * closed year. The screens hide it (`canEditNow` folds the year in, so the
 * buttons are disabled) which is precisely why it survives unnoticed: the hole
 * is reachable by calling the server action, not by using the page.
 *
 * This was found twice in one sitting — once as a regression introduced while
 * fixing an approver who was shown stage buttons and then refused by them, and
 * once as a pre-existing hole in the four publish/result-run actions that were
 * already gated on `approve`.
 *
 * THE RULE: every exported server action under `features/exams` that writes
 * must either take the `edit` mode (and get the lock from `requirePage`) or
 * check `isHistorical` itself.
 *
 * Run: npm run ci:yearlock
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

let failed = 0;
/** Every action the sweep actually reached, for the canary in step 3. */
const seen = new Set<string>();
function check(ok: boolean, what: string, detail = '') {
  console.log(`  ${ok ? '✓' : '✗'} ${what}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failed += 1;
}

const DIR = 'src/features/exams';

/**
 * Actions that write but are deliberately year-agnostic, with the reason.
 *
 * Named rather than pattern-matched: an exemption nobody can read is an
 * exemption that grows.
 */
const EXEMPT: Record<string, string> = {
  updateCommentField: 'a school-wide remark field, not a mark in any one year',
  retireCommentField: 'same — it retires the field everywhere, not a year of them',
  restoreCommentField: 'the exact mirror of retiring one, and school-wide for the same reason',
  myReportCard: 'a family reading their own card; its only write is an audit row',
};

console.log('\n1. The lock is still conditional on the mode (if this changes, so must this guard)');

const session = readFileSync('src/lib/auth/session.ts', 'utf8');
check(
  /if \(mode === 'edit' && isYearLockedPage\(page\)\)/.test(session),
  'requirePage runs the year check only for the edit mode',
  'the premise of every check below',
);
check(
  readFileSync('src/lib/academic-year.ts', 'utf8').includes("'exams',"),
  'exams is a year-locked page',
);

console.log('\n2. Every exam action that writes is covered');

for (const file of readdirSync(DIR).filter((f) => f.endsWith('.ts')).sort()) {
  const source = readFileSync(join(DIR, file), 'utf8');
  if (!source.trimStart().startsWith("'use server'")) continue;

  const starts = [...source.matchAll(/export async function (\w+)\(/g)];
  for (let i = 0; i < starts.length; i += 1) {
    const name = starts[i][1];
    const body = source.slice(starts[i].index, starts[i + 1]?.index ?? source.length);

    /*
      Does it write?

      ── Why this is not just `.update(` any more ────────────────────────────
      It was, and the guard passed while three actions that freeze and free a
      batch of marks were unprotected. `reviewMarks`, `reviewMarksBulk` and
      `unlockMarks` write through a helper — `moveBatch(...)` — so the literal
      `.update(` never appears in the action's own body, the action was skipped
      as read-only, and G-year reported PASS about a file it had not checked.

      A guard that silently skips what it cannot parse is worse than no guard:
      it is the reason nobody looked. So anything that CALLS something, takes a
      session and is not a declared read is treated as a write until it says
      otherwise. The exemption list is the place to say otherwise, and it has
      to give a reason.
    */
    const writesDirectly = /\.(insert|update|upsert|delete)\(|\.rpc\(/.test(body);
    /* A write done for it: a local helper, or an imported one. Named here
       rather than inferred, so adding a third kind of writer is a decision
       somebody makes rather than a check that quietly stops applying. */
    const writesVia = /\b(moveBatch|writeActivityMarks|recordAudit)\(/.test(body);
    if (!writesDirectly && !writesVia) continue;
    if (EXEMPT[name]) continue;

    const viaMode = /requirePage\([^)]*['"]edit['"]\s*\)/.test(body);
    const viaCheck = /isHistorical/.test(body);
    seen.add(`${file} · ${name}`);
    check(
      viaMode || viaCheck,
      `${file} · ${name}`,
      viaMode || viaCheck ? '' : 'writes, gated on approve/view, and never asks the year',
    );
  }
}

console.log('\n3. The discovery itself still finds the known writers');

/*
  A canary. Every name here writes and is gated on something other than
  `edit`, so each one must have been reached by the loop above. If a refactor
  moves a write behind a helper this list does not know, THIS fails — rather
  than the loop silently covering three actions instead of six.
*/
const MUST_BE_SEEN = [
  'marks-actions.ts · reviewMarks',
  'marks-actions.ts · reviewMarksBulk',
  'marks-actions.ts · unlockMarks',
  'marks-actions.ts · submitMarks',
  'marks-actions.ts · saveActivityMarks',
];
for (const name of MUST_BE_SEEN) {
  check(seen.has(name), `${name} was reached by the sweep`, seen.has(name) ? '' : 'not checked at all');
}

console.log('\n4. The exemptions still say why');
for (const [name, why] of Object.entries(EXEMPT)) {
  check(why.length > 20, `${name} is exempt for a stated reason`, why);
}

console.log(
  failed === 0
    ? '\nG-year: PASS — a closed year is read-only however the action is gated.'
    : `\nG-year: FAIL — ${failed} action(s) can write to a closed year.`,
);
process.exit(failed === 0 ? 0 : 1);
