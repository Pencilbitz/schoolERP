/**
 * G-TA — the transport assignment sheet's round trip and its refusals.
 *
 * The feature's promise is a loop, not a function: download a sheet holding
 * every child and the bus they ride, change some of them, upload it, see
 * exactly what will move, apply. Every step is a place a file can stop being
 * recognisable to us — a renamed stop, a reordered column, a date typed
 * day-first, a child who already rides, the same child twice — and most of
 * those failures are silent. A school does not get an error; it gets a child
 * on the wrong bus, and a fare charged for it.
 *
 * So the loop is proven here against the real module rather than a copy:
 *
 *   node --experimental-strip-types --no-warnings \
 *        --import ./scripts/ci/alias-register.mjs \
 *        scripts/ci/transport-assign-sheet.ts
 */
import {
  MAX_ASSIGN_ROWS,
  RIDES_NOTHING,
  SAME_AS_PICKUP,
  assignHeaders,
  assignRows,
  findAssignHeaderRow,
  instalmentOptions,
  readAssignGrid,
  readDate,
  stopLabel,
  stopOptions,
  type AssignWorkspace,
} from '@/features/transport/assign-sheet.ts';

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
/* Two routes with a stop NAME in common, four children — one riding, one     */
/* riding under a service already booked to end, two on no bus — and two fee  */
/* schedules whose instalments share a name. Every ambiguity this reader has  */
/* to resolve is in the fixture on purpose.                                   */
/* -------------------------------------------------------------------------- */

const TODAY = '2026-09-02';

const WORKSPACE: AssignWorkspace = {
  routes: [
    { id: 'r1', name: 'Palladam', code: 'PL' },
    { id: 'r2', name: 'Avinashi', code: 'AV' },
  ],
  stops: [
    { id: 's1', routeId: 'r1', name: 'Bus Stand', sequenceNo: 1, pickupTime: null, dropTime: null },
    {
      id: 's2',
      routeId: 'r1',
      name: 'Kumaran Nagar',
      sequenceNo: 2,
      pickupTime: null,
      dropTime: null,
    },
    // The same stop NAME on the other route — the ambiguity a name-only match
    // resolves by guessing, and this reader refuses instead.
    { id: 's3', routeId: 'r2', name: 'Bus Stand', sequenceNo: 1, pickupTime: null, dropTime: null },
  ],
  schedules: [
    {
      id: 'sch-q',
      name: 'Quarterly',
      installments: [
        { id: 'q1', name: 'Quarter 1', seq: 1, dueStartDate: '2026-04-01', dueEndDate: '2026-06-30' },
        { id: 'q2', name: 'Quarter 2', seq: 2, dueStartDate: '2026-07-01', dueEndDate: '2026-09-30' },
      ],
    },
    {
      id: 'sch-a',
      name: 'Annual',
      // Deliberately the same instalment NAME as the quarterly plan's first.
      installments: [
        { id: 'a1', name: 'Quarter 1', seq: 1, dueStartDate: '2026-04-01', dueEndDate: '2027-03-31' },
      ],
    },
  ],
  students: [
    { id: 'st1', admissionNo: 'ADM-1', name: 'Meera R', classId: 'c1', className: 'LKG', sectionName: 'A' },
    { id: 'st2', admissionNo: 'ADM-2', name: 'Arun K', classId: 'c1', className: 'LKG', sectionName: 'A' },
    { id: 'st3', admissionNo: 'ADM-3', name: 'Divya S', classId: 'c2', className: 'UKG', sectionName: 'B' },
    { id: 'st4', admissionNo: 'ADM-4', name: 'Kabir M', classId: 'c2', className: 'UKG', sectionName: 'B' },
    { id: 'st5', admissionNo: 'ADM-5', name: 'Priya N', classId: 'c1', className: 'LKG', sectionName: 'A' },
  ],
  live: {
    // Rides the Palladam Bus Stand, both ways, since April.
    st2: [
      {
        id: 'ride-2',
        stopId: 's1',
        direction: 'both',
        startsOn: '2026-04-01',
        endsOn: null,
        scheduleId: 'sch-q',
        instalmentId: 'q1',
      },
    ],
    // Rides under a service the office has already booked to end in December.
    st3: [
      {
        id: 'ride-3',
        stopId: 's2',
        direction: 'both',
        startsOn: '2026-04-01',
        endsOn: '2026-12-31',
        scheduleId: null,
        instalmentId: null,
      },
    ],
    /*
     * Moved this morning: yesterday's service closed as of today, today's open.
     * The database hands both back, and the sheet must print the one she is
     * actually on — this is the row that came back wrong from real data.
     */
    st5: [
      {
        id: 'ride-5-old',
        stopId: 's1',
        direction: 'both',
        startsOn: '2026-04-01',
        endsOn: TODAY,
        scheduleId: null,
        instalmentId: null,
      },
      {
        id: 'ride-5-new',
        stopId: 's2',
        direction: 'both',
        startsOn: TODAY,
        endsOn: null,
        scheduleId: null,
        instalmentId: null,
      },
    ],
  },
  pricing: {
    s1: { c1: { q1: 1500, q2: 1500 }, LKG: { q1: 1500, q2: 1500 } },
    s2: { c1: { q1: 2000, q2: 2000 }, LKG: { q1: 2000, q2: 2000 }, c2: { q1: 1000 }, UKG: { q1: 1000 } },
    // s3 is priced for nobody — the "rides free" warning.
  },
  today: TODAY,
  schoolName: 'Test School',
  scopeLabel: 'every class',
};

