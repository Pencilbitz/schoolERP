/**
 * G-TF — the transport fee sheet's round trip and its refusals.
 *
 * The feature's promise is a loop, not a function: download a sheet holding
 * every route's prices, change some of them, upload it, see exactly what will
 * move, apply. Every step is a place the file can stop being recognisable to
 * us — a renamed stop, a reordered column, an amount typed as `₹1,500`, a
 * number pasted over an NA cell — and most of those failures are silent. A
 * school does not get an error; it gets a fare it never set, charged to every
 * child on that stop for a year.
 *
 * So the loop is proven here against the real module rather than a copy:
 *
 *   node --experimental-strip-types --no-warnings \
 *        --import ./scripts/ci/alias-register.mjs \
 *        scripts/ci/transport-fee-sheet.ts
 */
import {
  MAX_INSTALMENT_AMOUNT,
  NA_CELL,
  findHeaderRow,
  headerBands,
  pricingHeaders,
  pricingRows,
  readAmount,
  readPricingGrid,
  type PricingWorkspace,
} from '@/features/transport/fee-pricing-sheet.ts';
import {
  MIN_STOPS_PER_ROUTE,
  duplicateStopNameMessage,
  isStopNameClash,
  readStopList,
  stopNameKey,
  tidyStopName,
} from '@/features/transport/stop-rules.ts';

let failed = 0;

function ok(what: string, condition: unknown, detail?: string) {
  if (!condition) failed += 1;
  console.log(
    `  ${condition ? '✓' : '✗'} ${what}${condition || !detail ? '' : `\n      ${detail}`}`,
  );
}

function eq(what: string, got: unknown, want: unknown) {
  ok(
    what,
    JSON.stringify(got) === JSON.stringify(want),
    `got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`,
  );
}

/* -------------------------------------------------------------------------- */
/* A school                                                                   */
/*                                                                            */
/* Two routes, three stops, three classes, three instalments across two       */
/* schedules — and one class deliberately NOT billed in the annual one, which */
/* is the case every silent bug in this feature has come from.                */
/* -------------------------------------------------------------------------- */

const QUARTERLY = 'sch-q';
const ANNUAL = 'sch-a';

const WORKSPACE: PricingWorkspace = {
  routes: [
    { id: 'r1', name: 'Palladam', code: 'PL' },
    { id: 'r2', name: 'Avinashi', code: 'AV' },
  ],
  stops: [
    { id: 's1', routeId: 'r1', name: 'Bus Stand', sequenceNo: 1 },
    { id: 's2', routeId: 'r1', name: 'Kumaran Nagar', sequenceNo: 2 },
    // Same stop NAME on the other route — the ambiguity a name-only match hits.
    { id: 's3', routeId: 'r2', name: 'Bus Stand', sequenceNo: 1 },
  ],
  classes: [
    { id: 'c1', name: 'LKG' },
    { id: 'c2', name: 'UKG' },
    { id: 'c3', name: 'Grade 1' },
  ],
  installments: [
    { id: 'q1', scheduleId: QUARTERLY, name: 'Quarter 1', scheduleName: 'Quarterly' },
    { id: 'q2', scheduleId: QUARTERLY, name: 'Quarter 2', scheduleName: 'Quarterly' },
    { id: 'a1', scheduleId: ANNUAL, name: 'One Shot', scheduleName: 'Annual' },
  ],
  mappings: {
    c1: { [QUARTERLY]: ['q1', 'q2'], [ANNUAL]: ['a1'] },
    LKG: { [QUARTERLY]: ['q1', 'q2'], [ANNUAL]: ['a1'] },
    c2: { [QUARTERLY]: ['q1', 'q2'] }, // UKG is NOT billed annually
    UKG: { [QUARTERLY]: ['q1', 'q2'] },
    c3: { [QUARTERLY]: ['q1'] },
    'Grade 1': { [QUARTERLY]: ['q1'] },
  },
  pricing: {
    s1: { c1: { q1: 1500, q2: 1500, a1: 6000 } },
  },
  today: '2026-09-02',
  schoolName: 'Test School',
};

const HEADERS = pricingHeaders(WORKSPACE.installments);

/** The sheet as downloaded: the header row, then every generated row. */
function templateGrid(): string[][] {
  return [HEADERS, ...pricingRows(WORKSPACE).map((row) => row.map((cell) => String(cell)))];
}

/**
 * Find a row by route, stop and class.
 *
 * The route is not optional, and that is the point: this fixture has two stops
 * called "Bus Stand" on purpose, and a helper that matched on the stop name
 * alone silently addressed the wrong one — which is the exact mistake the
 * module refuses to make, so the guard must not make it either.
 */
