/**
 * Stage 3 — the year turns. 2026-2027 becomes 2027-2028, in both schools.
 *
 * This is the question the run exists to answer: when a school opens a new
 * academic year, WHICH of its data comes with it and which does not? There is
 * no single answer in the code, because there is no single mechanism. Three
 * separate things carry three separate parts of a school forward —
 *
 *   `copySessionStructure()`   classes, sections, terms          (TypeScript)
 *   `carry_fee_setup_forward()` heads, categories, numbering…    (a Postgres RPC)
 *   `promote_students()`        the children themselves          (a Postgres RPC)
 *
 * — and everything else that carries `academic_session_id` is carried by
 * nothing at all. So rather than read the three and reason about it, this runs
 * the rollover for real and then COUNTS every academic-year-scoped table on
 * both sides of the boundary. The matrix it prints is the answer, measured.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { admin, timed, Report, signInActor, attempt, pooled, awaitSettledDatabase } from './harness.mjs';
import { loadState, saveState, recordFindings } from './state.mjs';
import { PASSWORD, YEAR_TWO, NEXT_CLASS } from './fixture.mjs';

const report = new Report('rollover');
const state = loadState();
const KEYS = Object.keys(state.schools);

console.log('\n══ Stage 3 — 2026-2027 → 2027-2028 ══\n');
await awaitSettledDatabase();

/* ---- sessions ------------------------------------------------------------ */

const actors = {};
for (const key of KEYS) {
  const school = state.schools[key];
  actors[key] = {};
  await Promise.all(
    school.staff.map(async (person) => {
      const actor = await signInActor({
        email: person.email, password: PASSWORD, label: `${school.code}/${person.key}`, school,
      });
      actor.selectYear(school.yearOne);
      actors[key][person.key] = actor;
    }),
  );
}
const both = (fn) => Promise.all(KEYS.map((key) => fn(key, state.schools[key], actors[key])));

/**
 * Put one person into exactly one role, and nothing else.
 *
 * `assignUserRole` writes `profiles.role_id`, which is the role a person is
 * PRIMARILY in. Since 0195 they can hold several in the same school, mirrored
 * into `school_member_roles`, and the compiled permission set is the union — so
 * assigning a narrow role on its own leaves the wide one they already had, and
 * a test that then claims "this person holds only Fees" is testing nothing. The
 * first version of this proof did exactly that and reported it honestly as
 * "the probe role holds academics".
 */
async function soleRole(admin, schoolId, profileId, roleId) {
  const { data: member } = await admin.from('school_members')
    .select('id').eq('school_id', schoolId).eq('user_id', profileId).maybeSingle();
  if (member) {
    await admin.from('school_member_roles').delete().eq('member_id', member.id).neq('role_id', roleId);
  }
  await admin.from('profiles').update({ role_id: roleId }).eq('id', profileId);
  if (member) {
    await admin.from('school_member_roles')
      .upsert({ member_id: member.id, role_id: roleId }, { onConflict: 'member_id,role_id' });
  }
}


/* ---- the AY-scoped table list, read from the live schema ----------------- */

