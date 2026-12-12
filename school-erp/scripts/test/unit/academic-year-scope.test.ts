/**
 * Every table that belongs to an academic year must have a rollover decision.
 *
 * ── Why this guard exists ──────────────────────────────────────────────────
 * A school does not roll over as one thing. Three separate mechanisms carry
 * three separate parts of it into the new year —
 *
 *   `copySessionStructure()`     classes, sections, terms     (TypeScript)
 *   `carry_fee_setup_forward()`  heads, categories, numbering (a Postgres RPC)
 *   `promote_students()`         the children                 (a Postgres RPC)
 *
 * — and every other table carrying `academic_session_id` is carried by nothing
 * at all. For most of them that is exactly right: last year's receipts, marks
 * and registers belong to last year and must not be duplicated into this one.
 * For a few it is not, and the difference is invisible until a school opens a
 * new year and finds a screen empty.
 *
 * The failure mode this catches is a silent one: somebody adds a table with an
 * `academic_session_id` column, nobody asks whether it should travel, and the
 * answer becomes "no" by default — discovered by a school in April.
 *
 * So the ledger below is not documentation. It is the list of tables somebody
 * has actually thought about, and the test fails when the schema grows past
 * it. Adding a table here is the moment to decide, and the comment is where
 * the decision is recorded.
 *
 * ── Read from the generated types, not the database ────────────────────────
 * `src/types/database.ts` is generated from the live schema and committed, so
 * this stays a unit test: no network, no credentials, and it fails in CI on
 * the commit that introduces the column rather than on the day a year turns.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** A filesystem path — this repository's checkout has a space in it. */
const DATABASE_TYPES = fileURLToPath(new URL('../../../src/types/database.ts', import.meta.url));

type Decision = 'carried' | 'stays-with-its-year' | 'derived';

/**
 * What happens to each year-scoped table when a school opens a new year.
 *
 *   `carried`             a mechanism copies it forward, and a test below
 *                         names which one.
 *   `stays-with-its-year` it is a RECORD of something that happened, and
 *                         copying it forward would be a falsification.
 *   `derived`             a rollup or a cache; it is rebuilt, not moved.
 */