function rowAt(grid: string[][], route: string, stop: string, className: string): number {
  const routeAt = HEADERS.indexOf('Route');
  const stopAt = HEADERS.indexOf('Stop');
  const classAt = HEADERS.indexOf('Class');
  return grid.findIndex(
    (row, index) =>
      index > 0 && row[routeAt] === route && row[stopAt] === stop && row[classAt] === className,
  );
}

function columnOf(label: string): number {
  return HEADERS.indexOf(label);
}

/* -------------------------------------------------------------------------- */

console.log('G-TF — transport fee bulk sheet\n');

console.log('The sheet we write is a sheet we can read');
{
  const grid = templateGrid();

  eq('header row is row 0', findHeaderRow(grid), 0);
  eq(
    'one row per stop × class',
    grid.length - 1,
    WORKSPACE.stops.length * WORKSPACE.classes.length,
  );

  const result = readPricingGrid(grid, WORKSPACE);
  ok('the untouched template reads clean', result.fatal === null, String(result.fatal));
  eq('nothing changes', result.ready, 0);
  eq('nothing is refused', result.errors, 0);
  ok(
    'every row is unchanged or blank',
    result.unchanged + result.skipped === result.rows.length,
    `${result.unchanged} unchanged + ${result.skipped} blank of ${result.rows.length}`,
  );

  // The one stop that IS priced must come back as unchanged, not blank: a
  // priced row reported as "blank" is how a re-upload silently zeroes a fare.
  const priced = result.rows.find(
    (row) => row.route === 'Palladam' && row.stop === 'Bus Stand' && row.className === 'LKG',
  );
  eq('the priced row is unchanged', priced?.status, 'unchanged');
  eq('and still reads its stored total', priced?.wasTotal, 9000);
}

console.log('\nThe bands and the NA cells');
{
  const bands = headerBands(WORKSPACE.installments);
  eq(
    'instalments band by schedule, not one per column',
    bands.filter((band) => band.kind === 'entry').map((band) => band.label),
    ['Quarterly', 'Annual'],
  );

  const grid = templateGrid();
  const ukg = rowAt(grid, 'Palladam', 'Bus Stand', 'UKG');
  ok('UKG exists on the sheet', ukg > 0);
  eq('UKG is NA in the annual instalment', grid[ukg][columnOf('One Shot')], NA_CELL);
  eq('but not in the quarterly one', grid[ukg][columnOf('Quarter 1')], '');
}

console.log('\nA filled sheet, and what it says it will do');
{
  const grid = templateGrid();
  const row = rowAt(grid, 'Palladam', 'Kumaran Nagar', 'LKG');
  grid[row][columnOf('Quarter 1')] = '1,200';
  grid[row][columnOf('Quarter 2')] = '₹1200';
  grid[row][columnOf('One Shot')] = '4800';

  const result = readPricingGrid(grid, WORKSPACE);
  eq('one row changes', result.ready, 1);
  eq('nothing is refused', result.errors, 0);
  eq('the money is read through commas and rupee signs', result.total, 7200);
  eq('and it knows what was there before', result.wasTotal, 0);

  const payload = result.rows.find((entry) => entry.status === 'ready')?.payload;
  eq('the payload names the right stop', payload?.stopId, 's2');
  eq('and the right class', payload?.classId, 'c1');
  eq('and carries every billable instalment', Object.keys(payload?.amounts ?? {}).sort(), [
    'a1',
    'q1',
    'q2',
  ]);
}