const HEADERS = assignHeaders();
const AT = Object.fromEntries(HEADERS.map((label, index) => [label, index])) as Record<
  string,
  number
>;

/** The sheet as downloaded: the header row, then every generated row. */
function templateGrid(): string[][] {
  return [HEADERS, ...assignRows(WORKSPACE)];
}

function rowOf(grid: string[][], admissionNo: string): number {
  return grid.findIndex((row, index) => index > 0 && row[AT['Admission No']] === admissionNo);
}

function set(grid: string[][], admissionNo: string, column: string, value: string): string[][] {
  const copy = grid.map((row) => [...row]);
  copy[rowOf(copy, admissionNo)][AT[column]] = value;
  return copy;
}

const PL_BUS_STAND = stopLabel(WORKSPACE.routes[0], WORKSPACE.stops[0]);
const PL_KUMARAN = stopLabel(WORKSPACE.routes[0], WORKSPACE.stops[1]);
const AV_BUS_STAND = stopLabel(WORKSPACE.routes[1], WORKSPACE.stops[2]);

/* -------------------------------------------------------------------------- */

console.log('\nG-TA — transport assignment sheet\n');

console.log('The template');
{
  const grid = templateGrid();

  eq('one row per child', grid.length - 1, WORKSPACE.students.length);
  eq('the header is found where it is', findAssignHeaderRow(grid), 0);
  eq(
    'a child on no bus says so',
    grid[rowOf(grid, 'ADM-1')][AT['Rides Today']],
    RIDES_NOTHING,
  );
  eq(
    'a rider arrives holding the stop they ride',
    grid[rowOf(grid, 'ADM-2')][AT['Pick-up Stop']],
    PL_BUS_STAND,
  );
  eq(
    'a two-way rider arrives with the drop mirrored',
    grid[rowOf(grid, 'ADM-2')][AT['Drop Stop']],
    SAME_AS_PICKUP,
  );
  eq(
    'the instalment comes back qualified by its schedule',
    grid[rowOf(grid, 'ADM-2')][AT['Charge From']],
    'Quarterly › Quarter 1',
  );
  ok(
    'the hidden id rides along',
    grid[rowOf(grid, 'ADM-2')][AT['Student ID']] === 'st2',
    grid[rowOf(grid, 'ADM-2')][AT['Student ID']],
  );
  ok(
    'both routes’ stops are offered, disambiguated',
    stopOptions(WORKSPACE).includes(PL_BUS_STAND) &&
      stopOptions(WORKSPACE).includes(AV_BUS_STAND) &&
      PL_BUS_STAND !== AV_BUS_STAND,
  );
  ok(
    'instalments are offered schedule-qualified',
    instalmentOptions(WORKSPACE).includes('Annual › Quarter 1'),
  );
}

