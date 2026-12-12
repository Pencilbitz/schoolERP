// scripts/scan-unbounded.mjs  —  node scripts/scan-unbounded.mjs [--files <substr>] [--all]
//
// The 1,000-row ceiling. PostgREST answers with at most `db_max_rows` rows —
// 1,000 on this project — and it does not say so. No error, no warning, no flag
// on the response. A truncated read looks exactly like a complete one.
//
//     content-range: 0-999/8000        measured on the load school, 2026-09-17
//
// This finds `.select()` calls with no `.limit()`, `.range()`, `.single()`,
// `.maybeSingle()` and no `count`, and ranks them by how dangerous they are.
//
// ── The ranking, and why it is not the count ───────────────────────────────
// A truncated read feeding a LIST shows a short list: bad, and visible. A
// truncated read feeding a reduce, a tally, a percentage or a recipient list
// produces a number that is confidently, invisibly wrong. So the classes are:
//
//   MULTIPLIES  the row count is students × something — marks per activity,
//               receipts × lines, guardians × children. A class of 300 with
//               15 activities is 4,500 rows, of which 1,000 arrive. Worst.
//   PER-STUDENT one row per student (or parent, or attendance day). Reaches
//               the ceiling at a school of any size.
//   CATALOGUE   keyed by the school's own configuration — fee heads, classes,
//               subjects, templates. A few dozen rows. Cannot reach 1,000 and
//               should be LEFT ALONE; paging it costs a round trip for nothing.
//
// The scanner cannot see a factory defined above the `selectAll` that consumes
// it, so a file it still flags may already be finished. Verify with grep before
// believing a count — that is how `audience.ts` was signed off.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const showAll = args.includes('--all');
const filterAt = args.indexOf('--files');
const filter = filterAt === -1 ? null : args[filterAt + 1];

/** Tables whose row count grows with the roster. One row per student or parent. */
const PER_STUDENT = [
  'students', 'guardians', 'student_guardians', 'profiles', 'attendance',
  'student_attendance', 'staff_attendance', 'fee_student_ledgers', 'fee_receipts',
  'fee_allocations', 'fee_dues', 'student_fee_heads', 'admissions', 'applicants',
  'device_tokens', 'message_log', 'message_outbox', 'message_deliveries',
  'transport_assignments', 'library_issues', 'student_leave_requests', 'discipline_incidents',
  'exam_results', 'student_wallets', 'wallet_entries',
];

/**
 * Tables that grow with the STAFF register, not the roll.
 *
 * Kept apart because the ceiling is a different distance away: a school with
 * eight thousand children has perhaps three hundred staff, so a read bounded by
 * headcount is nowhere near 1,000 and paging it buys nothing. `leave_requests`
 * sat in the list above and cost a full triage pass of four sites before
 * `LeaveRequestRow.staff_id` settled it — the STUDENT table is
 * `student_leave_requests`, which is the one that belongs up there.
 */
const PER_STAFF = ['leave_requests', 'leave_balances', 'staff', 'staff_documents'];

/** Tables that are one row per student PER SOMETHING. The multiplication is the danger. */
const MULTIPLIES = [
  'exam_marks', 'exam_activity_marks', 'fee_receipt_lines', 'fee_allocation_lines',
  'fee_student_installments', 'student_fee_installments', 'attendance_marks',
  'report_card_marks', 'result_run_rows', 'message_recipients',
];

const roots = ['src/features', 'src/app', 'src/lib'];
const files = [];
const walk = (d) => {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(p) && files.push(p);
  }
};
roots.forEach(walk);

