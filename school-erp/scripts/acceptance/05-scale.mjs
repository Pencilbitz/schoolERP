/**
 * Stage 5 -- does any of this hold at the size of a real school?
 *
 * Everything measured so far was at 122 children. A school is not 122 children,
 * and the numbers that matter — how long a register takes to save, how long the
 * students page takes to render, whether a class list still comes back in one
 * page — are all functions of size. So one tenant is grown to ~1,000 and the
 * SAME measurements are taken again, against the same code, so the two can be
 * compared rather than guessed between.
 *
 * ── Deliberately bounded ───────────────────────────────────────────────────
 * The database is on a 250 MB plan and was at 230 MB when this was written, so
 * this grows ONE school to 1,000 children and marks TEN days, not a year. That
 * is enough to answer "does the shape change" — which is the question — and not
 * enough to answer "what does a full year cost", which is measured here as a
 * per-row figure and extrapolated in the report instead.
 *
 * The growth is written with the service role rather than through
 * `createStudent`: a thousand admissions one at a time is a test of the
 * harness's patience, not of the product. Everything MEASURED afterwards goes
 * through the real actions.
 */
import { admin, Report, signInActor, attempt, mustRead, stats, timed, pooled,
         awaitSettledDatabase } from './harness.mjs';
import { loadState, saveState, recordFindings } from './state.mjs';
import { PASSWORD, studentName } from './fixture.mjs';

const report = new Report('scale');
const state = loadState();

/* One school grows; the other stays at 122 as the control. */
const GROW = 'T1';
const CONTROL = 'T2';
const TARGET = 1000;
/* All in the past — `saveAttendanceSchema` refuses a future date, and today is
   the 19th. A future date in this list is a test of that guard, not of scale. */
const DAYS = ['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18'];

console.log('\n== Stage 5 -- one school at a real size ==\n');
await awaitSettledDatabase();

const school = state.schools[GROW];
const control = state.schools[CONTROL];

async function dbSize() {
  const { data } = await admin.rpc('dashboard_stats', {}).then(() => ({ data: null })).catch(() => ({ data: null }));
  void data;
  return null;   // measured outside, in psql; see the report
}
void dbSize;

/* ---- sign in ------------------------------------------------------------- */

const cast = {};
for (const person of school.staff) {
  const actor = await signInActor({
    email: person.email, password: PASSWORD, label: `${school.code}/${person.key}`, school,
  });
  actor.selectYear(school.yearOne);
  cast[person.key] = actor;
}

/* ====================================================================== */
/* 1. Grow                                                                */
/* ====================================================================== */

console.log('-- 1. grow --');

const before = (await mustRead('roll before', admin.from('students').select('id')
  .eq('school_id', school.id).eq('academic_session_id', school.yearOne).limit(2000))).length;

if (before < TARGET) {
  const want = TARGET - before;
  const rows = [];
  for (let i = 0; i < want; i += 1) {
    const n = before + i + 1;
    const { first_name, last_name } = studentName(n);
    const klass = school.classes[n % school.classes.length];
    const section = klass.sections[n % klass.sections.length];
    rows.push({
      school_id: school.id,
      academic_session_id: school.yearOne,
      admission_no: `${school.code}/S${String(n).padStart(5, '0')}`,
      first_name, last_name,
      gender: n % 2 === 0 ? 'female' : 'male',
      dob: `${2020 - klass.sort_order}-0${(n % 9) + 1}-1${n % 10}`,
      class_name: klass.name, section: section.name,
      class_id: klass.id, section_id: section.id,
      roll_no: 100 + i,
      guardian_name: `${last_name} Senior`,
      guardian_phone: `7${String(200000000 + n).slice(-9)}`,
      date_of_admission: '2026-04-05',
      status: 'active', promoted: false, login_enabled: false,
    });
  }

  /* Chunked: PostgREST runs as `authenticator`, which carries an 8-second
     statement timeout, and one insert of 876 rows does not fit inside it. */
  const CHUNK = 100;
  let written = 0;
  const started = performance.now();
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await admin.from('students').insert(rows.slice(i, i + CHUNK));
    if (error) {
      report.finding('major', `${school.code}: growing the roll failed at ${written}`, error.message);
      break;
    }
    written += Math.min(CHUNK, rows.length - i);
  }
  console.log(`  ${school.code}: +${written} children in ${((performance.now() - started) / 1000).toFixed(1)}s`);
}