console.log('\nThe round trip');
{
  const read = readAssignGrid(templateGrid(), WORKSPACE);

  eq('an untouched sheet writes nothing', [read.created, read.changed], [0, 0]);
  eq('every rider is recognised as unchanged', read.unchanged, 3);
  ok(
    'a child on no bus with no choice made is left alone, not refused',
    read.rows.filter((row) => row.status === 'skip').length === 2,
    JSON.stringify(read.rows.map((row) => row.status)),
  );
  eq('nothing is refused', read.errors, 0);
  /*
   * The one that shipped as a bug and is now the point of the check: a service
   * already booked to end in December came back from an untouched sheet as a
   * CHANGE, which would have closed it on the day it started and reopened it
   * with the end date gone. Every leaver in the file, un-booked, by an upload
   * nobody edited.
   */
  const booked = read.rows.find((row) => row.admissionNo === 'ADM-3')!;
  eq('a service booked to end is left exactly alone', booked.status, 'unchanged');
  ok(
    'and the booking is said out loud',
    booked.warnings.some((warning) => warning.includes('2026-12-31')),
    JSON.stringify(booked.warnings),
  );
}

console.log('\nA child moved this morning');
{
  const grid = templateGrid();
  const row = grid[rowOf(grid, 'ADM-5')];

  eq(
    'the sheet prints the service she is on, not the one that ended today',
    row[AT['Pick-up Stop']],
    PL_KUMARAN,
  );

  const read = readAssignGrid(grid, WORKSPACE);
  const verdict = read.rows.find((entry) => entry.admissionNo === 'ADM-5')!;
  eq('and an untouched row does not offer to move her back', verdict.status, 'unchanged');
  eq(
    'the service that already ended today needs no closing',
    readAssignGrid(set(grid, 'ADM-5', 'Pick-up Stop', PL_BUS_STAND), WORKSPACE).rows.find(
      (entry) => entry.admissionNo === 'ADM-5',
    )?.payload?.closes,
    ['ride-5-new'],
  );
}

console.log('\nSeating a child');
{
  const grid = set(
    set(templateGrid(), 'ADM-1', 'Pick-up Stop', PL_KUMARAN),
    'ADM-1',
    'Drop Stop',
    SAME_AS_PICKUP,
  );
  const read = readAssignGrid(grid, WORKSPACE);
  const row = read.rows.find((entry) => entry.admissionNo === 'ADM-1')!;

  eq('the verdict is new', row.status, 'new');
  eq('both ways', row.direction, 'both');
  eq('the fare is the stop’s price for that class', row.fare, 4000);
  eq('there was no fare before', row.wasFare, 0);
  eq('with no date, it starts today', row.payload?.startsOn, TODAY);
  eq('nothing is closed', row.payload?.closes, []);
}

console.log('\nMoving a child who already rides');
{
  const grid = set(
    set(templateGrid(), 'ADM-2', 'Pick-up Stop', PL_KUMARAN),
    'ADM-2',
    'Effective From',
    '2026-10-01',
  );
  const read = readAssignGrid(grid, WORKSPACE);
  const row = read.rows.find((entry) => entry.admissionNo === 'ADM-2')!;

  eq('the verdict is a change, not a new ride', row.status, 'change');
  eq('the fare it replaces is shown', row.wasFare, 3000);
  eq('the fare it becomes is shown', row.fare, 4000);
  eq('the live service is closed on the day the new one starts', row.payload?.closes, ['ride-2']);
  eq('and closed on that day, not today', row.payload?.startsOn, '2026-10-01');
}

console.log('\nMoving a child whose service was already booked to end');
{
  const grid = set(
    set(templateGrid(), 'ADM-3', 'Pick-up Stop', PL_BUS_STAND),
    'ADM-3',
    'Effective From',
    '2026-10-01',
  );
  const read = readAssignGrid(grid, WORKSPACE);
  const row = read.rows.find((entry) => entry.admissionNo === 'ADM-3')!;

  eq('is a change like any other', row.status, 'change');
  eq('and the booked service is closed early rather than left to overlap', row.payload?.closes, [
    'ride-3',
  ]);
}

console.log('\nA change that would start before the service it replaces');
{
  const grid = set(
    set(templateGrid(), 'ADM-2', 'Pick-up Stop', PL_KUMARAN),
    'ADM-2',
    'Effective From',
    '2026-01-01',
  );
  const read = readAssignGrid(grid, WORKSPACE);
  const row = read.rows.find((entry) => entry.admissionNo === 'ADM-2')!;

  eq('is refused rather than closing a service before it opened', row.status, 'error');
  ok('and says which date it clashes with', row.message?.includes('2026-04-01'), row.message ?? '');
}