/** The chained call that follows a .select( — read to the end of the statement. */
const bounded = /\.(limit|range|single|maybeSingle|csv)\s*\(/;
const counted = /count\s*:\s*['"](exact|planned|estimated)['"]/;

const hits = [];
for (const f of files) {
  if (filter && !f.includes(filter)) continue;
  const src = readFileSync(f, 'utf8');
  const lines = src.split('\n');
  lines.forEach((ln, i) => {
    if (!/\.select\s*\(/.test(ln)) return;
    // the statement runs to the first line ending in ; or ) at depth 0 — take a
    // generous window instead, because the chain is formatted one call per line.
    /*
     * Forty lines, not twelve.
     *
     * The statement still ends at the first `;` — that is what keeps this from
     * borrowing a `.limit()` off the NEXT query and calling an unbounded read
     * safe. But a single chained statement in this codebase routinely runs
     * past twelve lines, because the chain carries comments:
     *
     *     .select(columns)
     *     .eq('school_id', …)
     *     .neq('id', fromStudentId)
     *     /* six lines on why active-only *\/
     *     .eq('status', 'active')
     *     .or(`first_name.ilike.…`)
     *     .order('first_name', { nullsFirst: false })
     *     .limit(10)                      <- thirteen lines out, and missed
     *
     * That one cost three separate investigations of code that was already
     * bounded. Widening the window cannot hide a real one: `;` still wins.
     */
    const window = lines.slice(i, i + 40).join('\n');
    const stop = window.search(/;\s*(\n|$)/);
    const statement = stop === -1 ? window : window.slice(0, stop);
    if (bounded.test(statement) || counted.test(statement)) return;
    /*
     * Is this read already inside a paged reader?
     *
     * The window is wide because a `selectAll<{ … }>(` call with an explicit row
     * type puts a dozen lines of type between itself and the `.select(` it
     * wraps. At six lines this missed every fix that named its columns — and a
     * scanner that reports fixed code as broken sends the next session to
     * re-read work already done.
     */
    if (/selectAll(In|Built)?\s*[(<]/.test(lines.slice(Math.max(0, i - 30), i + 1).join('\n'))) return;

    /*
     * …and FORWARD, for the builder style this codebase uses in its reports:
     *
     *     let query = supabase.from('students').select(…);
     *     query = withListFilter(query, …);        <- several of these
     *     const rows = await selectAllBuilt(query);
     *
     * The paging marker comes AFTER the `.select(`, sometimes a dozen lines
     * after. Looking only backwards reported `students/reports/queries.ts` as
     * thirteen unbounded reads when every one of them was already paged — which
     * is phantom work, and the third time a scan in this repo has invented some.
     */
    if (/selectAll(In|Built)?\s*[(<]/.test(lines.slice(i, i + 30).join('\n'))) return;

    /*
     * …and for a hand-rolled pager, which several modules have.
     *
     *     readPaged<TodayRow>((from, to) => {
     *       let query = supabase.from('attendance').select(…).order('student_id');
     *       return query.range(from, to);          <- past the `;` above
     *     }, 4)
     *
     * The statement window stops at the first `;`, which in a builder lands
     * BEFORE the `.range()`. Four reads in `attendance/dashboard-analytics.ts`
     * were reported unbounded for that reason alone.
     */
    if (/readPaged\s*[(<]|\.range\(\s*from/.test(lines.slice(i, i + 30).join('\n'))) return;

    const from = /\.from\s*\(\s*['"]([a-z_]+)['"]/.exec(
      lines.slice(Math.max(0, i - 4), i + 2).join('\n'),
    );
    const table = from ? from[1] : '?';
    const klass = MULTIPLIES.includes(table) ? 'MULTIPLIES'
      : PER_STUDENT.includes(table) ? 'PER-STUDENT'
      : PER_STAFF.includes(table) ? 'per-staff'
      : 'catalogue';
    hits.push({ f, line: i + 1, table, klass });
  });
}

const rank = { MULTIPLIES: 0, 'PER-STUDENT': 1, 'per-staff': 2, catalogue: 3 };
hits.sort((a, b) => rank[a.klass] - rank[b.klass] || a.f.localeCompare(b.f) || a.line - b.line);

const counts = { MULTIPLIES: 0, 'PER-STUDENT': 0, 'per-staff': 0, catalogue: 0 };
for (const h of hits) counts[h.klass] += 1;

console.log(`unbounded .select() statements: ${hits.length} across ${new Set(hits.map((h) => h.f)).size} files`);
console.log(`  MULTIPLIES  ${String(counts.MULTIPLIES).padStart(4)}   <- silently wrong numbers, take these first`);
console.log(`  PER-STUDENT ${String(counts['PER-STUDENT']).padStart(4)}   <- truncates at any school over 1,000`);
console.log(`  per-staff   ${String(counts['per-staff']).padStart(4)}   <- bounded by headcount, not the roll; far from the ceiling`);
console.log(`  catalogue   ${String(counts.catalogue).padStart(4)}   <- cannot reach the ceiling; leave alone`);

const shown = showAll ? hits : hits.filter((h) => h.klass !== 'catalogue' && h.klass !== 'per-staff');
console.log('');
for (const h of shown) console.log(`  ${h.klass.padEnd(11)} ${h.f}:${h.line}  ${h.table}`);

const byFile = new Map();
for (const h of hits) if (h.klass === 'MULTIPLIES' || h.klass === 'PER-STUDENT') byFile.set(h.f, (byFile.get(h.f) ?? 0) + 1);
console.log('\nworst files (excluding catalogue reads):');
for (const [f, n] of [...byFile].sort((a, b) => b[1] - a[1]).slice(0, 15)) {
  console.log(`  ${String(n).padStart(3)}  ${f}`);
}
