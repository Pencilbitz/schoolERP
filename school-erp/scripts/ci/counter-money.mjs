/**
 * G13 — the counter's money rules, checked in the database.
 *
 * G7 checks the fee module's arithmetic by calling pure functions. The rules
 * added for the counter screen are not arithmetic: they are invariants the
 * database enforces, and no amount of unit testing can tell you whether the
 * constraint is actually there.
 *
 *   a fine is not fee          — it rides on the receipt, settles no instalment
 *   allocation cannot exceed   — and "exceed" now has to count the fine
 *   paid means paid            — a challan cannot be settled without a receipt
 *   one receipt, one challan   — or the register overstates what came in
 *   cancelling reverses        — the demand reopens when the money goes back out
 *
 * ── Why this leaves nothing behind ─────────────────────────────────────────
 * Everything runs inside one transaction that ends in `raise exception`, so
 * Postgres rolls the whole fixture back — school, student, receipts and all.
 *
 * That is not a stylistic choice. `guard_receipt_delete` refuses every hard
 * delete of a receipt with no exception for cascades, so a school that has
 * taken a single payment can never be removed. G12 learned that the hard way
 * and left two probe schools in the database that cannot be cleaned up. A
 * guard that has to be tidied up after is a guard nobody runs.
 *
 *   node scripts/ci/counter-money.mjs
 *
 * Exits non-zero unless the database answers with the pass sentinel.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const SQL = readFileSync(new URL('./counter-money.sql', import.meta.url), 'utf8');

const ASSERTIONS = [
  'a receipt carries fee and fine apart',
  'the over-allocation guard counts the fine',
  'an allocation of nothing is refused',
  'a challan cannot be paid without a receipt',
  'one receipt cannot settle two challans',
  'cancelling the receipt reopens the demand',
  'a wallet pays a fee only when it is holding the money (0281)',
  'a receipt cannot be refunded for more than it collected',
  'a refused refund releases its claim',
  'a cancelled receipt cannot also be refunded',
  'a refund voucher is numbered, and not as a receipt',
];

console.log('G13 — counter money rules\n');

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

const passed = output.match(/G13 PASS ([0-9AB]*)/)?.[1] ?? '';

// Markers run 1-9 then A, B — one character each, so a partial pass says
// exactly which assertion stopped it.
const MARKERS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'A', 'B'];

for (const [index, label] of ASSERTIONS.entries()) {
  const done = passed.includes(MARKERS[index]);
  console.log(`  ${done ? '✓' : '✗'} ${label}`);
}

if (passed.length === ASSERTIONS.length) {
  console.log('\nG13 PASS — and the database is untouched.');
  process.exit(0);
}

console.log('\nG13 FAIL');
console.log(output.trim().slice(-1200));
process.exit(1);
