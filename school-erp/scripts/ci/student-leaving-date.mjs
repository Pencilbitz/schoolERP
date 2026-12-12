/**
 * G-leave — a leaving date that actually leaves.
 *
 * 0257 made `students.inactive_from` an instruction rather than a note: a date
 * already past takes the child off the roll, a date still to come schedules it
 * for the morning after, and a nightly sweep applies whatever has fallen due.
 *
 * The migration self-verifies its catalogue — the function exists, the index
 * exists, the trigger mentions the date — and none of that is the thing that
 * can be wrong. What can be wrong is the boundary:
 *
 *   the day before   — off the roll
 *   the last day     — STILL ON IT, because they attended it
 *   the day after    — off the roll
 *   promoted rows    — never touched, whatever their date says
 *   a missed night   — caught up, not skipped
 *
 * Off by one in either direction and a school either loses a day of a child's
 * attendance or keeps a leaver on its register. Only a real UPDATE against real
 * rows can tell you which side of the line the code landed on.
 *
 * ── Why this leaves nothing behind ─────────────────────────────────────────
 * Same trick as G13: the whole fixture is built inside one transaction that
 * ends in `raise exception`, so Postgres rolls back school, students, exits and
 * all. That is what makes it safe to run against the live database — including
 * the sweep itself, which is deliberately not scoped to one school.
 *
 *   node scripts/ci/student-leaving-date.mjs
 *
 * Exits non-zero unless the database answers with the pass sentinel.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const SQL = readFileSync(new URL('./student-leaving-date.sql', import.meta.url), 'utf8');

const ASSERTIONS = [
  'a last day already past takes the student off the roll',
  'the last day itself does not — they attended it',
  'nor does a last day still to come',
  'a promoted record is never rewritten',
  'running the sweep twice changes nothing new',
  'a missed night is caught up, not skipped',
  'a TC issued early schedules rather than applies',
  'and that schedule is picked up once the day passes',
  'a TC for a date already past applies at once',
  'a TC-issued student has a recorded reason',
  'coming back clears the leaving date',
];

console.log('G-leave — the leaving date decides the day\n');

let output = '';
try {
  output = execFileSync('npx', ['supabase', 'db', 'query', '--linked', SQL], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
} catch (error) {
  // The pass sentinel IS an exception — that is how the transaction is undone.
  output = `${error.stdout ?? ''}${error.stderr ?? ''}`;
}

const passed = output.match(/G-LEAVE PASS ([0-9AB]*)/)?.[1] ?? '';

// Markers run 1-9 then A, B — one character each, so a partial pass says
// exactly which assertion stopped it.
const MARKERS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'A', 'B'];

for (const [index, label] of ASSERTIONS.entries()) {
  console.log(`  ${passed.includes(MARKERS[index]) ? '✓' : '✗'} ${label}`);
}

if (passed.length === ASSERTIONS.length) {
  console.log('\nG-leave PASS — and the database is untouched.');
  process.exit(0);
}

console.log('\nG-leave FAIL');
console.log(output.trim().slice(-1500));
process.exit(1);