const LEDGER: Record<string, { decision: Decision; by?: string; note?: string }> = {
  /* ---- structure: copied forward by copySessionStructure() -------------- */
  classes: { decision: 'carried', by: 'copySessionStructure' },
  terms: { decision: 'carried', by: 'copySessionStructure' },

  /* ---- the children: copied forward by promote_students() --------------- */
  students: {
    decision: 'carried',
    by: 'promote_students',
    note: 'One row per child per year. The top class has nothing above it and is left behind on purpose — those children have left.',
  },

  /* ---- fee SETUP: copied forward by carry_fee_setup_forward() (0405) ---- */
  fee_types: { decision: 'carried', by: 'carry_fee_setup_forward' },
  student_fee_categories: { decision: 'carried', by: 'carry_fee_setup_forward' },
  fee_ledgers: { decision: 'carried', by: 'carry_fee_setup_forward' },
  fee_concessions: { decision: 'carried', by: 'carry_fee_setup_forward' },
  fee_fines: { decision: 'carried', by: 'carry_fee_setup_forward' },
  fee_settings: { decision: 'carried', by: 'carry_fee_setup_forward' },
  fee_number_sequences: { decision: 'carried', by: 'carry_fee_setup_forward' },
  fee_type_classes: { decision: 'carried', by: 'carry_fee_setup_forward' },
  fee_category_classes: { decision: 'carried', by: 'carry_fee_setup_forward' },
  fee_schedule_classes: { decision: 'carried', by: 'carry_fee_setup_forward' },
  fee_structures: { decision: 'carried', by: 'carry_fee_setup_forward' },
  fee_schedules: { decision: 'carried', by: 'carry_fee_setup_forward' },
  fee_concession_targets: { decision: 'carried', by: 'carry_fee_setup_forward' },
  fee_fine_targets: { decision: 'carried', by: 'carry_fee_setup_forward' },
  fee_payment_routes: { decision: 'carried', by: 'carry_fee_setup_forward' },

  /* ---- fee setup the carry-forward does NOT reach ---------------------- */
  fee_fine_class_rates: {
    decision: 'stays-with-its-year',
    note:
      'MEASURED 2026-09-25: `carry_fee_setup_forward` copies fee_fines and fee_fine_targets and ' +
      'does NOT copy this, so the per-class rates and exemptions under each fine are left behind. ' +
      'Eight rows on this database across six classes and two fines, two of them exemptions — an ' +
      'exemption that does not carry is a class that starts being fined. Recorded as the current ' +
      'behaviour, not endorsed as the right one.',
  },

  /* ---- the help desk: a stamp for reporting, never a scope (0547) ------- */
  tickets: {
    decision: 'stays-with-its-year',
    note:
      'The stamp is for REPORTING — "last session\'s complaints" — and is deliberately not a ' +
      'filter. An open ticket does not stop being open because the year turned: /helpdesk shows ' +
      'every ticket the reader may see regardless of the session selected in the sidebar, and the ' +
      'module is not `yearScoped` in PRIMARY_NAV for exactly that reason. Nothing is copied ' +
      'forward, because a request that was answered in March is not a request again in June. ' +
      'The one thing that DOES follow a school across the boundary is a queue\'s class scope, ' +
      'which is why ticket_queue_classes stores a class NAME rather than a year-scoped id.',
  },

  /* ---- what was SENT, filed under the year it was sent in (0509) -------- */
  //
  // All four are records of something that happened on a date. A campaign,
  // a delivery attempt, a bell entry, an alert firing — copying any of them
  // into the new year would be inventing a message nobody sent.
  //
  // They gained `academic_session_id` so a school can ask "what did we send
  // last year", which is a question about the past and answers itself from
  // where the rows already are.
  communications: {
    decision: 'stays-with-its-year',
    note: 'A campaign is a record of what was sent, stamped on insert from its own created_at.',
  },
  message_log: {
    decision: 'stays-with-its-year',
    note: 'One row per recipient per attempt. It is the delivery record; there is nothing to carry.',
  },
  notifications: {
    decision: 'stays-with-its-year',
    note: 'The in-app bell. A notification raised last year is not raised again this year.',
  },
  communication_alert_log: {
    decision: 'stays-with-its-year',
    note: 'What an alert did when it fired, including the times it reached nobody.',
  },

  /* ---- setup that is NOT carried, and the consequence of that ----------- */
  class_subjects: {
    decision: 'stays-with-its-year',
    note:
      'MEASURED 2026-09-18: classes and sections are copied into the new year and their subject ' +
      'allocations are not, so the new year opens with every class present and no subject under ' +
      'any of them. Marks cannot be keyed until a human re-maps them. This is recorded as the ' +
      'current behaviour, not endorsed as the right one.',
  },
  term_classes: {
    decision: 'stays-with-its-year',
    note: 'Terms are copied; which classes each term covers is not.',
  },
  timetable_entries: {
    decision: 'stays-with-its-year',
    note: 'A new year starts with an empty timetable, which is defensible — the periods change.',
  },
  holidays: {
    decision: 'stays-with-its-year',
    note:
      'The school calendar does not travel. Gandhi Jayanti and the summer break are re-entered ' +
      'every year by hand.',
  },

  /* ---- records: they belong to the year they happened in ---------------- */
  attendance: { decision: 'stays-with-its-year' },
  exams: { decision: 'stays-with-its-year' },
  exam_graph_configs: { decision: 'stays-with-its-year' },
  exam_result_runs: { decision: 'stays-with-its-year' },
  exam_term_groups: { decision: 'stays-with-its-year' },
  exam_total_methods: { decision: 'stays-with-its-year' },
  fee_receipts: { decision: 'stays-with-its-year' },
  fee_receipt_allocations: { decision: 'stays-with-its-year' },
  fee_refunds: { decision: 'stays-with-its-year' },
  fee_refund_allocations: { decision: 'stays-with-its-year' },
  fee_challans: { decision: 'stays-with-its-year' },
  fee_waivers: { decision: 'stays-with-its-year' },
  fee_adhoc_charges: { decision: 'stays-with-its-year' },
  fee_bounce_charges: { decision: 'stays-with-its-year' },
  student_exits: { decision: 'stays-with-its-year' },
  student_fee_category_changes: { decision: 'stays-with-its-year' },
  student_wallet_entries: { decision: 'stays-with-its-year' },
  student_optional_fees: { decision: 'stays-with-its-year' },
  admission_enquiries: { decision: 'stays-with-its-year' },
  application_fees: { decision: 'stays-with-its-year' },
  application_fee_classes: { decision: 'stays-with-its-year' },
  bulk_upload_runs: { decision: 'stays-with-its-year' },

  /* ---- fee APPROVALS: copied forward by carry_fee_approvals_forward ----- */
  /*
   * Verified against the database rather than assumed: that function is the one
   * and only thing that inserts into all three, and `carry_fee_setup_forward`
   * — already named above for the rest of the fee setup — calls it.
   */
  fee_approval_bands: { decision: 'carried', by: 'carry_fee_approvals_forward' },
  fee_discount_limits: { decision: 'carried', by: 'carry_fee_approvals_forward' },
  fee_discount_limit_members: { decision: 'carried', by: 'carry_fee_approvals_forward' },

  /* ---- transport: copied forward by copyTransportFromYear() (0551) ------ */
  /*
   * 0551 ("a route is run for one year") gave routes and trips a year on
   * purpose: before it, an edit made while preparing next year rewrote the year
   * the school was still teaching, and there was no way to say "next year the
   * Palladam route ends at the new campus" without ending it today.
   *
   * The carry is `copyTransportFromYear` in
   * `src/features/transport/copy-year-actions.ts`, reached from
   * `transport/copy-routes-dialog.tsx`. It copies routes, their stops, their
   * trips and the trips' stop times; carries the bus and driver across as ids
   * because the fleet is not year-scoped; and looks every year-scoped thing up
   * again BY NAME (fee heads, classes, instalments) so a copied id cannot point
   * at last year's row. Riders are deliberately not copied — a `students` row
   * belongs to one year, and copying rides would copy the fares they generate.
   *
   * Worth knowing when auditing this: the carrier is a SERVER ACTION, not a
   * Postgres function, so looking for it with
   *
   *     select … from pg_proc where prosrc ilike '%insert into public.transport_routes%'
   *
   * finds nothing and reads exactly like an un-carried table. It is not.
   */
  transport_routes: { decision: 'carried', by: 'copyTransportFromYear' },
  transport_services: { decision: 'carried', by: 'copyTransportFromYear' },

  /* ---- rebuilt, never moved -------------------------------------------- */
  attendance_day_rollup: { decision: 'derived' },
  vw_transport_route_load: { decision: 'derived' },
  fee_collection_rollup: { decision: 'derived' },
  exam_session_students: { decision: 'derived' },
};