const spec = await (await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/`, {
  headers: {
    apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
    Accept: 'application/openapi+json',
  },
})).json();

const AY_TABLES = Object.entries(spec.definitions)
  .filter(([, def]) => def.properties?.academic_session_id && def.properties?.school_id)
  .map(([name]) => name)
  .sort();

console.log(`${AY_TABLES.length} tables carry academic_session_id\n`);

/** Rows of `table` in one school and one year. */
async function countFor(table, schoolId, sessionId) {
  const { count, error } = await admin
    .from(table)
    .select('*', { count: 'exact', head: true })
    .eq('school_id', schoolId)
    .eq('academic_session_id', sessionId);
  return error ? { count: null, error: error.message } : { count: count ?? 0 };
}

async function snapshot(schoolId, sessionId) {
  const rows = await pooled(AY_TABLES, 8, async (table) => [table, await countFor(table, schoolId, sessionId)]);
  return Object.fromEntries(rows);
}

/* ---- before ------------------------------------------------------------- */

const before = {};
for (const key of KEYS) {
  const school = state.schools[key];
  before[key] = await snapshot(school.id, school.yearOne);
  const populated = Object.entries(before[key]).filter(([, v]) => (v.count ?? 0) > 0);
  console.log(`  ${school.code} ${YEAR_TWO ? '2026-2027' : ''}: ${populated.length} of ${AY_TABLES.length} tables hold data`);
}

/* ========================================================================== */
/* 1. The new year                                                            */
/* ========================================================================== */

console.log('\n── 1. create 2027-2028 ──');

const { createAcademicSession, copySessionStructure } = await import('@/features/academics/actions');

await both(async (key, school, cast) => {
  /* One year of a given name per school is a correct rule; a second pass of
     this stage adopts the year the first pass made rather than reporting the
     rule as a fault. */
  const made = await attempt(() => cast.admin.run(() =>
    createAcademicSession({ ...YEAR_TWO, is_active: false })));

  const { data: row } = await admin.from('academic_sessions')
    .select('id').eq('school_id', school.id).eq('name', YEAR_TWO.name).maybeSingle();
  school.yearTwo = row?.id ?? null;

  if (!school.yearTwo) {
    report.finding('blocker', `${school.code}: ${YEAR_TWO.name} refused`, made.error);
    return;
  }
  console.log(
    `  ${school.code}: ${YEAR_TWO.name} → ${school.yearTwo.slice(0, 8)}` +
    `${made.ok ? '' : ' (adopted from an earlier pass)'}`,
  );
});

if (KEYS.some((k) => !state.schools[k].yearTwo)) {
  saveState(state); recordFindings('rollover', report);
  console.error('The new year was not created — stopping.');
  process.exit(1);
}

/* ========================================================================== */
/* 2. Structure                                                               */
/* ========================================================================== */

console.log('\n── 2. copy the structure ──');

const structureTimes = await both(async (key, school, cast) =>
  timed(`structure ${school.code}`, () => attempt(() => cast.admin.run(() =>
    copySessionStructure({
      source_session_id: school.yearOne,
      target_session_id: school.yearTwo,
      include_sections: true,
      include_terms: true,
    }),
  ))),
);
for (const [i, outcome] of structureTimes.entries()) {
  const school = state.schools[KEYS[i]];
  if (outcome.value?.ok) {
    console.log(`  ${school.code}: ${JSON.stringify(outcome.value.data)} in ${outcome.ms.toFixed(0)}ms`);
    continue;
  }

  /*
   * "A session can only be copied into while it is empty" is the module
   * refusing to copy on top of work somebody has done — correct, and exactly
   * what a second pass of this stage looks like. Anything else is a failure.
   */
  const { count: already } = await admin.from('classes')
    .select('*', { count: 'exact', head: true }).eq('academic_session_id', school.yearTwo);

  if ((already ?? 0) > 0) {
    console.log(`  ${school.code}: ${already} classes already in ${YEAR_TWO.name} — copied by an earlier pass`);
  } else {
    report.finding('blocker', `${school.code}: copySessionStructure`, outcome.value?.error);
  }
}

/* ========================================================================== */
/* 3. Fee setup                                                               */
/* ========================================================================== */

console.log('\n── 3. carry the fee setup ──');

const { carryFeeSetupForward } = await import('@/features/fees/actions');

const { activateSession } = await import('@/features/academics/actions');
const { saveRolePermissions } = await import('@/features/access/actions');
const { ALL_PAGE_KEYS: PAGE_KEYS } = await import('@/lib/auth/permissions');

/*
 * The accountant is given `academics` before the carry is attempted.
 *
 * `carry_fee_setup_forward()` is NOT `security definer` — it runs under the
 * caller's own RLS and its first act is to read both rows out of
 * `academic_sessions`, whose SELECT policy is gated on `can_access('academics')`.
 * An accountant holding the whole Fees module reads NOTHING there, so both
 * lookups come back null and the function raises "One of those academic years
 * does not exist, or is not yours to read" — a sentence about missing data, for
 * a missing grant. Granted here so the NEXT refusal is the one under test.
 */
await both(async (key, school, cast) => {
  const { data: roles } = await admin.from('roles').select('id, name')
    .eq('school_id', school.id).eq('name', 'Accountant').maybeSingle();
  if (!roles) return;
  const keys = ['fees', 'students', 'admission_fees', 'academics'].filter((k) => PAGE_KEYS.includes(k));
  const granted = await attempt(() => cast.admin.run(() => saveRolePermissions({
    roleId: roles.id,
    permissions: keys.map((page_key) => ({
      page_key, can_view: true, can_edit: true, can_approve: true, can_export: true, can_print: true,
    })),
  })));
  if (!granted.ok) report.finding('minor', `${school.code}: could not widen Accountant`, granted.error);
});

/*
 * 0484 made `carry_fee_setup_forward` SECURITY DEFINER with an explicit
 * `can_do('fees','edit')` check, so the accountant no longer needs `academics`
 * just to have the years read for them. The grant above is left in place
 * because a real accountant wants the year picker anyway; whether the ROLLOVER
 * still depends on it is proved below, on a role that holds only Fees.
 */

/*
 * Carried the way a school would try it first: select next year, press the
 * button. ZZT2 stops there and stays the control; ZZT1 goes on to find what it
 * takes to actually get the setup across.
 */
await both(async (key, school, cast) => {
  const clerk = cast.accounts;
  clerk.selectYear(school.yearTwo);
  const carried = await attempt(() => clerk.run(() => carryFeeSetupForward(school.yearOne)));
  school.carryAsIs = { ok: carried.ok, error: carried.error ?? null };
  console.log(`  ${school.code}: with ${YEAR_TWO.name} merely SELECTED → ${carried.ok ? 'carried' : `refused — ${carried.error}`}`);
});

if (KEYS.every((k) => !state.schools[k].carryAsIs.ok)) {
  report.finding('blocker',
    'Next year\'s fee setup cannot be prepared while this year is still running',
    'Carrying fee setup forward writes INTO the year that is selected, and ' +
    '`carryFeeSetupForward` goes through `requirePage(\'fees\', \'edit\')`, which refuses any ' +
    'write while `isHistorical` is true. `isHistorical` is defined as "the selected year is not ' +
    'the ACTIVE year" (src/lib/academic-year.ts) — a test that is true of a FUTURE year exactly as ' +
    'it is of a past one. A year that has just been created is never the active one, so the ' +
    'button is refused every time it is pressed, with a message that calls next year historical: ' +
    `"${state.schools[KEYS[0]].carryAsIs.error}" ` +
    'The only way through is to mark next year ACTIVE — which closes the year the school is ' +
    'actually teaching, makes today\'s registers, receipts and marks read-only, and has to be ' +
    'undone afterwards, at which point next year\'s setup is locked again. A school preparing ' +
    'next year\'s fees in March cannot do it without shutting the current year down first.',
    { action: 'carryFeeSetupForward', gate: 'isHistorical', file: 'src/lib/academic-year.ts' });
}