/*
 * `status = active` AND `promoted = false` — the same pair `loadRegister`
 * uses. Stage 03 promotes most of the school into the next year, and a child
 * who has gone up is correctly off this year's register. Counting them here
 * and not there reported 146 of 158 as a blocker when the twelve missing were
 * simply in Grade 2 now.
 */
const roll = await mustRead('roll', admin.from('students')
  .select('id, class_name, section').eq('school_id', school.id)
  .eq('academic_session_id', school.yearOne).eq('status', 'active')
  .eq('promoted', false).limit(2000));

console.log(`  ${school.code}: ${roll.length} children   ${control.code}: ${control.studentCount ?? 122} (control)`);
report.metric('roll', roll.length);

/*
 * Against the SCHOOL's roll, not the register's.
 *
 * `roll` above excludes children who have been promoted into 2027-2028, which
 * is right for marking a register and wrong for asking whether the fixture
 * grew: stage 03 moves most of the school up, so the unpromoted count is
 * legitimately a hundred short of the target while the school holds exactly it.
 */
{
  const { count: enrolled } = await admin.from('students')
    .select('*', { count: 'exact', head: true })
    .eq('school_id', school.id).eq('academic_session_id', school.yearOne);

  console.log(`  ${school.code}: ${enrolled} enrolled this year, ${roll.length} of them still on the register`);
  if ((enrolled ?? 0) < TARGET * 0.95) {
    report.finding('major', `${school.code}: the roll did not reach the target`,
      `${enrolled} of ${TARGET} enrolled`);
  }
}

/* ====================================================================== */
/* 2. A register, at both sizes                                           */
/* ====================================================================== */

console.log('\n-- 2. marking a register --');

const { saveAttendance } = await import('@/features/attendance/actions');

const byBucket = new Map();
for (const s of roll) {
  const k = `${s.class_name}|${s.section}`;
  if (!byBucket.has(k)) byBucket.set(k, []);
  byBucket.get(k).push(s.id);
}
const buckets = [...byBucket.entries()].map(([k, ids]) => {
  const [class_name, section] = k.split('|');
  return { class_name, section, ids };
});
console.log(`  ${buckets.length} sections, largest ${Math.max(...buckets.map((b) => b.ids.length))} children`);

/*
 * Only the people who can still mark a register.
 *
 * Stages 02 and 03 deliberately re-role two of the teachers into narrow
 * fees-only probes to prove other fixes, and they keep those roles. Rounding
 * robin over all of them produced a dozen `denied=attendance` findings that
 * were the earlier stages' doing, not a defect here — so the grant is checked
 * rather than assumed.
 */
const teachers = [];
for (const key of ['teacher1', 'teacher2', 'teacher3', 'teacher4', 'teacher5', 'admin']) {
  const actor = cast[key];
  if (!actor) continue;
  const may = await actor.run(async () => {
    const { getSession } = await import('@/lib/auth/session');
    const session = await getSession();
    return session?.role === 'admin' || session?.permissions?.attendance?.edit === true;
  });
  if (may) teachers.push(actor);
}
console.log(`  ${teachers.length} of the staff can mark a register`);
if (teachers.length === 0) {
  report.finding('blocker', `${school.code}: nobody can mark a register`, 'no staff holds attendance edit');
}
const samples = [];

const work = [];
for (const b of buckets) for (const date of DAYS) work.push({ ...b, date });

const started = performance.now();
await pooled(work, 4, async (job, index) => {
  const teacher = teachers[index % teachers.length];
  const outcome = await timed('register', () => attempt(() => teacher.run(() =>
    saveAttendance({
      academic_session_id: school.yearOne,
      class_name: job.class_name, section: job.section, date: job.date,
      entries: job.ids.map((id, i) => ({
        student_id: id, status: i % 11 === 0 ? 'absent' : 'present',
      })),
    }),
  )));
  samples.push(outcome.ms);
  if (!outcome.value?.ok) {
    report.finding('major', `${school.code}: register ${job.class_name}${job.section} ${job.date}`,
      outcome.value?.error ?? outcome.error?.message);
  }
});
const wall = (performance.now() - started) / 1000;