/**
 * Which tables carry `academic_session_id`, read off the generated types.
 *
 * `Database['public']['Tables']` names each table as `TableDef<XRow, …>`, so
 * the column list lives on the interface rather than at the mapping. Both
 * halves are read: the table→interface mapping, then whether that interface
 * declares the column.
 */
function yearScopedTables(): string[] {
  const source = readFileSync(DATABASE_TYPES, 'utf8');

  /*
   * Row shapes are `export type XRow = { … }`, a few are `export interface
   * XRow { … }`, and both end at a `}` in the first column. Matching on that
   * rather than on brace depth keeps this readable; the guard above fails
   * loudly if it ever stops matching.
   */
  const interfacesWithColumn = new Set<string>();
  const declaration = /export (?:type|interface) (\w+Row)(?:\s*=\s*|\s+)\{([\s\S]*?)\n\}/g;
  for (const match of source.matchAll(declaration)) {
    const [, name, body] = match;
    if (/^\s*academic_session_id\??\s*:/m.test(body)) interfacesWithColumn.add(name);
  }

  const tables: string[] = [];

  /* Real tables: `name: TableDef<XRow, …>`. */
  const tablesBlock = source.slice(source.indexOf('Tables: {'), source.indexOf('Views: {'));
  for (const match of tablesBlock.matchAll(/(\w+):\s*TableDef<\s*(\w+)/g)) {
    const [, table, row] = match;
    if (interfacesWithColumn.has(row)) tables.push(table);
  }

  /*
   * Views and materialised views too: `name: { Row: XRow; … }`.
   *
   * The three rollups a dashboard reads — `attendance_day_rollup`,
   * `fee_collection_rollup`, `exam_session_students` — live here rather than in
   * Tables, and they carry `academic_session_id` exactly as the tables do. A
   * guard that skipped them would be silent about the reads most likely to be
   * WRONG after a year turns, which is the opposite of what it is for.
   */
  const viewsBlock = source.slice(source.indexOf('Views: {'));
  for (const match of viewsBlock.matchAll(/(\w+):\s*\{\s*Row:\s*(\w+)/g)) {
    const [, view, row] = match;
    if (interfacesWithColumn.has(row)) tables.push(view);
  }

  return [...new Set(tables)].sort();
}

describe('the academic-year rollover ledger', () => {
  const scoped = yearScopedTables();

  test('the generated types still describe year-scoped tables', () => {
    assert.ok(
      scoped.length > 30,
      `Only ${scoped.length} year-scoped tables were found in database.ts. That is far fewer ` +
        'than the schema has, so the parser above has stopped matching and this guard is no ' +
        'longer guarding anything.',
    );
  });

  test('every year-scoped table has a recorded rollover decision', () => {
    const undecided = scoped.filter((table) => !(table in LEDGER));
    assert.deepEqual(
      undecided,
      [],
      `${undecided.length} table(s) carry academic_session_id and nobody has said what happens ` +
        'to them when a school opens a new year:\n\n  ' +
        undecided.join('\n  ') +
        '\n\nAdd each to LEDGER in this file with its decision. "stays-with-its-year" is a ' +
        'perfectly good answer — it just has to be a decision somebody made, rather than the ' +
        'default a school discovers in April.',
    );
  });

  /*
   * Three year-scoped tables exist in the database and are absent from the
   * generated types: the dashboard rollups added by 0460-0469. Nothing in
   * `src/` reads them through the typed client — the RPCs that refresh and
   * query them do so inside Postgres — so their absence costs no type safety
   * today. They are named here rather than silently tolerated, because the day
   * a typed reader is written for one of them is the day the omission matters.
   */
  const NOT_IN_GENERATED_TYPES = ['attendance_day_rollup', 'exam_session_students', 'fee_collection_rollup'];

  test('the ledger does not name tables that no longer exist', () => {
    const stale = Object.keys(LEDGER)
      .filter((table) => !scoped.includes(table))
      .filter((table) => !NOT_IN_GENERATED_TYPES.includes(table))
      .sort();
    assert.deepEqual(
      stale,
      [],
      `The ledger names ${stale.length} table(s) that no longer carry academic_session_id: ` +
        `${stale.join(', ')}. Remove them, or the ledger is describing a schema that is gone.`,
    );
  });

  test('the tables missing from the generated types are still the three known ones', () => {
    const missing = NOT_IN_GENERATED_TYPES.filter((table) => !scoped.includes(table)).sort();
    assert.deepEqual(
      missing,
      [...NOT_IN_GENERATED_TYPES].sort(),
      'One of the dashboard rollups has appeared in database.ts. Move it out of ' +
        'NOT_IN_GENERATED_TYPES and into the ordinary ledger checks above.',
    );
  });

  test('every table marked carried names the mechanism that carries it', () => {
    /*
     * Two of these are TypeScript, not SQL — `copySessionStructure` and
     * `copyTransportFromYear` are server actions — so a carrier cannot be
     * confirmed by searching `pg_proc` alone.
     *
     * `carry_fee_approvals_forward` is reached THROUGH `carry_fee_setup_forward`,
     * which calls it, but it is named in the ledger in its own right: the three
     * approval tables are carried by that function and by nothing else, and a
     * ledger entry that named the outer one would send the next reader to a
     * function whose body does not mention their table.
     */
    const carriers = new Set([
      'copySessionStructure',
      'carry_fee_setup_forward',
      'carry_fee_approvals_forward',
      'copyTransportFromYear',
      'promote_students',
    ]);
    for (const [table, entry] of Object.entries(LEDGER)) {
      if (entry.decision !== 'carried') continue;
      assert.ok(
        entry.by && carriers.has(entry.by),
        `${table} is marked carried but names no known mechanism (got ${String(entry.by)}). ` +
          'A table cannot be carried by nothing — if it has no carrier it stays with its year.',
      );
    }
  });

  test('fee setup and fee records are not given the same decision', () => {
    // 0405 split these deliberately: the SETUP is a school's configuration and
    // travels; the RECORDS are what happened and must not. Collapsing the two
    // is how last year's receipts would be duplicated into this year.
    assert.equal(LEDGER.fee_types.decision, 'carried');
    assert.equal(LEDGER.fee_receipts.decision, 'stays-with-its-year');
    assert.equal(LEDGER.fee_schedules.decision, 'carried');
    assert.equal(LEDGER.fee_receipt_allocations.decision, 'stays-with-its-year');
  });
});