console.log('\nWhat a sheet may not say');
{
  const bad = (
    what: string,
    mutate: (grid: string[][]) => void,
    expect: RegExp,
  ) => {
    const grid = templateGrid();
    mutate(grid);
    const result = readPricingGrid(grid, WORKSPACE);
    const message =
      result.fatal ?? result.rows.find((row) => row.status === 'error')?.message ?? '';
    ok(what, expect.test(message), `message was: ${message || '(none — nothing was refused)'}`);
  };

  bad(
    'a number typed over NA is refused, not ignored',
    (grid) => {
      grid[rowAt(grid, 'Palladam', 'Bus Stand', 'UKG')][columnOf('One Shot')] = '5000';
    },
    /not billed in One Shot/i,
  );

  bad(
    'a negative amount is refused',
    (grid) => {
      grid[rowAt(grid, 'Palladam', 'Bus Stand', 'LKG')][columnOf('Quarter 1')] = '-500';
    },
    /cannot be negative/i,
  );

  bad(
    'a pasted phone number is caught by the ceiling',
    (grid) => {
      grid[rowAt(grid, 'Palladam', 'Bus Stand', 'LKG')][columnOf('Quarter 1')] = '9876543210';
    },
    /ceiling|stray digit/i,
  );

  bad(
    'a word in a fee column is refused',
    (grid) => {
      grid[rowAt(grid, 'Palladam', 'Bus Stand', 'LKG')][columnOf('Quarter 1')] = 'free';
    },
    /is not an amount/i,
  );

  bad(
    'the same stop and class twice is refused',
    (grid) => {
      const row = rowAt(grid, 'Palladam', 'Bus Stand', 'LKG');
      const copy = [...grid[row]];
      copy[columnOf('Quarter 1')] = '2000';
      grid.push(copy);
    },
    /already priced on row/i,
  );

  bad(
    "another school's stop id is refused, not looked up",
    (grid) => {
      grid[rowAt(grid, 'Palladam', 'Bus Stand', 'LKG')][columnOf('Stop ID')] = 'not-our-stop';
    },
    /not a stop at this school/i,
  );

  bad(
    'an unknown class is refused',
    (grid) => {
      const row = rowAt(grid, 'Palladam', 'Bus Stand', 'LKG');
      grid[row][columnOf('Class ID')] = '';
      grid[row][columnOf('Class')] = 'Grade 9';
    },
    /not a class with transport instalments mapped/i,
  );

  bad(
    'a sheet with no instalment columns is refused whole',
    (grid) => {
      grid[0] = grid[0].map((cell) =>
        ['Quarter 1', 'Quarter 2', 'One Shot'].includes(cell) ? 'Notes' : cell,
      );
    },
    /none of that sheet's columns match an instalment/i,
  );
}

console.log('\nA sheet somebody rebuilt by hand');
{
  /*
   * No ids, no band, columns in a different order, a stop named on its route.
   * This is the file a school produces when they copy three columns into a
   * fresh workbook — and it is still their file, so it has to work.
   */
  const grid = [
    ['Class', 'Stop', 'Route', 'Quarter 1', 'Quarter 2'],
    ['LKG', 'Kumaran Nagar', 'Palladam', '900', '900'],
  ];

  const result = readPricingGrid(grid, WORKSPACE);
  eq('it reads', result.fatal, null);
  eq('the row is understood', result.ready, 1);
  eq('and matched by name', result.rows[0]?.payload?.stopId, 's2');
  eq(
    'the instalment it did not carry is left alone',
    result.rows[0]?.payload?.amounts.a1,
    undefined,
  );
}

console.log('\nA stop name two routes share');
{
  const ambiguous = [
    ['Class', 'Stop', 'Quarter 1'],
    ['LKG', 'Bus Stand', '900'],
  ];
  const result = readPricingGrid(ambiguous, WORKSPACE);
  ok(
    'is refused rather than guessed',
    /name of 2 stops/i.test(result.rows[0]?.message ?? ''),
    `message was: ${result.rows[0]?.message}`,
  );

  const disambiguated = [
    ['Class', 'Stop', 'Route', 'Quarter 1'],
    ['LKG', 'Bus Stand', 'Avinashi', '900'],
  ];
  const second = readPricingGrid(disambiguated, WORKSPACE);
  eq('the Route column settles it', second.rows[0]?.payload?.stopId, 's3');
}

console.log('\nThe amount reader');
{
  eq('plain', readAmount('1500'), 1500);
  eq('with a comma', readAmount('1,500'), 1500);
  eq('with a rupee sign', readAmount('₹1,500'), 1500);
  eq('with decimals', readAmount('1500.00'), 1500);
  eq('rounds paise rather than refusing', readAmount('1500.4'), 1500);
  // A CSV writer prefixes a leading `-` with an apostrophe so Excel does not
  // read it as a formula. Every importer needs that inverse.
  eq("undoes the CSV writer's apostrophe", readAmount("'-117"), -117);
  eq('a word is not an amount', readAmount('free'), null);
  eq('an empty cell is not an amount', readAmount(''), null);
  eq('nor is a range', readAmount('1500-2000'), null);
  ok('the ceiling is a real number', MAX_INSTALMENT_AMOUNT > 0);
}

console.log('\nBlank means zero, and zero is a decision');
{
  const grid = templateGrid();
  const row = rowAt(grid, 'Palladam', 'Bus Stand', 'LKG');
  // This stop is priced at 1500/1500/6000. Clearing one cell must be read as
  // "this instalment now costs nothing", not as "leave it as it was".
  grid[row][columnOf('Quarter 1')] = '';

  const result = readPricingGrid(grid, WORKSPACE);
  eq('clearing a priced cell is a change', result.ready, 1);
  eq('and the cell goes to zero', result.rows.find((r) => r.status === 'ready')?.payload?.amounts.q1, 0);
  eq('the row total drops', result.total, 7500);
  eq('from what it was', result.wasTotal, 9000);
}