/* ---- 0484: the rollover needs the FEES grant and nothing else ----------- */
{
  const { createRole, saveRolePermissions: grant } = await import('@/features/access/actions');

  const school = state.schools[KEYS[0]];
  const cast = actors[KEYS[0]];

  const made = await attempt(() => cast.admin.run(() =>
    createRole({ name: 'ZZ Rollover Fees Only', description: 'proof of 0484', scope: 'staff' })));

  if (made.ok) {
    await attempt(() => cast.admin.run(() => grant({
      roleId: made.data.id,
      permissions: [{ page_key: 'fees', can_view: true, can_edit: true,
                      can_approve: true, can_export: true, can_print: true }],
    })));

    const body = cast.teacher3;
    await soleRole(admin, school.id, body.userId, made.data.id);

    const clerk = await signInActor({
      email: body.email, password: PASSWORD, label: `${school.code}/rollover-fees`, school,
    });

    const held = await clerk.run(async () => {
      const { getSession } = await import('@/lib/auth/session');
      return Object.keys((await getSession())?.permissions ?? {});
    });

    /*
     * The year has to be selected for the action to know where to carry INTO,
     * and this role cannot read `academic_sessions` — which is exactly the
     * point. Before 0484 the RPC read that table as the caller and answered
     * "One of those academic years does not exist, or is not yours to read".
     */
    clerk.selectYear(school.yearTwo);
    const carried = await attempt(() => clerk.run(() => carryFeeSetupForward(school.yearOne)));

    if (/does not exist, or is not yours to read/.test(carried.error ?? '')) {
      report.finding('major',
        `${school.code}: the rollover still blames the data for a missing grant`,
        `Held: ${held.join(', ')}. Answer: ${carried.error}`);
    } else if (held.includes('academics')) {
      report.finding('minor', `${school.code}: the rollover probe role holds academics`,
        'The proof is not testing what it claims.');
    } else {
      console.log(
        `  ${school.code}: a fees-only clerk gets "${carried.ok ? 'carried' : carried.error}" ` +
        `— not the old "not yours to read" (grants: ${held.join(', ')})`,
      );
    }
  }
}