console.log('\nThe refusals');
{
  const ambiguous = readAssignGrid(
    set(templateGrid(), 'ADM-1', 'Pick-up Stop', 'Bus Stand'),
    WORKSPACE,
  );
  const row = ambiguous.rows.find((entry) => entry.admissionNo === 'ADM-1')!;
  eq('a stop name on two routes is refused, never guessed', row.status, 'error');
  ok('and says why', row.message?.includes('More than one route'), row.message ?? '');

  const unknown = readAssignGrid(
    set(templateGrid(), 'ADM-1', 'Pick-up Stop', 'Somewhere Else'),
    WORKSPACE,
  );
  eq(
    'a stop this school does not have is refused',
    unknown.rows.find((entry) => entry.admissionNo === 'ADM-1')?.status,
    'error',
  );

  const wrongSchedule = readAssignGrid(
    set(
      set(
        set(templateGrid(), 'ADM-1', 'Pick-up Stop', PL_KUMARAN),
        'ADM-1',
        'Fee Schedule',
        'Annual',
      ),
      'ADM-1',
      'Charge From',
      'Quarterly › Quarter 2',
    ),
    WORKSPACE,
  );
  const mismatched = wrongSchedule.rows.find((entry) => entry.admissionNo === 'ADM-1')!;
  eq('an instalment from another schedule is refused', mismatched.status, 'error');
  ok('and names both', mismatched.message?.includes('Annual'), mismatched.message ?? '');

  const bareName = readAssignGrid(
    set(
      set(templateGrid(), 'ADM-1', 'Pick-up Stop', PL_KUMARAN),
      'ADM-1',
      'Charge From',
      'Quarter 1',
    ),
    WORKSPACE,
  );
  eq(
    'an instalment name two schedules share is refused, not resolved to the first',
    bareName.rows.find((entry) => entry.admissionNo === 'ADM-1')?.status,
    'error',
  );

  const badDate = readAssignGrid(
    set(
      set(templateGrid(), 'ADM-1', 'Pick-up Stop', PL_KUMARAN),
      'ADM-1',
      'Effective From',
      'next monday',
    ),
    WORKSPACE,
  );
  eq(
    'a date nobody can read is refused rather than defaulted',
    badDate.rows.find((entry) => entry.admissionNo === 'ADM-1')?.status,
    'error',
  );

  const stranger = templateGrid();
  stranger.push(['ADM-999', 'Nobody', '', '', '', PL_KUMARAN, '', '', '', '', '']);
  eq(
    'a child who is not on the roll is refused',
    readAssignGrid(stranger, WORKSPACE).rows.at(-1)?.status,
    'error',
  );

  const twice = set(templateGrid(), 'ADM-1', 'Pick-up Stop', PL_KUMARAN);
  twice.push([...twice[rowOf(twice, 'ADM-1')]]);
  const doubled = readAssignGrid(twice, WORKSPACE);
  eq('the same child twice is refused on the second row', doubled.rows.at(-1)?.status, 'error');
  ok(
    'and points at the first',
    doubled.rows.at(-1)?.message?.includes('already on row'),
    doubled.rows.at(-1)?.message ?? '',
  );
}

console.log('\nThe warnings — applied, but said out loud');
{
  const split = readAssignGrid(
    set(
      set(templateGrid(), 'ADM-1', 'Pick-up Stop', PL_KUMARAN),
      'ADM-1',
      'Drop Stop',
      AV_BUS_STAND,
    ),
    WORKSPACE,
  );
  const row = split.rows.find((entry) => entry.admissionNo === 'ADM-1')!;
  eq('two different stops still apply', row.status, 'new');
  eq('billed against the pick-up', row.payload?.stopId, 's2');
  ok(
    'and the split is said out loud',
    row.warnings.some((warning) => warning.includes('fare follows the pick-up')),
    JSON.stringify(row.warnings),
  );

  const unpriced = readAssignGrid(
    set(templateGrid(), 'ADM-4', 'Pick-up Stop', AV_BUS_STAND),
    WORKSPACE,
  );
  const free = unpriced.rows.find((entry) => entry.admissionNo === 'ADM-4')!;
  eq('an unpriced stop still applies', free.status, 'new');
  ok(
    'and warns that the child would ride for nothing',
    free.warnings.some((warning) => warning.includes('billed nothing')),
    JSON.stringify(free.warnings),
  );

  const backdated = readAssignGrid(
    set(
      set(templateGrid(), 'ADM-1', 'Pick-up Stop', PL_KUMARAN),
      'ADM-1',
      'Effective From',
      '2026-04-01',
    ),
    WORKSPACE,
  );
  ok(
    'a backdated start is applied and flagged',
    backdated.rows
      .find((entry) => entry.admissionNo === 'ADM-1')
      ?.warnings.some((warning) => warning.includes('Backdated')),
  );
}