const s = stats(samples);
console.log(`  ${work.length} registers by 4 teachers in ${wall.toFixed(1)}s`);
console.log(`  per register: ${JSON.stringify(s)}`);
report.metric('register_ms_at_scale', s);
report.metric('register_wall_s', +wall.toFixed(1));

/*
 * The comparison that matters. A register is a per-CHILD write, so a section of
 * 80 should cost more than a section of 10 — but not catastrophically more, and
 * the p95 is where a morning rush would show.
 */
const perChild = samples.length
  ? (samples.reduce((a, b) => a + b, 0) / roll.length / DAYS.length)
  : 0;
console.log(`  ~${perChild.toFixed(1)}ms per child marked`);
report.metric('ms_per_child_marked', +perChild.toFixed(1));

/* ====================================================================== */
/* 3. Reading a class list of 1,000                                       */
/* ====================================================================== */

console.log('\n-- 3. reading the roll --');

const { loadRegister } = await import('@/features/attendance/actions');

const biggest = buckets.reduce((a, b) => (b.ids.length > a.ids.length ? b : a), buckets[0]);
const reads = [];
for (let i = 0; i < 5; i += 1) {
  const outcome = await timed('register read', () => attempt(() => cast.teacher1.run(() =>
    loadRegister({
      academic_session_id: school.yearOne,
      class_name: biggest.class_name, section: biggest.section, date: DAYS[0],
    }),
  )));
  reads.push(outcome.ms);
  if (!outcome.value?.ok) {
    report.finding('major', `${school.code}: the register would not load`, outcome.value?.error);
    break;
  } else if (i === 0) {
    const got = outcome.value.data?.length ?? 0;
    console.log(`  ${biggest.class_name}${biggest.section}: ${got} of ${biggest.ids.length} children returned`);
    /*
     * PostgREST truncates at 1,000 rows and says nothing — the failure
     * `select-all.test.ts` exists for. A section is far below that, but a
     * WHOLE-SCHOOL read is not, and this is the first fixture big enough to
     * come near it.
     */
    if (got < biggest.ids.length) {
      report.finding('blocker', `${school.code}: the register is missing children`,
        `${biggest.ids.length} in the section and ${got} came back.`);
    }
  }
}
console.log(`  register read: ${JSON.stringify(stats(reads))}`);
report.metric('register_read_ms', stats(reads));

/*
 * The 1,000-row ceiling, demonstrated rather than assumed.
 *
 * A plain read asking for 2,000 rows comes back with exactly 1,000 and no
 * error — PostgREST's page size, and the silent truncation `@/lib/supabase/
 * select-all` exists to avoid. This fixture is the first one in the suite big
 * enough to cross it, so it is worth showing once: the number below is a
 * property of the client, not of the school.
 */
const plain = await mustRead('plain read', admin.from('students')
  .select('id').eq('school_id', school.id).eq('academic_session_id', school.yearOne).limit(2000));

const { count: actual } = await admin.from('students')
  .select('*', { count: 'exact', head: true })
  .eq('school_id', school.id).eq('academic_session_id', school.yearOne);

console.log(`  a plain read asked for 2,000 and got ${plain.length}; the school actually holds ${actual}`);
report.metric('plain_read_cap', plain.length);
report.metric('true_roll', actual);

if (plain.length < (actual ?? 0)) {
  report.finding('info',
    'A plain read truncates at 1,000 rows, silently — demonstrated at this size',
    `The school holds ${actual} children in this year and a single read returned ${plain.length} ` +
    'with no error and no indication. Application code must go through `selectAll` for any ' +
    'whole-school read; `scripts/scan-unbounded.mjs` is the guard that looks for the ones that ' +
    'do not. This is a property of PostgREST, recorded here because this is the first fixture ' +
    'large enough to show it.',
    { asked: 2000, returned: plain.length, actual });
}

/* ====================================================================== */

saveState(state);
recordFindings('scale', report);
console.log(`\nfindings: ${report.findings.length} (${report.blockers.length} blocker)`);