/* ---- Prove the workaround, on ZZT1 only. ZZT2 is the control. ------------ */
{
  const school = state.schools[KEYS[0]];
  const cast = actors[KEYS[0]];

  const activated = await attempt(() => cast.admin.run(() => activateSession(school.yearTwo)));
  console.log(`  ${school.code}: marked ${YEAR_TWO.name} ACTIVE → ${activated.ok}`);

  const clerk = cast.accounts;
  clerk.selectYear(school.yearTwo);
  const carried = await attempt(() => clerk.run(() => carryFeeSetupForward(school.yearOne)));

  if (carried.ok) {
    school.feeCarried = carried.data.carried;
    console.log(`  ${school.code}: with ${YEAR_TWO.name} ACTIVE → carried ${JSON.stringify(carried.data.carried)}`);
    /*
     * Nothing to report any more.
     *
     * This used to be the proof that the ONLY way through was to mark next year
     * active. Since the `isHistorical` split, the carry above — with next year
     * merely selected — already succeeded, so by the time this runs there is
     * nothing left to carry and the counts are zeroes. The zeroes are the fix
     * working, not a failure, and the assertion that matters now lives in the
     * block above.
     */
  } else {
    report.finding('major', `${school.code}: carry still refused with the year active`, carried.error);
  }

  /* Put the school back where a real one would want it, and show the cost. */
  const restored = await attempt(() => cast.admin.run(() => activateSession(school.yearOne)));
  clerk.selectYear(school.yearTwo);
  const again = await attempt(() => clerk.run(() => carryFeeSetupForward(school.yearOne)));
  console.log(`  ${school.code}: back on ${'2026-2027'}, carrying again → ${again.ok ? 'allowed' : `refused — ${again.error}`}`);
  if (restored.ok && !again.ok) {
    report.finding('major',
      'Switching back to the running year re-locks next year\'s setup',
      'After the school returns to the year it is teaching, next year\'s fee setup is read-only ' +
      'again — so the preparation window is only open while the current year is closed. Any ' +
      'correction to next year\'s heads or numbering has to be made by closing the current year ' +
      'a second time.');
  }
}

/* ========================================================================== */
/* 4. The children                                                            */
/* ========================================================================== */

console.log('\n── 4. promote ──');

const { promoteStudents, loadPromotable } = await import('@/features/promotion/actions');