console.log('\nThe file somebody rebuilt by hand');
{
  /* No band, no hidden id, columns in a different order, a bare stop name. */
  const grid = [
    ['Student Name', 'Admission No', 'Pick-up Stop', 'Drop Stop', 'Effective From'],
    ['Meera R', 'ADM-1', 'Kumaran Nagar', SAME_AS_PICKUP, '01/10/2026'],
  ];
  const read = readAssignGrid(grid, WORKSPACE);
  const row = read.rows[0];

  eq('the header is found wherever it is', findAssignHeaderRow(grid), 0);
  eq('the child is matched on the admission number alone', row.status, 'new');
  eq('a bare stop name unique to one route is accepted', row.payload?.stopId, 's2');
  eq('a day-first date is read day-first', row.payload?.startsOn, '2026-10-01');
}

console.log('\nThe date reader');
{
  eq('ISO', readDate('2026-10-01'), '2026-10-01');
  eq('day-first slashes', readDate('01/10/2026'), '2026-10-01');
  eq('day-first hyphens', readDate('1-10-2026'), '2026-10-01');
  eq('a CSV writer’s defused cell', readDate("'2026-10-01"), '2026-10-01');
  eq('the 31st of February is not a date', readDate('31/02/2026'), null);
  eq('a year nobody means', readDate('01/10/1026'), null);
  eq('prose', readDate('next monday'), null);
  eq('blank', readDate(''), null);
}

console.log('\nThe fatal cases');
{
  eq(
    'a sheet with no child column is refused whole',
    readAssignGrid([['Route', 'Stop'], ['PL', 'Bus Stand']], WORKSPACE).fatal !== null,
    true,
  );
  eq(
    'a header with nothing under it is refused whole',
    readAssignGrid([HEADERS], WORKSPACE).fatal !== null,
    true,
  );
  eq(
    'a school with no stops cannot assign anybody',
    readAssignGrid(templateGrid(), { ...WORKSPACE, stops: [] }).fatal !== null,
    true,
  );
  ok('the row cap is a real number', MAX_ASSIGN_ROWS > 0 && MAX_ASSIGN_ROWS <= 20000);
}

/* -------------------------------------------------------------------------- */
/* The workbook itself                                                        */
/*                                                                            */
/* The pure reader above proves the RULES. This proves the FILE: that what     */
/* ExcelJS writes is what ExcelJS reads back, that the hidden id column        */
/* survives being hidden, and that the dropdown values the sheet offers are    */
/* values the reader accepts. Those three have no other test, and each of them */
/* fails silently — as a workbook that opens fine and matches nothing.         */
/* -------------------------------------------------------------------------- */

console.log('\nThe workbook');
{
  const { buildAssignWorkbook, readAssignWorkbook } = await import(
    '@/features/transport/assign-workbook.ts'
  );

  const file = await buildAssignWorkbook(WORKSPACE);
  const back = await readAssignWorkbook(file);

  eq('it reads back as a workbook', back.fatal, null);
  eq('with our header on it', back.grid[1], HEADERS);

  const read = readAssignGrid(back.grid, WORKSPACE);
  eq('and a written-then-read sheet still writes nothing', [read.created, read.changed], [0, 0]);
  eq('the spare rows below the roll are not rows', read.rows.length, WORKSPACE.students.length);

  const grid = back.grid.map((row) => [...row]);
  const line = grid.findIndex((row) => row[AT['Admission No']] === 'ADM-1');
  // Exactly what the dropdown puts in the cell — if the label the writer offers
  // and the label the reader resolves ever drift, this is where it shows.
  grid[line][AT['Pick-up Stop']] = stopOptions(WORKSPACE)[1];
  grid[line][AT['Charge From']] = instalmentOptions(WORKSPACE)[0];

  const after = readAssignGrid(grid, WORKSPACE);
  const row = after.rows.find((entry) => entry.admissionNo === 'ADM-1')!;
  eq('a value chosen from the sheet’s own list is accepted', row.status, 'new');
  ok('and the hidden id is what matched it', row.payload?.studentId === 'st1', row.message ?? '');
}

console.log(
  failed === 0
    ? '\nG-TA: PASS — the assignment sheet round-trips and refuses what it should.\n'
    : `\nG-TA: FAIL — ${failed} check(s) failed.\n`,
);

process.exit(failed === 0 ? 0 : 1);