/* -------------------------------------------------------------------------- */
/* The two rules a stop list has to satisfy                                   */
/*                                                                            */
/* Both are enforced in three places — two server actions and two dialogs —    */
/* off one function, so this proves the function rather than any caller.       */
/* -------------------------------------------------------------------------- */

const named = (...names: string[]) => names.map((name) => ({ name }));
const verdictOf = (names: string[]) => {
  const out = readStopList(named(...names));
  return 'error' in out ? out.error : null;
};

console.log('\nA stop name is compared flattened, stored as typed');
{
  eq('trailing space', stopNameKey(' Bus Stand '), 'bus stand');
  eq('inner run', stopNameKey('Bus  Stand'), 'bus stand');
  eq('case', stopNameKey('BUS STAND'), 'bus stand');
  eq('nothing', stopNameKey(null), '');
  // Stored, not compared: the school's own capitals survive.
  eq('the stored name keeps its case', tidyStopName('  Bus  Stand '), 'Bus Stand');
}

console.log('\nNo two stops on one route may share a name');
{
  ok(
    'an exact repeat is refused',
    /both called/i.test(verdictOf(['Bus Stand', 'Kumaran Nagar', 'Bus Stand']) ?? ''),
  );
  ok(
    'a different case is the same name',
    /both called/i.test(verdictOf(['Bus Stand', 'Kumaran Nagar', 'bus stand']) ?? ''),
  );
  ok(
    'so is a doubled space',
    /both called/i.test(verdictOf(['Bus Stand', 'Kumaran Nagar', 'Bus  Stand']) ?? ''),
  );
  ok(
    'so is a trailing space',
    /both called/i.test(verdictOf(['Bus Stand', 'Kumaran Nagar', 'Bus Stand ']) ?? ''),
  );
  eq('three distinct names pass', verdictOf(['A Road', 'B Road', 'C Road']), null);
  // The duplicate is named first: telling somebody to add a stop when they
  // have typed four and repeated one reads as nonsense.
  ok(
    'a duplicate is reported before a shortfall',
    /both called/i.test(verdictOf(['Bus Stand', 'Bus Stand']) ?? ''),
  );
}

console.log(`\nA route needs at least ${MIN_STOPS_PER_ROUTE} stops`);
{
  ok('none is refused', /at least/i.test(verdictOf([]) ?? ''));
  ok('one is refused', /at least/i.test(verdictOf(['A Road']) ?? ''));
  ok('two is refused', /at least/i.test(verdictOf(['A Road', 'B Road']) ?? ''));
  eq('three is enough', verdictOf(['A Road', 'B Road', 'C Road']), null);
  eq('and more is fine', verdictOf(['A', 'B', 'C', 'D', 'E']), null);
  ok(
    'the message says how many more are needed',
    /Add 2 more/.test(verdictOf(['A Road']) ?? ''),
    verdictOf(['A Road']) ?? '',
  );
}

console.log('\nBlank rows are dropped, not refused');
{
  // Every one of these editors keeps an empty row at the bottom to type into.
  const out = readStopList(named('A Road', '', 'B Road', '   ', 'C Road'));
  ok('a list with blanks in it still passes', !('error' in out));
  if (!('error' in out)) {
    eq('and the blanks are gone', out.rows.map((row) => row.name), ['A Road', 'B Road', 'C Road']);
  }
  // Blank rows must not count towards the minimum, or three empty boxes would
  // satisfy the rule they exist to express.
  ok('three blanks do not make a route', /at least/i.test(verdictOf(['', ' ', '']) ?? ''));
  ok('nor do two names and a blank', /at least/i.test(verdictOf(['A Road', '', 'B Road']) ?? ''));
}

console.log('\nThe database refusal is turned back into a sentence');
{
  ok(
    "0292's index is recognised",
    isStopNameClash({ code: '23505', message: 'duplicate key value violates unique constraint "transport_stops_route_name_key"' }),
  );
  ok(
    'the sequence index is not mistaken for it',
    !isStopNameClash({ code: '23505', message: 'duplicate key value violates unique constraint "transport_stops_route_id_sequence_no_key"' }),
  );
  ok('a non-unique error is not either', !isStopNameClash({ code: '23503', message: 'fk' }));
  ok('and nothing at all is not', !isStopNameClash(null));
  ok('the message names the stop', duplicateStopNameMessage('Bus Stand').includes('Bus Stand'));
  ok('and survives having no name', duplicateStopNameMessage(null).length > 0);
}

console.log(failed === 0 ? '\nAll checks passed.' : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