await both(async (key, school, cast) => {
  const head = cast.admin;
  head.selectYear(school.yearOne);

  let promoted = 0;
  const leftBehind = [];

  for (const klass of school.classes) {
    const next = NEXT_CLASS[klass.name];
    const roll = await attempt(() => head.run(() =>
      loadPromotable({ fromSessionId: school.yearOne, fromClassName: klass.name })));
    if (!roll.ok) { report.finding('major', `${school.code}: loadPromotable ${klass.name}`, roll.error); continue; }

    if (!next) { leftBehind.push(`${klass.name} (${roll.data.length} — top class, nothing above it)`); continue; }
    if (roll.data.length === 0) continue;

    const outcome = await timed(`promote ${klass.name}`, () => attempt(() => head.run(() =>
      promoteStudents({
        studentIds: roll.data.map((s) => s.id),
        toSessionId: school.yearTwo,
        toClassName: next,
        kind: 'permanent',
      }),
    )));
    if (!outcome.value?.ok) {
      report.finding('major', `${school.code}: promote ${klass.name}`, outcome.value?.error);
    } else {
      promoted += outcome.value.data.promoted;
    }
  }

  school.promoted = promoted;
  console.log(`  ${school.code}: ${promoted} promoted; not moved: ${leftBehind.join(', ') || 'none'}`);
});

/* ========================================================================== */
/* 5. The matrix                                                              */
/* ========================================================================== */

console.log('\n── 5. what came across ──\n');

const after = {};
for (const key of KEYS) {
  const school = state.schools[key];
  after[key] = {
    yearOne: await snapshot(school.id, school.yearOne),
    yearTwo: await snapshot(school.id, school.yearTwo),
  };
}

/** Which mechanism, if any, is responsible for a table. */
const CARRIER = {
  classes: 'copySessionStructure', terms: 'copySessionStructure',
  students: 'promote_students',
  fee_types: 'carry_fee_setup_forward', student_fee_categories: 'carry_fee_setup_forward',
  fee_ledgers: 'carry_fee_setup_forward', fee_concessions: 'carry_fee_setup_forward',
  fee_fines: 'carry_fee_setup_forward', fee_settings: 'carry_fee_setup_forward',
  fee_number_sequences: 'carry_fee_setup_forward',
  fee_type_classes: 'carry_fee_setup_forward', fee_category_classes: 'carry_fee_setup_forward',
  fee_schedule_classes: 'carry_fee_setup_forward', fee_structures: 'carry_fee_setup_forward',
  fee_schedules: 'carry_fee_setup_forward', fee_concession_targets: 'carry_fee_setup_forward',
  fee_fine_targets: 'carry_fee_setup_forward', fee_payment_routes: 'carry_fee_setup_forward',
};

const matrix = [];
for (const table of AY_TABLES) {
  const row = { table, carrier: CARRIER[table] ?? null, schools: {} };
  for (const key of KEYS) {
    row.schools[state.schools[key].code] = {
      before: before[key][table]?.count ?? null,
      yearOne: after[key].yearOne[table]?.count ?? null,
      yearTwo: after[key].yearTwo[table]?.count ?? null,
      error: after[key].yearTwo[table]?.error ?? null,
    };
  }
  const codes = KEYS.map((k) => state.schools[k].code);
  const y1 = codes.map((c) => row.schools[c].yearOne ?? 0);
  const y2 = codes.map((c) => row.schools[c].yearTwo ?? 0);
  row.hadData = y1.some((n) => n > 0);
  row.carried = y2.some((n) => n > 0);
  row.agree = new Set(y2).size === 1 && new Set(y1).size === 1;
  matrix.push(row);
}

const codes = KEYS.map((k) => state.schools[k].code);
const pad = (s, n) => String(s).padEnd(n);
console.log(`${pad('table', 30)} ${codes.map((c) => pad(`${c} 26-27→27-28`, 20)).join('')} carried by`);
console.log('─'.repeat(30 + 20 * codes.length + 24));
for (const row of matrix) {
  if (!row.hadData && !row.carried) continue;
  const cells = codes.map((c) => pad(`${row.schools[c].yearOne} → ${row.schools[c].yearTwo}`, 20)).join('');
  console.log(`${pad(row.table, 30)} ${cells} ${row.carrier ?? (row.carried ? '(unexpected)' : '—')}`);
}

const silent = matrix.filter((r) => r.hadData && !r.carried && !r.carrier);
console.log(`\n${matrix.filter((r) => r.hadData).length} tables held data in 2026-2027.`);
console.log(`${matrix.filter((r) => r.carried).length} hold data in 2027-2028.`);
console.log(`${silent.length} held data and carried nothing, with no mechanism that would:`);
for (const row of silent) console.log(`   ${row.table}`);

/*
 * Disagreement between the two schools is the thing that must not happen —
 * EXCEPT on the fee tables, where it is the experiment.
 *
 * Step 3 deliberately took ZZT1 through the only sequence that gets fee setup
 * across (mark next year active, carry, switch back) and left ZZT2 alone as the
 * control. So the fee rows differing between them is the measurement, not a
 * fault. Every other table must match, and those are checked as strictly as
 * before — a school whose classes or children rolled differently from its
 * neighbour's, running the same code in the same seconds, would be the most
 * serious thing this run could find.
 */
const EXPERIMENT_TABLES = new Set(Object.entries(CARRIER)
  .filter(([, by]) => by === 'carry_fee_setup_forward').map(([table]) => table));

const disagree = matrix.filter((r) => (r.hadData || r.carried) && !r.agree && !EXPERIMENT_TABLES.has(r.table));
if (disagree.length > 0) {
  report.finding('major', 'The two schools did not roll over identically',
    disagree.map((r) => `${r.table}: ${codes.map((c) => `${c} ${r.schools[c].yearOne}→${r.schools[c].yearTwo}`).join(', ')}`).join('\n'));
} else {
  report.finding('info', 'Both schools rolled over identically outside the experiment',
    `${matrix.filter((r) => r.hadData || r.carried).length - [...EXPERIMENT_TABLES].filter((t) => matrix.find((r) => r.table === t && (r.hadData || r.carried))).length} ` +
    'tables held or received data in both tenants, and every one of them holds the same counts ' +
    'on both sides. The fee tables differ by design: ZZT1 was taken through the activate-carry-' +
    'switch-back sequence and ZZT2 was left as the control.');
}

/* ---- assertions about the rollover itself -------------------------------- */

for (const key of KEYS) {
  const school = state.schools[key];

  /* Last year's register must still be readable after the turn. */
  const attendanceBefore = before[key]['attendance']?.count ?? 0;
  const attendanceAfter = after[key].yearOne['attendance']?.count ?? 0;
  if (attendanceBefore > 0 && attendanceAfter < attendanceBefore) {
    report.finding('blocker', `${school.code}: last year's attendance did not survive the rollover`,
      `${attendanceBefore} rows before, ${attendanceAfter} after.`);
  } else if (attendanceBefore === 0) {
    report.finding('info', `${school.code}: no attendance to check across the rollover`,
      'Stage 2 left the register empty, so this run cannot say whether it survives. Re-run 02 first.');
  } else {
    console.log(`  ${school.code}: 2026-2027 register intact across the turn (${attendanceAfter} rows)`);
  }

  const { count: y2students } = await admin.from('students')
    .select('*', { count: 'exact', head: true })
    .eq('school_id', school.id).eq('academic_session_id', school.yearTwo);
  const { count: y1remaining } = await admin.from('students')
    .select('*', { count: 'exact', head: true })
    .eq('school_id', school.id).eq('academic_session_id', school.yearOne);
  console.log(`  ${school.code}: 2026-2027 holds ${y1remaining} student rows, 2027-2028 holds ${y2students}`);
  school.y1students = y1remaining;
  school.y2students = y2students;
}

/* ---- write the matrix out for the report --------------------------------- */

const MATRIX_PATH = fileURLToPath(new URL('./.ay-matrix.json', import.meta.url));
writeFileSync(MATRIX_PATH, JSON.stringify({ tables: AY_TABLES, codes, matrix }, null, 2));
console.log(`\nmatrix → ${MATRIX_PATH}`);

saveState(state);
recordFindings('rollover', report);
console.log(`findings: ${report.findings.length} (${report.blockers.length} blocker)`);
